"""A coin moved into or out of an OKX account that never switched (Phase 308, founder 2026-12-31).

The move counts at the coin's price of that minute, as a deposit or a withdrawal, never as a gain or
a loss. Before, such a transfer refused the whole account for the three months its bill is served.

Every expected value is worked out here from the prices and amounts the test itself sets.
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services.allocator_equity_derive import replay_key_equity
from services.external_flows import ExternalFlow
from services.job_worker import DispatchOutcome
from tests.fixtures.okx_unit_switch_derive_harness import Calendar
from tests.test_okx_transfer_flows_derive import (
    ANCHOR_USD,
    TRACER_PNL,
    TransferDerive,
    TransferFakeOkx,
    _flow_days,
    pnl_bill,
    roll_return,
    run_transfer_derive,
    stored_mark,
    transfer_bill,
)

PRICE = {"BTC": 80_000.0, "ETH": 2_500.0}


async def _derive(
    cal: Calendar,
    bills: Sequence[dict[str, str]],
    *,
    prices: Mapping[tuple[str, int], float] | None = None,
    candle_shift_ms: int = 0,
    stored_return: bool = False,
    **kwargs: Any,
) -> TransferDerive:
    """``prices`` are per (coin, minute); without it every minute of a coin costs ``PRICE``."""

    async def _candles(params: Mapping[str, str]) -> dict[str, Any]:
        coin = params["instId"].removesuffix("-USDT")
        assert params["bar"] == "1m" and params["limit"] == "1"
        minute = int(params["after"]) - 60_000
        price = PRICE[coin] if prices is None else prices[(coin, minute)]
        return {"data": [[str(minute + candle_shift_ms), repr(price), "0", "0", "0"]]}

    with (
        patch.object(
            TransferFakeOkx,
            "public_get_market_history_candles",
            new=AsyncMock(side_effect=_candles),
            create=True,
        ),
        patch("services.job_worker._has_stored_return", new=MagicMock(return_value=stored_return)),
    ):
        return await run_transfer_derive(cal=cal, bills=bills, **kwargs)


def _done(run: TransferDerive) -> None:
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert run.read_incomplete_markers == []


def _pnl_bills(cal: Calendar) -> list[dict[str, str]]:
    return [pnl_bill(i, cal, back, repr(pnl)) for i, (back, pnl) in enumerate(TRACER_PNL.items(), 1)]


def _refused(run: TransferDerive, token: str, kind: str) -> None:
    assert run.result is not None and run.result.outcome == DispatchOutcome.FAILED, run.result
    assert run.result.error_kind == kind
    (marker,) = run.read_incomplete_markers
    assert marker["payload"]["token"] == token
    assert run.csv_rows == [] and run.key_inputs_payloads == []


WALLET = 100_000.0


@pytest.mark.asyncio
@pytest.mark.parametrize("key_mode", [True, False])
@pytest.mark.parametrize("now", [0.6, 1.0, 1.4])
@pytest.mark.parametrize(
    ("coin", "amount", "sub_type"), [("BTC", 1.0, "11"), ("ETH", 40.0, "11"), ("BTC", 0.5, "12")]
)
async def test_the_move_is_a_flow_and_the_days_before_it_do_not_follow_the_price(
    coin: str, amount: float, sub_type: str, now: float, key_mode: bool
) -> None:
    """Readings on day -14 and day -1, the transfer on day -12, and the coin costs ``now`` times as
    much today (a coin that leaves, at the transfer). The days before the first reading are measured on that reading; the last reading
    holds the flow at the price of its minute and earns the coin's move since."""
    cal = Calendar.now()
    sign = 1.0 if sub_type == "11" else -1.0
    at_minute = PRICE[coin] * (1.0 if sub_type == "11" else now)
    flow = sign * amount * at_minute
    # In: the coin is held at today's price. Out: the reading held it at PRICE, the rest is cash.
    equity = WALLET + (amount * PRICE[coin] * now if sub_type == "11" else -amount * PRICE[coin])
    pnl = {40: 100.0, 20: 1000.0}
    bills = [
        *(pnl_bill(i, cal, back, repr(usd)) for i, (back, usd) in enumerate(pnl.items(), 1)),
        transfer_bill(6, cal, 12, repr(sign * amount), sub_type=sub_type, ccy=coin),
    ]
    marks = [stored_mark(cal, 14, WALLET), stored_mark(cal, 1, equity)]
    prices = {(coin, int(bills[-1]["ts"]) // 60_000 * 60_000): at_minute}
    run = await _derive(cal, bills, key_mode=key_mode, marks=marks, equity=equity, prices=prices)
    _done(run)
    rows = {row["date"]: row["daily_return"] for row in run.csv_rows}
    assert rows[cal.day(20)] == pytest.approx(1000.0 / 99_000.0, abs=1e-9)
    assert rows[cal.day(40)] == pytest.approx(100.0 / 98_900.0, abs=1e-9)
    base = WALLET + flow
    assert rows[cal.day(1)] == pytest.approx((equity - base) / base, abs=1e-9)
    if key_mode:
        (payload,) = run.key_inputs_payloads
        assert payload["flows"] == [{"utc_day_iso": cal.day(12), "usd_signed": pytest.approx(flow)}]


@pytest.mark.asyncio
@pytest.mark.parametrize("marked", [False, True])
async def test_a_coin_that_came_in_before_the_first_reading_refuses_where_there_are_earlier_trading_days(
    marked: bool,
) -> None:
    """Nothing states the coin's price move between the transfer and the first level that holds it,
    so the trading days before it have no true base. The key stays refused by name."""
    cal = Calendar.now()
    bills = [
        pnl_bill(1, cal, 20, "1000"),
        transfer_bill(6, cal, 12, "0.5", sub_type="11", ccy="BTC"),
    ]
    marks = [stored_mark(cal, 5, 150_000.0), stored_mark(cal, 1, ANCHOR_USD)] if marked else []
    run = await _derive(cal, bills, marks=marks)
    _refused(run, "okx_transfer_non_usd", "permanent")
    (marker,) = run.read_incomplete_markers
    assert marker["payload"]["error_class"] == "price_move_unread"


@pytest.mark.asyncio
@pytest.mark.parametrize("dollars_first", [False, True])
async def test_dollars_that_were_there_before_the_coin_refuse_and_a_coin_first_account_replays(
    dollars_first: bool,
) -> None:
    """0.5 BTC in at 80,000 on day -20, a first trade of +100 on day -8, 60,000 today. With 5,000
    dollars in since day -30 the level between the two deposits would read 35,000 - 40,000 = -5,000
    and the allocation could not be calculated at all. Without them the account opens on day -20."""
    cal = Calendar.now()
    bills = [
        pnl_bill(1, cal, 8, "100"),
        transfer_bill(6, cal, 20, "0.5", sub_type="11", ccy="BTC"),
    ]
    equity = 30_100.0
    if dollars_first:
        bills.append(transfer_bill(7, cal, 30, "5000", sub_type="11"))
        equity += 5_000.0
    run = await _derive(cal, bills, equity=equity)
    if dollars_first:
        _refused(run, "okx_transfer_non_usd", "permanent")
        return
    _done(run)
    (payload,) = run.key_inputs_payloads
    replayed = replay_key_equity(
        pd.Series({row["date"]: row["daily_return"] for row in run.csv_rows}).sort_index(),
        [ExternalFlow(f["utc_day_iso"], f["usd_signed"]) for f in payload["flows"]],
        payload["anchor_usd"],
    )
    assert replayed.equity is not None
    assert replayed.equity[cal.day(8)] == pytest.approx(30_100.0)
    assert replayed.equity[cal.day(9)] == pytest.approx(30_000.0)


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["first_trade_after_the_reading", "never_traded", "no_trade_no_reading"])
async def test_dollars_before_the_coin_refuse_wherever_a_level_would_be_built(case: str) -> None:
    """The same 5,000 dollars and 0.5 BTC. The readings from day -6 on build the days before them even
    without a trade. With neither a reading nor a trade there is no level and nothing to refuse."""
    cal = Calendar.now()
    bills = [
        transfer_bill(7, cal, 30, "5000", sub_type="11"),
        transfer_bill(6, cal, 20, "0.5", sub_type="11", ccy="BTC"),
    ]
    if case == "first_trade_after_the_reading":
        bills.append(pnl_bill(1, cal, 3, "100"))
    marked = case != "no_trade_no_reading"
    marks = [stored_mark(cal, back, 35_000.0) for back in range(6, 0, -1)] if marked else []
    run = await _derive(cal, bills, marks=marks, equity=35_000.0)
    if marked:
        _refused(run, "okx_transfer_non_usd", "permanent")
    else:
        _done(run)
        assert run.csv_rows == []


@pytest.mark.asyncio
@pytest.mark.parametrize("close", [76_000.0, 79_000.0])
async def test_a_day_the_price_fall_takes_below_minus_100_percent_leaves_the_key_out_by_name(
    close: float,
) -> None:
    """1,000 dollars, then 0.5 BTC in at 80,000. At 79,000 the day is -500 on 1,000; at 76,000 it is
    -2,000 on 1,000, a day no allocation can be rolled back through."""
    cal = Calendar.now()
    bills = [transfer_bill(6, cal, 4, "0.5", sub_type="11", ccy="BTC")]
    after = 1_000.0 + 0.5 * close
    marks = [stored_mark(cal, 6, 1_000.0), stored_mark(cal, 5, 1_000.0)]
    marks += [stored_mark(cal, back, after) for back in (4, 3, 2, 1)]
    run = await _derive(cal, bills, marks=marks, equity=after)
    if close == 76_000.0:
        _refused(run, "okx_transfer_non_usd", "permanent")
        return
    _done(run)
    rows = {row["date"]: row["daily_return"] for row in run.csv_rows}
    assert rows[cal.day(4)] == pytest.approx(-0.5, abs=1e-9)


@pytest.mark.asyncio
@pytest.mark.parametrize("hour", [1, 16])
async def test_the_first_reading_is_told_from_the_transfer_by_the_hour_not_by_the_day(hour: int) -> None:
    """The first reading labels the day before it. It is taken at 15:00, so a coin that came in at
    01:00 the same day is inside it at a later price, and one that came in at 16:00 is not."""
    cal = Calendar.now()
    at = cal.noon_ms(4) + (hour - 12) * 3_600_000
    bills = [
        pnl_bill(1, cal, 20, "1000"),
        transfer_bill(6, cal, 4, "0.5", sub_type="11", ccy="BTC", ts=at),
    ]
    first = stored_mark(cal, 5, WALLET)
    first = first._replace(marked_at=first.marked_at.replace("T00:10", "T15:00"))
    run = await _derive(cal, bills, marks=[first, stored_mark(cal, 1, 139_000.0)], equity=139_000.0)
    if hour == 1:
        _refused(run, "okx_transfer_non_usd", "permanent")
        return
    _done(run)
    rows = {row["date"]: row["daily_return"] for row in run.csv_rows}
    assert rows[cal.day(20)] == pytest.approx(1_000.0 / 99_000.0, abs=1e-9)


@pytest.mark.asyncio
@pytest.mark.parametrize("sub_type", ["11", "12"])
async def test_without_a_reading_a_transfer_before_the_trading_or_out_of_it_is_counted(
    sub_type: str,
) -> None:
    """An account that opens with a coin and then trades, and one that only sends a coin out."""
    cal = Calendar.now()
    sign, back = (1.0, 40) if sub_type == "11" else (-1.0, 10)
    pnl = {20: 1000.0, 5: 50.0}
    bills = [
        *(pnl_bill(i, cal, at, repr(usd)) for i, (at, usd) in enumerate(pnl.items(), 1)),
        transfer_bill(6, cal, back, repr(sign * 0.5), sub_type=sub_type, ccy="BTC"),
    ]
    run = await _derive(cal, bills)
    _done(run)
    flow = sign * 0.5 * PRICE["BTC"]
    assert _flow_days(run) == [(cal.day(back), pytest.approx(flow))]
    for at in pnl:
        expected = roll_return(ANCHOR_USD, pnl, {back: flow}, at)
        assert run.returns_by_day[cal.day(at)] == pytest.approx(expected, abs=1e-9), at


@pytest.mark.asyncio
async def test_a_coin_that_stays_is_booked_once_and_then_earns_its_price_moves() -> None:
    """Marked days. 0.5 BTC comes in at 80,000 on day -4, closes that day at 81,000 and the next at
    78,000. Only the 1,000 and the 3,000 per coin are results; the 40,000 is a deposit."""
    cal = Calendar.now()
    cash, qty = 100_000.0, 0.5
    marks = [
        stored_mark(cal, 6, cash),
        stored_mark(cal, 5, cash),
        stored_mark(cal, 4, cash + qty * 81_000.0),
        stored_mark(cal, 3, cash + qty * 78_000.0),
        stored_mark(cal, 2, cash + qty * 78_000.0),
    ]
    bills = [*_pnl_bills(cal)[:2], transfer_bill(6, cal, 4, "0.5", sub_type="11", ccy="BTC")]
    run = await _derive(cal, bills, marks=marks, equity=cash + qty * 78_000.0)
    _done(run)
    rows = {row["date"]: row["daily_return"] for row in run.csv_rows}
    base = cash + qty * 81_000.0
    # The older days are measured on the first reading, whatever the coin costs today.
    assert rows[cal.day(20)] == pytest.approx(1_000.0 / (cash - 1_000.0), abs=1e-9)
    assert rows[cal.day(4)] == pytest.approx(qty * 1_000.0 / cash, abs=1e-9)
    assert rows[cal.day(3)] == pytest.approx(-qty * 3_000.0 / base, abs=1e-9)
    assert rows[cal.day(2)] == pytest.approx(0.0, abs=1e-12)
    (payload,) = run.key_inputs_payloads
    assert payload["flows"] == [{"utc_day_iso": cal.day(4), "usd_signed": pytest.approx(40_000.0)}]


@pytest.mark.asyncio
async def test_no_price_for_the_minute_refuses_by_name_and_is_tried_again() -> None:
    cal = Calendar.now()
    bills = [*_pnl_bills(cal)[2:], transfer_bill(6, cal, 12, "0.5", sub_type="11", ccy="BTC")]
    run = await _derive(cal, bills, candle_shift_ms=-60_000)
    _refused(run, "okx_transfer_non_usd", "transient")
    (marker,) = run.read_incomplete_markers
    assert marker["payload"]["error_class"] == "price_unread"


@pytest.mark.asyncio
async def test_an_amount_whose_unit_is_not_established_still_refuses() -> None:
    cal = Calendar.now()
    bills = [*_pnl_bills(cal)[2:], transfer_bill(6, cal, 12, "0.5", sub_type="11", ccy="BTC")]
    with patch("services.okx_transfer_flows.ARCHIVE_BALCHG_IS_CCY_AMOUNT", new=False):
        run = await _derive(cal, bills)
    _refused(run, "okx_transfer_coin_amount_unestablished", "permanent")


def _in_and_out(cal: Calendar) -> tuple[list[dict[str, str]], dict[tuple[str, int], float]]:
    """0.0003 BTC in at 84,000 on day -40 and out again at 80,000 on day -1; nothing was traded."""
    bills = [
        transfer_bill(1, cal, 40, "0.0003", sub_type="11", ccy="BTC"),
        transfer_bill(2, cal, 1, "-0.0003", sub_type="12", ccy="BTC"),
    ]
    prices = {
        ("BTC", int(bill["ts"]) // 60_000 * 60_000): price
        for bill, price in zip(bills, (84_000.0, 80_000.0))
    }
    return bills, prices


@pytest.mark.asyncio
async def test_an_emptied_account_without_a_return_day_is_left_out_and_does_not_hide_the_book() -> None:
    cal = Calendar.now()
    bills, prices = _in_and_out(cal)
    run = await _derive(cal, bills, prices=prices, account_empty=True)
    _done(run)
    assert run.csv_rows == []
    (payload,) = run.key_inputs_payloads
    assert payload["anchor_usd"] is None and payload["anchor_null_reason"] == "dust"


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["lost_much", "has_history"])
async def test_an_emptied_account_that_carries_a_result_keeps_its_name(case: str) -> None:
    """1,000 times the amount: 1,200 dollars of the deposit never came out again, which no return
    states. And a key with a stored return day keeps its past in the book."""
    cal = Calendar.now()
    bills, prices = _in_and_out(cal)
    if case == "lost_much":
        for bill in bills:
            bill["balChg"] = repr(float(bill["balChg"]) * 1_000.0)
    run = await _derive(
        cal, bills, prices=prices, account_empty=True, stored_return=case == "has_history"
    )
    _done(run)
    (payload,) = run.key_inputs_payloads
    assert payload["anchor_null_reason"] == "balance_error"
