"""Phase 19.1 / CSV → analytics pipeline Plan 02 Task 2.

Tests for run_csv_strategy_analytics — the runner the worker calls for
source='csv' strategies. Re-derived from PR #270 commit 06c38b80 plus
PR #273 hardening (01cbea60).

Coverage:
  - happy path: rows → complete + csv_source=True
  - insufficient history: 1 row → 400 + computation_status=failed
  - benchmark unavailable: stale fetch → complete + benchmark_unavailable
  - PR #273 (T-19.1-03): _mark_unrecoverable upsert fails →
    logger.warning fires BEFORE re-raise; outer 500 still propagates
  - sparse calendar: 60 weekday-only rows complete without raising
"""
from __future__ import annotations

import logging
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest
from services.allocated_capital import ReturnsDenominatorConfigError
from services.job_failure import (
    CsvComputationFailed,
    CsvInsufficientHistory,
    CsvMalformedDenominatorConfig,
    CsvStrategyNotFound,
)
from services.metrics import MetricsResult


def _make_supabase_mock(rows: list[dict]) -> MagicMock:
    """Build a Supabase client mock matching the get_supabase() shape used
    in analytics_runner.py.

    Supports two read patterns:
      1.  .select(...).eq(...).order(...).execute() — legacy direct
          callers (e.g. the strategy-existence probe via .single()).
      2.  .select(...).eq(...).order(...).range(start, end).execute() —
          the WR-02 paginated_select helper used by _load_series. The
          ``range`` page returns ``rows`` once; on the next iteration
          ``paginated_select`` sees len(chunk) < page_size (1000) and
          terminates, so the same mock works for tests that use ≤ 1000
          rows without faking page boundaries explicitly.
    """
    sb = MagicMock()
    table = MagicMock()
    sb.table.return_value = table

    # .upsert(...).execute() returns a non-erroring MagicMock by default.
    table.upsert.return_value = MagicMock(execute=MagicMock())

    # .select(...).eq(...).order(...).execute() returns the seeded rows.
    select_chain = MagicMock()
    eq_chain = MagicMock()
    order_chain = MagicMock()
    order_chain.execute.return_value = MagicMock(data=rows)
    eq_chain.order.return_value = order_chain
    select_chain.eq.return_value = eq_chain
    table.select.return_value = select_chain

    # WR-01 strategy-existence probe: .select(...).eq(...).single().execute().
    # MEDIUM-1 (v1.9): the runner now reads `api_key_id` off this row to gate the
    # broker-vs-user-CSV NaN reinstatement. Wire a REAL dict (api_key_id=None →
    # user-CSV branch, no reinstatement) so the shared mock preserves today's
    # behavior; broker-sourced tests use _make_broker_supabase_mock below.
    eq_chain.single.return_value = MagicMock(
        execute=MagicMock(
            return_value=MagicMock(
                data={"id": "s", "user_id": "u", "api_key_id": None}
            )
        )
    )

    # WR-02 (19.1-REVIEW): paginated_select calls .order(...).range(s, e)
    # .execute(). Wire the same rows on the range chain so the first
    # page returns everything; paginated_select then short-circuits on
    # the partial-page signal (len(chunk) < 1000).
    range_chain = MagicMock()
    range_chain.execute.return_value = MagicMock(data=rows)
    order_chain.range.return_value = range_chain
    # C3 topic H: _load_series is now KEYSET (.eq().order().limit() for the
    # first page, .eq().gt().order().limit() after it, empty here), so the same
    # rows are served on the limit chain and the follow-up page is empty.
    order_chain.limit.return_value = range_chain
    eq_chain.gt.return_value.order.return_value.limit.return_value.execute.return_value = (
        MagicMock(data=[])
    )

    # .rpc(...).execute() — used by the sibling_kinds batch upsert path.
    sb.rpc.return_value = MagicMock(execute=MagicMock())
    return sb


def _make_metrics_result(headline_since: str | None = None) -> MetricsResult:
    """compute_all_metrics output stub — minimal shape that satisfies the
    runner's payload spread (no sibling_kinds → no batch RPC fired).
    ``headline_since`` is the FACTSHEETTRUTH chain-break annotation (D-01)."""
    return MetricsResult(
        metrics_json={
            "cumulative_return": 0.1,
            "cagr": 0.12,
            "volatility": 0.2,
            "sharpe": 1.5,
            "sortino": 2.0,
            "calmar": 1.0,
            "max_drawdown": -0.05,
            "max_drawdown_duration_days": 5,
            "six_month_return": 0.06,
            "sparkline_returns": [],
            "sparkline_drawdown": [],
            "metrics_json": {},
            "returns_series": [],
            "drawdown_series": [],
            "monthly_returns": {},
            "rolling_metrics": {},
            "return_quantiles": {},
        },
        sibling_kinds={},
        headline_since=headline_since,
    )


@pytest.mark.asyncio
async def test_csv_analytics_happy_path() -> None:
    """Test 1 — 15 rows of daily_returns + benchmark available →
    computation_status='complete', data_quality_flags.csv_source=True,
    trade_metrics/volume_metrics/exposure_metrics all None."""
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [
        {"date": "2024-01-01", "daily_return": 0.005},
        {"date": "2024-01-02", "daily_return": -0.003},
        {"date": "2024-01-03", "daily_return": 0.008},
    ] * 5  # 15 rows
    sb = _make_supabase_mock(rows)

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(pd.Series([0.001] * 15), False))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        result = await run_csv_strategy_analytics("test-strategy-uuid")

    assert result == {"status": "complete", "strategy_id": "test-strategy-uuid"}

    upsert_calls = sb.table.return_value.upsert.call_args_list
    completed = [c for c in upsert_calls if c.args[0].get("computation_status") == "complete"]
    assert len(completed) >= 1, "Expected at least one upsert with status='complete'"
    payload = completed[0].args[0]
    # Phase 164.6.6.2.2 (D-05): a success write names its curve's cumulative method.
    assert payload["data_quality_flags"] == {
        "csv_source": True,
        "cumulative_method": "geometric",
    }
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
    assert payload["computation_error"] is None


@pytest.mark.asyncio
async def test_mark_complete_stamps_computed_at_with_db_clock_literal() -> None:
    """Phase 166.5 (D-01, D-02, R-01) - the runner's success write names
    ``computed_at`` with the literal ``"now"``, and no other write of the run does.

    WHY the key must be present: once the status bridge stops stamping the date
    (plan 02), a success payload that omits it leaves ``computed_at`` at the last
    compute forever, so every freshness reader (chip, factsheet cache key, PDF
    ETag) would report a finished recompute as stale.

    WHY the value must be the string ``"now"`` and nothing else: Postgres reads
    that special timestamptz input as the transaction start on the DATABASE
    clock, which is what the bridge's cross-transaction comparisons use. A Python
    ``datetime`` or isoformat string is the Python clock D-02 forbids.

    WHY no other write may carry it: the ``computing`` entry write (and any
    flag/failure write) is not a finished compute; a stamp there would look fresh
    over a failure, and 166.3.1's hold trigger would silently discard it anyway.
    """
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [
        {"date": "2024-01-01", "daily_return": 0.005},
        {"date": "2024-01-02", "daily_return": -0.003},
        {"date": "2024-01-03", "daily_return": 0.008},
    ] * 5  # 15 rows
    sb = _make_supabase_mock(rows)

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(pd.Series([0.001] * 15), False))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("test-strategy-uuid")

    payloads = [c.args[0] for c in sb.table.return_value.upsert.call_args_list]
    finishes = [
        p for p in payloads
        if p.get("computation_status") in ("complete", "complete_with_warnings")
    ]
    assert len(finishes) == 1, (
        f"expected exactly one terminal-success strategy_analytics write, got {len(finishes)}"
    )
    assert finishes[0].get("computed_at") == "now", (
        "the success write must carry computed_at == 'now' (the database clock, D-02); "
        f"got {finishes[0].get('computed_at', '<missing>')!r}"
    )
    others = [p for p in payloads if p is not finishes[0]]
    assert others, "the run produced no entry write; the exclusivity half of this test is vacuous"
    stamped = [p for p in others if "computed_at" in p]
    assert not stamped, (
        "only the terminal-success write may name computed_at (D-01); "
        f"these did too: {[p.get('computation_status') for p in stamped]}"
    )


@pytest.mark.asyncio
async def test_csv_analytics_insufficient_history() -> None:
    """Test 2 — 1 row → CsvInsufficientHistory (PERMANENT, never the 500) AND a final upsert sets
    computation_status='failed' with 'Insufficient CSV history' in the
    computation_error string."""
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [{"date": "2024-01-01", "daily_return": 0.005}]  # only 1 row
    sb = _make_supabase_mock(rows)

    with patch("services.analytics_runner.get_supabase", return_value=sb):
        with pytest.raises(CsvInsufficientHistory) as exc_info:
            await run_csv_strategy_analytics("test-strategy-uuid")

    # PERMANENT: it must not be re-wrapped by the catch-all as the retried 500.
    assert exc_info.value.error_kind == "permanent"
    assert exc_info.value.message == "400: Insufficient CSV history"
    assert not isinstance(exc_info.value, CsvComputationFailed)

    upsert_calls = sb.table.return_value.upsert.call_args_list
    failed = [c for c in upsert_calls if c.args[0].get("computation_status") == "failed"]
    assert len(failed) >= 1, "Expected at least one upsert with status='failed'"
    assert "Insufficient CSV history" in failed[0].args[0]["computation_error"]
    # WR-05 (19.1-REVIEW): csv_source provenance flag must survive the
    # insufficient-history failure path so the owner UI renders the
    # "CSV upload failed" pill, not the generic "missing data" copy.
    assert failed[0].args[0].get("data_quality_flags") == {"csv_source": True}
    # SI-02 (MEDIUM-2, v1.9): a runner-owned terminal 'failed' stamp MUST clear
    # the runner-owned computation_warned marker. If a prior run left the marker
    # TRUE (complete_with_warnings), the status bridge branches (a)/(c) read the
    # marker and would RESURRECT complete_with_warnings over this genuine failure
    # (stale metrics for a failed strategy). Clearing it here lets the bridge
    # resolve 'failed'. Neuter: drop `"computation_warned": False` from the
    # source stamp → marker survives TRUE → resurrection → this assert reddens.
    assert failed[0].args[0].get("computation_warned") is False, (
        "insufficient-history 'failed' stamp must set computation_warned=False "
        "(SI-02 stale-marker resurrection guard)"
    )


@pytest.mark.asyncio
async def test_csv_analytics_benchmark_unavailable() -> None:
    """Test 3 — benchmark fetch raises → runner still completes with
    data_quality_flags={csv_source=True, benchmark_unavailable=True,
    benchmark_note=...}."""
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [
        {"date": "2024-01-01", "daily_return": 0.005},
        {"date": "2024-01-02", "daily_return": -0.003},
    ] * 5
    sb = _make_supabase_mock(rows)

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(side_effect=Exception("benchmark down"))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        result = await run_csv_strategy_analytics("test-strategy-uuid")

    assert result["status"] == "complete"
    upsert_calls = sb.table.return_value.upsert.call_args_list
    completed = [c for c in upsert_calls if c.args[0].get("computation_status") == "complete"]
    flags = completed[0].args[0]["data_quality_flags"]
    assert flags.get("csv_source") is True
    assert flags.get("benchmark_unavailable") is True
    assert "benchmark_note" in flags


@pytest.mark.asyncio
async def test_mark_unrecoverable_preserves_pre_stamped_guard_flags() -> None:
    """mig 20260707120000 — a transient CSV-run failure must NOT wipe the
    NAV_TWR_GUARD_KEYS that derive_broker_dailies pre-stamped. Pre-fix,
    _mark_unrecoverable wrote {csv_source:True} WHOLESALE, so the failed_retry's
    attempt 2 saw no guard flags → _warned=False → a clean 'complete' over a
    guard-refused series (the exact laundering class the migration kills). The
    failed stamp must READ-MODIFY-WRITE so the retry re-derives
    complete_with_warnings."""
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [
        {"date": "2024-01-01", "daily_return": 0.005},
        {"date": "2024-01-02", "daily_return": -0.003},
    ] * 5  # 10 rows — past the insufficient-history gate
    sb = _make_supabase_mock(rows)
    # derive_broker_dailies already pre-stamped a NAV guard onto the row; both
    # _read_existing_flags (success path) and _mark_unrecoverable (failure path)
    # read it via .select(...).eq(...).maybe_single().execute().
    sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value = MagicMock(
        execute=MagicMock(
            return_value=MagicMock(
                data={
                    "data_quality_flags": {
                        "negative_nav_guard": True,
                        "csv_source": True,
                    }
                }
            )
        )
    )

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(pd.Series([0.001] * 10), False))), \
         patch("services.basis_series.compute_all_metrics",
               side_effect=RuntimeError("transient blip mid-compute")):
        with pytest.raises(CsvComputationFailed) as exc_info:
            await run_csv_strategy_analytics("test-strategy-uuid")

    assert exc_info.value.error_kind == "unknown"
    assert exc_info.value.message == "500: CSV analytics computation failed"

    upsert_calls = sb.table.return_value.upsert.call_args_list
    failed = [c for c in upsert_calls if c.args[0].get("computation_status") == "failed"]
    assert len(failed) >= 1, "Expected the unrecoverable-failure stamp"
    flags = failed[0].args[0]["data_quality_flags"]
    # The pre-stamped NAV guard SURVIVES the failure stamp (pre-fix: wiped).
    assert flags.get("negative_nav_guard") is True, (
        "the NAV guard pre-stamp must survive so the failed_retry re-derives "
        "complete_with_warnings; pre-fix the wholesale write laundered it"
    )
    assert flags.get("csv_source") is True
    # SI-02 (MEDIUM-2): the unrecoverable 'failed' stamp clears the runner-owned
    # marker so the bridge cannot resurrect complete_with_warnings.
    assert failed[0].args[0].get("computation_warned") is False, (
        "_mark_unrecoverable 'failed' stamp must set computation_warned=False "
        "(SI-02 stale-marker resurrection guard)"
    )


