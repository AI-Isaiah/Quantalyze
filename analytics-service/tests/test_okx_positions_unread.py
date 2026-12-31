"""Phase 292: an OKX poll without its positions never lands beside the day's earlier positions.

Its balances then include the open profit, and the earlier position rows carry it too. The book
total is what the account is worth, so it is checked through the reader's own per-row rule.
"""
from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock

import ccxt.async_support as ccxt
import pytest

import services.allocator_positions as ap
import services.job_worker as jw
from services import audit
from services.holding_equity import holding_equity_contribution
from tests.test_allocator_positions import _okx_balance_payload, _okx_detail, real_okx_parse_balance

POSITION = {
    "venue": "okx", "symbol": "BTCUSDT", "holding_type": "derivative", "side": "long",
    "quantity": 0.1, "value_usd": 6000.0, "entry_price": 58000.0, "mark_price": 60000.0,
    "unrealized_pnl_usd": 200.0, "raw_payload": {},
}


async def _okx(ccy: str, cash: str, eq: str) -> AsyncMock:
    """An OKX client whose balance reply went through ccxt's real parser."""
    exchange = AsyncMock()
    exchange.id = "okx"
    exchange.fetch_balance = AsyncMock(return_value=await real_okx_parse_balance(
        _okx_balance_payload([_okx_detail(ccy, cash_bal=cash, upl="0", eq=eq)])))
    exchange.fetch_tickers = AsyncMock(return_value={"FOO/USDT": {"last": None}})
    return exchange


class _Store:
    """The key's rows of today, written by the real persist step's upsert key."""

    def __init__(self) -> None:
        self.rows: dict[str, dict[str, Any]] = {}
        self.key_updates: list[dict[str, Any]] = []

    def table(self, name: str) -> MagicMock:
        tbl = MagicMock()
        if name == "allocator_holdings":
            tbl.upsert.side_effect = lambda rows, on_conflict: (
                self.rows.update({r["symbol"]: r for r in rows}), MagicMock())[1]
            read = tbl.select.return_value
            read.eq.return_value = read
            read.limit.return_value = read
            read.execute.side_effect = lambda: MagicMock(
                data=[r for r in self.rows.values() if r["holding_type"] == "derivative"][:1])
        if name == "api_keys":
            tbl.update.side_effect = lambda row: (self.key_updates.append(row), MagicMock())[1]
        return tbl

    def equity(self) -> float:
        return sum(holding_equity_contribution(r) or 0.0 for r in self.rows.values())


@pytest.fixture
def poll(monkeypatch: pytest.MonkeyPatch, api_key_row_factory: Any) -> Any:
    store = _Store()
    supabase = MagicMock()
    supabase.table.side_effect = store.table

    async def _run(cash: str, eq: str, positions: Any) -> jw.DispatchResult:
        exchange = await _okx("USDT", cash, eq)
        ctx = jw._ExchangeContext(
            supabase=supabase, strategy_row=None, exchange=exchange,
            key_row=api_key_row_factory(id="key", user_id="owner", exchange="okx"),
        )
        monkeypatch.setattr(jw, "_allocator_key_preflight", AsyncMock(return_value=ctx))
        monkeypatch.setattr(ap, "_fetch_derivative_rows", AsyncMock(side_effect=positions))
        monkeypatch.setattr(audit, "log_audit_event", MagicMock())
        return await jw.run_poll_allocator_positions_job(
            {"id": "job", "api_key_id": "key", "kind": "poll_allocator_positions"})

    return store, _run


async def test_the_earlier_reading_is_kept_whole_and_the_poll_retries(poll: Any) -> None:
    store, run = poll
    assert (await run("1000", "1200", [[POSITION]])).outcome == jw.DispatchOutcome.DONE
    assert store.equity() == 1200.0

    result = await run("1000", "1200", ccxt.ExchangeNotAvailable("down"))

    assert store.equity() == 1200.0
    assert "BTCUSDT" in store.rows
    assert (result.outcome, result.error_kind) == (jw.DispatchOutcome.FAILED, "transient")
    assert store.key_updates[-1] == {
        "sync_status": "error",
        "sync_error": "Couldn't read open positions from OKX. Today's earlier reading is kept and "
                      "sync will retry automatically.",
    }


async def test_the_days_first_poll_still_stores_the_balances_with_the_profit(poll: Any) -> None:
    store, run = poll
    result = await run("1000", "1200", ccxt.ExchangeNotAvailable("down"))
    assert result.outcome == jw.DispatchOutcome.DONE
    assert store.equity() == 1200.0
    assert store.key_updates[-1]["sync_status"] == "complete_with_warnings"


async def test_the_rule_survives_a_second_warning(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ap, "_fetch_derivative_rows", AsyncMock(side_effect=ccxt.ExchangeNotAvailable("x")))
    _rows, warning = await ap.fetch_allocator_holdings("okx", await _okx("FOO", "5", "5"))
    assert isinstance(warning, ap.OkxPositionsUnreadNote)
    assert ap.SPOT_PRICE_GAP_NOTE.format(venue="OKX") in warning
