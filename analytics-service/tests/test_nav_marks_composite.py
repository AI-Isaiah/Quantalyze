"""Phase 167.2.1.1.1 NAVMTM plan 09 - composite strategies use their members' stored marks (SC-2, D-05, D-12, D-14, L3).

What these pin, and why each can fail
-------------------------------------
A composite strategy is a strategy with a factsheet, and ``run_stitch_composite_job`` does NOT
read its members' stored return rows: it reconstructs each member live (``_reconstruct_ccxt_member``
for the ccxt venues, ``_reconstruct_deribit`` for Deribit) and stitches the result. Without this
plan every composite would stay realized-basis while a single-key strategy moved to marks. The rule
is plan 03's ``apply_marks`` applied PER MEMBER, on the member's own cash-basis series, BEFORE the
member is clipped to its window (a clip first would cut the base days the first mark is measured
against).

Every expected number is a literal typed beside its arithmetic. The oracles are the stored marks,
the faked member series and this module's own arithmetic, never ``apply_marks`` or the job.

The harness runs the REAL ``run_stitch_composite_job`` over a faked supabase, faked venue fetches
and a faked ``combine_realized_and_funding`` (each member's realized series is typed in the test).
Stored marks are served by a stand-in for ``read_key_marks`` keyed on the member's key id.
"""
from __future__ import annotations

import dataclasses
import datetime as dt
import logging
from contextlib import ExitStack
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import ccxt
import pandas as pd
import pytest

from services.deribit_ingest import CompletenessReport
from services.external_flows import ExternalFlow, FlowInstant
from services.flow_price_store import FlowPriceStoreError
from services.job_worker import DispatchOutcome, classify_exception, run_stitch_composite_job
from services.nav_marks import StoredMark
from services.nav_marks_apply import MarkedSeries
from services.stitch_composite import coverage_mask
from tests.test_flow_price_store import FlowPricesTable, route_flow_prices
from tests.test_nav_marks_derive_apply import (
    assert_flow_index_refusal_copy,
    candles,
    scripted_chart,
)
from tests.test_stitch_composite_job import (
    _STRATEGY_ID,
    _FakeSupabase,
    _ctx,
    _deribit_patches,
    _member,
    _returns,
    _stub_ledger,
)

#: The strategy row of an UNCONFIGURED composite (no returns_denominator_config).
_PLAIN_STRATEGY = {"id": _STRATEGY_ID, "asset_class": "crypto", "returns_denominator_config": None}

#: A returns_denominator_config on the composite. A ccxt member still returns NAV changes (D-14).
_CONFIG = {
    "denominator": "allocated_capital",
    "pnl_basis": "cash_settlement",
    "capital_schedule": [{"effective_from": "2026-01-01", "capital_usd": 1_000_000}],
    "metrics_basis": "calendar_day",
    "cumulative_method": "simple",
}
_CONFIGURED_STRATEGY = {
    "id": _STRATEGY_ID, "asset_class": "crypto", "returns_denominator_config": _CONFIG,
}

#: The member series the faked combiner yields. Member 1 (key-1) ends 02-28; member 2 (key-2)
#: is realized through 03-05, the day its realized terminal is stated on.
M1_FULL = {"2026-02-26": 0.010, "2026-02-27": -0.004, "2026-02-28": 0.006}
M2_FULL = {
    "2026-03-01": 0.010, "2026-03-02": -0.005, "2026-03-03": 0.002,
    "2026-03-04": 0.003, "2026-03-05": 0.004,
}

#: The faked equity read of every ccxt member: equity 1010.0 with open profit 10.0, so the
#: realized terminal of member 2 is 1010.0 - 10.0 = 1000.0 on its last return day, 03-05.
EQUITY_READ = (1010.0, False, 10.0, False)

#: Member 2's stored marks: 03-06 = 1050.0, 03-07 = 1071.0, 03-09 = 1092.42 (03-08 is unmarked).
#: r(03-06) = (1050.0 - 1000.0) / 1000.0 = 0.05;  r(03-07) = (1071.0 - 1050.0) / 1050.0 = 0.02;
#: r(03-09) = (1092.42 - 1071.0) / 1071.0 = 0.02 (one return spanning the unmarked 03-08).
R_0306 = (1050.0 - 1000.0) / 1000.0
R_0307 = (1071.0 - 1050.0) / 1050.0
R_0309 = (1092.42 - 1071.0) / 1071.0


def stored(day: str, nav: float, *, venue: str = "okx", open_pnl: float = 0.0) -> StoredMark:
    d = dt.date.fromisoformat(day)
    at = dt.datetime(d.year, d.month, d.day, 0, 10, tzinfo=dt.timezone.utc) + dt.timedelta(days=1)
    return StoredMark(day, at.isoformat(), venue, nav, open_pnl, nav, "USD", open_pnl)


#: The first mark's wallet is 1000.0 (nav 1050.0 less open profit 50.0): that is the base its
#: return is measured against (plan 03 rule 3).
MARKS_KEY2 = [
    stored("2026-03-06", 1050.0, open_pnl=50.0),
    stored("2026-03-07", 1071.0, open_pnl=71.0),
    stored("2026-03-09", 1092.42, open_pnl=92.42),
]


def day_series(values: dict[str, float]) -> pd.Series:
    return _returns(list(values.items()))


class Run:
    """What one composite run did: the result, the faked store and the captured pieces."""

    def __init__(self, result: Any, fake: _FakeSupabase, scalar_inputs: list[pd.Series]) -> None:
        self.result = result
        self.fake = fake
        self.scalar_inputs = scalar_inputs

    def csv_rows(self) -> dict[str, float]:
        out: dict[str, float] = {}
        for table, payload, _c in self.fake.upserts:
            if table == "csv_daily_returns":
                for r in payload:
                    out[r["date"]] = r["daily_return"]
        return dict(sorted(out.items()))

    def headline(self) -> dict[str, Any] | None:
        for table, payload, _c in reversed(self.fake.upserts):
            if (
                table == "strategy_analytics" and isinstance(payload, dict)
                and "metrics_json_by_basis" in payload
            ):
                return payload
        return None

    def flags(self) -> dict[str, Any]:
        head = self.headline()
        assert head is not None, "no headline write happened"
        flags = head["data_quality_flags"]
        assert isinstance(flags, dict)
        return flags

    def series_payload(self, kind: str) -> dict[str, Any]:
        for name, args in reversed(self.fake.rpc_calls):
            if name == "upsert_strategy_analytics_series_batch" and kind in args["p_kinds"]:
                payload = args["p_kinds"][kind]
                assert isinstance(payload, dict)
                return payload
        raise AssertionError(f"no {kind} series was persisted")

    def wrote_anything_but_a_failed_stamp(self) -> bool:
        for table, payload, _c in self.fake.upserts:
            if table == "csv_daily_returns":
                return True
            if table == "strategy_analytics" and isinstance(payload, dict):
                if payload.get("computation_status") != "failed" or "metrics_json_by_basis" in payload:
                    return True
        return bool(self.fake.rpc_calls)


