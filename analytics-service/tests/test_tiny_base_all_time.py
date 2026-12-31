"""From 28 January 2027 a nearly empty account is judged against the highest level it ever had
(Phase 308, founder 2026-12-31). Before that day the 30-day high decides, exactly as it did.

A day leaves the returns when it starts under 1,000 dollars (0.02 BTC) and under 1% of the high. With
the 30-day high an account emptied on 29 December counted again on 28 January, on what was left.

The date, the 1%, the 1,000 and the 30 days are written out here and never read from the module.
"""
from __future__ import annotations

import random
from collections.abc import Mapping
from datetime import date, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import pandas as pd
import pytest

import services.nav_marks_apply as nma
import services.tiny_base as tb
from services.nav_twr import chain_linked_twr
from tests.test_flowcarry_read_window import STRATEGY, Book, World, _at, night

START = "2027-01-28"


def _day(start: str, offset: int) -> str:
    return (date.fromisoformat(start) + timedelta(days=offset)).isoformat()


def _apply(
    levels: Mapping[str, float],
    flows: Mapping[str, float] | None = None,
    returns: pd.Series | None = None,
    **kwargs: object,
) -> tuple[dict[str, float], nma.MarkedSeries]:
    marks = [nma.AppliedMark(day, nav, 0.0) for day, nav in levels.items()]
    first = _day(marks[0].day, -1)
    source = pd.Series([0.0], index=[first], dtype="float64") if returns is None else returns
    out = nma.apply_marks(source, flows or {}, marks, **kwargs)  # type: ignore[arg-type]
    return {str(k)[:10]: float(v) for k, v in out.returns.items()}, out


def test_the_start_date_is_pinned() -> None:
    assert tb.TINY_BASE_ALL_TIME_FROM == START


def test_an_emptied_account_stays_out_past_the_30_days_and_counts_again_from_1000_dollars() -> None:
    """97,000 until 28 December, 290 left on the 29th, 10,000 paid in on 10 February. Every day that
    starts on the 290 is out, 28 January included; the first day that starts on 10,290 counts."""
    levels = {_day("2026-12-01", i): 97_000.0 for i in range(28)}
    levels |= {_day("2026-12-29", i): 290.0 + i for i in range(43)}  # through 9 February
    levels |= {_day("2027-02-10", i): 10_333.0 + 100.0 * i for i in range(5)}
    rows, out = _apply(levels, {"2026-12-29": -96_710.0, "2027-02-10": 10_000.0})
    left_out = [_day("2026-12-30", i) for i in range(43)]
    assert left_out[-1] == "2027-02-10"
    assert list(out.tiny_base_days) == left_out
    assert not set(left_out) & set(rows)
    assert rows["2026-12-29"] == pytest.approx(0.0)
    assert rows["2027-02-11"] == pytest.approx(100.0 / 10_333.0)


@pytest.mark.parametrize(
    ("before", "left", "floor"), [(126_000.0, 700.0, 1_000.0), (1.15, 0.0088, 0.02)]
)
def test_an_account_emptied_long_before_pauses_on_the_start_date_and_keeps_its_losses(
    before: float, left: float, floor: float
) -> None:
    """Emptied in October, then trading on what is left and losing 1% a day. Its days up to
    27 January stay in the record as they are; from 28 January on there is none."""
    levels = {"2026-10-01": before, "2026-10-02": left}
    levels |= {_day("2026-10-02", i): left * 0.99**i for i in range(1, 140)}
    rows, out = _apply(levels, {"2026-10-02": left - before}, tiny_base_floor=floor)
    assert rows["2027-01-27"] == pytest.approx(-0.01)
    assert max(rows) == "2027-01-27"
    # The 30-day rule: out while the high of 1 October is in the window, back in from 1 November.
    assert [d for d in out.tiny_base_days if d < START] == [_day("2026-10-03", i) for i in range(29)]
    assert [d for d in out.tiny_base_days if d >= START] == [d for d in levels if d >= START]


def test_an_account_that_was_always_small_keeps_counting() -> None:
    levels = {_day("2026-12-01", i): 500.0 - i for i in range(100)}
    rows, out = _apply(levels)
    assert out.tiny_base_days == ()
    assert set(levels) <= set(rows)


