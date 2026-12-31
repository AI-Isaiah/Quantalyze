"""Phase 264 KEYBASE plan 05 (D-02): a switched OKX account books a transfer in its coin.

The defect, with plan 264-03 behind it. A switched OKX account (Phase 256: USDT through the switch
day S, then a coin) anchors its coin segment on the live equity. A funding <-> trading transfer of
that coin changes the equity with no flow booked, so every coin level before it is wrong by the
amount moved. Plan 264-03 reads the type-1 transfer bills and books the stable ones, but a
transfer in any non-stable coin refused the whole derive as ``okx_transfer_non_usd``: a switched
account could never book its own coin moving between wallets.

Founder ruling 3 (CONTEXT D-02, verbatim): "Live defect: "Fix it in 264 (Recommended)". OKX
funding↔trading transfers become flows on the key path, with a test that is RED on current code."

The currency rule (CONTEXT "Planning decisions", verbatim): "a transfer follows the same currency
rule as a realized bill on the same path. Where the derive already values a non-USD bill (the
switched unit's segment), it values a transfer of that unit the same way; where it refuses a
non-USD bill by name, it refuses a transfer by name the same way (own token). No new pricing
source."

What that means here:

* A transfer in the SWITCH coin is valued at the stored close of its own UTC day, the close the
  switched builder already reads, exactly as a coin bill is: on or before S the splitter books a
  coin amount at its own day's close, after S the builder expresses a USD flow in the coin at its
  own day's close, so a coin transfer comes back to its native amount.
* A transfer in any other non-stable coin, or in a coin on an account with no switch, still
  refuses ``okx_transfer_non_usd`` (the counterpart of the realized path's ``two_coins`` and
  ``daily_pnl_non_usd_okx``).
* A day with no usable close refuses with the token the realized path uses for that same day:
  ``switch_day_unpriced`` on or before S, ``coin_segment_unpriced`` after S.
* A transfer dated after the latest completed day is inside the live equity and has no completed
  day to book it on (SF-02): it is taken out of the anchor at the live coin price and left to the
  next derive, like a deposit dated today.
* Amount basis (the plan check's W2): OKX words the two bills endpoints' ``balChg`` differently
  (7-day: "Signed change in account balance for this event, in the currency specified by the ccy
  field."; 3-month archive: "Change in balance amount at the account level"). A coin transfer is
  valued only when its amount basis is established for the endpoint that served it (the 7-day
  endpoint, or the archive while plan 264-03's recorded finding ``ARCHIVE_BALCHG_IS_CCY_AMOUNT``
  holds); otherwise it refuses ``okx_transfer_coin_amount_unestablished`` before any write.
* Stable set (CONTEXT "Planning decisions", "Stable set for transfers"): a USDT transfer on a
  switched account, like a USDE, PYUSD or USDB one, is a stable row valued at par and reaches the
  builder as a USD flow.

Oracle rule. The expected values are never read from the code under test. The tracer is a TWO-RUN
comparison: the coin levels before a move are the same whether the move is booked (the anchor lacks
it and the flow adds it back) or the anchor already carried it. Run A has the transfer bill and the
default equity. Run B has no bill and an equity larger by the moved amount at the live price (the
price is computed here from ``founder_balance_details``). Every stored return of A dated before the
transfer day equals B's, and A's ``key_inputs`` flows hold one entry equal to the moved amount times
that day's close from ``founder_closes`` (a literal series of this fixture).

The transfer day of the switched fixture is today-5: after S (day -14), inside the 7-day
endpoint's span (so its basis is documented whatever 264-03 recorded for the archive), and outside
the fixture's mixed days (the mixed days end at S).

PROOF-01 table (plan 264-05 Task 3; the SUMMARY carries each RED output verbatim):

| neuter | edit | expected RED |
|---|---|---|
| N8  | option A reverted (OKX back on the 90-day floor terminus) | D5, in test_okx_transfer_flows_derive.py |
| N9  | the held switch-coin rows dropped without valuation | tracer (both modes), S4, S5 established leg |
| N10 | a held row valued at the previous day's close | tracer (key mode flow), S5 established leg |
| N11 | the switch-coin check removed (every coin row held) | S2 |
| N12 | a row dated after the latest completed day booked on its day | S4 |
| N13 | a missing close skipped instead of refusing | S3, S3b |
| N14 | the amount-basis refusal removed | S5 unestablished leg |
| N15 | a stable-value coin (USDE) classified as a coin row again | S6 (USDE, PYUSD, USDB), in test_okx_transfer_flows.py and the derive |
"""
from __future__ import annotations

import re
import time
from datetime import datetime, time as dtime, timezone
from typing import Any
from unittest.mock import patch

import pandas as pd
import pytest

from services.job_worker import DispatchOutcome
from services.nav_marks import StoredMark
from tests._okx_bills import okx_bill
from tests.test_okx_unit_switch_derive import _mixed_holdings_rows_missing_one_day
from tests.test_okx_unit_switch_edges import _mixed_days, _mixed_holdings_rows
from tests.fixtures.okx_unit_switch_derive_harness import (
    EQUITY_USD,
    Calendar,
    SwitchedDeriveCapture,
    founder_balance_details,
    founder_bills,
    founder_closes,
    run_switched_derive,
)

pytestmark = pytest.mark.asyncio

TRANSFER_BACK = 5
BTC_MOVED = 0.5


