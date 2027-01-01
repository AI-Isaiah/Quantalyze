"""Phase 308: the nightly ``reconcile_strategy`` job stores the fills made since the last stored one.

It already read them every night for its diff and threw them away, so the Trades & positions panel
stood still after a strategy's onboarding. What these tests protect, beyond "a fill is stored":

* the next read starts at the newest stored fill, so nothing may ever be stored past a hole;
* the job never enqueues anything and never touches the strategy's analytics row, because the
  night's derive and the published figures must not depend on a fills read.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from services import job_worker
from services.exchange import BybitTradeWindowIncomplete
from services.job_worker import DispatchOutcome, run_reconcile_strategy_job
from tests.fake_postgrest import FakeDb, FakeQuery

SID = "strat-308"
NOW = datetime.now(timezone.utc)


class _Query(FakeQuery):
    _payload: Any = None

    def upsert(self, payload: Any, **kwargs: Any) -> "_Query":
        self._payload = payload
        self._db.writes.append((self._name, kwargs.get("on_conflict")))  # type: ignore[attr-defined]
        return self

    def execute(self) -> Any:
        if self._payload is None:
            return super().execute()
        if self._name == "trades":
            table = self._db.tables["trades"]
            seen = {(r["exchange"], r["exchange_fill_id"]) for r in table}
            table.extend(
                {"id": r["exchange_fill_id"], **r}
                for r in self._payload
                if (r["exchange"], r["exchange_fill_id"]) not in seen
            )
        return MagicMock(data=None)


class _Db(FakeDb):
    def __init__(self, stored: list[dict[str, Any]], unread_from: str | None = None) -> None:
        super().__init__({
            "trades": [{"id": f["exchange_fill_id"], "strategy_id": SID, **f} for f in stored],
            "strategies": [{"id": SID, "user_id": "u", "name": "S"}],
            "portfolio_strategies": [],
            "strategy_fills_reread_bounds": [
                {"strategy_id": SID, "api_key_id": "key-1", "unread_from": unread_from}
            ] if unread_from else [],
        })
        self.writes: list[tuple[str, Any]] = []

    def table(self, name: str) -> FakeQuery:
        return _Query(self, name)

    def rpc(self, name: str, *_a: Any, **_k: Any) -> Any:
        raise AssertionError(f"the nightly fills read must call no RPC, it called {name}")

    def fill_ids(self) -> set[str]:
        return {r["exchange_fill_id"] for r in self.tables["trades"]}


def _fill(fill_id: str, age: timedelta, exchange: str = "bybit") -> dict[str, Any]:
    return {
        "exchange": exchange, "exchange_fill_id": fill_id, "symbol": "BTCUSDT", "side": "buy",
        "price": 100.0, "quantity": 1.0, "cost": 100.0, "is_fill": True,
        "timestamp": (NOW - age).isoformat(),
    }


async def _run(
    db: _Db, monkeypatch: pytest.MonkeyPatch, *, fetched: Any, exchange: str = "bybit",
    flags: dict[str, Any] | None = None, load_markets: AsyncMock | None = None,
) -> tuple[Any, AsyncMock, MagicMock]:
    monkeypatch.setattr(job_worker, "_RAW_TRADE_INGESTION_ENABLED", True)
    ctx = MagicMock()
    ctx.exchange = MagicMock(markets=None, load_markets=load_markets or AsyncMock(), close=AsyncMock())
    ctx.supabase = db
    ctx.key_row = {"id": "key-1", "exchange": exchange}
    fetch = AsyncMock(side_effect=fetched) if isinstance(fetched, Exception) else AsyncMock(return_value=fetched)
    report = MagicMock(status="clean", discrepancy_count=0, discrepancies=[], strategy_id=SID)
    diff = MagicMock(return_value=report)
    with patch("services.job_worker._exchange_preflight", new=AsyncMock(return_value=ctx)), patch(
        "services.job_worker.fetch_raw_trades", new=fetch
    ), patch(
        "services.job_worker.get_and_clear_last_dq_flags", new=MagicMock(return_value=flags or {})
    ), patch("services.reconciliation.diff_strategy_fills", new=diff), patch(
        "services.job_worker.log_audit_event", new=MagicMock()
    ):
        try:
            result: Any = await run_reconcile_strategy_job(
                {"id": "job-1", "kind": "reconcile_strategy", "strategy_id": SID}
            )
        except BybitTradeWindowIncomplete as exc:
            result = exc
    return result, fetch, diff


@pytest.mark.asyncio
async def test_the_nightly_job_stores_every_fill_since_the_last_stored_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    last = _fill("last", timedelta(days=5))
    # another venue's newer fill (the strategy moved exchange) must not move the start
    db = _Db([last, _fill("other-venue", timedelta(days=2), exchange="okx")])
    new = [_fill("n1", timedelta(hours=3)), _fill("n2", timedelta(days=4))]

    result, fetch, diff = await _run(db, monkeypatch, fetched=[*new, last])

    assert result.outcome == DispatchOutcome.DONE
    assert fetch.await_args is not None
    since = fetch.await_args.kwargs["since_ms"]
    assert since == int(datetime.fromisoformat(last["timestamp"]).timestamp() * 1000)
    assert db.fill_ids() == {"last", "other-venue", "n1", "n2"}
    # both sides of the diff cover the same 24 hours
    assert [f["exchange_fill_id"] for f in diff.call_args.kwargs["exchange_fills"]] == ["n1"]
    assert [f["exchange_fill_id"] for f in diff.call_args.kwargs["db_fills"]] == ["n1"]
    # the night's derive and the published row are out of reach (`_Db.rpc` raises on an enqueue)
    assert {t for t, _ in db.writes} == {"trades", "reconciliation_reports"}


@pytest.mark.asyncio
async def test_a_stored_funding_settlement_moves_the_start_but_is_no_missing_fill(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An earlier release stored Bybit funding settlements as fills. The read that stored one was
    complete up to it, so the next read may start there. The venue read leaves settlements out, so
    in the diff a stored one would look like a fill the venue does not know, and raise an alert."""
    funding = {**_fill("funding", timedelta(hours=2)), "raw_data": {"execType": "Funding"}}
    trade = {**_fill("trade", timedelta(hours=5)), "raw_data": {"execType": "Trade"}}
    db = _Db([trade, funding, _fill("no-raw", timedelta(hours=6))])

    _, fetch, diff = await _run(db, monkeypatch, fetched=[trade, _fill("new", timedelta(hours=1))])

    assert fetch.await_args is not None
    assert fetch.await_args.kwargs["since_ms"] <= datetime.fromisoformat(funding["timestamp"]).timestamp() * 1000
    assert [f["exchange_fill_id"] for f in diff.call_args.kwargs["db_fills"]] == ["no-raw", "trade", "new"]
    assert db.fill_ids() == {"funding", "trade", "no-raw", "new"}