async def run_ccxt_composite(
    *,
    windows: list[tuple[str, str | None]],
    series: list[dict[str, float]],
    marks: dict[str, list[StoredMark]] | None = None,
    strategy_row: dict[str, Any] | None = None,
    existing_flags: dict[str, Any] | None = None,
    equity: tuple[Any, bool, float, bool] = EQUITY_READ,
    flows: list[ExternalFlow] | None = None,
    flow_instants: list[FlowInstant] | None = None,
    venue: str = "okx",
    spy_scalar: bool = False,
    now: dt.datetime | None = None,
    member_meta: list[dict[str, Any]] | None = None,
    extra_patches: list[Any] | None = None,
) -> Run:
    """Run the real composite job over ``len(windows)`` ccxt members (key-1, key-2, ...).

    ``series`` is each member's FULL realized series, in seq order (the combiner yields them one
    per call, in order, and the cash pass is the only pass a ccxt-only composite makes)."""
    members = [_member(i + 1, ws, we) for i, (ws, we) in enumerate(windows)]
    fake = _FakeSupabase(
        members=members,
        strategy_row=strategy_row if strategy_row is not None else dict(_PLAIN_STRATEGY),
        existing_flags=existing_flags,
    )
    ctxs: dict[str, MagicMock] = {}
    for m in members:
        c = _ctx(venue)
        c.key_row = {"id": m["api_key_id"], "user_id": "owner-1", "exchange": venue}
        ctxs[m["api_key_id"]] = c

    async def _preflight(member_job: dict[str, Any], _caller: str) -> MagicMock:
        return ctxs[member_job["api_key_id"]]

    served = marks or {}
    scalar_inputs: list[pd.Series] = []

    import services.basis_series as _bs

    real_compute = _bs.compute_all_metrics

    def _spy(returns: pd.Series, *a: Any, **k: Any) -> Any:
        seen = returns.copy()
        seen.attrs["tiny_base_days"] = k.get("tiny_base_days")
        scalar_inputs.append(seen)
        return real_compute(returns, *a, **k)

    def _dated_flows(*_args: Any, instants: list[FlowInstant] | None = None, **_kw: Any) -> Any:
        if instants is not None:
            instants.extend(flow_instants or [])
        return list(flows or [])

    meta = {"used_heuristic_capital": False}
    patches = [
        patch("services.job_worker.get_supabase", new=MagicMock(return_value=fake)),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.job_worker._allocator_key_preflight", new=AsyncMock(side_effect=_preflight)),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.job_worker.read_key_marks",
            new=MagicMock(side_effect=lambda _sb, key_id: list(served.get(key_id, []))),
        ),
        patch("services.exchange.fetch_account_equity_and_upnl_usd", new=AsyncMock(return_value=equity)),
        patch("services.job_worker.fetch_all_trades", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_okx", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_binance", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_bybit", new=AsyncMock(return_value=[])),
        patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=AsyncMock(return_value=[])),
        patch("services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})),
        patch(
            "services.ccxt_flows.ccxt_rows_to_dated_flows",
            new=MagicMock(side_effect=_dated_flows),
        ),
        # The DQ-02 flow-coverage terminus reads the wall clock against the venue's deposit
        # retention; it is not what this module pins, so it is held off (no truncation).
        patch("services.nav_twr.flow_coverage_terminus_day", new=MagicMock(return_value=None)),
        patch(
            "services.broker_dailies.combine_realized_and_funding",
            new=MagicMock(
                side_effect=[
                    (day_series(s), {**meta, **(member_meta[i] if member_meta else {})})
                    for i, s in enumerate(series)
                ]
            ),
        ),
        patch("services.benchmark.get_benchmark_returns", new=AsyncMock(return_value=(None, True))),
    ]
    if spy_scalar:
        patches.append(patch("services.basis_series.compute_all_metrics", new=_spy))
    if now is not None:
        patches.append(patch("services.job_worker._utc_now", new=MagicMock(return_value=now)))
    patches += extra_patches or []  # later patches win
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    return Run(result, fake, scalar_inputs)


# --------------------------------------------------------------------------------------
# Task 1 - the tracer: one OKX member with stored marks inside a two-member composite
# --------------------------------------------------------------------------------------

_TWO_MEMBERS = [("2026-01-01", "2026-03-01"), ("2026-03-01", None)]
_TWO_MEMBERS_MARCH_10 = [("2026-01-01", "2026-03-10"), ("2026-03-10", None)]


@pytest.mark.asyncio
async def test_member_marks_drive_the_stitched_series() -> None:
    """Member 2's first mark carries a wallet of 1000.0 (realized through 03-05), its
    stored marks are 03-06 = 1050.0, 03-07 = 1071.0 and 03-09 = 1092.42. The stitched rows on
    those days are 0.05, 0.02 and (1092.42 - 1071.0) / 1071.0, there is no row on the unmarked
    03-08, and member 1 (no marks) and member 2's pre-mark days are what the no-marks run gives."""
    run = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], marks={"key-2": MARKS_KEY2},
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.csv_rows()
    assert rows["2026-03-06"] == pytest.approx(0.05, abs=1e-12)
    assert rows["2026-03-07"] == pytest.approx(0.02, abs=1e-12)
    assert rows["2026-03-09"] == pytest.approx(R_0309, abs=1e-12)
    assert "2026-03-08" not in rows, "an unmarked day has no row of its own (D-05)"
    assert sorted(rows) == [*M1_FULL, *M2_FULL, "2026-03-06", "2026-03-07", "2026-03-09"]

    baseline = await run_ccxt_composite(windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL])
    base_rows = baseline.csv_rows()
    assert base_rows == {**M1_FULL, **M2_FULL}
    assert {d: v for d, v in rows.items() if d <= "2026-03-05"} == base_rows


