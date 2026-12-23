"""Phase 277 plan 06: the job worker's and the equity reconstruction's reads can no longer be
silently cut at 1000 rows.

PostgREST answers any read with at most ``max_rows`` (1000 on this project) rows and no error,
so a read of a growing table that is not paged looks complete while it is not. Five sites:

* ``run_reconcile_strategy_job`` read the strategy's DB fills with ``.limit(50_000)``. The
  server cut that at 1000, the job believed it had up to 50,000, and the diff against the
  exchange's fills reported every fill past the 1000th as a missing-in-DB discrepancy (L-3).
* the same job read every portfolio holding the strategy in one request, so a sync_failure
  alert never reached the portfolios past the 1000th;
* its existing-alert read ran an ``IN`` list over that (cut) portfolio list, unpaged;
* ``run_compute_intro_snapshot_job`` fetched up to 1000 alert rows to learn a COUNT;
* ``equity_reconstruction._read_cached_prices`` read every cached close of a window unpaged.

Every test drives the real function against the shared ``FakeDb`` at ``max_rows = 1000``, the
PostgREST ceiling, so the fake truncates exactly as the server does.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from services.db import PaginatedSelectTruncated
from services.equity_reconstruction import COINGECKO_CLOSE_SOURCE, _read_cached_prices
from services.job_worker import (
    DispatchOutcome,
    run_compute_intro_snapshot_job,
    run_reconcile_strategy_job,
)
from tests.fake_postgrest import FakeDb, FakeQuery

POSTGREST_MAX_ROWS = 1000
STRATEGY_ID = "strat-1"


class _WriteQuery(FakeQuery):
    """``FakeQuery`` plus the three write verbs the reconcile job calls, recorded, not stored."""

    def upsert(self, payload: Any, **_k: Any) -> "_WriteQuery":
        self._db.writes.append(("upsert", self._name, payload))  # type: ignore[attr-defined]
        return self

    def insert(self, payload: Any, **_k: Any) -> "_WriteQuery":
        self._db.writes.append(("insert", self._name, payload))  # type: ignore[attr-defined]
        return self

    def update(self, payload: Any, **_k: Any) -> "_WriteQuery":
        self._db.writes.append(("update", self._name, payload))  # type: ignore[attr-defined]
        return self

    def in_(self, col: str, vals: Any) -> "_WriteQuery":
        vals = list(vals)
        # FakeRead does not carry in_ filters; one entry per BUILDER, not per page.
        self._db.in_log.append((self._name, col, vals))  # type: ignore[attr-defined]
        super().in_(col, vals)
        return self


class _Db(FakeDb):
    def __init__(self, tables: dict[str, list[dict[str, Any]]]) -> None:
        super().__init__(tables)
        self.max_rows = POSTGREST_MAX_ROWS
        self.writes: list[tuple[str, str, Any]] = []
        self.in_log: list[tuple[str, str, list[Any]]] = []

    def table(self, name: str) -> FakeQuery:
        return _WriteQuery(self, name)


class _Report:
    """What ``diff_strategy_fills`` returns, reduced to the attributes the job reads."""

    def __init__(self, status: str = "clean", discrepancy_count: int = 0) -> None:
        self.strategy_id = STRATEGY_ID
        self.report_date = "2026-12-07"
        self.status = status
        self.discrepancy_count = discrepancy_count
        self.discrepancies: list[Any] = []


@pytest.fixture(autouse=True)
def _raw_storage_on(monkeypatch: pytest.MonkeyPatch) -> None:
    """With raw fill storage off the reconcile job has no fill sync and compares nothing."""
    monkeypatch.setattr("services.job_worker._RAW_TRADE_INGESTION_ENABLED", True)


def _synced() -> list[dict[str, Any]]:
    """A fill sync that ended just now, so the job compares the 25 hours before it."""
    return [
        {
            "id": "job-s-277",
            "strategy_id": STRATEGY_ID,
            "kind": "sync_trades",
            "status": "done",
            "claimed_at": datetime.now(timezone.utc).isoformat(),
        }
    ]


def _fill(i: int, when: datetime, *, strategy_id: str = STRATEGY_ID, is_fill: bool = True) -> dict[str, Any]:
    return {
        "id": f"t-{strategy_id}-{i:06d}",
        "strategy_id": strategy_id,
        "is_fill": is_fill,
        "exchange": "binance",
        "exchange_fill_id": f"fill-{i:06d}",
        "symbol": "BTCUSDT",
        "side": "buy",
        "price": 100.0,
        "quantity": 1.0,
        # distinct instants so the (timestamp, id) order is total and visible
        "timestamp": (when + timedelta(seconds=i)).isoformat(),
    }


def _ctx(db: FakeDb) -> MagicMock:
    ctx = MagicMock()
    ctx.exchange = AsyncMock()
    ctx.exchange.close = AsyncMock()
    ctx.supabase = db
    ctx.strategy_row = {"id": STRATEGY_ID, "user_id": "user-1"}
    ctx.key_row = {"id": "key-1", "exchange": "binance", "user_id": "user-1"}
    return ctx


async def _run_reconcile(
    db: FakeDb, *, exchange_fills: list[dict[str, Any]] | None = None, report: Any = None
) -> tuple[Any, MagicMock]:
    """Drive the REAL ``run_reconcile_strategy_job`` (real ``db_execute``, real loaders) with only
    the exchange, the diff and the audit sink replaced. Returns the result and the diff mock."""
    diff = MagicMock(return_value=report or _Report())
    fetch = AsyncMock(return_value=exchange_fills or [])
    with patch(
        "services.job_worker._exchange_preflight", new=AsyncMock(return_value=_ctx(db))
    ), patch(
        "services.job_worker.fetch_raw_trades", new=fetch
    ), patch("services.reconciliation.diff_strategy_fills", new=diff), patch(
        "services.job_worker.log_audit_event", new=MagicMock()
    ), patch(
        # A non-clean report is stored only once its founder alert is confirmed.
        "services.job_worker.ops_alert.page", new=AsyncMock()
    ), patch("services.job_worker.ops_alert.await_delivery", new=AsyncMock(return_value=True)):
        result = await run_reconcile_strategy_job(
            {"id": "job-r-277", "kind": "reconcile_strategy", "strategy_id": STRATEGY_ID}
        )
    fetch.assert_awaited_once()  # the compared path, not the stale one
    return result, diff


def _fills_db(n: int, *, extra: list[dict[str, Any]] | None = None) -> _Db:
    # One second apart, so 50,001 of them span 13.9 hours: all inside the 25 hour window.
    recent = datetime.now(timezone.utc) - timedelta(hours=20)
    rows = [_fill(i, recent) for i in range(n)]
    return _Db({"compute_jobs": _synced(), "trades": rows + (extra or []), "strategies": [{"id": STRATEGY_ID, "user_id": "user-1", "name": "S"}]})


# --- L-3: the reconcile job's DB-fill read ----------------------------------------------------------


@pytest.mark.asyncio
async def test_the_reconcile_diff_receives_every_db_fill_past_the_1000_row_cap() -> None:
    db = _fills_db(2500)

    result, diff = await _run_reconcile(db)

    assert result.outcome == DispatchOutcome.DONE
    diff.assert_called_once()
    db_fills = diff.call_args.kwargs["db_fills"]
    assert len(db_fills) == 2500, (
        f"the diff saw {len(db_fills)} DB fills of 2500 (max_rows = {POSTGREST_MAX_ROWS}): every fill "
        "past the cut would be reported as missing in the DB"
    )
    assert len({f["exchange_fill_id"] for f in db_fills}) == 2500


@pytest.mark.asyncio
async def test_the_reconcile_of_matching_fills_reports_no_phantom_discrepancy_past_the_cap() -> None:
    """The consequence the user sees, through the REAL diff: exchange fills equal DB fills, so
    the report must be clean. Before the fix the DB side was cut at 1000 and 1500 fills read as
    missing-in-DB."""
    db = _fills_db(2500)
    exchange_fills = [
        {k: f[k] for k in ("exchange", "exchange_fill_id", "symbol", "side", "price", "quantity", "timestamp")}
        for f in db.tables["trades"]
    ]
    from services.reconciliation import diff_strategy_fills as real_diff

    captured: dict[str, Any] = {}

    def _spy(**kwargs: Any) -> Any:
        captured["report"] = real_diff(**kwargs)
        return captured["report"]

    with patch(
        "services.job_worker._exchange_preflight", new=AsyncMock(return_value=_ctx(db))
    ), patch(
        "services.job_worker.fetch_raw_trades", new=AsyncMock(return_value=exchange_fills)
    ), patch("services.reconciliation.diff_strategy_fills", new=_spy), patch(
        "services.job_worker.log_audit_event", new=MagicMock()
    ):
        await run_reconcile_strategy_job(
            {"id": "job-r-277", "kind": "reconcile_strategy", "strategy_id": STRATEGY_ID}
        )

    assert captured["report"].discrepancy_count == 0, captured["report"].discrepancies[:3]
    assert captured["report"].status == "clean"


@pytest.mark.asyncio
async def test_every_fills_page_carries_the_strategy_fill_and_window_predicates() -> None:
    now = datetime.now(timezone.utc)
    stale = [_fill(i, now - timedelta(days=3)) for i in range(40)]  # outside the 25h window
    other = [_fill(i, now - timedelta(hours=2), strategy_id="strat-other") for i in range(1200)]
    not_fills = [_fill(5000 + i, now - timedelta(hours=2), is_fill=False) for i in range(1200)]
    db = _fills_db(2500, extra=stale + other + not_fills)

    _, diff = await _run_reconcile(db)

    # the other strategy, the non-fill rows and the out-of-window rows never reach the diff
    assert len(diff.call_args.kwargs["db_fills"]) == 2500
    pages = [r for r in db.read_log if r.table == "trades"]
    assert [p.range for p in pages] == [(0, 999), (1000, 1999), (2000, 2999)]
    for page in pages:
        assert ("strategy_id", STRATEGY_ID) in page.eq
        assert ("is_fill", True) in page.eq
        assert [c for c, _ in page.gte] == ["timestamp"]
        assert page.filters == (("lte", "timestamp", db.tables["compute_jobs"][0]["claimed_at"]),)


@pytest.mark.asyncio
async def test_a_fill_set_at_the_50000_row_ceiling_is_read_whole() -> None:
    """The ceiling is a bound, not a cut: exactly 50,000 fills are all read."""
    db = _fills_db(50_000)

    _, diff = await _run_reconcile(db)

    assert len(diff.call_args.kwargs["db_fills"]) == 50_000


@pytest.mark.asyncio
async def test_a_fill_set_past_the_50000_row_ceiling_fails_loud_instead_of_diffing_a_cut_set() -> None:
    db = _fills_db(50_001)

    with pytest.raises(PaginatedSelectTruncated) as excinfo:
        await _run_reconcile(db)

    assert STRATEGY_ID in str(excinfo.value), "the failure must name the strategy it refused"
    assert not any(w[0] == "upsert" for w in db.writes), "no report may be written from a cut set"


# --- the alert fan-out: portfolio list, existing-alert chunks ------------------------------------------


def _pid(i: int) -> str:
    return f"p-{i:05d}"


def _alert(
    i: int,
    *,
    severity: str = "high",
    alert_type: str = "sync_failure",
    acknowledged_at: str | None = None,
) -> dict[str, Any]:
    return {
        "id": f"a-{i:05d}",
        "portfolio_id": _pid(i),
        "alert_type": alert_type,
        "severity": severity,
        "acknowledged_at": acknowledged_at,
    }


def _fanout_db(n_portfolios: int, alerts: list[dict[str, Any]] | None = None) -> _Db:
    held = [{"portfolio_id": _pid(i), "strategy_id": STRATEGY_ID} for i in range(n_portfolios)]
    elsewhere = [{"portfolio_id": _pid(900_000 + i), "strategy_id": "strat-other"} for i in range(1200)]
    return _Db(
        {
            "compute_jobs": _synced(),
            "portfolio_strategies": held + elsewhere,
            "portfolio_alerts": alerts or [],
            "trades": [],
            "strategies": [{"id": STRATEGY_ID, "user_id": "user-1", "name": "Alpha"}],
        }
    )


_DIRTY = _Report(status="discrepancies", discrepancy_count=2)  # severity "high"


@pytest.mark.asyncio
async def test_a_reconcile_alert_reaches_every_portfolio_holding_the_strategy_past_the_cap() -> None:
    alerts = (
        [_alert(i) for i in range(450)]  # already alerted at "high": skipped
        + [_alert(460, acknowledged_at="2026-12-01T00:00:00+00:00")]  # acknowledged: not "existing"
        + [_alert(470, alert_type="other_type")]  # another alert type: not "existing"
        + [_alert(1400, severity="low")]  # lower severity, past the 1000th portfolio: escalated
    )
    db = _fanout_db(1500, alerts)

    result, _ = await _run_reconcile(db, report=_DIRTY)

    assert result.outcome == DispatchOutcome.DONE
    inserts = [w for w in db.writes if w[:2] == ("insert", "portfolio_alerts")]
    assert len(inserts) == 1
    inserted = {r["portfolio_id"] for r in inserts[0][2]}
    expected = {_pid(i) for i in range(1500)} - {_pid(i) for i in range(450)} - {_pid(1400)}
    assert inserted == expected, (
        f"{len(inserted)} portfolios alerted of {len(expected)}; the portfolio list was cut at "
        f"max_rows = {POSTGREST_MAX_ROWS}, so the rest were never alerted"
    )
    escalations = [w for w in db.writes if w[:2] == ("update", "portfolio_alerts")]
    assert len(escalations) == 1, "the low alert of portfolio 1400 must be escalated to high"
    portfolio_reads = [r for r in db.read_log if r.table == "portfolio_strategies"]
    assert [r.range for r in portfolio_reads] == [(0, 999), (1000, 1999)]
    for read in portfolio_reads:
        assert ("strategy_id", STRATEGY_ID) in read.eq


@pytest.mark.asyncio
async def test_the_existing_alert_read_runs_in_chunks_of_200_ids_each_with_the_tenant_predicates() -> None:
    db = _fanout_db(450)

    await _run_reconcile(db, report=_DIRTY)

    chunks = [v for table, col, v in db.in_log if table == "portfolio_alerts" and col == "portfolio_id"]
    assert [len(c) for c in chunks] == [200, 200, 50]
    assert [pid for c in chunks for pid in c] == [_pid(i) for i in range(450)], (
        "the chunks must partition the complete, ordered portfolio list"
    )
    # the bulk insert's execute() is logged too; only the paged reads carry a range
    reads = [r for r in db.read_log if r.table == "portfolio_alerts" and r.range is not None]
    assert len(reads) == 3
    for read in reads:
        assert ("alert_type", "sync_failure") in read.eq
        assert ("is", "acknowledged_at", "null") in read.filters
        assert read.range == (0, 999)


@pytest.mark.asyncio
async def test_a_chunk_of_existing_alerts_is_itself_paged() -> None:
    """Bounding the IN list is not bounding the result (RESEARCH Pitfall 3): each chunk is drained
    through ``paginated_select``, so a chunk that answers a full page is read on. The partial
    unique index forbids more than one open alert per portfolio in production; this only needs a
    second page to exist."""
    alerts = [_alert(i % 200) | {"id": f"a-{i:05d}"} for i in range(1200)]
    db = _fanout_db(200, alerts)

    await _run_reconcile(db, report=_DIRTY)

    ranges = [r.range for r in db.read_log if r.table == "portfolio_alerts" and r.range is not None]
    assert ranges == [(0, 999), (1000, 1999)]


# --- the intro snapshot's alert count ------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_intro_snapshot_counts_alerts_with_head_and_moves_no_rows() -> None:
    now = datetime.now(timezone.utc)
    recent = (now - timedelta(days=2)).isoformat()
    old = (now - timedelta(days=10)).isoformat()
    db = _Db(
        {
            "contact_requests": [{"id": "cr-1", "allocator_id": "alloc-1", "strategy_id": STRATEGY_ID}],
            "portfolios": [{"id": "pf-1", "user_id": "alloc-1", "is_test": False, "created_at": recent}],
            "portfolio_analytics": [],
            "portfolio_strategies": [],
            "portfolio_alerts": (
                [{"id": f"al-{i}", "portfolio_id": "pf-1", "triggered_at": recent} for i in range(1500)]
                + [{"id": f"old-{i}", "portfolio_id": "pf-1", "triggered_at": old} for i in range(30)]
                + [{"id": f"x-{i}", "portfolio_id": "pf-2", "triggered_at": recent} for i in range(30)]
            ),
        }
    )

    with patch("services.job_worker.get_supabase", return_value=db):
        result = await run_compute_intro_snapshot_job(
            {"id": "job-i-277", "strategy_id": STRATEGY_ID, "metadata": {"contact_request_id": "cr-1"}}
        )

    assert result.outcome == DispatchOutcome.DONE
    count_reads = [r for r in db.read_log if r.table == "portfolio_alerts"]
    assert len(count_reads) == 1
    assert count_reads[0].head is True, "a count-only read must not transfer alert rows"
    assert count_reads[0].count == "exact"
    assert ("portfolio_id", "pf-1") in count_reads[0].eq
    written = [w for w in db.writes if w[:2] == ("update", "contact_requests")]
    assert written[0][2]["portfolio_snapshot"]["alerts_last_7d"] == 1500


# --- the allocator equity reconstruction's cached closes -----------------------------------------------


def _price_rows(symbol: str, n: int, *, source: str, first: date) -> list[dict[str, Any]]:
    return [
        {
            "symbol": symbol,
            "asof": (first + timedelta(days=i)).isoformat(),
            "price_usd": 100.0 + i,
            "source": source,
        }
        for i in range(n)
    ]


@pytest.mark.asyncio
async def test_every_cached_close_of_the_window_is_read_past_the_1000_row_cap() -> None:
    first = date(2018, 1, 1)
    wanted = _price_rows("BTC", 2500, source=COINGECKO_CLOSE_SOURCE, first=first)
    noise = (
        _price_rows("ETH", 2500, source=COINGECKO_CLOSE_SOURCE, first=first)  # another symbol
        + _price_rows("BTC", 2500, source="coingecko", first=first)  # the old open-labelled tag
        + _price_rows("BTC", 40, source=COINGECKO_CLOSE_SOURCE, first=first - timedelta(days=100))
    )
    db = _Db({"token_price_history": noise + wanted})
    start = first.isoformat()
    end = (first + timedelta(days=2499)).isoformat()

    got = await _read_cached_prices(db, "BTC", start, end)

    assert len(got) == 2500, f"{len(got)} closes of 2500 (max_rows = {POSTGREST_MAX_ROWS})"
    assert got[start] == 100.0
    assert got[end] == 100.0 + 2499, "the newest close is the one an unpaged read dropped"
    assert list(got) == sorted(got), "the closes arrive ordered by asof"
    pages = [r for r in db.read_log if r.table == "token_price_history"]
    assert [p.range for p in pages] == [(0, 999), (1000, 1999), (2000, 2999)]
    for page in pages:
        assert ("symbol", "BTC") in page.eq
        assert ("source", COINGECKO_CLOSE_SOURCE) in page.eq
        assert ("asof", start) in page.gte
        assert ("lte", "asof", end) in page.filters


@pytest.mark.asyncio
async def test_a_failed_price_read_still_warns_and_returns_an_empty_dict(
    caplog: pytest.LogCaptureFixture,
) -> None:
    db = _Db({"token_price_history": []})
    db.errors["token_price_history"] = RuntimeError("PostgREST 503")

    with caplog.at_level("WARNING", logger="quantalyze.analytics.equity_reconstruction"):
        got = await _read_cached_prices(db, "BTC", "2024-01-01", "2024-12-31")

    assert got == {}
    assert any("token_price_history read failed symbol=BTC" in m for m in caplog.messages)
