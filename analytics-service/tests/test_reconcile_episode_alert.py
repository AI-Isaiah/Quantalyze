"""Phase 306 plan 04: one alert per reconciliation episode, over the hours that were synced.

WHY: one strategy's report was non-clean on 30 of 30 nights and nobody was told, and fills
that stopped being stored were counted as up to 1,472 missing fills. Every test drives the
real ``run_reconcile_strategy_job`` over the in-memory database.
"""

from __future__ import annotations

import types
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from services import job_worker
from services.job_worker import DispatchOutcome, run_reconcile_strategy_job
from tests.fake_postgrest import FakeQuery
from tests.test_paginate_277_06 import _ctx, _Db, _WriteQuery

STRATEGY_ID = "0a1b2c3d-1111-4222-8333-444455556666"
#: The nightly run.
NIGHT = datetime(2026, 12, 22, 1, 30, tzinfo=timezone.utc)
#: The last fill sync of a healthy night: 80 minutes before the run, the same day.
SYNC = NIGHT - timedelta(minutes=80)
DAY = timedelta(days=1)


class _Query(_WriteQuery):
    """The shared fake, plus a stored report: an upsert replaces its (strategy, date) row."""

    _payload: dict[str, Any] | None = None

    def upsert(self, payload: Any, **_k: Any) -> "_Query":
        self._payload = payload
        super().upsert(payload)
        return self

    def execute(self) -> Any:
        if self._payload is not None:
            new = self._payload
            kept = [r for r in self._db.tables[self._name] if r["report_date"] != new["report_date"]]
            self._db.tables[self._name] = [*kept, new]
        return super().execute()


class _EpisodeDb(_Db):
    def table(self, name: str) -> FakeQuery:
        return _Query(self, name)

    @property
    def reports(self) -> list[dict[str, Any]]:
        return self.tables["reconciliation_reports"]


def _job_row(claimed_at: datetime, *, status: str = "done", **over: Any) -> dict[str, Any]:
    return {
        "id": f"job-{claimed_at.isoformat()}-{status}",
        "strategy_id": STRATEGY_ID,
        "kind": "sync_trades",
        "status": status,
        "claimed_at": claimed_at.isoformat(),
        **over,
    }


def _db(*jobs: dict[str, Any], held: bool = True) -> _EpisodeDb:
    """A strategy named PLANTEDNAME, held by one portfolio unless ``held`` is False."""
    return _EpisodeDb(
        {
            "compute_jobs": list(jobs),
            "strategy_fills_reread_bounds": [],
            "trades": [],
            "reconciliation_reports": [],
            "strategies": [{"id": STRATEGY_ID, "user_id": "user-1", "name": "PLANTEDNAME"}],
            "portfolio_strategies": (
                [{"portfolio_id": "pf-1", "strategy_id": STRATEGY_ID}] if held else []
            ),
            "portfolio_alerts": [],
        }
    )