@pytest.mark.asyncio
async def test_marks_apply_before_the_window_clip() -> None:
    """The member's window opens on its first mark day, so every realized day lies BEFORE the
    window and only a base taken from the member's UNCLIPPED series can value the first mark
    (a clip first leaves the apply no base day and no row on 03-06). Member 2's first mark has a
    wallet of 1000.0 on a realized series ending 03-05, the marks are 1050.0 (03-06) and 1071.0 (03-07):
    r(03-06) = (1050.0 - 1000.0) / 1000.0 = 0.05 and r(03-07) = (1071.0 - 1050.0) / 1050.0 = 0.02."""
    run = await run_ccxt_composite(
        windows=[("2026-01-01", "2026-03-06"), ("2026-03-06", None)],
        series=[{**M1_FULL, **M2_FULL}, M2_FULL],
        marks={"key-2": MARKS_KEY2[:2]},
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.csv_rows()
    assert rows["2026-03-06"] == pytest.approx(0.05, abs=1e-12)
    assert rows["2026-03-07"] == pytest.approx(0.02, abs=1e-12)
    assert max(rows) == "2026-03-07"


# A real inter-member gap: member 1 ends 02-20 and member 2 starts 03-01 (02-20 .. 02-28 is
# nine calendar days no member covers).
_GAP_WINDOWS = [("2026-01-01", "2026-02-20"), ("2026-03-01", None)]
_GAP_M1 = {"2026-02-16": 0.010, "2026-02-17": -0.004, "2026-02-18": 0.006, "2026-02-19": 0.002}


@pytest.mark.asyncio
async def test_covered_days_are_not_composite_gaps_but_inter_member_gaps_are() -> None:
    """With marks, 03-08 (inside member 2's marked span) is no gap span, while the real
    inter-member hole 02-20 .. 02-28 is still one gap span of nine days, exactly as without marks."""
    marked = await run_ccxt_composite(
        windows=_GAP_WINDOWS, series=[_GAP_M1, M2_FULL], marks={"key-2": MARKS_KEY2},
    )
    plain = await run_ccxt_composite(windows=_GAP_WINDOWS, series=[_GAP_M1, M2_FULL])
    assert marked.result.outcome == DispatchOutcome.DONE, marked.result.error_message
    assert plain.result.outcome == DispatchOutcome.DONE, plain.result.error_message
    real_gap = [{"start": "2026-02-20", "end": "2026-02-28"}]
    assert plain.flags()["gap_spans"] == real_gap
    assert plain.flags()["gap_day_count"] == 9
    assert marked.flags()["gap_spans"] == real_gap, "03-08 is covered by 03-09's return, not a hole"
    assert marked.flags()["gap_day_count"] == 9
    # The persisted cash series states the same: one covered day, and the gap is only the real one.
    cash = marked.series_payload("cash_settlement")
    assert cash["gap_spans"] == real_gap
    assert cash["conventions"]["covered_day_count"] == 1


@pytest.mark.asyncio
async def test_covered_day_is_not_zero_filled_in_the_headline_scalar_input() -> None:
    """The scalar input the headline is computed on has no row on 03-08 (a covered day is not a
    flat day) and none on the days between the two members (309: no key traded, so no
    observation)."""
    run = await run_ccxt_composite(
        windows=_GAP_WINDOWS, series=[_GAP_M1, M2_FULL], marks={"key-2": MARKS_KEY2},
        spy_scalar=True,
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert run.scalar_inputs, "compute_all_metrics was never reached"
    scalar = run.scalar_inputs[0]
    days = {ts.date().isoformat(): float(v) for ts, v in scalar.items()}
    assert "2026-03-08" not in days
    gap_days = [f"2026-02-{d:02d}" for d in range(20, 29)]
    assert not days.keys() & set(gap_days)
    assert days["2026-03-09"] == pytest.approx(R_0309, abs=1e-12)
    assert days["2026-03-06"] == pytest.approx(0.05, abs=1e-12)


#: 188 round 1 (HIGH-1, D-02, D-09). Member 1 is the marked one, in a larger book than the module's
#: 1000.0 one so the 100.0 dust floor does not decide the arm: the equity read puts its realized
#: terminal at 101000.0 - 1000.0 = 100000.0. Its marks: 03-01 = 105000.0 (r = +0.05), 03-02 =
#: 400.0 (r = (400 - 105000) / 105000), 03-03 = 410.0 and 03-04 = 420.0, each measured against
#: a base that is under 1% of the 105000.0 peak (1050.0) and under 1000.0: no row, two tiny-base
#: days. Member 2 starts on 03-05, so both days sit INSIDE the stitched span, where a 0.0 fill would reach them.
_TINY_WINDOWS = [("2026-01-01", "2026-03-05"), ("2026-03-05", None)]
_TINY_M2 = {"2026-03-05": 0.004, "2026-03-06": 0.001, "2026-03-07": 0.002}
MARKS_KEY1_TINY = [
    stored("2026-03-01", 105000.0, open_pnl=5000.0),
    stored("2026-03-02", 400.0),
    stored("2026-03-03", 410.0),
    stored("2026-03-04", 420.0),
]


@pytest.mark.asyncio
async def test_a_marked_era_tiny_day_is_neither_a_flat_day_nor_unnamed_in_a_composite() -> None:
    """A composite member with a mark on a near-empty base leaves that day out of its series.
    The stitch must not 0.0-fill it in the scalar input (a flat 0% observation is the fake
    return D-02 forbids), and the composite flags must name it so the factsheet prints the note."""
    run = await run_ccxt_composite(
        windows=_TINY_WINDOWS, series=[M1_FULL, _TINY_M2], marks={"key-1": MARKS_KEY1_TINY},
        equity=(101000.0, False, 1000.0, False), spy_scalar=True,
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert run.scalar_inputs, "compute_all_metrics was never reached"
    days = {ts.date().isoformat(): float(v) for ts, v in run.scalar_inputs[0].items()}
    assert days["2026-03-01"] == pytest.approx(0.05, abs=1e-12)
    assert days["2026-03-05"] == pytest.approx(0.004, abs=1e-12)
    for tiny in ("2026-03-03", "2026-03-04"):
        assert tiny not in days, f"{tiny} is a tiny-base day, not a 0.0 observation"
        assert tiny not in run.csv_rows()
    # Phase 308: the benchmark pairing is told which days were left out.
    assert run.scalar_inputs[0].attrs["tiny_base_days"] == ("2026-03-03", "2026-03-04")
    assert run.flags()["tiny_base_days"] == ["2026-03-03", "2026-03-04"]


@pytest.mark.asyncio
async def test_a_marked_era_tiny_day_is_no_day_between_two_keys() -> None:
    """309. One member, no day without a key, calendar basis, simple method. Its three tiny-base days
    (03-03 .. 03-05) are inside its own window, so no figure counts them: not the CAGR's day count,
    not the longest drawdown, not a level point of the stored curve, not a gap span."""
    run = await run_ccxt_composite(
        windows=[("2026-01-01", None)], series=[M1_FULL],
        marks={"key-1": [*MARKS_KEY1_TINY, stored("2026-03-05", 105000.0), stored("2026-03-06", 106050.0)]},
        equity=(101000.0, False, 1000.0, False),
        strategy_row=dict(_CONFIGURED_STRATEGY),
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert run.flags()["tiny_base_days"] == ["2026-03-03", "2026-03-04", "2026-03-05"]
    assert run.flags()["gap_spans"] == []
    rows = run.csv_rows()
    head = run.headline()
    assert head is not None
    assert head["cagr"] == pytest.approx(sum(rows.values()) / len(rows) * 365, rel=1e-9)
    assert head["max_drawdown_duration_days"] == 2, "under water on 03-02 and 03-06 only"
    assert [p["date"] for p in head["returns_series"]] == list(rows)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("windows", "named"),
    [
        pytest.param(_TINY_WINDOWS, True, id="inside the member's window"),
        pytest.param([("2026-01-01", "2026-03-03"), ("2026-03-03", None)], False, id="outside it"),
    ],
)
async def test_a_refund_larger_than_the_balance_is_named_on_a_composite(
    windows: list[tuple[str, str | None]], named: bool
) -> None:
    """105000.0 with 103500.0 withdrawn on 03-02 leaves 1500.0; 50000.0 comes back on 03-03 and the
    mark reads 52500.0. The day is measured (over 1000.0), and the end-of-day formula makes it
    (52500 - 1500 - 50000) / 1500 = +66.7% for about 2% on the money there. The reader has to be
    told, and only while that day is one the composite shows. A stale flag clears."""
    first = windows[1][0]
    m2 = {d: 0.001 for d in ("2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07") if d >= first}
    run = await run_ccxt_composite(
        windows=windows,
        series=[M1_FULL, m2],
        existing_flags={"flow_timing_day_level_large": True},
        marks={
            "key-1": [
                stored("2026-03-01", 105000.0, open_pnl=5000.0),
                stored("2026-03-02", 1500.0),
                stored("2026-03-03", 52500.0),
                stored("2026-03-04", 52600.0),
            ]
        },
        equity=(101000.0, False, 1000.0, False),
        flows=[ExternalFlow("2026-03-02", -103500.0), ExternalFlow("2026-03-03", 50000.0)],
    )
    assert run.result.outcome == DispatchOutcome.DONE
    assert (run.flags().get("flow_timing_day_level_large") is True) is named
    if named:
        assert run.csv_rows()["2026-03-03"] == pytest.approx(1000.0 / 1500.0, abs=1e-9)


@pytest.mark.asyncio
async def test_a_members_realized_era_tiny_day_is_named_for_the_leg_readers() -> None:
    """Round 2 (R2-01). Member 1 had a realized-era tiny-base day on 02-27, before its first mark
    (03-01): a NaN in its series, so the stitched series has no row for it (a chain break, D-04).
    A scenario leg reader sits out only the days the flags name, so a composite that names just the
    marked-era days (03-03, 03-04) leaves 02-27 to be scored at 0% beside another leg that has the
    date. The list must name it. Two meta days must NOT be named: 03-02 on member 1, which is at or
    after its first mark (the marked era owns every day from there), and 02-20 on member 2, which
    is before its window opens on 03-05."""
    m1 = {**M1_FULL, "2026-02-27": float("nan")}
    run = await run_ccxt_composite(
        windows=_TINY_WINDOWS, series=[m1, _TINY_M2], marks={"key-1": MARKS_KEY1_TINY},
        equity=(101000.0, False, 1000.0, False), spy_scalar=True,
        member_meta=[
            {"tiny_base_days": ["2026-02-27", "2026-03-02"]},
            {"tiny_base_days": ["2026-02-20"]},
        ],
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert "2026-02-27" not in run.csv_rows(), "the realized tiny day has no stored row"
    assert run.flags()["tiny_base_days"] == ["2026-02-27", "2026-03-03", "2026-03-04"]


@pytest.mark.asyncio
async def test_a_closed_members_tail_tiny_day_is_named_for_the_leg_readers() -> None:
    """Round 3 (R3-01). Member 1's window closed on 03-09 and its last stored mark is 03-02, so the
    realized rows dated 03-03 .. 03-08 are kept verbatim as its W2 tail. 03-06 in that tail is a
    tiny-base day: a NaN in its series, so the stitched series has no row for it (a chain break,
    D-04). It is AFTER the member's first mark, so a list that cuts at ``marks_since`` drops it, and
    a scenario leg reader that does not sit it out scores the composite at 0% beside another leg
    that has the date. The list must name it. 02-20 on member 2 stays unnamed: it is before that
    member's window opens on 03-09."""
    m1 = {
        **M1_FULL,
        "2026-03-05": 0.004, "2026-03-06": float("nan"),
        "2026-03-07": 0.003, "2026-03-08": 0.002,
    }
    m2 = {"2026-03-09": 0.004, "2026-03-10": 0.001}
    run = await run_ccxt_composite(
        windows=[("2026-01-01", "2026-03-09"), ("2026-03-09", None)],
        series=[m1, m2],
        marks={"key-1": [
            stored("2026-03-01", 105000.0, open_pnl=5000.0),
            stored("2026-03-02", 106000.0, open_pnl=5000.0),
        ]},
        equity=(101000.0, False, 1000.0, False), spy_scalar=True,
        member_meta=[
            {"tiny_base_days": ["2026-03-06"]},
            {"tiny_base_days": ["2026-02-20"]},
        ],
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.csv_rows()
    assert "2026-03-05" in rows and "2026-03-07" in rows, "the tail keeps its other realized rows"
    assert "2026-03-06" not in rows, "the tail tiny day has no stored row"
    assert run.flags()["tiny_base_days"] == ["2026-03-06"]


@pytest.mark.asyncio
async def test_composite_flags_name_the_marks() -> None:
    """merged_flags carry marks_since and mark_gap_days (present-only), and the marks never
    promote the computation status."""
    run = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], marks={"key-2": MARKS_KEY2},
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    flags = run.flags()
    assert flags["marks_since"] == "2026-03-06"
    assert flags["mark_gap_days"] == ["2026-03-08"]
    head = run.headline()
    assert head is not None
    assert head["computation_status"] == "complete", "a mark annotation is never a warning"


@pytest.mark.asyncio
async def test_a_member_deposit_is_placed_by_its_instant_against_the_read() -> None:
    """D-23 on a composite member. A 5.0 deposit dated 03-07 sits on the read day of the 03-06 mark
    (read 00:10Z on 03-07). Made at 00:05Z it is inside that mark (NAV 1055.0, wallet 1005.0): the
    03-06 return is (1055 - 1000 - 5) / 1000 = 0.05 and 03-07 is (1071 - 1055) / 1055. Made at
    00:15Z it stays on 03-07, in that day's numerator: (1071 - 1050 - 5) / 1050."""
    flow = ExternalFlow(utc_day_iso="2026-03-07", usd_signed=5.0)

    def at(minute: int) -> list[FlowInstant]:
        ms = int(dt.datetime(2026, 3, 7, 0, minute, tzinfo=dt.timezone.utc).timestamp() * 1000)
        return [FlowInstant(ms, "2026-03-07", 5.0)]

    before = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL],
        marks={"key-2": [stored("2026-03-06", 1055.0, open_pnl=50.0), stored("2026-03-07", 1071.0, open_pnl=71.0)]},
        flows=[flow], flow_instants=at(5),
    )
    assert before.result.outcome == DispatchOutcome.DONE, before.result.error_message
    assert before.csv_rows()["2026-03-06"] == pytest.approx(0.05, abs=1e-12)
    assert before.csv_rows()["2026-03-07"] == pytest.approx((1071.0 - 1055.0) / 1055.0, abs=1e-12)
    assert "mark_flow_read_days" not in before.flags()

    after = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], marks={"key-2": MARKS_KEY2},
        flows=[flow], flow_instants=at(15),
    )
    assert after.result.outcome == DispatchOutcome.DONE, after.result.error_message
    assert after.csv_rows()["2026-03-06"] == pytest.approx(0.05, abs=1e-12)
    assert after.csv_rows()["2026-03-07"] == pytest.approx((1071.0 - 1050.0 - 5.0) / 1050.0, abs=1e-12)