def _transfer(
    bill_id: int,
    cal: Calendar,
    back: int,
    bal_chg: str,
    *,
    ccy: str = "BTC",
    sub_type: str | None = None,
    ts: int | None = None,
) -> dict[str, str]:
    """A type-1 transfer bill at noon UTC ``back`` days ago (``instType`` blank, as the venue
    returns it). subType 12 (out) unless the amount is positive or ``sub_type`` says otherwise."""
    sub = sub_type if sub_type is not None else ("12" if bal_chg.startswith("-") else "11")
    row = okx_bill(
        bill_id, cal.noon_ms(back) if ts is None else ts, ccy, "5", bal_chg,
        bill_type="1", inst_type="", sub_type=sub,
    )
    row["ccy"] = ccy
    row["from"] = "18" if sub == "12" else "6"
    row["to"] = "6" if sub == "12" else "18"
    return row


def _live_price() -> float:
    """The live BTC price ``founder_balance_details`` states (``eqUsd`` over ``eq``)."""
    btc = next(d for d in founder_balance_details() if d["ccy"] == "BTC")
    return float(btc["eqUsd"]) / float(btc["eq"])


def _close_of(cal: Calendar, back: int, closes: pd.Series | None = None) -> float:
    series = founder_closes(cal) if closes is None else closes
    return float(series.loc[pd.Timestamp(cal.day(back))])


def _returns(run: SwitchedDeriveCapture) -> dict[str, float]:
    return {r["date"]: float(r["daily_return"]) for r in run.csv_rows}


def _flows(run: SwitchedDeriveCapture) -> list[dict[str, Any]]:
    (row,) = [
        payload
        for name, payload, _conflict in run.upserts
        if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
    ]
    flows = row["payload"]["flows"]
    assert isinstance(flows, list)
    return flows


def _done(run: SwitchedDeriveCapture) -> None:
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result


def _assert_refused_by(run: SwitchedDeriveCapture, text: str) -> None:
    result = run.result
    assert result is not None and result.outcome == DispatchOutcome.FAILED, result
    assert result.error_kind == "permanent", result
    assert text in (result.error_message or ""), result
    assert run.csv_rows == [], "a refused derive writes no return"


def _details(more_coins: float) -> list[dict[str, str]]:
    """The default balance with ``more_coins`` BTC beside it, at the same live price."""
    btc, usdt = founder_balance_details()
    coins = float(btc["eq"]) + more_coins
    return [{"ccy": "BTC", "eq": repr(coins), "eqUsd": repr(coins * _live_price())}, usdt]


class TestASwitchCoinTransferIsBooked:
    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base(
        self, key_mode: bool
    ) -> None:
        """Tracer. -0.5 BTC leaves the trading account on today-5. Run A books it and anchors on
        the live equity; run B has no bill and an equity 0.5 BTC larger. Both are DONE, every return
        of A before the transfer day equals B's, and (key mode) the stored flow is -0.5 times that
        day's stored close. At plan 264-05's start commit A is FAILED with ``okx_transfer_non_usd``."""
        cal = Calendar.now()
        bills_a = [*founder_bills(cal), _transfer(60, cal, TRANSFER_BACK, f"-{BTC_MOVED}")]
        run_a = await run_switched_derive(cal=cal, key_mode=key_mode, bills=bills_a)
        _done(run_a)
        run_b = await run_switched_derive(
            cal=cal,
            key_mode=key_mode,
            bills=founder_bills(cal),
            total_eq=str(EQUITY_USD + BTC_MOVED * _live_price()),
            balance_details=_details(BTC_MOVED),
        )
        _done(run_b)
        a, b = _returns(run_a), _returns(run_b)
        before = [day for day in b if day < cal.day(TRANSFER_BACK)]
        assert before, "run B must carry days before the transfer day"
        for day in before:
            assert a[day] == pytest.approx(b[day], rel=1e-9), day
        if key_mode:
            expected = -BTC_MOVED * _close_of(cal, TRANSFER_BACK)
            on_day = [f for f in _flows(run_a) if f["utc_day_iso"] == cal.day(TRANSFER_BACK)]
            assert len(on_day) == 1, _flows(run_a)
            assert on_day[0]["usd_signed"] == pytest.approx(expected, rel=1e-9)
            assert _flows(run_b) == []