@pytest.mark.asyncio
async def test_mark_unrecoverable_logs_warning_before_reraise(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Test 4 — PR #273 / T-19.1-03 mitigation. When compute_all_metrics
    raises AND the failure-path _mark_unrecoverable upsert ALSO raises
    (simulating DB unreachable), the runner must log a logger.warning
    referencing strategy_id and the inner exception BEFORE re-raising
    the outer CsvComputationFailed (the 500). Without this log evidence, a stuck
    'computing' row leaves operators blind.
    """
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [
        {"date": "2024-01-01", "daily_return": 0.005},
        {"date": "2024-01-02", "daily_return": -0.003},
    ] * 5
    sb = _make_supabase_mock(rows)

    # WR-06 (19.1-REVIEW): route side-effects by the named callable
    # being dispatched, NOT by call-counter position. Counter-based
    # routing silently broke whenever the runner gained a new db_execute
    # call (e.g. the WR-01 strategy-existence probe) — the third call
    # would no longer be _mark_unrecoverable and the warning under test
    # would no longer fire. Naming the callable lets the test detect the
    # specific failing path regardless of how many db_execute calls
    # surround it.

    async def _side_effect_db_execute(fn):
        name = getattr(fn, "__name__", "")
        if name == "_load_series":
            # WR-02: _load_series now returns the rows list directly
            # (paginated_select contract), not a Supabase response wrapper.
            return rows
        if name == "_mark_unrecoverable":
            # Simulate DB unreachable on the failure-marker write — this
            # is the exact path PR #273's warning protects.
            raise RuntimeError("DB unreachable during mark_unrecoverable")
        # All other db_execute calls (strategy-existence probe,
        # _mark_computing, future helpers) succeed with a benign
        # response object whose .data is a truthy list.
        return MagicMock(data=[{"id": "test-strategy-uuid"}])

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.db_execute",
               side_effect=_side_effect_db_execute), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               side_effect=RuntimeError("compute_all_metrics blew up")):
        caplog.set_level(logging.WARNING, logger="quantalyze.analytics.runner")
        with pytest.raises(CsvComputationFailed) as exc_info:
            await run_csv_strategy_analytics("test-strategy-uuid")

    # Outer 500 must still re-raise.
    assert exc_info.value.error_kind == "unknown"
    assert exc_info.value.message == "500: CSV analytics computation failed"

    # PR #273 regression assertion — the warning must fire before re-raise.
    warning_records = [
        r for r in caplog.records
        if r.levelno == logging.WARNING
        and "could not mark strategy" in r.getMessage()
    ]
    assert len(warning_records) == 1, (
        f"Expected exactly one 'could not mark strategy ... unrecoverable' "
        f"warning, got {len(warning_records)}. Records: "
        f"{[r.getMessage() for r in caplog.records]}"
    )
    msg = warning_records[0].getMessage()
    assert "test-strategy-uuid" in msg, (
        f"warning must reference strategy_id, got: {msg!r}"
    )
    assert "DB unreachable during mark_unrecoverable" in msg, (
        f"warning must reference the inner mark_unrecoverable exception, "
        f"got: {msg!r}"
    )


@pytest.mark.asyncio
async def test_csv_analytics_unrecoverable_stamps_csv_source_flag() -> None:
    """WR-05 (19.1-REVIEW). When the runner hits the catch-all
    exception path (compute_all_metrics raises) and successfully writes
    the _mark_unrecoverable row, the persisted row must carry
    data_quality_flags={'csv_source': True} so downstream consumers can
    still render the "CSV upload failed" provenance pill. Without the
    flag the owner UI falls back to generic "missing data" copy and
    the user loses the signal that this strategy came from a CSV
    upload (not an exchange-backed sync) in the first place.
    """
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [
        {"date": "2024-01-01", "daily_return": 0.005},
        {"date": "2024-01-02", "daily_return": -0.003},
    ] * 5
    sb = _make_supabase_mock(rows)

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               side_effect=RuntimeError("compute_all_metrics blew up")):
        with pytest.raises(CsvComputationFailed) as exc_info:
            await run_csv_strategy_analytics("test-strategy-uuid")

    assert exc_info.value.error_kind == "unknown"
    assert exc_info.value.message == "500: CSV analytics computation failed"

    upsert_calls = sb.table.return_value.upsert.call_args_list
    failed = [c for c in upsert_calls if c.args[0].get("computation_status") == "failed"]
    assert len(failed) >= 1, (
        "Expected at least one failed upsert from _mark_unrecoverable"
    )
    # The LAST failed upsert is the _mark_unrecoverable write (there
    # is no insufficient-history write on this path).
    payload = failed[-1].args[0]
    assert payload.get("data_quality_flags") == {"csv_source": True}, (
        f"_mark_unrecoverable must stamp csv_source=True; got: "
        f"{payload.get('data_quality_flags')!r}"
    )
    assert payload["computation_error"] == "CSV analytics computation failed."
    # SI-02 (MEDIUM-2): the unrecoverable 'failed' stamp clears the marker.
    assert payload.get("computation_warned") is False, (
        "_mark_unrecoverable 'failed' stamp must set computation_warned=False "
        "(SI-02 stale-marker resurrection guard)"
    )


@pytest.mark.asyncio
async def test_csv_analytics_paginated_truncation_writes_specific_error() -> None:
    """WR-03 (19.1-REVIEW). When paginated_select raises
    PaginatedSelectTruncated during _load_series, the runner must:
      1. Persist a specific computation_error mentioning the row cap —
         and NOT the truncation hint. Phase 164.2 made this sentence
         durable (the bridge no longer overwrites a stamped sentence),
         so it renders to the account holder; `hint` is a log-triage
         string that on this path is "csv_daily_returns strategy_id=
         <uuid>", i.e. an internal table name and a raw id. It stays on
         the runner's logger.error (the operator channel).
      2. Stamp data_quality_flags.csv_source=True so the provenance
         pill survives the failure (mirrors WR-05).
      3. Re-raise the typed exception so the worker dispatcher's
         classify_exception can tag it as permanent (no retry on a
         data-shape fault), rather than downgrading it to the catch-
         all "CSV analytics computation failed." 500 → indefinite retry.
    """
    from services.analytics_runner import (
        PaginatedSelectTruncated,
        run_csv_strategy_analytics,
    )

    sb = MagicMock()
    table = MagicMock()
    sb.table.return_value = table
    table.upsert.return_value = MagicMock(execute=MagicMock())
    # Strategy probe must succeed so we reach _load_series.
    select_chain = MagicMock()
    eq_chain = MagicMock()
    eq_chain.single.return_value.execute.return_value = MagicMock(
        data={"id": "trunc-strategy-uuid", "user_id": "u"}
    )
    select_chain.eq.return_value = eq_chain
    table.select.return_value = select_chain

    trunc = PaginatedSelectTruncated(
        page_count=1000, page_size=1000,
        hint="csv_daily_returns strategy_id=trunc-strategy-uuid",
    )

    async def _side_effect_db_execute(fn):
        name = getattr(fn, "__name__", "")
        if name == "_load_series":
            raise trunc
        # All other callables (strategy probe lambda, _mark_computing,
        # _mark_truncated) run for real against the supabase mock so
        # we can assert on the resulting upsert.
        return fn()

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.db_execute",
               side_effect=_side_effect_db_execute):
        with pytest.raises(PaginatedSelectTruncated):
            await run_csv_strategy_analytics("trunc-strategy-uuid")

    # _mark_truncated must have written a failed row with a specific
    # error mentioning the row cap + provenance flag.
    failed = [
        c for c in table.upsert.call_args_list
        if c.args[0].get("computation_status") == "failed"
    ]
    assert len(failed) == 1, (
        f"Expected exactly one failed upsert from _mark_truncated, "
        f"got {len(failed)}"
    )
    payload = failed[0].args[0]
    assert "1,000,000" in payload["computation_error"] or "1000000" in payload["computation_error"], (
        f"computation_error must cite the row cap; got: "
        f"{payload['computation_error']!r}"
    )
    assert "csv_daily_returns" not in payload["computation_error"], (
        "the user-visible sentence must not name an internal table; the "
        f"truncation hint belongs on the log line. Got: "
        f"{payload['computation_error']!r}"
    )
    assert "trunc-strategy-uuid" not in payload["computation_error"], (
        "the user-visible sentence must not carry a raw strategy id. Got: "
        f"{payload['computation_error']!r}"
    )
    assert payload["data_quality_flags"] == {"csv_source": True}, (
        f"WR-05 provenance flag must survive truncation; got: "
        f"{payload.get('data_quality_flags')!r}"
    )
    # SI-02 (MEDIUM-2): the truncation 'failed' stamp clears the marker.
    assert payload.get("computation_warned") is False, (
        "_mark_truncated 'failed' stamp must set computation_warned=False "
        "(SI-02 stale-marker resurrection guard)"
    )


@pytest.mark.asyncio
async def test_csv_analytics_missing_strategy_raises_404() -> None:
    """Test 6 — WR-01 (19.1-REVIEW). A strategy_id that does not exist in
    the `strategies` table must raise CsvStrategyNotFound (was HTTP 404) BEFORE the
    runner touches strategy_analytics. Without this probe, a deleted-
    between-enqueue-and-dispatch race would land a spurious
    strategy_analytics row and then fail with a misleading
    "Insufficient CSV history" 400.
    """
    from services.analytics_runner import run_csv_strategy_analytics

    sb = MagicMock()
    table = MagicMock()
    sb.table.return_value = table

    # Strategy probe path: .table("strategies").select(...).eq(...).single().execute()
    # returns data=None to simulate a missing strategy.
    select_chain = MagicMock()
    eq_chain = MagicMock()
    single_chain = MagicMock()
    single_chain.execute.return_value = MagicMock(data=None)
    eq_chain.single.return_value = single_chain
    select_chain.eq.return_value = eq_chain
    table.select.return_value = select_chain
    # Upsert chain — should never fire on the 404 path, but configure
    # it so an accidental call doesn't AttributeError and mask the bug.
    table.upsert.return_value = MagicMock(execute=MagicMock())

    with patch("services.analytics_runner.get_supabase", return_value=sb):
        with pytest.raises(CsvStrategyNotFound) as exc_info:
            await run_csv_strategy_analytics("deleted-strategy-uuid")

    # Phase 215 SC-4: a worker domain exception, not an HTTP one. `unknown` = retried,
    # and the message keeps the legacy "404:" prefix so the persisted text is unchanged.
    assert exc_info.value.error_kind == "unknown"
    assert exc_info.value.message == "404: Strategy not found"
    # Spurious strategy_analytics upsert must NOT have been written —
    # the probe gates the entire pipeline.
    upsert_calls = table.upsert.call_args_list
    assert len(upsert_calls) == 0, (
        f"Missing strategy must not trigger any strategy_analytics upsert; "
        f"got {len(upsert_calls)} call(s)"
    )


@pytest.mark.asyncio
async def test_csv_analytics_sparse_calendar_completes() -> None:
    """Test 5 — 60 weekday-only rows skipping weekends complete without
    raising. compute_all_metrics is mocked because we are pinning the
    runner's gappy-series handling, not the underlying math."""
    from services.analytics_runner import run_csv_strategy_analytics

    # 60 weekdays (Mon-Fri), starting Mon 2024-01-01.
    dates = pd.bdate_range("2024-01-01", periods=60).strftime("%Y-%m-%d").tolist()
    rows = [
        {"date": d, "daily_return": (0.001 if i % 2 == 0 else -0.002)}
        for i, d in enumerate(dates)
    ]
    sb = _make_supabase_mock(rows)

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(pd.Series([0.0005] * 60), False))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        result = await run_csv_strategy_analytics("test-strategy-uuid")

    assert result["status"] == "complete"
    upsert_calls = sb.table.return_value.upsert.call_args_list
    completed = [c for c in upsert_calls if c.args[0].get("computation_status") == "complete"]
    assert len(completed) >= 1, "Sparse-calendar series must complete cleanly"


