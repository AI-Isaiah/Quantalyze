"""293: which keys a book keeps when they go silent, and which keys it leaves out by name.

A connected key that returned nothing last night still holds its capital. Only a key the job
names as departed or exited may leave the book. And an account that holds exactly nothing and
never traded is left out by name; it must not hide the rest of the book. Every expected figure
is computed by hand from the fixture.
"""
from __future__ import annotations

from typing import Any

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity
from services.external_flows import ExternalFlow
from tests.test_derive_allocator_equity_job import (
    _build_ctx,
    _patches,
    _persisted_ki_payload,
)

DAYS = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"]


def _series(days: list[str], values: list[float]) -> pd.Series:
    return pd.Series(values, index=days, dtype="float64")


def _old_key_silent(**kwargs: Any) -> dict[str, Any]:
    """OLD ends on day 3 at 110 USD (+10% that day). NEW starts on day 4 and ends on day 5 at
    44 USD (+10% that day, so 40 USD on day 4). They share no day."""
    return compose_allocator_equity(
        {"OLD": _series(DAYS[:3], [0.0, 0.0, 0.10]), "NEW": _series(DAYS[3:], [0.0, 0.10])},
        {"OLD": [], "NEW": []},
        {"OLD": 110.0, "NEW": 44.0},
        **kwargs,
    )


def test_a_connected_key_silent_before_a_new_key_starts_keeps_its_last_level() -> None:
    """D3. Two silent nights and a new account used to drop OLD: AUM read 44 instead of 154."""
    payload = _old_key_silent()

    assert payload["is_trustworthy"] is True
    assert [(p["date"], round(p["equity_usd"], 9)) for p in payload["curve"]] == [
        (DAYS[0], 100.0),
        (DAYS[1], 100.0),
        (DAYS[2], 110.0),
        (DAYS[3], 150.0),
        (DAYS[4], 154.0),
    ]
    assert {t["api_key_id"]: (t["level_usd"], t["priced_through"]) for t in payload["key_terminals"]} == {
        "NEW": (pytest.approx(44.0), DAYS[4]),
        "OLD": (pytest.approx(110.0), DAYS[2]),
    }
    # Day 4: OLD carries at 0% and NEW joins, so 0%. Day 5: 4 USD earned on 150 USD.
    assert {r["date"]: r["r"] for r in payload["returns"]} == {
        DAYS[1]: 0.0,
        DAYS[2]: pytest.approx(0.10),
        DAYS[3]: 0.0,
        DAYS[4]: pytest.approx(4.0 / 150.0),
    }
    # The carry is named, as it is when the two keys share a day.
    assert "stale_mark_carry" in payload["degrade_reasons"]
    assert "unclassified_rotation" not in payload["degrade_reasons"]


def test_the_same_key_leaves_the_book_when_the_job_names_it_departed() -> None:
    """The other half of the rule: a departed key's capital leaves, and is no loss."""
    payload = _old_key_silent(departed_end_by_key={"OLD": DAYS[2]})

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(44.0)
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["NEW"]
    assert payload["returns"][-1] == {"date": DAYS[4], "r": pytest.approx(0.10)}


def test_a_departed_and_a_silent_key_that_end_together_are_told_apart() -> None:
    """GONE and OLD both end on day 3. Only GONE leaves: 110 + 44 stay."""
    payload = compose_allocator_equity(
        {
            "GONE": _series(DAYS[:3], [0.0, 0.0, 0.0]),
            "OLD": _series(DAYS[:3], [0.0, 0.0, 0.10]),
            "NEW": _series(DAYS[3:], [0.0, 0.10]),
        },
        {"GONE": [], "OLD": [], "NEW": []},
        {"GONE": 500.0, "OLD": 110.0, "NEW": 44.0},
        departed_end_by_key={"GONE": DAYS[2]},
    )

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(154.0)
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["NEW", "OLD"]


async def _null_reason_for(
    balance: dict[str, Any],
    *,
    returns: pd.Series | None = None,
    flows: list[ExternalFlow] | None = None,
) -> Any:
    """The word a Binance key's derive stores, with the REAL equity reader over ``balance``."""
    from unittest.mock import AsyncMock, patch

    from services.job_worker import run_derive_broker_dailies_job

    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": "binance", "user_id": "alloc-owner"}, strategy_row=None
    )
    ctx.exchange.fetch_balance = AsyncMock(return_value=balance)
    patches = _patches(ctx, key_mode=True, returns=_no_returns() if returns is None else returns)
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.ccxt_flows.ccxt_rows_to_dated_flows", new=lambda *a, **k: list(flows or [])
    ):
        await run_derive_broker_dailies_job(
            {"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-eq"}
        )
    payload = _persisted_ki_payload(capture)
    assert payload["anchor_usd"] is None
    return payload["anchor_null_reason"]