@pytest.mark.asyncio
async def test_no_member_marks_is_byte_identical() -> None:
    """No stored mark for any member: the persisted cash rows are the stitched members verbatim,
    the flags and the series conventions say nothing about marks, and ``apply_marks`` is never
    called (so the unchanged path cannot be reached through it by accident)."""
    with patch("services.job_worker.apply_marks", side_effect=AssertionError("apply_marks was called")):
        run = await run_ccxt_composite(windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL])
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert run.csv_rows() == {**M1_FULL, **M2_FULL}
    flags = run.flags()
    for key in ("marks_since", "mark_gap_days"):
        assert key not in flags
    assert "covered_day_count" not in run.series_payload("cash_settlement")["conventions"]
    assert flags["gap_day_count"] == 0 and flags["gap_spans"] == []


def test_coverage_mask_covered_days_argument() -> None:
    """Pure. Absent days named in ``covered_days`` are not counted as gaps; an unnamed absent day
    still is; a named day that HAS a row changes nothing; the default None (and an empty
    collection) is byte-identical to the one-argument call."""
    s1 = _returns([("2026-03-01", 0.1), ("2026-03-02", 0.1)])
    s2 = _returns([("2026-03-05", 0.1)])
    base = coverage_mask([(1, s1), (2, s2)])
    assert base["gap_day_count"] == 2
    assert base["gap_spans"] == [{"start": "2026-03-03", "end": "2026-03-04"}]

    covered = coverage_mask([(1, s1), (2, s2)], covered_days=["2026-03-03"])
    assert covered["gap_day_count"] == 1
    assert covered["gap_spans"] == [{"start": "2026-03-04", "end": "2026-03-04"}]

    assert coverage_mask([(1, s1), (2, s2)], covered_days=["2026-03-01"]) == base
    assert coverage_mask([(1, s1), (2, s2)], covered_days=None) == base
    assert coverage_mask([(1, s1), (2, s2)], covered_days=[]) == base


# --------------------------------------------------------------------------------------
# Task 2 - Deribit members, the configured composite, stale flags, the whole-composite refusal
# --------------------------------------------------------------------------------------