@pytest.mark.asyncio
async def test_a_bybit_read_stopped_by_its_budget_keeps_the_completed_windows_and_still_refuses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A long catch-up takes several attempts. Each keeps what it completed, so the next starts later."""
    db = _Db([_fill("last", timedelta(days=60))])
    stop = BybitTradeWindowIncomplete("deadline")
    stop.completed_fills = [_fill("w1", timedelta(days=55))]

    result, _, diff = await _run(db, monkeypatch, fetched=stop)

    assert result is stop, "an incomplete read must not be reported as a finished reconcile"
    assert db.fill_ids() == {"last", "w1"}
    diff.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("exchange", "flags", "kept"),
    [
        ("okx", {"sync_truncated_okx": True}, set()),
        # the venue no longer serves the days right after the last stored fill
        ("okx", {"okx_fills_reach_clamped": True}, set()),
        ("binance", {"binance_fills_reach_clamped": True}, set()),
        # quantities are contracts, not coins, and a stored row is never corrected
        ("okx", {"okx_unknown_ctval": True}, set()),
        ("binance", {"binance_partial_symbols": ["ETHUSDT"]}, set()),
        # complete through ten hours ago: the newer fill may have an unread one before it
        ("binance", {"binance_deadline_symbols": ["ETHUSDT"],
                     "binance_read_through_ms": int((NOW - timedelta(hours=10)).timestamp() * 1000)}, {"old"}),
        ("binance", {"binance_deadline_symbols": ["ETHUSDT"]}, set()),
    ],
)
async def test_nothing_is_stored_past_a_span_the_read_lost(
    monkeypatch: pytest.MonkeyPatch, exchange: str, flags: dict[str, Any], kept: set[str]
) -> None:
    db = _Db([_fill("last", timedelta(days=2), exchange=exchange)])
    fetched = [_fill("new", timedelta(hours=1), exchange), _fill("old", timedelta(hours=20), exchange)]

    await _run(db, monkeypatch, fetched=fetched, exchange=exchange, flags=flags)

    assert db.fill_ids() == {"last"} | kept


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("stored", "exchange"),
    [
        pytest.param([], "bybit", id="no-stored-fill"),
        pytest.param([_fill("last", timedelta(days=5), "deribit")], "deribit", id="deribit"),
    ],
)
async def test_the_read_and_the_table_stay_as_they_were(
    monkeypatch: pytest.MonkeyPatch, stored: list[dict[str, Any]], exchange: str
) -> None:
    """No stored fill: 24 hours alone would start the record in its middle, and the next sync would
    seed from it. Deribit keeps exactly what it has."""
    db = _Db(stored)

    _, fetch, _ = await _run(
        db, monkeypatch, fetched=[_fill("new", timedelta(hours=1), exchange)], exchange=exchange
    )

    assert "new" not in db.fill_ids()
    assert fetch.await_args is not None
    age_ms = NOW.timestamp() * 1000 - fetch.await_args.kwargs["since_ms"]
    assert age_ms <= 24 * 3_600_000 + 1


def test_batches_are_written_oldest_first_so_a_failure_leaves_no_hole() -> None:
    """OKX answers newest first. A failed second batch must leave the OLDER fills stored: stored the
    other way round, the next read would start after the ones that were lost."""
    import asyncio

    upserted: list[list[dict[str, Any]]] = []

    class _Failing:
        def table(self, _name: str) -> "_Failing":
            return self

        def upsert(self, batch: list[dict[str, Any]], **_k: Any) -> "_Failing":
            if upserted:
                raise RuntimeError("second batch")
            upserted.append(batch)
            return self

        def execute(self) -> None:
            return None

    fills = [_fill(f"f{i}", timedelta(minutes=i)) for i in range(150)]  # newest first
    with pytest.raises(RuntimeError, match="second batch"):
        asyncio.run(job_worker._store_fills_since_last(_Failing(), SID, fills, {}))
    stored = {r["exchange_fill_id"] for r in upserted[0]}
    assert stored == {f"f{i}" for i in range(50, 150)}


@pytest.mark.asyncio
async def test_a_recorded_unread_span_stops_the_store_until_a_sync_reads_it(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A sync that lost a span records where it starts. Storing newer fills would hide the hole
    behind a panel that looks current."""
    db = _Db(
        [_fill("last", timedelta(days=2))], unread_from=(NOW - timedelta(days=40)).isoformat()
    )
    await _run(db, monkeypatch, fetched=[_fill("new", timedelta(hours=1))])
    assert db.fill_ids() == {"last"}
    assert any(r.levelname == "ERROR" and "unread since" in r.message for r in caplog.records)


