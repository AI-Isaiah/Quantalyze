"""Phase 309 FLOWCARRY PR B: a Binance account is read as ONE wallet figure, spot plus USDⓈ-M futures.

Why it matters: a derive's flows and P&L cover the whole account. An anchor that covers part of it
(USDT only, spot only) divides a day's P&L by too small a base, and the published return is too big.
Every expected figure is typed from the scenario, never computed by the code under test.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import ccxt.async_support as ccxt
import pytest

from services.broker_dailies import combine_realized_and_funding
from services.exchange import (
    create_exchange,
    fetch_account_equity_and_upnl_usd,
    fetch_usdt_balance_with_status,
    read_wallet_balance,
)


def _row(asset: str, balance: str, upnl: str = "0") -> dict[str, Any]:
    """One row of ``GET /fapi/v3/balance`` in the shape Binance documents."""
    return {
        "accountAlias": "SgsR", "asset": asset, "balance": balance, "crossWalletBalance": balance,
        "crossUnPnl": upnl, "availableBalance": balance, "maxWithdrawAmount": balance,
        "marginAvailable": True, "updateTime": 1617939110373,
    }


def _venue(spot: dict[str, float], futures: Any, venue_id: str = "binance") -> MagicMock:
    ex = MagicMock()
    ex.id = venue_id
    ex.fetch_balance = AsyncMock(return_value={"total": spot, "info": {"accountType": "SPOT"}})
    if isinstance(futures, Exception):
        ex.fapiPrivateV3GetBalance = AsyncMock(side_effect=futures)
    else:
        ex.fapiPrivateV3GetBalance = AsyncMock(return_value=futures)
    return ex


async def test_the_futures_wallet_is_added_coin_by_coin_without_its_open_profit() -> None:
    ex = _venue(
        {"USDT": 1000.0, "BTC": 0.5},
        [_row("USDT", "250.5", upnl="99"), _row("USDC", "40"), _row("BNB", "0.00000000")],
    )
    balance = await read_wallet_balance(ex)
    assert balance["total"] == {"USDT": 1250.5, "BTC": 0.5, "USDC": 40.0}
    assert balance["info"] == {"accountType": "SPOT"}


async def test_every_other_venue_is_the_plain_balance_read() -> None:
    ex = _venue({"USDT": 1000.0}, [_row("USDT", "5")], venue_id="bybit")
    assert (await read_wallet_balance(ex))["total"] == {"USDT": 1000.0}
    ex.fapiPrivateV3GetBalance.assert_not_awaited()


# After one good private call ccxt raises DDoSProtection for ``-2015``, never AuthenticationError.
_REFUSED = ccxt.DDoSProtection(
    'binance {"code":-2015,"msg":"Invalid API-key, IP, or permissions for action."}'
)


async def test_the_key_card_reads_the_same_two_wallets() -> None:
    """The stored key balance is the USDT coin (Phase 231), over both wallets."""
    ex = _venue({"USDT": 500.0, "USDC": 7.0}, [_row("USDT", "100000")])
    assert await fetch_usdt_balance_with_status(ex) == (100500.0, False)
    assert await fetch_usdt_balance_with_status(_venue({"USDT": 500.0}, _REFUSED)) == (None, True)


@pytest.mark.parametrize(
    "futures",
    [
        _REFUSED,
        ccxt.NetworkError("timed out"),
        ccxt.AuthenticationError('binance {"code":-2014,"msg":"API-key format invalid."}'),
        {"code": -1000},
        [{"asset": "USDT"}],
        [_row("USDT", "nan")],
    ],
    ids=["refused-2015", "network", "bad-key", "not-a-list", "no-balance-field", "not-finite"],
)
async def test_a_futures_read_that_fails_is_never_a_spot_only_anchor(futures: Any) -> None:
    """Fail loud: the anchor reports a read error, never the 1000 that happens to sit in spot."""
    ex = _venue({"USDT": 1000.0}, futures)
    assert await fetch_account_equity_and_upnl_usd(ex, "binance") == (None, True, 0.0, False)


async def test_usdc_and_futures_collateral_are_both_in_the_anchor() -> None:
    """The booked case: 53,000 USDT and 50,000 USDC, here split over the two wallets. On the
    USDT-only anchor a 500-a-day account read about 0.96% where 0.5% was earned."""
    ex = _venue({"USDT": 3000.0, "USDC": 50000.0}, [_row("USDT", "50000")])
    equity, error, wedge, unreadable = await fetch_account_equity_and_upnl_usd(ex, "binance")
    assert (equity, error, wedge, unreadable) == (103000.0, False, 0.0, False)
    records = [
        {
            "exchange": "binance", "symbol": "PORTFOLIO", "side": "buy", "price": 1000.0,
            "quantity": 1, "fee": 0, "fee_currency": "USDT", "timestamp": f"{day}T00:00:00+00:00",
            "order_type": "daily_pnl",
        }
        for day in ("2026-03-01", "2026-03-02", "2026-03-03")
    ]
    returns, _meta = combine_realized_and_funding(records, [], account_balance=equity)
    # 1000/100000, 1000/101000, 1000/102000: the account opened at 103,000 less three days' gain.
    assert [round(float(v), 6) for v in returns.dropna()][-2:] == [0.009901, 0.009804]


async def test_the_installed_ccxt_signs_the_futures_balance_endpoint() -> None:
    """The implicit method exists on the pinned ccxt and reaches the documented path."""
    ex = create_exchange("binance", "k", "s")
    try:
        with patch.object(ex, "fetch", new=AsyncMock(return_value=[])) as sent:
            await ex.fapiPrivateV3GetBalance()
        assert sent.await_args is not None
        assert sent.await_args.args[0].startswith("https://fapi.binance.com/fapi/v3/balance?")
    finally:
        await ex.close()