class TestEdges:
    async def test_s2_a_transfer_in_another_coin_still_refuses_non_usd(self) -> None:
        """S2. The switch coin is BTC: a 2 ETH transfer has no price rule here, so it refuses by
        its own name and writes nothing (counterpart of ``two_coins``)."""
        cal = Calendar.now()
        eth = _transfer(61, cal, TRANSFER_BACK, "2", ccy="ETH", sub_type="11")
        run = await run_switched_derive(cal=cal, key_mode=True, bills=[*founder_bills(cal), eth])
        _assert_refused_by(run, "okx_transfer_non_usd")

    async def test_s3_a_transfer_after_the_switch_on_a_day_without_a_close_refuses_as_the_builder_does(
        self,
    ) -> None:
        """S3. The close of the transfer day is missing: the builder refuses a coin flow on an
        unpriced day after S as ``coin_segment_unpriced``, and so does a coin transfer."""
        cal = Calendar.now()
        closes = founder_closes(cal).drop(pd.Timestamp(cal.day(TRANSFER_BACK)))
        bills = [*founder_bills(cal), _transfer(62, cal, TRANSFER_BACK, f"-{BTC_MOVED}")]
        run = await run_switched_derive(cal=cal, key_mode=True, bills=bills, closes=closes)
        _assert_refused_by(run, "coin_segment_unpriced")

    async def test_s3b_a_transfer_on_or_before_the_switch_on_a_day_without_a_close_refuses_as_the_splitter_does(
        self,
    ) -> None:
        """S3b. Day -16 is before S (day -14), archive-served, with no close: the splitter books a
        coin amount on or before S at its own day's close and refuses ``switch_day_unpriced``
        without one, and so does a coin transfer."""
        cal = Calendar.now()
        import services.okx_transfer_flows as transfer_flows

        closes = founder_closes(cal).drop(pd.Timestamp(cal.day(16)))
        bills = [*founder_bills(cal), _transfer(63, cal, 16, f"-{BTC_MOVED}")]
        with patch.object(transfer_flows, "ARCHIVE_BALCHG_IS_CCY_AMOUNT", True):
            run = await run_switched_derive(cal=cal, key_mode=True, bills=bills, closes=closes)
        _assert_refused_by(run, "switch_day_unpriced")

    async def test_s4_a_coin_transfer_dated_today_leaves_the_anchor_and_books_no_day(self) -> None:
        """S4 (SF-02 for a coin transfer). +0.5 BTC lands in the trading account at 00:05 UTC today
        (capped two minutes ago, so the bill is never in the future of the walk's last window): it
        is inside the live equity and has no completed day, so the series ends at the latest
        completed day on the equity of that day. Run B has no bill and an equity 0.5 BTC smaller
        (the anchor net of the move): every return equals A's, and A's stored flow is dated today."""
        cal = Calendar.now()
        at_0005 = int(datetime.combine(cal.today, dtime(0, 5), tzinfo=timezone.utc).timestamp() * 1000)
        today_move = _transfer(
            64, cal, 0, f"{BTC_MOVED}", sub_type="11", ts=min(at_0005, int(time.time() * 1000) - 120_000)
        )
        run_a = await run_switched_derive(
            cal=cal, key_mode=True, bills=[*founder_bills(cal), today_move]
        )
        _done(run_a)
        run_b = await run_switched_derive(
            cal=cal,
            key_mode=True,
            bills=founder_bills(cal),
            total_eq=str(EQUITY_USD - BTC_MOVED * _live_price()),
            balance_details=_details(-BTC_MOVED),
        )
        _done(run_b)
        a, b = _returns(run_a), _returns(run_b)
        assert a.keys() == b.keys() and max(a) <= cal.day(1)
        for day, value in b.items():
            assert a[day] == pytest.approx(value, rel=1e-9), day
        today = [f for f in _flows(run_a) if f["utc_day_iso"] == cal.day(0)]
        assert len(today) == 1, _flows(run_a)
        assert today[0]["usd_signed"] == pytest.approx(BTC_MOVED * _live_price(), rel=1e-9)

    @pytest.mark.parametrize("established", [False, True], ids=["unestablished", "established"])
    async def test_s5_an_archive_served_coin_transfer_is_valued_only_on_an_established_basis(
        self, established: bool
    ) -> None:
        """S5. Day -10 is archive-served (the 7-day endpoint reaches back six days), where OKX words
        ``balChg`` as "Change in balance amount at the account level". With plan 264-03's finding
        patched False the amount's unit is not established, so the derive refuses by name before any
        write; patched True it is valued at day -10's close."""
        import services.okx_transfer_flows as transfer_flows

        cal = Calendar.now()
        bills = [*founder_bills(cal), _transfer(65, cal, 10, f"-{BTC_MOVED}")]
        with patch.object(transfer_flows, "ARCHIVE_BALCHG_IS_CCY_AMOUNT", established):
            run = await run_switched_derive(cal=cal, key_mode=True, bills=bills)
        if not established:
            _assert_refused_by(run, "okx_transfer_coin_amount_unestablished")
            return
        _done(run)
        on_day = [f for f in _flows(run) if f["utc_day_iso"] == cal.day(10)]
        assert len(on_day) == 1, _flows(run)
        assert on_day[0]["usd_signed"] == pytest.approx(-BTC_MOVED * _close_of(cal, 10), rel=1e-9)

    async def test_s5b_the_archive_basis_assumption_is_logged_once_with_a_count_only(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review 264 M3: ``ARCHIVE_BALCHG_IS_CCY_AMOUNT`` is unmeasured on live data, so every
        derive that values an archive-served switch-coin transfer on it says so, once, with a count
        and no ids. Days 10 and 11 are archive-served (two rows); today-5 is the 7-day endpoint's
        and is not counted."""
        import logging

        cal = Calendar.now()
        bills = [
            *founder_bills(cal),
            _transfer(70, cal, 10, "-0.1"),
            _transfer(71, cal, 11, "-0.2"),
            _transfer(72, cal, TRANSFER_BACK, "-0.3"),
        ]
        with caplog.at_level(logging.INFO, logger="quantalyze.analytics.job_worker"):
            run = await run_switched_derive(cal=cal, key_mode=True, bills=bills)
        _done(run)
        lines = [
            r.getMessage() for r in caplog.records if "ARCHIVE_BALCHG_IS_CCY_AMOUNT" in r.getMessage()
        ]
        assert len(lines) == 1, lines
        assert re.search(r"\b2\b", lines[0]), lines[0]
        assert not re.search(r"\b(70|71|72|0\.1|0\.2|0\.3)\b", lines[0]), "a count only, no id or amount"

    async def test_s5c_no_archive_served_coin_transfer_means_no_assumption_line(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review 264 M3: a derive whose only coin transfer came from the 7-day endpoint (an amount
        the docs word as in the bill's currency) logs nothing about the assumption."""
        import logging

        cal = Calendar.now()
        bills = [*founder_bills(cal), _transfer(73, cal, TRANSFER_BACK, f"-{BTC_MOVED}")]
        with caplog.at_level(logging.INFO, logger="quantalyze.analytics.job_worker"):
            run = await run_switched_derive(cal=cal, key_mode=True, bills=bills)
        _done(run)
        assert not [r for r in caplog.records if "ARCHIVE_BALCHG_IS_CCY_AMOUNT" in r.getMessage()]

    async def test_d8_a_stable_transfer_on_a_switched_account_reaches_the_builder(self) -> None:
        """D8. A 1000 USDT transfer out on today-5 on a switched account: a stable row, valued at
        par, one flow of -1000 on that day, and the days before it carry the pre-transfer base (they
        differ from a run without the bill at the same equity). Against the pre-264 derive no
        transfer is read, so no flow is booked."""
        cal = Calendar.now()
        usdt = _transfer(66, cal, TRANSFER_BACK, "-1000", ccy="USDT")
        run_a = await run_switched_derive(cal=cal, key_mode=True, bills=[*founder_bills(cal), usdt])
        _done(run_a)
        run_b = await run_switched_derive(cal=cal, key_mode=True, bills=founder_bills(cal))
        _done(run_b)
        on_day = [f for f in _flows(run_a) if f["utc_day_iso"] == cal.day(TRANSFER_BACK)]
        assert [f["usd_signed"] for f in on_day] == [-1000.0], _flows(run_a)
        a, b = _returns(run_a), _returns(run_b)
        before = [day for day in b if day < cal.day(TRANSFER_BACK)]
        assert before and any(a[day] != pytest.approx(b[day], rel=1e-9) for day in before), (
            "the base before the transfer must move"
        )

    @pytest.mark.parametrize("code", ["USDE", "PYUSD", "USDB"])
    async def test_s6_a_stable_value_coin_transfer_is_a_stable_flow_valued_at_par(
        self, code: str
    ) -> None:
        """S6 (CONTEXT "Stable set for transfers"). The realized read values USDE, PYUSD and USDB
        bills at par (``is_stable_value``), so a transfer in one of them is a stable row, valued at
        par, not a refused coin row: one flow of -1000 on the day, on a switched account."""
        cal = Calendar.now()
        move = _transfer(67, cal, TRANSFER_BACK, "-1000", ccy=code)
        run = await run_switched_derive(cal=cal, key_mode=True, bills=[*founder_bills(cal), move])
        _done(run)
        on_day = [f for f in _flows(run) if f["utc_day_iso"] == cal.day(TRANSFER_BACK)]
        assert [f["usd_signed"] for f in on_day] == [-1000.0], _flows(run)


class TestSwitchedPathBandDays:
    """Review 264 WR-02, the switched path. The switched headline starts at the bills reach
    (``bills_from_day``, 264-05), so it too can carry funding-only days between the reach and the
    archive floor, and it shares the csv write the non-switched derive uses: no day older than the
    floor is written."""

    BACK_FLOOR = 90

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_switched_headline_day_older_than_the_archive_floor_is_not_written(
        self, key_mode: bool
    ) -> None:
        cal = Calendar.now()
        funding = [
            {
                "amount": -1.0,
                "timestamp": datetime.fromisoformat(f"{cal.day(back)}T08:00:00+00:00"),
            }
            for back in range(93, 0, -1)
        ]
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(self.BACK_FLOOR)
        ):
            run = await run_switched_derive(
                cal=cal,
                key_mode=key_mode,
                funding=funding,
                closes=founder_closes(cal, first_back=100),
            )
        _done(run)
        written = _returns(run)
        floor_day = cal.day(self.BACK_FLOOR)
        # Non-vacuity: the headline carries days from the floor on, so this is not an empty series.
        assert any(day >= floor_day for day in written), sorted(written)[:3]
        older = sorted(day for day in written if day < floor_day)
        assert older == [], f"days the archive does not serve were written: {older}"


