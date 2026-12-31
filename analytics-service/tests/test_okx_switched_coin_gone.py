"""A switched OKX account whose coin left the trading account.

OKX's balance lists only assets with a non-zero balance, so once the coin is moved out it has no live
price and the derive refused every night (``switch_anchor_unpriced``). Pricing the rest at the latest
close is right only when the outflow itself was read: without the transfer bill the stored marks turn
the move into a day of about -99.9%, and with a speck of the coin left the derive already wrote that
day and ended DONE. So the two halves belong together: a coin that is provably gone gets a price, and
a drop that nothing accounts for refuses by name.

All amounts are synthetic."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

import pandas as pd
import pytest

from services.exchange import _okx_coins_held
from services.external_flows import FlowInstant
from services.job_worker import (
    DispatchOutcome,
    _BookLevel,
    _okx_archive_floor_day,
    _unexplained_drop,
)
from services.nav_marks import StoredMark
from tests._okx_bills import okx_bill
from tests.fixtures.okx_unit_switch_derive_harness import (
    Calendar,
    SwitchedDeriveCapture,
    bill,
    founder_bills,
    founder_closes,
    founder_holdings_rows,
    run_switched_derive,
)
from tests.test_okx_transfer_flows_switched import _flows, _returns, _transfer

QTY = 2.0
CASH = 300.0
USDT = {"ccy": "USDT", "eq": "300", "eqUsd": "300"}
SPECK = {"ccy": "BTC", "eq": "0.00000001", "eqUsd": "0.001195"}
BOTH_MODES = pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])


def _close(cal: Calendar, back: int) -> float:
    return float(founder_closes(cal).loc[pd.Timestamp(cal.day(back))])


def _marks(cal: Calendar, *, gone: range) -> list[StoredMark]:
    """A mark for each of the last ten days; on the days in ``gone`` only the cash is left."""
    out = []
    for back in range(10, 0, -1):
        read_at = datetime.fromisoformat(cal.day(back)).replace(tzinfo=timezone.utc) + timedelta(
            days=1, minutes=25
        )
        out.append(
            StoredMark(
                mark_day=cal.day(back),
                marked_at=read_at.isoformat(),
                venue="okx",
                nav_usd=CASH if back in gone else QTY * _close(cal, back) + CASH,
                open_pnl_usd=0.0,
                nav_native=None,
                native_unit=None,
            )
        )
    return out


async def _run(
    cal: Calendar,
    *,
    key_mode: bool = False,
    out_back: int = 1,
    transfer: bool = False,
    details: list[dict[str, str]] | None = None,
    marks: list[StoredMark] | None = None,
    total_eq: str = "300",
) -> SwitchedDeriveCapture:
    bills = founder_bills(cal)
    if transfer:
        bills = [*bills, _transfer(60, cal, out_back, f"-{QTY}")]
    holdings = [
        row
        for row in founder_holdings_rows(cal)
        if not (row["symbol"] == "BTC" and row["asof"] > cal.day(out_back))
    ]
    return await run_switched_derive(
        cal=cal,
        key_mode=key_mode,
        bills=bills,
        balance_details=[USDT] if details is None else details,
        total_eq=total_eq,
        marks=_marks(cal, gone=range(1, out_back + 1)) if marks is None else marks,
        holdings_rows=holdings,
    )


def _refused(run: SwitchedDeriveCapture, token: str) -> None:
    assert run.result is not None and run.result.outcome == DispatchOutcome.FAILED, run.result
    assert run.result.error_kind == "transient", run.result
    assert f"unit switch: {token}" in (run.result.error_message or ""), run.result
    assert run.csv_rows == [], "a refused derive writes no return"
    kinds = [str(p.get("kind")) for p in run.rows_for("allocator_equity_derived")]
    assert not [k for k in kinds if k.startswith("key_inputs:")], "nor the key's inputs"
    assert not [p for p in run.rows_for("strategy_analytics") if "unit_segments" in p]


@BOTH_MODES
@pytest.mark.parametrize("details", [[USDT], [SPECK, USDT]], ids=["gone", "speck"])
@pytest.mark.parametrize("out_back", [1, 3], ids=["last night", "three nights ago"])
async def test_a_coin_that_left_with_no_transfer_row_refuses_by_name(
    key_mode: bool, details: list[dict[str, str]], out_back: int
) -> None:
    cal = Calendar.now()
    run = await _run(cal, key_mode=key_mode, details=details, out_back=out_back)
    _refused(run, "outflow_unexplained")


@BOTH_MODES
@pytest.mark.parametrize("details", [[USDT], [SPECK, USDT]], ids=["gone", "speck"])
async def test_a_coin_that_left_with_its_transfer_row_is_a_normal_day(
    key_mode: bool, details: list[dict[str, str]]
) -> None:
    """The day's return is the coin's own move from close to close on the balance of the day before."""
    cal = Calendar.now()
    run = await _run(cal, key_mode=key_mode, details=details, transfer=True)
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    before, close = QTY * _close(cal, 2) + CASH, _close(cal, 1)
    expected = QTY * (close - _close(cal, 2)) / before
    assert _returns(run)[cal.day(1)] == pytest.approx(expected, rel=1e-9)
    if key_mode:
        assert _flows(run) == [
            {"utc_day_iso": cal.day(1), "usd_signed": pytest.approx(-QTY * close, rel=1e-9)}
        ]


@BOTH_MODES
async def test_an_account_whose_coin_was_moved_out_nine_days_ago_still_derives(key_mode: bool) -> None:
    """A coin that was moved out, not sold, is no switch back, however long ago: the seven-day rule
    refused this account for good (founder ruling 2026-12-30)."""
    cal = Calendar.now()
    run = await _run(cal, key_mode=key_mode, out_back=9, transfer=True)
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    before, close = QTY * _close(cal, 10) + CASH, _close(cal, 9)
    assert _returns(run)[cal.day(9)] == pytest.approx(QTY * (close - _close(cal, 10)) / before, rel=1e-9)
    assert max(_returns(run)) == cal.day(9), "the days with only the rest left carry no return"


async def test_the_coin_coming_back_does_not_publish_the_unexplained_day() -> None:
    """The coin is held again tonight, so the balance is fine; the gap is in the stored marks."""
    cal = Calendar.now()
    price = _close(cal, 1)
    held = [{"ccy": "BTC", "eq": str(QTY), "eqUsd": str(QTY * price)}, USDT]
    run = await _run(
        cal, out_back=1, details=held, marks=_marks(cal, gone=range(3, 5)),
        total_eq=str(QTY * price + CASH),
    )
    _refused(run, "outflow_unexplained")


async def test_a_missing_mark_for_the_latest_day_is_judged_on_the_live_equity() -> None:
    cal = Calendar.now()
    run = await _run(cal, marks=_marks(cal, gone=range(0))[:-1])
    _refused(run, "outflow_unexplained")


@BOTH_MODES
@pytest.mark.parametrize("details", [[USDT], [SPECK, USDT]], ids=["gone", "speck"])
async def test_a_coin_that_left_after_the_latest_mark_was_stored_refuses(
    key_mode: bool, details: list[dict[str, str]]
) -> None:
    """A second derive on the same day: every stored mark is from before the coin left, and the days
    before the first mark would be rebuilt on what is left."""
    cal = Calendar.now()
    run = await _run(cal, key_mode=key_mode, details=details, marks=_marks(cal, gone=range(0)))
    _refused(run, "outflow_unexplained")


async def test_a_coin_that_left_after_the_latest_mark_with_its_transfer_row_is_no_loss() -> None:
    cal = Calendar.now()
    now = datetime.now(timezone.utc)
    if now.hour == 0 and now.minute < 30:
        pytest.skip("the fixture's latest mark is read at 00:25Z today")
    out = _transfer(60, cal, 0, f"-{QTY}", ts=int(now.timestamp() * 1000) - 60_000)
    run = await run_switched_derive(
        cal=cal,
        bills=[*founder_bills(cal), out],
        balance_details=[USDT],
        total_eq="300",
        marks=_marks(cal, gone=range(0)),
    )
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert min(_returns(run).values()) > -0.01


@pytest.mark.parametrize("details", [[USDT], [SPECK, USDT]], ids=["gone", "speck"])
@pytest.mark.parametrize("nights", [0, 2])
async def test_with_no_mark_from_before_the_exit_the_stored_holdings_are_the_level(
    details: list[dict[str, str]], nights: int
) -> None:
    cal = Calendar.now()
    marks = _marks(cal, gone=range(1, 3))[-nights:] if nights else []
    _refused(await _run(cal, details=details, out_back=2, marks=marks), "outflow_unexplained")
    if details == [USDT]:
        run = await _run(cal, details=details, out_back=2, marks=marks, transfer=True)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result


def _late(row: dict[str, Any]) -> dict[str, Any]:
    """The row as a later poll of the same day overwrote it: its value is not the day's end."""
    return {**row, "updated_at": f"{row['asof']}T07:00:00+00:00"}