# ---------------------------------------------------------------------------
# Phase 74 Wave 0 — NaN-tolerance characterization of the two downstream sinks
# ---------------------------------------------------------------------------
# RESEARCH A1 / Pitfall 3: the flow-aware core (nav_twr.chain_linked_twr) emits
# np.nan on a guarded day (estimated_start<=0 -> negative_nav_guard, dust,
# flow-dominated) instead of silently substituting a floor. Before 74-02 flips
# the shared path, we must KNOW whether a returns Series carrying leading AND
# interior NaN survives each downstream sink WITHOUT crashing and WITHOUT
# fabricating a magnitude. This test pins TODAY's behavior of sink (a) — the
# analytics_runner path (compute_all_metrics + compute_period_returns). The
# sink (b) finding (the csv_daily_returns float(val) upsert) is asserted at the
# JSON-transport boundary below. Both findings are written into 74-01-SUMMARY.md
# as the authoritative input to plans 74-03 and 74-04.
class TestNaNReturnsDownstreamTolerance:
    """Characterization pins for a guarded-day NaN-bearing returns Series.

    Sink (a) — compute_all_metrics / compute_period_returns: TOLERATES.
        NaN days are honestly EXCLUDED from the headline scalars (DQ-03 §6.2:
        the cumulative_return compounds the post-last-interior-break suffix;
        skipna .prod() for the MTD/YTD window KPIs) and treated as 0.0 for
        chart-only equity (fillna(0)); a NaN LAST day nulls return_24h via
        _safe_float. len() counts NaN entries so the `len(returns) < 2` guard is
        not tripped by guarded days. No fabricated magnitude is ever produced.

    Sink (b) — csv_daily_returns `float(val)` upsert (job_worker.py:2068/2078):
        NEEDS-A-GUARD. The column is DOUBLE PRECISION (stores NaN fine), but the
        postgrest-py/httpx JSON serializer raises on a non-finite float BEFORE
        the request is sent, so a guarded-day NaN CRASHES the upsert fail-loud
        rather than persisting silently. Guard: skip NaN rows in the upsert
        list-comprehension at job_worker.py:2062-2082 (a guarded day has no
        interpretable return -> it is ABSENT, not stored). Localizable there.
    """

    @staticmethod
    def _nan_bearing_returns() -> pd.Series:
        """A 24/7 daily float Series in the exact shape the flow-aware core
        emits for an estimated_start<=0 account: a LEADING guarded day (NaN),
        an INTERIOR guarded day (NaN), and real returns on the rest."""
        import numpy as np

        idx = pd.date_range("2026-01-01", periods=6, freq="D")
        vals = [np.nan, 0.01, np.nan, -0.02, 0.03, 0.015]
        return pd.Series(vals, index=idx, name="returns").astype("float64")

    def test_nan_returns_downstream_tolerance(self) -> None:
        """Sink (a): compute_all_metrics + compute_period_returns TOLERATE a
        leading+interior NaN series — no crash, and the NaN days are dropped/
        zeroed honestly (never surfaced as a fabricated number)."""
        import numpy as np

        from services.metrics import compute_all_metrics, _safe_float
        from services.portfolio_metrics import compute_period_returns

        returns = self._nan_bearing_returns()

        # --- compute_all_metrics: does NOT crash despite 2 NaN days. ---
        # (len counts NaN entries, so the `len(returns) < 2` precondition is
        #  satisfied by the 6-row series even though only 4 days are real.)
        result = compute_all_metrics(returns)

        # DQ-03 (§6.2): the headline cumulative_return no longer BRIDGES an
        # interior break — it compounds ONLY the maximal contiguous suffix after
        # the LAST interior NaN (index 2 here), proving NaN is honestly excluded
        # (never coerced to 0.0, never propagated as a NaN headline). The leading
        # NaN (index 0) is not an interior break; the suffix is [index 3..5].
        expected_headline = float((1.0 + returns.iloc[3:]).prod() - 1.0)
        assert result["cumulative_return"] == pytest.approx(expected_headline, rel=1e-12)
        assert np.isfinite(result["cumulative_return"]), (
            "headline cumulative_return must be finite (NaN days dropped, not "
            "propagated) — a NaN scalar would render as an invalid factsheet KPI"
        )

        # --- compute_period_returns: NaN days skipped, not fabricated. ---
        # MTD/YTD are WINDOW KPIs (portfolio_metrics.compute_period_returns), out
        # of §6's headline-chain scope: they compound via skipna .prod() over the
        # whole window (the dropna-bridge), unchanged by DQ-03. So they equal the
        # dropna cumulative for this single-month/single-year window.
        expected_bridge = float((1.0 + returns.dropna()).prod() - 1.0)
        periods = compute_period_returns(returns)
        assert periods["return_mtd"] == pytest.approx(expected_bridge, rel=1e-12)
        assert periods["return_ytd"] == pytest.approx(expected_bridge, rel=1e-12)
        # Last day is real (0.015) -> return_24h is that value, unmodified.
        assert periods["return_24h"] == pytest.approx(0.015, rel=1e-12)

        # A guarded LAST day nulls return_24h honestly (None), never a fabricated
        # number: _safe_float(nan) -> None is the honest "no interpretable value".
        last_nan = returns.copy()
        last_nan.iloc[-1] = np.nan
        assert compute_period_returns(last_nan)["return_24h"] is None
        assert _safe_float(float("nan")) is None

    def test_nan_return_upsert_serialization_fails_loud(self) -> None:
        """Sink (b): the csv_daily_returns `float(val)` upsert. The column is
        DOUBLE PRECISION (stores NaN), but the postgrest-py/httpx JSON encoder
        rejects a non-finite float BEFORE the request leaves the process — so a
        guarded-day NaN would CRASH the upsert fail-loud, not persist silently.

        This pins WHY 74-02/74-03 must skip NaN rows in the upsert
        list-comprehension (job_worker.py:2062-2082): the current path cannot
        even transmit a NaN daily_return, and a persisted NaN would be a
        fabricated magnitude for any naive reader of csv_daily_returns."""
        import httpx
        import numpy as np

        # `float(val)` on a numpy NaN does NOT crash at the Python conversion —
        # the failure is downstream at JSON encode (the exact upsert payload).
        val = np.float64(np.nan)
        assert isinstance(float(val), float)  # no crash at job_worker.py:2068

        # The upsert payload shape (one row of the list-comprehension). httpx is
        # the transport postgrest-py 2.31.0 uses; it raises on non-finite floats.
        row_payload = {"strategy_id": "x", "date": "2026-01-01", "daily_return": float(val)}
        with pytest.raises(ValueError, match="not JSON compliant"):
            httpx.Request("POST", "http://csv-daily-returns.local", json=[row_payload])


# ---------------------------------------------------------------------------
# Phase 74 Plan 04 — estimated_start<=0 account renders honest end-to-end
# ---------------------------------------------------------------------------
def _nan_account_day(days_before_now: int) -> str:
    """The UTC calendar day ``days_before_now`` days before the live clock (ISO)."""
    from datetime import datetime, timedelta, timezone

    return (datetime.now(timezone.utc) - timedelta(days=days_before_now)).date().isoformat()


class TestNaNAccountHonestEndToEnd:
    """The full honest chain for an estimated_start<=0 broker account:

      combine_realized_and_funding emits guarded-day NaN (the flow-aware core's
      negative_nav_guard) -> the broker upsert (job_worker.py) SKIPS those days
      so csv_daily_returns holds only the finite real days (guarded days ABSENT,
      never a fabricated 0.0, never a crash at the httpx JSON encoder) ->
      run_csv_strategy_analytics computes a FINITE factsheet on the surviving
      days and completes without raising.

    This is truth #3: an estimated_start<=0 account is honest end-to-end — no
    fabricated magnitude, no exception — across the broker + CSV analytics path.

    NOTE on status: the broker->CSV path stamps `complete` (with csv_source),
    NOT `complete_with_warnings`. The NAV-denominator guard keys the honest core
    carries on the meta are surfaced as complete_with_warnings only on the
    run_strategy_analytics (stored-trades) callsite wired in 74-03; the CSV job
    (run_csv_strategy_analytics) re-reads csv_daily_returns and has no access to
    the guard meta, and its _mark_complete overwrites data_quality_flags with
    {csv_source: True}. Carrying the guard flag through the CSV job would require
    modifying analytics_runner.py (explicitly out of this plan's scope). The
    honesty this plan guarantees for the CSV path is the absence of any
    fabricated magnitude and the absence of a crash — asserted below.
    """

    @staticmethod
    def _nan_bearing_returns() -> "pd.Series":
        """estimated_start<=0 shape: leading + interior guarded-day NaN, real
        returns on the rest."""
        import numpy as np

        # Phase 274: the days (12..7 days back, relative to the live clock) moved inside the Binance
        # income reach; this key is a Binance key. CORRECTED 2026-12-10 (274 gap closure): the flow
        # bound named here before was reversed. The days stay inside 85 days back because this runs the
        # Binance derive, and the derive's write floor (``_binance_write_floor_day``, the income walk's
        # first day) drops older days from its writes.
        idx = pd.DatetimeIndex([_nan_account_day(back) for back in (12, 11, 10, 9, 8, 7)])
        return pd.Series(
            [np.nan, 0.012, np.nan, -0.008, 0.021, 0.004],
            index=idx, dtype="float64",
        )

    async def _run_broker_path(self) -> list[dict]:
        """Stage 1 — run the REAL broker handler and capture the exact
        csv_daily_returns rows it persists for an estimated_start<=0 account."""
        from services.job_worker import (
            DispatchOutcome,
            run_derive_broker_dailies_job,
        )

        capture: dict = {"upserts": [], "rpc_calls": []}
        ctx = MagicMock()
        ctx.exchange = AsyncMock()
        ctx.supabase = MagicMock()
        ctx.key_row = {"id": "key-e2e", "exchange": "binance", "user_id": "user-1"}
        ctx.strategy_row = {"id": "strat-e2e", "user_id": "user-1"}

        def _table(name: str) -> MagicMock:
            tbl = MagicMock()

            def _upsert(payload: object, **kw: object) -> MagicMock:
                capture["upserts"].append((name, payload, kw.get("on_conflict")))
                stub = MagicMock()
                stub.execute.return_value = MagicMock(data=1)
                return stub

            tbl.upsert.side_effect = _upsert
            return tbl

        ctx.supabase.table.side_effect = _table

        def _rpc(name: str, payload: dict) -> MagicMock:
            capture["rpc_calls"].append((name, payload))
            stub = MagicMock()
            stub.execute.return_value = MagicMock(data=1)
            return stub

        ctx.supabase.rpc.side_effect = _rpc

        combine = MagicMock(
            return_value=(
                self._nan_bearing_returns(),
                {
                    "used_heuristic_capital": False,
                    "negative_nav_guard": True,
                    # MT5-12: the derive persist seam refuses a series whose meta
                    # lacks a recognised verdict, so this ccxt stand-in carries the
                    # one combine_realized_and_funding really stamps.
                    "series_completeness": "fill_derived_unproven",
                },
            )
        )
        job = {"id": "j", "kind": "derive_broker_dailies", "strategy_id": "strat-e2e"}

        with patch(
            "services.job_worker._exchange_preflight",
            new=AsyncMock(return_value=ctx),
        ), patch(
            "services.job_worker.fetch_all_trades", new=AsyncMock(return_value=[])
        ), patch(
            "services.job_worker.aclose_exchange", new=AsyncMock()
        ), patch(
            "services.exchange.fetch_account_equity_usd",
            new=AsyncMock(return_value=(10000.0, False)),
        ), patch(
            "services.funding_fetch.fetch_funding_binance",
            new=AsyncMock(return_value=[]),
        ), patch(
            "services.broker_dailies.combine_realized_and_funding", new=combine
        ), patch(
            "services.job_worker.db_execute",
            new=AsyncMock(side_effect=lambda fn: fn()),
        ):
            result = await run_derive_broker_dailies_job(job)

        assert result.outcome == DispatchOutcome.DONE
        csv_upserts = [u for u in capture["upserts"] if u[0] == "csv_daily_returns"]
        assert len(csv_upserts) == 1
        return csv_upserts[0][1]  # the rows payload

    @pytest.mark.asyncio
    async def test_nan_account_honest_end_to_end(self) -> None:
        import httpx
        import numpy as np

        from services.analytics_runner import run_csv_strategy_analytics

        # Stage 1 — broker path: guarded days ABSENT, only finite days persisted.
        rows = await self._run_broker_path()
        assert [r["date"] for r in rows] == [
            _nan_account_day(back) for back in (11, 9, 8, 7)
        ], f"guarded-day NaN rows must be absent from csv_daily_returns; got {rows!r}"
        for r in rows:
            assert np.isfinite(r["daily_return"])
        # The persisted payload survives the real httpx JSON encoder that rejects
        # non-finite floats — the 74-01 sink-(b) crash cannot occur.
        httpx.Request("POST", "http://csv-daily-returns.local", json=rows)

        # Stage 2 — CSV analytics runs the REAL compute_all_metrics on the
        # surviving finite days and renders a FINITE factsheet, no exception.
        sb = _make_supabase_mock(rows)
        with patch("services.analytics_runner.get_supabase", return_value=sb), \
             patch("services.analytics_runner.get_benchmark_returns",
                   new=AsyncMock(return_value=(None, True))):
            result = await run_csv_strategy_analytics("strat-e2e")

        assert result["status"] == "complete"

        upsert_calls = sb.table.return_value.upsert.call_args_list
        completed = [
            c for c in upsert_calls
            if c.args[0].get("computation_status") == "complete"
        ]
        assert len(completed) == 1, "estimated_start<=0 account must complete cleanly"
        payload = completed[0].args[0]
        # No fabricated / non-finite magnitude reaches the factsheet KPIs.
        for key in ("cumulative_return", "cagr", "volatility", "max_drawdown"):
            assert np.isfinite(payload[key]), (
                f"{key} must be finite — a guarded day must never surface as a "
                f"fabricated or NaN magnitude; got {payload[key]!r}"
            )
        assert payload["data_quality_flags"]["csv_source"] is True