def _unit_segments_of(run: SwitchedDeriveCapture, key_mode: bool) -> dict[str, Any]:
    """The ``unit_segments`` record the derive stored: on the key's ``key_inputs`` row in key mode,
    on the strategy's ``strategy_analytics`` pre-stamp otherwise."""
    if key_mode:
        (row,) = [
            payload
            for name, payload, _conflict in run.upserts
            if name == "allocator_equity_derived"
            and str(payload["kind"]).startswith("key_inputs:")
        ]
        record = row["payload"]["unit_segments"]
    else:
        record = run.prestamp["unit_segments"]
    assert isinstance(record, dict)
    return record


class TestSwitchedSegmentsHonourTheArchiveFloor:
    """Review 264 round 1, topic C. Topic B bounded the csv write at the bills archive's floor, but
    the switched derive's ``unit_segments`` record (the USD segment the chart draws) was built from
    the unbounded headline, so its first points were the band days between the 93-day reach and the
    floor: funding-only figures, refreshed each night and then frozen as they age past the reach.
    The segment now takes the same bound the csv seam does, and a point the record already stored
    in the band carries unchanged (``_carry_older_points``)."""

    BACK_FLOOR = 90
    BAND = (93, 92, 91)
    STORED_BAND_BACK = 92
    STORED_BAND_VALUE = 0.12345
    STORED_OLD_BACK = 200
    STORED_OLD_VALUE = 0.5

    def _funding(self, cal: Calendar) -> list[dict[str, Any]]:
        return [
            {
                "amount": -1.0,
                "timestamp": datetime.fromisoformat(f"{cal.day(back)}T08:00:00+00:00"),
            }
            for back in range(93, 0, -1)
        ]

    async def _run(self, cal: Calendar, key_mode: bool, **stored: Any) -> SwitchedDeriveCapture:
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(self.BACK_FLOOR)
        ):
            run = await run_switched_derive(
                cal=cal,
                key_mode=key_mode,
                funding=self._funding(cal),
                closes=founder_closes(cal, first_back=100),
                **stored,
            )
        _done(run)
        return run

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_no_band_point_is_newly_written_and_a_stored_one_survives_unchanged(
        self, key_mode: bool
    ) -> None:
        cal = Calendar.now()
        floor_day = cal.day(self.BACK_FLOOR)
        band_days = {cal.day(back) for back in self.BAND}

        first = await self._run(cal, key_mode)
        # Non-vacuity: the derive wrote days from the floor on to the csv and the segment.
        assert any(day >= floor_day for day in _returns(first)), sorted(_returns(first))[:3]
        first_record = _unit_segments_of(first, key_mode)
        usd = first_record["segments"][0]
        assert usd["returns"], "the USD segment holds the days from the floor on"
        newly = sorted(p["date"] for p in usd["returns"] if p["date"] in band_days)
        assert newly == [], f"band days the archive does not serve were written funding-only: {newly}"
        assert usd["from_day"] >= floor_day, usd["from_day"]

        # Second night. The record already carries a band point (written before the bound existed)
        # and a point far older than the band (a 263/264 SC-1 point). Both carry unchanged; the other
        # band days are still not newly written.
        stored_usd = first_record["segments"][0]
        stored_usd["returns"] = [
            {"date": cal.day(self.STORED_OLD_BACK), "value": self.STORED_OLD_VALUE},
            {"date": cal.day(self.STORED_BAND_BACK), "value": self.STORED_BAND_VALUE},
            *stored_usd["returns"],
        ]
        stored_usd["from_day"] = cal.day(self.STORED_OLD_BACK)
        stored_arg = (
            {"stored_key_inputs": {"unit_segments": first_record}}
            if key_mode
            else {"stored_analytics_row": {"unit_segments": first_record}}
        )
        second = await self._run(cal, key_mode, **stored_arg)
        points = {
            p["date"]: p["value"]
            for p in _unit_segments_of(second, key_mode)["segments"][0]["returns"]
        }
        assert points[cal.day(self.STORED_OLD_BACK)] == self.STORED_OLD_VALUE
        assert points[cal.day(self.STORED_BAND_BACK)] == self.STORED_BAND_VALUE
        band_now = sorted(day for day in points if day in band_days)
        assert band_now == [cal.day(self.STORED_BAND_BACK)], band_now

    async def test_a_band_day_the_stored_marks_own_is_bound_like_any_other(self) -> None:
        """Phase 309 D-02 drops the marks carve-out, in the csv seam and in the segment alike: marks
        run daily from today-100, and a band day is still neither written nor added to the segment.
        Both were stored on the nights the archive served the day, and the transfer such a day may
        hold is no longer readable."""
        cal = Calendar.now()
        marks = [
            StoredMark(
                mark_day=cal.day(back),
                marked_at=f"{cal.day(back - 1)}T05:30:00+00:00",
                venue="okx",
                nav_usd=200_000.0 + 10.0 * (100 - back),
                open_pnl_usd=0.0,
                nav_native=None,
                native_unit=None,
            )
            for back in range(100, 3, -1)
        ]
        run = await self._run(cal, True, marks=marks)
        band_days = {cal.day(back) for back in self.BAND}
        written = _returns(run)
        assert cal.day(self.BACK_FLOOR) in written, "the served marked days are written"
        assert band_days.isdisjoint(written), sorted(written)[:5]
        usd = _unit_segments_of(run, True)["segments"][0]
        in_segment = {p["date"] for p in usd["returns"]}
        assert band_days.isdisjoint(in_segment), sorted(in_segment)[:5]


