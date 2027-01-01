"""Phase 308: a Bybit account with a debt is valued net of it, and is not refused for having one.

WHY: capital is what is left once every position is closed; it can be several coins, one of them
negative (founder 2026-12-30). Bybit states a debt in two places. Borrowed money is ``spotBorrow``
beside a gross ``walletBalance``. A futures loss larger than the coin held is a NEGATIVE
``walletBalance``, and ``borrowAmount`` names it a second time ("spot liabilities + derivatives
liabilities"). Taking ``borrowAmount`` off as well would count that debt twice.

Each account goes through the derive's own two reads (``_compose_bybit``: its anchor, then the
mark) and the D-04 comparison between them. Every figure is invented and typed by hand.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock

import pytest

from services import equity_reconstruction
from services.equity_reconstruction import read_marked_equity_usd
from services.exchange import fetch_bybit_stable_wallet_with_status
from tests.fixtures.bybit_uta_rows import uta_coin, uta_item
from tests.test_nav_marks_bybit_uta import UtaVenue, _compose_bybit

_BTC = uta_coin("BTC", "2", price="80000")  # the stored close _compose_bybit uses is 80000 too


def _venue(coins: list[dict[str, Any]], *, equity: str, total_wallet: str, **tickers: float) -> UtaVenue:
    """ccxt's ``total`` is each coin's ``walletBalance`` as it stands, borrowed money included."""
    return UtaVenue(
        item=uta_item(coins, totalEquity=equity, totalWalletBalance=total_wallet) | {"accountType": "UNIFIED"},
        wallet={c["coin"]: float(c["walletBalance"]) for c in coins},
        tickers={"BTC": 80000.0, **tickers},
    )


async def test_a_settled_futures_loss_is_taken_off_once() -> None:
    """2 BTC at 80,000 and a USDT wallet of -3,000 with 500 open profit: 160,000 - 3,000 + 500 =
    157,500, of which 500 is open. ``borrowAmount`` 2,500 is the same debt again, not a second one.
    The account total carries Bybit's 2% BTC haircut: 156,800 - 3,000."""
    venue = _venue(
        [_BTC, uta_coin("USDT", "-3000", upl="500", borrow="2500")], equity="157500", total_wallet="153800",
    )
    got, anchor, _ = await _compose_bybit(venue)
    assert anchor == 157000.0
    assert not isinstance(got, str), got
    assert (got.nav_usd, got.open_pnl_usd) == (157500.0, 500.0)


async def test_borrowed_dollars_are_a_debt_not_a_holding() -> None:
    """500 USDT in the wallet with 3,500 borrowed is -3,000: 160,000 - 3,000 = 157,000, nothing open.
    Bybit's account total sums the wallet before the loan: 160,500, without a haircut."""
    venue = _venue(
        [_BTC, uta_coin("USDT", "500", spot_borrow="3500", borrow="3500")], equity="157000", total_wallet="160500",
    )
    got, anchor, _ = await _compose_bybit(venue)
    assert anchor == 157000.0
    assert not isinstance(got, str), got
    assert (got.nav_usd, got.open_pnl_usd) == (157000.0, 0.0)


async def test_a_loan_and_a_settled_loss_in_one_coin() -> None:
    """-200 in the wallet and 1,000 borrowed is -1,200: 160,000 - 1,200 = 158,800."""
    venue = _venue(
        [_BTC, uta_coin("USDT", "-200", spot_borrow="1000", borrow="1200")], equity="158800", total_wallet="159800",
    )
    got, anchor, _ = await _compose_bybit(venue)
    assert anchor == 158800.0
    assert not isinstance(got, str), got
    assert (got.nav_usd, got.open_pnl_usd) == (158800.0, 0.0)


async def test_a_loan_that_is_still_in_the_wallet_changes_nothing() -> None:
    """3,500 borrowed and not spent: the coin nets to 0 and the account is its 2 BTC."""
    venue = _venue(
        [_BTC, uta_coin("USDT", "3500", spot_borrow="3500", borrow="3500")], equity="160000", total_wallet="160300",
    )
    got, anchor, _ = await _compose_bybit(venue)
    assert anchor == 160000.0
    assert not isinstance(got, str), got
    assert (got.nav_usd, got.open_pnl_usd) == (160000.0, 0.0)


async def test_a_borrowed_bitcoin_is_a_debt_at_its_price() -> None:
    """100,000 USDT less 0.5 BTC owed: 60,320 at Bybit's price of 79,360. The comparison with the
    anchor prices the BTC at the stored close on both sides: 100,000 - 40,000 = 60,000."""
    venue = _venue(
        [uta_coin("USDT", "100000"), uta_coin("BTC", "0", spot_borrow="0.5", borrow="0.5", price="79360")],
        equity="60320", total_wallet="100000", BTC=79360.0,
    )
    marked = await read_marked_equity_usd(venue, "bybit", btc_close=80000.0)
    assert marked == (60320.0, 0.0, 60000.0)
    got, anchor, _ = await _compose_bybit(venue)
    assert anchor == 60000.0
    assert not isinstance(got, str), got
    assert got.nav_usd == 60320.0