def _no_returns() -> pd.Series:
    return pd.Series([], index=pd.DatetimeIndex([]), dtype="float64")


def _wiped_out() -> pd.Series:
    """Funded on day 1, everything lost on day 2: one measured return."""
    return pd.Series([float("nan"), -1.0], index=pd.to_datetime(["2026-03-01", "2026-03-02"]))


EMPTY_WALLET = {"total": {"USDT": 0.0, "BTC": 0.0}}
EMPTY_OKX = {"data": [{"totalEq": "0", "upl": "0", "details": []}]}
DEPOSIT = [ExternalFlow(utc_day_iso="2026-03-01", usd_signed=10_000.0)]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("venue", "balance", "empty"),
    [
        pytest.param("binance", EMPTY_WALLET, True, id="binance_empty"),
        pytest.param("bybit", EMPTY_WALLET, True, id="bybit_empty"),
        pytest.param("okx", EMPTY_OKX, True, id="okx_empty"),
        # The reader answers None for these too. None of them is an empty account.
        pytest.param("binance", {"total": {"USDT": 0.0, "BTC": 2.0}}, False, id="only_btc"),
        pytest.param("binance", {"total": {"USDT": 0.0, "BTC": None}}, False, id="unreadable_coin"),
        pytest.param("binance", {}, False, id="no_total"),
        pytest.param("bybit", {"total": {"USDT": -50.0}}, False, id="debt"),
        pytest.param("okx", {"data": [{"totalEq": "-50", "upl": "0"}]}, False, id="okx_debt"),
        pytest.param("okx", {"data": []}, False, id="okx_no_reading"),
    ],
)
async def test_only_a_reading_of_exactly_nothing_proves_an_account_empty(
    venue: str, balance: dict[str, Any], empty: bool
) -> None:
    """D1. Every one of these readings has equity None, so None alone proves nothing. The proof is
    read once: it never carries over to the next account."""
    from unittest.mock import AsyncMock

    from services.exchange import (
        fetch_account_equity_and_upnl_usd,
        get_and_clear_last_account_empty,
    )

    exchange = AsyncMock()
    exchange.fetch_balance = AsyncMock(return_value=balance)
    exchange.private_get_account_balance = AsyncMock(return_value=balance)
    equity, *_rest = await fetch_account_equity_and_upnl_usd(exchange, venue)
    assert equity is None
    assert get_and_clear_last_account_empty() is empty
    assert get_and_clear_last_account_empty() is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("balance", "extra", "reason"),
    [
        pytest.param(EMPTY_WALLET, {}, "dust", id="never_funded"),
        pytest.param({"total": {"USDT": 0.0, "BTC": 2.0}}, {}, "balance_error", id="only_btc"),
        # Empty now, but it held money: the loss must keep showing as a problem.
        pytest.param(EMPTY_WALLET, {"returns": _wiped_out()}, "balance_error", id="wiped_out"),
        pytest.param(EMPTY_WALLET, {"flows": DEPOSIT}, "balance_error", id="funded_once"),
    ],
)
async def test_only_an_empty_account_that_never_held_money_is_dust(
    balance: dict[str, Any], extra: dict[str, Any], reason: str
) -> None:
    """D1. A new account nobody has funded is left out by name. Anything else that reads as no
    equity may be real money or a real loss, so it keeps blocking the book."""
    assert await _null_reason_for(balance, **extra) == reason


@pytest.mark.asyncio
@pytest.mark.parametrize("empty_total", [{"USDT": 0.0, "BTC": 0.0}, {}], ids=["zeros", "no_coins"])
@pytest.mark.parametrize("failed", ["none", "trades", "flows"])
async def test_an_empty_wallet_whose_trades_or_flows_could_not_be_read_is_never_dust(
    failed: str, empty_total: dict[str, float]
) -> None:
    """D1. "No flow and no return day" is a proof only when both reads worked. A failed one ends the
    derive before it stores any inputs for the key, so no word is stored and the book stays held."""
    import asyncio
    from unittest.mock import AsyncMock, patch

    from services.job_worker import run_derive_broker_dailies_job

    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": "binance", "user_id": "alloc-owner"}, strategy_row=None
    )
    ctx.exchange.fetch_balance = AsyncMock(return_value={"total": empty_total})
    patches = _patches(ctx, key_mode=True, returns=_no_returns())
    flags = {"daily_pnl_truncated_binance": True} if failed == "trades" else {}
    transfers = AsyncMock(
        side_effect=asyncio.TimeoutError() if failed == "flows" else None, return_value=[]
    )
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.job_worker.get_and_clear_last_dq_flags", return_value=flags
    ), patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=transfers):
        result = await run_derive_broker_dailies_job(
            {"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-eq"}
        )
    if failed == "none":
        assert _persisted_ki_payload(capture)["anchor_null_reason"] == "dust"
        return
    assert result.outcome.name == "FAILED"
    assert "dust" not in repr(capture["upserts"])
    assert "key_inputs:key-eq" not in repr(capture["upserts"])


