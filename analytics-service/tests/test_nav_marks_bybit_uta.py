"""Phase 167.2.1.1.1 NAVMTM plan 18 - the Bybit mark is the Unified Trading Account's own total.

D-17 (founder 2026-10-26, "Use Bybit's account total"): on a UTA 2.0 account the wallet-balance
read the derive already makes carries ``totalWalletBalance``, ``totalMarginBalance`` and
``totalEquity`` across USDT, USDC and inverse perpetuals, futures and options. The Bybit mark
takes its NAV and open profit from those totals with NO position walk, and refuses by name
whenever the totals cannot describe the account.

D-18 ("Yes, include option value"): ``nav_usd = totalEquity`` (wallet + perp and futures open
profit + option value), ``open_pnl_usd = totalEquity - totalWalletBalance``, ``wallet_usd =
totalWalletBalance``. ``totalMarginBalance`` (= wallet + perp uPnL, no option value) is never the
NAV.

Why each check can fail (the drills D-CC, D-ISO, D-BOR, D-UW, D-OPT and D-POS neuter one source line
each and name the test that must go RED; the SUMMARY records the RED output):

- the venue's own status/margin mode, never ccxt's cached default of 6 (a missing field must refuse);
- an isolated-margin account's account-wide fields are not applicable (Bybit doc), so refuse;
- a debt must be stated in full and add up (Phase 308, ``test_bybit_debt_mark.py``);
- the venue's ``totalWalletBalance`` must agree with OUR independently priced wallet;
- the nav is ``totalEquity``, not ``totalMarginBalance``;
- the reader makes no positions call.

Every expected number is a literal typed from the fake venue payload with its arithmetic beside it.
"""
from __future__ import annotations

import logging
import math
from typing import Any
from unittest.mock import AsyncMock

import ccxt
import pytest

from services.equity_reconstruction import (
    ForcedRebuildRefusedError,
    _drop_bybit_dust_unpriced,
    _fetch_current_equity,
    read_marked_equity_usd,
)
from services.exchange import fetch_account_equity_and_upnl_usd
from services.job_worker import DispatchOutcome
from services.nav_marks import MARK_REFUSAL_TOKENS, build_mark_read
from tests.fixtures.bybit_uta_rows import uta_coin, uta_item
from tests.test_nav_marks_l4_read import CLOSED_DAY, KEY, _bybit, _derive
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    FakeDb,
    T_0010,
    _key_inputs,
    _real_marks_writer,
)

ABSENT: Any = object()
"""Passed as a field value: the key is left out of the fake venue's response."""

D17_TOKENS = frozenset(
    {
        "account_mode_unsupported",
        "isolated_margin_unsupported",
        "borrow_present",
        "uta_totals_unreadable",
        "uta_wallet_mismatch",
    }
)