class TestSwitchedCoinSegmentHonoursTheArchiveFloor:
    """Review 264 round 1, topic D. Topic C bounded the USD segment of the switched ``unit_segments``
    record at the OKX write floor, but the coin segment's points came from the builder's unbounded
    coin returns. A coin day between the bills reach and the archive floor was rebuilt each night
    from a read that never sees it, and ``_carry_older_points`` (which drops every stored point dated
    at or after the first fresh one) overwrote the stored point with it. The coin points now take
    the same bound, so a stored band coin point carries unchanged and none is newly written.

    The floor is patched to today-8. The founder fixture switches at today-14 (S), so its coin
    return days run today-13 .. today-1 and the band is today-13 .. today-9."""

    BACK_FLOOR = 8
    BAND = (13, 12, 11, 10, 9)
    AFTER_FLOOR = (8, 7, 6, 5, 4, 3, 2, 1)
    STORED_BAND_VALUES = {13: 0.777, 10: 0.333}
    STORED_OLD_BACK = 200
    STORED_OLD_VALUE = 0.5

    async def _run(self, cal: Calendar, key_mode: bool, **stored: Any) -> SwitchedDeriveCapture:
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(self.BACK_FLOOR)
        ):
            run = await run_switched_derive(cal=cal, key_mode=key_mode, **stored)
        _done(run)
        return run

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_no_band_coin_point_is_newly_written(self, key_mode: bool) -> None:
        cal = Calendar.now()
        run = await self._run(cal, key_mode)
        record = _unit_segments_of(run, key_mode)
        coin = record["segments"][1]
        days = {p["date"] for p in coin["returns"]}
        # Non-vacuity: the coin days from the floor on are written.
        assert {cal.day(back) for back in self.AFTER_FLOOR} <= days, sorted(days)
        band = {cal.day(back) for back in self.BAND}
        assert sorted(days & band) == [], f"coin days the archive does not serve were written: {sorted(days & band)}"
        # The band days carry no point, so the record names them: the chart cannot draw across them.
        assert band <= set(record["withheld_days"]), record["withheld_days"]

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_stored_band_coin_point_survives_unchanged_and_later_days_are_written(
        self, key_mode: bool
    ) -> None:
        cal = Calendar.now()
        floor_day = cal.day(self.BACK_FLOOR)
        first = await self._run(cal, key_mode)
        first_record = _unit_segments_of(first, key_mode)
        fresh = {p["date"]: p["value"] for p in first_record["segments"][1]["returns"]}
        # The record a derive before the bound existed would have stored: sentinel values on two band
        # days and on a day far older than the band, beside the days from the floor on.
        first_record["segments"][1]["returns"] = [
            {"date": cal.day(self.STORED_OLD_BACK), "value": self.STORED_OLD_VALUE},
            *({"date": cal.day(back), "value": value} for back, value in self.STORED_BAND_VALUES.items()),
            *({"date": day, "value": value} for day, value in fresh.items()),
        ]
        stored_arg = (
            {"stored_key_inputs": {"unit_segments": first_record}}
            if key_mode
            else {"stored_analytics_row": {"unit_segments": first_record}}
        )
        second = await self._run(cal, key_mode, **stored_arg)
        points = {
            p["date"]: p["value"]
            for p in _unit_segments_of(second, key_mode)["segments"][1]["returns"]
        }
        assert points[cal.day(self.STORED_OLD_BACK)] == self.STORED_OLD_VALUE
        for back, value in self.STORED_BAND_VALUES.items():
            assert points[cal.day(back)] == value, f"the stored band coin point at today-{back} was rewritten"
        band_now = sorted(day for day in points if cal.day(self.BAND[0]) <= day < floor_day)
        assert band_now == sorted(cal.day(back) for back in self.STORED_BAND_VALUES), band_now
        # The days from the floor on are still written, with the values this derive computes.
        assert {day: v for day, v in points.items() if day >= floor_day} == fresh


    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_stored_band_coin_point_survives_when_the_marks_start_before_the_band(
        self, key_mode: bool
    ) -> None:
        """Review 264 round 2, R2-WR-02: the marked twin of the arm above. Daily marks from about
        today-100 cover the band, but the coin
        returns are native-unit returns the builder computes from the bills walk, never from the
        marks, so the coin bound is the archive floor alone. The founder's keys have a first mark
        older than the bills reach, so without this a band coin point is rewritten every night."""
        cal = Calendar.now()
        marks = [
            StoredMark(
                mark_day=cal.day(back),
                marked_at=f"{cal.day(back - 1)}T05:30:00+00:00",
                venue="okx",
                nav_usd=200_000.0 + 10.0 * (100 - back),
                open_pnl_usd=0.0,
                nav_native=None,
                native_unit=None,
            )
            for back in range(100, 3, -1)
        ]
        floor_day = cal.day(self.BACK_FLOOR)
        first = await self._run(cal, key_mode, marks=marks)
        first_record = _unit_segments_of(first, key_mode)
        fresh = {p["date"]: p["value"] for p in first_record["segments"][1]["returns"]}
        first_record["segments"][1]["returns"] = [
            *({"date": cal.day(back), "value": value} for back, value in self.STORED_BAND_VALUES.items()),
            *({"date": day, "value": value} for day, value in fresh.items()),
        ]
        stored_arg = (
            {"stored_key_inputs": {"unit_segments": first_record}}
            if key_mode
            else {"stored_analytics_row": {"unit_segments": first_record}}
        )
        second = await self._run(cal, key_mode, marks=marks, **stored_arg)
        points = {
            p["date"]: p["value"]
            for p in _unit_segments_of(second, key_mode)["segments"][1]["returns"]
        }
        for back, value in self.STORED_BAND_VALUES.items():
            assert points[cal.day(back)] == value, f"the stored band coin point at today-{back} was rewritten"
        band_now = sorted(day for day in points if cal.day(self.BAND[0]) <= day < floor_day)
        assert band_now == sorted(cal.day(back) for back in self.STORED_BAND_VALUES), band_now
        assert {day: v for day, v in points.items() if day >= floor_day} == fresh
        # And the first night wrote no band coin day either (the marks do not widen the coin bound).
        assert {cal.day(back) for back in self.BAND}.isdisjoint(fresh), sorted(fresh)