@BOTH_MODES
@pytest.mark.parametrize("details", [[USDT], [SPECK, USDT]], ids=["gone", "speck"])
async def test_holdings_that_only_show_the_rest_are_no_evidence_of_the_coin(
    key_mode: bool, details: list[dict[str, str]]
) -> None:
    """Every row with the coin is unusable and the usable ones hold cash only: they agree with the
    live balance, and nothing says what the account held before."""
    cal = Calendar.now()
    holdings = [
        _late(row) if row["symbol"] == "BTC" else row
        for row in founder_holdings_rows(cal)
        if not (row["symbol"] == "BTC" and row["asof"] > cal.day(3))
    ]
    run = await run_switched_derive(
        cal=cal,
        key_mode=key_mode,
        balance_details=details,
        total_eq="300",
        marks=[],
        holdings_rows=holdings,
    )
    _refused(run, "switch_anchor_unpriced")


async def test_a_holdings_row_of_the_first_marks_own_day_is_compared() -> None:
    """The only usable row with the coin and the first mark carry the same day; the row was read
    first."""
    cal = Calendar.now()
    holdings = [
        _late(row) if row["symbol"] == "BTC" and row["asof"] < cal.day(1) else row
        for row in founder_holdings_rows(cal)
        if row["symbol"] == "BTC" or row["asof"] >= cal.day(1) or row["asof"] < cal.day(13)
    ]
    run = await run_switched_derive(
        cal=cal,
        balance_details=[USDT],
        total_eq="300",
        marks=_marks(cal, gone=range(2, 3))[-2:-1],
        holdings_rows=holdings,
    )
    _refused(run, "outflow_unexplained")