def _with(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    out = {**base, **over}
    return {k: v for k, v in out.items() if v is not ABSENT}


def _account_info(**over: Any) -> dict[str, Any]:
    return _with({"unifiedMarginStatus": 5, "marginMode": "REGULAR_MARGIN"}, over)


def _item(**over: Any) -> dict[str, Any]:
    """One wallet-balance list entry on coherent coin rows (Phase 301 UTAMARK): USDT wallet 1000
    with 50 of open profit and 50 of option value (equity 1100, usdValue 1100), BTC 0.01 priced by
    Bybit at 60040 (usdValue 600.4). Our wallet is 1000 + 0.01 x 60000 = 1600.0 (the ticker);
    Bybit's own unweighted coin-level wallet is 1000 + 600.4 = 1600.4, 0.4 of index/last basis,
    inside max(1.0, 0.005 x 1600.0). totalEquity 1700.4 = 1100 + 600.4; the typed totalWalletBalance
    1600.4 is read for finiteness only (it is no longer compared)."""
    return _with(
        uta_item(
            [
                uta_coin("USDT", "1000", upl="50", option="50"),
                uta_coin("BTC", "0.01", price="60040"),
            ],
            totalWalletBalance="1600.4",
            totalMarginBalance="1650.4",
            totalEquity="1700.4",
            totalPerpUPL="50.0",
        ),
        over,
    )


class UtaVenue:
    """A Bybit UTA fake that counts every call. ``fetch_positions`` is a SPY: the mark path must
    never call it (D-17), and a call is counted (not raised) so a neutered reader whose own
    ``except`` would swallow a raise is still caught by the count."""

    id = "bybit"

    def __init__(
        self,
        *,
        item: dict[str, Any] | None = None,
        account_info: Any = None,
        wallet: dict[str, float] | None = None,
        tickers: dict[str, float] | None = None,
        ticker_fails: frozenset[str] = frozenset(),
        balance_raises: bool = False,
        info_raises: bool = False,
        list_shape: Any = None,
        default_status: int | None = 6,
    ) -> None:
        self.item = _item() if item is None else item
        self.account_info = _account_info() if account_info is None else account_info
        self.wallet = {"USDT": 1000.0, "BTC": 0.01} if wallet is None else dict(wallet)
        self.tickers = {"BTC": 60000.0} if tickers is None else dict(tickers)
        self.ticker_fails = ticker_fails
        self.balance_raises = balance_raises
        self.info_raises = info_raises
        self.list_shape = list_shape
        # ccxt caches ``options["unifiedMarginStatus"]`` and defaults it to 6 when the field is
        # absent; a reader that consults it would believe a venue that said nothing.
        self.options: dict[str, Any] = {"unifiedMarginStatus": default_status}
        self.fetch_balance_calls = 0
        self.account_info_calls = 0
        self.fetch_positions_calls = 0
        self.ticker_calls: list[str] = []

    async def fetch_balance(self) -> dict[str, Any]:
        self.fetch_balance_calls += 1
        if self.balance_raises:
            raise ccxt.NetworkError("balance read failed sig=abc123")
        lst: Any = [self.item] if self.list_shape is None else self.list_shape
        return {"total": dict(self.wallet), "info": {"retCode": 0, "result": {"list": lst}}}

    async def privateGetV5AccountInfo(self) -> Any:  # noqa: N802 (ccxt's implicit method name)
        self.account_info_calls += 1
        if self.info_raises:
            raise ccxt.NetworkError("account info read failed sig=abc123")
        return {"retCode": 0, "retMsg": "OK", "result": self.account_info}

    async def fetch_positions(self, *_a: Any, **_k: Any) -> list[Any]:
        self.fetch_positions_calls += 1
        return []

    async def fetch_ticker(self, symbol: str) -> dict[str, Any]:
        self.ticker_calls.append(symbol)
        asset = symbol.split("/")[0]
        if asset in self.ticker_fails:
            raise ccxt.NetworkError("ticker read failed")
        return {"last": self.tickers[asset]}


# --------------------------------------------------------------------------------------
# Task 1 - the tracer: a UTA 2.0 key with USDC perps, an inverse position and an option
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_uta_total_is_the_bybit_mark() -> None:
    """D-17 as amended by Phase 301 (Q2): nav 1700.4 = totalEquity; open 100.0 = 1700.4 - 1600.4,
    where 1600.4 is Bybit's own unweighted coin-level wallet (1000 + 600.4 from the coin rows);
    the third element is that wallet with its BTC leg at the caller's stored close:
    1600.4 - 600.4 + 0.01 x 60000.0 = 1600.0. One balance read, one account-info read, one
    ticker (BTC), no positions."""
    ex = UtaVenue()
    out = await read_marked_equity_usd(ex, "bybit", btc_close=60000.0)
    assert out == pytest.approx((1700.4, 100.0, 1600.0), abs=1e-9)
    assert ex.fetch_positions_calls == 0, "D-17: the Bybit mark makes no positions call"
    assert (ex.fetch_balance_calls, ex.account_info_calls) == (1, 1)
    assert ex.ticker_calls == ["BTC/USDT"], "one ticker per held non-stable coin"


@pytest.mark.asyncio
async def test_option_value_is_in_the_nav() -> None:
    """D-18: totalEquity (1700.4) exceeds totalMarginBalance (1660.4) by 40.0 of option value.
    The nav is totalEquity, so the 40.0 is booked with the rest of the open profit (100.0 =
    1700.4 - 1600.4, Bybit's unweighted coin-level wallet)."""
    ex = UtaVenue(item=_item(totalMarginBalance="1660.4"))
    out = await read_marked_equity_usd(ex, "bybit", btc_close=60000.0)
    assert out == pytest.approx((1700.4, 100.0, 1600.0), abs=1e-9)
    assert not (isinstance(out, tuple) and out[0] == 1660.4)


@pytest.mark.parametrize(
    "usdt_wallet,expect",
    [(1600.0, (1700.4, 100.0)), (1000.0, "wallet_basis_mismatch")],
    ids=["wallet-within-tolerance", "derive-usdt-only"],
)
def test_bybit_mark_goes_through_build_mark_read(
    usdt_wallet: float, expect: tuple[float, float] | str
) -> None:
    """D-04 is unchanged. The derive's own Bybit wallet figure is USDT-ONLY
    (``fetch_usdt_balance_with_status``), so this account, whose BTC is worth 600.0 at the close of
    its 1600.0 comparator wallet, meets a USDT-only anchor of 1000.0 and is refused
    ``wallet_basis_mismatch``. The 1600.0 row is the anchor that counts BTC at the same close
    (plan 03 builds it); the arithmetic of the pass edge, not a figure production passes yet."""
    got = build_mark_read(
        venue="bybit", marked_at=T_0010, equity=None, open_pnl=None,
        balance_error=False, upnl_unreadable=False,
        marked_equity=(1700.4, 100.0, 1600.0), usdt_wallet_usd=usdt_wallet,
    )
    if isinstance(expect, str):
        assert got == expect
    else:
        assert not isinstance(got, str)
        assert (got.nav_usd, got.open_pnl_usd) == expect


@pytest.mark.asyncio
async def test_forced_rebuild_path_keeps_its_perp_upl_check() -> None:
    """The history-rebuild forced path is unchanged, its ``totalPerpUPL`` cross-check included:
    positions sum 25.0, the account reports 90 -> positions_unreadable (plan 15's fixture)."""
    with pytest.raises(ForcedRebuildRefusedError, match="positions_unreadable"):
        await _fetch_current_equity(
            _bybit(total_perp_upl="90"), "bybit", refuse_unread_positions=True
        )
    total, partial = await _fetch_current_equity(
        _bybit(), "bybit", refuse_unread_positions=True
    )
    assert total == 1025.0 and partial.wallet_total_usd == 1000.0  # type: ignore[attr-defined]


@pytest.mark.asyncio
async def test_the_derive_stores_the_uta_total_and_makes_no_positions_call() -> None:
    """End to end through the derive on a stable-only account (the derive's anchor mock, 1600.0,
    needs no close: a BTC-holding stored-mark derive is plan 04's tracer). USDT wallet 1600 with
    its 100 of open profit in the USDT row: Bybit's coin-level wallet is 1600, so the mark stores
    nav 1700.0 = totalEquity and open 1700.0 - 1600.0 = 100.0."""
    db = FakeDb()
    item = uta_item(
        [uta_coin("USDT", "1600", upl="50", option="50")],
        totalWalletBalance="1600.0", totalMarginBalance="1650.0",
        totalEquity="1700.0", totalPerpUPL="50.0",
    )
    ex = UtaVenue(wallet={"USDT": 1600.0}, item=item)
    result, capture, _combine = await _derive(db, ex, venue="bybit", derive_usdt=1600.0)
    assert result.outcome == DispatchOutcome.DONE
    row = db.marks[(KEY, CLOSED_DAY)]
    assert row["nav_usd"] == 1700.0 and row["open_pnl_usd"] == pytest.approx(100.0, abs=1e-9)
    assert row["venue"] == "bybit" and row["native_unit"] == "USD"
    assert ex.fetch_positions_calls == 0
    assert (ex.fetch_balance_calls, ex.account_info_calls) == (1, 1)
    assert "nav_mark_refusal" not in _key_inputs(capture)

    # W3: the closed day's mark is stored, so a second derive reads nothing at all.
    again = UtaVenue(item=_item(totalEquity="9999.0"))  # never read: the stored row wins
    await _derive(db, again, venue="bybit", derive_usdt=1600.0)
    assert (again.fetch_balance_calls, again.account_info_calls, again.fetch_positions_calls) == (0, 0, 0)
    assert again.ticker_calls == []


@pytest.mark.asyncio
async def test_non_usdt_collateral_beyond_tolerance_stays_refused_by_name() -> None:
    """D-04 (W3): the derive's wallet is 1000.0 and this account's ETH adds 600.0 (0.2 x 3000),
    so the stored mark would book ETH as the first marked day's return: refused, nothing written.
    ETH is outside the anchor by Q2's "BTC": a basis that truly diverges stays refused by name."""
    db = FakeDb()
    item = uta_item(
        [uta_coin("USDT", "1000", upl="50", option="50"), uta_coin("ETH", "0.2", price="3000")],
        totalWalletBalance="1600.0", totalMarginBalance="1650.0",
        totalEquity="1700.0", totalPerpUPL="50.0",
    )
    ex = UtaVenue(item=item, wallet={"USDT": 1000.0, "ETH": 0.2}, tickers={"ETH": 3000.0})
    result, capture, _combine = await _derive(db, ex, venue="bybit", derive_usdt=1000.0)
    assert result.outcome == DispatchOutcome.DONE
    assert db.marks == {}
    assert _key_inputs(capture)["nav_mark_refusal"] == "wallet_basis_mismatch"


@pytest.mark.asyncio
async def test_a_stablecoin_only_account_needs_no_ticker() -> None:
    ex = UtaVenue(
        wallet={"USDT": 1000.0, "USDC": 200.0},
        item=uta_item(
            [uta_coin("USDT", "1000", upl="40"), uta_coin("USDC", "200")],
            totalWalletBalance="1200.0", totalMarginBalance="1230.0", totalEquity="1240.0",
            totalPerpUPL="40.0",
        ),
    )
    out = await read_marked_equity_usd(ex, "bybit")
    # nav 1240.0 = 1040 + 200; open 1240.0 - 1200.0 = 40.0; wallet 1000 + 200 = 1200.0
    assert out == (1240.0, 40.0, 1200.0)
    assert ex.ticker_calls == []


@pytest.mark.asyncio
async def test_binance_is_unchanged_by_plan_18() -> None:
    """Binance stays L4 as written: wallet + summed position uPnL, one positions call."""
    from tests.test_nav_marks_l4_read import _binance

    ex = _binance()
    assert await read_marked_equity_usd(ex, "binance") == (1025.0, 25.0, 1000.0)
    assert ex.fetch_positions_calls == 1


def test_the_d17_tokens_are_in_the_closed_refusal_set() -> None:
    assert D17_TOKENS <= MARK_REFUSAL_TOKENS


# --------------------------------------------------------------------------------------
# Task 2 - every D-17 refusal by name
# --------------------------------------------------------------------------------------

_NAN = float("nan")


def _btc_usd_item(usd_value: str, **over: Any) -> dict[str, Any]:
    """The default entry with the BTC row's usdValue set to ``usd_value`` and totalEquity typed to
    1100 + that value, so the rows' usdValue sum equals totalEquity and Bybit's unweighted
    coin-level wallet is 1000 + ``usd_value``."""
    coins = [
        uta_coin("USDT", "1000", upl="50", option="50"),
        {**uta_coin("BTC", "0.01"), "usdValue": usd_value},
    ]
    total_equity = str(1100 + float(usd_value))
    return _with(
        uta_item(
            coins, totalWalletBalance="1600.4", totalMarginBalance="1650.4",
            totalEquity=total_equity, totalPerpUPL="50.0",
        ),
        over,
    )

_REFUSAL_CASES: list[tuple[str, dict[str, Any], str]] = [
    # unifiedMarginStatus: only a venue-reported 5 or 6 passes.
    ("status-1-classic", {"account_info": _account_info(unifiedMarginStatus=1)}, "account_mode_unsupported"),
    ("status-3-uta1", {"account_info": _account_info(unifiedMarginStatus=3)}, "account_mode_unsupported"),
    ("status-4-uta1-pro", {"account_info": _account_info(unifiedMarginStatus=4)}, "account_mode_unsupported"),
    ("status-absent", {"account_info": _account_info(unifiedMarginStatus=ABSENT)}, "account_mode_unsupported"),
    ("status-text", {"account_info": _account_info(unifiedMarginStatus="abc")}, "account_mode_unsupported"),
    ("status-null", {"account_info": _account_info(unifiedMarginStatus=None)}, "account_mode_unsupported"),
    ("status-bool", {"account_info": _account_info(unifiedMarginStatus=True)}, "account_mode_unsupported"),
    ("status-no-result", {"account_info": {}}, "account_mode_unsupported"),
    # marginMode
    ("isolated", {"account_info": _account_info(marginMode="ISOLATED_MARGIN")}, "isolated_margin_unsupported"),
    ("margin-absent", {"account_info": _account_info(marginMode=ABSENT)}, "uta_totals_unreadable"),
    ("margin-unknown", {"account_info": _account_info(marginMode="NEW_MODE")}, "uta_totals_unreadable"),
    ("margin-not-text", {"account_info": _account_info(marginMode=3)}, "uta_totals_unreadable"),
    # borrowing
    (
        # 308: a debt is valued (test_bybit_debt_mark.py), but not one whose spot part is unstated.
        "borrow-without-its-spot-part",
        {"item": _item(coin=[
            {"coin": "USDT", "borrowAmount": "0"}, {"coin": "BTC", "borrowAmount": "0.5"},
        ])},
        "uta_totals_unreadable",
    ),
    (
        "borrow-text",
        {"item": _item(coin=[{"coin": "USDT", "borrowAmount": "x"}, {"coin": "BTC", "borrowAmount": "0"}])},
        "uta_totals_unreadable",
    ),
    (
        "borrow-absent",
        {"item": _item(coin=[{"coin": "USDT"}, {"coin": "BTC", "borrowAmount": "0"}])},
        "uta_totals_unreadable",
    ),
    (
        "borrow-nan",
        {"item": _item(coin=[{"coin": "USDT", "borrowAmount": "NaN"}, {"coin": "BTC", "borrowAmount": "0"}])},
        "uta_totals_unreadable",
    ),
    ("coin-list-absent", {"item": _item(coin=ABSENT)}, "uta_totals_unreadable"),
    ("coin-list-not-a-list", {"item": _item(coin={"USDT": 1})}, "uta_totals_unreadable"),
    ("coin-row-not-a-dict", {"item": _item(coin=["USDT"])}, "uta_totals_unreadable"),
    # totals
    ("equity-absent", {"item": _item(totalEquity=ABSENT)}, "uta_totals_unreadable"),
    ("equity-nan", {"item": _item(totalEquity="NaN")}, "uta_totals_unreadable"),
    ("equity-inf", {"item": _item(totalEquity="inf")}, "uta_totals_unreadable"),
    ("equity-none", {"item": _item(totalEquity=None)}, "uta_totals_unreadable"),
    ("equity-empty", {"item": _item(totalEquity="")}, "uta_totals_unreadable"),
    ("equity-float-nan", {"item": _item(totalEquity=_NAN)}, "uta_totals_unreadable"),
    ("wallet-total-absent", {"item": _item(totalWalletBalance=ABSENT)}, "uta_totals_unreadable"),
    ("wallet-total-inf", {"item": _item(totalWalletBalance="-inf")}, "uta_totals_unreadable"),
    # our own wallet pricing vs Bybit's coin-level wallet W_u: tolerance max(1.0, 0.005 x 1600.0)
    # = 8.0. The BTC row's usdValue moves W_u (1000 + usdValue) and totalEquity (1100 + usdValue)
    # together; no close is passed because the mismatch is judged before the close is needed.
    ("wallet-mismatch", {"item": _btc_usd_item("650.0")}, "uta_wallet_mismatch"),  # W_u 1650.0
    ("wallet-mismatch-low", {"item": _btc_usd_item("590.0")}, "uta_wallet_mismatch"),  # W_u 1590.0
    ("wallet-mismatch-edge", {"item": _btc_usd_item("608.1")}, "uta_wallet_mismatch"),  # W_u 1608.1
    # our ticker read failed: unknown equity, never compared against an undercount
    ("ticker-failed", {"ticker_fails": frozenset({"BTC"})}, "wallet_unpriced"),
    # reads
    ("balance-raises", {"balance_raises": True}, "balance_error"),
    ("account-info-raises", {"info_raises": True}, "balance_error"),
    ("balance-no-list", {"list_shape": []}, "balance_error"),
    ("balance-list-not-a-list", {"list_shape": {"a": 1}}, "balance_error"),
    ("balance-entry-not-a-dict", {"list_shape": ["x"]}, "balance_error"),
    ("account-info-not-a-dict", {"account_info": ["x"]}, "balance_error"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "kw,token", [(c[1], c[2]) for c in _REFUSAL_CASES], ids=[c[0] for c in _REFUSAL_CASES]
)
async def test_every_uta_refusal_is_named_and_makes_no_positions_call(
    kw: dict[str, Any], token: str
) -> None:
    ex = UtaVenue(**kw)
    assert await read_marked_equity_usd(ex, "bybit") == token
    assert token in MARK_REFUSAL_TOKENS
    assert ex.fetch_positions_calls == 0


@pytest.mark.asyncio
async def test_a_refused_account_is_refused_before_any_ticker_read() -> None:
    """The structural refusals (mode, margin mode, borrow, totals) cost no price read."""
    for kw in (
        {"account_info": _account_info(unifiedMarginStatus=3)},
        {"account_info": _account_info(marginMode="ISOLATED_MARGIN")},
        {"item": _item(coin=[{"coin": "BTC", "borrowAmount": "0.5"}])},
        {"item": _item(totalEquity="NaN")},
    ):
        ex = UtaVenue(**kw)
        assert isinstance(await read_marked_equity_usd(ex, "bybit"), str)
        assert ex.ticker_calls == []


@pytest.mark.asyncio
async def test_ccxt_default_is_never_read() -> None:
    """ccxt caches ``options["unifiedMarginStatus"]`` and defaults it to 6 when the field is
    absent from /v5/account/info. A venue that reported nothing is not a UTA 2.0 account."""
    ex = UtaVenue(account_info=_account_info(unifiedMarginStatus=ABSENT), default_status=6)
    assert ex.options["unifiedMarginStatus"] == 6
    assert await read_marked_equity_usd(ex, "bybit") == "account_mode_unsupported"
    # ...and the converse: a venue that reports 3 is refused whatever ccxt cached.
    ex2 = UtaVenue(account_info=_account_info(unifiedMarginStatus=3), default_status=6)
    assert await read_marked_equity_usd(ex2, "bybit") == "account_mode_unsupported"
    # ...and a reported 5 or 6 passes whatever ccxt cached.
    for status in (5, 6, "5"):
        ex3 = UtaVenue(account_info=_account_info(unifiedMarginStatus=status), default_status=1)
        assert await read_marked_equity_usd(ex3, "bybit", btc_close=60000.0) == pytest.approx(
            (1700.4, 100.0, 1600.0), abs=1e-9
        )


@pytest.mark.asyncio
async def test_portfolio_margin_is_a_uta_2_account() -> None:
    ex = UtaVenue(account_info=_account_info(marginMode="PORTFOLIO_MARGIN"))
    assert await read_marked_equity_usd(ex, "bybit", btc_close=60000.0) == pytest.approx(
        (1700.4, 100.0, 1600.0), abs=1e-9
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "btc_usd,ok",
    [("607.9", True), ("608", True), ("592", True), ("608.1", False), ("591.9", False)],
)
async def test_wallet_cross_check_tolerance_edges(btc_usd: str, ok: bool) -> None:
    """max(1.0, 0.005 x |our wallet 1600.0|) = 8.0: 8.0 apart is inside, a tenth more is refused.

    Our wallet is exactly 1000 + 0.0625 x 9600.0 = 1600.0 and the tolerance exactly 8.0. The BTC
    quantity is 1/16 (a power of two), so usdValue / equity x walletBalance returns the usdValue
    bit for bit and the two boundary rows (W_u 1608.0 and 1592.0) sit at exactly 8.0 and stay
    inside. totalEquity is typed 1100 + the usdValue. totalWalletBalance is typed 1590.0, a haircut
    figure under every W_u here (it is collateral-weighted, so it is never above W_u: review F2)."""
    coins = [
        uta_coin("USDT", "1000", upl="50", option="50"),
        {**uta_coin("BTC", "0.0625"), "usdValue": btc_usd},
    ]
    typed_equity = {"607.9": "1707.9", "608": "1708", "592": "1692", "608.1": "1708.1", "591.9": "1691.9"}
    item = uta_item(
        coins, totalWalletBalance="1590.0", totalMarginBalance="1650.0",
        totalEquity=typed_equity[btc_usd], totalPerpUPL="50.0",
    )
    ex = UtaVenue(item=item, wallet={"USDT": 1000.0, "BTC": 0.0625}, tickers={"BTC": 9600.0})
    out = await read_marked_equity_usd(ex, "bybit", btc_close=9600.0)
    if ok:
        typed_wallet = {"607.9": 1607.9, "608": 1608.0, "592": 1592.0}[btc_usd]
        assert isinstance(out, tuple)
        # W_cmp = W_u - BTC leg + 0.0625 x 9600.0 = 1000 + 600 = 1600.0
        assert out[2] == 1600.0
        # open profit = typed totalEquity - typed W_u (1000 + usdValue) = 100.0
        assert out[1] == pytest.approx(float(typed_equity[btc_usd]) - typed_wallet, abs=1e-9)
    else:
        assert out == "uta_wallet_mismatch"


@pytest.mark.asyncio
async def test_unpriced_is_judged_before_the_wallet_comparison() -> None:
    """Our wallet is an undercount when a ticker failed (BTC 600.0 missing against Bybit's
    coin-level wallet 1600.4), so the honest token is wallet_unpriced, not a mismatch against a
    number we know is short."""
    ex = UtaVenue(ticker_fails=frozenset({"BTC"}))
    assert await read_marked_equity_usd(ex, "bybit") == "wallet_unpriced"
    assert ex.ticker_calls == ["BTC/USDT"]


@pytest.mark.asyncio
async def test_the_figures_returned_are_finite_and_a_refusal_never_returns_a_tuple() -> None:
    out = await read_marked_equity_usd(UtaVenue(), "bybit", btc_close=60000.0)
    assert isinstance(out, tuple) and all(math.isfinite(v) for v in out)


@pytest.mark.asyncio
@pytest.mark.parametrize("which", ["balance", "info"])
async def test_venue_error_text_never_reaches_the_log(
    caplog: pytest.LogCaptureFixture, which: str
) -> None:
    """Logs carry the exception class and a token, never the venue's text (a signature rides
    ccxt error text)."""
    ex = UtaVenue(balance_raises=which == "balance", info_raises=which == "info")
    with caplog.at_level(logging.DEBUG):
        assert await read_marked_equity_usd(ex, "bybit") == "balance_error"
    text = " ".join(r.getMessage() for r in caplog.records)
    assert "exc_class=NetworkError" in text
    for venue_text in ("abc123", "sig=", "balance read failed", "account info read failed"):
        assert venue_text not in text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "kw,token",
    [
        ({"account_info": _account_info(unifiedMarginStatus=3)}, "account_mode_unsupported"),
        ({"item": _item(coin=[{"coin": "BTC", "borrowAmount": "0.5"}])}, "uta_totals_unreadable"),
        ({"balance_raises": True}, "balance_error"),
    ],
    ids=["mode", "borrow", "balance"],
)
async def test_a_refusal_writes_nothing_and_the_derive_still_finishes(
    kw: dict[str, Any], token: str
) -> None:
    db = FakeDb()
    result, capture, _combine = await _derive(db, UtaVenue(**kw), venue="bybit", derive_usdt=1600.0)
    assert result.outcome == DispatchOutcome.DONE
    assert db.marks == {}
    payload = _key_inputs(capture)
    assert payload["nav_mark_refusal"] == token
    assert "nav_mark" not in payload


@pytest.mark.asyncio
async def test_the_dry_run_sequence_for_a_uta_key() -> None:
    """The call sequence plan 11's dry run makes: read_marked_equity_usd (with the close the derive
    holds), the derive's own wallet figure, build_mark_read. The anchor counts BTC at the same
    close (60000.0): an anchor of 1600.0 marks nav 1700.4, a USDT-only anchor of 1000.0 is refused
    ``wallet_basis_mismatch``."""
    ex = UtaVenue()
    marked = await read_marked_equity_usd(ex, "bybit", btc_close=60000.0)
    for anchor, expect in ((1600.0, 1700.4), (1000.0, "wallet_basis_mismatch")):
        got = build_mark_read(
            venue="bybit", marked_at=T_0010, equity=None, open_pnl=None,
            balance_error=False, upnl_unreadable=False,
            marked_equity=marked, usdt_wallet_usd=anchor,
        )
        if isinstance(expect, str):
            assert got == expect
        else:
            assert not isinstance(got, str) and got.nav_usd == expect


# --------------------------------------------------------------------------------------
# Review WR-04 (mark-path half): a dust coin with no usable ticker must not refuse the mark
# --------------------------------------------------------------------------------------


def _dust_coins(usd_value: Any) -> list[dict[str, Any]]:
    """USDT, BTC and a DUST coin of 5.0 units whose ticker answers ``last`` 0.0. Bybit's own
    per-coin ``usdValue`` (a string; ``ABSENT`` leaves it out) is the size the dust floor judges."""
    dust = _with({**uta_coin("DUST", "5", price="0.1"), "usdValue": usd_value}, {})
    return [
        uta_coin("USDT", "1000", upl="50", option="50"),
        uta_coin("BTC", "0.01", price="60040"),
        dust,
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "usd_value,refused",
    [("0.5", False), ("5.0", True), (ABSENT, True)],
    ids=["below-the-floor", "above-the-floor", "no-usd-value-reported"],
)
async def test_an_unpriced_dust_coin_does_not_refuse_the_mark(usd_value: Any, refused: bool) -> None:
    """Floor = DUST_FLOOR_SHARE 0.001 x totalEquity 1700.9 = 1.7009. DUST's ticker answers a
    last of 0.0, so we cannot price it. Bybit reports it as 0.5 of USD value: below the floor,
    so the mark is read from Bybit's totals (nav 1700.9, open 100.0 = 1700.9 - W_u 1600.9; our
    wallet 1600.0 is 0.9 from Bybit's coin-level wallet, inside the 8.0 tolerance; the comparator
    wallet restates the BTC leg at the close: 1600.9 - 600.4 + 0.01 x 60000.0 = 1600.5). At 5.0 it
    is above the floor, and with no usdValue at all we cannot size it: both still refuse
    wallet_unpriced."""
    ex = UtaVenue(
        wallet={"USDT": 1000.0, "BTC": 0.01, "DUST": 5.0},
        tickers={"BTC": 60000.0, "DUST": 0.0},
        item=_item(
            totalWalletBalance="1600.9", totalMarginBalance="1650.9", totalEquity="1700.9",
            coin=_dust_coins(usd_value),
        ),
    )
    out = await read_marked_equity_usd(ex, "bybit", btc_close=60000.0)
    if refused:
        assert out == "wallet_unpriced"
    else:
        assert isinstance(out, tuple)
        assert out == (pytest.approx(1700.9), pytest.approx(100.0), pytest.approx(1600.5))


@pytest.mark.asyncio
async def test_an_unpriced_dust_coin_does_not_skip_the_anchor() -> None:
    """The reconstruct anchor prices the wallet through the same rule: the dust coin (0.5 against
    a floor of 0.001 x 1700.9) is left out of the unpriced set, so the anchor is not skipped; a
    coin Bybit sizes above the floor stays named."""
    for usd_value, named in (("0.5", set()), ("5.0", {"DUST"})):
        ex = _bybit(
            wallet={"USDT": 1000.0, "BTC": 0.01, "DUST": 5.0},
            tickers={"BTC": 60000.0, "DUST": 0.0},
            uta_totals={
                "totalWalletBalance": "1600.9", "totalMarginBalance": "1650.9",
                "totalEquity": "1700.9", "coin": _dust_coins(usd_value),
            },
        )
        _total, partial = await _fetch_current_equity(ex, "bybit")
        assert set(partial) == named


# --------------------------------------------------------------------------------------
# Review F3 (SF-M4 applied to the wallet pricer): a ticker failure is logged, a 429 propagates
# --------------------------------------------------------------------------------------


class _RateLimitedTickerVenue(UtaVenue):
    async def fetch_ticker(self, symbol: str) -> dict[str, Any]:
        self.ticker_calls.append(symbol)
        raise ccxt.RateLimitExceeded("ticker rate limited sig=abc123")


@pytest.mark.asyncio
async def test_a_rate_limited_ticker_reaches_the_callers_handlers() -> None:
    """A 429 on the BTC ticker is the venue asking us to back off, not "BTC has no price": it
    propagates from the Bybit mark read (the derive's handler stamps the cooldown and refuses as
    ``balance_error``, D-10) and from the anchor read (``_fetch_and_price_window``'s caller stamps the
    cooldown) instead of becoming a partial-set entry that reads as an unpriced coin."""
    with pytest.raises(ccxt.RateLimitExceeded):
        await read_marked_equity_usd(_RateLimitedTickerVenue(), "bybit")
    with pytest.raises(ccxt.RateLimitExceeded):
        await _fetch_current_equity(_RateLimitedTickerVenue(), "bybit")


@pytest.mark.asyncio
async def test_a_failed_ticker_read_logs_the_exception_class_and_no_coin_symbol(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A ticker that raises something other than a 429 still leaves the coin unpriced (the mark
    is refused by name), and the log says what kind of failure it was. The class only: ccxt error
    text can carry a request signature, and a coin symbol is one owner's holding (T-13, plan 15:
    never in a log line)."""
    ex = UtaVenue(ticker_fails=frozenset({"BTC"}))
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.equity_reconstruction"):
        out = await read_marked_equity_usd(ex, "bybit")
    assert out == "wallet_unpriced"
    messages = [r.getMessage() for r in caplog.records]
    lines = [m for m in messages if "fetch_ticker failed" in m]
    assert len(lines) == 1 and "NetworkError" in lines[0], caplog.text
    assert not any("BTC" in m for m in messages), messages
    assert not any("sig=abc123" in m or "ticker read failed" in m for m in messages)


# --------------------------------------------------------------------------------------
# Review F2: the dust clear and its unreadable-balance exit leave a record
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_clearing_the_unpriced_set_as_dust_is_logged_as_a_count_only(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Dropping an unpriced coin from the set changes a refusal into a mark, so it leaves one
    record. T-13 (plan 15: never in a log line): the record is the COUNT of coins dropped, with
    no coin symbol, no USD size (0.5) and no equity figure (1700.9)."""
    ex = UtaVenue(
        wallet={"USDT": 1000.0, "BTC": 0.01, "DUST": 5.0},
        tickers={"BTC": 60000.0, "DUST": 0.0},
        item=_item(
            totalWalletBalance="1600.9", totalMarginBalance="1650.9", totalEquity="1700.9",
            coin=_dust_coins("0.5"),
        ),
    )
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.equity_reconstruction"):
        out = await read_marked_equity_usd(ex, "bybit", btc_close=60000.0)
    assert isinstance(out, tuple)
    lines = [r.getMessage() for r in caplog.records if "dust floor" in r.getMessage()]
    assert len(lines) == 1, caplog.text
    assert "1 unpriced coin" in lines[0], lines[0]
    assert "DUST" not in lines[0] and "0.5" not in lines[0] and "1700.9" not in lines[0], lines[0]


def test_an_unreadable_balance_entry_is_logged_with_its_exception_class(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A balance without the wallet-balance entry cannot size any coin, so the unpriced set is
    left as it is; the log says the read failed and which exception class it was."""
    partial = {"DUST"}
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.equity_reconstruction"):
        _drop_bybit_dust_unpriced(partial, {"info": {}})
    assert partial == {"DUST"}
    assert any("KeyError" in r.getMessage() for r in caplog.records), caplog.text


# --------------------------------------------------------------------------------------
# Phase 301 UTAMARK plan 02: the wallet compared is Bybit's own UNWEIGHTED coin-level wallet
# --------------------------------------------------------------------------------------
#
# The probe (301-PROBE-RESULT.md) measured Bybit's account-level ``totalWalletBalance`` as
# collateral-weighted (an implied BTC haircut of 0.02, the tier table's) while the coin rows'
# ``usdValue`` sum equals ``totalEquity``. The gate therefore compares our ticker-priced wallet with
# W_u = sum of walletBalance x usdValue / equity over the coin rows, and the stored open profit is
# totalEquity - W_u. Every figure below is invented and exact in binary floating point.


def _haircut_item(**over: Any) -> dict[str, Any]:
    """A haircut-shaped reply (id-17's shape, invented figures): USDT wallet 25000 with 9000 of open
    profit (equity 34000), BTC 2.5 priced by Bybit at 50000 (usdValue 125000). totalEquity 159000 =
    34000 + 125000; totalPerpUPL 9000; totalWalletBalance 147500 = 25000 + 0.98 x 125000 (Bybit's
    2% BTC collateral haircut); totalMarginBalance 156500 = 147500 + 9000. Our ticker reads BTC
    50000, so our wallet is 25000 + 2.5 x 50000 = 150000; W_u = 25000 + 125000 = 150000."""
    return _with(
        uta_item(
            [uta_coin("USDT", "25000", upl="9000"), uta_coin("BTC", "2.5", price="50000")],
            totalWalletBalance="147500", totalMarginBalance="156500",
            totalEquity="159000", totalPerpUPL="9000",
        ),
        over,
    )


def _haircut_venue(**kw: Any) -> UtaVenue:
    kw.setdefault("item", _haircut_item())
    kw.setdefault("wallet", {"USDT": 25000.0, "BTC": 2.5})
    kw.setdefault("tickers", {"BTC": 50000.0})
    return UtaVenue(**kw)


@pytest.mark.asyncio
async def test_a_haircut_totalwalletbalance_no_longer_refuses() -> None:
    """SC-2, the tracer: id-17's shape (totalWalletBalance 2% under the coin rows' own sum) used to
    refuse ``uta_wallet_mismatch`` every night once BTC was held (|147500 - 150000| = 2500 against a
    750 tolerance). It marks now, end to end through ``build_mark_read``:
    nav 159000 = totalEquity, open 9000 = 159000 - W_u 150000, and W_cmp = 150000 - 125000 +
    2.5 x 49600.0 = 149000, which the anchor (25000 + 2.5 x 49600.0 = 149000) matches."""
    ex = _haircut_venue()
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == (159000.0, 9000.0, 149000.0)
    got = build_mark_read(
        venue="bybit", marked_at=T_0010, equity=None, open_pnl=None,
        balance_error=False, upnl_unreadable=False,
        marked_equity=out, usdt_wallet_usd=149000.0,
    )
    assert not isinstance(got, str), got
    assert got.nav_usd == 159000.0 and got.open_pnl_usd == 9000.0
    assert (ex.fetch_balance_calls, ex.account_info_calls) == (1, 1)
    assert ex.ticker_calls == ["BTC/USDT"] and ex.fetch_positions_calls == 0


@pytest.mark.asyncio
async def test_open_profit_equals_total_perp_upl_not_the_haircut_gap() -> None:
    """G3 (Q2's open-profit condition, confirmed by the probe): on a reply with no options or dated
    futures the stored open profit is the venue's OWN totalPerpUPL (9000, typed in the reply and
    never computed by the code under test), not totalEquity - totalWalletBalance (159000 - 147500
    = 11500, which carries the 2500 haircut)."""
    item = _haircut_item()
    ex = _haircut_venue(item=item)
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert isinstance(out, tuple)
    assert out[1] == float(item["totalPerpUPL"]) == 9000.0
    assert out[1] != 11500.0


@pytest.mark.asyncio
@pytest.mark.parametrize("btc_close", [49600.0, None], ids=["with-a-close", "no-close"])
async def test_a_real_price_disagreement_still_refuses_by_name(btc_close: float | None) -> None:
    """G2 (Q2: "A real mismatch still refuses by name, with no widened tolerance"): Bybit prices
    the BTC row at 52500 (usdValue 131250, 5% above our 50000 ticker) while the typed
    totalWalletBalance equals OUR wallet (150000) on purpose, so only the coin rows can disagree.
    W_u = 25000 + 131250 = 156250; |156250 - 150000| = 6250 > max(1, 0.005 x 150000) = 750:
    ``uta_wallet_mismatch``, judged before the close is needed (so with or without one)."""
    item = _haircut_item(
        coin=[uta_coin("USDT", "25000", upl="9000"), uta_coin("BTC", "2.5", price="52500")],
        totalWalletBalance="150000", totalEquity="165250", totalMarginBalance="159000",
    )
    out = await read_marked_equity_usd(_haircut_venue(item=item), "bybit", btc_close=btc_close)
    assert out == "uta_wallet_mismatch"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("total_wallet", "marks"),
    [
        ("151000", False),  # 1000 above W_u 150000, beyond max(1, 0.005 x 150000 = 750): refuse
        ("150500", True),   # 500 above W_u, inside the 750 wallet tolerance: allowed
        ("147500", True),   # the 2 % BTC haircut, below W_u: allowed
        ("100000", True),   # far below W_u: still the haircut side, never refused
    ],
    ids=["above-beyond-tolerance", "above-inside-tolerance", "haircut", "far-below"],
)
async def test_total_wallet_balance_is_capped_at_the_unweighted_wallet(
    total_wallet: str, marks: bool,
) -> None:
    """F2: ``totalWalletBalance`` is collateral-weighted, so it is never above Bybit's own unweighted
    coin-level wallet W_u (150000 on this reply). A stale or stitched account-level block that puts
    it more than the existing wallet tolerance ABOVE W_u refuses ``uta_wallet_mismatch``; at or below
    W_u (the haircut) the mark goes through."""
    ex = _haircut_venue(item=_haircut_item(totalWalletBalance=total_wallet))
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == ((159000.0, 9000.0, 149000.0) if marks else "uta_wallet_mismatch")


@pytest.mark.asyncio
async def test_a_coin_row_that_does_not_sum_to_total_equity_is_unreadable() -> None:
    """G4 (a): the base rows' usdValue sums to 159000 (34000 + 125000); a typed totalEquity of
    160000 is 1000 away, beyond max(1, 0.005 x 160000 = 800): a coin row is missing or the usdValue
    is not the equity-based figure, so the reply cannot be read."""
    ex = _haircut_venue(item=_haircut_item(totalEquity="160000"))
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == "uta_totals_unreadable"


@pytest.mark.asyncio
async def test_a_wallet_based_usd_value_with_a_small_open_profit_is_unreadable() -> None:
    """WR-03, the reviewer's reproduction: USDT only, wallet 100000, open profit 400, but Bybit's
    ``usdValue`` is the WALLET-based "100000" while the typed totalEquity is 100400. The rows' usdValue
    sum is off totalEquity by exactly the open profit, 400, which is under 0.5 % of equity (502) and
    would pass under the wallet tolerance and store an open profit of about 798. The usdValue sum
    has its own tight tolerance, max(0.01, 1e-6 x 100400 = 0.1004): ``uta_totals_unreadable``."""
    coin = {**uta_coin("USDT", "100000", upl="400"), "usdValue": "100000"}
    item = uta_item(
        [coin], totalWalletBalance="100000", totalMarginBalance="100400",
        totalEquity="100400", totalPerpUPL="400",
    )
    ex = UtaVenue(item=item, wallet={"USDT": 100000.0})
    out = await read_marked_equity_usd(ex, "bybit", btc_close=None)
    assert out == "uta_totals_unreadable"


def _without(row: dict[str, Any], key: str) -> dict[str, Any]:
    return {k: v for k, v in row.items() if k != key}


_BTC_ROW = uta_coin("BTC", "2.5", price="50000")  # equity 2.5, usdValue 125000.0
_USDT_ROW = uta_coin("USDT", "25000", upl="9000")  # equity 34000, usdValue 34000


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "coins",
    [
        # Bybit's equity "0" beside a held 2.5 BTC: the implied price is undefined (usdValue still
        # 125000, so the usdValue sum holds and the arm reaches the price rule).
        [_USDT_ROW, {**_BTC_ROW, "equity": "0"}],
        # A negative usdValue: the sum (34000 - 125000) is far from totalEquity.
        [_USDT_ROW, {**_BTC_ROW, "usdValue": "-125000"}],
        # A negative usdValue whose sum DOES hold (284000 - 125000 = 159000 = totalEquity), so the
        # arm reaches the negative-price rule and not the completeness check.
        [{**_USDT_ROW, "usdValue": "284000"}, {**_BTC_ROW, "usdValue": "-125000"}],
        # No usdValue on a coin with a balance.
        [_USDT_ROW, _without(_BTC_ROW, "usdValue")],
        # A walletBalance that is not a finite number.
        [_USDT_ROW, {**_BTC_ROW, "walletBalance": "NaN"}],
    ],
    ids=[
        "zero-equity", "negative-usd-value", "negative-price-sum-holds",
        "usd-value-absent", "wallet-balance-nan",
    ],
)
async def test_a_coin_with_wallet_and_an_undefined_price_is_unreadable(
    coins: list[dict[str, Any]],
) -> None:
    """G4 (b), (d): a coin with a non-zero walletBalance whose implied price usdValue / equity is
    undefined (zero equity), non-finite or negative, or whose field is missing, is
    ``uta_totals_unreadable`` and never a tuple, never a guessed or ticker-filled price."""
    ex = _haircut_venue(item=_haircut_item(coin=coins))
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == "uta_totals_unreadable"


@pytest.mark.asyncio
async def test_a_worthless_coin_at_zero_usd_value_still_marks() -> None:
    """G4 (c): Bybit reports usdValue "0" for a worthless DUST token (5 units, price 0). Our ticker
    read of it fails, so the unpriced set names it and ``_drop_bybit_dust_unpriced`` sizes it at 0
    and clears it as dust (HEAD behaviour). An implied price of exactly 0 is a zero leg, not a
    refusal, so the account still marks: W_u = 25000 + 125000 + 5 x 0 = 150000 equals our 150000,
    open profit 159000 - 150000 = 9000, W_cmp = 150000 - 125000 + 2.5 x 49600 = 149000."""
    item = _haircut_item(coin=[_USDT_ROW, _BTC_ROW, uta_coin("DUST", "5", price="0")])
    ex = _haircut_venue(
        item=item, wallet={"USDT": 25000.0, "BTC": 2.5, "DUST": 5.0},
        ticker_fails=frozenset({"DUST"}),
    )
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == (159000.0, 9000.0, 149000.0)


@pytest.mark.asyncio
async def test_a_held_btc_priced_at_zero_is_unreadable_not_a_mark() -> None:
    """F1, the BTC twin of the DUST test above: Bybit reports usdValue "0" for a held 2.5 BTC (an
    implied price of 0) and our own BTC ticker read fails, so ``_drop_bybit_dust_unpriced`` sizes
    the BTC at 0 and clears it as dust. Both wallets then exclude BTC, the usdValue sum (34000)
    equals the typed totalEquity (34000) and the D-04 restatement would add 2.5 BTC back at the
    close: a tuple with a NAV that has no BTC in it, written once and never correctable. A held
    BTC at price 0 is ``uta_totals_unreadable`` instead (the zero-leg rule is for other coins)."""
    item = _haircut_item(
        coin=[_USDT_ROW, uta_coin("BTC", "2.5", price="0")],
        totalWalletBalance="25000", totalMarginBalance="34000",
        totalEquity="34000", totalPerpUPL="9000",
    )
    ex = _haircut_venue(item=item, ticker_fails=frozenset({"BTC"}))
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == "uta_totals_unreadable"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("item_over", "ticker_fails", "reason"),
    [
        ({"coin": [_USDT_ROW, _without(_BTC_ROW, "usdValue")]}, frozenset(), "coin_row_unreadable"),
        ({"coin": [_USDT_ROW, {**_BTC_ROW, "equity": "0"}]}, frozenset(), "zero_equity"),
        (
            {"coin": [{**_USDT_ROW, "usdValue": "284000"}, {**_BTC_ROW, "usdValue": "-125000"}]},
            frozenset(), "invalid_price",
        ),
        (
            {
                "coin": [_USDT_ROW, uta_coin("BTC", "2.5", price="0")],
                "totalWalletBalance": "25000", "totalEquity": "34000",
            },
            frozenset({"BTC"}), "btc_zero_price",
        ),
        ({"totalEquity": "160000"}, frozenset(), "usd_sum_vs_total_equity"),
    ],
    ids=[
        "coin-row-unreadable", "zero-equity", "invalid-price", "btc-zero-price",
        "usd-sum-vs-total-equity",
    ],
)
async def test_each_unreadable_totals_cause_logs_one_closed_reason(
    caplog: pytest.LogCaptureFixture,
    item_over: dict[str, Any],
    ticker_fails: frozenset[str],
    reason: str,
) -> None:
    """F3: ``uta_totals_unreadable`` used to be one stored token with no log line, so after an
    unusual Bybit reply nobody could tell which of six causes fired. Each cause now logs ONE
    WARNING carrying a closed reason word, and (T-13) no coin symbol, quantity or amount."""
    ex = _haircut_venue(item=_haircut_item(**item_over), ticker_fails=ticker_fails)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.equity_reconstruction"):
        out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == "uta_totals_unreadable"
    lines = [r.getMessage() for r in caplog.records if "uta_totals_unreadable" in r.getMessage()]
    assert lines == [f"bybit uta mark: uta_totals_unreadable reason={reason}"], caplog.text
    assert not any(t in lines[0] for t in ("BTC", "USDT", "2.5", "125000", "25000", "160000"))


_PRICE_DISAGREEMENT_ITEM = _haircut_item(
    coin=[uta_coin("USDT", "25000", upl="9000"), uta_coin("BTC", "2.5", price="52500")],
    totalWalletBalance="150000", totalEquity="165250", totalMarginBalance="159000",
)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("kw", "token", "reason"),
    [
        (
            {"account_info": _account_info(marginMode="NEW_MODE")},
            "uta_totals_unreadable", "margin_mode_unknown",
        ),
        ({"item": _haircut_item(coin={"USDT": 1})}, "uta_totals_unreadable", "coin_list_shape"),
        ({"item": _haircut_item(coin=["USDT"])}, "uta_totals_unreadable", "coin_list_shape"),
        (
            {"item": _haircut_item(coin=[{"coin": "USDT", "borrowAmount": "x"}])},
            "uta_totals_unreadable", "borrow_amount_unreadable",
        ),
        ({"item": _haircut_item(totalEquity=ABSENT)}, "uta_totals_unreadable", "totals_missing"),
        ({"item": _PRICE_DISAGREEMENT_ITEM}, "uta_wallet_mismatch", "price_disagreement"),
        (
            {"item": _haircut_item(totalWalletBalance="151000")},
            "uta_wallet_mismatch", "total_wallet_above_coin_level",
        ),
        ({"ticker_fails": frozenset({"BTC"})}, "wallet_unpriced", "ticker_unpriced"),
    ],
    ids=[
        "margin-mode-unknown", "coin-list-not-a-list", "coin-row-not-a-dict",
        "borrow-amount-unreadable", "totals-missing", "price-disagreement",
        "total-wallet-above-coin-level", "ticker-unpriced",
    ],
)
async def test_every_remaining_refusal_exit_logs_one_closed_reason(
    caplog: pytest.LogCaptureFixture, kw: dict[str, Any], token: str, reason: str,
) -> None:
    """N1 / R2-WR-02: completes F3. Two stored tokens still hid their cause: ``uta_wallet_mismatch``
    (a real ticker disagreement, or the one-sided ``totalWalletBalance`` cap) and the early
    ``uta_totals_unreadable`` exits ahead of the coin rows (an unknown margin mode, a coin-list
    shape, an unreadable borrow amount, a missing total). PROD stores only the token, so the log is
    the only place the cause survives. Each exit logs ONE WARNING with a closed reason word, and
    (T-13) no coin symbol, quantity or amount."""
    ex = _haircut_venue(**kw)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.equity_reconstruction"):
        out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == token
    lines = [r.getMessage() for r in caplog.records if r.getMessage().startswith("bybit uta mark:")]
    assert lines == [f"bybit uta mark: {token} reason={reason}"], caplog.text
    assert not any(t in lines[0] for t in ("BTC", "USDT", "2.5", "125000", "25000", "151000"))


@pytest.mark.asyncio
async def test_a_zero_balance_coin_row_needs_no_usd_value() -> None:
    """A listed coin with walletBalance and equity both 0 adds nothing to either sum and is not
    required to carry a readable usdValue (Bybit sends several coin fields as empty strings): the
    base tuple is unchanged."""
    empty = {"coin": "ETH", "walletBalance": "0", "equity": "0", "usdValue": "", "borrowAmount": "0"}
    ex = _haircut_venue(item=_haircut_item(coin=[_USDT_ROW, _BTC_ROW, empty]))
    out = await read_marked_equity_usd(ex, "bybit", btc_close=49600.0)
    assert out == (159000.0, 9000.0, 149000.0)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "btc_close", [None, 0.0, -1.0, float("nan")], ids=["none", "zero", "negative", "nan"],
)
async def test_a_btc_holding_with_no_usable_close_refuses_wallet_unpriced(
    btc_close: float | None,
) -> None:
    """P-9: an account that holds BTC and gets no finite, positive close cannot restate its
    comparator wallet, so it refuses with the existing ``wallet_unpriced`` and never returns a
    tuple. With no BTC held no close is needed (USDT 1000 + 50 of open profit: nav 1050, open
    1050 - 1000 = 50, wallet 1000)."""
    out = await read_marked_equity_usd(_haircut_venue(), "bybit", btc_close=btc_close)
    assert out == "wallet_unpriced"

    stable = uta_item(
        [uta_coin("USDT", "1000", upl="50")],
        totalWalletBalance="1000", totalMarginBalance="1050", totalEquity="1050",
        totalPerpUPL="50",
    )
    ex = UtaVenue(item=stable, wallet={"USDT": 1000.0})
    assert await read_marked_equity_usd(ex, "bybit", btc_close=btc_close) == (1050.0, 50.0, 1000.0)


@pytest.mark.asyncio
async def test_binance_restates_only_its_comparator_wallet_at_the_btc_close() -> None:
    """309 FLOWCARRY, Bybit's rule: the level is the venue's own, 1000 + 0.1 x 60000 (the TICKER) =
    7000.0 plus the fixture's 25.0 open profit = 7025.0. The wallet it is compared with counts the
    BTC at the passed close: 1000 + 0.1 x 50000 = 6000.0. With no close it is refused by name."""
    from tests.test_nav_marks_l4_read import _binance

    def venue() -> Any:
        return _binance(wallet={"USDT": 1000.0, "BTC": 0.1}, tickers={"BTC": 60000.0})

    with_close = await read_marked_equity_usd(venue(), "binance", btc_close=50000.0)
    assert with_close == (7025.0, 25.0, 6000.0)
    assert await read_marked_equity_usd(venue(), "binance") == "wallet_unpriced"


# --------------------------------------------------------------------------------------
# Phase 301 UTAMARK plan 03: D-04 compares ONE BTC price on both sides (the G6 composition arms)
# --------------------------------------------------------------------------------------
#
# The derive anchor (``fetch_bybit_anchor_with_btc``) and the mark (``read_marked_equity_usd``) read
# one venue; both price BTC at the same stored close, so ``build_mark_read``'s unchanged D-04
# comparison is a composition check and not a BTC price-drift gate (RESEARCH 3.6, Pre-ship read P2).
# Every figure is invented and exact in binary floating point.

_CLOSE = 80000.0  # the stored daily BTC close
_BYBIT_BTC_PRICE = 80640.0  # 0.8% above the close: Bybit's and our ticker's price since the close


def _g6_venue(*, with_eth: bool = False) -> UtaVenue:
    """USDT wallet 20000 (price 1) and BTC wallet 1.0 priced at 80640 (usdValue 80640): totalEquity
    100640 = 20000 + 80640, totalWalletBalance 99027.2 = 20000 + 0.98 x 80640 (the measured haircut
    shape), no open profit. ``with_eth`` adds ETH 2.0 at 3000 (usdValue 6000), totalEquity 106640."""
    coins = [uta_coin("USDT", "20000"), uta_coin("BTC", "1.0", price="80640")]
    wallet = {"USDT": 20000.0, "BTC": 1.0}
    tickers = {"BTC": _BYBIT_BTC_PRICE}
    equity, weighted = "100640", "99027.2"
    if with_eth:
        coins.append(uta_coin("ETH", "2.0", price="3000"))
        wallet["ETH"] = 2.0
        tickers["ETH"] = 3000.0
        equity, weighted = "106640", "105027.2"  # + 6000
    return UtaVenue(
        item=uta_item(
            coins, totalWalletBalance=weighted, totalMarginBalance=weighted,
            totalEquity=equity, totalPerpUPL="0",
        ),
        wallet=wallet, tickers=tickers,
    )


async def _compose_bybit(venue: UtaVenue) -> tuple[Any, float | None, AsyncMock]:
    """The derive's two reads on one venue, then the unchanged ``build_mark_read``."""
    reader = AsyncMock(return_value=_CLOSE)
    anchor, err, wedge, unreadable = await fetch_account_equity_and_upnl_usd(
        venue, "bybit", btc_close_reader=reader
    )
    assert (err, wedge, unreadable) == (False, 0.0, False)
    marked = await read_marked_equity_usd(venue, "bybit", btc_close=_CLOSE)
    got = build_mark_read(
        venue="bybit", marked_at=T_0010, equity=None, open_pnl=None,
        balance_error=False, upnl_unreadable=False,
        marked_equity=marked, usdt_wallet_usd=anchor,
    )
    return got, anchor, reader


@pytest.mark.asyncio
async def test_btc_priced_at_one_price_on_both_sides_marks_through_a_move() -> None:
    """G6: the anchor is 20000 + 1.0 x 80000 = 100000.0 (the close). Our wallet 100640 = W_u is
    inside the gate; the comparator restates the BTC leg at the same close, W_cmp = 100640 - 80640 +
    80000 = 100000, so D-04 reads |100000 - 100000| = 0 and the key marks nav 100640.0 (totalEquity)
    with open profit 0.0, though BTC moved 0.8% since the close. Left unrestated the comparator would
    read |100640 - 100000| = 640 > max(1, 0.005 x 100000 = 500): ``wallet_basis_mismatch``."""
    got, anchor, reader = await _compose_bybit(_g6_venue())

    assert anchor == 100000.0
    reader.assert_awaited_once()
    assert not isinstance(got, str), got
    assert got.nav_usd == 100640.0 and got.open_pnl_usd == 0.0


@pytest.mark.asyncio
async def test_a_material_eth_balance_still_refuses_wallet_basis_mismatch() -> None:
    """G6, Q2's "a basis that truly diverges still refuses": ETH 2.0 at 3000 (6000) is in the mark's
    wallet (W_cmp = 106640 - 80640 + 80000 = 106000) and not in the anchor (20000 + 80000 = 100000,
    ETH out). |106000 - 100000| = 6000 > max(1, 0.005 x 100000 = 500), refused by name, no tolerance
    moved."""
    got, anchor, _reader = await _compose_bybit(_g6_venue(with_eth=True))

    assert anchor == 100000.0
    assert got == "wallet_basis_mismatch"


@pytest.mark.asyncio
async def test_binance_with_btc_is_marked_at_one_btc_price() -> None:
    """309 FLOWCARRY at the composition: the anchor is 1000 + 0.1 x 80000 (the close) = 9000.0. The
    ticker is 60000, so the venue's wallet is 7000.0; restated at the close it is 9000.0 too, and the
    mark is stored at the venue's level, 7000.0 + 25.0."""
    from tests.test_nav_marks_l4_read import _binance

    def venue() -> Any:
        return _binance(wallet={"USDT": 1000.0, "BTC": 0.1}, tickers={"BTC": 60000.0})

    reader = AsyncMock(return_value=_CLOSE)
    anchor, err, wedge, unreadable = await fetch_account_equity_and_upnl_usd(
        venue(), "binance", btc_close_reader=reader
    )
    assert (anchor, err, wedge, unreadable) == (9000.0, False, 0.0, False)
    reader.assert_awaited_once()

    marked = await read_marked_equity_usd(venue(), "binance", btc_close=_CLOSE)
    got = build_mark_read(
        venue="binance", marked_at=T_0010, equity=None, open_pnl=None,
        balance_error=False, upnl_unreadable=False,
        marked_equity=marked, usdt_wallet_usd=anchor,
    )
    assert not isinstance(got, str), got
    assert got.nav_usd == 7025.0
