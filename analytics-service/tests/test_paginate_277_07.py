"""Phase 277 plan 07: six analytics-service reads can no longer be silently cut at 1000 rows.

PostgREST answers any read with at most ``max_rows`` (1000 on this project) rows and no error,
so a read of a growing table that is not paged looks complete while it is not. Six sites:

* ``cron_sync`` read every connected active key in one request, so past 1000 keys the tick
  silently synced only the first 1000 (the Python twin of the two TS sweeps);
* its portfolio fan-out read ``portfolio_strategies`` per 50-strategy chunk: a 50-id IN list
  bounds the URL, not the result, so a chunk held by more than 1000 portfolios lost the rest
  from the recompute;
* ``position_reconstruction`` read every fill of a strategy and every daily snapshot in
  ascending order: a read capped at 1000 keeps the OLDEST rows and looks complete;
* the rebalance-drift alert read a portfolio's weight snapshots newest-first and kept the
  first row per strategy;
* the OKX archive-fills cooldown read the account's recent chained jobs.

Every test drives the real function against the shared ``FakeDb`` at ``max_rows = 1000``, the
PostgREST ceiling, so the fake truncates exactly as the server does.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from routers import cron as cron_mod
from routers.portfolio import _generate_rebalance_drift_alert
from services.okx_archive_fills_chain import CHAIN_KIND, FILLS_APPLY_MODE, chain_okx_archive_fills
from services.position_reconstruction import compute_exposure_metrics, reconstruct_positions
from tests.fake_postgrest import FakeDb, FakeQuery

POSTGREST_MAX_ROWS = 1000


class _WriteQuery(FakeQuery):
    """``FakeQuery`` plus the write verb ``cron_sync``'s heartbeat calls (recorded, not stored)
    and a record of every ``order`` call, which ``FakeRead`` does not carry."""

    def insert(self, payload: Any, **_k: Any) -> "_WriteQuery":
        self._db.writes.append(("insert", self._name, payload))  # type: ignore[attr-defined]
        return self

    def single(self) -> "_WriteQuery":
        return self.maybe_single()  # type: ignore[return-value]

    def order(self, col: str, desc: bool = False) -> "_WriteQuery":
        # One entry per BUILDER column: `paginated_select` orders once, then pages with range().
        self._db.order_log.append((self._name, col, desc))  # type: ignore[attr-defined]
        super().order(col, desc=desc)
        return self


class _Db(FakeDb):
    def __init__(self, tables: dict[str, list[dict[str, Any]]]) -> None:
        super().__init__(tables)
        self.max_rows = POSTGREST_MAX_ROWS
        self.writes: list[tuple[str, str, Any]] = []
        self.order_log: list[tuple[str, str, bool]] = []
        self.rpc_calls: list[tuple[str, Any]] = []

    def table(self, name: str) -> FakeQuery:
        return _WriteQuery(self, name)

    def rpc(self, name: str, payload: Any = None) -> MagicMock:
        self.rpc_calls.append((name, payload))
        return MagicMock(execute=MagicMock(return_value=MagicMock(data=None)))


# --------------------------------------------------------------------------------------
# cron_sync: the key sweep and the portfolio fan-out
# --------------------------------------------------------------------------------------


async def _run(fn: Any) -> Any:
    """``db_execute`` without the thread pool: the fake is in-memory."""
    return fn()


def _key(i: int, **overrides: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": f"key-{i:05d}",
        "exchange": "okx",
        "is_active": True,
        "disconnected_at": None,
        "last_sync_at": None,
        "strategies": [{"id": f"strat-{i:05d}", "status": "published"}],
    }
    row.update(overrides)
    return row


async def _run_cron_sync(db: _Db, synced: list[str] | None = None) -> tuple[dict[str, Any], list[str]]:
    """Drive the real ``cron_sync`` with the per-key venue sync replaced by a recorder.

    Returns the response and the ids of the keys the tick handed to the venue sync.
    """
    seen: list[str] = []

    async def _fake_sync(key_row: dict[str, Any], _kek: bytes) -> dict[str, Any]:
        seen.append(key_row["id"])
        result: dict[str, Any] = {
            "key_id": key_row["id"],
            "exchange": key_row["exchange"],
            "status": "ok",
            "trades_fetched": 0,
            "duration_s": 0.0,
        }
        if synced is not None:
            result["per_strategy_stored"] = {sid: 1 for sid in synced}
        return result

    async def _no_sleep(*_a: Any, **_k: Any) -> None:
        return None

    with patch.object(cron_mod, "get_kek", return_value=b"x" * 32), \
         patch.object(cron_mod, "get_supabase", return_value=db), \
         patch.object(cron_mod, "_sync_key_with_timeout", _fake_sync), \
         patch.object(cron_mod.asyncio, "sleep", _no_sleep):
        response = await cron_mod.cron_sync()
    return response, seen


class TestCronSyncKeySweep:
    @pytest.mark.asyncio
    async def test_the_tick_reads_every_connected_key_past_the_1000_row_cap(self):
        connected = [_key(i) for i in range(2500)]
        # 300 keys the tick must never read: disconnected (SC-5 / D-13) or deactivated.
        excluded = [
            _key(10_000 + i, disconnected_at="2026-12-01T00:00:00+00:00") for i in range(150)
        ] + [_key(20_000 + i, is_active=False) for i in range(150)]
        db = _Db({"api_keys": connected + excluded})

        response, seen = await _run_cron_sync(db)

        assert len(seen) == 2500, (
            f"the tick synced {len(seen)} of 2500 connected keys (max_rows = 1000): "
            "every key past the cut is never synced, with no error"
        )
        assert set(seen) == {r["id"] for r in connected}
        assert response["total_keys"] == 2500

    @pytest.mark.asyncio
    async def test_every_page_of_the_key_read_carries_the_connected_predicates(self):
        db = _Db({"api_keys": [_key(i) for i in range(2500)]})

        await _run_cron_sync(db)

        key_reads = [r for r in db.read_log if r.table == "api_keys"]
        assert [r.range for r in key_reads] == [(0, 999), (1000, 1999), (2000, 2999)]
        for read in key_reads:
            assert ("is_active", True) in read.eq
            assert ("is", "disconnected_at", "null") in read.filters, (
                "a page without `disconnected_at IS NULL` would read a user's exchange "
                "account after they disconnected it"
            )

    @pytest.mark.asyncio
    async def test_a_key_read_failure_still_answers_the_500_with_the_class_name_only(self):
        db = _Db({"api_keys": [_key(0)]})
        db.errors["api_keys"] = RuntimeError("supabase down at https://x.invalid")

        with pytest.raises(cron_mod.HTTPException) as excinfo:
            await _run_cron_sync(db)

        assert excinfo.value.status_code == 500
        assert excinfo.value.detail == "cron_sync: api_keys SELECT failed: RuntimeError"
        assert "x.invalid" not in str(excinfo.value.detail)


class TestCronSyncPortfolioFanOut:
    @pytest.mark.asyncio
    async def test_a_strategy_chunk_held_by_1200_portfolios_reaches_every_portfolio(self):
        import routers.portfolio as portfolio_mod

        strategies = [f"strat-{i:05d}" for i in range(50)]
        portfolio_ids = [f"pf-{i:05d}" for i in range(1200)]
        db = _Db(
            {
                "api_keys": [
                    _key(0, strategies=[{"id": sid, "status": "published"} for sid in strategies])
                ],
                # One chunk of 50 strategies, 1200 links: more than one PostgREST response.
                "portfolio_strategies": [
                    {"portfolio_id": pid, "strategy_id": strategies[n % 50]}
                    for n, pid in enumerate(portfolio_ids)
                ],
                "portfolios": [{"id": pid, "is_test": False} for pid in portfolio_ids],
            }
        )
        recomputed: list[str] = []

        async def _fake_compute(pid: str, *_a: Any, **_k: Any) -> None:
            recomputed.append(pid)

        with patch.object(portfolio_mod, "_compute_portfolio_analytics", AsyncMock(side_effect=_fake_compute)):
            response, _seen = await _run_cron_sync(db, synced=strategies)

        assert response["portfolio_recomputes"]["attempted"] == 1200, (
            f"{response['portfolio_recomputes']['attempted']} of 1200 portfolios entered the "
            "recompute: the chunk's portfolio_strategies read was cut at max_rows = 1000"
        )
        assert set(recomputed) == set(portfolio_ids)
        ps_reads = [r for r in db.read_log if r.table == "portfolio_strategies"]
        assert [r.range for r in ps_reads] == [(0, 999), (1000, 1999)]


# --------------------------------------------------------------------------------------
# position reconstruction: every fill, every snapshot, in a total order
# --------------------------------------------------------------------------------------

STRATEGY = "strat-1"
T0 = datetime(2024, 1, 1, tzinfo=timezone.utc)


def _fill(n: int, symbol: str, side: str, ts: datetime, fill_id: str | None = None) -> dict[str, Any]:
    return {
        "id": fill_id or f"fill-{n:05d}",
        "strategy_id": STRATEGY,
        "symbol": symbol,
        "side": side,
        "price": 100.0,
        "quantity": 1.0,
        "fee": 0.0,
        "timestamp": ts.isoformat(),
        "raw_data": {},
        "is_fill": True,
        "exchange": "binance",
    }


def _rebuilt_positions(db: _Db) -> list[dict[str, Any]]:
    (name, payload), = db.rpc_calls
    assert name == "reconstruct_positions_atomic"
    return list(payload["p_positions"])


class TestPositionReconstructionReadsEveryFill:
    @pytest.mark.asyncio
    async def test_a_position_opened_by_the_first_fill_and_closed_by_the_last_is_closed(self):
        # BTC opens at fill 1 (the oldest) and closes at fill 2500 (the newest). Between them
        # 2498 ETH fills fill the table past one PostgREST response. A read capped at 1000
        # keeps the oldest rows: the BTC position would still look open.
        fills = [_fill(0, "BTCUSDT", "buy", T0)]
        for n in range(1, 2499):
            fills.append(_fill(n, "ETHUSDT", "buy" if n % 2 else "sell", T0 + timedelta(minutes=n)))
        fills.append(_fill(2499, "BTCUSDT", "sell", T0 + timedelta(minutes=2499)))
        assert len(fills) == 2500
        db = _Db({"trades": fills})

        with patch("services.position_reconstruction.db_execute", side_effect=_run):
            await reconstruct_positions(STRATEGY, db)  # type: ignore[arg-type]

        btc = [p for p in _rebuilt_positions(db) if p["symbol"] == "BTCUSDT"]
        assert [p["status"] for p in btc] == ["closed"], (
            f"BTC positions {[p['status'] for p in btc]}: the closing fill is the 2500th and "
            "the read was cut at max_rows = 1000"
        )
        trade_reads = [r for r in db.read_log if r.table == "trades"]
        assert [r.range for r in trade_reads] == [(0, 999), (1000, 1999), (2000, 2999)]
        for read in trade_reads:
            assert ("strategy_id", STRATEGY) in read.eq and ("is_fill", True) in read.eq

    @pytest.mark.asyncio
    async def test_two_fills_with_the_same_timestamp_are_matched_in_id_order(self):
        # A buy and a sell share one timestamp. `timestamp` alone is not a total order, so the
        # id breaks the tie: the buy (id a) is matched before the sell (id b) and the position
        # is a closed LONG. The rows are stored sell-first, so an order without the id
        # tie-break would open a SHORT instead.
        same = T0 + timedelta(days=1)
        fills = [
            _fill(1, "BTCUSDT", "sell", same, fill_id="fill-b"),
            _fill(0, "BTCUSDT", "buy", same, fill_id="fill-a"),
        ]
        db = _Db({"trades": fills})

        with patch("services.position_reconstruction.db_execute", side_effect=_run):
            await reconstruct_positions(STRATEGY, db)  # type: ignore[arg-type]

        (position,) = _rebuilt_positions(db)
        assert position["side"] == "long" and position["status"] == "closed"
        assert [(c, d) for t, c, d in db.order_log if t == "trades"] == [
            ("timestamp", False),
            ("id", False),
        ]


class TestExposureMetricsReadEverySnapshot:
    @pytest.mark.asyncio
    async def test_exposure_is_computed_over_every_daily_snapshot_past_the_cap(self):
        # One long snapshot per day for 1500 days, its size growing with the date, so the
        # newest days carry the largest exposure. A read capped at 1000 keeps the OLDEST days.
        start = date(2020, 1, 1)
        snapshots = [
            {
                "id": f"snap-{n:05d}",
                "strategy_id": STRATEGY,
                "snapshot_date": (start + timedelta(days=n)).isoformat(),
                "symbol": "BTCUSDT",
                "side": "long",
                "size_usd": float(100 + n),
            }
            for n in range(1500)
        ]
        db = _Db({"position_snapshots": snapshots})

        with patch("services.position_reconstruction.db_execute", side_effect=_run):
            result = await compute_exposure_metrics(STRATEGY, db)  # type: ignore[arg-type]

        assert result["max_gross_exposure"] == 1599.0, (
            f"max gross exposure {result['max_gross_exposure']}: the newest 500 days were "
            "never read (the oldest 1000 top out at 1099)"
        )
        snap_reads = [r for r in db.read_log if r.table == "position_snapshots"]
        assert [r.range for r in snap_reads] == [(0, 999), (1000, 1999)]
        assert [(c, d) for t, c, d in db.order_log if t == "position_snapshots"] == [
            ("snapshot_date", False),
            ("symbol", False),
            ("side", False),
        ]


# --------------------------------------------------------------------------------------
# rebalance drift: the latest weight snapshot of EVERY strategy
# --------------------------------------------------------------------------------------

PORTFOLIO = "pf-1"


class TestRebalanceDriftReadsEveryWeightSnapshot:
    def test_a_strategy_whose_newest_snapshot_lies_beyond_the_first_1000_rows_is_judged(self):
        # Nine strategies are snapshotted every day for 150 days; the tenth only until day 49,
        # then dropped, so ALL of its rows sit past the newest 1000 of the 1400. Its newest row
        # carries the portfolio's one real drift (10 points over the threshold). A newest-first
        # read capped at 1000 never sees that strategy. The daily nine drift 40 points on their
        # OLD rows and 1 point on their newest, so only a newest-per-strategy read is quiet.
        start = date(2026, 1, 1)
        snaps: list[dict[str, Any]] = []
        for day in range(150):
            for k in range(10):
                if k == 9 and day >= 50:
                    continue
                snaps.append(
                    {
                        "id": f"ws-{day:03d}-{k}",
                        "portfolio_id": PORTFOLIO,
                        "strategy_id": f"strat-{k}",
                        "snapshot_date": (start + timedelta(days=day)).isoformat(),
                        "target_weight": 0.10,
                        "actual_weight": 0.20 if k == 9 else (0.50 if day < 100 else 0.11),
                    }
                )
        assert len(snaps) == 1400
        db = _Db(
            {
                "portfolios": [{"id": PORTFOLIO, "created_at": "2026-01-01T00:00:00+00:00"}],
                "weight_snapshots": snaps,
                "strategies": [{"id": f"strat-{k}", "name": f"Strat {k}"} for k in range(10)],
            }
        )

        _generate_rebalance_drift_alert(db, PORTFOLIO)  # type: ignore[arg-type]

        inserts = [p for op, table, p in db.writes if op == "insert" and table == "portfolio_alerts"]
        assert len(inserts) == 1, (
            "no rebalance_drift alert: strat-9's newest snapshot is past the newest 1000 rows "
            "and the read was cut at max_rows = 1000"
        )
        assert inserts[0]["strategy_id"] == "strat-9"
        assert inserts[0]["metadata"]["drift"] == pytest.approx(0.10)
        ws_reads = [r for r in db.read_log if r.table == "weight_snapshots"]
        assert [r.range for r in ws_reads] == [(0, 999), (1000, 1999)]
        assert [(c, d) for t, c, d in db.order_log if t == "weight_snapshots"] == [
            ("snapshot_date", True),
            ("id", True),
        ]


# --------------------------------------------------------------------------------------
# OKX archive-fills cooldown: every recent chained job of the account's keys
# --------------------------------------------------------------------------------------


class TestOkxCooldownReadsEveryRecentJob:
    @pytest.mark.asyncio
    async def test_the_one_job_that_counts_beyond_the_first_1000_still_cools_the_chain_down(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        import services.exchange as exchange_module

        now_ms = 1795780800000  # 2026-11-27T12:00:00Z; the write bound is 2026-08-29T12:00:00Z
        monkeypatch.setattr(exchange_module, "_now_ms", lambda: now_ms)

        def _job(n: int, status: str, last_error: str | None) -> dict[str, Any]:
            return {
                "id": f"job-{n:05d}",
                "kind": CHAIN_KIND,
                "api_key_id": "key-1",
                # `metadata->>mode` is the PostgREST path the chain filters on; the fake
                # filters on the literal column name, so the row carries it under that name.
                "metadata->>mode": FILLS_APPLY_MODE,
                "created_at": "2026-11-26T12:00:00+00:00",
                "status": status,
                "last_error": last_error,
            }

        # 1199 failures that do NOT count toward the cooldown, then the one `done` job that
        # does, last by id. A read cut at 1000 never reaches it.
        jobs = [
            _job(n, "failed_final", "some other worker: archive_incomplete") for n in range(1199)
        ]
        jobs.append(_job(1199, "done", None))
        assert len(jobs) == 1200
        db = _Db(
            {
                "csv_daily_returns": [{"strategy_id": "strat-1", "date": "2026-02-23"}],
                "trades": [
                    {
                        "strategy_id": "strat-1",
                        "is_fill": True,
                        "exchange": "okx",
                        "timestamp": "2026-02-26T09:00:00+00:00",
                    }
                ],
                "api_keys": [{"id": "key-1", "exchange": "okx", "venue_account_id": "U1"}],
                "compute_jobs": jobs,
            }
        )
        key_row = {"id": "key-1", "exchange": "okx", "venue_account_id": "U1"}

        verdict = await chain_okx_archive_fills(db, key_row, "strat-1")

        assert verdict == "cooldown", (
            f"verdict {verdict!r}: the job that counts toward the cooldown is the 1200th and "
            "the read was cut at max_rows = 1000, so a second rebuild was enqueued"
        )
        assert db.rpc_calls == []
        job_reads = [r for r in db.read_log if r.table == "compute_jobs"]
        # Phase 272: the chain reads compute_jobs twice (the cooldown/walk rows, then the
        # per-UTC-day spend guard), and BOTH are paged past the 1000-row cap.
        assert [r.range for r in job_reads] == [(0, 999), (1000, 1999), (0, 999), (1000, 1999)]