async def test_the_coin_leaving_between_the_holdings_row_and_the_first_mark_refuses() -> None:
    """Both carry the same day; the holdings are read about 01:00Z and the mark after them."""
    cal = Calendar.now()
    run = await run_switched_derive(
        cal=cal,
        balance_details=[USDT],
        total_eq="300",
        marks=_marks(cal, gone=range(1, 2))[-1:],
    )
    _refused(run, "outflow_unexplained")


@pytest.mark.parametrize("nights", [0, 2])
async def test_a_rest_that_is_still_mostly_the_coin_does_not_hide_the_exit(nights: int) -> None:
    cal = Calendar.now()
    price = _close(cal, 1)
    rest = [{"ccy": "BTC", "eq": "0.01", "eqUsd": str(0.01 * price)}, {**USDT, "eq": "10", "eqUsd": "10"}]
    holdings = [
        {**row, "value_usd": str(0.01 * price) if row["symbol"] == "BTC" else "10"}
        if row["asof"] > cal.day(3)
        else row
        for row in founder_holdings_rows(cal)
    ]
    left = 0.01 * price + 10
    marks = [m._replace(nav_usd=left) for m in _marks(cal, gone=range(0))[-nights:]] if nights else []
    run = await run_switched_derive(
        cal=cal, balance_details=rest, total_eq=str(left), marks=marks, holdings_rows=holdings
    )
    _refused(run, "outflow_unexplained")


@pytest.mark.parametrize("details", [[USDT], [SPECK, USDT]], ids=["gone", "speck"])
async def test_no_level_at_all_from_before_the_exit_refuses(
    details: list[dict[str, str]],
) -> None:
    """One holdings row without a readable day removes the holdings from every estimate."""
    cal = Calendar.now()
    run = await run_switched_derive(
        cal=cal,
        balance_details=details,
        total_eq="300",
        marks=[],
        holdings_rows=[
            *founder_holdings_rows(cal),
            {"symbol": "USDT", "value_usd": "1", "asof": None, "holding_type": "spot"},
        ],
    )
    _refused(run, "switch_anchor_unpriced")


