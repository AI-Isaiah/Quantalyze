"""Phase 308: the days on which a switched OKX account holds none of its coin.

The derive carries the whole account in the coin, so once the coin had left and dollars were in the
account it stored returns for days without the coin: points in the coin chart, and, where no mark covers
the day, the coin's price move as the DOLLAR return of money that was not in the coin.

All amounts are synthetic. The coin leaves on day ``OUT`` (days are counted back from today)."""
from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from typing import Any

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity, read_native_key_inputs
from services.allocator_equity_derive import read_dropped_day_pnl, read_realized_terminal
from services.external_flows import ExternalFlow
from services.job_worker import DispatchOutcome, _stated_left_out_days
from services.nav_marks import StoredMark
from tests.fixtures.okx_unit_switch_derive_harness import (
    Calendar,
    SwitchedDeriveCapture,
    founder_bills,
    founder_closes,
    founder_holdings_rows,
    run_switched_derive,
)
from tests.test_okx_transfer_flows_switched import _returns, _transfer
from tests.test_okx_unit_switch_readers import _run_runner

QTY = 2.0
OUT = 9
CASH = 40_000.0  # 300 until the day before the exit, when the rest is paid in
BOTH_MODES = pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])


def _close(cal: Calendar, back: int) -> float:
    return float(founder_closes(cal).loc[pd.Timestamp(cal.day(back))])


def _holdings(
    cal: Calendar, coins: Mapping[int, float], drop: tuple[int, ...] = ()
) -> list[dict[str, Any]]:
    """End-of-day holdings: ``coins`` on the listed days (``QTY`` before the exit, else none), and the
    dollars, paid in the day before the exit. A day in ``drop`` has no row at all."""
    rows = [r for r in founder_holdings_rows(cal) if r["asof"] < cal.day(13)]
    for back in range(14, 0, -1):
        held = coins.get(back, QTY if back > OUT else 0.0)
        asof = cal.day(back - 1)
        if back in drop:
            continue
        if held:
            value = held * _close(cal, back)
            rows.append(
                {"symbol": "BTC", "quantity": held, "value_usd": value, "asof": asof, "holding_type": "spot"}
            )
        cash = CASH if back <= OUT + 1 else 300.0
        rows.append({"symbol": "USDT", "value_usd": cash, "asof": asof, "holding_type": "spot"})
    return rows


def _mark(cal: Calendar, back: int, nav: float) -> StoredMark:
    read_at = datetime.fromisoformat(cal.day(back)).replace(tzinfo=timezone.utc) + timedelta(
        days=1, minutes=25
    )
    return StoredMark(
        mark_day=cal.day(back), marked_at=read_at.isoformat(), venue="okx", nav_usd=nav,
        open_pnl_usd=0.0, nav_native=None, native_unit=None,
    )


async def _run(
    cal: Calendar,
    *,
    key_mode: bool = False,
    coins: Mapping[int, float] | None = None,
    drop: tuple[int, ...] = (),
    marks: list[StoredMark] | None = None,
    back_in: int | None = None,
    paid_in: tuple[int, float] | None = None,
    rows: list[dict[str, Any]] | None = None,
) -> SwitchedDeriveCapture:
    coins = coins or {}
    bills = [
        *founder_bills(cal),
        _transfer(59, cal, OUT + 1, str(CASH - 300.0), ccy="USDT"),
        _transfer(60, cal, OUT, f"-{QTY}"),
    ]
    if back_in is not None:
        bills.append(_transfer(61, cal, back_in, str(QTY)))
    if paid_in is not None:
        bills.append(_transfer(62, cal, paid_in[0], str(paid_in[1]), ccy="USDT"))
    cash = CASH + (paid_in[1] if paid_in is not None else 0.0)
    left = coins.get(1, 0.0)
    coin_usd = left * _close(cal, 1)
    details = [{"ccy": "USDT", "eq": str(cash), "eqUsd": str(cash)}]
    if left:
        details.append({"ccy": "BTC", "eq": str(left), "eqUsd": str(coin_usd)})
    run = await run_switched_derive(
        cal=cal, key_mode=key_mode, bills=bills, marks=marks or [], balance_details=details,
        total_eq=str(cash + coin_usd), holdings_rows=_holdings(cal, coins, drop) if rows is None else rows,
    )
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    return run