async def _night(
    db: _EpisodeDb, *, now: datetime = NIGHT, venue: list[dict[str, Any]] | None = None
) -> Any:
    """One real run at ``now``. Only the venue, the clock and the audit sink are replaced."""

    class _Clock(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return now

    def _venue(*_a: Any, since_ms: int) -> list[dict[str, Any]]:
        # Like the real walk, the venue may answer up to one hour before the asked start.
        first = datetime.fromtimestamp(since_ms / 1000 - 3600, timezone.utc).isoformat()
        return [f for f in venue or [] if f["timestamp"] >= first]

    ctx = _ctx(db)
    fetch = AsyncMock(side_effect=_venue)
    with patch("services.job_worker._exchange_preflight", new=AsyncMock(return_value=ctx)), \
         patch("services.job_worker.fetch_raw_trades", new=fetch), \
         patch("services.job_worker.datetime", new=_Clock), \
         patch("services.job_worker.log_audit_event", new=MagicMock()):
        try:
            result: Any = await run_reconcile_strategy_job(
                {"id": "job-r-306", "kind": "reconcile_strategy", "strategy_id": STRATEGY_ID}
            )
        except Exception as exc:  # noqa: BLE001 - the test asserts on it
            result = exc
    return types.SimpleNamespace(result=result, fetch=fetch, close=ctx.exchange.close)


@pytest.fixture(autouse=True)
def _raw_storage_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(job_worker, "_RAW_TRADE_INGESTION_ENABLED", True)


def _portfolio_messages(db: _EpisodeDb) -> list[str]:
    return [r["message"] for op, name, rows_ in db.writes if (op, name) == ("insert", "portfolio_alerts") for r in rows_]


def _assert_stale(db: _EpisodeDb, run: Any, last_fill_sync: str | None) -> None:
    assert run.result.outcome == DispatchOutcome.DONE
    (report,) = db.reports
    assert (report["status"], report["discrepancy_count"]) == ("discrepancies", 1)
    assert report["discrepancies"] == [
        {
            "kind": "stale_sync",
            "exchange_fill_id": None,
            "details": {"last_fill_sync": last_fill_sync},
        }
    ]
    assert report["report_date"] == "2026-12-22"
    run.fetch.assert_not_awaited()
    run.close.assert_awaited_once()


# ---------------------------------------------------------------------------
# Stale (D-09, D-10, D-14)
# ---------------------------------------------------------------------------


async def test_tracer_fills_last_synced_3_days_ago_give_one_stale_report_and_no_venue_fetch():
    db = _db(_job_row(SYNC - 3 * DAY), _job_row(SYNC - 4 * DAY))

    run = await _night(db)

    _assert_stale(db, run, "2026-12-19T00:10:00+00:00")
    assert _portfolio_messages(db) == [
        "Strategy PLANTEDNAME: fills were last read on 2026-12-19 00:10 UTC, "
        "so the fills for 2026-12-22 were not compared."
    ]


async def test_no_done_sync_trades_job_is_stale_with_no_time():
    """Another kind and another strategy are not this strategy's fill sync."""
    db = _db(
        _job_row(SYNC, kind="derive_broker_dailies"),
        _job_row(SYNC, strategy_id="another-strategy"),
    )

    run = await _night(db)

    _assert_stale(db, run, None)
    assert _portfolio_messages(db) == [
        "Strategy PLANTEDNAME: no completed read of its fills is on record, "
        "so the fills for 2026-12-22 were not compared."
    ]


async def test_a_sync_whose_fill_read_failed_or_was_cut_is_stale():
    """The job is ``done`` and raises no flag; only its standing re-read bound says that the
    fills after that instant were never read."""
    db = _db(_job_row(SYNC))
    db.tables["strategy_fills_reread_bounds"] = [
        {
            "strategy_id": STRATEGY_ID,
            "api_key_id": "key-1",
            "unread_from": (SYNC - 2 * DAY).isoformat(),
        }
    ]

    _assert_stale(db, await _night(db), "2026-12-20T00:10:00+00:00")


async def test_a_re_read_bound_of_another_key_is_not_this_strategys():
    db = _db(_job_row(SYNC))
    db.tables["strategy_fills_reread_bounds"] = [
        {
            "strategy_id": STRATEGY_ID,
            "api_key_id": "an-old-key",
            "unread_from": (SYNC - 2 * DAY).isoformat(),
        }
    ]

    run = await _night(db)

    run.fetch.assert_awaited_once()
    assert db.reports[0]["status"] == "clean"


async def test_with_raw_fill_storage_switched_off_there_is_no_fill_sync(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(job_worker, "_RAW_TRADE_INGESTION_ENABLED", False)
    db = _db(_job_row(SYNC))

    _assert_stale(db, await _night(db), None)


@pytest.mark.parametrize("status", ["running", "failed_retry", "failed_final", "pending"])
async def test_a_sync_trades_job_that_is_not_done_is_not_a_sync(status: str):
    db = _db(_job_row(SYNC, status=status))

    _assert_stale(db, await _night(db), None)


async def test_a_sync_time_that_cannot_be_parsed_is_not_known():
    db = _db({**_job_row(SYNC), "claimed_at": None})

    _assert_stale(db, await _night(db), None)


@pytest.mark.parametrize("table", ["compute_jobs", "strategy_fills_reread_bounds"])
async def test_an_unreadable_sync_closes_the_handle_and_fails_the_job(table: str):
    """A read that failed is not "never synced": the queue runs the job again."""
    db = _db(_job_row(SYNC))
    db.errors[table] = RuntimeError("PostgREST 503")

    run = await _night(db)

    assert isinstance(run.result, RuntimeError)
    assert db.reports == []
    run.fetch.assert_not_awaited()
    run.close.assert_awaited_once()


# ---------------------------------------------------------------------------
# The compared window (D-10, D-11)
# ---------------------------------------------------------------------------


def _fill(fill_id: str, when: datetime | str, **over: Any) -> dict[str, Any]:
    return {
        "id": fill_id,
        "strategy_id": STRATEGY_ID,
        "is_fill": True,
        "exchange": "binance",
        "exchange_fill_id": fill_id,
        "symbol": "BTCUSDT",
        "side": "buy",
        "price": 100.0,
        "quantity": 1.0,
        "timestamp": when if isinstance(when, str) else when.isoformat(),
        **over,
    }


def _found(db: _EpisodeDb) -> list[tuple[str, str]]:
    """(kind, fill id) of every discrepancy in the newest report."""
    newest = max(db.reports, key=lambda r: r["report_date"])
    return sorted((d["kind"], d["exchange_fill_id"]) for d in newest["discrepancies"])


async def test_a_venue_fill_after_the_sync_is_not_missing_tonight_and_is_compared_tomorrow():
    """Nothing could have stored it yet. The next window starts before this one ends, so a
    fill that is never stored is still found one night later."""
    db = _db(_job_row(SYNC))
    venue = [_fill("after-the-sync", SYNC + timedelta(minutes=10))]

    run = await _night(db, venue=venue)

    assert _found(db) == []
    run.fetch.assert_awaited_once()
    start = SYNC - timedelta(hours=25)
    assert run.fetch.await_args.kwargs["since_ms"] == int(start.timestamp() * 1000)

    db.tables["compute_jobs"].append(_job_row(SYNC + DAY))
    await _night(db, now=NIGHT + DAY, venue=venue)
    assert _found(db) == [("missing_in_db", "after-the-sync")]


async def test_a_fill_just_before_the_windows_start_is_ignored_on_both_sides():
    before = SYNC - timedelta(hours=25, seconds=1)
    db = _db(_job_row(SYNC))
    db.tables["trades"] = [_fill("db-only", before, symbol="ETHUSDT")]

    await _night(db, venue=[_fill("venue-only", before)])

    assert _found(db) == []


async def test_two_syncs_24_h_10_min_apart_leave_no_fill_uncompared():
    late = SYNC + timedelta(hours=24, minutes=10)
    db = _db(_job_row(SYNC), _job_row(late))

    await _night(
        db,
        now=late + timedelta(minutes=80),
        venue=[_fill("between-the-windows", SYNC + timedelta(minutes=5))],
    )

    assert _found(db) == [("missing_in_db", "between-the-windows")]


async def test_a_fill_at_exactly_the_sync_time_is_compared_on_both_sides():
    db = _db(_job_row(SYNC))
    db.tables["trades"] = [_fill("db-only", SYNC, symbol="ETHUSDT")]

    await _night(db, venue=[_fill("venue-only", SYNC)])

    assert _found(db) == [("missing_in_db", "venue-only"), ("unknown_in_exchange", "db-only")]


async def test_the_report_date_is_the_runs_date_when_the_sync_was_before_midnight():
    """Dated by the end of the window, tonight's report would overwrite yesterday's."""
    db = _db(_job_row(NIGHT - timedelta(hours=3)))
    yesterday = {"strategy_id": STRATEGY_ID, "report_date": "2026-12-21", "status": "clean",
                 "discrepancy_count": 0, "discrepancies": []}
    db.tables["reconciliation_reports"] = [yesterday]

    await _night(db)

    assert [r["report_date"] for r in db.reports] == ["2026-12-21", "2026-12-22"]
    assert db.reports[0] is yesterday


async def test_a_fill_with_an_unreadable_time_stays_in_the_comparison():
    db = _db(_job_row(SYNC))

    await _night(db, venue=[_fill("no-time", "unreadable")])

    assert _found(db) == [("missing_in_db", "no-time")]
