"""Phase 263 SC-3 - a first mark's stored row survives the bills reach reaching it when the reach day has no record.

The 262-REVIEW-FIX known limit this closes (deadline about 2027-01-27: the earliest OKX mark,
2026-10-26, plus the 93-day reach). Since Phase 262 the OKX non-switched input opens on the first
IN-REACH record (``combine_realized_and_funding`` drops funding older than the bills reach). When the
first stored mark S lies inside the reach but no bill or funding record lies in ``[reach, S)``,
``apply_marks`` sees no input day before S (``pre`` empty), gives S no base and no return row, and
names S as ``covered_from``; the derive's reconcile span then names S and deletes its stored row.
Before 262 the pre-reach funding supplied that base.

Why the rule sits at the marks-apply seam and not in the combiner
------------------------------------------------------------------
CONTEXT's starting design (an explicit zero record on the reach day, inside
``combine_realized_and_funding``) turns ``TestNonSwitchedDeriveKeepsPreReachRows`` RED: that arm
pins 262 D-02 (the series opens on the first in-reach record, never earlier). A single reach-day row
would also leave ``reach+1 .. S-1`` named by the span and uncovered. The narrower rule is
``services.broker_dailies.okx_zero_lead``: a DENSE run of 0.0 days ``[reach, S-1]`` prepended just
before ``apply_marks``, gated on three facts (each can fail, see PROOF-01) and starting no earlier than
the bills archive's documented floor (WR-01, below):

1. S is after the reach (on or before it is 262's R2 case, handled by the span block);
2. no input day lies before S (a real day, NaN included, already gives S a base);
3. raw funding older than the reach exists (the evidence that the walk saw the days from the reach
   on, so a day with no bill and no funding is flat; a true leading edge has none, which keeps the
   GC1-01 leading-edge outcome: the first mark's row is reconciled away).

WR-01 (round 1): the walk's 93-day reach is longer than the archive's documented "last 3 months"
(at most 92 days), so the 1-3 days between them were never returned. A lead from the reach would write
0.0 over a stored real return there, and no later night rebuilds it (the day is then older than the
reach). The lead starts at the later of the reach and ``_okx_archive_floor_day`` (the rule
``_okx_fills_begin_floor_ms`` applies to fills-history); option B (one row at S-1) was not taken
because it would still write a day the archive may not have served when S is within 3 days of the
floor, and it would drop the dense run the switched arm compares. When S is on or before the floor the
range is empty and the series is unchanged. The span block (``job_worker``) then compares the first
mark with the same floor, not the reach, so a first mark in that unserved window is never named and its
stored row survives (SC-3's deadline case).

The reach is read through ``_okx_bills_reach_day(_utc_now())``, the span block's clock seam that
these tests freeze, never the wall-clock ``_now_utc``, so the GC1-01 arms stay load-bearing.

Oracle rule: dates are typed from today minus a LITERAL 93 (the value of ``OKX_BILLS_REACH_DAYS``),
never read back from the helper under test. Strict arms sit at least 5 days inside the reach; an arm
whose first mark sits 1 day inside asserts presence only, because a UTC midnight during the run can
move the derive's reach onto S and turn the case into 262's R2 case (which keeps the stored value).

What each class pins, and how it can fail
-----------------------------------------
``TestSparseFirstMarkKeepsItsRow``: with pre-reach funding, no record in ``[reach, S)`` and S inside
the reach, S's stored row survives. Fails if the call at the seam is gated off or the helper does
not lead the series (N1).
``TestLeadingEdgeIsUnchanged``: with NO funding older than the reach, S's row is still reconciled
away (GC1-01). Fails if gate 3 is dropped (N2).
``TestRecordedDaysAreUnchanged``: a record on the reach day, S on or before the reach, and a record
before S each need no lead; the helper adds nothing. The record-before-S arm fails if gate 2 is
dropped (N3).
``TestOkxZeroLead``: the pure helper, one arm per gate plus the shape of the lead.
``TestSwitchedPathSparseFirstMark``: the founder's OKX accounts are on the switched path (CONTEXT
"SC-3 coverage"). The probe was RED there on the non-switched-only rule (S's row was never written
and a reconcile delete named it), so the call's gate was extended to every OKX derive at the same
seam, outside Phase 261's functions. The arm asserts the row, that no delete names it, and that csv
and the USD unit segment carry the same values on every day from the reach to S, in strategy and key
mode. Fails if the call stops reaching the switched derive (N4).

PROOF-01 (each gate neutered ALONE from a byte backup, its arms go RED, restored with ``cp``, ``cmp``
silent, GREEN)
-----------------------------------------------------------------------------------------------
| id | guard | neuter | arms that go RED |
|----|-------|--------|------------------|
| N1 | the call at the seam | gate false (``False and``) | every TestSparseFirstMarkKeepsItsRow case |
| N2 | gate 3, pre-reach funding | delete the condition | the leading-edge arm, its pure arm, 3 GC1-01 arms |
| N3 | gate 2, no input before S | delete the condition | the record-before-S arm, its pure arm |
| N4 | the call reaches the switched derive | restore ``and _unit_switch is None`` | both switched probe arms |
| N5 | the archive floor (WR-01) | ``lead_start = reach`` | the stored-day arm, both pure floor arms |
| N6 | the span block's bound (WR-01) | compare with ``_okx_bills_reach_day`` again | both boundary-S arms (today-92, today-91) |
"""
from __future__ import annotations