@pytest.mark.parametrize("arrived", [200_000, 238_000, 300_000, 600_000])
async def test_dollars_that_arrive_the_same_day_do_not_hide_the_coin_that_left(arrived: int) -> None:
    """The coin converted elsewhere and moved back as dollars, or simply new money."""
    cal = Calendar.now()
    marks = _marks(cal, gone=range(1, 2))
    marks[-1] = marks[-1]._replace(nav_usd=arrived + CASH)
    run = await run_switched_derive(
        cal=cal,
        bills=[*founder_bills(cal), _transfer(61, cal, 1, str(arrived), ccy="USDT")],
        balance_details=[{"ccy": "USDT", "eq": str(arrived + 300), "eqUsd": str(arrived + 300)}],
        total_eq=str(arrived + 300),
        marks=marks,
    )
    _refused(run, "outflow_unexplained")


async def test_an_out_and_back_the_next_day_does_not_explain_the_coin_that_left() -> None:
    cal = Calendar.now()
    bills = [
        *founder_bills(cal),
        _transfer(62, cal, 2, f"{QTY}"),
        _transfer(63, cal, 2, f"-{QTY}", ts=cal.noon_ms(2) + 60_000),
    ]
    run = await run_switched_derive(
        cal=cal, bills=bills, balance_details=[USDT], total_eq="300",
        marks=_marks(cal, gone=range(1, 4)),
    )
    _refused(run, "outflow_unexplained")


async def test_a_drop_whose_bills_the_venue_no_longer_serves_is_not_judged() -> None:
    """The archive ends at the floor day, so a bill older than it cannot be asked for."""
    now = datetime.now(timezone.utc)
    floor = _okx_archive_floor_day(now)
    day = datetime.fromisoformat(floor).replace(tzinfo=timezone.utc)
    for age, judged in ((1, False), (0, True)):
        after = day - timedelta(days=age)
        levels = [_level(after - timedelta(days=1), 100.0), _level(after, 10.0)]
        assert _unexplained_drop(levels, from_day=floor, flows=[], pnl_by_day=[]) is judged


@pytest.mark.parametrize(
    "details,total_eq",
    [
        ([USDT], "239300"),
        ([], "300"),
        ([USDT, {"ccy": "BTC", "eq": "", "eqUsd": ""}], "300"),
        ([USDT, {"ccy": "BTC", "eqUsd": "0"}], "300"),
        ([USDT, {"ccy": "BTC", "eq": "0.00000001", "eqUsd": "0"}], "300"),
    ],
    ids=["details short of the total", "no details", "blank amounts", "no eq", "held, no value"],
)
async def test_a_balance_that_does_not_prove_the_coin_gone_keeps_todays_refusal(
    details: list[dict[str, str]], total_eq: str
) -> None:
    """The transfer row is there, so only the balance keeps this from being a normal day."""
    cal = Calendar.now()
    run = await _run(cal, transfer=True, details=details, total_eq=total_eq)
    _refused(run, "switch_anchor_unpriced")


@pytest.mark.parametrize(
    "row,expected",
    [
        ({"totalEq": "300", "details": [USDT]}, ({"USDT": 300.0}, 0.0)),
        ({"totalEq": "300", "details": [USDT, {"ccy": "BTC", "eq": "0", "eqUsd": "0"}]}, ({"USDT": 300.0}, 0.0)),
        ({"totalEq": "300", "details": [USDT, {"ccy": "BTC", "eq": "nan", "eqUsd": "0"}]}, None),
        ({"totalEq": "300", "details": [USDT, {"ccy": "BTC", "eq": "0", "eqUsd": "nan"}]}, None),
        ({"totalEq": "300", "details": [USDT, None]}, None),
        ({"details": [USDT]}, None),
        ({"totalEq": "300"}, None),
        ({}, None),
    ],
)
def test_coins_held_is_none_unless_the_response_is_whole(row: dict[str, Any], expected: Any) -> None:
    assert _okx_coins_held(row) == expected