# ---------------------------------------------------------------------------
# MEDIUM-1 (v1.9, DQ-03) — broker-sourced series reinstate the interior-break
# NaN at the CSV persistence boundary so the headline does NOT bridge the break.
# ---------------------------------------------------------------------------
# Root cause: a guarded interior day (flow-dominated / negative-NAV / dust) is
# np.nan and SKIPPED at the csv_daily_returns write (74-04 NaN policy), so it is
# ABSENT from the stored rows. For a BROKER-sourced series (derive_broker_dailies
# gap-fills to a DENSE daily calendar BEFORE the NaN-skip), an in-span missing
# calendar date can ONLY be a refused/guarded day. If the loader rebuilds the
# series verbatim from the stored (sparse) rows, cumulative_twr_segmented finds no
# NaN and compounds ACROSS the break — the exact bridging DQ-03 forbids. The fix
# reindexes a broker-sourced series to its dense [min,max] span and REINSTATES NaN
# on in-span missing dates before compute_all_metrics, so the segmenter sees the
# break and computes the suffix-only headline.
#
# Distinguisher (gated OFF for genuinely-sparse user CSVs): strategies.api_key_id.
# derive_broker_dailies gates its ENTIRE broker path on api_key_id IS NOT NULL
# (services/job_worker.py:_load_strategy_and_key); a user CSV upload has
# api_key_id IS NULL (the wizard "CSV branch"). A user CSV's missing date is
# legitimately absent (weekend / non-trading day), so it must NOT be NaN-filled.
#
# Neuter: skip the reinstatement (drop the broker reindex at the load boundary)
# → the loaded broker series has no interior NaN → cumulative_twr_segmented
# BRIDGES the break → the broker assert below reddens.


def _make_broker_supabase_mock(
    daily_rows: list[dict],
    *,
    api_key_id: str | None,
    returns_denominator_config: object | None = None,
    existing_flags: dict | None = None,
    asset_class: str | None = None,
) -> MagicMock:
    """Supabase mock whose strategy-existence probe returns a REAL strategy row
    with the given api_key_id (broker when non-None), and whose csv_daily_returns
    load (paginated_select) returns daily_rows. strategy_analytics reads/writes
    are inert. ``returns_denominator_config`` (when not None) is placed on the
    strategy row (the allocated-capital override); ``existing_flags`` seeds the
    _read_existing_flags probe (default empty)."""
    sb = MagicMock()
    # Memoize per-name table mocks so upsert/read call history accumulates on ONE
    # stable mock per table (the runner calls supabase.table("strategy_analytics")
    # many times; a fresh mock per call would scatter the upserts and hide them).
    _tables: dict[str, MagicMock] = {}

    def _table(name: str) -> MagicMock:
        if name in _tables:
            return _tables[name]
        tbl = MagicMock()
        _tables[name] = tbl
        if name == "strategies":
            row = {"id": "s", "user_id": "u", "api_key_id": api_key_id,
                   "asset_class": asset_class}
            if returns_denominator_config is not None:
                row["returns_denominator_config"] = returns_denominator_config
            # .select(...).eq(...).single().execute() → real dict.
            single_exec = MagicMock(return_value=MagicMock(data=row))
            tbl.select.return_value.eq.return_value.single.return_value.execute = (
                single_exec
            )
        elif name == "csv_daily_returns":
            # paginated_select: .select(...).eq(...).order(...).range(s,e).execute().
            eq_chain = tbl.select.return_value.eq.return_value
            order_chain = eq_chain.order.return_value
            order_chain.range.return_value.execute.return_value = MagicMock(
                data=daily_rows
            )
            # C3 topic H: keyset series load (first page, then an empty page).
            order_chain.limit.return_value.execute.return_value = MagicMock(
                data=daily_rows
            )
            eq_chain.gt.return_value.order.return_value.limit.return_value.execute.return_value = (
                MagicMock(data=[])
            )
            order_chain.execute.return_value = MagicMock(data=daily_rows)
        elif name == "strategy_analytics":
            # _read_existing_flags: .select(...).eq(...).maybe_single().execute().
            tbl.select.return_value.eq.return_value.maybe_single.return_value.execute = (
                MagicMock(return_value=MagicMock(
                    data={"data_quality_flags": existing_flags or {}}
                ))
            )
            tbl.upsert.return_value = MagicMock(execute=MagicMock())
        else:
            tbl.upsert.return_value = MagicMock(execute=MagicMock())
        return tbl

    sb.table.side_effect = _table
    sb.rpc.return_value = MagicMock(execute=MagicMock())
    return sb


# A broker series that WAS dense [01..05] but whose interior day 03 was a guarded
# NaN → SKIPPED at write → ABSENT from the stored rows. Suffix after the break =
# {04, 05}. Bridged (buggy) product ≠ suffix-only product, so the two are
# distinguishable in the headline.
_BROKER_ROWS_GUARDED_INTERIOR = [
    {"date": "2024-01-01", "daily_return": 0.10},
    {"date": "2024-01-02", "daily_return": 0.10},
    # 2024-01-03 ABSENT — the guarded/NaN interior day.
    {"date": "2024-01-04", "daily_return": 0.20},
    {"date": "2024-01-05", "daily_return": 0.20},
]


@pytest.mark.asyncio
async def test_broker_series_reinstates_interior_nan_suffix_only_headline() -> None:
    """MEDIUM-1: a BROKER-sourced series (api_key_id set) whose interior guarded
    day is absent from csv_daily_returns must have the NaN REINSTATED at load so
    the headline compounds ONLY the post-break suffix (not the bridged product)
    and cumulative_twr_segmented raises twr_chain_broken."""
    import numpy as np
    from services.analytics_runner import run_csv_strategy_analytics
    from services.nav_twr import (
        _last_interior_break_suffix,
        cumulative_twr_segmented,
    )

    captured: dict[str, pd.Series] = {}

    def _spy_compute(returns: pd.Series, benchmark_rets=None, *a, **k):  # type: ignore[no-untyped-def]
        captured["returns"] = returns
        return _make_metrics_result()

    sb = _make_broker_supabase_mock(
        _BROKER_ROWS_GUARDED_INTERIOR, api_key_id="key-123"
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               side_effect=_spy_compute):
        await run_csv_strategy_analytics("broker-strategy-uuid")

    series = captured["returns"]
    # (1) The interior guarded day is REINSTATED as NaN on the dense calendar.
    ts_03 = pd.Timestamp("2024-01-03")
    assert ts_03 in series.index, (
        "broker load must reindex to the dense [min,max] calendar so the absent "
        f"guarded day is present; got index {list(series.index)!r}"
    )
    assert bool(np.isnan(series.loc[ts_03])), (
        "the in-span missing broker date must be reinstated as NaN (the guard), "
        f"got {series.loc[ts_03]!r}"
    )
    assert int(series.notna().sum()) == 4 and int(series.isna().sum()) == 1

    # (2) The headline compounds ONLY the suffix {04,05}, NOT the bridged product.
    value, flags = cumulative_twr_segmented(series)
    suffix_only = (1.20 * 1.20) - 1.0            # 0.44
    bridged = (1.10 * 1.10 * 1.20 * 1.20) - 1.0  # 0.7424
    assert value == pytest.approx(suffix_only), (
        f"headline must be suffix-only {suffix_only}, not the bridged {bridged}; "
        f"got {value}"
    )
    assert value != pytest.approx(bridged)
    # (3) The chain-break flag is raised by the segmenter.
    assert flags.get("twr_chain_broken") is True, (
        "an interior break must raise twr_chain_broken"
    )
    # (4) The CAGR window is the same suffix (2 days), not the full span.
    cagr_idx = _last_interior_break_suffix(series).index
    assert list(cagr_idx) == [pd.Timestamp("2024-01-04"), pd.Timestamp("2024-01-05")]


@pytest.mark.asyncio
async def test_user_csv_sparse_day_not_nan_filled() -> None:
    """MEDIUM-1 contrast: a USER-uploaded sparse CSV (api_key_id IS NULL) whose
    interior date is genuinely absent must NOT be NaN-filled — the missing day is
    legitimately absent (weekend / non-trading), so the loaded series stays sparse
    and the headline compounds every stored day (no fabricated break)."""
    import numpy as np
    from services.analytics_runner import run_csv_strategy_analytics
    from services.nav_twr import cumulative_twr_segmented

    captured: dict[str, pd.Series] = {}

    def _spy_compute(returns: pd.Series, benchmark_rets=None, *a, **k):  # type: ignore[no-untyped-def]
        captured["returns"] = returns
        return _make_metrics_result()

    # Same rows, but api_key_id=None → user CSV: 2024-01-03 is legitimately absent.
    sb = _make_broker_supabase_mock(
        _BROKER_ROWS_GUARDED_INTERIOR, api_key_id=None
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               side_effect=_spy_compute):
        await run_csv_strategy_analytics("user-csv-strategy-uuid")

    series = captured["returns"]
    # The user CSV series stays SPARSE — no dense reindex, no reinstated NaN.
    assert pd.Timestamp("2024-01-03") not in series.index, (
        "a user CSV's genuinely-absent day must NOT be reindexed in; the missing "
        f"date must stay absent; got index {list(series.index)!r}"
    )
    assert int(series.isna().sum()) == 0, (
        "a user CSV series must carry NO reinstated NaN (that would corrupt "
        "legitimate sparse data)"
    )
    assert len(series) == 4
    # No fabricated break: the headline compounds all four stored days.
    value, flags = cumulative_twr_segmented(series)
    assert value == pytest.approx((1.10 * 1.10 * 1.20 * 1.20) - 1.0)
    assert "twr_chain_broken" not in flags


# ===========================================================================
# T1 (wiring-seam) — run_csv_strategy_analytics MUST thread the strategy's
# conventions into the SHIPPED compute_all_metrics call. Existing tests patch
# compute_all_metrics with a bare return_value and never inspect call args, so a
# reverted threading would ship the old geometric/calendar/252 defaults green.
# S1 — a malformed config is PERMANENT (422/failed), never transient-retried.
# T6 — the allocated warn flag bridges through to complete_with_warnings.
# ===========================================================================

_ALLOC_CFG_SIMPLE_ACTIVE = {
    "denominator": "allocated_capital",
    "pnl_basis": "cash_settlement",
    "capital_schedule": [{"effective_from": "2025-08-01", "capital_usd": 1_000_000}],
    "metrics_basis": "active_day",
    "cumulative_method": "simple",
}


def _daily_rows_15() -> list[dict]:
    return [
        {"date": f"2025-08-{d:02d}", "daily_return": 0.001 if d % 2 else -0.0005}
        for d in range(1, 16)
    ]


@pytest.mark.asyncio
async def test_csv_runner_threads_config_into_compute_all_metrics() -> None:
    """T1 [highest]: an api_key_id-bearing strategy with a simple/active_day config
    → compute_all_metrics called with periods_per_year=365, cumulative_method=
    'simple', day_basis='active'. Reverting the threading (defaults) reddens."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1", asset_class="crypto",
        returns_denominator_config=_ALLOC_CFG_SIMPLE_ACTIVE,
    )
    spy = MagicMock(return_value=_make_metrics_result())
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics", spy):
        await run_csv_strategy_analytics("s")

    assert spy.call_count == 1
    kwargs = spy.call_args.kwargs
    assert kwargs["periods_per_year"] == 365
    assert kwargs["cumulative_method"] == "simple"
    assert kwargs["day_basis"] == "active"


@pytest.mark.asyncio
async def test_csv_runner_config_none_broker_is_geometric_calendar_365() -> None:
    """T1 companion (#597): asset_class=crypto + NO config → crypto √365 but the
    DEFAULT geometric/calendar conventions (byte-identical to the pre-Fix-A recompute)."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1", asset_class="crypto"
    )
    spy = MagicMock(return_value=_make_metrics_result())
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics", spy):
        await run_csv_strategy_analytics("s")

    kwargs = spy.call_args.kwargs
    assert kwargs["periods_per_year"] == 365
    assert kwargs["cumulative_method"] == "geometric"
    assert kwargs["day_basis"] == "calendar"


@pytest.mark.asyncio
async def test_csv_runner_no_api_key_is_252() -> None:
    """T1 companion: user CSV (api_key_id None) with no asset_class → 252,
    geometric, calendar."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(_daily_rows_15(), api_key_id=None)
    spy = MagicMock(return_value=_make_metrics_result())
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics", spy):
        await run_csv_strategy_analytics("s")

    kwargs = spy.call_args.kwargs
    assert kwargs["periods_per_year"] == 252
    assert kwargs["cumulative_method"] == "geometric"
    assert kwargs["day_basis"] == "calendar"


@pytest.mark.asyncio
async def test_csv_runner_csv_crypto_is_365() -> None:
    """#597 crux: a CSV-uploaded strategy (api_key_id None) MARKED crypto annualizes
    √365 — the whole point of decoupling the clock from the api_key_id ingestion
    proxy. Reverting to `365 if api_key_id` reddens this (would give 252)."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id=None, asset_class="crypto"
    )
    spy = MagicMock(return_value=_make_metrics_result())
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics", spy):
        await run_csv_strategy_analytics("s")

    assert spy.call_args.kwargs["periods_per_year"] == 365