from collections.abc import Sequence
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pandas as pd
import pytest

import services.broker_dailies as broker_dailies
from services.job_worker import DispatchOutcome, _okx_archive_floor_day
from services.nav_marks import StoredMark
from tests.fixtures.okx_unit_switch_derive_harness import Calendar, founder_closes, run_switched_derive
from tests.test_nav_marks_derive_apply import STRATEGY, seed_mark
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    _real_marks_writer,
    route_marks,
)
from tests.test_okx_reach_guard import (
    REACH_DAYS,
    _BoundsDb,
    _day,
    _derive_with_real_combine,
    _funding,
    _realized,
    _STORED,
    _upserted_days,
)


async def _sparse(
    first_back: int,
    *,
    evidence: bool = True,
    record_on_reach: bool = False,
    realized_backs: Sequence[int] = (30, 10, 2),
    stored_back: int | None = None,
) -> tuple[_BoundsDb, date]:
    """The state a nightly OKX derive meets when the first mark S (``first_back`` days back) lies
    inside the reach and no record lies in ``[reach, first record)``.

    Funding sits only at today-113 when ``evidence`` (before the reach), plus one at today-93 (ON the
    reach) when ``record_on_reach``. OKX realized records sit only at ``realized_backs``. A stored
    row ``_STORED`` sits on S (and on ``stored_back`` days ago when given); marks run daily from S to
    yesterday."""
    now = datetime.now(timezone.utc)
    today = now.date()
    funding: list[dict[str, Any]] = []
    if evidence:
        funding.append(_funding(_day(today, 113), -2.0))
    if record_on_reach:
        funding.append(_funding(_day(today, REACH_DAYS), -0.5))
    realized = [
        _realized("okx", _day(today, back), pnl)
        for back, pnl in zip(realized_backs, (40.0, -20.0, 30.0, 25.0, 15.0))
    ]
    db = _BoundsDb()
    first = _day(today, first_back)
    db.csv[(STRATEGY, first)] = _STORED
    if stored_back is not None:
        db.csv[(STRATEGY, _day(today, stored_back))] = _STORED
    nav = 100000.0
    for back in range(first_back, 0, -1):
        seed_mark(db, _day(today, back), nav)
        nav += 10.0
    result = await _derive_with_real_combine(
        db, venue="okx", realized=realized, funding=funding, now=now, stored_marks=True
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return db, today


class TestSparseFirstMarkKeepsItsRow:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("first_back", [60, 87])
    async def test_the_first_mark_row_survives_with_no_reach_day_record(self, first_back: int) -> None:
        """Strict arms (33 and 5 days inside the reach). The surviving row carries the mark step's own
        value: the first mark is measured against its own wallet (no input day, so r_S is 0) with no
        open profit, so its return is exactly 0.0, never the stale ``_STORED``."""
        db, today = await _sparse(first_back)
        first = _day(today, first_back)
        assert (STRATEGY, first) in db.csv, "the first mark's stored row was deleted for want of a base"
        assert db.csv[(STRATEGY, first)] == 0.0
        assert _upserted_days(db), "the derive wrote no row"

    @pytest.mark.asyncio
    @pytest.mark.parametrize("first_back", [REACH_DAYS - 1, REACH_DAYS - 2])
    async def test_a_first_mark_in_the_unserved_boundary_keeps_its_stored_row(self, first_back: int) -> None:
        """WR-01 / SC-3: S at today-92 or today-91 is after the 93-day reach but on or before the
        archive floor (today-88 at the latest, in May of a non-leap year; today-91 at the earliest; so both always are), so no day before it is served
        and no lead can be written. The span block must then treat S as 262 treats a first mark on
        or before the reach: it is never named, so S's stored row survives. Naming it deleted the
        row for good, which is the deadline case SC-3 exists for. A UTC midnight during the run can
        only move the reach onto S (262's R2 case), which keeps ``_STORED`` too."""
        db, today = await _sparse(first_back)
        assert db.csv.get((STRATEGY, _day(today, first_back))) == _STORED


class TestBoundaryDaysAreNotOverwritten:
    @pytest.mark.asyncio
    async def test_a_bill_only_day_the_archive_no_longer_serves_keeps_its_stored_return(self) -> None:
        """WR-01: the bills archive serves the last three calendar months (at most 92 days) while
        the walk requests from today-93, so today-92 is a day the venue no longer returns. Its bill
        (a trade opened and closed inside one funding interval: no funding row) is the last record
        before S, and an earlier night wrote its real return, ``_STORED``. Funding older than the
        reach and S inside it pass all three gates, so the lead must still start no earlier than the
        archive's floor, or it would write 0.0 over that stored day, which no later night rebuilds."""
        db, today = await _sparse(63, stored_back=REACH_DAYS - 1)
        assert db.csv[(STRATEGY, _day(today, REACH_DAYS - 1))] == _STORED


class TestLeadingEdgeIsUnchanged:
    @pytest.mark.asyncio
    async def test_no_funding_before_the_reach_still_clears_the_first_mark_row(self) -> None:
        """GC1-01: with no funding older than the reach the series has a true leading edge, no flat
        history is invented for it, and the first mark's stored row is reconciled away."""
        db, today = await _sparse(60, evidence=False)
        assert (STRATEGY, _day(today, 60)) not in db.csv


class TestRecordedDaysAreUnchanged:
    @pytest.mark.asyncio
    async def test_a_funding_record_on_the_reach_day_needs_no_lead(self) -> None:
        db, today = await _sparse(60, record_on_reach=True)
        assert (STRATEGY, _day(today, 60)) in db.csv
        earliest = _upserted_days(db)[0]
        # The reach-day record opens the series exactly as without the helper: no zero lead is
        # written in front of it. Review 264 WR-02: but the archive serves no day older than its
        # floor, so the first row WRITTEN is the floor day, not the reach day (the days between
        # carry the reach-day record's funding only and keep their stored rows). A UTC midnight
        # during the run can move the floor one day later.
        floor = _okx_archive_floor_day(datetime.now(timezone.utc))
        assert earliest in (floor, (date.fromisoformat(floor) + timedelta(days=1)).isoformat()), earliest

    @pytest.mark.asyncio
    async def test_a_first_mark_on_or_before_the_reach_keeps_the_stored_value(self) -> None:
        """262's R2 case: S before the reach has the row kept by the span block, not by a lead."""
        db, today = await _sparse(REACH_DAYS + 7)
        assert db.csv.get((STRATEGY, _day(today, REACH_DAYS + 7))) == _STORED

    @pytest.mark.asyncio
    async def test_a_record_before_the_first_mark_adds_no_zero_day(self) -> None:
        """Gate 2: a real input day before S already gives S a base. A lead over it would repeat
        that day, so nothing may be written before the first record."""
        db, today = await _sparse(60, realized_backs=(70, 30, 10, 2))
        assert _upserted_days(db)[0] >= _day(today, 70), _upserted_days(db)[0]


def _series(days: Sequence[str], values: Sequence[float], name: str | None = "returns") -> pd.Series:
    index = pd.DatetimeIndex(pd.to_datetime(list(days))).as_unit("us")
    return pd.Series(list(values), index=index, dtype="float64", name=name)


_REACH = "2026-09-01"
_FUNDING_BEFORE_REACH = [_funding("2026-08-20", -1.0)]


class TestOkxZeroLead:
    def test_unchanged_when_the_first_mark_is_the_reach_day(self) -> None:
        returns = _series(["2026-09-03"], [0.01])
        out = broker_dailies.okx_zero_lead(returns, _FUNDING_BEFORE_REACH, _REACH, _REACH, _REACH)
        pd.testing.assert_series_equal(out, returns)

    def test_unchanged_when_a_real_input_day_precedes_the_first_mark(self) -> None:
        returns = _series(["2026-09-03", "2026-09-08"], [0.01, 0.02])
        out = broker_dailies.okx_zero_lead(returns, _FUNDING_BEFORE_REACH, "2026-09-05", _REACH, _REACH)
        pd.testing.assert_series_equal(out, returns)

    def test_unchanged_when_a_nan_input_day_precedes_the_first_mark(self) -> None:
        returns = _series(["2026-09-03", "2026-09-08"], [float("nan"), 0.02])
        out = broker_dailies.okx_zero_lead(returns, _FUNDING_BEFORE_REACH, "2026-09-05", _REACH, _REACH)
        pd.testing.assert_series_equal(out, returns)

    def test_unchanged_when_no_funding_row_predates_the_reach(self) -> None:
        """A funding row ON the reach day, one after it and one with no readable day are not evidence."""
        returns = _series(["2026-09-08"], [0.02])
        funding = [_funding(_REACH, -1.0), _funding("2026-09-04", -1.0), {"timestamp": None, "amount": 1.0}]
        out = broker_dailies.okx_zero_lead(returns, funding, "2026-09-05", _REACH, _REACH)
        pd.testing.assert_series_equal(out, returns)

    def test_the_lead_starts_no_earlier_than_the_archive_floor(self) -> None:
        returns = _series(["2026-09-08"], [0.02])
        out = broker_dailies.okx_zero_lead(returns, _FUNDING_BEFORE_REACH, "2026-09-05", _REACH, "2026-09-03")
        assert [ts.date().isoformat() for ts in out.index[:-1]] == ["2026-09-03", "2026-09-04"]
        assert (out.iloc[:-1] == 0.0).all()
        pd.testing.assert_series_equal(out.iloc[-1:], returns)

    def test_unchanged_when_the_first_mark_is_on_or_before_the_archive_floor(self) -> None:
        returns = _series(["2026-09-08"], [0.02])
        out = broker_dailies.okx_zero_lead(returns, _FUNDING_BEFORE_REACH, "2026-09-03", _REACH, "2026-09-03")
        pd.testing.assert_series_equal(out, returns)

    def test_otherwise_the_lead_is_dense_zero_on_the_input_unit_and_name(self) -> None:
        returns = _series(["2026-09-07", "2026-09-08"], [0.01, 0.02], name="strategy")
        out = broker_dailies.okx_zero_lead(returns, _FUNDING_BEFORE_REACH, "2026-09-05", _REACH, _REACH)
        lead = out.iloc[:4]
        assert [ts.date().isoformat() for ts in lead.index] == [
            "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04",
        ]
        assert (lead == 0.0).all()
        assert isinstance(out.index, pd.DatetimeIndex) and out.index.unit == "us"
        assert out.name == "strategy"
        pd.testing.assert_series_equal(out.iloc[4:], returns)


def _usd_marks(cal: Calendar, first_back: int, last_back: int) -> list[StoredMark]:
    """The key's stored USD marks, daily from ``first_back`` to ``last_back`` days ago."""
    return [
        StoredMark(
            mark_day=cal.day(back),
            marked_at=f"{cal.day(back - 1)}T12:00:00+00:00",
            venue="okx",
            nav_usd=100_000.0 + 10.0 * (first_back - back),
            open_pnl_usd=0.0,
            nav_native=None,
            native_unit=None,
        )
        for back in range(first_back, last_back - 1, -1)
    ]


class TestSwitchedPathSparseFirstMark:
    """CONTEXT "SC-3 coverage": the founder's OKX accounts are on the switched path (the 256 BTC
    switch), so the sparse-first-mark fix is shown on the switched derive too. The default founder
    account switches at day -14 with its first bills on days -18 and -16; the key's stored USD marks
    start at day -30 (inside the reach, before any bill), and the only funding is older than the
    reach, so no record lies in ``[reach, S)``."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("key_mode", [False, True])
    async def test_the_first_mark_row_survives_on_the_switched_derive(self, key_mode: bool) -> None:
        cal = Calendar.now()
        first = cal.day(30)
        old = datetime.combine(
            cal.today - timedelta(days=113), datetime.min.time(), tzinfo=timezone.utc
        ) + timedelta(hours=8)
        capture = await run_switched_derive(
            cal=cal,
            key_mode=key_mode,
            funding=[{"timestamp": old, "amount": -3.0}],
            closes=founder_closes(cal, first_back=100),
            marks=_usd_marks(cal, 30, 15),
        )
        assert capture.result is not None
        assert capture.result.outcome == DispatchOutcome.DONE, capture.result.error_message
        csv_by_day = {r["date"]: r["daily_return"] for r in capture.csv_rows}
        assert first in csv_by_day, "the first mark's row was not written on the switched derive"
        for record in [d for d in capture.deletes if d["table"] == "csv_daily_returns"]:
            assert first not in record["filters"].get("in:date", []), record
        # csv and the USD unit segment agree on every day from the reach to S (5 days inside the
        # reach on, so a UTC midnight cannot move the first compared day out of the lead).
        if key_mode:
            (row,) = [
                payload
                for name, payload, _c in capture.upserts
                if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
            ]
            unit_segments = row["payload"]["unit_segments"]
        else:
            unit_segments = capture.prestamp["unit_segments"]
        usd = {p["date"]: p["value"] for p in unit_segments["segments"][0]["returns"]}
        compared = [cal.day(back) for back in range(REACH_DAYS - 5, 29, -1)]
        for day in compared:
            assert day in usd, f"the USD segment lacks {day}"
            assert day in csv_by_day, f"csv lacks {day}"
            assert usd[day] == pytest.approx(csv_by_day[day], abs=1e-12), day