class TestAStoredBandEstimatedDayKeepsItsLabel:
    """Review 264 round 2, R2-WR-01. Topic C cut ``final_days`` at the OKX write floor, so a builder
    estimated day (R3-07) in the band is no longer in ``final_days`` and is not re-listed, while the
    stored record's label for it was only carried when older than the builder's unbounded USD start.
    Its USD point carries (``_carry_older_points``), so the record kept an estimated return with no
    "estimated" label, for good once the day ages past the reach. The labels are now carried up to
    the same floor the points are. The mixed fixture estimates today-13 .. today-8; the floor is
    patched to today-10, so today-13 .. today-11 are the band."""

    BACK_FLOOR = 10
    BAND = (13, 12, 11)

    async def _run(
        self, cal: Calendar, key_mode: bool, back_floor: int, **stored: Any
    ) -> SwitchedDeriveCapture:
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(back_floor)
        ):
            run = await run_switched_derive(
                cal=cal, key_mode=key_mode, holdings_rows=_mixed_holdings_rows(cal), **stored
            )
        _done(run)
        return run

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_stored_estimated_day_in_the_band_is_still_named_on_the_second_night(
        self, key_mode: bool
    ) -> None:
        cal = Calendar.now()
        # Night one, before any bound existed (a floor far older than the data): every mixed day is
        # estimated and named.
        first = await self._run(cal, key_mode, back_floor=200)
        stored = _unit_segments_of(first, key_mode)
        assert stored.get("estimated_days") == _mixed_days(cal), stored
        stored_arg = (
            {"stored_key_inputs": {"unit_segments": stored}}
            if key_mode
            else {"stored_analytics_row": {"unit_segments": stored}}
        )
        # Night two, under the floor that puts today-13 .. today-11 in the band.
        second = await self._run(cal, key_mode, back_floor=self.BACK_FLOOR, **stored_arg)
        record = _unit_segments_of(second, key_mode)
        assert record.get("estimated_days") == _mixed_days(cal), (
            f"a stored band estimated day lost its label: {record.get('estimated_days')}"
        )
        # The label belongs to a day whose USD point the record still carries.
        usd_days = {p["date"] for p in record["segments"][0]["returns"]}
        assert {cal.day(back) for back in self.BAND} <= usd_days, sorted(usd_days)