@pytest.mark.parametrize(
    ("label", "api_key_id", "asset_class", "denominator_config"),
    [
        pytest.param("crypto-csv", None, "crypto", None, id="crypto-csv"),
        pytest.param("traditional-csv", None, "traditional", None, id="traditional-csv"),
        pytest.param(
            "denominator-config", "key-1", "crypto", _ALLOC_CFG_SIMPLE_ACTIVE,
            id="strategy-with-returns-denominator-config",
        ),
    ],
)
@pytest.mark.asyncio
async def test_csv_runner_269_persists_the_class_it_probed_as_periods_per_year(
    label: str,
    api_key_id: str | None,
    asset_class: str,
    denominator_config: dict | None,
) -> None:
    """Phase 269 / DEBT-12: the REAL runner persists, in the ``cash_settlement`` series
    row's ``conventions.periods_per_year``, exactly ``periods_per_year_for_asset_class``
    of the class it probed.

    Why this is pinned: the post-done asset-class check compares THIS stored value with
    the strategy's current class. It is the oracle, and it is the reason the follow-on
    chain terminates (a run's stored value is its own probe's class, so a follow-on
    finds a mismatch only when the class moved AGAIN). The interleaving model's fake
    runner writes this value itself and cannot prove it; this test does, on the real
    runner with the real ``derive_basis_series`` and ``persist_basis_series``.
    Neuter ``derive_basis_series(periods_per_year=...)`` to a constant 252 and the
    crypto rows redden.
    """
    from services.analytics_runner import run_csv_strategy_analytics
    from services.metrics import periods_per_year_for_asset_class

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id=api_key_id, asset_class=asset_class,
        returns_denominator_config=denominator_config,
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("s")

    cash_payloads = [
        call.args[1]["p_kinds"]["cash_settlement"]
        for call in sb.rpc.call_args_list
        if call.args[0] == "upsert_strategy_analytics_series_batch"
        and "cash_settlement" in call.args[1]["p_kinds"]
    ]
    assert len(cash_payloads) == 1, (
        f"{label}: expected exactly one cash_settlement series upsert, saw "
        f"{len(cash_payloads)}"
    )
    stored = cash_payloads[0]["conventions"]["periods_per_year"]
    assert stored == periods_per_year_for_asset_class(asset_class), (
        f"{label}: the runner persisted periods_per_year={stored!r} for asset_class "
        f"{asset_class!r}; the post-done check would see a permanent mismatch"
    )
    assert type(stored) is int, f"{label}: the check requires an int, got {type(stored)!r}"


@pytest.mark.asyncio
async def test_csv_runner_malformed_config_is_permanent_not_transient() -> None:
    """S1: a malformed returns_denominator_config raises
    ReturnsDenominatorConfigError INSIDE the metrics block. The runner must
    disposition it PERMANENT (CsvMalformedDenominatorConfig → classify_exception permanent) and
    stamp failed — NOT let the generic `except Exception` downgrade it to a
    transient 500 that retries forever."""
    from services.analytics_runner import run_csv_strategy_analytics

    bad_cfg = {**_ALLOC_CFG_SIMPLE_ACTIVE, "metrics_basis": "not_a_basis"}
    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1", returns_denominator_config=bad_cfg,
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))):
        with pytest.raises(CsvMalformedDenominatorConfig) as exc_info:
            await run_csv_strategy_analytics("s")
    assert exc_info.value.error_kind == "permanent"
    assert exc_info.value.message == "422: Malformed returns_denominator_config"
    # Raised `from` the config error: the persisted text carries the cause suffix.
    assert isinstance(exc_info.value.__cause__, ReturnsDenominatorConfigError)
    # A failed stamp with csv_source preserved was written to strategy_analytics.
    sa = sb.table("strategy_analytics")
    upserts = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and c.args[0].get("computation_status") == "failed"
    ]
    assert any(
        u.args[0].get("data_quality_flags", {}).get("csv_source") for u in upserts
    )


@pytest.mark.asyncio
async def test_csv_runner_bridges_mandate_window_excluded_days_warn() -> None:
    """T6 / S3: an existing_flags carrying mandate_window_excluded_days=True bridges
    THROUGH run_csv_strategy_analytics via ALLOCATED_CAPITAL_GUARD_KEYS → the
    completed status is complete_with_warnings and the flag is preserved on the
    persisted data_quality_flags."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={"mandate_window_excluded_days": True},
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        result = await run_csv_strategy_analytics("s")

    # (The runner's RETURN value is always {"status": "complete"} by design — the
    # real status lands on the strategy_analytics.computation_status upsert.)
    assert result["strategy_id"] == "s"
    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and c.args[0].get("computation_status") == "complete_with_warnings"
    ]
    assert completed, "expected a complete_with_warnings upsert (S3 bridge)"
    assert completed[0].args[0]["data_quality_flags"].get(
        "mandate_window_excluded_days"
    ) is True


@pytest.mark.asyncio
async def test_noncomposite_rederive_nulls_stale_by_basis() -> None:
    """Finding 5 (non-composite direction): a strategy that STOPS being a composite
    (members removed → single-key path) is re-derived HERE. Its prior row still
    carries a composite metrics_json_by_basis object (incl. a stale mark_to_market
    key) and composite DQ flags. The fresh single-key headline must NULL
    metrics_json_by_basis so a stale composite object can't linger next to a
    single-key headline (silent basis-toggle disagreement). The freshly-built
    data_quality_flags already drops the composite-only flags (wholesale column
    replace). Neuter (drop the null) → the stale object survives → this reddens."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={
            "csv_source": True, "composite": True, "per_key": {},
            "gap_day_count": 3, "mtm_gated_reason": "unsmoothed_options_book",
        },
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("was-composite-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    payload = completed[0].args[0]
    # (a) the stale composite by-basis object is nulled (SQL NULL).
    assert "metrics_json_by_basis" in payload
    assert payload["metrics_json_by_basis"] is None
    # (b) the fresh flags drop the composite-only keys (wholesale replace).
    dq = payload["data_quality_flags"]
    assert "composite" not in dq
    assert "per_key" not in dq
    assert "mtm_gated_reason" not in dq


@pytest.mark.asyncio
async def test_pure_single_key_rederive_leaves_by_basis_untouched() -> None:
    """Finding 5 converse: a strategy that was NEVER a composite (no prior
    `composite` flag) must be byte-identical — the single-key recompute must NOT
    add a metrics_json_by_basis=None column write (which would be a behavior change
    on the untouched single-key path). Only a prior-composite row is nulled."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={"csv_source": True},  # never a composite
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("pure-single-key-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    assert "metrics_json_by_basis" not in completed[0].args[0], (
        "a never-composite single-key recompute must not touch metrics_json_by_basis"
    )


# ===========================================================================
# Phase 101 Plan 02 (MTM-01) — the broker derive PRESTAMPS
# data_quality_flags.mtm_gated_reason (job_worker._prestamp_dq_flags) when the
# single-key mark_to_market pass structurally degrades, THEN enqueues this CSV
# run. run_csv_strategy_analytics rebuilds data_quality_flags WHOLESALE, so an
# unbridged reason is wiped seconds after being stamped and the Phase-102
# disabled-with-reason UI would read nothing. The bridge carries it
# PRESENT-ONLY + NON-PROMOTING, and EXCLUDES composite→single transitions so a
# stale composite-era reason can't masquerade as a fresh single-key verdict.
# ===========================================================================


@pytest.mark.asyncio
async def test_mtm_gated_reason_survives_finalizer_single_key() -> None:
    """WIRING (load-bearing): a single-key (never-composite) row whose broker
    prestamp carries data_quality_flags.mtm_gated_reason='mtm_summary_coverage_incomplete'
    must STILL carry that reason after the finalizer's wholesale flag rebuild.
    Neuter (delete the present-only carry in run_csv_strategy_analytics) → the
    reason is wiped → this reddens. The assertion pins the imported constant so a
    rename of MTM_REASON_SUMMARY_COVERAGE cannot silently decouple the two sites."""
    from services.analytics_runner import run_csv_strategy_analytics
    from services.stitch_composite import MTM_REASON_SUMMARY_COVERAGE

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        # prestamp shape from a degraded single-key MTM derive (NOT composite).
        existing_flags={
            "csv_source": True,
            "mtm_gated_reason": "mtm_summary_coverage_incomplete",
        },
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("single-key-mtm-degraded-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    dq = completed[0].args[0]["data_quality_flags"]
    assert dq.get("mtm_gated_reason") == MTM_REASON_SUMMARY_COVERAGE, (
        "the prestamped single-key mtm_gated_reason must SURVIVE the finalizer's "
        "wholesale data_quality_flags rebuild (Phase-102 reads it); the wholesale "
        f"rebuild wiped it — got {dq!r}"
    )


@pytest.mark.asyncio
async def test_options_reason_survives_finalizer_single_key() -> None:
    """Phase 265 / [252-SINGLEKEY-OPTIONS-CASH], the CSV rebuild layer. The single-key
    derive now prestamps ``MTM_REASON_OPTIONS`` on a never-composite options book, and
    this run rebuilds data_quality_flags wholesale seconds later. Phase 252's withhold
    keys on that exact string, so a carry that dropped it would let the cash-wallet
    headline publish again. The assertion pins the imported constant so the two sites
    cannot decouple. Neuter (delete the present-only carry under the ``_was_composite``
    exclusion) -> the reason is wiped -> this reddens."""
    from services.analytics_runner import run_csv_strategy_analytics
    from services.stitch_composite import MTM_REASON_OPTIONS

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={"csv_source": True, "mtm_gated_reason": MTM_REASON_OPTIONS},
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("single-key-options-book-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    dq = completed[0].args[0]["data_quality_flags"]
    assert dq.get("mtm_gated_reason") == MTM_REASON_OPTIONS, (
        "the prestamped options reason must SURVIVE the finalizer's wholesale "
        f"data_quality_flags rebuild; it was wiped - got {dq!r}"
    )


@pytest.mark.asyncio
async def test_mtm_gated_reason_does_not_promote_status() -> None:
    """NON-PROMOTING: the carried mtm_gated_reason is an availability annotation
    (like insufficient_window / HARD-04), NOT a NAV_TWR_GUARD_KEYS warn flag, so
    it must NEVER promote computation_status to complete_with_warnings nor set the
    runner-owned computation_warned marker. Neuter (add mtm_gated_reason to the
    guard-key promotion loop) → status becomes complete_with_warnings → reddens."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={
            "csv_source": True,
            "mtm_gated_reason": "mtm_summary_coverage_incomplete",
        },
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("single-key-mtm-nonpromote-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    payload = completed[0].args[0]
    assert payload["computation_status"] == "complete", (
        "mtm_gated_reason must not promote status (exact-string 'complete', not "
        f"'complete_with_warnings'); got {payload['computation_status']!r}"
    )
    assert payload["computation_warned"] is False, (
        "mtm_gated_reason must not set the runner-owned computation_warned marker"
    )


@pytest.mark.asyncio
async def test_mtm_gated_reason_dropped_on_composite_to_single() -> None:
    """DROP-STALE (exclusion is load-bearing): a row that WAS a composite carrying
    a composite-era mtm_gated_reason must NOT carry it forward into the fresh
    single-key headline — a stale composite verdict must never masquerade as a
    fresh single-key one (mirrors the Finding-5 by-basis NULLing). Neuter (drop the
    `and not _was_composite` exclusion) → the stale reason survives → this reddens.
    metrics_json_by_basis is NULLed by the existing Finding-5 branch (unchanged)."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={
            "csv_source": True,
            "composite": True,
            # a composite-era reason (Phase-90 vocabulary) on the prior row.
            "mtm_gated_reason": "unsmoothed_options_book",
        },
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("was-composite-mtm-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    payload = completed[0].args[0]
    assert "mtm_gated_reason" not in payload["data_quality_flags"], (
        "a composite-era mtm_gated_reason must NOT survive into the single-key "
        f"headline; got {payload['data_quality_flags']!r}"
    )
    # the existing Finding-5 branch still NULLs the stale composite by-basis object.
    assert payload.get("metrics_json_by_basis") is None


@pytest.mark.asyncio
async def test_mtm_gated_reason_absence_is_absence() -> None:
    """ABSENCE-IS-ABSENCE: a single-key row with NO prestamped mtm_gated_reason
    must produce fresh flags with NO mtm_gated_reason key (no fabricated reason,
    no None-valued key). Guards against a bridge that unconditionally writes the
    key (e.g. `dq['mtm_gated_reason'] = existing.get(...)` → a None value)."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={"csv_source": True},  # no mtm_gated_reason prestamped
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("single-key-no-mtm-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    dq = completed[0].args[0]["data_quality_flags"]
    assert "mtm_gated_reason" not in dq, (
        "no prestamped reason → the key must be ABSENT (not None-valued); "
        f"got {dq!r}"
    )


async def _run_single_key_completed_flags(
    metrics_result: MetricsResult, existing_flags: dict[str, object]
) -> tuple[dict[str, object], dict[str, object]]:
    """Drive the single-key runner with a stubbed metrics result; return the
    completed upsert's (payload, data_quality_flags)."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1", existing_flags=existing_flags,
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=metrics_result):
        await run_csv_strategy_analytics("headline-since-uuid")
    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    payload = completed[0].args[0]
    return payload, payload["data_quality_flags"]


@pytest.mark.asyncio
async def test_headline_since_lifted_into_single_key_flags() -> None:
    """FACTSHEETTRUTH D-01: the suffix's first day rides data_quality_flags so the
    read path can tell a measured headline from a legacy mixed-basis one. It is an
    ANNOTATION: it must not promote computation_status. Neuter (drop the lift) →
    the key is absent → this reddens."""
    payload, dq = await _run_single_key_completed_flags(
        _make_metrics_result(headline_since="2026-04-18"), {"csv_source": True},
    )
    assert dq.get("headline_since") == "2026-04-18"
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False
    assert "headline_since" not in payload  # a flag, never a column


@pytest.mark.asyncio
async def test_headline_since_absence_is_absence_and_heals_by_omission() -> None:
    """A recompute whose series is no longer chain-broken carries NO headline_since
    key (not a None-valued one), even when the prior row held a stale date: the
    single-key flags are rebuilt wholesale, so absence heals."""
    _payload, dq = await _run_single_key_completed_flags(
        _make_metrics_result(headline_since=None),
        {"csv_source": True, "headline_since": "2020-01-01"},
    )
    assert "headline_since" not in dq, f"stale or None-valued key survived: {dq!r}"


# ===========================================================================
# Phase 164.6.6.2 plan 04 (D-08, D-10) — a native-unit series (a BTC MT5 account)
# is published as a COMPLETE row flagged `native_unit`, with NO benchmark metrics.
#
# WHY the benchmark is withheld: `get_benchmark_returns("BTC")` returns USD BTC
# returns. Pairing a series measured in BTC against them publishes an alpha / beta
# / correlation / information ratio that compares two different units, and it
# would read as a real number. Null is the honest value (D-10, RESEARCH Pitfall 4).
# WHY the unit is not a warning: it is a property of the account, not a defect of
# the series (D-08), so it must never reach `_warned` / `computation_warned`.
# ===========================================================================


def _benchmark_returns_aligned_to_daily_rows_15() -> pd.Series:
    import numpy as np

    idx = pd.date_range("2025-07-30", periods=18, freq="D")
    return pd.Series(np.random.default_rng(7).normal(0.0, 0.02, len(idx)), index=idx)


_BENCHMARK_METRIC_KEYS = ("alpha", "beta", "correlation", "info_ratio")


async def _run_with_flags(existing_flags: dict, *, benchmark_available: bool = True):
    """Run the REAL runner (real derive_basis_series, real compute) against a
    pre-stamped row. Returns (completed payload, derive spy, benchmark fetch mock)."""
    from services import basis_series
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1", asset_class="crypto",
        existing_flags=existing_flags,
    )
    bench = AsyncMock(
        return_value=(_benchmark_returns_aligned_to_daily_rows_15(), False)
        if benchmark_available else (None, True)
    )
    real_derive = basis_series.derive_basis_series
    spy = MagicMock(side_effect=real_derive)
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns", new=bench), \
         patch("services.basis_series.derive_basis_series", new=spy):
        await run_csv_strategy_analytics("native-unit-uuid")
    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    return completed[0].args[0], spy, bench


@pytest.mark.asyncio
async def test_native_unit_row_is_complete_flagged_and_benchmark_free() -> None:
    """TRACER: a row pre-stamped {csv_source, native_unit: BTC} comes out complete,
    not warned, carrying native_unit, with no benchmark outage stamp, derive handed
    NO benchmark, and every benchmark-relative metric null."""
    payload, spy, bench = await _run_with_flags(
        {"csv_source": True, "native_unit": "BTC"}
    )
    dq = payload["data_quality_flags"]
    assert dq.get("native_unit") == "BTC"
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False, (
        "the unit is a property of the account, not a warning (D-08)"
    )
    assert "benchmark_unavailable" not in dq and "benchmark_note" not in dq, (
        "the benchmark omission is deliberate, not an outage; stamping an outage "
        f"would tell the reader a feed failed. got {dq!r}"
    )
    assert spy.call_args.args[1] is None, (
        "derive_basis_series must receive benchmark_rets=None for a native-unit "
        "series (BTC series vs USD BTC returns compares two units)"
    )
    bench.assert_not_awaited()
    for key in _BENCHMARK_METRIC_KEYS:
        assert payload["metrics_json"].get(key) is None, (
            f"{key} must persist null for a native-unit series, got "
            f"{payload['metrics_json'].get(key)!r}"
        )


@pytest.mark.asyncio
async def test_usd_row_keeps_its_benchmark_path() -> None:
    """CONTROL: the identical run without the flag pairs against the benchmark, so
    the null assertions above can only pass because of the native_unit branch."""
    payload, spy, bench = await _run_with_flags({"csv_source": True})
    assert spy.call_args.args[1] is not None
    bench.assert_awaited_once()
    assert "native_unit" not in payload["data_quality_flags"]
    nested = payload["metrics_json"]
    assert nested.get("alpha") is not None and nested.get("beta") is not None


@pytest.mark.asyncio
async def test_native_unit_never_promotes_but_a_guard_flag_still_does() -> None:
    """The guard promotes, the unit does not: native_unit + dust_nav_guard is
    complete_with_warnings (the warning is the guard's, carried as before)."""
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "native_unit": "BTC", "dust_nav_guard": True}
    )
    assert payload["computation_status"] == "complete_with_warnings"
    assert payload["computation_warned"] is True
    dq = payload["data_quality_flags"]
    assert dq.get("dust_nav_guard") is True and dq.get("native_unit") == "BTC"


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", [5, "", None, ["BTC"], True])
async def test_a_malformed_native_unit_is_not_carried(bad) -> None:  # type: ignore[no-untyped-def]
    """Present-only and typed: only a non-empty string carries. Anything else is
    treated as absent, so the USD benchmark path is unchanged."""
    payload, spy, bench = await _run_with_flags({"csv_source": True, "native_unit": bad})
    assert "native_unit" not in payload["data_quality_flags"]
    assert spy.call_args.args[1] is not None
    bench.assert_awaited_once()


# ===========================================================================
# Phase 256 OKXUNITSWITCH plan 06 (SC-3) — `unit_switch` is the marker a switched OKX strategy's
# derive pre-stamps ({coin, last_usd_day, first_coin_return_day}). The stored headline series is ALL
# USD (USD through the last USD day, the coin segment converted at the daily closes), so unlike
# native_unit it must NOT withhold the benchmark: the KPIs run over the whole USD series. It is
# carried present-only through the wholesale rebuild and never promotes the status.
# ===========================================================================

_UNIT_SWITCH = {"coin": "BTC", "last_usd_day": "2025-08-05", "first_coin_return_day": "2025-08-06"}


class TestUnitSwitchCarry:
    @pytest.mark.asyncio
    async def test_the_marker_survives_the_rebuild_and_the_benchmark_is_still_paired(self) -> None:
        payload, spy, bench = await _run_with_flags(
            {"csv_source": True, "unit_switch": dict(_UNIT_SWITCH)}
        )
        dq = payload["data_quality_flags"]
        assert dq.get("unit_switch") == _UNIT_SWITCH, (
            f"the pre-stamped marker must survive the wholesale rebuild; got {dq!r}"
        )
        # A denomination note, not a native unit and not a warning.
        assert "native_unit" not in dq
        assert payload["computation_status"] == "complete"
        assert payload["computation_warned"] is False
        # The headline is USD, so the benchmark is paired normally and its metrics are computed.
        assert spy.call_args.args[1] is not None
        bench.assert_awaited_once()
        nested = payload["metrics_json"]
        assert nested.get("alpha") is not None and nested.get("beta") is not None

    @pytest.mark.asyncio
    async def test_a_row_without_the_marker_writes_none(self) -> None:
        payload, _spy, _bench = await _run_with_flags({"csv_source": True})
        assert "unit_switch" not in payload["data_quality_flags"]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "bad",
        [
            "BTC",
            ["BTC", "2025-08-05", "2025-08-06"],
            {"coin": "BTC", "last_usd_day": "2025-08-05"},
            {**_UNIT_SWITCH, "coin": "btc"},
            {**_UNIT_SWITCH, "coin": 5},
            {**_UNIT_SWITCH, "last_usd_day": "yesterday"},
            {**_UNIT_SWITCH, "first_coin_return_day": "2025-13-40"},
        ],
        ids=["string", "list", "missing-key", "lowercase-coin", "int-coin", "bad-day", "impossible-day"],
    )
    async def test_a_malformed_marker_is_not_carried(self, bad: object) -> None:
        payload, _spy, _bench = await _run_with_flags({"csv_source": True, "unit_switch": bad})
        assert "unit_switch" not in payload["data_quality_flags"]

    @pytest.mark.asyncio
    async def test_extra_keys_are_dropped_not_published(self) -> None:
        payload, _spy, _bench = await _run_with_flags(
            {"csv_source": True, "unit_switch": {**_UNIT_SWITCH, "amount": 123456}}
        )
        assert payload["data_quality_flags"]["unit_switch"] == _UNIT_SWITCH