async def run_deribit_composite(
    *,
    marks: dict[str, list[StoredMark]] | None = None,
    strategy_row: dict[str, Any] | None = None,
    ledgers: dict[str, Any] | None = None,
    composed: dict[str, dict[str, float]] | None = None,
    charts: dict[str, Any] | None = None,
    flow_prices: FlowPricesTable | None = None,
    extra_patches: list[Any] | None = None,
    fake_sink: list[_FakeSupabase] | None = None,
) -> tuple[Run, dict[str, MagicMock]]:
    """Run the real composite job over two perp-only Deribit members (key-1, key-2). The
    mark_to_market second pass runs (an all-Deribit perp book is MTM-admissible), so the call
    order of the faked combiner is: cash m1, cash m2, then mtm m1, mtm m2. The three NAV-path
    ledger helpers answer literals: no flows, no P&L.

    Phase 177 (DERIBITFLOWS plan 06) keywords, all defaulting to the harness as it was: ``ledgers``
    maps a member's key id to the ledger its build returns (a member without an entry gets the
    shared stub); ``composed`` maps a key id to its ledger's composed flows by day (the helper
    answers by ledger identity, empty for any other); ``charts`` maps a key id to the scripted
    ``get_tradingview_chart_data`` of that member's exchange, and every close of that exchange is
    recorded in the chart's own ``events`` as ``"close"`` (a read on a closed exchange would
    otherwise be hidden by the mocked close); ``flow_prices`` is the in-memory
    ``api_key_flow_prices``, routed on every member; ``extra_patches`` apply last; ``fake_sink``
    receives the faked store so a test that RAISES can still read what was written."""
    members = [_member(1, "2026-01-01", "2026-03-01"), _member(2, "2026-03-01", None)]
    fake = _FakeSupabase(
        members=members,
        strategy_row=strategy_row if strategy_row is not None else dict(_PLAIN_STRATEGY),
    )
    if fake_sink is not None:
        fake_sink.append(fake)
    ctxs: dict[str, MagicMock] = {}
    for m in members:
        c = _ctx("deribit")
        c.key_row = {"id": m["api_key_id"], "user_id": "owner-1", "exchange": "deribit"}
        if charts and m["api_key_id"] in charts:
            c.exchange.public_get_get_tradingview_chart_data = charts[m["api_key_id"]]
        if flow_prices is not None:
            c.supabase.table.side_effect = lambda _name: MagicMock()
            route_flow_prices(c, flow_prices)
        ctxs[m["api_key_id"]] = c

    async def _preflight(member_job: dict[str, Any], _caller: str) -> MagicMock:
        return ctxs[member_job["api_key_id"]]

    served = marks or {}
    cash_m1, cash_m2 = day_series(M1_FULL), day_series(M2_FULL)
    # The mark_to_market pass yields its own (arbitrary, distinct) series.
    mtm_m1 = day_series({d: v * 2.0 for d, v in M1_FULL.items()})
    mtm_m2 = day_series({d: v * 2.0 for d, v in M2_FULL.items()})
    patches = [
        *_deribit_patches(
            fake,
            combine_returns=[(cash_m1, {}), (cash_m2, {}), (mtm_m1, {}), (mtm_m2, {})],
            has_option_activity=False,
        ),
        patch("services.job_worker._allocator_key_preflight", new=AsyncMock(side_effect=_preflight)),
        patch(
            "services.job_worker.read_key_marks",
            new=MagicMock(side_effect=lambda _sb, key_id: list(served.get(key_id, []))),
        ),
        patch(
            "services.broker_dailies.native_ledger_composed_flows",
            new=MagicMock(return_value=pd.Series(dtype="float64")),
        ),
        patch(
            "services.broker_dailies.native_ledger_day_pnl",
            new=MagicMock(return_value=pd.Series(dtype="float64")),
        ),
        # The writer's own realized terminal, the first mark's base (G-01, D-25): the 1000.0 on
        # 03-05 this docstring and ``test_deribit_member_marks_apply_to_cash_only`` state.
        patch(
            "services.broker_dailies.native_ledger_realized_terminal",
            new=MagicMock(return_value=(pd.Timestamp("2026-03-05"), 1000.0)),
        ),
    ]
    if ledgers is not None:
        by_exchange = {id(c.exchange): kid for kid, c in ctxs.items()}
        member_ledgers = {kid: ledgers.get(kid, _stub_ledger()) for kid in ctxs}
        key_of_ledger = {id(led): kid for kid, led in member_ledgers.items()}
        report = CompletenessReport(
            total_return_rows=2, indexable_currencies=frozenset({"BTC"}), has_option_activity=False,
        )

        async def _build(exchange: Any, **_kw: Any) -> Any:
            return member_ledgers[by_exchange[id(exchange)]], report

        def _composed(ledger: Any, _indexable: Any) -> pd.Series:
            values = (composed or {}).get(key_of_ledger.get(id(ledger), ""), {})
            return day_series(values) if values else pd.Series(dtype="float64")

        patches += [
            patch("services.deribit_ingest.build_deribit_native_ledger", new=AsyncMock(side_effect=_build)),
            patch("services.broker_dailies.native_ledger_composed_flows", new=MagicMock(side_effect=_composed)),
        ]
    if flow_prices is not None:
        # The store calls run in order on the test thread, like the job_worker stand-in.
        patches.append(patch(
            "services.deribit_flow_prices.db_execute", new=AsyncMock(side_effect=lambda fn: fn()),
        ))
    if charts:
        async def _close(exchange: Any) -> None:
            for kid, chart in charts.items():
                if ctxs[kid].exchange is exchange:
                    chart.events.append("close")

        patches.append(patch("services.job_worker.aclose_exchange", new=AsyncMock(side_effect=_close)))
    patches += extra_patches or []
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    return Run(result, fake, []), ctxs


@pytest.mark.asyncio
async def test_deribit_member_marks_apply_to_cash_only() -> None:
    """A Deribit member of an UNCONFIGURED composite takes its marks on the cash basis: member 2's
    cash rows on 03-06, 03-07 and 03-09 are 0.05, 0.02 and (1092.42 - 1071.0) / 1071.0 from its
    realized terminal 1000.0 on 03-05, and the mark_to_market series is exactly what the no-marks
    run persists (the second pass is not marked, by decision, as in plan 07)."""
    marked, _ = await run_deribit_composite(marks={"key-2": MARKS_KEY2})
    plain, _ = await run_deribit_composite()
    assert marked.result.outcome == DispatchOutcome.DONE, marked.result.error_message
    assert plain.result.outcome == DispatchOutcome.DONE, plain.result.error_message
    rows = marked.csv_rows()
    assert rows["2026-03-06"] == pytest.approx(0.05, abs=1e-12)
    assert rows["2026-03-07"] == pytest.approx(0.02, abs=1e-12)
    assert rows["2026-03-09"] == pytest.approx(R_0309, abs=1e-12)
    assert "2026-03-08" not in rows
    assert plain.csv_rows() == {**M1_FULL, **M2_FULL}
    assert marked.flags()["marks_since"] == "2026-03-06"
    # The mark_to_market basis is untouched: byte-equal rows and no covered-day echo.
    mtm_marked = marked.series_payload("mtm_daily_returns")
    mtm_plain = plain.series_payload("mtm_daily_returns")
    assert mtm_marked["rows"] == mtm_plain["rows"]
    assert mtm_marked["conventions"] == mtm_plain["conventions"]
    assert "covered_day_count" not in mtm_marked["conventions"]
    assert marked.series_payload("cash_settlement")["conventions"]["covered_day_count"] == 1


@pytest.mark.asyncio
async def test_configured_composite_ccxt_member_applies_marks() -> None:
    """BLOCKER 1 / D-14. A returns_denominator_config on the COMPOSITE does not make a ccxt
    member's returns allocated-capital returns (only a Deribit member's combiner does that), so
    Task 1's OKX member applies its marks by the returns roll: the same literals."""
    run = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], marks={"key-2": MARKS_KEY2},
        strategy_row=dict(_CONFIGURED_STRATEGY),
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.csv_rows()
    assert rows["2026-03-06"] == pytest.approx(0.05, abs=1e-12)
    assert rows["2026-03-07"] == pytest.approx(0.02, abs=1e-12)
    assert rows["2026-03-09"] == pytest.approx(R_0309, abs=1e-12)
    assert run.flags()["marks_since"] == "2026-03-06"


@pytest.mark.asyncio
async def test_configured_composite_deribit_member_is_no_longer_left_alone() -> None:
    """The Deribit member of a composite WITH a returns_denominator_config returns
    allocated-capital P&L, which this plan's returns roll cannot value; plan 09 left it behind the
    selector and plan 17 (D-14) wired it on the NAV twin and the day-P&L roll
    (``test_nav_marks_composite_allocated.py``). This pins that hand-off is closed: with a stored
    in-window mark the member is no longer stitched unmarked. The harness' stub ledger builds no
    twin, so the composite refuses by name (W1) rather than silently publishing realized rows."""
    marked, _ = await run_deribit_composite(
        marks={"key-2": MARKS_KEY2}, strategy_row=dict(_CONFIGURED_STRATEGY)
    )
    assert marked.result.outcome == DispatchOutcome.FAILED
    assert marked.result.error_message == (
        "run_stitch_composite_job: nav marks refused (seq=2, mark_allocated_nav_unreconciled)"
    )
    assert not marked.wrote_anything_but_a_failed_stamp()


@pytest.mark.asyncio
async def test_stale_navmtm_flags_are_popped() -> None:
    """Info 6. The composite path MERGES into the existing flags. A composite whose flags carry
    marks_since and mark_gap_days from an earlier stitch re-stitches with no member marks: both
    are gone from the persisted flags, so a stale start date or gap list never outlives the
    stitch that computed it."""
    stale = {
        "marks_since": "2026-03-06",
        "mark_gap_days": ["2026-03-08"],
    }
    run = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], existing_flags=dict(stale),
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    flags = run.flags()
    for key in stale:
        assert key not in flags, f"{key} outlived the stitch that computed it"
    assert flags["composite"] is True, "the rest of the existing flags are still merged"


@pytest.mark.asyncio
async def test_a_member_with_a_nonpositive_first_base_still_stitches() -> None:
    """CR-02. Member 2's first mark has NAV 1050.0 and open profit 1140.0, so its wallet and base
    are 1050.0 - 1140.0 = -90.0, not positive. That is a gap on 03-06 (no return of its own), not
    a refusal of the whole composite: marks and flows are history, so a refusal would stop the
    composite on every later run. 03-07 is measured from the stored 1050.0."""
    run = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL],
        marks={"key-2": [stored("2026-03-06", 1050.0, open_pnl=1140.0), *MARKS_KEY2[1:]]},
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.csv_rows()
    assert "2026-03-06" not in rows
    assert rows["2026-03-07"] == pytest.approx((1071.0 - 1050.0) / 1050.0, abs=1e-12)