class TestBandDaysTheBuilderNamesAreNamedInTheDisclosureLists:
    """Review 264 round 1, topic D (the disclosure change topic C introduced). ``final_days``, the set
    of days the headline has a figure for, now starts at the write floor, so a band day the switched
    builder names unpriced (a missing close) or withheld (a mixed day) is named in ``unpriced_days`` /
    ``withheld_days``. A day that is named has no point; a day that has no point and is not named
    would let the chart draw across it. Pinned in both modes.

    Measured against the pre-topic-C ``job_worker.py`` the lists were the same on these fixtures (a
    named day has no headline figure there either), so this is a pin on the honest behaviour and
    bites on the lists being dropped, not on the topic C change itself."""

    @staticmethod
    def _funding(cal: Calendar) -> list[dict[str, Any]]:
        return [
            {
                "amount": -1.0,
                "timestamp": datetime.fromisoformat(f"{cal.day(back)}T08:00:00+00:00"),
            }
            for back in range(93, 0, -1)
        ]

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_band_day_with_no_close_is_named_unpriced(self, key_mode: bool) -> None:
        cal = Calendar.now()
        closes = founder_closes(cal, first_back=100).drop(pd.Timestamp(cal.day(11)))
        with patch("services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(8)):
            run = await run_switched_derive(
                cal=cal, key_mode=key_mode, closes=closes, funding=self._funding(cal)
            )
        _done(run)
        record = _unit_segments_of(run, key_mode)
        # today-11 has no close. (Key mode also names the day after it, whose return needs that
        # close; strategy mode spans the hole, so only the day itself is named.)
        assert cal.day(11) in record["unpriced_days"], record["unpriced_days"]

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_band_mixed_day_is_named_withheld_and_not_unpriced(self, key_mode: bool) -> None:
        cal = Calendar.now()
        with patch("services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(7)):
            run = await run_switched_derive(
                cal=cal,
                key_mode=key_mode,
                holdings_rows=_mixed_holdings_rows_missing_one_day(cal),
                funding=self._funding(cal),
            )
        _done(run)
        record = _unit_segments_of(run, key_mode)
        mixed = {cal.day(back) for back in range(13, 8, -1)}
        assert mixed <= set(record["withheld_days"]), record["withheld_days"]
        assert not mixed & set(record["unpriced_days"]), record["unpriced_days"]


class TestAFirstSwitchedDeriveInTheBandStoresItsUsdSegment:
    """Review 264 round 3 SFH3-M1, fixed in round F. The USD segment was cut at the archive floor on
    every derive, so a first switched derive (no stored record of this switch, no marks) whose S sat
    in the band between the 93-day reach and the floor stored a USD segment with no points. The
    reader (``parseUnitSegments``) refuses an empty USD segment and drops both segments, and the
    next night the empty list is carried: a silent, permanent loss. On a first derive there is no
    stored band point to protect, so the USD segment is not cut there. The coin floor stays.

    The founder fixture switches at today-14 (S), so every USD day is at or before today-14. The
    floors today-12 and today-8 both sit after S, which is the geometry that produced 0 points."""

    BACK_FLOORS = (12, 8)
    REFERENCE_FLOOR = 200
    BAND_COIN = (13, 12, 11, 10, 9)

    async def _run(
        self, cal: Calendar, key_mode: bool, back_floor: int, **kwargs: Any
    ) -> SwitchedDeriveCapture:
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(back_floor)
        ):
            run = await run_switched_derive(cal=cal, key_mode=key_mode, **kwargs)
        _done(run)
        return run

    @pytest.mark.parametrize("back_floor", BACK_FLOORS, ids=lambda b: f"floor-today-{b}")
    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_a_first_derive_with_s_older_than_the_floor_stores_a_non_empty_usd_segment(
        self, key_mode: bool, back_floor: int
    ) -> None:
        cal = Calendar.now()
        # The reference is what a floor far older than the data writes (what main writes).
        reference = _unit_segments_of(
            await self._run(cal, key_mode, self.REFERENCE_FLOOR), key_mode
        )["segments"][0]
        assert reference["returns"], "the fixture has USD days before S"

        record = _unit_segments_of(await self._run(cal, key_mode, back_floor), key_mode)
        usd, coin = record["segments"]
        assert usd["returns"], "the reader drops the whole record on an empty USD segment"
        assert usd["returns"] == reference["returns"]
        assert usd["from_day"] == usd["returns"][0]["date"]
        assert usd["to_day"] == cal.day(14)
        # The coin floor stays: no band coin day is written, and the band is named.
        coin_days = {p["date"] for p in coin["returns"]}
        band = {cal.day(back) for back in self.BAND_COIN if back > back_floor}
        assert band.isdisjoint(coin_days), sorted(band & coin_days)
        assert band <= set(record["withheld_days"]), record["withheld_days"]
        # The disclosure lists agree with the points written: a named USD day has no USD point.
        usd_days = {p["date"] for p in usd["returns"]}
        assert usd_days.isdisjoint(record["unpriced_days"]), record["unpriced_days"]
        assert usd_days.isdisjoint(record["withheld_days"]), record["withheld_days"]

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_the_fallback_waits_for_the_carry_and_the_seed(self, key_mode: bool) -> None:
        """Review 264 round 4 R4-WR-01. The unfloored fallback fires only when the carry and the
        seed leave the USD segment empty. Fired on any later night (a fresh-only condition), it
        would rebuild the stored band points every night, topic C's defect; placed before the seed,
        it would replace stored csv rows with funding-only band points."""
        cal = Calendar.now()
        first = _unit_segments_of(await self._run(cal, key_mode, 8), key_mode)
        assert first["segments"][0]["returns"], "night 1 takes the fallback"
        for point in first["segments"][0]["returns"]:
            point["value"] = 0.777
        stored_arg = (
            {"stored_key_inputs": {"unit_segments": first}}
            if key_mode
            else {"stored_analytics_row": {"unit_segments": first}}
        )
        second = _unit_segments_of(await self._run(cal, key_mode, 8, **stored_arg), key_mode)
        assert {p["value"] for p in second["segments"][0]["returns"]} == {0.777}
        rows = [
            {"date": cal.day(16), "daily_return": 0.111},
            {"date": cal.day(15), "daily_return": 0.222},
        ]
        seeded = _unit_segments_of(
            await self._run(cal, key_mode, 8, stored_csv_rows=rows), key_mode
        )
        assert [p["value"] for p in seeded["segments"][0]["returns"]] == [0.111, 0.222]

    @pytest.mark.parametrize("back_floor", [10, 6], ids=lambda b: f"floor-today-{b}")
    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_the_estimated_labels_are_listed_exactly_for_the_usd_days_written(
        self, key_mode: bool, back_floor: int
    ) -> None:
        """The mixed fixture estimates today-13 .. today-8 (S is today-8). Floor today-10 leaves
        today-10 .. today-8 as USD days from the floor on (the segment is cut as before, today-13
        .. today-11 are neither written nor labelled). Floor today-6 is after S: every USD day is
        older than the floor, the segment is built from the unfloored headline, and all six days
        are written, so all six labels must be listed. Either way a label is listed exactly when
        its point is written, and no written day is also named withheld or unpriced."""
        cal = Calendar.now()
        record = _unit_segments_of(
            await self._run(cal, key_mode, back_floor, holdings_rows=_mixed_holdings_rows(cal)),
            key_mode,
        )
        usd_days = {p["date"] for p in record["segments"][0]["returns"]}
        written_mixed = [day for day in _mixed_days(cal) if day in usd_days]
        expected = _mixed_days(cal) if back_floor == 6 else _mixed_days(cal)[3:]
        assert written_mixed == expected, sorted(usd_days)
        assert record.get("estimated_days") == written_mixed, record.get("estimated_days")
        assert usd_days.isdisjoint(record["withheld_days"]), record["withheld_days"]
        assert usd_days.isdisjoint(record["unpriced_days"]), record["unpriced_days"]


class TestTheFirstMarkDayOfAnEstimatedKeyKeepsItsLabel:
    """Review 264 round 3 R3-WR-01 (older than the phase, fixed in round F). The estimated labels
    were carried up to the builder's USD start while the USD points are carried up to the first
    fresh point. On a key whose first mark M falls on a mixed (estimated) day, the builder's USD
    index starts at M once the bills walk no longer sees a day before it, M has no return of its
    own, so it is not fresh: its point carried from the stored record and its label did not, for
    good. The labels are carried up to the same first fresh point.

    The mixed fixture estimates today-13 .. today-8, and the marks own every day after M, so the
    labels the key carries are today-13 .. today-10. The first mark is today-10, inside that span.
    The floor patch alone cannot reproduce it (the trigger is the bills reach): night two cuts
    ``OKX_BILLS_REACH_DAYS`` to 12. Measured by a chain of nights over reaches 93, 20, 14, 12, 10,
    8, 6: on the unfixed source the label of today-10 is kept at 14 and lost from 12 on."""

    FIRST_MARK_BACK = 10
    REACH_NIGHT_TWO = 12

    def _marks(self, cal: Calendar) -> list[StoredMark]:
        return [
            StoredMark(
                mark_day=cal.day(back),
                marked_at=f"{cal.day(back - 1)}T05:30:00+00:00",
                venue="okx",
                nav_usd=200_000.0 + 10.0 * (100 - back),
                open_pnl_usd=0.0,
                nav_native=None,
                native_unit=None,
            )
            for back in range(self.FIRST_MARK_BACK, 3, -1)
        ]

    @pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
    async def test_the_first_mark_days_estimated_label_survives_the_second_night(
        self, key_mode: bool, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import services.exchange as ex

        cal = Calendar.now()
        marks = self._marks(cal)
        first_mark_day = cal.day(self.FIRST_MARK_BACK)
        assert first_mark_day in _mixed_days(cal), "the first mark must sit on a mixed day"

        async def night(**stored: Any) -> dict[str, Any]:
            # Floor far older than the data: no phase-264 floor is in play, only the reach.
            with patch("services.job_worker._okx_archive_floor_day", new=lambda _now: cal.day(200)):
                run = await run_switched_derive(
                    cal=cal,
                    key_mode=key_mode,
                    holdings_rows=_mixed_holdings_rows(cal),
                    marks=marks,
                    **stored,
                )
            _done(run)
            return _unit_segments_of(run, key_mode)

        first = await night()
        assert first_mark_day in first.get("estimated_days", []), first.get("estimated_days")
        stored_arg = (
            {"stored_key_inputs": {"unit_segments": first}}
            if key_mode
            else {"stored_analytics_row": {"unit_segments": first}}
        )
        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", self.REACH_NIGHT_TWO)
        second = await night(**stored_arg)
        # The point carries (it is older than the first fresh point) ...
        usd_days = {p["date"] for p in second["segments"][0]["returns"]}
        assert first_mark_day in usd_days, sorted(usd_days)
        # ... so its label must too.
        assert first_mark_day in second.get("estimated_days", []), (
            f"the first-mark day lost its estimated label: {second.get('estimated_days')}"
        )
        assert second.get("estimated_days") == first.get("estimated_days")