# ===========================================================================
# Phase 164.6.6.2 (D-25) — `small_base_measured` is an INFORMATIONAL annotation: a
# measured day started from a balance under the unit's material equity, so its return
# can be extreme and the factsheet says so. It is carried present-only by the wholesale
# data_quality_flags rebuild (an unbridged pre-stamp would be wiped seconds after the
# derive wrote it) and, unlike a guard key, it NEVER promotes the status.
# ===========================================================================


@pytest.mark.asyncio
async def test_small_base_measured_is_carried_and_never_promotes() -> None:
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "native_unit": "BTC", "small_base_measured": True}
    )
    dq = payload["data_quality_flags"]
    assert dq.get("small_base_measured") is True, (
        "the pre-stamped annotation must survive the wholesale rebuild; "
        f"got {dq!r}"
    )
    assert payload["computation_status"] == "complete", (
        "an informational annotation on exact days must not promote the status"
    )
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
async def test_small_base_measured_beside_a_real_guard_still_warns() -> None:
    """The annotation does not mask or replace a genuine warning."""
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "native_unit": "BTC", "small_base_measured": True,
         "dust_nav_guard": True}
    )
    assert payload["computation_status"] == "complete_with_warnings"
    dq = payload["data_quality_flags"]
    assert dq.get("dust_nav_guard") is True and dq.get("small_base_measured") is True


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", [False, None, 1, "true", ["x"], {}])
async def test_a_non_true_small_base_measured_is_not_carried(bad) -> None:  # type: ignore[no-untyped-def]
    """Strict `is True`, present-only: anything else is absent, so a stale or malformed
    value can never print the caveat."""
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "small_base_measured": bad}
    )
    assert "small_base_measured" not in payload["data_quality_flags"]


# ===========================================================================
# Phase 164.6.6.2.3 (D-07) — `flow_timing_day_level` is an INFORMATIONAL note: a deposit or
# withdrawal was counted at the end of its day because the venue gave no time of day. Same
# contract as `small_base_measured` above: carried present-only through the wholesale
# data_quality_flags rebuild, strictly `is True`, and it NEVER promotes the status.
# ===========================================================================


@pytest.mark.asyncio
async def test_flow_timing_day_level_is_carried_and_never_promotes() -> None:
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "flow_timing_day_level": True}
    )
    dq = payload["data_quality_flags"]
    assert dq.get("flow_timing_day_level") is True, (
        "the pre-stamped note must survive the wholesale rebuild; "
        f"got {dq!r}"
    )
    assert payload["computation_status"] == "complete", (
        "an informational note must not promote the status"
    )
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
async def test_flow_timing_day_level_beside_a_real_guard_still_warns() -> None:
    """The note does not mask or replace a genuine warning."""
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "flow_timing_day_level": True, "dust_nav_guard": True}
    )
    assert payload["computation_status"] == "complete_with_warnings"
    dq = payload["data_quality_flags"]
    assert dq.get("dust_nav_guard") is True and dq.get("flow_timing_day_level") is True


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", [False, None, 1, "true", ["x"], {}])
async def test_a_non_true_flow_timing_day_level_is_not_carried(bad) -> None:  # type: ignore[no-untyped-def]
    """Strict `is True`, present-only: anything else is absent, so a stale or malformed
    value can never print the note. Loosening the carry to truthiness turns the `1`, `"true"`,
    `["x"]` rows RED."""
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "flow_timing_day_level": bad}
    )
    assert "flow_timing_day_level" not in payload["data_quality_flags"]


# ===========================================================================
# Phase 164.6.6.2.3 (D-15) — `flow_timing_day_level_large` is an INFORMATIONAL annotation: a
# measured day-level flow day carried a flow at least as large as its prior NAV, so the
# end-of-day return can be extreme. Same contract as `small_base_measured`: carried
# present-only through the wholesale rebuild, strictly `is True`, never promotes the status.
# ===========================================================================


@pytest.mark.asyncio
async def test_flow_timing_day_level_large_is_carried_and_never_promotes() -> None:
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "flow_timing_day_level": True, "flow_timing_day_level_large": True}
    )
    dq = payload["data_quality_flags"]
    assert dq.get("flow_timing_day_level_large") is True, (
        "the pre-stamped annotation must survive the wholesale rebuild; "
        f"got {dq!r}"
    )
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
async def test_flow_timing_day_level_large_beside_a_real_guard_still_warns() -> None:
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "flow_timing_day_level_large": True, "dust_nav_guard": True}
    )
    assert payload["computation_status"] == "complete_with_warnings"
    dq = payload["data_quality_flags"]
    assert dq.get("dust_nav_guard") is True and dq.get("flow_timing_day_level_large") is True


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", [False, None, 1, "true", ["x"], {}])
async def test_a_non_true_flow_timing_day_level_large_is_not_carried(bad) -> None:  # type: ignore[no-untyped-def]
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "flow_timing_day_level_large": bad}
    )
    assert "flow_timing_day_level_large" not in payload["data_quality_flags"]