#: Member 1 of the tail scenario: realized 03-01 .. 03-09 inside its window [01-01, 03-10).
M1_TAIL = {
    "2026-03-01": 0.010, "2026-03-02": 0.0, "2026-03-03": 0.0, "2026-03-04": 0.0,
    "2026-03-05": 0.001, "2026-03-06": 0.002, "2026-03-07": 0.003, "2026-03-08": -0.001,
    "2026-03-09": 0.004,
}
M2_TAIL = {"2026-03-10": 0.005, "2026-03-11": -0.002}


@pytest.mark.asyncio
async def test_a_closed_window_keeps_the_members_realized_days_after_its_last_mark() -> None:
    """WR-03. Member 1's window [01-01, 03-10) has closed (the run labels 03-11). Its key has marks
    on 03-03 (NAV 1010.0, wallet 1000.0) and 03-04 (1020.1) and none after: a mark on 03-05 ..
    03-09 was refused (an option held, a read failure). No later in-window mark will ever exist
    to cover those five days, and Pitfall 7 dropped their realized rows, so the stitch 0.0-filled
    them and the member's real P&L (0.001, 0.002, 0.003, -0.001, 0.004) left the composite for
    good. They are kept, as the allocated member's W2 tail does, with the last mark's open profit
    reversed on the first of them (D-24): the 03-04 mark booked its 20.1 of open profit, so
    03-05's growth factor is taken on the marked level, 1.001 * 1000 / 1020.1 - 1."""
    marks = [stored("2026-03-03", 1010.0, open_pnl=10.0), stored("2026-03-04", 1020.1, open_pnl=20.1)]
    run = await run_ccxt_composite(
        windows=_TWO_MEMBERS_MARCH_10,
        series=[M1_TAIL, M2_TAIL],
        marks={"key-1": marks},
        now=dt.datetime(2026, 3, 12, 0, 10, 30, tzinfo=dt.timezone.utc),
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.csv_rows()
    assert rows["2026-03-03"] == pytest.approx(0.01, abs=1e-12)
    assert rows["2026-03-04"] == pytest.approx((1020.1 - 1010.0) / 1010.0, abs=1e-12)
    assert rows["2026-03-05"] == pytest.approx(1.001 * 1000.0 / 1020.1 - 1.0, abs=1e-12)
    for day in ("2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09"):
        assert rows[day] == M1_TAIL[day], f"{day} lost its realized return"
    assert run.flags()["gap_day_count"] == 0

    still_open = await run_ccxt_composite(
        windows=_TWO_MEMBERS_MARCH_10,
        series=[M1_TAIL, M2_TAIL],
        marks={"key-1": marks},
        now=dt.datetime(2026, 3, 10, 0, 10, 30, tzinfo=dt.timezone.utc),
    )
    assert still_open.result.outcome == DispatchOutcome.DONE, still_open.result.error_message
    assert "2026-03-06" not in still_open.csv_rows(), (
        "while the window can still receive a mark (this run labels its last day, 03-09) the "
        "next mark's return covers those days"
    )


@pytest.mark.asyncio
async def test_marks_dated_after_a_closed_window_are_not_applied() -> None:
    """Member 1's window closed on 03-01. A mark of its key dated 03-06 can change nothing that
    window shows, so it is not applied and cannot refuse the composite: here
    the mark's wallet would give the apply a nonpositive base (-90.0) and a mark that WAS applied
    would stop the composite. Member 1's rows are its series verbatim."""
    run = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL],
        marks={"key-1": [stored("2026-03-06", 1050.0, open_pnl=1140.0)]},
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert run.csv_rows() == {**M1_FULL, **M2_FULL}
    assert "marks_since" not in run.flags()


def test_composite_mark_summary_reads_each_member_inside_its_window() -> None:
    """Pure. A member's covered day, gap day and mark day OUTSIDE its half-open
    window are not the composite's: a covered day outside every window would hide a real
    inter-member hole. Member 1 is windowed [2026-03-01, 2026-03-10), member 2 [2026-03-10, open)."""
    from services.job_worker import _composite_mark_summary

    def marked(levels: list[str], covered: list[str], gaps: list[str]) -> MarkedSeries:
        return MarkedSeries(
            returns=pd.Series(dtype="float64"), marks_since=levels[0],
            mark_gap_days=tuple(gaps), flow_moves={}, flow_moves_out={}, held_out_flow_days=(),
            marked_levels={d: 1.0 for d in levels}, writer_day_pnl={}, terminal=(levels[-1], 1.0),
            covered_from=covered[0] if covered else None, covered_days=tuple(covered),
        )

    windows = {1: ("2026-03-01", "2026-03-10"), 2: ("2026-03-10", None)}
    applied = {
        # marks 02-27, 03-02, 03-12 (02-27 precedes the window; 03-12 follows it); covered and gap
        # days on both sides of the window end.
        1: marked(
            ["2026-02-27", "2026-03-02", "2026-03-12"],
            ["2026-02-28", "2026-03-01", "2026-03-09", "2026-03-10", "2026-03-11"],
            ["2026-02-28", "2026-03-01", "2026-03-09", "2026-03-10", "2026-03-11"],
        ),
        2: marked(["2026-03-12"], ["2026-03-11"], ["2026-03-11"]),
    }
    summary = _composite_mark_summary(applied, windows)
    # Member 1 inside [03-01, 03-10): 03-01, 03-09. Member 2 inside [03-10, open): 03-11.
    assert summary.covered_days == ("2026-03-01", "2026-03-09", "2026-03-11")
    assert summary.mark_gap_days == ("2026-03-01", "2026-03-09", "2026-03-11")
    # The earliest mark day inside its own window: 02-27 precedes member 1's window, so 03-02.
    assert summary.marks_since == "2026-03-02"
    empty = _composite_mark_summary({}, windows)
    assert empty.covered_days == () and empty.marks_since is None


@pytest.mark.asyncio
async def test_a_position_closed_in_the_tail_nets_to_its_true_realized_result() -> None:
    """D-24, the invariant. Member 1's wallet is 1000.0 at the first mark's base. The 03-03 and 03-04
    marks (NAV 1010.0, 1020.1) book 20.1 of open profit on a position; the window closes at 03-10,
    marks 03-05 .. 03-09 are refused, and the position is closed flat on 03-05: the realized series
    shows the wallet rising 1000.0 -> 1020.1 that day, r = 0.0201. The member's true result is
    1020.1 / 1000.0 - 1 = 2.01 percent. Booking the tail row verbatim counts the 20.1 twice
    (1.0201 * 1.0201 - 1 = 4.06 percent); with the open profit reversed on the first tail row the
    compounded marked rows plus the tail equal the truth. A position still open at the window end
    (a flat realized day) loses its unrealized profit, as before the phase: 1.0201 * (1000 /
    1020.1) - 1 = 0."""
    marks = [stored("2026-03-03", 1010.0, open_pnl=10.0), stored("2026-03-04", 1020.1, open_pnl=20.1)]

    def tail_series(day_0305: float) -> dict[str, float]:
        return {**M1_TAIL, "2026-03-05": day_0305, "2026-03-06": 0.0, "2026-03-07": 0.0,
                "2026-03-08": 0.0, "2026-03-09": 0.0}

    async def member_total(day_0305: float) -> float:
        run = await run_ccxt_composite(
            windows=_TWO_MEMBERS_MARCH_10, series=[tail_series(day_0305), M2_TAIL],
            marks={"key-1": marks}, now=dt.datetime(2026, 3, 12, 0, 10, 30, tzinfo=dt.timezone.utc),
        )
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        rows = run.csv_rows()
        total = 1.0
        for day in ("2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07",
                    "2026-03-08", "2026-03-09"):
            total *= 1.0 + rows[day]
        return total - 1.0

    assert await member_total(1020.1 / 1000.0 - 1.0) == pytest.approx(1020.1 / 1000.0 - 1.0, abs=1e-12)
    assert await member_total(0.0) == pytest.approx(0.0, abs=1e-12)


