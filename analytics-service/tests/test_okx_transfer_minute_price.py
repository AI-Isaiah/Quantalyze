"""Phase 308 (founder rulings 2026-12-30): a coin that leaves or enters a switched OKX account counts at
the price of its minute, not at the close of that day.

At the close, the price's move while the coin was NOT in the account was booked as its gain or loss. The
minute price is used wherever the stored marks measure the day. All amounts are synthetic."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock

import ccxt
import pytest

from services.job_worker import DispatchOutcome
from services.nav_marks import StoredMark
from tests.fixtures.okx_unit_switch_derive_harness import (
    Calendar,
    SwitchedDeriveCapture,
    founder_bills,
    founder_holdings_rows,
    run_switched_derive,
)
from tests.test_okx_coinless_days import _coin_points, _composed
from tests.test_okx_switched_coin_gone import (
    BOTH_MODES,
    CASH,
    QTY,
    USDT,
    _close,
    _marks,
    _refused,
)
from tests.test_okx_transfer_flows_switched import _flows, _returns, _transfer

LEFT_AT = 90_000.0  # the price of the minute, far from every close of the fixture


async def _run(
    cal: Calendar,
    *,
    key_mode: bool = False,
    bills: list[dict[str, str]] | None = None,
    marked: bool = True,
    minute_price: float = LEFT_AT,
    candles: AsyncMock | None = None,
) -> SwitchedDeriveCapture:
    """The whole coin leaves at noon on day 1; the marks see only the cash that evening."""
    out = [_transfer(60, cal, 1, f"-{QTY}")] if bills is None else bills
    return await run_switched_derive(
        cal=cal, key_mode=key_mode, bills=[*founder_bills(cal), *out], balance_details=[USDT],
        total_eq=str(CASH), marks=_marks(cal, gone=range(1, 2)) if marked else [],
        holdings_rows=[
            r for r in founder_holdings_rows(cal) if not (r["symbol"] == "BTC" and r["asof"] > cal.day(1))
        ],
        candles=candles, minute_open=lambda _minute: minute_price,
    )


def _done(run: SwitchedDeriveCapture) -> SwitchedDeriveCapture:
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    return run


@BOTH_MODES
async def test_the_day_is_measured_at_the_price_of_the_minute(key_mode: bool) -> None:
    """By hand: what was there the evening before, against the cash that is left plus what left."""
    cal = Calendar.now()
    run = _done(await _run(cal, key_mode=key_mode))
    before = QTY * _close(cal, 2) + CASH
    assert _returns(run)[cal.day(1)] == pytest.approx((CASH + QTY * LEFT_AT) / before - 1.0, rel=1e-12)
    assert run.exchange is not None
    (call,) = run.exchange.public_get_market_history_candles.await_args_list
    assert int(call.args[0]["after"]) == cal.noon_ms(1) + 60_000, "the candle that contains the transfer"


async def test_the_allocator_book_rolls_back_to_the_mark_of_the_day_before() -> None:
    cal = Calendar.now()
    run = _done(await _run(cal, key_mode=True))
    assert _flows(run) == [
        {"utc_day_iso": cal.day(1), "usd_signed": pytest.approx(-QTY * LEFT_AT, rel=1e-12)}
    ]
    levels, reasons = _composed(run)
    assert reasons == []
    assert levels[cal.day(1)] == pytest.approx(CASH, rel=1e-9)
    assert levels[cal.day(2)] == pytest.approx(QTY * _close(cal, 2) + CASH, rel=1e-9)


@BOTH_MODES
async def test_the_coin_chart_and_the_days_before_do_not_depend_on_the_minute_price(key_mode: bool) -> None:
    cal = Calendar.now()
    one = _done(await _run(cal, key_mode=key_mode))
    other = _done(await _run(cal, key_mode=key_mode, minute_price=100_000.0))
    assert _coin_points(one, key_mode) == _coin_points(other, key_mode) != {}
    a, b = _returns(one), _returns(other)
    assert a.pop(cal.day(1)) != b.pop(cal.day(1))
    assert a == b != {}


@BOTH_MODES
async def test_a_day_without_marks_keeps_the_close_and_needs_no_minute_price(key_mode: bool) -> None:
    """The builder states such a day at the close, so the stored flow has to match it."""
    cal = Calendar.now()
    gone = AsyncMock(return_value={"code": "0", "data": []})
    run = _done(await _run(cal, key_mode=key_mode, marked=False, candles=gone))
    if key_mode:
        assert _flows(run) == [
            {"utc_day_iso": cal.day(1), "usd_signed": pytest.approx(-QTY * _close(cal, 1), rel=1e-12)}
        ]


@pytest.mark.parametrize("first_mark", [3, 2], ids=["the transfer's own day", "a day later"])
async def test_a_transfer_up_to_the_first_mark_keeps_the_close(first_mark: int) -> None:
    """The coin leaves on day 3. The levels before the first mark are rolled back over the builder's
    returns, which hold the close: the minute price there would shift every earlier level."""
    cal = Calendar.now()
    run = _done(
        await run_switched_derive(
            cal=cal, key_mode=True, bills=[*founder_bills(cal), _transfer(60, cal, 3, f"-{QTY}")],
            balance_details=[USDT], total_eq=str(CASH),
            marks=[m for m in _marks(cal, gone=range(1, 4)) if m.mark_day >= cal.day(first_mark)],
            holdings_rows=[
                r for r in founder_holdings_rows(cal)
                if not (r["symbol"] == "BTC" and r["asof"] > cal.day(3))
            ],
            minute_open=lambda _minute: LEFT_AT,
        )
    )
    assert _flows(run) == [
        {"utc_day_iso": cal.day(3), "usd_signed": pytest.approx(-QTY * _close(cal, 3), rel=1e-12)}
    ]
    levels, _ = _composed(run)
    assert levels[cal.day(4)] == pytest.approx(QTY * _close(cal, 4) + CASH, rel=1e-3)


def _answer(cal: Calendar, minute_off: int, price: str) -> dict[str, Any]:
    return {"code": "0", "data": [[str(cal.noon_ms(1) + minute_off * 60_000), price, "1", "1", "1"]]}


@BOTH_MODES
@pytest.mark.parametrize("answer", ["empty", "other minute", "zero", "no number", "network"])
async def test_a_missing_minute_price_refuses_by_name_and_never_takes_the_close(
    key_mode: bool, answer: str
) -> None:
    cal = Calendar.now()
    candles = {
        "empty": AsyncMock(return_value={"code": "0", "data": []}),
        "other minute": AsyncMock(return_value=_answer(cal, -1, "90000")),
        "zero": AsyncMock(return_value=_answer(cal, 0, "0")),
        "no number": AsyncMock(return_value=_answer(cal, 0, "")),
        "network": AsyncMock(side_effect=ccxt.NetworkError("down")),
    }[answer]
    _refused(await _run(cal, key_mode=key_mode, candles=candles), "transfer_price_unread")


async def test_a_coin_that_leaves_just_after_midnight_counts_in_the_mark_that_read_it() -> None:
    """It left at 00:05 today, the mark of day 1 was read at 00:25 without it: the flow belongs to day 1."""
    cal = Calendar.now()
    at = int(datetime.fromisoformat(cal.day(0)).replace(tzinfo=timezone.utc).timestamp() * 1000) + 300_000
    run = _done(await _run(cal, bills=[_transfer(60, cal, 0, f"-{QTY}", ts=at)]))
    before = QTY * _close(cal, 2) + CASH
    assert _returns(run)[cal.day(1)] == pytest.approx((CASH + QTY * LEFT_AT) / before - 1.0, rel=1e-12)


def _held_marks(cal: Calendar, last_coins: float) -> list[StoredMark]:
    """A mark every evening; the account holds ``QTY`` until the last evening, then ``last_coins``."""
    return [
        m._replace(nav_usd=last_coins * _close(cal, 1) + CASH) if m.mark_day == cal.day(1) else m
        for m in _marks(cal, gone=range(0))
    ]


async def _run_held(
    cal: Calendar, moves: list[tuple[str, float]], *, key_mode: bool = False, candles: AsyncMock | None = None
) -> SwitchedDeriveCapture:
    """``moves`` are (amount, price of its minute) on day 1, five minutes apart from noon on. The live
    balance holds what is left after them."""
    coins = QTY + sum(float(amount) for amount, _ in moves)
    noon, live = cal.noon_ms(1), coins * _close(cal, 1)
    prices = {noon + i * 300_000: price for i, (_, price) in enumerate(moves)}
    return await run_switched_derive(
        cal=cal, key_mode=key_mode,
        bills=[
            *founder_bills(cal),
            *(_transfer(60 + i, cal, 1, a, ts=noon + i * 300_000) for i, (a, _) in enumerate(moves)),
        ],
        marks=_held_marks(cal, coins),
        balance_details=[USDT, {"ccy": "BTC", "eq": str(coins), "eqUsd": str(live)}],
        total_eq=str(live + CASH), candles=candles, minute_open=lambda minute: prices[minute],
    )


@BOTH_MODES
async def test_a_coin_that_arrives_counts_at_the_price_of_its_minute(key_mode: bool) -> None:
    """By hand: what is there in the evening, less what arrived, against the evening before."""
    cal = Calendar.now()
    run = _done(await _run_held(cal, [("1.0", LEFT_AT)], key_mode=key_mode))
    before = QTY * _close(cal, 2) + CASH
    after = (QTY + 1.0) * _close(cal, 1) + CASH
    assert _returns(run)[cal.day(1)] == pytest.approx((after - LEFT_AT) / before - 1.0, rel=1e-9)


@BOTH_MODES
@pytest.mark.parametrize("first", ["-", ""], ids=["out, then back", "in, then out"])
async def test_a_coin_that_leaves_and_returns_the_same_day_invents_no_return(
    key_mode: bool, first: str
) -> None:
    """The whole coin moves twice within five minutes at one price, far from the close: the day is the
    day of a coin that never moved."""
    cal = Calendar.now()
    second = "" if first else "-"
    moves = [(f"{first}{QTY}", LEFT_AT), (f"{second}{QTY}", LEFT_AT)]
    moved, still = _done(await _run_held(cal, moves, key_mode=key_mode)), _done(await _run_held(cal, []))
    assert _returns(moved)[cal.day(1)] == pytest.approx(_returns(still)[cal.day(1)], rel=1e-12)


async def test_the_price_move_while_the_coin_was_away_is_not_the_accounts() -> None:
    """Out at 90,000 and back at 91,000: the 1,000 per coin was earned elsewhere."""
    cal = Calendar.now()
    run = _done(await _run_held(cal, [(f"-{QTY}", 90_000.0), (str(QTY), 91_000.0)]))
    before, after = QTY * _close(cal, 2) + CASH, QTY * _close(cal, 1) + CASH
    assert _returns(run)[cal.day(1)] == pytest.approx((after - QTY * 1_000.0) / before - 1.0, rel=1e-9)


async def test_a_move_between_two_accounts_nets_to_zero_in_the_book() -> None:
    cal = Calendar.now()
    gives = _done(await _run_held(cal, [("-1.0", LEFT_AT)], key_mode=True))
    takes = _done(await _run_held(cal, [("1.0", LEFT_AT)], key_mode=True))
    (out,), (back,) = _flows(gives), _flows(takes)
    assert out["utc_day_iso"] == back["utc_day_iso"] == cal.day(1)
    assert out["usd_signed"] == pytest.approx(-LEFT_AT, rel=1e-12)
    assert out["usd_signed"] + back["usd_signed"] == 0.0
    levels, reasons = _composed(gives, takes)
    assert reasons == []
    assert levels[cal.day(2)] == pytest.approx(2 * (QTY * _close(cal, 2) + CASH), rel=1e-9)
    assert levels[cal.day(1)] == pytest.approx(2 * (QTY * _close(cal, 1) + CASH), rel=1e-9)


@BOTH_MODES
async def test_a_missing_minute_price_of_an_arriving_coin_refuses_by_name(key_mode: bool) -> None:
    cal = Calendar.now()
    candles = AsyncMock(return_value={"code": "0", "data": []})
    _refused(
        await _run_held(cal, [("1.0", LEFT_AT)], key_mode=key_mode, candles=candles), "transfer_price_unread"
    )