async def test_an_old_withdrawal_past_the_archive_does_not_refuse_an_account_that_holds_its_coin() -> None:
    """The bills walk asks for 93 days, the archive answers for about three months: in between, a
    withdrawal booked for months has lost its bill."""
    cal = Calendar.now()
    floor = datetime.fromisoformat(_okx_archive_floor_day(datetime.now(timezone.utc)))
    recent = _marks(cal, gone=range(0))
    old = [
        recent[0]._replace(
            mark_day=(floor - timedelta(days=age)).date().isoformat(),
            marked_at=(floor - timedelta(days=age - 1))
            .replace(tzinfo=timezone.utc, minute=25)
            .isoformat(),
            nav_usd=usd,
        )
        for age, usd in ((2, 1_000_000.0), (1, 240_000.0))
    ]
    price = _close(cal, 1)
    run = await run_switched_derive(
        cal=cal,
        balance_details=[{"ccy": "BTC", "eq": str(QTY), "eqUsd": str(QTY * price)}, USDT],
        total_eq=str(QTY * price + CASH),
        marks=[*old, *recent],
    )
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result


def _level(day: datetime, usd: float) -> _BookLevel:
    """A level for ``day``, read at 00:25Z the day after like a nightly mark."""
    read = day + timedelta(days=1, minutes=25)
    return _BookLevel(day.date().isoformat(), int(read.timestamp() * 1000), usd)


def test_what_accounts_for_a_drop() -> None:
    first = datetime(2026, 1, 1, tzinfo=timezone.utc)
    levels = [_level(first, 100.0), _level(first + timedelta(days=1), 40.0)]

    def flow(hours: float, amount: float) -> FlowInstant:
        at = first + timedelta(hours=hours)
        return FlowInstant(int(at.timestamp() * 1000), at.date().isoformat(), amount)

    for flows, pnl, unexplained in (
        ([], [], True),
        ([flow(36, -20.0)], [], False),  # between the two reads
        ([flow(48.2, -20.0)], [], False),  # after midnight, before the read
        ([flow(24.2, -20.0)], [], True),  # already inside the first level
        ([flow(49, -20.0)], [], True),  # after the second read
        ([flow(36, -20.0), flow(37, 20.0)], [], True),  # out and back is no outflow
        ([], [("2026-01-02", -20.0)], False),
        ([], [("2026-01-03", -20.0)], False),  # lost just before the read
        ([], [("2026-01-01", -20.0)], True),
        ([], [("2026-01-02", 60.0)], True),  # a gain explains nothing
    ):
        assert (
            _unexplained_drop(levels, from_day="2026-01-01", flows=flows, pnl_by_day=pnl)
            is unexplained
        ), (flows, pnl)
    # A large deposit followed by a 10% fall is a fall, not a vanished coin.
    grown = [levels[0], levels[1]._replace(usd=540.0)]
    assert not _unexplained_drop(
        grown, from_day="2026-01-01", flows=[flow(36, 500.0)], pnl_by_day=[]
    )


async def test_a_real_loss_booked_in_the_bills_is_not_refused() -> None:
    """The coin was sold to pay a trading loss: the bills say so, and the loss is published."""
    cal = Calendar.now()
    loss = QTY * _close(cal, 2)
    sale = okx_bill(71, cal.noon_ms(1), "BTC", "0", f"-{QTY}", pnl="0", fee="0")
    run = await run_switched_derive(
        cal=cal,
        bills=[*founder_bills(cal), bill(70, cal, 1, "USDT", f"-{loss}", "0"), sale],
        balance_details=[USDT],
        total_eq="300",
        marks=_marks(cal, gone=range(1, 2)),
    )
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert _returns(run)[cal.day(1)] < -0.99


async def test_the_log_counts_the_transfer_rows_and_nothing_else(
    caplog: pytest.LogCaptureFixture,
) -> None:
    cal = Calendar.now()
    with caplog.at_level(logging.INFO):
        await _run(cal, transfer=True)
    (line,) = [r.getMessage() for r in caplog.records if "transfer rows read" in r.getMessage()]
    assert line == "derive_broker_dailies: okx transfer rows read: stable=0 coin=1"