@pytest.mark.asyncio
async def test_a_composite_names_where_an_open_member_stops_getting_marks() -> None:
    """SFH round 2 N2. Member 2's window is open and its key's marks stop at 03-07 (a refusal
    every night since): the run on 03-10 labels 03-09, so its rows stop after 03-07, the stitch
    0.0-fills 03-08 and 03-09, and nothing said so. The composite flag
    ``marks_trailing_since`` is the first of those days, 2026-03-08. With a mark on the label day
    it is absent; a stale value from an earlier stitch is popped; a member whose window has CLOSED
    keeps its realized tail (D-24) and never trails."""
    now = dt.datetime(2026, 3, 10, 0, 10, 30, tzinfo=dt.timezone.utc)
    stopped = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], marks={"key-2": MARKS_KEY2[:2]}, now=now,
    )
    assert stopped.result.outcome == DispatchOutcome.DONE, stopped.result.error_message
    assert stopped.flags()["marks_trailing_since"] == "2026-03-08"
    head = stopped.headline()
    assert head is not None and head["computation_status"] == "complete", "a note, never a warning"

    current = await run_ccxt_composite(
        windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], marks={"key-2": MARKS_KEY2}, now=now,
        existing_flags={"marks_trailing_since": "2026-03-01"},
    )
    assert current.result.outcome == DispatchOutcome.DONE, current.result.error_message
    assert "marks_trailing_since" not in current.flags(), "the stale value was popped"

    closed = await run_ccxt_composite(
        windows=_TWO_MEMBERS_MARCH_10, series=[M1_TAIL, M2_TAIL],
        marks={"key-1": [stored("2026-03-03", 1010.0, open_pnl=10.0)]},
        now=dt.datetime(2026, 3, 12, 0, 10, 30, tzinfo=dt.timezone.utc),
    )
    assert closed.result.outcome == DispatchOutcome.DONE, closed.result.error_message
    assert "marks_trailing_since" not in closed.flags()


# --------------------------------------------------------------------------------------
# Phase 177 DERIBITFLOWS plan 06 - a Deribit member's moved flow is counted at its candle open
# --------------------------------------------------------------------------------------


def _ms(*args: int) -> int:
    return int(dt.datetime(*args, tzinfo=dt.timezone.utc).timestamp() * 1000)


#: Member 2's marks: 03-06 (1050.0), 03-07 (1071.0) and 03-09 (1132.62), each read 00:10Z the next
#: day. The 03-09 mark is read at 00:10Z on 03-10, so a deposit made on 03-10 before that read is
#: inside its wallet (D-23).
MOVED_MARKS_KEY2 = [
    stored("2026-03-06", 1050.0, open_pnl=50.0),
    stored("2026-03-07", 1071.0, open_pnl=71.0),
    stored("2026-03-09", 1132.62, open_pnl=132.62),
]
#: Member 2's ledger: one 0.0004 BTC deposit at 00:05:20Z on 03-10, day marks 100000.0 (03-09) and
#: 105000.0 (03-10, the OWN-day mark the day aggregate stores: 0.0004 x 105000.0 = 42.0).
_MOVED_AT = _ms(2026, 3, 10, 0, 5, 20)
_MOVED_MINUTE = _ms(2026, 3, 10, 0, 5)
_MOVED_LEDGER = dataclasses.replace(
    _stub_ledger(),
    flow_instants=(FlowInstant(_MOVED_AT, "2026-03-10", 0.0004, "BTC"),),
    marks={"BTC": day_series({"2026-03-09": 100_000.0, "2026-03-10": 105_000.0})},
)
_MOVED_CANDLES = candles(
    (_MOVED_MINUTE - 60_000, 100_400.0), (_MOVED_MINUTE, 100_500.0), (_MOVED_MINUTE + 60_000, 100_600.0),
)
_MOVED_PRICE_KEY = ("BTC_USDC-PERPETUAL", _MOVED_MINUTE)
_MOVED_BTC_DEPOSIT = 0.0004


async def run_moved_deribit_composite(chart: Any, table: FlowPricesTable, **kw: Any) -> tuple[Run, Any]:
    """The plan 06 scenario: member 2 holds the moved BTC deposit above; ``chart`` is the scripted
    answer of its exchange (None: the member's exchange is left unscripted)."""
    charts = {"key-2": chart} if chart is not None else None
    run, _ = await run_deribit_composite(
        marks={"key-2": MOVED_MARKS_KEY2},
        ledgers={"key-2": _MOVED_LEDGER},
        composed={"key-2": {"2026-03-10": 42.0}},
        charts=charts,
        flow_prices=table,
        **kw,
    )
    return run, chart


@pytest.mark.asyncio
async def test_deribit_member_moved_btc_flow_priced_at_the_instant_price() -> None:
    """Phase 177 D-04 on a plain Deribit composite member, with the member's EXACT marks. A 0.0004
    BTC deposit made at 00:05:20Z on 03-10, before the 00:10Z read of the 03-09 mark (NAV 1132.62),
    is inside that mark's wallet. The ledger's own-day mark for 03-10 is 105000.0 (0.0004 x 105000.0
    = 42.0, the amount the day aggregate stores and the amount that leaves 03-10). It is COUNTED in
    03-09 at the open of the 1-minute BTC_USDC-PERPETUAL candle that contains it (00:05, open
    100500.0; 00:04 and 00:06 open 100400.0 and 100600.0, so an adjacent-candle rule is
    distinguishable):
      counted in 03-09:  0.0004 x 100500.0 = 40.2
      base = level(03-07) 1071.0 (the 03-08 gap day carries no flow)
      r(03-09) = (1132.62 - 1071.0 - 40.2) / 1071.0 = 21.42 / 1071.0
    which equals R_0309: the deposit priced at its instant leaves the no-deposit return. The old
    own-day pricing counts 42.0 and stores 19.62 / 1071.0. The read is made while the member's
    exchange is open (the chart event precedes its close), once, and the price is stored."""
    table = FlowPricesTable()
    chart = scripted_chart(_MOVED_CANDLES)()
    run, _ = await run_moved_deribit_composite(chart, table)
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.csv_rows()
    assert rows["2026-03-09"] == pytest.approx(21.42 / 1071.0, abs=1e-12)
    assert rows["2026-03-09"] == pytest.approx(R_0309, abs=1e-12)
    assert rows["2026-03-06"] == pytest.approx(0.05, abs=1e-12)
    assert rows["2026-03-07"] == pytest.approx(0.02, abs=1e-12)
    assert {d: v for d, v in rows.items() if d <= "2026-02-28"} == M1_FULL, "member 1 is untouched"
    assert len(chart.calls) == 1
    assert chart.events.index("chart") < chart.events.index("close"), "read on an open exchange"
    assert table.prices("key-2") == {_MOVED_PRICE_KEY: 100_500.0}