@pytest.mark.parametrize("basis", ["returns", "day_pnl", "writer"])
def test_the_high_may_lie_long_before_the_first_reading(basis: str) -> None:
    """The first reading is on 20 January; the 100,000 left on 2 November, 79 days before it, so only
    the rolled levels know the account was ever large."""
    days = [_day("2026-10-01", i) for i in range(111)]
    assert days[-1] == "2027-01-19"
    returns = pd.Series([0.0] * len(days), index=days, dtype="float64")
    kwargs: dict[str, object] = {}
    if basis != "returns":
        kwargs |= {"day_pnl": {day: 0.0 for day in days}, "roll_basis": "day_pnl"}
    if basis == "writer":
        kwargs["writer_terminal"] = ("2027-01-19", 400.0)
    levels = {_day("2027-01-20", i): 400.0 + i for i in range(20)}
    rows, out = _apply(levels, {"2026-11-02": -99_600.0}, returns, **kwargs)
    assert list(out.tiny_base_days) == [d for d in levels if d >= START]
    assert {"2027-01-20", "2027-01-27"} <= set(rows)


class _Emptied(World):
    """97,000 from 10 December, 290 left on 29 December, one dollar of profit a day after that. The
    first reading is on 5 January, so no reading ever saw the 97,000."""

    def closes(self, day: str) -> list[tuple[datetime, float]]:
        if day == "2026-12-29" and len(self.flows) == 1:
            return [(_at(day, 14), -96_710.0)]
        return [(_at(day, 14), 1.0 if day > "2026-12-29" else 0.0)]


@pytest.mark.asyncio
@pytest.mark.parametrize("cause", ["withdrawal", "loss"])
@pytest.mark.parametrize("venue", ["okx", "bybit"])
async def test_the_high_is_kept_when_the_exchange_no_longer_serves_it(venue: str, cause: str) -> None:
    """The nightly derive of a key and its strategy. The later night is past the exchange's window
    (three months on OKX, a year on Bybit), which then starts after the first reading.

    Up to 27 January the days from the first reading on count, because the 30-day rule does not find
    the high here: the days before the reading are left out themselves and carry no return to roll by."""
    flows = [(_at("2026-12-10", 9), 97_000.0)]
    if cause == "withdrawal":
        flows.append((_at("2026-12-29", 9), -96_710.0))
    book = Book(_Emptied("2026-12-10", tuple(flows), first_mark="2027-01-05"), venue)
    for today in ("2027-02-10", "2027-04-25" if venue == "okx" else "2028-01-25"):
        await night(book, today)
        await night(book, today, key_mode=False)
        for axis in ("key", "strategy"):
            rows = book.rows() if axis == "key" else book.rows(STRATEGY)
            assert max(rows) == "2027-01-27", (today, axis)
            assert not {"2026-12-30", "2027-01-05"} & set(rows)
        assert book.inputs is not None
        # The 7 dollars earned on the left-out days up to the reading are not known to the roll.
        assert 97_000.0 <= book.inputs["high_before_marks"] <= 97_000.0 * 297.0 / 290.0 + 1.0
        assert _day(today, -1) in book.inputs["tiny_base_days"]