def _key_inputs(run: SwitchedDeriveCapture) -> dict[str, Any]:
    (payload,) = [
        r["payload"] for r in run.rows_for("allocator_equity_derived")
        if str(r.get("kind")).startswith("key_inputs:")
    ]
    return payload


def _segments(run: SwitchedDeriveCapture, key_mode: bool) -> dict[str, Any]:
    return (_key_inputs(run) if key_mode else run.prestamp)["unit_segments"]


def _composed(*runs: SwitchedDeriveCapture) -> tuple[dict[str, float], list[str]]:
    """The allocator's own compose over what the keys stored: the level per day, and why it degrades."""
    p = {f"K{i}": _key_inputs(run) for i, run in enumerate(runs)}
    native = {k: n for k, v in p.items() if (n := read_native_key_inputs(v)) is not None}
    out = compose_allocator_equity(
        {k: pd.Series(_returns(run)).sort_index() for k, run in zip(p, runs)},
        {k: [ExternalFlow(f["utc_day_iso"], f["usd_signed"]) for f in v["flows"]] for k, v in p.items()},
        {k: v["anchor_usd"] for k, v in p.items()},
        realized_terminal_by_key={k: read_realized_terminal(v) for k, v in p.items()},
        dropped_day_pnl_by_key={k: read_dropped_day_pnl(v) for k, v in p.items()},
        tiny_base_days_by_key={k: _stated_left_out_days(v) for k, v in p.items()},
        unpriced_days_by_key={k: n.unpriced_days for k, n in native.items()},
        segment_terminals_by_key={k: dict(n.segment_terminals) for k, n in native.items()},
    )
    return {row["date"]: row["equity_usd"] for row in out["curve"]}, list(out["degrade_reasons"])


def _coin_points(run: SwitchedDeriveCapture, key_mode: bool = False) -> dict[str, float]:
    return {p["date"]: p["value"] for p in _segments(run, key_mode)["segments"][1]["returns"]}


def _days(cal: Calendar, newest: int, oldest: int) -> set[str]:
    return {cal.day(back) for back in range(newest, oldest + 1)}


@BOTH_MODES
async def test_a_day_without_the_coin_has_no_return_at_all_when_no_mark_gives_one(key_mode: bool) -> None:
    cal = Calendar.now()
    run = await _run(cal, key_mode=key_mode)
    without = _days(cal, 1, OUT - 1)
    points, usd = _coin_points(run, key_mode), _returns(run)
    assert cal.day(OUT) in points and cal.day(OUT) in usd, "the coin was there when that day began"
    assert not without & set(points), "the coin chart ends with the coin"
    assert not without & set(usd), "the coin's price move is not a return of dollars"
    assert without <= set(_segments(run, key_mode)["withheld_days"]), "the days are named, not silent"


@BOTH_MODES
async def test_a_mark_gives_the_day_its_dollar_return_and_covers_a_gap_once(key_mode: bool) -> None:
    """No mark for days 6 and 5: the mark of day 4 carries the whole stretch from the mark of day 7."""
    cal = Calendar.now()
    nav = {back: CASH + 400.0 * (OUT - back) for back in (8, 7, 4, 3, 2, 1)}
    marks = [_mark(cal, 10, QTY * _close(cal, 10) + CASH), _mark(cal, OUT, CASH)]
    run = await _run(cal, key_mode=key_mode, marks=[*marks, *(_mark(cal, b, v) for b, v in nav.items())])
    usd = _returns(run)
    assert not {cal.day(6), cal.day(5)} & set(usd)
    assert usd[cal.day(4)] == pytest.approx(nav[4] / nav[7] - 1.0, rel=1e-12)
    growth = 1.0
    for back in range(1, OUT):
        growth *= 1.0 + usd.get(cal.day(back), 0.0)
    assert growth == pytest.approx(nav[1] / CASH, rel=1e-12), "nothing lost, nothing counted twice"
    assert not _days(cal, 1, OUT - 1) & set(_coin_points(run, key_mode))


@BOTH_MODES
async def test_a_first_mark_after_days_without_a_return_invents_none(key_mode: bool) -> None:
    cal = Calendar.now()
    run = await _run(cal, key_mode=key_mode, marks=[_mark(cal, b, CASH + 100.0 * (4 - b)) for b in (4, 3, 2, 1)])
    usd = _returns(run)
    assert not _days(cal, 5, OUT - 1) & set(usd)
    assert usd.get(cal.day(4), 0.0) == 0.0, "the first mark has nothing to be measured against"
    assert usd[cal.day(3)] == pytest.approx(100.0 / CASH, rel=1e-12)