@pytest.mark.asyncio
async def test_deribit_member_btc_flow_on_a_marked_day_counts_at_its_minute() -> None:
    """Phase 308. Member 2 receives 0.0004 BTC at 14:05:20Z on 03-08, a day between two marks. The day
    aggregate holds 0.0004 x 100000.0 = 40.0; the 14:05 candle opens at 110000.0, so 44.0 counts:
      r(03-09) = (1132.62 - 1071.0 - 44.0) / (1071.0 + 44.0)."""
    minute = _ms(2026, 3, 8, 14, 5)
    chart = scripted_chart(candles((minute, 110_000.0)))()
    run, _ = await run_deribit_composite(
        marks={"key-2": MOVED_MARKS_KEY2},
        ledgers={"key-2": dataclasses.replace(
            _stub_ledger(),
            flow_instants=(FlowInstant(minute + 20_000, "2026-03-08", 0.0004, "BTC"),),
            marks={"BTC": day_series({"2026-03-08": 100_000.0})},
        )},
        composed={"key-2": {"2026-03-08": 40.0}}, charts={"key-2": chart},
        flow_prices=FlowPricesTable(),
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert run.csv_rows()["2026-03-09"] == pytest.approx((1132.62 - 1115.0) / 1115.0, abs=1e-12)


def _nothing_persisted(fake: _FakeSupabase) -> bool:
    """A run that RAISED left no csv row, no analytics row (not even a failed stamp) and no rpc."""
    return not [t for t, _p, _c in fake.upserts if t in ("csv_daily_returns", "strategy_analytics")] and not fake.rpc_calls


@pytest.mark.asyncio
async def test_deribit_member_moved_flow_no_data_refuses_the_composite() -> None:
    """D-05. The oracle's scenario with the chart answering ``no_data``: the minute has no price,
    so the member's moved BTC deposit is neither counted at the own-day mark nor at any fallback.
    The composite refuses by name, permanent, on the same road as a nav-marks refusal: nothing is
    persisted (no csv upsert, no headline), and the structural answer is not retried (one chart
    call)."""
    table = FlowPricesTable()
    chart = scripted_chart({"result": {"status": "no_data"}})()
    run, _ = await run_moved_deribit_composite(chart, table)
    assert run.result.outcome == DispatchOutcome.FAILED
    assert run.result.error_kind == "permanent"
    assert "nav marks refused (seq=2, mark_flow_index_unavailable)" in run.result.error_message
    assert not run.wrote_anything_but_a_failed_stamp()
    assert run.headline() is None
    stamps = [p for t, p, _c in run.fake.upserts if t == "strategy_analytics"]
    assert len(stamps) == 1
    assert_flow_index_refusal_copy(stamps[0]["computation_error"])
    assert len(chart.calls) == 1
    assert table.rows == {}


@pytest.mark.asyncio
async def test_deribit_member_moved_flow_rate_limited_stamps_the_member_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """D-05, T-177-25. The chart answers a 429 on all nine attempts (backoff 0.0). The reader
    re-raises the last one as itself; the composite's existing ``ccxt.RateLimitExceeded`` member arm
    stamps the MEMBER key through ``_stamp_429`` once and returns a transient failure."""
    monkeypatch.setattr("services.deribit_ingest.PUBLIC_READ_BACKOFF_BASE_SECONDS", 0.0)
    stamp = AsyncMock()
    monkeypatch.setattr("services.job_worker._stamp_429", stamp)
    chart = scripted_chart(*[ccxt.RateLimitExceeded(f"429 attempt {n}") for n in range(9)])()
    run, _ = await run_moved_deribit_composite(chart, FlowPricesTable())
    assert run.result.outcome == DispatchOutcome.FAILED
    assert run.result.error_kind == "transient"
    assert len(chart.calls) == 9
    stamp.assert_awaited_once()
    assert stamp.await_args.args[1]["id"] == "key-2"
    assert not run.wrote_anything_but_a_failed_stamp()


@pytest.mark.asyncio
async def test_deribit_member_moved_flow_ddos_protection_stamps_the_member_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """D-05, WR-01. Deribit's real rate-limit reply is ``ccxt.DDoSProtection``. The reader re-raises
    the last one as itself and the composite's member arm stamps the MEMBER key through
    ``_stamp_429`` once and returns a transient failure."""
    monkeypatch.setattr("services.deribit_ingest.PUBLIC_READ_BACKOFF_BASE_SECONDS", 0.0)
    stamp = AsyncMock()
    monkeypatch.setattr("services.job_worker._stamp_429", stamp)
    chart = scripted_chart(*[ccxt.DDoSProtection(f"too_many_requests {n}") for n in range(9)])()
    run, _ = await run_moved_deribit_composite(chart, FlowPricesTable())
    assert run.result.outcome == DispatchOutcome.FAILED
    assert run.result.error_kind == "transient"
    assert len(chart.calls) == 9
    stamp.assert_awaited_once()
    assert stamp.await_args.args[1]["id"] == "key-2"
    assert not run.wrote_anything_but_a_failed_stamp()


@pytest.mark.asyncio
async def test_deribit_member_moved_flow_transient_read_is_retryable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """D-N21b, T-177-32. The chart times out on all nine attempts (backoff 0.0), so the reader
    raises ``DeribitTransientReadError``. The member arm's bare ``except Exception`` re-raises it
    (it is not geo-blocked), exactly as a member's own ledger ``DeribitTransientReadError`` is today,
    and the dispatcher files it ``unknown``: retried by default, never ``permanent``. A permanent
    refusal here would stop a recoverable composite for good. Nothing is persisted."""
    monkeypatch.setattr("services.deribit_ingest.PUBLIC_READ_BACKOFF_BASE_SECONDS", 0.0)
    chart = scripted_chart(*[ccxt.RequestTimeout(f"timeout {n}") for n in range(9)])()
    sink: list[_FakeSupabase] = []
    from services.deribit_ingest import DeribitTransientReadError

    with pytest.raises(DeribitTransientReadError) as exc_info:
        await run_moved_deribit_composite(chart, FlowPricesTable(), fake_sink=sink)
    assert classify_exception(exc_info.value)[0] == "unknown"
    assert len(chart.calls) == 9
    assert _nothing_persisted(sink[0])


@pytest.mark.asyncio
async def test_deribit_member_moved_flow_store_fault_is_retryable() -> None:
    """D-N21b, T-177-32. The flow-price table fails a read (which is also what an absent table, a
    worker deployed before its migration applied, looks like). The store read runs before any
    chart read, so the chart is never called. ``FlowPriceStoreError`` reaches the bare
    ``except Exception`` arm, which re-raises it, and the dispatcher files it ``unknown`` (retried),
    never ``permanent``. Nothing is persisted."""
    table = FlowPricesTable()
    table.fail_reads = RuntimeError("relation does not exist")
    chart = scripted_chart(_MOVED_CANDLES)()
    sink: list[_FakeSupabase] = []
    with pytest.raises(FlowPriceStoreError) as exc_info:
        await run_moved_deribit_composite(chart, table, fake_sink=sink)
    assert classify_exception(exc_info.value)[0] == "unknown"
    assert chart.calls == []
    assert _nothing_persisted(sink[0])


def _composite_moved_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    """Every INFO record the composite's D-01 counts line produced."""
    return [
        r.getMessage() for r in caplog.records
        if r.levelno == logging.INFO
        and r.getMessage().startswith("run_stitch_composite_job: deribit flows moved by marks")
    ]


@pytest.mark.asyncio
async def test_deribit_member_flows_moved_log(caplog: pytest.LogCaptureFixture) -> None:
    """D-01 (founder 2026-10-28), composites. Each Deribit member that applies marks logs ONE
    counts-only INFO line, emitted even at zero so a missing line is never read as zero:
    the oracle's scenario (one BTC deposit moved into the 03-09 mark, which is the last mark) says
    moved=1 at_instant=1 usd_family=0 on_last_mark=1; marks with no flow instant at all say
    moved=0. Only ``seq`` and counts: no key id, amount, minute or instrument. A ccxt member that
    applies marks never logs it."""
    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.job_worker"):
        run, _ = await run_moved_deribit_composite(
            scripted_chart(_MOVED_CANDLES)(), FlowPricesTable()
        )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert _composite_moved_lines(caplog) == [
        "run_stitch_composite_job: deribit flows moved by marks "
        "(seq=2 moved=1 at_instant=1 usd_family=0 on_last_mark=1)"
    ]

    caplog.clear()
    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.job_worker"):
        zero, _ = await run_deribit_composite(marks={"key-2": MARKS_KEY2})
    assert zero.result.outcome == DispatchOutcome.DONE, zero.result.error_message
    lines = _composite_moved_lines(caplog)
    assert lines == [
        "run_stitch_composite_job: deribit flows moved by marks "
        "(seq=2 moved=0 at_instant=0 usd_family=0 on_last_mark=0)"
    ]
    for line in lines:
        assert "key-1" not in line and "key-2" not in line

    caplog.clear()
    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.job_worker"):
        ccxt_run = await run_ccxt_composite(
            windows=_TWO_MEMBERS, series=[M1_FULL, M2_FULL], marks={"key-2": MARKS_KEY2},
        )
    assert ccxt_run.result.outcome == DispatchOutcome.DONE, ccxt_run.result.error_message
    assert _composite_moved_lines(caplog) == []