async def test_a_borrowed_coin_the_anchor_does_not_count_stays_refused() -> None:
    """5 ETH owed at 3,000 is in the mark's wallet (85,000) and not in the derive's anchor (100,000)."""
    venue = _venue(
        [uta_coin("USDT", "100000"), uta_coin("ETH", "0", spot_borrow="5", borrow="5", price="3000")],
        equity="85000", total_wallet="100000", ETH=3000.0,
    )
    got, anchor, _ = await _compose_bybit(venue)
    assert anchor == 100000.0
    assert got == "wallet_basis_mismatch"


async def test_a_debt_appears_without_a_gain_or_a_loss_and_interest_is_a_cost() -> None:
    """The same account on four reads. Settling the open loss moves it into the wallet, and a loan
    adds money and debt alike: neither moves the capital. 2 USDT of interest lowers it by 2."""
    reads = [
        (uta_coin("USDT", "1000", upl="-4000", borrow="3000"), "157000", "161000"),
        (uta_coin("USDT", "-3000", borrow="3000"), "157000", "157000"),
        (uta_coin("USDT", "2000", spot_borrow="5000", borrow="5000"), "157000", "162000"),
        (uta_coin("USDT", "1998", spot_borrow="5000", borrow="5000"), "156998", "161998"),
    ]
    navs: list[float] = []
    for row, equity, total_wallet in reads:
        got, _, _ = await _compose_bybit(_venue([_BTC, row], equity=equity, total_wallet=total_wallet))
        assert not isinstance(got, str), got
        navs.append(got.nav_usd)
    assert navs == [157000.0, 157000.0, 157000.0, 156998.0]


_DEBT = uta_coin("USDT", "-3000", borrow="3000")


@pytest.mark.parametrize(
    ("coins", "equity", "total_wallet", "token"),
    [
        # A reply whose debt is NOT in the wallet balance: the formula above would not hold for it.
        ([_BTC, {**_DEBT, "walletBalance": "0"}], "157000", "160000", "uta_totals_unreadable"),
        # The same, left out of the account total too, so that no sum gives it away.
        (
            [_BTC, {**uta_coin("USDT", "0", borrow="3000"), "unrealisedPnl": "-3000"}],
            "160000", "156800", "uta_totals_unreadable",
        ),
        # A debt without a value, small enough for the comparison with our own wallet.
        ([uta_coin("USDC", "1000000"), {**_DEBT, "usdValue": "0"}], "1000000", "1000000", "uta_totals_unreadable"),
        ([_BTC, {**_DEBT, "unrealisedPnl": ""}], "157000", "157000", "uta_totals_unreadable"),
        # The rows do not add up to the account.
        ([_BTC, _DEBT], "160000", "157000", "uta_totals_unreadable"),
        # Bybit's price of the coin is not ours: 2 x 76,000 against 2 x 80,000.
        ([uta_coin("BTC", "2", price="76000"), _DEBT], "149000", "149000", "uta_wallet_mismatch"),
        # The account total is above everything the rows hold, the loan included.
        (
            [_BTC, uta_coin("USDT", "500", spot_borrow="3500", borrow="3500")],
            "157000", "163500", "uta_wallet_mismatch",
        ),
        ([_BTC, {**_DEBT, "spotBorrow": ""}], "157000", "157000", "uta_totals_unreadable"),
        ([_BTC, {**_DEBT, "spotBorrow": "n/a"}], "157000", "157000", "balance_error"),
        ([_BTC, {**_DEBT, "borrowAmount": ""}], "157000", "157000", "uta_totals_unreadable"),
    ],
    ids=[
        "debt-outside-the-wallet", "debt-in-no-figure", "debt-without-a-value", "open-profit-unread", "rows-against-total", "price-against-ours",
        "total-above-the-loan", "spot-part-missing", "spot-part-garbled", "debt-missing",
    ],
)
async def test_a_debt_that_does_not_add_up_is_still_refused(
    coins: list[dict[str, Any]], equity: str, total_wallet: str, token: str,
) -> None:
    venue = _venue(coins, equity=equity, total_wallet=total_wallet)
    assert await read_marked_equity_usd(venue, "bybit", btc_close=80000.0) == token


async def test_a_loan_does_not_make_an_unread_wallet_readable() -> None:
    venue = _venue([_BTC, {**_DEBT, "walletBalance": "0", "spotBorrow": "3000"}], equity="157000", total_wallet="160000")
    venue.wallet["USDT"] = None  # type: ignore[assignment]
    assert await fetch_bybit_stable_wallet_with_status(venue) == (None, True)  # type: ignore[arg-type]


async def test_a_large_unpriced_debt_is_not_dust(monkeypatch: pytest.MonkeyPatch) -> None:
    """Binance sizes an unpriced coin by its newest price: 5 owed at 100 is half of 1,000."""
    monkeypatch.setattr(
        equity_reconstruction, "_read_newest_priced", AsyncMock(return_value=("2026-12-01", 100.0))
    )
    unpriced = {"SOL"}
    await equity_reconstruction._drop_binance_dust_unpriced(
        unpriced, {"USDT": 1000.0, "SOL": -5.0}, 1000.0, None, "alloc", ["key"]
    )
    assert unpriced == {"SOL"}