@pytest.mark.asyncio
async def test_new_fills_of_a_never_synced_strategy_are_reported(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    await _run(_Db([]), monkeypatch, fetched=[_fill("new", timedelta(hours=1))])
    assert any(r.levelname == "ERROR" and "needs a sync" in r.message for r in caplog.records)
    caplog.clear()
    await _run(_Db([]), monkeypatch, fetched=[])
    assert not [r for r in caplog.records if r.levelname == "ERROR"]


@pytest.mark.asyncio
async def test_binance_reads_back_past_the_daily_symbol_discovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A symbol first traded yesterday morning may be known only after today's snapshot, when the
    other symbols' newest fill is already a day past its opening fill."""
    last = _fill("last", timedelta(hours=2), "binance")
    _, fetch, _ = await _run(_Db([last]), monkeypatch, fetched=[], exchange="binance")
    assert fetch.await_args is not None
    last_ms = int(datetime.fromisoformat(last["timestamp"]).timestamp() * 1000)
    assert fetch.await_args.kwargs["since_ms"] <= last_ms - 2 * 86_400_000


@pytest.mark.asyncio
@pytest.mark.parametrize("age", [83, 84.5])
async def test_the_binance_look_back_stays_inside_what_the_venue_serves(
    monkeypatch: pytest.MonkeyPatch, age: float
) -> None:
    """Binance serves 85 days. A start before that is refused, every night, though the last stored
    fill itself could still be continued from."""
    last = _fill("last", timedelta(days=age), "binance")
    _, fetch, _ = await _run(_Db([last]), monkeypatch, fetched=[], exchange="binance")
    assert fetch.await_args is not None
    since = fetch.await_args.kwargs["since_ms"]
    assert since > (NOW - timedelta(days=85)).timestamp() * 1000
    assert since <= int(datetime.fromisoformat(last["timestamp"]).timestamp() * 1000)


@pytest.mark.asyncio
async def test_okx_markets_are_loaded_before_the_read_that_needs_the_contract_sizes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """ccxt raises a TypeError on OKX after it has set the markets; the read goes on."""
    load = AsyncMock(side_effect=TypeError("'<' not supported"))
    db = _Db([_fill("last", timedelta(days=2), "okx")])
    await _run(db, monkeypatch, fetched=[_fill("new", timedelta(hours=1), "okx")],
               exchange="okx", load_markets=load)
    load.assert_awaited_once()
    assert db.fill_ids() == {"last", "new"}