# ===========================================================================
# 229 (MT5D-05) — `inception_day_pnl_dropped` is an INFORMATIONAL annotation: an inception day
# with no DayTiming has no return (D-12) but carried P&L, counted by name instead of vanishing
# into the NaN. Same contract as `flow_timing_day_level_large`: carried present-only through the
# wholesale rebuild, strictly `is True`, never promotes the status.
# ===========================================================================


@pytest.mark.asyncio
async def test_inception_day_pnl_dropped_is_carried_and_never_promotes() -> None:
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "inception_day_pnl_dropped": True}
    )
    dq = payload["data_quality_flags"]
    assert dq.get("inception_day_pnl_dropped") is True, (
        "the pre-stamped annotation must survive the wholesale rebuild; "
        f"got {dq!r}"
    )
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
async def test_inception_day_pnl_dropped_beside_a_real_guard_still_warns() -> None:
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "inception_day_pnl_dropped": True, "dust_nav_guard": True}
    )
    assert payload["computation_status"] == "complete_with_warnings"
    dq = payload["data_quality_flags"]
    assert dq.get("dust_nav_guard") is True and dq.get("inception_day_pnl_dropped") is True


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", [False, None, 1, "true", ["x"], {}])
async def test_a_non_true_inception_day_pnl_dropped_is_not_carried(bad) -> None:  # type: ignore[no-untyped-def]
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "inception_day_pnl_dropped": bad}
    )
    assert "inception_day_pnl_dropped" not in payload["data_quality_flags"]


# ===========================================================================
# Phase 186 (D-12, review R3-03) — `daily_pnl_malformed_<venue>` is a FLAG: the venue read
# dropped a realized row it could not read, and the strategy keeps publishing. The derive
# pre-stamps it; the wholesale rebuild here would wipe it seconds later unless it is carried,
# present-only and strictly `is True`. It never promotes the status (the founder decided a flag,
# not a warning), so a flagged strategy stays exact-string "complete".
# ===========================================================================


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "flag", ["daily_pnl_malformed_okx", "daily_pnl_malformed_binance", "daily_pnl_malformed_bybit"]
)
async def test_daily_pnl_malformed_is_carried_and_never_promotes(flag: str) -> None:
    payload, _spy, _bench = await _run_with_flags({"csv_source": True, flag: True})
    dq = payload["data_quality_flags"]
    assert dq.get(flag) is True, (
        "the pre-stamped flag must survive the wholesale rebuild, or D-12's flag is wiped "
        f"seconds after the derive writes it; got {dq!r}"
    )
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", [False, None, 1, "true", ["x"], {}])
async def test_a_non_true_daily_pnl_malformed_is_not_carried(bad) -> None:  # type: ignore[no-untyped-def]
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "daily_pnl_malformed_okx": bad}
    )
    assert "daily_pnl_malformed_okx" not in payload["data_quality_flags"]


# ===========================================================================
# Phase 253 BINANCECURSOR plan 04 (SC-3, D-08) — the nine sync-time `binance_*` keys the Binance
# sync writes (services/binance_sync_flags.py BINANCE_SYNC_FLAG_KEYS) outlive the derive prestamp
# AND this wholesale rebuild AND every wholesale FAILURE writer of the chain. They are flags, never
# warnings: none is in NAV_TWR_GUARD_KEYS or ALLOCATED_CAPITAL_GUARD_KEYS, so a flagged strategy
# stays exact-string "complete".
#
# NEUTER (PROOF-01; recorded verbatim in the 253-04 SUMMARY):
#   F2 delete the carry after the `daily_pnl_malformed_` loop:
#      test_binance_sync_flags_are_carried_through_the_rebuild_and_never_promote goes RED.
#   F7 drop the `read_binance_sync_flags` term from `_mark_truncated`:
#      test_the_truncated_failure_writer_still_carries_the_binance_sync_flags goes RED.
# ===========================================================================

_BINANCE_SYNC_FLAGS = {
    "binance_stop_below_cursor": True,
    "binance_deadline_symbol_count": 1,
}
_BINANCE_FAILED_FLAGS = {"csv_source": True, **_BINANCE_SYNC_FLAGS}


@pytest.mark.asyncio
async def test_binance_sync_flags_are_carried_through_the_rebuild_and_never_promote() -> None:
    payload, _spy, _bench = await _run_with_flags({"csv_source": True, **_BINANCE_SYNC_FLAGS})
    dq = payload["data_quality_flags"]
    assert dq.get("binance_stop_below_cursor") is True, (
        "the sync-time key must survive the wholesale rebuild, or the run-time signal that "
        f"names an unread span is wiped one hop after the sync wrote it; got {dq!r}"
    )
    assert dq.get("binance_deadline_symbol_count") == 1
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
async def test_the_csv_rebuild_carries_the_okx_flag() -> None:
    """Phase 272 TODO-03. The chained derive prestamp is followed seconds later by this rebuild,
    and both replace ``data_quality_flags`` wholesale, so a prestamp-only test proves half. The
    OKX clamp flag must survive this hop too, and as a flag, never a warning."""
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "okx_fills_reach_clamped": True}
    )
    dq = payload["data_quality_flags"]
    assert dq.get("okx_fills_reach_clamped") is True, (
        "the OKX clamp flag must survive the wholesale rebuild, or the signal that an old seed "
        f"was raised to the archive floor is wiped one hop after the sync wrote it; got {dq!r}"
    )
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "key, bad",
    [
        ("binance_stop_below_cursor", False),
        ("binance_stop_below_cursor", 1),
        ("binance_deadline_symbol_count", 0),
        ("binance_deadline_symbol_count", -1),
        ("binance_deadline_symbol_count", True),
        ("binance_deadline_symbol_count", ["BTCUSDT"]),
        ("binance_deadline_symbol_count", "1"),
        ("binance_read_through_ms", True),
        ("binance_read_through_ms", -1),
    ],
)
async def test_a_malformed_binance_sync_flag_is_not_carried(key: str, bad: object) -> None:
    payload, _spy, _bench = await _run_with_flags({"csv_source": True, key: bad})
    assert key not in payload["data_quality_flags"]


@pytest.mark.asyncio
async def test_a_legacy_binance_symbol_list_on_the_prior_row_is_not_carried_through_the_rebuild() -> None:
    """A row written before Phase 265 can hold the symbol list itself. The rebuild replaces the
    column wholesale and carries counts only, so the names do not reach the anon-readable row."""
    payload, _spy, _bench = await _run_with_flags(
        {"csv_source": True, "binance_deadline_symbols": ["ZQXOLD265USDT"]}
    )
    dq = payload["data_quality_flags"]
    assert "binance_deadline_symbols" not in dq
    assert "ZQXOLD265USDT" not in repr(dq)


async def _failed_upsert_flags(sb: MagicMock) -> dict[str, object]:
    sa = sb.table("strategy_analytics")
    failed = [
        c.args[0]
        for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict) and c.args[0].get("computation_status") == "failed"
    ]
    assert failed, "expected a failed-status upsert"
    return failed[-1]["data_quality_flags"]


def _prior_flags_answer(sb: MagicMock, answer: object) -> None:
    """Make the `select(...).eq(...).maybe_single().execute()` probe of the shared
    `_make_supabase_mock` (one table for every name) answer `answer`."""
    execute = MagicMock()
    if isinstance(answer, Exception):
        execute.side_effect = answer
    else:
        execute.return_value = MagicMock(data=answer)
    sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value = MagicMock(
        execute=execute
    )


@pytest.mark.asyncio
async def test_the_insufficient_history_failure_writer_still_carries_the_binance_sync_flags() -> None:
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_supabase_mock([{"date": "2024-01-01", "daily_return": 0.005}])
    _prior_flags_answer(sb, {"data_quality_flags": dict(_BINANCE_FAILED_FLAGS)})
    with patch("services.analytics_runner.get_supabase", return_value=sb):
        with pytest.raises(CsvInsufficientHistory):
            await run_csv_strategy_analytics("test-strategy-uuid")
    failed = [
        c.args[0]
        for c in sb.table.return_value.upsert.call_args_list
        if c.args[0].get("computation_status") == "failed"
    ]
    assert failed[0]["data_quality_flags"] == _BINANCE_FAILED_FLAGS


@pytest.mark.asyncio
async def test_a_failing_prior_flags_read_never_blocks_the_failure_stamp(
    caplog: pytest.LogCaptureFixture,
) -> None:
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_supabase_mock([{"date": "2024-01-01", "daily_return": 0.005}])
    _prior_flags_answer(sb, RuntimeError("prior-flags read refused"))
    with caplog.at_level(logging.WARNING), patch(
        "services.analytics_runner.get_supabase", return_value=sb
    ):
        with pytest.raises(CsvInsufficientHistory):
            await run_csv_strategy_analytics("flag-read-fails-uuid")
    failed = [
        c.args[0]
        for c in sb.table.return_value.upsert.call_args_list
        if c.args[0].get("computation_status") == "failed"
    ]
    assert failed[0]["data_quality_flags"] == {"csv_source": True}
    warned = [
        r.getMessage()
        for r in caplog.records
        if r.levelno == logging.WARNING and "flag-read-fails-uuid" in r.getMessage()
        and "RuntimeError" in r.getMessage()
    ]
    assert len(warned) == 1, f"expected one WARNING naming the strategy and the class, got {warned}"


@pytest.mark.asyncio
async def test_the_truncated_failure_writer_still_carries_the_binance_sync_flags() -> None:
    from services.analytics_runner import (
        PaginatedSelectTruncated,
        run_csv_strategy_analytics,
    )

    sb = MagicMock()
    table = MagicMock()
    sb.table.return_value = table
    table.upsert.return_value = MagicMock(execute=MagicMock())
    eq_chain = MagicMock()
    eq_chain.single.return_value.execute.return_value = MagicMock(
        data={"id": "trunc-253-uuid", "user_id": "u"}
    )
    eq_chain.maybe_single.return_value.execute.return_value = MagicMock(
        data={"data_quality_flags": dict(_BINANCE_FAILED_FLAGS)}
    )
    table.select.return_value.eq.return_value = eq_chain
    trunc = PaginatedSelectTruncated(page_count=1000, page_size=1000, hint="csv_daily_returns")

    async def _side_effect_db_execute(fn):  # type: ignore[no-untyped-def]
        if getattr(fn, "__name__", "") == "_load_series":
            raise trunc
        return fn()

    with patch("services.analytics_runner.get_supabase", return_value=sb), patch(
        "services.analytics_runner.db_execute", side_effect=_side_effect_db_execute
    ):
        with pytest.raises(PaginatedSelectTruncated):
            await run_csv_strategy_analytics("trunc-253-uuid")
    failed = [
        c.args[0]
        for c in table.upsert.call_args_list
        if c.args[0].get("computation_status") == "failed"
    ]
    assert len(failed) == 1
    assert failed[0]["data_quality_flags"] == _BINANCE_FAILED_FLAGS


@pytest.mark.asyncio
async def test_the_config_failure_writer_still_carries_the_binance_sync_flags() -> None:
    from services.analytics_runner import run_csv_strategy_analytics

    bad_cfg = {**_ALLOC_CFG_SIMPLE_ACTIVE, "metrics_basis": "not_a_basis"}
    sb = _make_broker_supabase_mock(
        _daily_rows_15(),
        api_key_id="key-1",
        returns_denominator_config=bad_cfg,
        existing_flags=dict(_BINANCE_FAILED_FLAGS),
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), patch(
        "services.analytics_runner.get_benchmark_returns",
        new=AsyncMock(return_value=(None, True)),
    ):
        with pytest.raises(CsvMalformedDenominatorConfig):
            await run_csv_strategy_analytics("s")
    assert await _failed_upsert_flags(sb) == _BINANCE_FAILED_FLAGS