@pytest.mark.parametrize("first_night", ["2027-01-30", "2027-04-20"])
def test_withdrawn_profits_do_not_raise_the_high_when_their_days_are_no_longer_served(
    first_night: str,
) -> None:
    """60,000 earning 0.45% a day, the profit taken out every ten days, 800 left on 3 January. The
    high is about 62,500, so 800 is over 1% of it and every day counts, on every night. The exchange
    serves the returns of 93 days; the older withdrawals are still handed over."""
    returns: dict[str, float] = {}
    levels: dict[str, float] = {}
    flows: dict[str, float] = {}
    level = 60_000.0
    for i in range(200):
        day = _day("2026-10-15", i)
        returns[day] = 0.0045 if i < 80 else 0.0
        level *= 1.0 + returns[day]
        if i == 80 or (i < 80 and i % 10 == 9):
            flows[day] = (800.0 if i == 80 else 60_000.0) - level
            level += flows[day]
        levels[day] = level
    start = "2027-01-10"
    true_high = max(v for d, v in levels.items() if d < start)
    assert 625.0 < 0.01 * true_high + 1.0 < 800.0
    high: float | None = None
    for i in range(0, 60, 5):
        tonight = _day(first_night, i) if first_night < "2027-03" else _day(first_night, i // 6)
        served = {d: r for d, r in returns.items() if _day(tonight, -93) <= d < tonight}
        rows, out = _apply(
            {d: v for d, v in levels.items() if start <= d < tonight},
            {d: f for d, f in flows.items() if d < tonight},
            pd.Series(served, dtype="float64"),
            high_before_marks=high,
        )
        high = out.high_before_marks
        assert out.tiny_base_days == (), tonight
        assert high is None or high <= true_high * (1.0 + 1e-9), tonight


def test_a_stored_high_is_not_raised_by_a_later_night() -> None:
    """An account that never held more than 500 dollars. Its coin falls after the first reading, so a
    loss day before it, measured on tonight's balance, reads as -99%. Rolled back through that day the
    account would have held 50,000, and 500 dollars would be nearly empty for good."""
    levels = {_day("2027-01-20", i): 500.0 for i in range(20)}
    returns = pd.Series({"2027-01-10": -0.99, "2027-01-11": 0.0}, dtype="float64")
    rows, out = _apply(levels, {}, returns, high_before_marks=500.0)
    assert out.high_before_marks == 500.0
    assert out.tiny_base_days == ()
    assert START in rows


@pytest.mark.asyncio
@pytest.mark.parametrize("published", [True, False])
async def test_a_paused_strategy_keeps_its_numbers_when_no_counted_day_is_served_any_more(
    published: bool,
) -> None:
    """Emptied on 29 December, first reading on 1 February: from the end of March on the exchange
    serves only left-out days. A published strategy is paused, not broken, so the job ends normally
    and touches neither its rows nor its status. Without published numbers it still fails by name."""
    flows = ((_at("2026-12-10", 9), 97_000.0), (_at("2026-12-29", 9), -96_710.0))
    book = Book(_Emptied("2026-12-10", flows, first_mark="2027-02-01"), "okx")
    for today in ("2027-02-10", "2027-03-20"):
        await night(book, today)
        await night(book, today, key_mode=False)
    before = book.rows(STRATEGY)
    assert len(before) >= 2
    await night(book, "2027-05-20")
    row: dict[str, Any] = {"computation_status": "complete", "metrics_json": {}} if published else {}
    if published:
        await night(book, "2027-05-20", key_mode=False, analytics=row)
        assert row == {"computation_status": "complete", "metrics_json": {}}
    else:
        with pytest.raises(AssertionError, match="insufficient broker history"):
            await night(book, "2027-05-20", key_mode=False, analytics=row)
        assert row["computation_status"] == "failed"
    assert book.rows(STRATEGY) == before


class _EmptiedInFebruary(World):
    def closes(self, day: str) -> list[tuple[datetime, float]]:
        return [(_at(day, 14), 1.0 if day > "2027-02-10" else 0.0)]


@pytest.mark.asyncio
async def test_a_day_left_out_before_the_first_reading_does_not_come_back() -> None:
    """Emptied on 10 February, before any reading. The night of 25 May no longer serves the 97,000 but
    still serves March: those days stay out, and their dollars stay in the book."""
    flows = ((_at("2027-01-05", 9), 97_000.0), (_at("2027-02-10", 9), -96_710.0))
    book = Book(_EmptiedInFebruary("2027-01-05", flows, first_mark="2027-04-01"), "okx")
    for today in ("2027-04-10", "2027-05-25"):
        await night(book, today)
        await night(book, today, key_mode=False, analytics={"computation_status": "complete"})
        for axis in ("key-fc", STRATEGY):
            assert max(book.rows(axis)) == "2027-02-10", (today, axis)
        assert book.inputs is not None
        assert "2027-03-15" in book.inputs["tiny_base_days"]
        earned = {r["utc_day_iso"]: r["pnl_usd"] for r in book.inputs["dropped_day_pnl"]}
        assert earned["2027-03-15"] == pytest.approx(1.0)


@pytest.mark.asyncio
async def test_a_left_out_day_still_brings_the_strategy_up_to_date() -> None:
    """The nightly derive names the last day it measured, left out or not, so the strategies on the
    account are recomputed the same night and do not read as stale."""
    flows = ((_at("2026-12-10", 9), 97_000.0), (_at("2026-12-29", 9), -96_710.0))
    book = Book(_Emptied("2026-12-10", flows, first_mark="2026-12-15"), "okx")
    linked = AsyncMock(return_value=[])
    with patch("services.job_worker._enqueue_linked_strategy_recompute", new=linked):
        await night(book, "2027-02-10")
    assert max(book.rows()) == "2026-12-29"
    assert linked.await_args is not None
    assert linked.await_args.kwargs["per_key_last_day"] == "2027-02-09"


def _random_history(rng: random.Random) -> tuple[dict[str, float], dict[str, float]]:
    """End-of-day levels and flows around the start date: emptied and refilled at random."""
    level = rng.choice([400.0, 5_000.0, 90_000.0])
    levels: dict[str, float] = {}
    flows: dict[str, float] = {}
    for i in range(170):
        day = _day("2026-10-15", i)
        flow = 0.0
        if rng.random() < 0.04:
            target = rng.choice([150.0, 300.0, 900.0, 2_000.0, 80_000.0])
            flow = target - level
            flows[day] = flow
        level = (level + flow) * (1.0 + rng.uniform(-0.03, 0.03))
        levels[day] = level
    return levels, flows


@pytest.mark.parametrize("seed", range(40))
def test_no_day_before_the_start_date_changes(seed: int, monkeypatch: pytest.MonkeyPatch) -> None:
    """The proof the founder asked for. Both writers of returns, with and without missing readings:
    every return, result and level of a day before 28 January is the one the 30-day rule gives. A day
    without a reading has no return under either rule; its result belongs to the next reading."""
    rng = random.Random(seed)
    levels, flows = _random_history(rng)
    marks = {d: v for d, v in levels.items() if rng.random() > 0.1 or d == START}
    index = pd.DatetimeIndex(list(levels)).as_unit("us")
    nav = pd.Series(list(levels.values()), index=index)
    flow = pd.Series([flows.get(d, 0.0) for d in levels], index=index)
    pnl = nav - nav.shift(1) - flow
    pnl.iloc[0] = 0.0

    # 80 days with returns before the first reading, and a high stored by an earlier night.
    first = min(marks)
    earlier = pd.Series(
        [rng.uniform(-0.2, 0.2) for _ in range(80)], index=[_day(first, i - 80) for i in range(80)]
    )
    high = rng.choice([None, 5_000_000.0])

    def _both() -> tuple[dict[str, float], nma.MarkedSeries, pd.Series, dict[str, object]]:
        rows, out = _apply(marks, flows, earlier, dust_floor=100.0, high_before_marks=high)
        realized, meta = chain_linked_twr(nav, pnl, flow, prev0=float(nav.iloc[0] - flow.iloc[0]))
        return rows, out, realized, dict(meta)

    rows, out, realized, meta = _both()
    monkeypatch.setattr(tb, "TINY_BASE_ALL_TIME_FROM", "9999-12-31")
    old_rows, old_out, old_realized, old_meta = _both()

    def _before(values: Mapping[str, float]) -> dict[str, float]:
        return {d: v for d, v in values.items() if d < START}

    assert _before(rows) == _before(old_rows)
    assert {d: v for d, v in _before(out.writer_day_pnl).items() if d in marks} == {
        d: v for d, v in _before(old_out.writer_day_pnl).items() if d in marks
    }
    assert [d for d in out.tiny_base_days if d < START and d in marks] == [
        d for d in old_out.tiny_base_days if d < START and d in marks
    ]
    assert out.marked_levels == old_out.marked_levels
    pd.testing.assert_series_equal(realized[:"2027-01-27"], old_realized[:"2027-01-27"])
    key = "tiny_base_days"
    assert [d for d in meta.get(key, []) if d < START] == [  # type: ignore[attr-defined]
        d for d in old_meta.get(key, []) if d < START  # type: ignore[attr-defined]
    ]


@pytest.mark.parametrize("seed", range(20))
def test_the_high_each_day_is_judged_against(seed: int) -> None:
    """Counted by hand from the levels: 30 days before the start date, every earlier day after it."""
    levels, _ = _random_history(random.Random(seed))
    got = tb.window_peaks(levels, list(levels))
    for day in list(levels)[1:]:
        first = "0000" if day >= START else _day(day, -30)
        assert got[day] == max(v for d, v in levels.items() if first <= d < day), day


def test_the_realized_days_follow_the_same_date() -> None:
    """The writer that works without readings: 100,000, then 400 from 2 December on."""
    days = [_day("2026-12-01", i) for i in range(90)]
    index = pd.DatetimeIndex(days).as_unit("us")
    nav = pd.Series([100_000.0] + [400.0 + i for i in range(89)], index=index)
    pnl = pd.Series([0.0, 0.0] + [1.0] * 88, index=index)
    flow = pd.Series([0.0, -99_600.0] + [0.0] * 88, index=index)
    _, meta = chain_linked_twr(nav, pnl, flow, prev0=100_000.0)
    assert meta["tiny_base_days"] == [
        *(_day("2026-12-03", i) for i in range(29)),  # the 30-day high, until 31 December
        *(d for d in days if d >= START),
    ]