@pytest.mark.asyncio
async def test_an_empty_second_key_no_longer_hides_the_book() -> None:
    """D1, end to end over the word the writer stores: the book is the other key's, and the empty
    key is named."""
    reason = await _null_reason_for(EMPTY_WALLET)
    payload = compose_allocator_equity(
        {"A": _series(DAYS[:3], [0.0, 0.0, 0.10])},
        {"A": [], "EMPTY": []},
        {"A": 110.0, "EMPTY": None},
        {"EMPTY": reason},
    )

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(110.0)
    assert payload["key_omissions"] == [{"api_key_id": "EMPTY", "reason": "dust"}]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("balance", "reason"),
    [
        pytest.param({"USDC": 0.0}, "dust", id="cash_read_as_nothing"),
        # The equity map reads a missing field as 0.0, so 0.0 alone is not a reading.
        pytest.param({}, "nonpositive", id="cash_not_in_the_answer"),
    ],
)
async def test_a_deribit_account_is_empty_only_when_every_cash_balance_was_read(
    balance: dict[str, float], reason: str
) -> None:
    from unittest.mock import AsyncMock, MagicMock

    from services.deribit_ingest import DeribitNativeAccountState
    from services.job_worker import run_derive_broker_dailies_job
    from tests.test_mtm_single_key import _apply, _base_patches, _ctx, _ledger_meta, _report

    ctx, capture = _ctx(strategy_row=None, key_mode=True)
    state = DeribitNativeAccountState(
        native_equity={"USDC": 0.0},
        native_upnl={"USDC": 0.0},
        collapsed_equity_usd=0.0,
        collapsed_upnl_usd=0.0,
        balance_error=False,
        upnl_unreadable=False,
        native_options_value={},
        native_balance=balance,
    )
    patches = _base_patches(
        ctx,
        key_mode=True,
        ledger_mock=AsyncMock(return_value=(MagicMock(), _report(has_option_activity=False))),
        combine_mock=MagicMock(return_value=(_no_returns(), _ledger_meta())),
        state_spy=AsyncMock(return_value=state),
    )
    with _apply(patches):
        await run_derive_broker_dailies_job(
            {"id": "j-drb", "kind": "derive_broker_dailies", "api_key_id": "key-drb"}
        )
    assert _persisted_ki_payload(capture)["anchor_null_reason"] == reason


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("balance", "reason"),
    [
        pytest.param(0.0, "dust", id="nothing_in_it"),
        pytest.param(500.0, "nonpositive", id="an_open_loss_ate_the_balance"),
    ],
)
async def test_an_mt5_account_is_empty_only_when_its_balance_is_nothing_too(
    monkeypatch: pytest.MonkeyPatch, balance: float, reason: str
) -> None:
    from unittest.mock import AsyncMock, patch

    import services.mt5_concurrency as mt5_conc
    from services.job_worker import run_derive_broker_dailies_job
    from tests.test_mt5_derive_branch import (
        _apply,
        _build_ctx as _mt5_build_ctx,
        _FakeMt5Transport,
    )

    monkeypatch.setenv("MT5_ENABLED", "true")
    ctx, capture = _mt5_build_ctx(
        _FakeMt5Transport(
            account={"equity": 0.0, "balance": balance, "currency": "USD", "login": 123456},
            deals=[],
        )
    )
    ctx.strategy_row = None
    mt5_conc.reset_terminal_state_for_tests()
    try:
        with _apply([
            patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
            patch("services.job_worker.aclose_exchange", new=AsyncMock()),
            patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        ]):
            await run_derive_broker_dailies_job(
                {"id": "j-mt5", "kind": "derive_broker_dailies", "api_key_id": "key-mt5"}
            )
    finally:
        mt5_conc.reset_terminal_state_for_tests()
    assert _persisted_ki_payload(capture)["anchor_null_reason"] == reason