@pytest.mark.asyncio
async def test_the_unrecoverable_failure_writer_keeps_the_binance_sync_flags() -> None:
    """`_mark_unrecoverable` already read-modify-writes the prior flags and is NOT changed by
    plan 04; this arm pins that it keeps carrying the sync-time keys."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_supabase_mock(
        [
            {"date": "2024-01-01", "daily_return": 0.005},
            {"date": "2024-01-02", "daily_return": -0.003},
        ]
        * 5
    )
    _prior_flags_answer(sb, {"data_quality_flags": dict(_BINANCE_FAILED_FLAGS)})
    with patch("services.analytics_runner.get_supabase", return_value=sb), patch(
        "services.analytics_runner.get_benchmark_returns",
        new=AsyncMock(return_value=(pd.Series([0.001] * 10), False)),
    ), patch(
        "services.basis_series.compute_all_metrics", side_effect=RuntimeError("blip")
    ):
        with pytest.raises(CsvComputationFailed):
            await run_csv_strategy_analytics("test-strategy-uuid")
    failed = [
        c.args[0]
        for c in sb.table.return_value.upsert.call_args_list
        if c.args[0].get("computation_status") == "failed"
    ]
    assert failed[-1]["data_quality_flags"] == _BINANCE_FAILED_FLAGS


# ===========================================================================
# Phase 164.6.6.2.2 (D-05) — the single-key row names the cumulative method its
# curve was built with, as composites already do. Readers default to geometric
# when the key is absent, so a simple (allocated-capital) curve WITHOUT the stamp
# would be read with the ratio rule. The stamp is the SAME `_cumulative_method`
# variable handed to derive_basis_series, never a re-derivation.
# ===========================================================================


async def _run_for_cumulative_method(
    returns_denominator_config: object | None,
) -> tuple[dict, MagicMock]:
    """Run the REAL runner (real derive, real compute) and return the completed
    upsert payload plus the derive spy, so a test can compare the stamped method
    with the one derive was actually given."""
    from services import basis_series
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1", asset_class="crypto",
        returns_denominator_config=returns_denominator_config,
    )
    real_derive = basis_series.derive_basis_series
    spy = MagicMock(side_effect=real_derive)
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.derive_basis_series", new=spy):
        await run_csv_strategy_analytics("cumulative-method-uuid")
    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    return completed[0].args[0], spy


@pytest.mark.asyncio
async def test_cumulative_method_simple_config_is_stamped_simple() -> None:
    """TRACER: an allocated-capital config whose cumulative_method is 'simple'
    stamps 'simple' beside the curve, and it is the very value derive was given."""
    payload, spy = await _run_for_cumulative_method(_ALLOC_CFG_SIMPLE_ACTIVE)
    assert payload["data_quality_flags"]["cumulative_method"] == "simple"
    assert spy.call_args.kwargs["cumulative_method"] == "simple", (
        "the stamp must name the method the curve was BUILT with"
    )
    assert payload["returns_series"], "the stamp rides a row that carries a curve"


@pytest.mark.asyncio
async def test_cumulative_method_no_config_is_stamped_geometric_exactly() -> None:
    """No config: the flags are exactly csv_source + the geometric stamp, so the
    stamp adds no other key and never promotes the status (T-164.6.6.2.2-06).
    Same stubbed-compute setup as the happy-path test, so the exact-equality
    assertion is not muddied by the real compute's own annotations."""
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [
        {"date": "2024-01-01", "daily_return": 0.005},
        {"date": "2024-01-02", "daily_return": -0.003},
        {"date": "2024-01-03", "daily_return": 0.008},
    ] * 5
    sb = _make_supabase_mock(rows)
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(pd.Series([0.001] * 15), False))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()) as compute:
        await run_csv_strategy_analytics("cumulative-method-geo-uuid")
    payload = next(
        c.args[0] for c in sb.table.return_value.upsert.call_args_list
        if c.args[0].get("computation_status") == "complete"
    )
    assert payload["data_quality_flags"] == {
        "csv_source": True,
        "cumulative_method": "geometric",
    }
    assert compute.call_args.kwargs["cumulative_method"] == "geometric"
    assert payload["computation_warned"] is False


@pytest.mark.asyncio
async def test_cumulative_method_failure_write_gains_no_stamp() -> None:
    """A run that wrote no curve must not gain a method stamp: the unrecoverable
    arm preserves prior flags and adds only csv_source (D-05, plan 02 truth 4)."""
    from services.analytics_runner import run_csv_strategy_analytics

    rows = [{"date": "2024-01-01", "daily_return": 0.005}]  # 1 row: cannot derive
    sb = _make_supabase_mock(rows)
    with patch("services.analytics_runner.get_supabase", return_value=sb):
        with pytest.raises(CsvInsufficientHistory):
            await run_csv_strategy_analytics("cumulative-method-fail-uuid")
    failed = [
        c for c in sb.table.return_value.upsert.call_args_list
        if c.args[0].get("computation_status") == "failed"
    ]
    assert failed, "expected a failed-status upsert"
    for c in failed:
        assert "cumulative_method" not in (c.args[0].get("data_quality_flags") or {})


# ===========================================================================
# Phase 105 (BB-02, collapse #2) — the single-key cash SCALAR path joins the ONE
# shared derive_basis_series route. Two seam guarantees:
#   D5 ordering — the cash_settlement SERIES row persists BEFORE the scalar/status
#     flip, so a `complete` scalar never exists without its series.
#   D3 heal     — the unrecoverable terminal arm heal-DELETEs the cash series row
#     so a stale row never outlives the authoritative `failed` stamp.
# Both exercise the REAL run_csv_strategy_analytics against a recording mock; the
# compute is stubbed at services.basis_series (the swap moved the compute INSIDE
# the shared derive), never at services.analytics_runner.
# ===========================================================================


def _make_recording_supabase_mock(
    daily_rows: list[dict],
    *,
    events: list[str] | None = None,
    deletes: list[dict] | None = None,
    api_key_id: str | None = None,
) -> MagicMock:
    """A per-name-memoized supabase mock that records the cash_settlement series
    persist (via sb.rpc) and the strategy_analytics complete upsert onto ``events``
    (ordered), and strategy_analytics_series DELETEs (heal arm) onto ``deletes``."""
    sb = MagicMock()
    _tables: dict[str, MagicMock] = {}

    def _table(name: str) -> MagicMock:
        if name in _tables:
            return _tables[name]
        tbl = MagicMock()
        _tables[name] = tbl
        if name == "strategies":
            tbl.select.return_value.eq.return_value.single.return_value.execute.return_value = MagicMock(
                data={"id": "s", "user_id": "u", "api_key_id": api_key_id,
                      "asset_class": None}
            )
        elif name == "csv_daily_returns":
            eq_chain = tbl.select.return_value.eq.return_value
            eq_chain.order.return_value.range.return_value.execute.return_value = MagicMock(
                data=daily_rows
            )
            # C3 topic H: keyset series load (first page, then an empty page).
            eq_chain.order.return_value.limit.return_value.execute.return_value = MagicMock(
                data=daily_rows
            )
            eq_chain.gt.return_value.order.return_value.limit.return_value.execute.return_value = (
                MagicMock(data=[])
            )
            eq_chain.order.return_value.execute.return_value = MagicMock(data=daily_rows)
        elif name == "strategy_analytics":
            tbl.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = MagicMock(
                data={"data_quality_flags": {}}
            )

            def _upsert(payload: object, **kw: object) -> MagicMock:
                if (
                    events is not None
                    and isinstance(payload, dict)
                    and str(payload.get("computation_status", "")).startswith("complete")
                ):
                    events.append("scalar_complete_upsert")
                return MagicMock(execute=MagicMock())

            tbl.upsert.side_effect = _upsert
        elif name == "strategy_analytics_series":
            def _delete() -> MagicMock:
                rec: dict[str, dict] = {"filters": {}}
                chain = MagicMock()

                def _eq(col: str, val: object) -> MagicMock:
                    rec["filters"][f"eq:{col}"] = val
                    return chain

                chain.eq.side_effect = _eq
                chain.execute.return_value = MagicMock()
                if deletes is not None:
                    deletes.append(rec)
                return chain

            tbl.delete.side_effect = _delete
        else:
            tbl.upsert.return_value = MagicMock(execute=MagicMock())
        return tbl

    sb.table.side_effect = _table

    def _rpc(name: str, payload: dict) -> MagicMock:
        if (
            events is not None
            and name == "upsert_strategy_analytics_series_batch"
            and "cash_settlement" in payload.get("p_kinds", {})
        ):
            events.append("cash_series_persist")
        return MagicMock(execute=MagicMock())

    sb.rpc.side_effect = _rpc
    return sb


@pytest.mark.asyncio
async def test_cash_series_persists_before_complete_scalar_upsert() -> None:
    """D5 ordering (105-04): the cash_settlement SERIES row is persisted BEFORE the
    strategy_analytics scalar/status flip, so a `complete` scalar never exists without
    its series (mirrors test_stitch_composite_job.test_mtm_series_persists_before_done_
    scalar_write). Neuter: move the persist_basis_series call AFTER
    db_execute(_mark_complete) in run_csv_strategy_analytics → the ordering assert
    reddens."""
    from services.analytics_runner import run_csv_strategy_analytics

    events: list[str] = []
    rows = [{"date": f"2024-01-0{d}", "daily_return": 0.01} for d in range(1, 6)]
    sb = _make_recording_supabase_mock(rows, events=events, api_key_id=None)

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        result = await run_csv_strategy_analytics("s")

    assert result["status"] == "complete"
    assert "cash_series_persist" in events, (
        "the cash_settlement series row must be persisted (D5)"
    )
    assert "scalar_complete_upsert" in events, "the scalar/status flip must fire"
    assert events.index("cash_series_persist") < events.index("scalar_complete_upsert"), (
        "D5: the cash series row must be persisted BEFORE the scalar/status flip; "
        f"got order {events!r}"
    )


@pytest.mark.asyncio
async def test_terminal_failure_heals_cash_series_row() -> None:
    """D3 SECONDARY (105-04): when the CSV runner hits the unrecoverable catch-all
    (the shared derive raises mid-compute), the terminal arm heal-DELETEs the
    cash_settlement series row so a stale row from a prior longer-history derive never
    outlives the authoritative 'failed' stamp. DEFENSE-IN-DEPTH (the Plan-02 read gate
    is the primary guarantee). Neuter: remove the persist_basis_series(result=None)
    heal from the catch-all → the strategy_analytics_series delete vanishes → reddens."""
    from services.analytics_runner import run_csv_strategy_analytics

    deletes: list[dict] = []
    rows = [{"date": f"2024-01-0{d}", "daily_return": 0.01} for d in range(1, 6)]
    sb = _make_recording_supabase_mock(rows, deletes=deletes, api_key_id=None)

    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               side_effect=RuntimeError("transient blip mid-compute")):
        with pytest.raises(CsvComputationFailed) as exc:
            await run_csv_strategy_analytics("s")

    assert exc.value.error_kind == "unknown"
    assert exc.value.message == "500: CSV analytics computation failed"
    assert len(deletes) == 1, (
        f"the terminal arm must heal-delete the cash series exactly once; got {deletes!r}"
    )
    assert deletes[0]["filters"].get("eq:kind") == "cash_settlement"
    assert deletes[0]["filters"].get("eq:strategy_id") == "s"


@pytest.mark.asyncio
async def test_success_rebuild_drops_the_last_success_snapshot() -> None:
    """Phase 190 plan 09 (D-02, SC-3, SC-6). A derive prestamp carries
    ``data_quality_flags.last_success_snapshot`` (the last success's flags, bound to its
    ``computed_at``) so the factsheet can show the stored numbers beside the flags that
    describe them while a re-run is in flight. The snapshot must live ONLY from a derive
    hop to the next success: a success writes a top-level ``cumulative_method`` and the
    reader then prefers the live flags. If the success rebuild copied the snapshot
    forward it would nest one snapshot inside the next on every re-run and a stale copy
    would outlive the window it exists for. Neuter (copy ``existing_flags`` snapshot into
    the rebuild) -> the key survives -> this reddens."""
    prestamp = {
        "csv_source": True,
        "last_success_snapshot": {
            "computed_at": "2026-11-01T10:00:00.123456+00:00",
            "flags": {"csv_source": True, "cumulative_method": "geometric"},
        },
    }
    payload, dq = await _run_single_key_completed_flags(_make_metrics_result(), prestamp)
    assert "last_success_snapshot" not in dq, (
        "the success rebuild must drop the snapshot; it lives from a derive to the next success"
    )
    assert isinstance(dq.get("cumulative_method"), str) and dq["cumulative_method"]
    assert "last_success_snapshot" not in payload


@pytest.mark.asyncio
async def test_mtm_degrade_reason_survives_finalizer_single_key() -> None:
    """Review round 1 (SFH-01), the CSV rebuild layer. The single-key derive prestamps the
    superseded MTM degrade cause in ``mtm_degrade_reason`` beside the options reason, and this
    run rebuilds data_quality_flags wholesale seconds later. A carry that dropped it would turn a
    self-healing timeout back into a steady "not valued at market prices" on the factsheet.
    Neuter (delete the present-only carry of ``mtm_degrade_reason``) -> wiped -> RED."""
    from services.analytics_runner import run_csv_strategy_analytics
    from services.stitch_composite import MTM_REASON_OPTIONS, MTM_REASON_SECOND_PASS_TIMEOUT

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={
            "csv_source": True,
            "mtm_gated_reason": MTM_REASON_OPTIONS,
            "mtm_degrade_reason": MTM_REASON_SECOND_PASS_TIMEOUT,
        },
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("single-key-degraded-options-book-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    dq = completed[0].args[0]["data_quality_flags"]
    assert dq.get("mtm_degrade_reason") == MTM_REASON_SECOND_PASS_TIMEOUT, dq
    assert dq.get("mtm_gated_reason") == MTM_REASON_OPTIONS, "the withhold slot is unchanged"


@pytest.mark.asyncio
async def test_mtm_degrade_reason_dropped_on_composite_to_single() -> None:
    """Review round 1 (SFH-01): the ``_was_composite`` exclusion applies to the degrade key as it
    does to ``mtm_gated_reason``. A composite-era degrade cause is no verdict on the new
    single-key headline. Neuter (drop ``and not _was_composite`` for the degrade key) -> RED."""
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1",
        existing_flags={
            "csv_source": True,
            "composite": True,
            "mtm_gated_reason": "unsmoothed_options_book",
            "mtm_degrade_reason": "mtm_second_pass_timeout",
        },
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(None, True))), \
         patch("services.basis_series.compute_all_metrics",
               return_value=_make_metrics_result()):
        await run_csv_strategy_analytics("was-composite-degrade-uuid")

    sa = sb.table("strategy_analytics")
    completed = [
        c for c in sa.upsert.call_args_list
        if isinstance(c.args[0], dict)
        and str(c.args[0].get("computation_status", "")).startswith("complete")
    ]
    assert completed, "expected a completed headline upsert"
    assert "mtm_degrade_reason" not in completed[0].args[0]["data_quality_flags"]