@pytest.mark.parametrize("first", [4, 1])
async def test_days_without_the_coin_before_the_first_mark_do_not_break_the_record(first: int) -> None:
    """The series runner must see the days as named, or it drops the record before them."""
    cal = Calendar.now()
    run = await _run(cal, marks=[_mark(cal, b, CASH) for b in range(first, 0, -1)])
    rows = [{"date": d, "daily_return": v} for d, v in sorted(_returns(run).items())]
    out, spy, _ = await _run_runner(rows, run.prestamp["data_quality_flags"])
    series = spy.call_args.args[0]
    assert not series.isna().any(), "a day left out by name is absent, not a break"
    assert "headline_since" not in out["data_quality_flags"]


async def test_the_record_stays_whole_once_the_gap_is_older_than_the_bills(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The coin is away on days 8 to 6 and the marks start on day 3. A later night no longer reads bills
    of the gap; the stored record still names its days, and the series runner must see them."""
    cal = Calendar.now()
    coins = dict.fromkeys(range(1, 7), QTY)
    marks = [_mark(cal, b, CASH + QTY * _close(cal, b)) for b in (3, 2, 1)]
    first = await _run(cal, coins=coins, back_in=6, marks=marks)
    monkeypatch.setattr("services.exchange.OKX_BILLS_REACH_DAYS", 6)
    monkeypatch.setattr("services.job_worker._okx_archive_floor_day", lambda _now: cal.day(4))
    coin_usd = QTY * _close(cal, 1)
    later = await run_switched_derive(
        cal=cal, bills=[_transfer(61, cal, 6, str(QTY))], marks=marks,
        holdings_rows=_holdings(cal, coins),
        stored_analytics_row={"unit_segments": first.prestamp["unit_segments"]},
        balance_details=[
            {"ccy": "USDT", "eq": str(CASH), "eqUsd": str(CASH)},
            {"ccy": "BTC", "eq": str(QTY), "eqUsd": str(coin_usd)},
        ],
        total_eq=str(CASH + coin_usd),
    )
    assert later.result is not None and later.result.outcome == DispatchOutcome.DONE, later.result
    fresh = _returns(later)
    kept = {day: value for day, value in _returns(first).items() if day < min(fresh)}
    rows = [{"date": d, "daily_return": v} for d, v in sorted({**kept, **fresh}.items())]
    out, spy, _ = await _run_runner(rows, later.prestamp["data_quality_flags"])
    assert not spy.call_args.args[0].isna().any()
    assert "headline_since" not in out["data_quality_flags"]


@pytest.mark.parametrize("first", [4, 1])
async def test_the_allocator_book_holds_the_level_of_the_first_mark_day(first: int) -> None:
    cal = Calendar.now()
    run = await _run(cal, key_mode=True, marks=[_mark(cal, b, CASH) for b in range(first, 0, -1)])
    levels, reasons = _composed(run)
    assert reasons == []
    assert [levels.get(cal.day(b)) for b in range(1, OUT)] == pytest.approx([CASH] * (OUT - 1), rel=1e-9)


@BOTH_MODES
async def test_a_first_mark_right_after_the_exit_of_an_almost_empty_account(key_mode: bool) -> None:
    """Only 300 is left, so the first mark day is a near-empty day as well as one without the coin. It
    was listed twice and refused the key for good."""
    cal = Calendar.now()
    rest = 300.0
    run = await run_switched_derive(
        cal=cal, key_mode=key_mode, bills=[*founder_bills(cal), _transfer(60, cal, 3, f"-{QTY}")],
        balance_details=[{"ccy": "USDT", "eq": str(rest), "eqUsd": str(rest)}], total_eq=str(rest),
        marks=[_mark(cal, b, rest) for b in (2, 1)],
        holdings_rows=[
            r for r in founder_holdings_rows(cal) if not (r["symbol"] == "BTC" and r["asof"] > cal.day(3))
        ],
    )
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert not _days(cal, 1, 2) & set(_returns(run))
    if key_mode:
        levels, reasons = _composed(run)
        assert reasons == []
        assert [levels.get(cal.day(b)) for b in (3, 2, 1)] == pytest.approx([rest] * 3, rel=1e-9)


async def test_a_deposit_on_a_day_without_the_coin_does_not_degrade_the_allocator_book() -> None:
    cal = Calendar.now()
    levels, reasons = _composed(await _run(cal, key_mode=True, paid_in=(5, 5_000.0)))
    assert reasons == []
    assert levels[cal.day(6)] == pytest.approx(CASH, rel=1e-9)
    assert levels[cal.day(5)] == pytest.approx(CASH + 5_000.0, rel=1e-9)


async def test_a_late_poll_on_the_day_the_coin_left_does_not_drop_that_day() -> None:
    """The 15:00Z poll overwrites both rows: the coin is dust by then, but it was there at midnight."""
    cal = Calendar.now()
    rows = _holdings(cal, {OUT + 1: 0.000001})
    for row in rows:
        if row["asof"] == cal.day(OUT):
            row["updated_at"] = f"{cal.day(OUT)}T15:00:00+00:00"
    run = await _run(cal, rows=rows)
    assert cal.day(OUT) in _coin_points(run) and cal.day(OUT) in _returns(run)


async def test_the_coin_chart_goes_on_when_the_coin_is_back() -> None:
    """Back on day 5: that day began without the coin, day 4 began with it. No point carries the gap."""
    cal = Calendar.now()
    run = await _run(cal, coins=dict.fromkeys((5, 4, 3, 2, 1), QTY), back_in=5)
    points = _coin_points(run)
    assert not _days(cal, 5, OUT - 1) & set(points)
    assert _days(cal, 1, 4) <= set(points)
    assert all(abs(points[cal.day(b)]) < 1e-9 for b in range(1, 5)), "no coin was won or lost"


async def test_a_coin_around_one_percent_adds_no_false_return() -> None:
    """The end of days 8, 6 and 4 hold just over 1 % of the coin, the others just under."""
    cal = Calendar.now()
    share = {b: (0.0102 if b % 2 == 0 else 0.0098) for b in range(1, OUT)}
    coins = {b: s / (1.0 - s) * CASH / _close(cal, b) for b, s in share.items()}
    points = _coin_points(await _run(cal, coins=coins))
    after = {day: value for day, value in points.items() if day > cal.day(OUT)}
    assert set(after) == {cal.day(b - 1) for b, s in share.items() if s > 0.01 and b > 1}
    assert all(abs(value) < 1e-9 for value in after.values()), after


async def test_a_day_whose_holdings_are_missing_stays_as_it_is() -> None:
    cal = Calendar.now()
    points = _coin_points(await _run(cal, drop=(6,)))
    assert cal.day(5) in points
    assert not (_days(cal, 1, OUT - 1) - {cal.day(5)}) & set(points)


@pytest.mark.parametrize(
    "unread",
    [{"value_usd": 0.0, "mark_price": 0.0, "raw_payload": {"price_gap": True}}, {"value_usd": "no number"}],
    ids=["no price", "unparseable"],
)
async def test_a_day_whose_coin_could_not_be_read_is_not_a_day_without_the_coin(
    unread: dict[str, Any]
) -> None:
    """The coin is held throughout; its row for the end of day 6 says nothing."""
    cal = Calendar.now()
    rows = [
        {**r, **unread}
        if r["symbol"] == "BTC" and r["asof"] == cal.day(5) else r
        for r in founder_holdings_rows(cal)
    ]
    run = await run_switched_derive(cal=cal, holdings_rows=rows)
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert cal.day(5) in _coin_points(run) and cal.day(5) in _returns(run)


async def test_a_second_poll_on_the_day_of_the_sale_does_not_hide_the_sale() -> None:
    """The second poll writes the dollars and leaves the coin's row of the first poll in place."""
    cal = Calendar.now()
    rows = [r for r in founder_holdings_rows(cal) if not (r["symbol"] == "BTC" and r["asof"] > cal.day(8))]
    for row in rows:
        if row["symbol"] == "USDT" and row["asof"] >= cal.day(8):
            row["value_usd"] = "100000"
            if row["asof"] == cal.day(8):
                row["updated_at"] = f"{cal.day(8)}T15:00:00+00:00"
    run = await run_switched_derive(cal=cal, holdings_rows=rows)
    assert run.result is not None and run.result.outcome == DispatchOutcome.FAILED
    assert "unit switch: switch_back" in (run.result.error_message or "")
