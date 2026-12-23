"""Tests for analytics-service/main_worker.py tick functions.

The worker runs three interleaved asyncio loops (dispatch, watchdog, daily
enqueue). Each loop's body is factored into a testable `*_tick()` function.
These tests call the tick functions directly — they never run the infinite
loops, never sleep, and never hit real exchanges or DB.

The three tick tests:
  1. dispatch_tick — claims jobs, dispatches, calls mark_done / mark_failed
  2. watchdog_tick — calls reset_stalled_compute_jobs with per-kind JSONB
  3. daily_enqueue_tick — calls enqueue_poll_positions_for_all_strategies

Plus a shutdown-signal test that verifies the SHUTDOWN event stops the loops.
"""

import asyncio
import inspect
import json
import logging
import pathlib
import re
import time
import types
from contextlib import contextmanager
from typing import Any, Iterator
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# main_worker is a top-level module (not in services/) so it's importable
# directly via the pythonpath=. in pytest.ini.
#
# JOB-04 (Phase 143): the module object itself is needed, not just its
# functions — the Sentry tests below patch `main_worker.sentry_sdk` and
# `main_worker.init_sentry` by attribute, which is only possible against the
# module (see the module-vs-from import discipline recorded at main.py:16-20).
import main_worker
from main_worker import (
    daily_enqueue_tick,
    dispatch_tick,
    watchdog_tick,
    WATCHDOG_PER_KIND_OVERRIDES,
)
from services.job_worker import DispatchOutcome, DispatchResult


@pytest.fixture(autouse=True)
def _claim_rpc_latch_is_test_scoped() -> Iterator[None]:
    """Make the claim-RPC fallback latch test-scoped for every test in this file.

    `main_worker._FALLBACK_CLAIM_RPC` / `_FALLBACK_LATCHED_AT` are process-wide
    and, once a structured 42883 latches them, stay set for
    `_FALLBACK_REPROBE_INTERVAL_S` (300 s of `time.monotonic()`). While set,
    `dispatch_tick` skips the priority claim RPC. A test that latches therefore
    broke whichever test the SAME process ran next and did not reset it
    (`test_role_interactive_excludes_backfill_kinds`,
    `test_last_tick_advances_between_jobs`). Serial file order hid this because
    a reset always happened to sit between a latching test and those victims;
    xdist's `--dist loadgroup` schedules every ungrouped test as its own unit,
    so a worker can run them back to back.

    Reset on the way IN (every test starts from the production default, so no
    test depends on what ran before it) and restore on the way OUT (nothing this
    file latches survives it). Scoped to this module deliberately: the latch is
    only SET here. The other two files that drive it
    (`test_job07_reaper_off_worker_loop.py`, `test_worker_isolation_e2e.py`)
    already save and restore it themselves, so a conftest-wide fixture would
    cover nothing that is not covered.
    """
    saved = (main_worker._FALLBACK_CLAIM_RPC, main_worker._FALLBACK_LATCHED_AT)
    main_worker._FALLBACK_CLAIM_RPC = False
    main_worker._FALLBACK_LATCHED_AT = 0.0
    try:
        yield
    finally:
        main_worker._FALLBACK_CLAIM_RPC, main_worker._FALLBACK_LATCHED_AT = saved


@pytest.fixture(autouse=True)
def page_final() -> Iterator[AsyncMock]:
    """Replace the final-failure alert (Phase 306) for every test of this file: it can
    read the database, and it captures through the shared ``sentry_sdk`` module that
    tests here patch and count."""
    with patch("main_worker.page_final_job_failure", new=AsyncMock()) as helper:
        yield helper


# ---------------------------------------------------------------------------
# dispatch_tick
# ---------------------------------------------------------------------------

class TestDispatchTick:
    """dispatch_tick claims up to batch_size jobs via supabase RPC and
    dispatches each one. On DONE, calls mark_compute_job_done. On FAILED,
    calls mark_compute_job_failed. On DEFERRED, the handler already
    called defer_compute_job — no mark call.
    """

    @pytest.mark.asyncio
    async def test_zero_claimed_jobs_no_dispatch(self) -> None:
        """If claim_compute_jobs returns 0 rows, dispatch must never be
        called, and no mark_* calls happen."""
        mock_supabase = MagicMock()
        mock_rpc_chain = MagicMock()
        mock_rpc_chain.execute.return_value = MagicMock(data=[])
        mock_supabase.rpc.return_value = mock_rpc_chain

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()) as mock_dispatch:
            await dispatch_tick("worker-test-1")

        mock_dispatch.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_three_jobs_all_done(self) -> None:
        """3 claimed jobs, all dispatched, all return DONE → mark_done
        called 3 times, mark_failed called 0 times."""
        jobs = [
            {"id": f"job-{i}", "kind": "sync_trades", "strategy_id": f"s-{i}"}
            for i in range(3)
        ]
        mock_supabase = MagicMock()
        # claim_compute_jobs returns the 3 jobs
        claim_chain = MagicMock()
        claim_chain.execute.return_value = MagicMock(data=jobs)
        # mark_done and mark_failed
        mark_chain = MagicMock()
        mark_chain.execute.return_value = MagicMock(data=None)
        mock_supabase.rpc.return_value = claim_chain

        # After the first claim call, switch rpc to return mark_chain for
        # subsequent calls (mark_done / mark_failed). Phase 12 / METRICS-14:
        # claim path now goes through claim_compute_jobs_with_priority
        # (migration 086) — the legacy claim_compute_jobs name no longer
        # appears in main_worker.py's call site.
        call_count = 0

        def _rpc_side_effect(name: str, params: dict):
            nonlocal call_count
            call_count += 1
            if name == "claim_compute_jobs_with_priority":
                return claim_chain
            return mark_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-test-2")

        # Should have: 1 claim call + 3 mark_done calls = 4 total RPC calls
        rpc_calls = mock_supabase.rpc.call_args_list
        rpc_names = [c.args[0] for c in rpc_calls]
        assert rpc_names.count("claim_compute_jobs_with_priority") == 1
        assert rpc_names.count("mark_compute_job_done") == 3
        assert "mark_compute_job_failed" not in rpc_names
        # H-0776: make the call_count bookkeeping load-bearing instead of
        # dead scaffolding. The side-effect fires once per supabase.rpc()
        # call, so 1 claim + 3 mark_done = 4 — this pins that dispatch_tick
        # issues exactly one mark RPC per dispatched job (no extra probes,
        # no missed marks) independently of the name-count assertions above.
        assert call_count == 4, (
            f"expected 1 claim + 3 mark RPC calls = 4, got {call_count}"
        )

    @pytest.mark.asyncio
    async def test_dispatch_raising_exception_marks_failed(self) -> None:
        """If dispatch itself raises (not returns FAILED — actually raises),
        dispatch_tick's except handler must call mark_compute_job_failed
        with 'unknown' kind."""
        jobs = [{"id": "job-crash", "kind": "sync_trades", "strategy_id": "s-crash"}]
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=None)

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                claim = MagicMock()
                claim.execute.return_value = MagicMock(data=jobs)
                return claim
            return chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        async def _explode(job: dict) -> DispatchResult:
            raise RuntimeError("worker-level crash that bypasses classify")

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_explode):
            await dispatch_tick("worker-test-3")

        # Find the mark_compute_job_failed call
        fail_calls = [
            c for c in mock_supabase.rpc.call_args_list
            if c.args[0] == "mark_compute_job_failed"
        ]
        assert len(fail_calls) == 1
        params = fail_calls[0].args[1]
        assert params["p_job_id"] == "job-crash"
        assert params["p_error_kind"] == "unknown"

    @pytest.mark.asyncio
    async def test_dispatch_deferred_no_mark(self) -> None:
        """If dispatch returns DEFERRED, no mark_* call is made — the
        handler already deferred via defer_compute_job RPC."""
        jobs = [{"id": "job-defer", "kind": "sync_trades", "strategy_id": "s-defer"}]
        mock_supabase = MagicMock()

        def _rpc_side_effect(name: str, params: dict):
            chain = MagicMock()
            if name == "claim_compute_jobs_with_priority":
                chain.execute.return_value = MagicMock(data=jobs)
            else:
                chain.execute.return_value = MagicMock(data=None)
            return chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DEFERRED)),
             ):
            await dispatch_tick("worker-test-defer")

        rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "mark_compute_job_done" not in rpc_names
        assert "mark_compute_job_failed" not in rpc_names

    # Regression: ISSUE-001 — healthz reported "stale" forever when the
    # worker was polling an empty queue. dispatch_tick used to early-return
    # at `if not jobs: return` before updating main_worker_healthz.LAST_TICK_AT.
    # Found by /qa on 2026-04-20
    # Report: .gstack/qa-reports/qa-report-quantalyze-phase-06-2026-04-20.md
    @pytest.mark.asyncio
    async def test_empty_claim_still_bumps_healthz_last_tick(self) -> None:
        """Idle worker (zero claimed jobs) must still update
        main_worker_healthz.LAST_TICK_AT — an empty queue is a healthy state,
        not a stale one."""
        import main_worker_healthz

        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[])
        mock_supabase.rpc.return_value = chain

        # M-0738: LAST_TICK_AT is a module global read by healthz-probe code
        # elsewhere. Snapshot + restore in try/finally so this test's
        # mutation can't leak test-order-dependent state into downstream
        # tests (or other files) that read the same global.
        _saved_tick = main_worker_healthz.LAST_TICK_AT
        try:
            main_worker_healthz.LAST_TICK_AT = 0.0
            before = main_worker_healthz.LAST_TICK_AT

            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=AsyncMock()):
                await dispatch_tick("worker-test-idle")

            after = main_worker_healthz.LAST_TICK_AT
            assert after > before, (
                "dispatch_tick with zero claimed jobs must still update "
                "LAST_TICK_AT; otherwise healthz lies about liveness."
            )
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved_tick

    @pytest.mark.asyncio
    async def test_non_empty_claim_bumps_healthz_last_tick(self) -> None:
        """Positive control for the idle test above — non-empty batch also
        updates LAST_TICK_AT."""
        import main_worker_healthz

        jobs = [{"id": "job-healthy", "kind": "sync_trades", "strategy_id": "s-1"}]
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=jobs)
        mock_supabase.rpc.return_value = chain

        # M-0738: snapshot + restore the global (see idle test above).
        _saved_tick = main_worker_healthz.LAST_TICK_AT
        try:
            main_worker_healthz.LAST_TICK_AT = 0.0
            before = main_worker_healthz.LAST_TICK_AT

            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch(
                     "main_worker.dispatch",
                     new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
                 ):
                await dispatch_tick("worker-test-busy")

            after = main_worker_healthz.LAST_TICK_AT
            assert after > before
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved_tick

    @pytest.mark.asyncio
    async def test_heartbeat_refreshes_last_tick_during_long_dispatch(
        self, monkeypatch
    ) -> None:
        """FLIPRETRY-04: a SINGLE dispatch that outlives STALE_THRESHOLD must NOT
        false-stale healthz. A concurrent heartbeat refreshes LAST_TICK_AT WHILE the
        dispatch is in flight, so the platform does not restart a legitimately-long
        (but alive) backfill crawl mid-flight. Pre-fix LAST_TICK_AT was stamped only
        at the TOP of the job iteration, so one long crawl froze it → 503 → restart
        loop on exactly the large accounts FLIPRETRY targets."""
        import main_worker
        import main_worker_healthz

        # Tiny interval so several heartbeats fire within a short test dispatch.
        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.02)

        jobs = [{"id": "job-slow", "kind": "derive_broker_dailies", "strategy_id": "s-slow"}]
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=jobs)
        mock_supabase.rpc.return_value = chain

        captured: dict = {}

        async def _slow_dispatch(job):
            # LAST_TICK_AT here == the top-of-iteration stamp (before the crawl).
            captured["at_start"] = main_worker_healthz.LAST_TICK_AT
            # ⛔ RENDEZVOUS, NOT A STOPWATCH. This used to `asyncio.sleep(0.15)` and
            # rely on the heartbeat's 20 ms timer being registered and due before the
            # dispatch's own 150 ms timer; a loop starved between those two
            # registrations ended the dispatch first and the heartbeat never got to
            # refresh anything. The dispatch now stays in flight, yielding, until the
            # heartbeat has refreshed LAST_TICK_AT (bounded at 5 s so a heartbeat that
            # never fires fails the assertion below instead of hanging).
            deadline = time.monotonic() + 5.0
            while (
                main_worker_healthz.LAST_TICK_AT <= captured["at_start"]
                and time.monotonic() < deadline
            ):
                await asyncio.sleep(0.005)
            return DispatchResult(outcome=DispatchOutcome.DONE)

        _saved_tick = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=_slow_dispatch):
                await dispatch_tick("worker-hb")
            # The heartbeat advanced LAST_TICK_AT DURING the dispatch, past the
            # stamp captured at dispatch start — proving mid-dispatch liveness.
            assert "at_start" in captured
            assert main_worker_healthz.LAST_TICK_AT > captured["at_start"], (
                "the heartbeat must refresh LAST_TICK_AT during a long dispatch; "
                "otherwise a legit >90s crawl false-stales healthz."
            )
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved_tick

    @pytest.mark.asyncio
    async def test_heartbeat_cancelled_after_dispatch_no_leak(self, monkeypatch) -> None:
        """The heartbeat task is cancelled in `finally`, so it never outlives its
        job (no orphan task bumping LAST_TICK_AT after dispatch returns)."""
        import main_worker
        import main_worker_healthz

        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.01)
        jobs = [{"id": "job-fast", "kind": "sync_trades", "strategy_id": "s-1"}]
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=jobs)
        mock_supabase.rpc.return_value = chain

        _saved_tick = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch(
                     "main_worker.dispatch",
                     new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
                 ):
                await dispatch_tick("worker-hb-cancel")
            frozen = main_worker_healthz.LAST_TICK_AT
            # No live heartbeat remains: after a few intervals the tick must NOT move.
            await asyncio.sleep(0.05)
            assert main_worker_healthz.LAST_TICK_AT == frozen
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved_tick

    # METRICS-14 / Plan 12-07: priority-aware claim path. The throttle MUST
    # live in the claim path (dispatch_tick), not in dispatch() — by the time
    # dispatch runs, the row is already claimed. Phase 12 SC#4: live
    # sync_trades jobs do not queue behind backfill on Phase 12 deploy.
    # See migration 086 for the RPC contract; see 12-RESEARCH.md §5d for
    # the throttle-location correction.
    @pytest.mark.asyncio
    async def test_dispatch_tick_calls_priority_rpc(self) -> None:
        """METRICS-14: dispatch_tick uses claim_compute_jobs_with_priority
        (migration 086) and NOT the legacy claim_compute_jobs RPC."""
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[])
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            await dispatch_tick("worker-test-priority")

        called_rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs_with_priority" in called_rpc_names, (
            f"Expected claim_compute_jobs_with_priority to be called; "
            f"got: {called_rpc_names}"
        )
        assert "claim_compute_jobs" not in called_rpc_names, (
            f"Legacy claim_compute_jobs RPC must NOT be called after the "
            f"Phase 12 / METRICS-14 swap; got: {called_rpc_names}"
        )

    # METRICS-14 (+ BACKBONE-05 update): confirm the new RPC is called with
    # the right parameter shape. Migration 086 ships the 2-arg signature
    # (p_batch_size INTEGER, p_worker_id TEXT); migration 104 (Phase 19)
    # extends it with `p_unified_backbone_active BOOLEAN DEFAULT NULL`.
    # The dispatch loop now passes all three so 104 can stamp the metadata
    # snapshot used by drain semantics. A wrong shape would cause a
    # PostgREST error at runtime even though the RPC name is correct.
    @pytest.mark.asyncio
    async def test_dispatch_tick_priority_rpc_param_shape(self) -> None:
        """The priority-aware RPC is called with batch_size=5, the
        worker_id passed through, and p_unified_backbone_active as a
        constant True (Phase 106: backbone permanent-on; the former
        per-tick is_unified_backbone_active() read is now a literal True,
        claim-RPC signature unchanged)."""
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[])
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            await dispatch_tick("worker-test-shape")

        priority_calls = [
            c for c in mock_supabase.rpc.call_args_list
            if c.args[0] == "claim_compute_jobs_with_priority"
        ]
        assert len(priority_calls) == 1
        params = priority_calls[0].args[1]
        assert params == {
            "p_batch_size": 5,
            "p_worker_id": "worker-test-shape",
            "p_unified_backbone_active": True,
        }


# ---------------------------------------------------------------------------
# watchdog_tick
# ---------------------------------------------------------------------------

class TestWatchdogTick:
    """watchdog_tick calls reset_stalled_compute_jobs with the per-kind
    overrides JSONB. The RPC lives in migration 033."""

    @pytest.mark.asyncio
    async def test_calls_rpc_with_overrides(self) -> None:
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=0)
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await watchdog_tick()

        mock_supabase.rpc.assert_called_once()
        call_args = mock_supabase.rpc.call_args
        assert call_args.args[0] == "reset_stalled_compute_jobs"
        params = call_args.args[1]
        assert params["p_stale_threshold"] == "10 minutes"
        # Per-kind overrides must be passed as a native dict so PostgREST
        # coerces it to a JSONB object. A stringified JSON would land as a
        # JSONB scalar and break jsonb_object_keys() inside the RPC.
        overrides = params["p_per_kind_overrides"]
        assert isinstance(overrides, dict), (
            f"overrides must be dict (not str) to coerce to JSONB object; got {type(overrides).__name__}"
        )
        # Watchdog thresholds must EXCEED the corresponding handler timeout —
        # see TestWatchdogInvariant for the source-of-truth invariant. Bumped
        # sync_trades 10→20m and compute_portfolio 10→15m after a wizard hang
        # caused by sync_trades retrying past the watchdog instead of failing.
        # audit-2026-05-07 P97 / G12.A.2 (mig 117): bumped sync_trades 20→30m
        # so OKX backfills (legitimately 12+ min) don't routinely trip the
        # watchdog and trigger Race A 2-worker overlap.
        assert overrides["sync_trades"] == "30 minutes"
        assert overrides["poll_positions"] == "5 minutes"
        assert overrides["compute_portfolio"] == "15 minutes"
        # 166.5.1 / D-03: derive_allocator_equity runs past the 10-minute
        # default in PROD (max 10:03.9 claim-to-done), so it needs its own.
        assert overrides["derive_allocator_equity"] == "20 minutes"

    @pytest.mark.asyncio
    async def test_derive_allocator_equity_run_at_measured_claim_age_is_not_reset_under_the_runner(
        self,
    ) -> None:
        """QUANTALYZE-2A / QUANTALYZE-A reproduction (166.5.1 CONTEXT root cause C, D-05).

        A derive_allocator_equity run whose claim age is BATCH_CLAIM_AGE_FLOOR_S
        (twice the 600 s ceiling the PROD sample was capped at; the sample is
        MEASURED_WHOLE_BATCH_MAX_S = 606 s, see the constants above) and which
        its runner is still working must stay 'running'. That age is past the
        old 10-minute default, which reset the run to 'pending' and made the
        runner's mark refuse (P0002): the finished result was lost or run
        twice. It is also well past a bare 11-minute override, so an override
        below the measured batch bound fails here.

        WHAT THIS MODELS. It runs the real ``watchdog_tick()`` against a
        mocked rpc and captures ``p_stale_threshold`` / ``p_per_kind_overrides``
        exactly as sent. It then applies the threshold-selection rule of
        ``reset_stalled_compute_jobs`` as defined in migration
        20260516104201_compute_jobs_audit_2026_05_07_residual.sql: a per-kind
        pass when the kind key is in ``p_per_kind_overrides`` (threshold =
        the override), otherwise the default pass (threshold =
        ``p_stale_threshold``), each matching ``status = 'running' AND
        claimed_at < now() - threshold``. It also models the mark functions'
        refusal of a row that is no longer 'running'.

        WHAT THIS DOES NOT COVER. It does not execute the SQL, so a later
        migration that changes the selection rule is not caught here. It does
        not cover a claim age above BATCH_CLAIM_AGE_FLOOR_S: a run behind slow
        15-minute derive_broker_dailies batch-mates can still pass 20 minutes
        (SC-3 is partly met, TODOS ``[166.5.1-DERIVE-BATCH-RESET-RESIDUAL]``).
        It does not cover the mark RPCs' own SQL or the claim-token 55006 fence.

        2026-11-23: Phase 227 HEAL-02 closed that residual with the claim renewal
        (``renew_compute_job_claims``, called by dispatch_tick before each dispatch
        and from its heartbeat); the renewal itself is covered by TestClaimFence and
        TestHeartbeatClaimRenewal below and by the SQL gate arm R1 of
        supabase/tests/test_compute_job_claim_renewal.sql. The text above stays as
        lineage.
        """
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=0)
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await watchdog_tick()

        params = mock_supabase.rpc.call_args.args[1]
        default_threshold = params["p_stale_threshold"]
        overrides = params["p_per_kind_overrides"]

        row = {"kind": "derive_allocator_equity", "status": "running"}
        claim_age_seconds = BATCH_CLAIM_AGE_FLOOR_S

        # The age must be one the old default would have reset, or the test
        # proves nothing about the override.
        assert claim_age_seconds > _watchdog_seconds(default_threshold)

        threshold = overrides.get(row["kind"], default_threshold)
        if claim_age_seconds > _watchdog_seconds(threshold):
            row["status"] = "pending"

        # The runner finishes and marks. The mark is accepted only while the
        # row is still 'running' (otherwise P0002 is raised).
        mark_accepted = row["status"] == "running"

        assert mark_accepted and row["status"] == "running", (
            "QUANTALYZE-2A/A: a derive_allocator_equity run claimed "
            f"{claim_age_seconds}s ago was reset to {row['status']!r} by the "
            f"watchdog (threshold {threshold!r}) while its runner was still "
            "working, so the runner's mark would be refused (P0002). Give the "
            "kind a WATCHDOG_PER_KIND_OVERRIDES entry of at least "
            f"{BATCH_CLAIM_AGE_FLOOR_S}s (twice the {OLD_RESET_CEILING_S}s "
            f"ceiling of the {MEASURED_WHOLE_BATCH_MAX_S}s PROD sample)."
        )

    @pytest.mark.asyncio
    async def test_overrides_encode_as_jsonb_object_not_scalar(self) -> None:
        """H-0773: the JSONB-scalar prod bug.

        The fix dropped json.dumps() because passing a stringified dict to
        PostgREST encodes as a JSONB *scalar* (a JSON string), and the RPC's
        jsonb_object_keys(p_per_kind_overrides) then raises
        'cannot call jsonb_object_keys on a scalar'. The isinstance(dict)
        check above proves the Python type, but NOT the over-the-wire JSON
        shape that actually trips Postgres.

        PostgREST serializes RPC params with json.dumps. We replay that
        serialization on the exact object passed and assert the encoded form
        round-trips to a JSON OBJECT (`{...}`), not a JSON string scalar
        (`"{...}"`). A regression that re-wraps the dict in json.dumps()
        before the RPC call makes this fail because the param would encode
        as a double-escaped string scalar.
        """
        import json

        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=0)
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await watchdog_tick()

        params = mock_supabase.rpc.call_args.args[1]
        param_value = params["p_per_kind_overrides"]

        # Emulate the PostgREST wire encoding of the RPC body.
        encoded = json.dumps({"p_per_kind_overrides": param_value})
        decoded = json.loads(encoded)["p_per_kind_overrides"]

        # Decoded back to a dict (JSONB object) — NOT a str (JSONB scalar)
        # which is what json.dumps()-then-send would produce.
        assert isinstance(decoded, dict), (
            "p_per_kind_overrides must encode as a JSON object so Postgres "
            "stores a JSONB object; a stringified dict encodes as a JSON "
            "string scalar and trips jsonb_object_keys() in the RPC."
        )
        # The raw JSON fragment for this key must open with '{', not '\"' —
        # i.e. an object literal, not a quoted string.
        key_pos = encoded.index('"p_per_kind_overrides"')
        colon_pos = encoded.index(":", key_pos)
        first_non_space = encoded[colon_pos + 1:].lstrip()[0]
        assert first_non_space == "{", (
            f"JSONB value must be an object literal; got leading {first_non_space!r}"
        )


# ---------------------------------------------------------------------------
# daily_enqueue_tick
# ---------------------------------------------------------------------------

class TestDailyEnqueueTick:
    """daily_enqueue_tick calls enqueue_poll_positions_for_all_strategies
    and logs the returned count."""

    @pytest.mark.asyncio
    async def test_calls_rpc_and_returns_count(self) -> None:
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=7)
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await daily_enqueue_tick()

        mock_supabase.rpc.assert_called_once_with(
            "enqueue_poll_positions_for_all_strategies", {}
        )
        chain.execute.assert_called_once()


# ---------------------------------------------------------------------------
# Shutdown signal
# ---------------------------------------------------------------------------

class TestShutdown:
    """The SHUTDOWN asyncio.Event must cause all loops to exit cleanly when
    set. We test this by running a loop with a near-zero interval and
    setting SHUTDOWN shortly after."""

    @pytest.mark.asyncio
    async def test_dispatch_loop_exits_on_shutdown(self) -> None:
        from main_worker import dispatch_loop, SHUTDOWN

        # H-0774: SHUTDOWN is a module-GLOBAL asyncio.Event. This test sets
        # it mid-body; if the body raised between set() and the cleanup
        # clear() (e.g. asyncio.wait timing out, an internal assertion),
        # SHUTDOWN would stay set and EVERY downstream test whose code awaits
        # a *_loop would exit immediately — an invisible, test-order-dependent
        # cross-contamination. try/finally guarantees restoration on any exit
        # path (assertion failure, CancelledError, KeyboardInterrupt).
        SHUTDOWN.clear()  # start from a known-clear state
        try:
            mock_supabase = MagicMock()
            chain = MagicMock()
            chain.execute.return_value = MagicMock(data=[])
            mock_supabase.rpc.return_value = chain

            async def _set_shutdown_soon():
                await asyncio.sleep(0.05)
                SHUTDOWN.set()

            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=AsyncMock()):
                # Run the loop with a very short interval so it ticks fast
                loop_task = asyncio.create_task(
                    dispatch_loop("test-worker", interval=0.01)
                )
                shutdown_task = asyncio.create_task(_set_shutdown_soon())

                # The loop must finish within a reasonable window
                done, pending = await asyncio.wait(
                    {loop_task, shutdown_task}, timeout=2.0
                )
                for p in pending:
                    p.cancel()

            assert loop_task.done(), "dispatch_loop did not exit within timeout"
        finally:
            # Guaranteed restoration so a failure above can't leave the
            # global SHUTDOWN set for the rest of the suite.
            SHUTDOWN.clear()


# ---------------------------------------------------------------------------
# Loop-level failure isolation + daily_enqueue_loop shutdown (M-1003)
# ---------------------------------------------------------------------------

class TestLoopFailureIsolation:
    """M-1003 (audit-2026-05-07 / reverify-2026-05-25).

    The three worker loops (dispatch_loop / watchdog_loop / daily_enqueue_loop)
    each wrap their tick in `try/except Exception` (`# noqa: BLE001`) so a
    single tick failure is logged but does NOT crash the gather — the worker
    must survive a transient DB blip and keep ticking. The tick functions
    themselves are covered (TestDispatchTick etc.) and dispatch_loop's
    SHUTDOWN exit is covered (TestShutdown), but the loop-level failure
    ISOLATION and daily_enqueue_loop's SHUTDOWN exit / initial-tick-failure
    paths were untested. A regression that let a tick exception escape the
    loop body (e.g. narrowing the except, or moving the wait_for outside the
    try) would crash the whole worker on the first transient error.

    Each test uses a near-zero interval and arms SHUTDOWN so the infinite loop
    terminates deterministically without sleeping a real interval.

    SHUTDOWN is a module-GLOBAL `asyncio.Event` created at import time, so it
    binds to the FIRST event loop that awaits it. pytest-asyncio gives each
    test a fresh loop, so a second SHUTDOWN-awaiting test on a new loop hits
    `RuntimeError: bound to a different event loop`. To keep these tests loop-
    isolated, each one swaps `main_worker.SHUTDOWN` with a fresh Event created
    inside its own running loop (via `_fresh_shutdown()`), and restores the
    original module global in `finally`. The loops read `main_worker.SHUTDOWN`
    by module attribute at await-time, so the swap takes effect for the loop
    task launched after it.
    """

    @staticmethod
    def _fresh_shutdown():
        """Install a fresh asyncio.Event() (bound to the current running loop)
        as main_worker.SHUTDOWN and return (new_event, restore_fn)."""
        import main_worker

        original = main_worker.SHUTDOWN
        new_event = asyncio.Event()
        main_worker.SHUTDOWN = new_event

        def restore() -> None:
            main_worker.SHUTDOWN = original

        return new_event, restore

    @staticmethod
    async def _gate_not_run_today() -> bool:
        """Force daily_enqueue_loop's startup gate to 'not run today' so the
        initial tick fires deterministically, independent of test-DB state.

        `_daily_enqueue_already_ran_today()` makes a REAL Supabase query and
        returns True whenever a `daily_loop` poll_positions row exists for the
        current UTC day. The two daily_enqueue tests below exercise the loop's
        initial-tick isolation and SHUTDOWN-exit paths — not the DB gate — so
        without this stub they fail (ticks=0, initial tick skipped) on any
        environment whose test DB happens to hold a same-day daily_loop row.
        The gate was added after these tests (redteam-2026-05 W1) and they were
        never updated to mock it."""
        return False

    @pytest.mark.asyncio
    async def test_dispatch_loop_survives_a_tick_exception_then_exits_on_shutdown(self) -> None:
        from main_worker import dispatch_loop

        shutdown, restore = self._fresh_shutdown()
        try:
            call_count = 0

            async def _flaky_tick(_worker_id: str) -> None:
                nonlocal call_count
                call_count += 1
                if call_count == 1:
                    # First tick raises — the loop MUST log + isolate it and
                    # proceed to the wait_for branch instead of crashing.
                    raise RuntimeError("transient DB blip")
                # Second tick onward: arm shutdown so the loop terminates after
                # proving it survived the first failure.
                shutdown.set()

            with patch("main_worker.dispatch_tick", new=_flaky_tick):
                loop_task = asyncio.create_task(
                    dispatch_loop("test-worker", interval=0.01)
                )
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task.done(), "dispatch_loop hung after a tick exception"
            # The loop did NOT crash on the first raise: the tick ran at least
            # twice (the failing tick + the survivor that armed shutdown).
            assert call_count >= 2, (
                f"dispatch_loop did not continue past the failing tick "
                f"(call_count={call_count})"
            )
            # The exception did not propagate out of the loop coroutine.
            assert loop_task.exception() is None, (
                f"tick exception escaped the loop: {loop_task.exception()!r}"
            )
        finally:
            restore()

    @pytest.mark.asyncio
    async def test_watchdog_loop_survives_a_tick_exception_then_exits_on_shutdown(self) -> None:
        from main_worker import watchdog_loop

        shutdown, restore = self._fresh_shutdown()
        try:
            call_count = 0

            async def _flaky_tick() -> None:
                nonlocal call_count
                call_count += 1
                if call_count == 1:
                    raise RuntimeError("reclaim RPC blip")
                shutdown.set()

            with (
                patch("main_worker.watchdog_tick", new=_flaky_tick),
                patch("main_worker.page_readmit_exhaustions", new=AsyncMock()),
                patch("main_worker.check_in_ops_staleness", new=AsyncMock()),
            ):
                loop_task = asyncio.create_task(watchdog_loop(interval=0.01))
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task.done(), "watchdog_loop hung after a tick exception"
            assert call_count >= 2, (
                f"watchdog_loop did not continue past the failing tick "
                f"(call_count={call_count})"
            )
            assert loop_task.exception() is None, (
                f"tick exception escaped watchdog_loop: {loop_task.exception()!r}"
            )
        finally:
            restore()

    @pytest.mark.asyncio
    async def test_watchdog_loop_checks_in_on_each_pass_and_survives_it_raising(self) -> None:
        """Phase 306 D-27: the check-in runs on every pass, also when the tick and the
        readmit reader fail, and a failing check-in cannot end the loop."""
        from main_worker import watchdog_loop

        shutdown, restore = self._fresh_shutdown()
        try:
            calls = 0

            async def _check_in() -> bool:
                nonlocal calls
                calls += 1
                if calls == 3:
                    shutdown.set()
                raise RuntimeError("fixture: check-in blew up")

            failing = AsyncMock(side_effect=RuntimeError("fixture: another task blew up"))
            with (
                patch("main_worker.watchdog_tick", new=failing),
                patch("main_worker.page_readmit_exhaustions", new=failing),
                patch("main_worker.check_in_ops_staleness", new=_check_in),
            ):
                loop_task = asyncio.create_task(watchdog_loop(interval=0.01))
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task in done, "watchdog_loop hung"
            assert loop_task.exception() is None, (
                f"check-in exception escaped watchdog_loop: {loop_task.exception()!r}"
            )
            assert calls == 3, f"the check-in ran {calls} time(s) in 3 passes"
            assert failing.await_count == 6
        finally:
            restore()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("role,expect_ticks", [("backfill", 0), ("interactive", 1), ("all", 1)])
    async def test_daily_enqueue_loop_skipped_only_for_backfill_role(self, role: str, expect_ticks: int) -> None:
        # FLIP runbook Step 1 adds a SECOND worker service (WORKER_CLAIM_ROLE=
        # backfill) next to the API's merged worker, which already runs this
        # loop. If the backfill worker ran it too, every strategy would get a
        # second poll_positions job per day (the in-flight dedup does not cover
        # completed rows) — double exchange calls. Only the backfill role skips;
        # interactive/all must keep seeding, or the daily poll stops entirely.
        from main_worker import daily_enqueue_loop

        shutdown, restore = self._fresh_shutdown()
        shutdown.set()
        try:
            ticks = 0

            async def _tick() -> None:
                nonlocal ticks
                ticks += 1

            with patch("main_worker.WORKER_CLAIM_ROLE", role), \
                 patch("main_worker.daily_enqueue_tick", new=_tick), \
                 patch("main_worker._daily_enqueue_already_ran_today", new=self._gate_not_run_today):
                loop_task = asyncio.create_task(daily_enqueue_loop(interval=0.01))
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task.done(), f"daily_enqueue_loop hung for role={role}"
            assert loop_task.exception() is None
            assert ticks == expect_ticks, (
                f"role={role}: expected {expect_ticks} daily enqueue tick(s), got {ticks}"
            )
        finally:
            restore()

    @pytest.mark.asyncio
    async def test_daily_enqueue_loop_initial_tick_failure_does_not_crash_and_exits_on_shutdown(self) -> None:
        # daily_enqueue_loop runs an INITIAL tick on startup (outside the
        # while-loop) before entering the wait/tick cycle. That initial tick
        # has its own try/except; if it raised unguarded the worker's
        # asyncio.gather would crash at startup. Verify: initial tick raises →
        # loop still reaches the wait_for branch → SHUTDOWN exits it cleanly,
        # with no exception escaping.
        from main_worker import daily_enqueue_loop

        shutdown, restore = self._fresh_shutdown()
        # Arm shutdown immediately so the post-initial-tick wait_for returns at
        # once. The initial tick still fires (and raises) before the while.
        shutdown.set()
        try:
            ticks = 0

            async def _failing_initial_tick() -> None:
                nonlocal ticks
                ticks += 1
                raise RuntimeError("startup enqueue RPC down")

            with patch("main_worker.daily_enqueue_tick", new=_failing_initial_tick), \
                 patch("main_worker._daily_enqueue_already_ran_today", new=self._gate_not_run_today):
                loop_task = asyncio.create_task(
                    daily_enqueue_loop(interval=0.01)
                )
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task.done(), "daily_enqueue_loop hung after initial tick failure"
            assert ticks >= 1, "initial tick was never attempted"
            # The initial-tick exception was isolated, not propagated.
            assert loop_task.exception() is None, (
                f"initial-tick exception escaped daily_enqueue_loop: "
                f"{loop_task.exception()!r}"
            )
        finally:
            restore()

    @pytest.mark.asyncio
    async def test_daily_enqueue_loop_exits_on_shutdown(self) -> None:
        # The SHUTDOWN-exit path for daily_enqueue_loop was untested (only
        # dispatch_loop's was). With a healthy initial tick and SHUTDOWN armed,
        # the loop must run the initial tick then return promptly via the
        # wait_for(SHUTDOWN.wait()) branch — not block for a full `interval`.
        from main_worker import daily_enqueue_loop

        shutdown, restore = self._fresh_shutdown()
        shutdown.set()
        try:
            ticks = 0

            async def _ok_tick() -> None:
                nonlocal ticks
                ticks += 1

            with patch("main_worker.daily_enqueue_tick", new=_ok_tick), \
                 patch("main_worker._daily_enqueue_already_ran_today", new=self._gate_not_run_today):
                # interval is deliberately HUGE — if the loop ignored SHUTDOWN
                # and waited the interval, the 2s asyncio.wait timeout below
                # would leave the task pending and the assertion would fail.
                loop_task = asyncio.create_task(
                    daily_enqueue_loop(interval=3600.0)
                )
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task.done(), (
                "daily_enqueue_loop did not honor SHUTDOWN within the timeout "
                "(it waited the full interval instead of the wait_for race)"
            )
            assert ticks == 1, f"expected exactly one initial tick, got {ticks}"
        finally:
            restore()


# ---------------------------------------------------------------------------
# Migration 090 — partition-key dedupe contract
# ---------------------------------------------------------------------------

class TestClaimDedupe:
    """Migration 090 (claim_dedupe_partition_keys) added partition-key
    deduplication inside `claim_compute_jobs_with_priority`. When two
    eligible rows share `(kind, allocator_id)` (or any other partition
    column covered by a partial unique inflight index), the SQL function
    returns at most one of them per call, so the batch UPDATE cannot
    23505 on those indices.

    From the worker's perspective this is invisible — claim just returns
    fewer rows than the queue depth. These tests capture that contract:
    when the SQL dedupes, dispatch_tick still processes the survivor
    cleanly and does not assume `len(jobs) == p_batch_size`. The actual
    SQL regression is gated by the migration's structural DO block (see
    supabase/migrations/20260428190907_claim_dedupe_partition_keys.sql) plus the
    one-shot live test recorded in the v0.17.0.2 deploy report.
    """

    @pytest.mark.asyncio
    async def test_partial_batch_from_dedupe_dispatches_survivor(self) -> None:
        """When claim returns 1 row (the dedupe winner) instead of 2 rows
        sharing a partition, dispatch must still be called for the
        survivor and mark_done must fire exactly once."""
        survivor = {
            "id": "rescore-survivor",
            "kind": "rescore_allocator",
            "allocator_id": "alloc-shared",
        }
        mock_supabase = MagicMock()
        claim_chain = MagicMock()
        claim_chain.execute.return_value = MagicMock(data=[survivor])
        mark_chain = MagicMock()
        mark_chain.execute.return_value = MagicMock(data=None)

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return claim_chain
            return mark_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ) as mock_dispatch:
            await dispatch_tick("worker-dedupe-test")

        mock_dispatch.assert_awaited_once()
        rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert rpc_names.count("claim_compute_jobs_with_priority") == 1
        assert rpc_names.count("mark_compute_job_done") == 1
        assert rpc_names.count("mark_compute_job_failed") == 0

    @pytest.mark.asyncio
    async def test_partial_batch_forwards_the_survivor_row_to_dispatch(self) -> None:
        """Audit closure M-1125: the test above asserts dispatch is awaited
        ONCE but never that the SURVIVOR row is what reached dispatch. If
        dispatch_tick had a bug indexing the claim result wrong (e.g. forwarded
        a stale/empty dict after dedupe), `assert_awaited_once()` still passes.
        Bind the IDENTITY of the forwarded job: dispatch must receive the exact
        survivor dict (id='rescore-survivor'), not just be called once."""
        survivor = {
            "id": "rescore-survivor",
            "kind": "rescore_allocator",
            "allocator_id": "alloc-shared",
        }
        mock_supabase = MagicMock()
        claim_chain = MagicMock()
        claim_chain.execute.return_value = MagicMock(data=[survivor])
        mark_chain = MagicMock()
        mark_chain.execute.return_value = MagicMock(data=None)

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return claim_chain
            return mark_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ) as mock_dispatch:
            await dispatch_tick("worker-dedupe-survivor-id")

        # The job forwarded to dispatch must BE the survivor (first positional).
        mock_dispatch.assert_awaited_once()
        forwarded_job = mock_dispatch.await_args.args[0]
        assert forwarded_job["id"] == "rescore-survivor", (
            f"dispatch received the wrong job after dedupe: {forwarded_job!r}"
        )
        assert forwarded_job == survivor

    @pytest.mark.asyncio
    async def test_empty_claim_after_dedupe_no_dispatch(self) -> None:
        """If dedupe + concurrent locks reduce the batch to zero rows
        (worker A locks the partition winner, worker B's claim returns
        empty), dispatch_tick must early-exit cleanly with no mark_*
        calls."""
        mock_supabase = MagicMock()
        claim_chain = MagicMock()
        claim_chain.execute.return_value = MagicMock(data=[])
        mock_supabase.rpc.return_value = claim_chain

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()) as mock_dispatch:
            await dispatch_tick("worker-dedupe-empty")

        mock_dispatch.assert_not_awaited()
        rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert rpc_names == ["claim_compute_jobs_with_priority"]


# ---------------------------------------------------------------------------
# Audit closure M-0739 — every dispatch_tick test uses kind='sync_trades'.
# dispatch_tick also handles non-sync_trades kinds (e.g.
# compute_analytics_from_csv). The PER-KIND HANDLER routing is covered in
# test_job_worker.py::test_dispatch_routes_*. The gap THIS test fills is at
# the dispatch_tick layer: dispatch_tick must forward a non-sync_trades row
# to dispatch() UNCHANGED — it must not silently filter/drop non-sync_trades
# kinds from the claim batch (which would no-op them while sync_trades tests
# stay green).
# ---------------------------------------------------------------------------


class TestDispatchTickKindAgnostic:
    @pytest.mark.asyncio
    async def test_compute_analytics_job_is_forwarded_to_dispatch(self) -> None:
        """A claimed non-sync_trades job reaches dispatch() with its
        kind intact — dispatch_tick is kind-agnostic and must not drop it."""
        job = {
            "id": "ca-job-1",
            "kind": "compute_analytics_from_csv",
            "strategy_id": "strat-backfill",
        }
        mock_supabase = MagicMock()
        claim_chain = MagicMock()
        claim_chain.execute.return_value = MagicMock(data=[job])
        mark_chain = MagicMock()
        mark_chain.execute.return_value = MagicMock(data=None)

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return claim_chain
            return mark_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ) as mock_dispatch:
            await dispatch_tick("worker-compute-analytics")

        mock_dispatch.assert_awaited_once()
        forwarded = mock_dispatch.await_args.args[0]
        assert forwarded["kind"] == "compute_analytics_from_csv", (
            f"dispatch_tick mangled or dropped the compute_analytics_from_csv kind: "
            f"{forwarded!r}"
        )
        assert forwarded["id"] == "ca-job-1"
        # Success path: exactly one mark_done, no mark_failed.
        rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert rpc_names.count("mark_compute_job_done") == 1
        assert rpc_names.count("mark_compute_job_failed") == 0


# ---------------------------------------------------------------------------
# Watchdog-vs-handler-timeout invariant (regression for /investigate root
# cause: the wizard's "Verify data" step hung at 2674s because the
# sync_trades watchdog yanked the still-running job back to 'pending' before
# the handler could fail-classify itself, looping forever and never writing
# strategy_analytics.computation_status to a terminal state).
# ---------------------------------------------------------------------------


# Unit multipliers for the Postgres-INTERVAL strings that
# WATCHDOG_PER_KIND_OVERRIDES feeds straight into
# reset_stalled_compute_jobs(p_per_kind_overrides), where they are cast with
# `(p_per_kind_overrides ->> kind)::INTERVAL` (migration
# 20260412094449_compute_jobs_admin_and_defer.sql STEP 6). The override is a
# free-form interval string, NOT a minutes-only field: '30 seconds', '1 hour',
# and '15 minutes' are all legitimate Postgres intervals the cast accepts.
#
# H-0778: the previous oracle, `_parse_minutes`, hard-asserted the value
# matched `\d+ minute(s)`. That made it a duck-typed parser with a DIFFERENT
# unit contract than production: a maintainer who legitimately wrote
# '90 seconds' (a faster kind) crashed this helper with an AssertionError
# instead of having the invariant evaluated, and worse, the inverse typo
# ('60 minutes' meant as '60 seconds') sailed through because the helper only
# knew minutes. Mirror the production cast's unit handling here so the test
# oracle measures the SAME thing the watchdog SQL does — total seconds — and
# the lower/upper-bound invariants below hold across units.
_INTERVAL_UNIT_SECONDS: dict[str, int] = {
    "second": 1,
    "seconds": 1,
    "minute": 60,
    "minutes": 60,
    "hour": 3600,
    "hours": 3600,
}


# 166.5.1 / D-05 (WR-01). PROD, read-only, measured 2026-10-21 over the last 14
# days: 110 derive_allocator_equity jobs, median claim age 5.8 s, max 604 s.
# Whole 5-job batches that contained one finished within 606 s, the longest
# observed. 2 jobs had attempts=2, both re-runs (2026-10-15 and 2026-10-18).
# ⚠️ That 606 s is CENSORED: the 10-minute default reset any run past 600 s, so a
# batch longer than that shows up only as its re-run. The margin is therefore
# applied to the 600 s ceiling the sample was capped at, not to 606 s (twice
# 606 s is 1212 s, 12 s above the 20 minutes the founder kept in D-05).
MEASURED_WHOLE_BATCH_MAX_S = 606
OLD_RESET_CEILING_S = 600
# An override must outlive twice the ceiling: a claim age the old default reset
# and the measured sample could never show.
BATCH_CLAIM_AGE_FLOOR_S = 2 * OLD_RESET_CEILING_S


def _watchdog_seconds(s: str) -> float:
    """Convert a single-term Postgres INTERVAL string ('30 seconds',
    '15 minutes', '1 hour') to total seconds, matching the unit semantics of
    the `::INTERVAL` cast in reset_stalled_compute_jobs. Unit-agnostic on
    purpose: the override map's contract is "any interval the SQL cast
    accepts", not "minutes only"."""
    parts = s.strip().split()
    assert len(parts) == 2 and parts[1] in _INTERVAL_UNIT_SECONDS, (
        f"Unexpected watchdog threshold format {s!r}: expected "
        f"'<int> <{'/'.join(sorted(_INTERVAL_UNIT_SECONDS))}>'. If a new "
        "Postgres interval unit is genuinely needed, add it to "
        "_INTERVAL_UNIT_SECONDS so the invariant can still measure it."
    )
    return int(parts[0]) * _INTERVAL_UNIT_SECONDS[parts[1]]


class TestWatchdogInvariant:
    """The watchdog reset threshold for every kind MUST exceed that kind's
    handler timeout. If it doesn't, the watchdog reclaims still-running jobs,
    they retry forever, and any caller polling for terminal status (e.g. the
    Strategy Wizard) hangs without ever seeing 'failed' or 'complete'."""

    def test_watchdog_threshold_exceeds_handler_timeout(self) -> None:
        """The original test scoped to declared overrides — kept for
        coverage of every override's correctness."""
        from main_worker import WATCHDOG_PER_KIND_OVERRIDES
        from services.job_worker import TIMEOUT_PER_KIND

        for kind, watchdog_str in WATCHDOG_PER_KIND_OVERRIDES.items():
            handler_seconds = TIMEOUT_PER_KIND.get(kind)
            assert handler_seconds is not None, (
                f"Watchdog override declared for unknown kind {kind!r}"
            )
            watchdog_seconds = _watchdog_seconds(watchdog_str)
            assert watchdog_seconds > handler_seconds, (
                f"Watchdog threshold for {kind!r} ({watchdog_seconds}s) is not "
                f"greater than its handler timeout ({handler_seconds:.0f}s). "
                "The handler must have a chance to fail-classify itself before "
                "the watchdog yanks the row — otherwise the job loops forever "
                "and any caller polling for terminal status hangs."
            )

    def test_every_kind_has_watchdog_headroom(self) -> None:
        """The override-only test above missed kinds that fall through to
        the global default. The original per-kind watchdog fix (PR #106)
        only covered kinds with explicit overrides — `reconstruct_allocator_history`
        had a 30-minute handler timeout and inherited the 10-minute
        default, reproducing the wizard-hang for allocator equity
        backfill. This test iterates TIMEOUT_PER_KIND (source of truth)
        and asserts every kind has watchdog headroom, including ones
        that take the default. It cannot see the backfill case, where the
        claim-age clock outruns the handler timeout (derive_allocator_equity
        passed it at 600s > 300s while still racing): see
        test_every_backfill_kind_has_an_explicit_watchdog_override."""
        from main_worker import WATCHDOG_PER_KIND_OVERRIDES
        from services.job_worker import TIMEOUT_PER_KIND

        # Mirror of main_worker.watchdog_tick `p_stale_threshold` default.
        # Keep in lock-step with that literal — a future change to that
        # default is a breaking contract change for every kind without
        # an explicit override and must update this constant too. Stored as
        # the same interval-string form the worker actually passes the SQL so
        # it goes through the identical _watchdog_seconds oracle as the
        # per-kind overrides (no second, divergent unit assumption).
        DEFAULT_WATCHDOG_INTERVAL = "10 minutes"

        for kind, handler_seconds in TIMEOUT_PER_KIND.items():
            override = WATCHDOG_PER_KIND_OVERRIDES.get(kind)
            watchdog_seconds = _watchdog_seconds(override or DEFAULT_WATCHDOG_INTERVAL)
            assert watchdog_seconds > handler_seconds, (
                f"Kind {kind!r}: handler timeout {handler_seconds:.0f}s "
                f"exceeds watchdog threshold {watchdog_seconds:.0f}s. "
                f"Add an entry to WATCHDOG_PER_KIND_OVERRIDES with a "
                f"value greater than {handler_seconds:.0f} seconds — "
                "otherwise the watchdog reclaims the still-running job "
                "and any caller polling for terminal status hangs."
            )

    def test_every_backfill_kind_has_an_explicit_watchdog_override(self) -> None:
        """166.5.1 / D-03 (QUANTALYZE-2A / QUANTALYZE-A): BACKFILL_KINDS run on
        the dedicated backfill worker. The claim RPC stamps claimed_at on a
        whole batch and dispatch_tick runs the claimed jobs one after another,
        so a job's claim-age clock includes its batch-mates' runtime. The
        10-minute default is sized for neither, and the headroom invariant
        above (handler timeout vs. default) passed for derive_allocator_equity
        while PROD runs reached 10:03.9 claim-to-done and were reset under
        their runner. Membership in BACKFILL_KINDS names that mechanism
        (serial batches on the dedicated worker) instead of a runtime threshold
        that would drift, so each such kind must carry an explicit override, and
        (D-05) one of at least BATCH_CLAIM_AGE_FLOOR_S, not just any key."""
        from main_worker import BACKFILL_KINDS, WATCHDOG_PER_KIND_OVERRIDES

        # An empty tuple would make the loop below pass vacuously.
        assert BACKFILL_KINDS, "BACKFILL_KINDS is empty; the invariant would pass vacuously"

        for kind in BACKFILL_KINDS:
            assert kind in WATCHDOG_PER_KIND_OVERRIDES, (
                f"Backfill kind {kind!r} has no WATCHDOG_PER_KIND_OVERRIDES entry. "
                "Backfill kinds are claimed in batches of 5 and dispatched "
                "serially, so the claim-age clock includes batch-mates' runtime "
                "and the 10-minute default is sized for neither: the watchdog "
                "resets a still-working run and its mark is refused (P0002), "
                "the QUANTALYZE-2A/A race. Add an override sized from the "
                "kind's measured claim-to-done."
            )
            override_seconds = _watchdog_seconds(WATCHDOG_PER_KIND_OVERRIDES[kind])
            assert override_seconds >= BATCH_CLAIM_AGE_FLOOR_S, (
                f"Backfill kind {kind!r}: override {override_seconds:.0f}s is below "
                f"{BATCH_CLAIM_AGE_FLOOR_S}s, twice the {OLD_RESET_CEILING_S}s ceiling "
                f"of the {MEASURED_WHOLE_BATCH_MAX_S}s whole-batch PROD maximum "
                "(166.5.1 D-05). A claim-age clock that covers a whole batch of 5 "
                "outruns a bare handler-timeout margin."
            )

    def test_watchdog_threshold_has_sane_upper_bound(self) -> None:
        """H-0777: the watchdog override is a free-form human-typed string
        (`"60 minutes"`). The lower-bound invariant above only stops a
        watchdog SHORTER than the handler timeout. But a maintainer typo —
        e.g. `"60 minutes"` intended as `"60 seconds"`, or a stray extra
        digit — produces an absurdly large watchdog window. A 60x window
        means a genuinely-stuck job sits reclaimable-but-unreclaimed for an
        hour, the very stall the watchdog exists to break.

        Observed ratios across all current overrides are 1.17x–2.0x of the
        handler timeout. Cap at 4x: comfortably above every legitimate
        value yet far below the 60x a unit-vs-unit typo would yield. A
        deliberate larger window must update this bound (and justify why a
        stuck job should sit that long), which is the point — make the
        decision explicit instead of letting a typo through silently."""
        from main_worker import WATCHDOG_PER_KIND_OVERRIDES
        from services.job_worker import TIMEOUT_PER_KIND

        MAX_RATIO = 4.0
        for kind, watchdog_str in WATCHDOG_PER_KIND_OVERRIDES.items():
            handler_seconds = TIMEOUT_PER_KIND[kind]
            watchdog_seconds = _watchdog_seconds(watchdog_str)
            ratio = watchdog_seconds / handler_seconds
            assert ratio <= MAX_RATIO, (
                f"Kind {kind!r}: watchdog threshold {watchdog_seconds:.0f}s is "
                f"{ratio:.1f}x its {handler_seconds:.0f}s handler timeout — "
                f"above the {MAX_RATIO}x sanity cap. This smells like a "
                "unit typo (e.g. '60 minutes' where '60 seconds' was meant). "
                "A genuinely-stuck job would sit unreclaimed far too long. "
                "If the large window is intentional, raise MAX_RATIO and "
                "document why."
            )

    def test_no_override_disables_the_watchdog(self) -> None:
        """H-0778: a per-kind override of '0 minutes' (or '0 seconds') is the
        moral equivalent of DISABLING the watchdog for that kind, and it is a
        silent footgun. reset_stalled_compute_jobs validates only the GLOBAL
        p_stale_threshold (`<= interval '0'` raises) — it does NOT validate
        per-kind override values
        (`v_threshold := (p_per_kind_overrides ->> v_kind)::INTERVAL` with no
        bound check, migration 20260412094449 STEP 6). With a 0 threshold the
        per-kind UPDATE's `claimed_at < (now() - v_threshold)` is true for
        EVERY just-claimed running row, so the watchdog reclaims jobs the
        instant the worker claims them — they bounce pending↔running forever
        and never run to completion. The lower-bound test above catches 0 only
        as a side effect of `> handler_seconds`; this test pins the disable
        semantics directly so the intent ('a watchdog override must impose a
        real, positive window') survives even if handler timeouts are ever
        lowered toward zero."""
        from main_worker import WATCHDOG_PER_KIND_OVERRIDES

        for kind, watchdog_str in WATCHDOG_PER_KIND_OVERRIDES.items():
            watchdog_seconds = _watchdog_seconds(watchdog_str)
            assert watchdog_seconds > 0, (
                f"Kind {kind!r}: watchdog override {watchdog_str!r} resolves to "
                f"{watchdog_seconds}s. A zero (or negative) watchdog window "
                "effectively disables the watchdog: reset_stalled_compute_jobs "
                "reclaims the job the instant it is claimed (claimed_at < "
                "now() - interval '0'), so it never completes. The SQL does not "
                "guard per-kind overrides — this test is the only fence against "
                "an accidental '0 minutes' silently neutering the watchdog."
            )

    def test_watchdog_seconds_oracle_matches_postgres_interval_units(self) -> None:
        """H-0778 regression guard for the ORACLE itself. The override values
        are fed verbatim into Postgres `::INTERVAL`, so the test's parser must
        agree with Postgres on units — not silently re-interpret everything as
        minutes (the duck-typed `_parse_minutes` bug this finding flagged). If
        someone re-narrows the oracle back to minutes-only, the 'seconds' /
        'hours' cases below break, which is exactly the regression we want a
        red test for: a minutes-only oracle would crash on a legitimate
        '90 seconds' override and let a '60 minutes'-meant-as-'60 seconds' typo
        through (it would read 60, not 1)."""
        # Equality across units is the whole point: 1 minute == 60 seconds,
        # 1 hour == 60 minutes. A minutes-only parser cannot express these.
        assert _watchdog_seconds("90 seconds") == 90
        assert _watchdog_seconds("1 minute") == _watchdog_seconds("60 seconds")
        assert _watchdog_seconds("1 hour") == _watchdog_seconds("60 minutes")
        # The typo the finding describes: '60 minutes' written where
        # '60 seconds' was meant must read as 3600s, not collapse to 60.
        assert _watchdog_seconds("60 minutes") == 3600
        assert _watchdog_seconds("60 seconds") == 60
        # A garbage / unsupported-unit value must fail loudly (caught format),
        # never be coerced to a passing number.
        with pytest.raises(AssertionError):
            _watchdog_seconds("soon")
        with pytest.raises(AssertionError):
            _watchdog_seconds("10 fortnights")


def _chain_inclusive_ceiling_seconds() -> tuple[float, list[str]]:
    """JOB-03 — the longest a HEALTHY strategy_analytics row can legitimately
    sit at computation_status='computing', in seconds, plus the worst path.

    A strategy_analytics row is 'computing' for a whole multi-hop chain, not for
    one claimed job. So the ceiling is summed PER HOP along the worst simple
    path through the chain topology, where each hop costs:

      (P_BATCH_SIZE - 1) x MAX_HANDLER_TIMEOUT_S   batch-tail exposure: the hop's
                                                   job can be the last of a claimed
                                                   batch, behind up to 4 siblings
                                                   each running to its own ceiling
      + TIMEOUT_PER_KIND[hop] x MAX_ATTEMPTS       its own handler, fully retried
      + RETRY_BACKOFF_TOTAL_S                      the scheduled waits between those
                                                   attempts

    ⚠️ This is deliberately NOT `batch_size x max_per_kind_timeout`. That is the
    compute_jobs orphaned-running formula (migration 20260720120000:24-25) and it
    bounds how long ONE claimed job may sit 'running' — a strictly smaller
    quantity that under-counts this chain by ~4x (CONTEXT.md C-6). A test that
    re-derived the implementation's own expression could not fail when that
    expression is the wrong one (VALIDATION.md P-8).
    """
    from services.job_worker import JOB_CHAIN_FOLLOW_ON, TIMEOUT_PER_KIND

    # LOCAL literals, never imports — these are the production inputs the oracle
    # pins independently (VALIDATION.md §Oracle Independence, research P-8):
    #   P_BATCH_SIZE        main_worker.py:470 and :511 ("p_batch_size": 5)
    #   MAX_ATTEMPTS        job_worker.py:8171 (job.get("max_attempts", 3))
    #   RETRY_BACKOFF_*     migration 20260505115047:176-182 / COMMENT :209 —
    #                       attempt 1 -> +30s, attempt 2 -> +2min, ELSE -> +8min
    P_BATCH_SIZE = 5
    MAX_ATTEMPTS = 3
    RETRY_BACKOFF_TOTAL_S = 30 + 120 + 480  # 630s across the 3 attempts

    max_handler_s = max(TIMEOUT_PER_KIND.values())

    def _hop_cost(kind: str) -> float:
        return (
            (P_BATCH_SIZE - 1) * max_handler_s
            + TIMEOUT_PER_KIND[kind] * MAX_ATTEMPTS
            + RETRY_BACKOFF_TOTAL_S
        )

    # Every SIMPLE path (no kind revisited, so a future cycle cannot make this
    # unbounded). Walking from every key rather than from computed "roots" is
    # deliberate: root detection is extra logic that could silently drop the
    # worst path, and every root-originated path is already enumerated here, so
    # the maximum is identical.
    worst_seconds = 0.0
    worst_path: list[str] = []

    def _walk(path: list[str]) -> None:
        nonlocal worst_seconds, worst_path
        total = sum(_hop_cost(k) for k in path)
        if total > worst_seconds:
            worst_seconds, worst_path = total, list(path)
        for follow_on in JOB_CHAIN_FOLLOW_ON.get(path[-1], ()):
            if follow_on not in path:
                _walk([*path, follow_on])

    for root in JOB_CHAIN_FOLLOW_ON:
        _walk([root])

    return worst_seconds, worst_path


class TestReaperThresholdInvariant:
    """JOB-03. The strategy_analytics stuck-'computing' reaper threshold MUST
    exceed the longest a healthy multi-hop chain can legitimately hold a row at
    'computing'. If it doesn't, the pg_cron reaper flips a LIVE, healthy chain's
    row to 'failed' mid-compute — the user sees a false failure on a money
    surface, worse than the spinner the reaper exists to end."""

    def test_threshold_exceeds_chain_inclusive_ceiling(self) -> None:
        """The headroom invariant (Falsifiability Ledger SC-3: divide the
        constant by 10 and this must go RED).

        Oracle note: this imports JOB_CHAIN_FOLLOW_ON and TIMEOUT_PER_KIND from
        the module under test — a DELIBERATE exception recorded in
        VALIDATION.md §Oracle Independence. It is mitigated because the three
        production enqueue sites now READ JOB_CHAIN_FOLLOW_ON, so a wrong map
        changes real enqueue behavior and reddens the job-flow suites
        (test_main_worker.py, test_job_worker_csv_kind.py). The batch/retry
        inputs stay local literals, and the coverage asserts below stop a
        zeroed or under-covering map from passing vacuously.

        NOT asserted here, on purpose: the dominance form "chain ceiling >=
        the all-kinds single-hop ceiling". The plan-checker proved it
        unconditionally true — both sides share max(TIMEOUT_PER_KIND.values()),
        so any >=2-hop path exceeds the single-hop ceiling by
        M + RETRY_BACKOFF_TOTAL_S + MAX_ATTEMPTS x sum(T) > 0, and a new kind
        raises M on BOTH sides (real numbers: M = 1800s, 4-hop ceiling 43,920s
        vs single-hop 13,230s). A dead assert pinned as coverage is exactly the
        Rule-9 defect; the literal-pinned registry count below is what actually
        forces a conscious decision."""
        from services.job_worker import (
            JOB_CHAIN_FOLLOW_ON,
            STRATEGY_ANALYTICS_REAP_THRESHOLD,
            TIMEOUT_PER_KIND,
        )

        ceiling_s, worst_path = _chain_inclusive_ceiling_seconds()

        # Anti-vacuity: a topology edit that zeroes or truncates the map would
        # otherwise let the headroom assert pass against a meaningless ceiling.
        # 6h/24h are deliberate literals — the real ceiling today is ~12.2h.
        assert 6 * 3600 < ceiling_s < 24 * 3600, (
            f"chain-inclusive ceiling {ceiling_s:.0f}s ({ceiling_s / 3600:.1f}h) "
            "left the 6h-24h sanity band. Either the chain topology was zeroed / "
            "truncated (the ceiling is now meaningless and the headroom assert "
            "below would pass vacuously), or the chain genuinely changed shape — "
            "in which case re-derive STRATEGY_ANALYTICS_REAP_THRESHOLD and this "
            "band together, consciously."
        )

        threshold_s = _watchdog_seconds(STRATEGY_ANALYTICS_REAP_THRESHOLD)
        assert threshold_s > ceiling_s, (
            f"STRATEGY_ANALYTICS_REAP_THRESHOLD is "
            f"{STRATEGY_ANALYTICS_REAP_THRESHOLD!r} ({threshold_s:.0f}s) but the "
            f"chain-inclusive ceiling is {ceiling_s:.0f}s "
            f"({ceiling_s / 3600:.1f}h) on path {' -> '.join(worst_path)}. "
            "Below the ceiling the pg_cron reaper terminalizes healthy in-flight "
            "chains as 'failed' — a false failure on a money surface. Raise the "
            "constant. Do NOT re-derive it as batch_size x "
            "max(TIMEOUT_PER_KIND): that is the compute_jobs formula (migration "
            "20260720120000) and it measures ONE claimed job, not a whole "
            "multi-hop chain (CONTEXT.md C-6)."
        )

        # Coverage (i): the topology may only name kinds the worker can actually
        # run. A typo'd kind would otherwise sit in the map contributing a
        # KeyError-free-looking edge that production never takes.
        for kind, follow_ons in JOB_CHAIN_FOLLOW_ON.items():
            assert kind in TIMEOUT_PER_KIND, (
                f"JOB_CHAIN_FOLLOW_ON key {kind!r} is not a TIMEOUT_PER_KIND "
                "kind — the chain map names a job kind the worker cannot run."
            )
            for follow_on in follow_ons:
                assert follow_on in TIMEOUT_PER_KIND, (
                    f"JOB_CHAIN_FOLLOW_ON[{kind!r}] enqueues {follow_on!r}, "
                    "which is not a TIMEOUT_PER_KIND kind."
                )

        # Coverage (ii): the blind spot the walk alone cannot see. The reaper
        # holds a row 'computing' for ANY non-terminal kind, but the walk only
        # visits the 5 kinds in the topology — a kind added to TIMEOUT_PER_KIND
        # and never to JOB_CHAIN_FOLLOW_ON could therefore never raise the
        # ceiling. Pinning the registry SIZE to a literal (not to len() of the
        # table under test) converts that silent gap into a forced decision.
        # 16 since Phase 167.1.2.2.2.1 / OKXHISTORY: `okx_archive_rebuild` is
        # CHAIN-TERMINAL by decision (api_key-scoped, enqueues nothing, nobody's
        # follow-on, claimed by the interactive loop; it never holds a
        # strategy_analytics row 'computing'), so JOB_CHAIN_FOLLOW_ON and the
        # reaper ceiling are unchanged.
        # 14 since Phase 224 DEAD-04: the two retired allocator kinds
        # (`reconstruct_allocator_history`, `refresh_allocator_equity_daily`) lost
        # their TIMEOUT_PER_KIND rows (a stray row dispatches to the retired stub
        # under the 5-minute default); neither is in JOB_CHAIN_FOLLOW_ON, so the
        # reaper ceiling is unchanged.
        assert len(TIMEOUT_PER_KIND) == 14, (
            f"TIMEOUT_PER_KIND now has {len(TIMEOUT_PER_KIND)} kinds, not the "
            "pinned 14 — a job kind was added/removed. Decide consciously "
            "whether it joins JOB_CHAIN_FOLLOW_ON (it is a chain edge: some "
            "handler enqueues it, or it enqueues a follow-on) or is "
            "chain-terminal, re-derive STRATEGY_ANALYTICS_REAP_THRESHOLD if the "
            "ceiling moved, then bump this literal."
        )

    def test_threshold_has_sane_upper_bound(self) -> None:
        """The headroom assert above only stops a threshold that is too SMALL.
        A unit typo in the other direction — '160 hours' where '16 hours' was
        meant, or 'hours' where 'minutes' was meant — produces a window so
        large the reaper effectively never fires and the spinner it exists to
        end persists indefinitely.

        Cap at 2.0x the computed ceiling: the shipped value sits at ~1.31x, so
        2.0x is comfortable headroom for a re-derivation while far below the
        10x a divide/multiply typo yields. A deliberate larger window must
        raise MAX_RATIO and justify why a stranded row should sit that long —
        which is the point: make the decision explicit instead of letting a
        typo through silently."""
        from services.job_worker import STRATEGY_ANALYTICS_REAP_THRESHOLD

        MAX_RATIO = 2.0
        ceiling_s, _ = _chain_inclusive_ceiling_seconds()
        threshold_s = _watchdog_seconds(STRATEGY_ANALYTICS_REAP_THRESHOLD)
        ratio = threshold_s / ceiling_s
        assert ratio <= MAX_RATIO, (
            f"STRATEGY_ANALYTICS_REAP_THRESHOLD "
            f"{STRATEGY_ANALYTICS_REAP_THRESHOLD!r} ({threshold_s:.0f}s) is "
            f"{ratio:.1f}x the {ceiling_s:.0f}s chain-inclusive ceiling — above "
            f"the {MAX_RATIO}x sanity cap. This smells like a unit typo (e.g. "
            "'160 hours' where '16 hours' was meant). A stranded row would sit "
            "on a spinner far too long. If the large window is intentional, "
            "raise MAX_RATIO and document why."
        )

    def test_threshold_is_parseable_interval(self) -> None:
        """The constant is embedded verbatim into the reaper migration's
        pg_cron body as a Postgres interval literal. A malformed string would
        reach SQL as a 22007 at cron time — inside a scheduled job with no
        caller to see it. Fail here, at build time, instead."""
        from services.job_worker import STRATEGY_ANALYTICS_REAP_THRESHOLD

        seconds = _watchdog_seconds(STRATEGY_ANALYTICS_REAP_THRESHOLD)
        assert seconds > 0, (
            f"STRATEGY_ANALYTICS_REAP_THRESHOLD "
            f"{STRATEGY_ANALYTICS_REAP_THRESHOLD!r} resolves to {seconds}s. A "
            "zero or negative interval makes the reaper's "
            "`computing_started_at < now() - interval` predicate true for every "
            "just-started row — it would terminalize chains the instant they "
            "begin computing."
        )


# ---------------------------------------------------------------------------
# audit-2026-05-07 C-0190 — missing-RPC fallback
# ---------------------------------------------------------------------------
# When the Supabase project hasn't applied migration 086 yet, PostgREST
# returns SQLSTATE 42883 (undefined_function) for
# `claim_compute_jobs_with_priority`. Pre-fix, the worker logged an opaque
# error every tick and claimed zero jobs forever — a silent total-stall
# failure mode. Post-fix, the worker catches 42883 specifically and falls
# back to the legacy `claim_compute_jobs(p_batch_size, p_worker_id)` RPC.
# ---------------------------------------------------------------------------


class TestTerminalizerWindowInvariant:
    """Phase 144 / v1.19 review (2026-08-18). The compute_jobs orphaned-running
    terminalizer's arm-A window (4h on claimed_at, migration 20260817120000)
    MUST exceed the longest a HEALTHY worker can legitimately hold a claim:
    the batch-tail ceiling, p_batch_size x max(TIMEOUT_PER_KIND). The
    migration derives 5 x 30 min = 2.5 h in PROSE ONLY — before this gate,
    raising any TIMEOUT_PER_KIND entry past 48 min silently turned the
    terminalizer into a destroyer of live jobs (failed_final is outside
    CLAIMABLE_STATUSES per 20260719073701, and mark_compute_job_done fences
    on status='running', so the in-flight run can never complete). Mirrors
    TestReaperThresholdInvariant, which couples the 16h strategy_analytics
    reaper to the same constants; the SQL/TS gates for THIS window pin only
    the string literal and stay green when the worker side moves."""

    def test_batch_tail_ceiling_stays_inside_arm_a_window(self) -> None:
        from services.job_worker import TIMEOUT_PER_KIND

        # Batch size: main_worker.py passes it as a literal RPC argument (no
        # named constant). Extract every occurrence; all claim sites must
        # agree or the ceiling below is computed against the wrong batch.
        worker_src = pathlib.Path(main_worker.__file__).read_text()
        sizes = {int(m) for m in re.findall(r'"p_batch_size":\s*(\d+)', worker_src)}
        assert sizes, (
            "no p_batch_size literal found in main_worker.py - the claim "
            "call moved; re-anchor this gate, do not delete it"
        )
        assert len(sizes) == 1, (
            f"main_worker.py claim sites disagree on p_batch_size: {sorted(sizes)}"
        )
        batch_size = sizes.pop()

        # Window: parse arm A from the migration that registered the cron
        # body PROD actually runs (20260817120000; the TS gate pins the same
        # literal, so a window change reddens both sides together).
        migration = (
            pathlib.Path(__file__).resolve().parents[2]
            / "supabase"
            / "migrations"
            / "20260817120000_retention_orphaned_running_terminalize.sql"
        )
        m = re.search(
            r"claimed_at < now\(\) - interval '(\d+) hours'", migration.read_text()
        )
        assert m, (
            "arm-A window literal not found in 20260817120000 - the "
            "terminalizer body moved; re-anchor this gate, do not delete it"
        )
        window_s = int(m.group(1)) * 3600

        max_timeout_s = max(TIMEOUT_PER_KIND.values())
        ceiling_s = batch_size * max_timeout_s
        assert ceiling_s < window_s, (
            f"batch-tail ceiling {ceiling_s:.0f}s (p_batch_size={batch_size} x "
            f"max(TIMEOUT_PER_KIND)={max_timeout_s:.0f}s) meets or exceeds the "
            f"terminalizer's {window_s}s arm-A window. A HEALTHY worker's "
            "batch-tail job would be terminalized failed_final mid-compute - "
            "work destroyed, user shown 'interrupted' on a healthy compute. "
            "Widen the window in a NEW migration (never edit 20260817120000's "
            "registered body) or lower the timeout."
        )


class TestClaimRpcFallback:
    """audit-2026-05-07 C-0190 — when migration 086 has not been applied,
    the worker must catch SQLSTATE 42883 from claim_compute_jobs_with_priority
    and fall back to the legacy claim_compute_jobs RPC."""

    @pytest.mark.asyncio
    async def test_undefined_function_falls_back_to_legacy_rpc(self) -> None:
        """If claim_compute_jobs_with_priority raises 42883 (function does
        not exist), dispatch_tick must call claim_compute_jobs (legacy)
        with the 2-arg pre-086 signature and process whatever it returns."""
        from postgrest.exceptions import APIError

        legacy_jobs = [
            {"id": "j-legacy-1", "kind": "sync_trades", "strategy_id": "s-1"},
        ]
        mock_supabase = MagicMock()

        priority_chain = MagicMock()
        priority_chain.execute.side_effect = APIError(
            {
                "message": (
                    "function public.claim_compute_jobs_with_priority"
                    "(p_batch_size => integer, p_worker_id => text, "
                    "p_unified_backbone_active => boolean) does not exist"
                ),
                "code": "42883",
            }
        )
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=legacy_jobs)
        mark_chain = MagicMock()
        mark_chain.execute.return_value = MagicMock(data=None)

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            if name == "claim_compute_jobs":
                return legacy_chain
            return mark_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ) as mock_dispatch:
            await dispatch_tick("worker-fallback-1")

        called_rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs_with_priority" in called_rpc_names, (
            "priority RPC must be tried before the fallback fires"
        )
        assert "claim_compute_jobs" in called_rpc_names, (
            "legacy claim_compute_jobs RPC must be called when 42883 surfaces "
            f"on the priority RPC; got {called_rpc_names}"
        )
        # The legacy RPC takes only 2 args; passing the BACKBONE-05 flag
        # would 42883 on the legacy function signature too.
        legacy_calls = [
            c for c in mock_supabase.rpc.call_args_list
            if c.args[0] == "claim_compute_jobs"
        ]
        assert len(legacy_calls) == 1
        params = legacy_calls[0].args[1]
        assert params == {"p_batch_size": 5, "p_worker_id": "worker-fallback-1"}, (
            f"legacy RPC must use 2-arg signature; got {params}"
        )
        # The job returned by the legacy RPC must still flow through
        # dispatch + mark_done — falling back is not a no-op.
        mock_dispatch.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_undefined_function_latches_for_subsequent_ticks(self) -> None:
        """Once 42883 has been observed once, the worker latches the
        fallback choice — subsequent ticks must skip the priority RPC
        entirely. Probing the missing function every 30s would only
        pollute logs with identical errors."""
        from postgrest.exceptions import APIError

        mock_supabase = MagicMock()

        priority_chain = MagicMock()
        priority_chain.execute.side_effect = APIError(
            {
                "message": "function does not exist",
                "code": "42883",
            }
        )
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            # First tick: hits 42883, latches fallback.
            await dispatch_tick("worker-latch-test")
            mock_supabase.rpc.reset_mock()
            # Second tick: must skip priority RPC entirely.
            await dispatch_tick("worker-latch-test")

        called_rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs_with_priority" not in called_rpc_names, (
            "after 42883 latches the fallback, subsequent ticks must skip "
            f"the priority RPC; got {called_rpc_names}"
        )
        assert "claim_compute_jobs" in called_rpc_names

    @pytest.mark.asyncio
    async def test_non_42883_error_propagates_no_fallback(self) -> None:
        """Errors that are NOT 42883 must propagate to the loop wrapper —
        we must not blanket-catch other APIErrors (rate-limit 429, 5xx,
        auth 42501, etc.) and silently fall back."""
        from postgrest.exceptions import APIError

        mock_supabase = MagicMock()

        priority_chain = MagicMock()
        priority_chain.execute.side_effect = APIError(
            {"message": "permission denied", "code": "42501"}
        )
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            with pytest.raises(APIError) as excinfo:
                await dispatch_tick("worker-no-fallback")

        assert excinfo.value.code == "42501"
        called_rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs" not in called_rpc_names, (
            "non-42883 errors must NOT trigger the legacy fallback; "
            f"got {called_rpc_names}"
        )
        # Latch must stay False so the next dispatch_tick re-tries the
        # priority RPC instead of permanently degrading on a transient error.
        import main_worker

        assert main_worker._FALLBACK_CLAIM_RPC is False

    # -----------------------------------------------------------------------
    # redteam-2026-05 W1 (MED8) — the latch must not be PERMANENT on a
    # TRANSIENT 42883. A 42883 is raised transiently while a migration is
    # mid-`CREATE OR REPLACE` (functions drop-recreate; migrations auto-apply
    # on merge). Pre-fix, a single hit demoted the worker to the legacy claim
    # for the process lifetime. Post-fix: (a) only a STRUCTURED SQLSTATE 42883
    # latches (a message-only match falls back for one tick but never latches),
    # and (b) even a structured latch self-heals after the re-probe interval.
    # -----------------------------------------------------------------------

    @pytest.mark.asyncio
    async def test_message_only_42883_does_not_latch_permanently(self) -> None:
        """A 42883 surfaced ONLY in the message string (no structured `.code`)
        triggers the one-shot per-tick fallback but must NOT latch. The very
        next tick must re-attempt the priority RPC — a transient drop during a
        mid-`CREATE OR REPLACE` migration self-heals."""
        import main_worker

        # Plain exception with the canonical phrase in the message and NO
        # structured `.code`/`.details` — exactly what a loose match sees.
        transient_exc = RuntimeError(
            "function public.claim_compute_jobs_with_priority(...) does not exist"
        )

        mock_supabase = MagicMock()
        priority_chain = MagicMock()
        # First tick: priority RPC transiently 42883s (message-only). Second
        # tick: priority RPC succeeds (migration finished re-creating it).
        priority_chain.execute.side_effect = [transient_exc, MagicMock(data=[])]
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            # Tick 1: message-only 42883 → fallback for this tick only.
            await dispatch_tick("worker-msg-only")
            # The message-only match must NOT have latched.
            assert main_worker._FALLBACK_CLAIM_RPC is False, (
                "a message-only 42883 must not permanently latch the worker "
                "into legacy claim mode"
            )
            mock_supabase.rpc.reset_mock()
            # Tick 2: the priority RPC MUST be re-attempted (self-heal).
            await dispatch_tick("worker-msg-only")

        called = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs_with_priority" in called, (
            "after a transient message-only 42883, the next tick must "
            f"re-probe the priority RPC; got {called}"
        )

    @pytest.mark.asyncio
    async def test_structured_42883_latch_reprobes_after_interval(self) -> None:
        """A STRUCTURED 42883 latches the worker to legacy claim — but the
        latch self-heals: once `_FALLBACK_REPROBE_INTERVAL_S` has elapsed, the
        next tick MUST re-attempt the priority RPC instead of staying demoted
        for the process lifetime."""
        from postgrest.exceptions import APIError

        import main_worker

        mock_supabase = MagicMock()
        priority_chain = MagicMock()
        # First priority attempt 42883s (structured). After the simulated
        # re-probe window, the priority RPC is back and succeeds.
        priority_chain.execute.side_effect = [
            APIError({"message": "does not exist", "code": "42883"}),
            MagicMock(data=[]),
        ]
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            # Tick 1 at t=1000: structured 42883 → latch.
            with patch("main_worker.time.monotonic", return_value=1000.0):
                await dispatch_tick("worker-reprobe")
            assert main_worker._FALLBACK_CLAIM_RPC is True, (
                "a structured 42883 must latch the fallback"
            )

            # Tick 2 still within the re-probe window → stays on legacy, does
            # NOT touch the priority RPC.
            mock_supabase.rpc.reset_mock()
            with patch(
                "main_worker.time.monotonic",
                return_value=1000.0 + main_worker._FALLBACK_REPROBE_INTERVAL_S - 1.0,
            ):
                await dispatch_tick("worker-reprobe")
            within = [c.args[0] for c in mock_supabase.rpc.call_args_list]
            assert "claim_compute_jobs_with_priority" not in within, (
                "within the re-probe window the latch must skip the priority "
                f"RPC; got {within}"
            )

            # Tick 3 AFTER the re-probe window → must re-attempt the priority
            # RPC and clear the latch (self-heal).
            mock_supabase.rpc.reset_mock()
            with patch(
                "main_worker.time.monotonic",
                return_value=1000.0 + main_worker._FALLBACK_REPROBE_INTERVAL_S + 1.0,
            ):
                await dispatch_tick("worker-reprobe")

        after = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs_with_priority" in after, (
            "after the re-probe window elapses, the latch must self-heal and "
            f"re-attempt the priority RPC; got {after}"
        )
        assert main_worker._FALLBACK_CLAIM_RPC is False, (
            "a successful re-probe must clear the latch"
        )


# ---------------------------------------------------------------------------
# Gateway-timeout retry seam (Phase 164.5.1 plan 05 /
# [164.5.1-GATEWAY-CEILING-INVERSION]) — `_claim_priority` (dispatch_tick)
# and `_reset` (watchdog_tick) both route through services.db's
# `db_read_with_retry` instead of the fail-fast `db_execute`. These tests
# prove the retry is NARROW (never fires on the 42883 latch predicate), that
# exhaustion preserves the ORIGINAL exception's identity (the bare-re-raise
# contract `db_read_with_retry` documents), and that the permanent
# `_FALLBACK_CLAIM_RPC` latch cannot be set by an availability failure.
# `pytest -k gateway_timeout` selects this class alongside plan 02's
# `TestGatewayTimeoutCalibration` (tests/test_match_router.py).
# ---------------------------------------------------------------------------


def _make_worker_api_error(code: str | int):
    """A postgrest.exceptions.APIError carrying `code` — the real shape the
    library constructs (`{message, code, hint, details}` dict), not a bare
    object with `.code` bolted on. Mirrors tests/test_match_router.py's
    `_make_api_error` (same library, same predicate); not imported across
    files so this test file's fixtures stay self-contained."""
    from postgrest.exceptions import APIError

    return APIError(
        {"message": "JSON could not be generated", "code": code, "hint": None, "details": None}
    )



class _BackoffSleepSpy:
    """Records every delay `services.db.db_read_with_retry` asks to sleep.

    ⛔ A RECORD, NOT A STOPWATCH. The retry tests zero the backoff and used to prove
    the patch landed by asserting the call returned in under a second (an unpatched
    retry sleeps ~3 s). That raced CPU contention: a starved runner could spend the
    second on scheduling alone. The delay the seam actually computed is the
    property, and it does not depend on how fast the box is. The spy is installed
    as `services.db.asyncio` only, so no other module's `asyncio.sleep` is seen;
    every other attribute is the real `asyncio`."""

    def __init__(self) -> None:
        self.delays: list[float] = []

    async def sleep(self, delay: float, *args: Any, **kwargs: Any) -> None:
        self.delays.append(delay)
        await asyncio.sleep(delay, *args, **kwargs)

    def __getattr__(self, name: str) -> Any:
        return getattr(asyncio, name)


class TestWorkerGatewayTimeoutRetry:
    """`_claim_priority` (dispatch_tick) and `_reset` (watchdog_tick) both
    consume `db_read_with_retry` (plan 02's seam) instead of the fail-fast
    `db_execute`. A gateway-shaped 504 is retried up to DB_READ_MAX_RETRIES
    times; a structured SQLSTATE 42883 is NOT gateway-shaped and must never
    be retried — it propagates on the first attempt, unchanged, straight
    into the claim site's own 42883 classification and latch."""

    @pytest.mark.asyncio
    async def test_claim_site_retries_gateway_timeout_then_succeeds(
        self, monkeypatch
    ) -> None:
        """Two gateway-shaped 504s then a success at the priority claim RPC:
        exactly one claim result returns, the legacy fallback is NEVER
        reached (the seam absorbs the failure before dispatch_tick's own
        except arm ever sees an exception), and the permanent latch stays
        False."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        gateway_exc = _make_worker_api_error("504")
        mock_supabase = MagicMock()
        priority_chain = MagicMock()
        priority_chain.execute.side_effect = [gateway_exc, gateway_exc, MagicMock(data=[])]
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await dispatch_tick("worker-gateway-timeout-retry")

        assert priority_chain.execute.call_count == 3, (
            "db_read_with_retry must attempt the priority claim RPC "
            "DB_READ_MAX_RETRIES=3 times (2 failures + 1 success)"
        )
        called_rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs" not in called_rpc_names, (
            "a gateway timeout absorbed by the retry seam must never reach "
            f"the legacy-claim fallback; got {called_rpc_names}"
        )
        assert main_worker._FALLBACK_CLAIM_RPC is False, (
            "a gateway timeout must never latch the legacy-claim fallback"
        )

    @pytest.mark.asyncio
    async def test_claim_site_exhausted_gateway_timeout_preserves_exception_identity(
        self, monkeypatch
    ) -> None:
        """Exhausting all DB_READ_MAX_RETRIES attempts on a gateway-shaped
        504 must propagate the ORIGINAL exception object (identity, not just
        type) out of dispatch_tick unchanged — a re-wrap would silently
        break every downstream classification the claim site's except arm
        performs. The latch must stay False (an availability failure is not
        a 42883)."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        gateway_exc = _make_worker_api_error("504")
        mock_supabase = MagicMock()
        priority_chain = MagicMock()
        priority_chain.execute.side_effect = gateway_exc
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        from postgrest.exceptions import APIError

        spy = _BackoffSleepSpy()
        monkeypatch.setattr("services.db.asyncio", spy)
        with patch("main_worker.get_supabase", return_value=mock_supabase):
            with pytest.raises(APIError) as excinfo:
                await dispatch_tick("worker-gateway-timeout-exhausted")

        assert excinfo.value is gateway_exc, (
            "the exhausted exception reaching the claim site's except arm "
            "must be the SAME object db_read_with_retry raised — a bare "
            "re-raise, not a re-wrap"
        )
        assert priority_chain.execute.call_count == 3, (
            "db_read_with_retry must attempt exactly DB_READ_MAX_RETRIES=3 "
            "times before giving up"
        )
        assert main_worker._FALLBACK_CLAIM_RPC is False, (
            "an exhausted gateway timeout must never latch the legacy-claim "
            "fallback -- it is not a structured 42883"
        )
        assert spy.delays == [0.0, 0.0], (
            "the backoff patch must have applied -- an unpatched retry "
            "would sleep ~3s across 3 attempts (attempts 0 and 1 sleep, "
            f"attempt 2 raises); got the delays {spy.delays}"
        )

    @pytest.mark.asyncio
    async def test_claim_site_retries_read_timeout_then_succeeds(
        self, monkeypatch
    ) -> None:
        """QUANTALYZE-2C (D-02a): an httpx ReadTimeout at the priority claim RPC
        is retried like a gateway 504. One slow response must not cost the
        worker a claim tick. A timed-out claim cannot double-claim: its batch
        waits for the watchdog, as before. The legacy fallback is never reached
        and the permanent latch stays False."""
        import httpx

        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        read_timeout = httpx.ReadTimeout("The read operation timed out")
        mock_supabase = MagicMock()
        priority_chain = MagicMock()
        priority_chain.execute.side_effect = [read_timeout, MagicMock(data=[])]
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await dispatch_tick("worker-read-timeout-retry")

        assert priority_chain.execute.call_count == 2, (
            "a ReadTimeout must be retried once and then succeed"
        )
        called_rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs" not in called_rpc_names
        assert main_worker._FALLBACK_CLAIM_RPC is False

    @pytest.mark.asyncio
    async def test_claim_site_structured_42883_is_not_retried_as_gateway_timeout(
        self, monkeypatch
    ) -> None:
        """A structured SQLSTATE 42883 is NOT gateway-shaped
        (`_is_gateway_timeout` returns False for it), so db_read_with_retry
        must make exactly ONE attempt — a second invocation would prove the
        retry is not narrow. The latch fires and the legacy fallback runs,
        byte-identical to the pre-existing 42883 contract."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        undefined_exc = _make_worker_api_error("42883")
        mock_supabase = MagicMock()
        priority_chain = MagicMock()
        priority_chain.execute.side_effect = undefined_exc
        legacy_chain = MagicMock()
        legacy_chain.execute.return_value = MagicMock(data=[])

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return priority_chain
            return legacy_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await dispatch_tick("worker-42883-no-retry")

        assert priority_chain.execute.call_count == 1, (
            "a retry would show as a second invocation -- a structured "
            "42883 is not gateway-shaped and must be attempted exactly once"
        )
        assert main_worker._FALLBACK_CLAIM_RPC is True, (
            "a structured 42883 must still latch the legacy-claim fallback "
            "exactly as it did before the retry seam existed"
        )
        called_rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs" in called_rpc_names, (
            "the legacy fallback must still run for a structured 42883"
        )

    @pytest.mark.asyncio
    async def test_watchdog_reset_retries_gateway_timeout_then_succeeds(
        self, monkeypatch, caplog
    ) -> None:
        """Two gateway-shaped 504s then a success at the watchdog reset RPC:
        reset_count is read from the SUCCESSFUL attempt and the WARNING logs
        the count from that attempt, not a stale/failed one."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        gateway_exc = _make_worker_api_error("504")
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.side_effect = [gateway_exc, gateway_exc, MagicMock(data=5)]
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            with caplog.at_level(logging.WARNING):
                await watchdog_tick()

        assert chain.execute.call_count == 3, (
            "db_read_with_retry must attempt the reset RPC "
            "DB_READ_MAX_RETRIES=3 times (2 failures + 1 success)"
        )
        assert any(
            "Watchdog reclaimed at least 5 stalled jobs" in rec.getMessage()
            for rec in caplog.records
        ), (
            "the WARNING must report the count from the SUCCESSFUL retry "
            "attempt, hedged as a LOWER BOUND because an earlier attempt may "
            "have committed before its gateway timeout (WR-10)"
        )

    @pytest.mark.asyncio
    async def test_watchdog_reset_retries_read_timeout_then_succeeds(
        self, monkeypatch, caplog
    ) -> None:
        """QUANTALYZE-2B (D-02a): an httpx ReadTimeout at the watchdog reset RPC
        is retried (the reset is idempotent by its staleness filter). The count
        comes from the SUCCESSFUL attempt and, because a retry occurred, is
        still hedged as a lower bound."""
        import httpx

        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        read_timeout = httpx.ReadTimeout("The read operation timed out")
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.side_effect = [read_timeout, MagicMock(data=3)]
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            with caplog.at_level(logging.WARNING):
                await watchdog_tick()

        assert chain.execute.call_count == 2, (
            "a ReadTimeout must be retried once and then succeed"
        )
        assert any(
            "Watchdog reclaimed at least 3 stalled jobs" in rec.getMessage()
            for rec in caplog.records
        )

    @pytest.mark.asyncio
    async def test_watchdog_reset_retry_then_zero_still_logs_lower_bound(
        self, monkeypatch, caplog
    ) -> None:
        """WR-10: a 504 delivered AFTER the server committed makes the retry
        find nothing past the staleness filter and return 0. The reclaim
        HAPPENED; if the zero is silent the only record of it is gone, and
        "reclaimed nothing" is indistinguishable from "reclaimed, then lost
        the receipt". The tick must therefore log at WARNING whenever a
        retry occurred, and must not claim the count as a measurement."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        gateway_exc = _make_worker_api_error("504")
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.side_effect = [gateway_exc, MagicMock(data=0)]
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            with caplog.at_level(logging.WARNING):
                await watchdog_tick()

        assert chain.execute.call_count == 2, (
            "the post-commit 504 must be retried exactly once here"
        )
        retry_records = [
            rec
            for rec in caplog.records
            if rec.levelno == logging.WARNING
            and "Watchdog reclaimed" in rec.getMessage()
        ]
        assert retry_records, (
            "a retried reset that returns 0 must STILL emit a watchdog "
            "WARNING — silence erases the only record that rows were reset"
        )
        message = retry_records[0].getMessage()
        assert "at least 0" in message and "LOWER BOUND" in message, (
            "the retried tick must not assert the count as a measurement; "
            f"got {message!r}"
        )

    @pytest.mark.asyncio
    async def test_watchdog_reset_zero_without_retry_stays_silent(self) -> None:
        """The control for the test above: with NO retry the count IS a
        measurement, so a genuine zero stays silent exactly as it did before
        WR-10. Without this, the lower-bound WARNING could be satisfied by
        logging on every tick, which would measure nothing."""
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=0)
        mock_supabase.rpc.return_value = chain

        with patch("main_worker.get_supabase", return_value=mock_supabase):
            with patch.object(main_worker.logger, "warning") as mock_warning:
                await watchdog_tick()

        assert chain.execute.call_count == 1, "no retry should have occurred"
        assert mock_warning.call_count == 0, (
            "an un-retried zero is a real measurement of 'nothing was "
            f"stalled' and must stay silent; got {mock_warning.call_args_list}"
        )

    @pytest.mark.asyncio
    async def test_watchdog_reset_exhausted_gateway_timeout_propagates(
        self, monkeypatch
    ) -> None:
        """Exhausting all DB_READ_MAX_RETRIES attempts on the watchdog reset
        RPC propagates the ORIGINAL exception out of watchdog_tick exactly
        as it does today (unchanged type and identity)."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        gateway_exc = _make_worker_api_error("504")
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.side_effect = gateway_exc
        mock_supabase.rpc.return_value = chain

        from postgrest.exceptions import APIError

        spy = _BackoffSleepSpy()
        monkeypatch.setattr("services.db.asyncio", spy)
        with patch("main_worker.get_supabase", return_value=mock_supabase):
            with pytest.raises(APIError) as excinfo:
                await watchdog_tick()

        assert excinfo.value is gateway_exc, (
            "the exception propagating out of watchdog_tick must be the "
            "SAME object db_read_with_retry raised"
        )
        assert chain.execute.call_count == 3, (
            "db_read_with_retry must attempt exactly DB_READ_MAX_RETRIES=3 "
            "times before giving up"
        )
        assert spy.delays == [0.0, 0.0], (
            "the backoff patch must have applied -- an unpatched retry "
            "would sleep ~3s across 3 attempts (attempts 0 and 1 sleep, "
            f"attempt 2 raises); got the delays {spy.delays}"
        )


# ---------------------------------------------------------------------------
# Claimed-row contract (audit-2026-05-07 H-0529)
# ---------------------------------------------------------------------------
# The claim RPCs RETURN SETOF compute_jobs, so each claimed row is a full
# compute_jobs record. dispatch_tick dereferences `job["id"]` unconditionally
# when building the mark_done / mark_failed closures and reads
# `job.get("claim_token")` for the P97 fence. Before H-0529 the claim path was
# typed `Any`, so a column rename in a future migration (e.g. RETURNS shape
# `id` -> `job_id`) would surface as a runtime KeyError on the hot path rather
# than a type error. `ClaimedJob` pins that contract. These tests encode the
# intent: the keys the worker dereferences unconditionally MUST be required,
# and the optional/defensive ones MUST be declared so the row shape stays a
# single source of truth alongside the consumer.
# ---------------------------------------------------------------------------


class TestClaimedJobContract:
    def test_id_is_required(self) -> None:
        """`id` is dereferenced unconditionally (`j["id"]`, `job["id"]` in the
        mark closures), so it MUST be a required key on ClaimedJob. If a future
        edit demotes it to optional (or renames it), the worker's
        `job["id"]` KeyError risk returns silently — this assertion is the
        type-contract guard the finding asks for."""
        from main_worker import ClaimedJob

        assert "id" in ClaimedJob.__required_keys__, (
            "ClaimedJob.id must be required — dispatch_tick indexes job['id'] "
            "unconditionally when building mark_* RPC closures"
        )

    def test_fence_and_dispatch_keys_are_declared(self) -> None:
        """`claim_token` (P97 fence, read via .get()) and `kind` (forwarded to
        dispatch()) must be part of the declared contract so the row shape
        documents every field the worker / dispatch consumer touches."""
        from main_worker import ClaimedJob

        declared = ClaimedJob.__required_keys__ | ClaimedJob.__optional_keys__
        for key in ("claim_token", "kind", "strategy_id", "portfolio_id"):
            assert key in declared, (
                f"ClaimedJob must declare {key!r}: the worker or dispatch() "
                f"reads it. Declared keys: {sorted(declared)}"
            )

    @pytest.mark.asyncio
    async def test_claimed_row_drives_id_and_claim_token_through_marks(self) -> None:
        """A row shaped per ClaimedJob flows through dispatch_tick: `id` lands
        in the mark_done RPC and `claim_token` is threaded through as
        p_claim_token (the P97 fence). This pins that the worker reads the
        ClaimedJob fields by their contracted names."""
        job = {
            "id": "cj-contract-1",
            "kind": "compute_analytics_from_csv",
            "strategy_id": "strat-contract",
            "claim_token": "tok-contract-xyz",
        }
        mock_supabase = MagicMock()
        claim_chain = MagicMock()
        claim_chain.execute.return_value = MagicMock(data=[job])
        mark_chain = MagicMock()
        mark_chain.execute.return_value = MagicMock(data=None)

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return claim_chain
            if name == "renew_compute_job_claims":
                # Phase 227 claim fence: the realistic answer is "all still mine".
                renew_chain = MagicMock()
                renew_chain.execute.return_value = MagicMock(data=list(params["p_job_ids"]))
                return renew_chain
            return mark_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-contract")

        mark_done_calls = [
            c for c in mock_supabase.rpc.call_args_list
            if c.args[0] == "mark_compute_job_done"
        ]
        assert len(mark_done_calls) == 1
        params = mark_done_calls[0].args[1]
        assert params["p_job_id"] == "cj-contract-1"
        assert params["p_claim_token"] == "tok-contract-xyz"

    @pytest.mark.asyncio
    async def test_c_pr5_02_no_null_claim_token_on_mark_done_for_fenced_jobs(
        self,
    ) -> None:
        """C-PR5-02 (audit-2026-05-07): for any claimed job that came with a
        non-NULL claim_token (i.e. every production claim through migration
        117), the mark_compute_job_done RPC MUST be called with
        ``p_claim_token != None``. A regression that passed NULL would
        silently bypass the P97 fence — exactly the production-critical
        gap the audit flagged. Pins the contract so a future refactor
        that drops ``claim_token=claim_token`` from the closure fails this
        test immediately rather than at the next watchdog reclaim.
        """
        job = {
            "id": "cj-c-pr5-02",
            "kind": "compute_analytics_from_csv",
            "strategy_id": "strat-c-pr5-02",
            "claim_token": "tok-must-thread",
        }
        mock_supabase = MagicMock()
        claim_chain = MagicMock()
        claim_chain.execute.return_value = MagicMock(data=[job])
        mark_chain = MagicMock()
        mark_chain.execute.return_value = MagicMock(data=None)

        def _rpc_side_effect(name: str, params: dict):
            if name == "claim_compute_jobs_with_priority":
                return claim_chain
            return mark_chain

        mock_supabase.rpc.side_effect = _rpc_side_effect

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-c-pr5-02")

        # The contract: EVERY mark RPC call (done or failed) carries a
        # non-NULL p_claim_token. If a future refactor drops the
        # threading, this assertion fails before the change ships.
        for c in mock_supabase.rpc.call_args_list:
            if c.args[0] in ("mark_compute_job_done", "mark_compute_job_failed"):
                assert c.args[1].get("p_claim_token") is not None, (
                    f"{c.args[0]} called with NULL p_claim_token — would silently "
                    "bypass the P97 fence (C-PR5-02)"
                )


# ---------------------------------------------------------------------------
# redteam-2026-05 W1 (LOW9) — daily-enqueue startup gate
# ---------------------------------------------------------------------------
# `daily_enqueue_loop` previously ran the FULL enqueue on EVERY worker startup.
# Railway redeploys/crashes within one day therefore triggered multiple full
# enqueue passes. The per-strategy partial-unique dedup only absorbs duplicates
# while the prior batch is still IN-FLIGHT (status pending/running/
# done_pending_children — migration 20260411144407); once those jobs complete,
# a same-day re-seed inserts FRESH duplicate poll_positions jobs → queue
# inflation. The startup tick is now gated on `_daily_enqueue_already_ran_today`
# so a restart within the same UTC day does NOT re-seed; the genuine 24h
# periodic tick is unaffected.
# ---------------------------------------------------------------------------


class TestDailyEnqueueStartupGate:
    @staticmethod
    def _supabase_with_latest(created_at):
        """Build a mock supabase whose poll_positions/daily_loop query returns
        a single row with the given created_at (or [] when None)."""
        mock_supabase = MagicMock()
        chain = MagicMock()
        # The gate builds: table().select().eq().eq().order().limit().execute()
        chain.select.return_value = chain
        chain.eq.return_value = chain
        chain.order.return_value = chain
        chain.limit.return_value = chain
        rows = [] if created_at is None else [{"created_at": created_at}]
        chain.execute.return_value = MagicMock(data=rows)
        mock_supabase.table.return_value = chain
        return mock_supabase

    @pytest.mark.asyncio
    async def test_gate_true_when_already_enqueued_today(self) -> None:
        """If the most-recent daily_loop poll_positions job was created earlier
        today (UTC), the gate returns True → startup enqueue must be skipped."""
        from datetime import datetime, timezone

        from main_worker import _daily_enqueue_already_ran_today

        today_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        mock_supabase = self._supabase_with_latest(today_iso)
        with patch("main_worker.get_supabase", return_value=mock_supabase):
            assert await _daily_enqueue_already_ran_today() is True

    @pytest.mark.asyncio
    async def test_gate_false_when_last_enqueue_was_yesterday(self) -> None:
        """A prior-day enqueue must NOT suppress today's startup seed."""
        from datetime import datetime, timedelta, timezone

        from main_worker import _daily_enqueue_already_ran_today

        yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).replace(
            microsecond=0
        ).isoformat()
        mock_supabase = self._supabase_with_latest(yesterday)
        with patch("main_worker.get_supabase", return_value=mock_supabase):
            assert await _daily_enqueue_already_ran_today() is False

    @pytest.mark.asyncio
    async def test_gate_false_when_no_prior_enqueue(self) -> None:
        """No daily_loop poll_positions job yet → gate must allow the seed."""
        from main_worker import _daily_enqueue_already_ran_today

        mock_supabase = self._supabase_with_latest(None)
        with patch("main_worker.get_supabase", return_value=mock_supabase):
            assert await _daily_enqueue_already_ran_today() is False

    @pytest.mark.asyncio
    async def test_gate_fail_safe_on_error(self) -> None:
        """Any error in the gate query (env unset, DB down) must FAIL SAFE to
        False so the legitimate daily seed still fires — skipping it would be
        the worse failure."""
        from main_worker import _daily_enqueue_already_ran_today

        with patch(
            "main_worker.get_supabase",
            side_effect=RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_KEY required"),
        ):
            assert await _daily_enqueue_already_ran_today() is False

    @pytest.mark.asyncio
    async def test_startup_tick_skipped_when_gate_true(self) -> None:
        """The whole point (LOW9): a restart within the same day must NOT run a
        second full enqueue pass. With the gate True, daily_enqueue_loop's
        startup tick must NOT call daily_enqueue_tick."""
        import main_worker

        original = main_worker.SHUTDOWN
        main_worker.SHUTDOWN = asyncio.Event()
        main_worker.SHUTDOWN.set()  # exit the loop after the (skipped) startup
        try:
            tick_calls = 0

            async def _counting_tick() -> None:
                nonlocal tick_calls
                tick_calls += 1

            with patch("main_worker.daily_enqueue_tick", new=_counting_tick), \
                 patch(
                     "main_worker._daily_enqueue_already_ran_today",
                     new=AsyncMock(return_value=True),
                 ):
                loop_task = asyncio.create_task(
                    main_worker.daily_enqueue_loop(interval=3600.0)
                )
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task.done()
            assert tick_calls == 0, (
                "startup enqueue must be SKIPPED when the daily enqueue already "
                f"ran today; daily_enqueue_tick was called {tick_calls} times"
            )
        finally:
            main_worker.SHUTDOWN = original

    @pytest.mark.asyncio
    async def test_startup_tick_runs_when_gate_false(self) -> None:
        """Conversely, a fresh day (gate False) must still run the startup
        seed exactly once — the gate must not suppress legitimate seeding."""
        import main_worker

        original = main_worker.SHUTDOWN
        main_worker.SHUTDOWN = asyncio.Event()
        main_worker.SHUTDOWN.set()
        try:
            tick_calls = 0

            async def _counting_tick() -> None:
                nonlocal tick_calls
                tick_calls += 1

            with patch("main_worker.daily_enqueue_tick", new=_counting_tick), \
                 patch(
                     "main_worker._daily_enqueue_already_ran_today",
                     new=AsyncMock(return_value=False),
                 ):
                loop_task = asyncio.create_task(
                    main_worker.daily_enqueue_loop(interval=3600.0)
                )
                done, pending = await asyncio.wait({loop_task}, timeout=2.0)
                for p in pending:
                    p.cancel()

            assert loop_task.done()
            assert tick_calls == 1, (
                f"startup enqueue must run once on a fresh day; got {tick_calls}"
            )
        finally:
            main_worker.SHUTDOWN = original


# ---------------------------------------------------------------------------
# FLIPRETRY-02 / FLIPRETRY-04: role-aware claim + per-job healthz refresh
# ---------------------------------------------------------------------------
class TestWorkerClaimRole:
    """WORKER_CLAIM_ROLE maps to the claim RPC's p_kind_include/p_kind_exclude
    args. Default 'all' MUST keep the claim payload byte-identical to prod
    today (no p_kind_* keys), so merging this plan changes nothing until the
    founder cuts over both workers (plan 03)."""

    def _empty_claim_supabase(self):
        mock_supabase = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[])
        mock_supabase.rpc.return_value = chain
        return mock_supabase

    def _claim_params(self, mock_supabase):
        """Return the params dict of the claim_compute_jobs_with_priority call."""
        for c in mock_supabase.rpc.call_args_list:
            if c.args[0] == "claim_compute_jobs_with_priority":
                return c.args[1]
        raise AssertionError("no claim_compute_jobs_with_priority RPC call recorded")

    def test_invalid_role_raises_value_error(self) -> None:
        import main_worker

        with pytest.raises(ValueError):
            main_worker._validate_claim_role("bogus")
        # Valid roles pass through unchanged.
        for role in ("all", "interactive", "backfill"):
            assert main_worker._validate_claim_role(role) == role

    @pytest.mark.asyncio
    async def test_role_all_payload_byte_identical(self) -> None:
        """role='all' → the claim payload has EXACTLY the 3 legacy keys and NO
        p_kind_* keys. This assertion fails if anyone later adds an
        unconditional p_kind_* arg (byte-identical merge safety pin)."""
        import main_worker

        mock_supabase = self._empty_claim_supabase()
        with patch("main_worker.WORKER_CLAIM_ROLE", "all"), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            await dispatch_tick("worker-role-all")

        params = self._claim_params(mock_supabase)
        assert set(params.keys()) == {
            "p_batch_size", "p_worker_id", "p_unified_backbone_active",
        }, f"role=all must be byte-identical; got extra keys: {params.keys()}"

    @pytest.mark.asyncio
    async def test_role_interactive_excludes_backfill_kinds(self) -> None:
        import main_worker

        mock_supabase = self._empty_claim_supabase()
        with patch("main_worker.WORKER_CLAIM_ROLE", "interactive"), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            await dispatch_tick("worker-role-interactive")

        params = self._claim_params(mock_supabase)
        assert params.get("p_kind_exclude") == list(main_worker.BACKFILL_KINDS)
        assert "p_kind_include" not in params

    @pytest.mark.asyncio
    async def test_role_backfill_includes_only_backfill_kinds(self) -> None:
        import main_worker

        mock_supabase = self._empty_claim_supabase()
        with patch("main_worker.WORKER_CLAIM_ROLE", "backfill"), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock()):
            await dispatch_tick("worker-role-backfill")

        params = self._claim_params(mock_supabase)
        assert params.get("p_kind_include") == list(main_worker.BACKFILL_KINDS)
        assert "p_kind_exclude" not in params

    @pytest.mark.asyncio
    async def test_backfill_role_refuses_legacy_fallback(self) -> None:
        """With role='backfill' and the 42883 fallback triggered, dispatch_tick
        claims NOTHING (the 2-arg legacy claim cannot filter by kind) and never
        calls the legacy claim RPC — a backfill worker must never take
        interactive jobs out-of-role."""
        import main_worker

        class _Undef(Exception):
            code = "42883"

        def _rpc_side_effect(name: str, params: dict):
            chain = MagicMock()
            if name == "claim_compute_jobs_with_priority":
                chain.execute.side_effect = _Undef("does not exist")
            else:
                chain.execute.return_value = MagicMock(data=None)
            return chain

        mock_supabase = MagicMock()
        mock_supabase.rpc.side_effect = _rpc_side_effect

        # Reset the module fallback latch so this test is order-independent.
        _saved = (main_worker._FALLBACK_CLAIM_RPC, main_worker._FALLBACK_LATCHED_AT)
        main_worker._FALLBACK_CLAIM_RPC = False
        main_worker._FALLBACK_LATCHED_AT = 0.0
        try:
            with patch("main_worker.WORKER_CLAIM_ROLE", "backfill"), \
                 patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=AsyncMock()) as mock_dispatch:
                await dispatch_tick("worker-backfill-fallback")
        finally:
            main_worker._FALLBACK_CLAIM_RPC, main_worker._FALLBACK_LATCHED_AT = _saved

        rpc_names = [c.args[0] for c in mock_supabase.rpc.call_args_list]
        assert "claim_compute_jobs" not in rpc_names, (
            "backfill role must NOT fall back to the unfilterable legacy claim"
        )
        mock_dispatch.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_interactive_role_still_falls_back(self) -> None:
        """role='interactive' keeps today's behavior on 42883 — it still falls
        back to the legacy claim (the degraded-exclusion warning names it)."""
        import main_worker

        class _Undef(Exception):
            code = "42883"

        legacy_called = {"n": 0}

        def _rpc_side_effect(name: str, params: dict):
            chain = MagicMock()
            if name == "claim_compute_jobs_with_priority":
                chain.execute.side_effect = _Undef("does not exist")
            elif name == "claim_compute_jobs":
                legacy_called["n"] += 1
                chain.execute.return_value = MagicMock(data=[])
            else:
                chain.execute.return_value = MagicMock(data=None)
            return chain

        mock_supabase = MagicMock()
        mock_supabase.rpc.side_effect = _rpc_side_effect

        _saved = (main_worker._FALLBACK_CLAIM_RPC, main_worker._FALLBACK_LATCHED_AT)
        main_worker._FALLBACK_CLAIM_RPC = False
        main_worker._FALLBACK_LATCHED_AT = 0.0
        try:
            with patch("main_worker.WORKER_CLAIM_ROLE", "interactive"), \
                 patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=AsyncMock()):
                await dispatch_tick("worker-interactive-fallback")
        finally:
            main_worker._FALLBACK_CLAIM_RPC, main_worker._FALLBACK_LATCHED_AT = _saved

        assert legacy_called["n"] == 1, "interactive role must still fall back"


class TestPerJobHealthzRefresh:
    """FLIPRETRY-04: LAST_TICK_AT refreshes BETWEEN jobs in a claimed batch so
    a batch of bounded-slow backfill jobs keeps healthz honest — while a
    genuinely frozen dispatch still gets no refresh and goes stale."""

    @pytest.mark.asyncio
    async def test_last_tick_advances_between_jobs(self) -> None:
        import main_worker
        import main_worker_healthz

        jobs = [
            {"id": "job-0", "kind": "derive_broker_dailies", "api_key_id": "k-0"},
            {"id": "job-1", "kind": "derive_broker_dailies", "api_key_id": "k-1"},
        ]

        def _rpc_side_effect(name: str, params: dict):
            chain = MagicMock()
            if name == "claim_compute_jobs_with_priority":
                chain.execute.return_value = MagicMock(data=jobs)
            else:
                chain.execute.return_value = MagicMock(data=None)
            return chain

        mock_supabase = MagicMock()
        mock_supabase.rpc.side_effect = _rpc_side_effect

        # Capture LAST_TICK_AT at the moment each dispatch STARTS. A refresh at
        # the top of each for-job iteration means the 2nd dispatch sees a
        # STRICTLY LATER tick than the 1st. Assert NO refresh happens DURING a
        # single dispatch await (the refresh is between jobs, not mid-frozen-job).
        seen: list[float] = []

        async def _dispatch(job):
            during_before = main_worker_healthz.LAST_TICK_AT
            seen.append(during_before)
            await asyncio.sleep(0)  # yield; a frozen job would never return here
            during_after = main_worker_healthz.LAST_TICK_AT
            assert during_after == during_before, (
                "LAST_TICK_AT must NOT refresh DURING a single dispatch (only "
                "between jobs) — a frozen job must still be able to go stale"
            )
            return DispatchResult(outcome=DispatchOutcome.DONE)

        _saved_tick = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.WORKER_CLAIM_ROLE", "all"), \
                 patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=_dispatch):
                await dispatch_tick("worker-refresh")
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved_tick

        assert len(seen) == 2
        assert seen[1] > seen[0], (
            f"LAST_TICK_AT must strictly advance between jobs; got {seen}"
        )


# ---------------------------------------------------------------------------
# JOB-03 / SC-3b — SQL <-> Python reaper-threshold drift gate
# ---------------------------------------------------------------------------
# The reaper's staleness threshold exists in TWO places: the Python constant
# STRATEGY_ANALYTICS_REAP_THRESHOLD (declared canonical) and the interval
# literal baked into the pg_cron body of the migration named below. Nothing at
# runtime reconciles them — the migration is applied by Supabase, the constant is
# read by nobody at runtime — so silent divergence is invisible until the reaper
# either mis-reaps healthy chains (literal too small) or never fires (too large).
# This gate makes that divergence a red build instead.
#
# ⚠️ The name below must always point at the migration that registers the
# CURRENTLY DEPLOYED cron body. Phase 142.1 (D-11/D-17) re-registered the same
# pg_cron job under a later migration, so this constant moved with it; leaving it
# on the superseded file would have kept this gate green while guarding a body
# pg_cron no longer runs — the third instance of the silent-narrowing class the
# phase exists to close (corrections C-10 / D-04 / D-10). services/job_worker.py's
# STRATEGY_ANALYTICS_REAP_THRESHOLD comment names the same file; the two move
# together, and test_migration_file_exists below says so in its failure message.
#
# ⚠️⚠️ MOVED AGAIN by D-19 — and the reason is worth reading before the next
# forward-only re-registration. D-19 re-registered this job a THIRD time (to
# restore the LIMIT bound; see that migration's header). The pointer was left on
# the superseded file, so this gate went on guarding a body pg_cron no longer
# runs while staying green — which is structurally the SAME defect D-19 itself
# fixed one layer down, where the SQL gate asserted a bound the planner did not
# apply. Caught by the phase's migration review, not by any gate.
#
# The SQL gate at supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql
# is immune to this class because it EXECUTEs the real cron.job row rather than
# scanning a file. THIS gate is a file scan, so its pointer is hand-maintained
# and will rot again unless the rule is followed:
#
#   RULE: every forward-only cron re-registration moves this pointer, and
#   job_worker.py's cross-reference, in the SAME commit as the migration.

_REAPER_MIGRATION_NAME = (
    "20260803130000_reaper_limit_bound_materialized_cte.sql"
)


def _reaper_migration_path() -> pathlib.Path:
    """Repo-root-relative path to the reaper migration.

    ``parents[2]`` from ``analytics-service/tests/`` is the repo root, matching
    the resolution in ``tests/test_migration_132.py``.
    """
    return (
        pathlib.Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / _REAPER_MIGRATION_NAME
    )


def _reaper_cron_body() -> str:
    """The text BETWEEN the ``$cron$`` delimiters — i.e. exactly the body that
    ``cron.schedule`` stores and pg_cron executes.

    Scoping to the body is load-bearing, not tidiness. The migration's prose
    header legitimately discusses ``computed_at`` at length (it explains why
    ``computed_at`` is the wrong ONGOING key and why it is acceptable as the
    one-shot backfill anchor), and the backfill statement itself reads
    ``computed_at``. A whole-file grep would therefore be TRIPPED by a comment
    and by correct code. Grep-gate hygiene: prose must neither satisfy nor trip
    the gate.
    """
    src = _reaper_migration_path().read_text(encoding="utf-8")
    match = re.search(r"\$cron\$(.*?)\$cron\$", src, flags=re.DOTALL)
    assert match is not None, (
        f"{_REAPER_MIGRATION_NAME} has no $cron$...$cron$ block. The reaper body "
        "must be an INLINE dollar-quoted literal passed to cron.schedule (no "
        "named function => no SECURITY DEFINER surface and no caller-suppliable "
        "threshold). If the body moved into a function, this gate and the phase's "
        "threat model both need revisiting."
    )
    body = match.group(1)
    # Anti-vacuity guard (PATTERNS S-5): if the extraction silently returns
    # nothing, every negative assertion below would pass by default.
    assert "UPDATE public.strategy_analytics" in body, (
        "extracted $cron$ body does not contain the reaping UPDATE — the "
        f"extraction is broken, so the assertions below prove nothing. Body was: "
        f"{body[:200]!r}"
    )
    return body


class TestReaperThresholdDriftGate:
    """JOB-03 / Falsifiability Ledger SC-3b. The interval literal deployed in the
    pg_cron reaper body MUST equal the canonical Python constant. If they drift,
    the number that was DERIVED (and guarded by TestReaperThresholdInvariant) is
    not the number that RUNS, and every guarantee in this phase is about a
    constant nothing executes."""

    def test_migration_file_exists(self) -> None:
        """The migration is on disk under its exact expected name.

        Catches a silent rebase-drop or a rename of the slot out from under the
        constant's own comment block (job_worker.py names this filename
        explicitly). Without this, the two tests below would fail with an
        unhelpful FileNotFoundError instead of naming the real cause.
        """
        path = _reaper_migration_path()
        assert path.is_file(), (
            f"reaper migration missing at {path}. services/job_worker.py's "
            "STRATEGY_ANALYTICS_REAP_THRESHOLD comment names this file as the "
            "consumer of the constant; if the migration was renamed, update "
            "_REAPER_MIGRATION_NAME here and that comment together."
        )

    def test_sql_interval_literal_equals_python_constant(self) -> None:
        """SC-3b: change the migration's interval literal and this goes RED.

        Oracle note (VALIDATION.md §Oracle Independence, deliberate exception
        #2): this test IMPORTS STRATEGY_ANALYTICS_REAP_THRESHOLD from the module
        it pins. That is correct for a DRIFT gate — the Python side is DECLARED
        canonical, and the property under test is SQL==Python equality, not value
        correctness. VALUE correctness is owned separately by
        TestReaperThresholdInvariant, whose chain-inclusive ceiling is derived
        from local literals and does not trust this constant.
        """
        from services.job_worker import STRATEGY_ANALYTICS_REAP_THRESHOLD

        body = _reaper_cron_body()

        intervals = {
            literal.strip().lower()
            for literal in re.findall(
                r"interval\s*'([^']+)'", body, flags=re.IGNORECASE
            )
        }
        assert intervals, (
            "the deployed reaper body carries NO interval literal at all — the "
            "staleness threshold is missing, so every 'computing' row with a "
            "non-NULL stamp and no active job is reapable immediately."
        )
        expected = STRATEGY_ANALYTICS_REAP_THRESHOLD.strip().lower()
        assert intervals == {expected}, (
            f"SQL<->Python threshold DRIFT. The pg_cron body in "
            f"{_REAPER_MIGRATION_NAME} carries interval literal(s) "
            f"{sorted(intervals)!r}, but services/job_worker.py "
            f"STRATEGY_ANALYTICS_REAP_THRESHOLD is {expected!r}. The Python "
            "constant is CANONICAL: change it there first (re-running "
            "TestReaperThresholdInvariant to confirm the new value still clears "
            "the chain-inclusive ceiling), then update the migration literal and "
            "its header to match. A literal SMALLER than the ceiling reaps "
            "healthy in-flight chains as 'failed' — a false failure on a money "
            "surface."
        )

    def test_cron_body_never_keys_on_computed_at(self) -> None:
        """P-1 pinned at the SOURCE-TEXT level, so the trap reddens in CI with no
        database.

        ``computed_at`` is wrong in BOTH directions as the ongoing key: the
        status bridge re-stamps it ``now()`` on every job transition (so a
        multi-hop chain would never be reaped), and the Python runner's entry
        upsert omits it (so it holds the prior 'complete' run's value and the row
        would be reaped instantly). ``updated_at`` does not exist on
        strategy_analytics at all — the deleted one-off script raised 42703 on
        exactly that. Neither may appear in the deployed body.
        """
        body = _reaper_cron_body()

        assert "computed_at" not in body, (
            "the deployed reaper body references computed_at. The status bridge "
            "re-stamps computed_at = now() on EVERY job transition, so a keyed-on-"
            "computed_at reaper never fires for a multi-hop chain — this is the "
            "Phase 106 janitor bug that was reverted, and the reason "
            "computing_started_at exists. Key on computing_started_at."
        )
        assert "updated_at" not in body, (
            "the deployed reaper body references updated_at, a column "
            "strategy_analytics does not have. The deleted one-off "
            "scripts/reset_stuck_computing_rows.py filtered on updated_at and "
            "raised 42703 under PostgREST; do not carry that defect into SQL."
        )
        # Positive control (PATTERNS S-5): the two negative asserts above would
        # also pass on a body that had been gutted. Pin what MUST be present.
        assert "computing_started_at" in body, (
            "the deployed reaper body does not reference computing_started_at at "
            "all — the negative assertions above are passing vacuously."
        )


# ---------------------------------------------------------------------------
# JOB-04 (Phase 143) — worker-side Sentry: bootstrap + reconcile-sweep alert
# ---------------------------------------------------------------------------
#
# Phase 143's pg_cron sweep heals the one enqueue-drop shape no in-request
# guard can see (`after()` never ran at all, so the strategy has persisted
# dailies, ZERO compute_jobs rows and no strategy_analytics row). SC#1 says the
# heal must not be silent: "a Sentry alert fires".
#
# D-11 locks the mechanism: the cron stamps
# `metadata = {"source": "reconcile-sweep", "detected_at": <ts>}` on the job it
# re-enqueues, and the Python worker emits the Sentry event when it CLAIMS that
# job. Its 2026-08-16 ⛔ CORRECTION is what shapes these tests: research
# (143-RESEARCH.md L-1) found `main_worker.py` had ZERO Sentry references, and
# `sentry_sdk.capture_*` with no initialized client is a SILENT NO-OP. So the
# capture test alone cannot prove the alert is real — it installs a spy, so it
# stays GREEN with `init_sentry()` deleted from `main()`. The bootstrap test
# below is the separate, load-bearing half.
#
# Oracle independence (143-PATTERNS "Established Patterns"): every literal
# below is declared HERE and names its production source, rather than being
# imported from the code under test.

# Marker contract — production source: analytics-service/main_worker.py,
# dispatch_tick() claim loop. The SQL half (the cron body that WRITES this
# marker) is pinned separately by Plan 03's TestReconcileSweepMarkerContract.
_SWEEP_MARKER_KEY = "source"
_SWEEP_MARKER_VALUE = "reconcile-sweep"
_SWEEP_DETECTED_AT_KEY = "detected_at"

# Event shape — production source: analytics-service/main_worker.py,
# dispatch_tick() capture_message call.
_SWEEP_ALERT_MESSAGE = "Dropped compute-job enqueue healed by reconciliation sweep"
_SWEEP_ALERT_LEVEL = "warning"
_SWEEP_SURFACE_TAG = "reconcile-sweep"


class _FakeScope:
    """Records `set_tag` / `set_extra` verbatim.

    Deliberately minimal: anything the real sentry Scope exposes that
    main_worker does NOT call must not be silently invented here — an
    AttributeError from this fake is a genuine test failure, not a gap in the
    double (the discipline recorded at tests/test_secret_misconfig_signal.py:88-90).
    """

    def __init__(self) -> None:
        self.tags: dict[str, Any] = {}
        self.extras: dict[str, Any] = {}

    def set_tag(self, key: str, value: Any) -> None:
        self.tags[key] = value

    def set_extra(self, key: str, value: Any) -> None:
        self.extras[key] = value


class _FakeSentry:
    """Stands in for the `sentry_sdk` MODULE in main_worker's namespace.

    Exposes exactly the two surfaces the emission uses: `new_scope()` and
    `capture_message()`.

    `capture_raises` drives the transport-failure arm: the capture is recorded
    FIRST (so the test can prove the emission was attempted) and then raises,
    which is what a real transport fault looks like from the caller's side.
    """

    def __init__(self, capture_raises: BaseException | None = None) -> None:
        self.captures: list[dict[str, Any]] = []
        self.scopes: list[_FakeScope] = []
        self._capture_raises = capture_raises
        self._current = _FakeScope()

    @contextmanager
    def new_scope(self) -> Iterator[_FakeScope]:
        scope = _FakeScope()
        self._current = scope
        self.scopes.append(scope)
        yield scope

    def capture_message(self, message: str, level: str | None = None) -> None:
        self.captures.append(
            {
                "message": message,
                "level": level,
                "tags": dict(self._current.tags),
                "extras": dict(self._current.extras),
            }
        )
        if self._capture_raises is not None:
            raise self._capture_raises

    def serialised(self) -> str:
        return "\n".join(
            f"{c['message']} | {c['level']} | "
            f"tags={sorted(c['tags'].items())} | extras={sorted(c['extras'].items())}"
            for c in self.captures
        )


def _mock_supabase_for(jobs: list[dict[str, Any]]) -> MagicMock:
    """The TestDispatchTick mocked-supabase harness (:39-110), reused verbatim.

    The claim RPC returns `jobs`; the renew RPC echoes the ids it was asked to
    renew (all still ours); every other RPC name (mark_compute_job_done /
    _failed) resolves to an inert chain.
    """
    mock_supabase = MagicMock()
    claim_chain = MagicMock()
    claim_chain.execute.return_value = MagicMock(data=jobs)
    mark_chain = MagicMock()
    mark_chain.execute.return_value = MagicMock(data=None)

    def _rpc_side_effect(name: str, params: dict) -> MagicMock:
        if name == "claim_compute_jobs_with_priority":
            return claim_chain
        if name == "renew_compute_job_claims":
            # Phase 227 claim fence: the realistic answer is "all still mine".
            renew_chain = MagicMock()
            renew_chain.execute.return_value = MagicMock(data=list(params["p_job_ids"]))
            return renew_chain
        return mark_chain

    mock_supabase.rpc.side_effect = _rpc_side_effect
    return mock_supabase


def _rpc_names(mock_supabase: MagicMock) -> list[str]:
    return [c.args[0] for c in mock_supabase.rpc.call_args_list]


class TestMainWorkerSentryBootstrap:
    """`main_worker.main()` must call `init_sentry()`.

    ⚠️ Written from FIRST PRINCIPLES: no existing test in this repo asserts
    that `main_worker.main()` calls anything (143-PATTERNS "Analog C" — the
    nearest precedent, tests/test_encryption.py:121-138, documents the wiring
    in a DOCSTRING rather than pinning it). That prose-only convention is
    exactly what is not good enough here.

    Why this test is load-bearing and not decorative (D-11 ⛔ CORRECTION):
    TestReconcileSweepAlert below installs a `_FakeSentry` spy, so it captures
    events whether or not a real Sentry client was ever initialized. Delete
    `init_sentry()` from `main()` and that class stays GREEN while production
    emits nothing at all — `sentry_sdk.capture_*` without `sentry_sdk.init` is
    a silent no-op (143-RESEARCH.md L-1). THIS test is the only thing standing
    between SC#1's "a Sentry alert fires" and the silent-alerting defect class
    the milestone has already closed twice.
    """

    @pytest.mark.asyncio
    async def test_main_calls_init_sentry(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Awaiting main() invokes init_sentry exactly once.

        Everything main() does BESIDES the bootstrap is stubbed: KEK
        validation, the prod-guard (env-dependent — an inherited
        SUPABASE_URL=prod in the invoking shell would make the REAL guard
        refuse and fail this test for the wrong reason; it has its own suite
        in test_local_worker_prod_guard.py), the three worker loops, the
        healthz server, and the signal-handler registration. `start_healthz_server` is patched on
        `main_worker_healthz` because main() imports it inside the function
        body (main_worker.py:975-976), so the module attribute is what resolves
        at call time.
        """
        import main_worker_healthz

        # Signal handlers: main() registers SIGTERM/SIGINT on the RUNNING loop.
        # Patch the bound method on the actual loop object rather than reaching
        # into asyncio — narrower, and it cannot leak past this test.
        loop = asyncio.get_running_loop()
        monkeypatch.setattr(loop, "add_signal_handler", lambda *a, **k: None)

        init_spy = MagicMock()

        with patch.object(main_worker, "init_sentry", init_spy), \
             patch.object(
                 main_worker,
                 "assert_worker_not_aimed_at_prod_off_platform",
                 MagicMock(),
             ), \
             patch.object(main_worker, "validate_kek_on_startup", MagicMock()), \
             patch.object(main_worker, "dispatch_loop", new=AsyncMock()), \
             patch.object(main_worker, "watchdog_loop", new=AsyncMock()), \
             patch.object(main_worker, "daily_enqueue_loop", new=AsyncMock()), \
             patch.object(main_worker_healthz, "start_healthz_server", new=AsyncMock()):
            await main_worker.main()

        assert init_spy.call_count == 1, (
            "main_worker.main() did not call init_sentry() exactly once (got "
            f"{init_spy.call_count}). Without it the worker process has NO "
            "Sentry client, every sentry_sdk.capture_* in dispatch_tick is a "
            "SILENT no-op, and SC#1's 'a Sentry alert fires' is false in "
            "production while TestReconcileSweepAlert stays green (D-11 "
            "correction / 143-RESEARCH.md L-1)."
        )


class TestReconcileSweepAlert:
    """Claiming a job carrying the reconcile-sweep marker emits one Sentry event.

    Read together with TestMainWorkerSentryBootstrap: that class proves the SDK
    is initialized, this one proves the right event is emitted. Neither is
    sufficient alone — see the D-11 correction quoted above.
    """

    @pytest.fixture(autouse=True)
    def _clear_heal_dedupe(self) -> Any:
        """Isolate the process-lifetime heal de-dupe between tests.

        `main_worker._RECONCILE_ALERTED` is module-level and survives for the
        worker's whole life by design. Without this, test order would decide
        outcomes: whichever test emitted for a given heal key first would
        silently suppress every later test using the same key, and the
        suppression assertions below would pass VACUOUSLY. Cleared on the way
        IN and on the way OUT so neither this class nor any other is affected.
        """
        main_worker._RECONCILE_ALERTED.clear()
        yield
        main_worker._RECONCILE_ALERTED.clear()

    @pytest.mark.asyncio
    async def test_marker_job_captures_sentry_event(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A claimed job whose metadata.source is the sweep marker emits exactly
        one warning-level capture carrying strategy_id and detected_at."""
        detected_at = "2026-08-16T00:00:00Z"
        strategy_id = "11111111-1111-4111-8111-111111111111"
        jobs = [
            {
                "id": "job-sweep-1",
                "kind": "compute_analytics_from_csv",
                "strategy_id": strategy_id,
                "claim_token": "tok-sweep-1",
                # WR-03: FIRST claim. attempts is stamped by the claim RPC
                # (attempts = attempts + 1 over NOT NULL DEFAULT 0), so a
                # freshly-swept row arrives here at 1. Declared EXPLICITLY
                # rather than relying on the production `or 1` fail-open
                # default — a fixture that leans on the default cannot
                # distinguish "emits on first claim" from "emits always".
                "attempts": 1,
                "metadata": {
                    _SWEEP_MARKER_KEY: _SWEEP_MARKER_VALUE,
                    _SWEEP_DETECTED_AT_KEY: detected_at,
                },
            }
        ]
        mock_supabase = _mock_supabase_for(jobs)
        spy = _FakeSentry()
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-test-sweep")

        assert len(spy.captures) == 1, (
            "expected exactly ONE Sentry capture for a reconcile-sweep-marked "
            f"job, got {len(spy.captures)}:\n{spy.serialised()}"
        )
        capture = spy.captures[0]
        assert capture["message"] == _SWEEP_ALERT_MESSAGE
        assert capture["level"] == _SWEEP_ALERT_LEVEL
        assert capture["tags"].get("surface") == _SWEEP_SURFACE_TAG
        assert capture["tags"].get("job_kind") == "compute_analytics_from_csv"
        assert capture["extras"].get("strategy_id") == strategy_id
        assert capture["extras"].get(_SWEEP_DETECTED_AT_KEY) == detected_at
        # Anti-vacuity: the assertions above would also hold if the emission
        # somehow ran while the job never dispatched. Pin that the job still
        # completed its normal path.
        assert _rpc_names(mock_supabase).count("mark_compute_job_done") == 1, (
            "the marked job did not complete its normal mark_done path — the "
            "capture assertions above prove nothing about a job that was "
            "never actually dispatched."
        )

    @pytest.mark.asyncio
    async def test_unmarked_job_does_not_capture(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """No metadata at all, and a foreign metadata.source, both emit nothing.

        The second arm is the one that matters: the emission must key on the
        marker VALUE, not merely on metadata being present. Every cron-enqueued
        job in this repo already carries metadata (correlation_id, etc.), so a
        presence-only check would alert on routine work.
        """
        jobs = [
            {
                "id": "job-plain",
                "kind": "sync_trades",
                "strategy_id": "s-plain",
                "claim_token": "tok-plain",
                "metadata": None,
            },
            {
                "id": "job-other",
                "kind": "sync_trades",
                "strategy_id": "s-other",
                "claim_token": "tok-other",
                "metadata": {_SWEEP_MARKER_KEY: "something-else"},
            },
        ]
        mock_supabase = _mock_supabase_for(jobs)
        spy = _FakeSentry()
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-test-unmarked")

        assert spy.captures == [], (
            "an unmarked job produced a Sentry capture — the sweep alert would "
            f"fire on routine work:\n{spy.serialised()}"
        )
        # Anti-vacuity: a dispatch_tick that blew up before the claim loop
        # would also produce zero captures. Prove both jobs actually ran.
        assert _rpc_names(mock_supabase).count("mark_compute_job_done") == 2, (
            "both unmarked jobs must have dispatched; a zero-capture assertion "
            "over a loop that never executed is vacuous."
        )

    @pytest.mark.asyncio
    async def test_capture_failure_does_not_fail_job(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A Sentry transport failure must never fail the job being dispatched.

        The emission sits in the claim loop BEFORE the `try:` that owns
        dispatch()'s error handling (main_worker.py, DX-07 insertion point), so
        an unwrapped raise here escapes dispatch_tick entirely and takes the
        whole tick — every job in the claimed batch — down with it. T-143-11.
        """
        jobs = [
            {
                "id": "job-sweep-boom",
                "kind": "compute_analytics_from_csv",
                "strategy_id": "s-boom",
                "claim_token": "tok-boom",
                "attempts": 1,
                "metadata": {
                    _SWEEP_MARKER_KEY: _SWEEP_MARKER_VALUE,
                    _SWEEP_DETECTED_AT_KEY: "2026-08-16T00:00:00Z",
                },
            }
        ]
        mock_supabase = _mock_supabase_for(jobs)
        spy = _FakeSentry(capture_raises=RuntimeError("sentry transport down"))
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-test-sweep-boom")

        # The emission was ATTEMPTED (otherwise this test would pass vacuously
        # against an implementation that never emits at all).
        assert len(spy.captures) == 1, (
            "the emission was never attempted, so this test proves nothing "
            "about transport-failure tolerance."
        )
        # ...and the job still reached its DONE mark.
        assert _rpc_names(mock_supabase).count("mark_compute_job_done") == 1, (
            "a Sentry transport failure prevented the job from being marked "
            "done. Telemetry must never fail the work it observes (T-143-11)."
        )
        assert "mark_compute_job_failed" not in _rpc_names(mock_supabase), (
            "a Sentry transport failure was laundered into a job FAILURE."
        )

    @pytest.mark.asyncio
    async def test_reclaimed_marker_job_does_not_re_alert(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Re-claiming an ALREADY-ALERTED heal emits nothing further.

        The marker is not consumed. It lives in compute_jobs.metadata for the
        row's whole lifetime and `claim_compute_jobs_with_priority` MERGES
        metadata (`COALESCE(metadata,'{}') || jsonb_build_object(...)`,
        20260719073701:190-198) rather than replacing it, so it survives every
        re-claim: a failed_retry (up to max_attempts, default 3), a watchdog
        `reset_stalled_compute_jobs` reclaim, a DEFERRED -> defer_compute_job ->
        pending cycle. Unconditional emission therefore reports ONE healed
        strategy as N events, and a flapping job becomes an alert storm on a
        warning-level channel. The count is the signal — SC#1's alert means
        "a dropped enqueue was healed", not "a job was claimed".

        ⚠️ THE SUPPRESSION IS DRIVEN BY A PRIOR SUCCESSFUL EMISSION, NOT BY
        `attempts`. This test used to seed a single job at attempts=3 and assert
        zero captures, which encoded the very bug being fixed: it demanded
        SILENCE for a heal that had never been reported at all. It now drives
        the REAL sequence — claim, emit, re-claim the SAME heal — and pins the
        total at exactly one. The `attempts` values below are deliberately
        DIFFERENT across the two claims (1 then 3, as the watchdog leaves them)
        to prove the de-dupe does not read that column.
        """
        heal = {
            "id": "job-sweep-reclaimed",
            "kind": "compute_analytics_from_csv",
            "strategy_id": "s-reclaimed",
            "claim_token": "tok-reclaimed",
            "metadata": {
                _SWEEP_MARKER_KEY: _SWEEP_MARKER_VALUE,
                _SWEEP_DETECTED_AT_KEY: "2026-08-16T00:00:00Z",
            },
        }
        spy = _FakeSentry()
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)

        # First claim of the heal, then a re-claim of the SAME row.
        for attempts, worker in ((1, "worker-a"), (3, "worker-b")):
            mock_supabase = _mock_supabase_for([{**heal, "attempts": attempts}])
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch(
                     "main_worker.dispatch",
                     new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
                 ):
                await dispatch_tick(worker)
            # Anti-vacuity, per claim: a dispatch_tick that never entered the
            # claim loop would also produce no NEW capture, making the
            # count assertion below meaningless.
            assert _rpc_names(mock_supabase).count("mark_compute_job_done") == 1, (
                f"the {worker} claim never dispatched; a capture-count "
                "assertion over a loop that never executed is vacuous."
            )

        assert len(spy.captures) == 1, (
            "re-claiming an ALREADY-ALERTED reconcile-sweep heal produced "
            f"{len(spy.captures)} Sentry captures, expected exactly 1. The "
            "marker persists on the row and the claim RPC merges metadata, so "
            "every retry, watchdog reclaim and defer would re-fire the alert "
            "for the SAME healed strategy — an operator counting events cannot "
            f"read them as strategies healed:\n{spy.serialised()}"
        )

    @pytest.mark.asyncio
    async def test_heal_whose_first_claim_died_is_still_alerted(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A heal whose FIRST claim died before emitting is still reported once.

        ⚠️ THIS IS THE REGRESSION TEST FOR THE LOST ALERT. The de-dupe was
        `attempts <= 1`. MEASURED 2026-08-17: the watchdog this worker actually
        calls is `reset_stalled_compute_jobs` (main_worker.watchdog_tick), whose
        two UPDATEs set status='pending' and DO NOT touch `attempts`
        (20260516104201:657-670, :681-694) — unlike the sibling
        `reclaim_stuck_compute_jobs`, which decrements
        (`attempts = GREATEST(attempts - 1, 0)`, :596). `failed_retry` re-claim
        likewise keeps the incremented count.

        So the sequence below is REACHABLE IN PRODUCTION: the sweep heals a
        dropped enqueue, the first claim dies before reaching the emission (OOM,
        SIGKILL, host loss — nothing is recorded), the watchdog resets the row,
        and the re-claim arrives carrying attempts=2. Under `attempts <= 1` that
        is False, so the alert was NEVER emitted for that heal — and a dropped
        enqueue healed right after a worker crash is precisely the incident an
        operator most needs paged on. SC#1's "a Sentry alert fires" was false
        for exactly that case.

        The first claim is modelled by dispatching and then clearing nothing:
        the process-lifetime record is only written AFTER a successful
        capture_message, so a claim that never reached the emission leaves no
        record — which is what the crash leaves behind. Here the crash is
        modelled directly: the tick is run with the marker ABSENT from the
        emission path (dispatch raises), then the row comes back at attempts=2.
        """
        detected_at = "2026-08-16T00:00:00Z"
        heal = {
            "id": "job-sweep-crashed-first-claim",
            "kind": "compute_analytics_from_csv",
            "strategy_id": "s-crashed",
            "claim_token": "tok-crashed",
            "metadata": {
                _SWEEP_MARKER_KEY: _SWEEP_MARKER_VALUE,
                _SWEEP_DETECTED_AT_KEY: detected_at,
            },
        }
        spy = _FakeSentry()
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)

        # --- The first claim died before it could emit. -------------------
        # Nothing was recorded for this heal: _RECONCILE_ALERTED is empty
        # (the autouse fixture guarantees it), which is exactly the state a
        # crashed/killed worker leaves behind.
        assert main_worker._RECONCILE_ALERTED == {}, (
            "the heal de-dupe was not empty at the start of this test, so the "
            "'first claim died' precondition does not hold and the assertion "
            "below would prove nothing."
        )

        # --- The watchdog reset the row; it comes back at attempts=2. ------
        # reset_stalled_compute_jobs does NOT decrement attempts, so the
        # re-claim carries 2. This is the value the old `<= 1` gate rejected.
        mock_supabase = _mock_supabase_for([{**heal, "attempts": 2}])
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-after-crash")

        assert len(spy.captures) == 1, (
            "a heal whose FIRST claim died before emitting produced "
            f"{len(spy.captures)} Sentry captures, expected exactly 1. The "
            "watchdog (reset_stalled_compute_jobs) does not decrement attempts, "
            "so this re-claim arrives at attempts=2; any de-dupe keyed on "
            "`attempts` (the old `attempts <= 1`) drops it and the heal is "
            "NEVER reported. That is the case SC#1 exists to page on:\n"
            f"{spy.serialised()}"
        )
        assert spy.captures[0]["extras"]["detected_at"] == detected_at, (
            "the emitted event does not carry the heal's detected_at, so an "
            "operator cannot tie the alert back to the sweep tick that healed it."
        )
        # Anti-vacuity: prove the claim loop actually ran.
        assert _rpc_names(mock_supabase).count("mark_compute_job_done") == 1, (
            "the re-claimed job never dispatched; the capture assertion above "
            "would be measuring a loop that never executed."
        )

        # --- And it does not then storm: a further re-claim adds nothing. ---
        mock_supabase2 = _mock_supabase_for([{**heal, "attempts": 3}])
        with patch("main_worker.get_supabase", return_value=mock_supabase2), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-after-crash-2")

        assert len(spy.captures) == 1, (
            "the recovered heal re-alerted on a subsequent re-claim "
            f"({len(spy.captures)} captures total, expected 1). Fixing the lost "
            "alert must not re-open the alert storm the de-dupe exists to "
            f"prevent:\n{spy.serialised()}"
        )

    @pytest.mark.asyncio
    async def test_marker_job_without_attempts_still_alerts(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The dedupe is FAIL-OPEN: a row with no `attempts` still emits.

        The alert path no longer reads `attempts` AT ALL — the de-dupe is keyed
        on the heal identity (job id + detected_at). This test therefore pins a
        STRUCTURAL property: a claimed row missing that column still produces
        SC#1's event. Over-alerting is recoverable; a silently unreported heal
        is the exact defect class this phase exists to close.

        ⚠️ Be precise about what this test does and does not catch, because
        several plausible neuters were RUN and did NOT redden it:

          * `attempts <= 1` re-introduced      -> GREEN (measured 2026-08-17)
            correctly: `or 1` makes a missing attempts 1, and 1 <= 1 emits.
            The LOST-alert bug that gate causes is caught by
            test_heal_whose_first_claim_died_is_still_alerted, not here.
          * `or 1` -> `or 0` / `.get("attempts", 0)` under `<= 1`
                                               -> GREEN (measured 2026-08-17)
            correctly: 0 <= 1.

        The neuter that DOES redden this test is a strict first-claim check
        over a 0 default:

          * `job.get("attempts", 0) == 1`      -> RED (measured 2026-08-17)
            "a sweep-marked job with NO attempts field emitted 0 events,
             expected 1"

        Recorded here rather than in a summary so the next reader does not
        neuter a default, see green, and conclude the test is vacuous.
        """
        jobs = [
            {
                "id": "job-sweep-noattempts",
                "kind": "compute_analytics_from_csv",
                "strategy_id": "s-noattempts",
                "claim_token": "tok-noattempts",
                # `attempts` deliberately ABSENT.
                "metadata": {
                    _SWEEP_MARKER_KEY: _SWEEP_MARKER_VALUE,
                    _SWEEP_DETECTED_AT_KEY: "2026-08-16T00:00:00Z",
                },
            }
        ]
        mock_supabase = _mock_supabase_for(jobs)
        spy = _FakeSentry()
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-test-sweep-noattempts")

        assert len(spy.captures) == 1, (
            "a sweep-marked job with NO attempts field emitted "
            f"{len(spy.captures)} events, expected 1. The WR-03 first-claim "
            "gate must fail OPEN: a defensive default is never allowed to be "
            "what silences SC#1's alert."
        )

    @pytest.mark.asyncio
    async def test_capture_failure_is_logged_loudly(
        self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        """A failing emission must be LOGGED, not swallowed in silence (WR-02).

        The swallow is correct and stays -- telemetry must never fail the work
        it observes. What is NOT correct is a bare `pass`: if the emission
        itself breaks (an SDK change removing new_scope(), a scope misuse, a
        metadata shape the .get() chain trips on) the SC#1 alert dies exactly as
        silently as the pg_net -> Sentry bridge this phase REJECTED FOR BEING
        SILENTLY FAILABLE. That is the milestone's own declared defect class
        reproduced one layer in.

        No test can observe the REAL emission breaking -- every test in this
        class injects `_FakeSentry` in place of the module -- so the log line is
        the only signal an operator ever gets. This test is what keeps it there.
        """
        strategy_id = "22222222-2222-4222-8222-222222222222"
        jobs = [
            {
                "id": "job-sweep-loud",
                "kind": "compute_analytics_from_csv",
                "strategy_id": strategy_id,
                "claim_token": "tok-loud",
                "attempts": 1,
                "metadata": {
                    _SWEEP_MARKER_KEY: _SWEEP_MARKER_VALUE,
                    _SWEEP_DETECTED_AT_KEY: "2026-08-16T00:00:00Z",
                },
            }
        ]
        mock_supabase = _mock_supabase_for(jobs)
        boom = RuntimeError("sentry transport down")
        spy = _FakeSentry(capture_raises=boom)
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)

        with caplog.at_level(logging.WARNING, logger=main_worker.logger.name), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch(
                 "main_worker.dispatch",
                 new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)),
             ):
            await dispatch_tick("worker-test-sweep-loud")

        # Anti-vacuity: without this the test would pass against an
        # implementation that never emits at all and therefore never fails.
        assert len(spy.captures) == 1, (
            "the emission was never attempted, so this test proves nothing "
            "about what happens when it fails."
        )

        # Keyed on the structured event_type, not on prose: the message wording
        # is free to change, the routing key is the contract.
        emit_failures = [
            r for r in caplog.records
            if getattr(r, "event_type", None) == "reconcile_sweep_alert_emit_failed"
        ]
        assert len(emit_failures) == 1, (
            "a raising reconcile-sweep Sentry emission produced "
            f"{len(emit_failures)} log record(s) carrying event_type="
            "'reconcile_sweep_alert_emit_failed', expected exactly 1. A silent "
            "`except Exception: pass` here means a broken alert path is "
            "INVISIBLE: the sweep goes on healing dropped enqueues, SC#1's "
            "alert never fires, and no log, counter or Sentry event says so -- "
            "the precise failure mode this phase rejected the pg_net bridge "
            "for. Keep the swallow; keep it LOUD."
        )
        record = emit_failures[0]
        assert record.levelno >= logging.WARNING, (
            f"the emit-failure log landed at level {record.levelname}; a broken "
            "alert path must be at WARNING or above or it will not be routed."
        )
        # Triage context: an operator must be able to find the job and the
        # strategy whose heal went unreported, and see the cause.
        rendered = record.getMessage()
        assert "job-sweep-loud" in rendered, (
            "the emit-failure log does not name the JOB id, so an operator "
            f"cannot correlate it to anything: {rendered!r}"
        )
        assert strategy_id in rendered, (
            "the emit-failure log does not name the STRATEGY id, so an "
            f"operator cannot tell WHICH heal went unreported: {rendered!r}"
        )
        assert str(boom) in rendered, (
            "the emit-failure log does not carry the underlying exception, so "
            f"the failure cannot be triaged: {rendered!r}"
        )
        # ...and the job still completed. The log must not have been bought by
        # letting the exception escape.
        assert _rpc_names(mock_supabase).count("mark_compute_job_done") == 1, (
            "the job did not reach its DONE mark — logging the failure must "
            "not change the swallow's behaviour (T-143-11)."
        )


# ---------------------------------------------------------------------------
# JOB-04 / Phase 143 — the CROSS-LANGUAGE metadata marker contract.
#
# The sweep's pg_cron body stamps
# metadata = {"source": "reconcile-sweep", "detected_at": now()} and
# main_worker.dispatch_tick() reads those EXACT literals on claim to fire its
# one warning-level Sentry event. Neither half can see the other. Rename the key
# on the SQL side and the Python read silently never matches; rename it on the
# Python side and the SQL keeps stamping a value nobody reads. In BOTH cases the
# alert dies SILENTLY while every unit test on either side stays green — which
# is precisely the defect class this milestone has spent two phases closing.
# This gate is the only thing that pins the two halves to each other.
#
# ⚠️ POINTER HYGIENE (P-7, and the lesson _REAPER_MIGRATION_NAME above learned
# the hard way, twice). _SWEEP_MIGRATION_NAME is a HAND-MAINTAINED pointer at a
# file. A forward-only re-registration of this cron that leaves the pointer
# behind makes this gate guard a body pg_cron no longer runs, while staying
# green. RULE: every re-registration moves this constant AND
# src/__tests__/reconcile-dropped-enqueue-sweep.test.ts's FIX_TS/FIX_FILENAME in
# the SAME commit as the migration. That TS gate's forward-drift sweep is the
# backstop that makes a violation visible.
#
# ⚠️ Deliberately NOT copied from TestReaperThresholdDriftGate: its SQL<->Python
# equality assertion on an interval literal. There is no Python consumer of the
# sweep's 1-hour grace window, so mirroring it into a Python constant here would
# be a DECORATIVE drift gate — a number nothing executes, guarded against a
# number nothing reads (143-RESEARCH "Don't Hand-Roll"). The marker literals ARE
# read on both sides, which is what makes THIS contract load-bearing.
# ---------------------------------------------------------------------------

# ⚠️ MOVED 2026-08-19 (R3, Phase 146.2) FROM
# "20260819130500_reconcile_sweep_readmit_terminalized_orphans.sql", which had
# itself moved it 2026-08-18 FROM
# "20260816140000_reconcile_dropped_enqueue_sweep.sql". Migration 20260819150000
# re-registers the same cron jobname at the same cadence with ONE conjunct ADDED
# (a readmit ATTEMPT CEILING: a strategy carrying 3 or more terminalizer-marked
# rows is no longer readmitted), so the body 20260819130500 registered is no
# longer the body pg_cron runs. Per the POINTER HYGIENE rule stated above, this
# constant and src/__tests__/reconcile-dropped-enqueue-sweep.test.ts's
# FIX_TS/FIX_FILENAME move in the SAME commit as the migration. The marker
# contract this file pins is UNCHANGED by that migration — the metadata the
# sweep stamps and dispatch_tick() reads is identical — so only the pointer
# moves, not a single assertion below.
_SWEEP_MIGRATION_NAME = "20260819150000_reconcile_sweep_readmit_attempt_ceiling.sql"


def _sweep_migration_path() -> pathlib.Path:
    """Repo-root-relative path to the JOB-04 sweep migration.

    ``parents[2]`` from ``analytics-service/tests/`` is the repo root, matching
    the resolution in ``_reaper_migration_path()`` and ``test_migration_132.py``.
    """
    return (
        pathlib.Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / _SWEEP_MIGRATION_NAME
    )


def _sweep_cron_body() -> str:
    """The text BETWEEN the ``$cron$`` delimiters — i.e. exactly the body that
    ``cron.schedule`` stores and pg_cron executes.

    Scoping to the body is load-bearing, not tidiness: the migration's header
    legitimately DISCUSSES the rejected grace-anchor columns at length while the
    gates forbid them inside the body. Prose must neither satisfy nor trip a
    mechanical gate.
    """
    path = _sweep_migration_path()
    assert path.is_file(), (
        f"the JOB-04 sweep migration is missing at {path}. If it was renamed, "
        f"_SWEEP_MIGRATION_NAME here and FIX_TS/FIX_FILENAME in "
        f"src/__tests__/reconcile-dropped-enqueue-sweep.test.ts must move in the "
        f"SAME commit (P-7)."
    )
    src = path.read_text(encoding="utf-8")
    match = re.search(r"\$cron\$(.*?)\$cron\$", src, flags=re.DOTALL)
    assert match is not None, (
        f"{_SWEEP_MIGRATION_NAME} has no $cron$...$cron$ block. The sweep body "
        "must be an INLINE dollar-quoted literal passed to cron.schedule (no "
        "named function => no SECURITY DEFINER surface and no caller-suppliable "
        "grace interval). If the body moved into a function, this gate and the "
        "phase's threat model both need revisiting."
    )
    body = match.group(1)
    # ANTI-VACUITY GUARD (PATTERNS S-5), and it has already earned its keep:
    # Phase 143 Plan 02 hit exactly this live. An earlier draft of the migration
    # header wrote the cron dollar-tag three times in COMMENTS, so this
    # non-greedy regex matched the PROSE pair and returned a span of comments
    # containing no INSERT at all — under which every assertion below would have
    # passed by default. An empty or wrong extraction must fail LOUDLY, never
    # pass negatives silently.
    assert "INSERT INTO public.compute_jobs" in body, (
        "extracted $cron$ body does not contain the healing INSERT — the "
        f"extraction is broken, so the assertions below prove nothing. Body was: "
        f"{body[:200]!r}"
    )
    return body


class TestReconcileSweepMarkerContract:
    """JOB-04 / D-11. The metadata marker the pg_cron sweep STAMPS must equal the
    marker main_worker.dispatch_tick() READS. Drift on either side silently kills
    the SC#1 alert while both halves' own tests stay green — the SQL side keeps
    stamping, the Python side keeps not matching, and nothing is ever reported."""

    def test_cron_body_marker_matches_worker_literal(self) -> None:
        """The three marker literals appear on BOTH sides of the contract.

        Oracle independence: every literal below is declared LOCALLY in this
        test, naming its two production sources. Nothing is imported from either
        half — a gate that reads its expectation out of one of the artifacts it
        compares cannot fail when that artifact drifts.
        """
        # Production sources:
        #   SQL    — supabase/migrations/20260816140000_...sql, the cron body's
        #            jsonb_build_object('source', 'reconcile-sweep', 'detected_at', now())
        #   Python — analytics-service/main_worker.py, dispatch_tick()'s claim loop
        marker_value = "reconcile-sweep"
        marker_keys = ("source", "detected_at")

        # ----- SQL half -------------------------------------------------
        body = _sweep_cron_body()
        assert "jsonb_build_object" in body, (
            "the deployed sweep body does not build its metadata with "
            "jsonb_build_object, so there is no marker for the worker to read "
            "and a healed strategy is healed SILENTLY."
        )
        assert f"'{marker_value}'" in body, (
            f"the sweep body does not stamp the {marker_value!r} marker VALUE. "
            "main_worker.dispatch_tick() compares metadata['source'] against "
            "that exact string, so without it the Sentry alert never fires and "
            "SC#1's alert half is false in production while every unit test on "
            "both sides stays green."
        )
        for key in marker_keys:
            assert f"'{key}'" in body, (
                f"the sweep body does not stamp the {key!r} metadata KEY. Both "
                "keys are part of the cross-language contract; dropping "
                "'source' kills the alert outright, dropping 'detected_at' "
                "leaves the operator unable to tell a fresh drop from a "
                "month-old one."
            )

        # ----- Python half ----------------------------------------------
        # Scoped to dispatch_tick, not to the whole module: 'source' is a common
        # token and a whole-file grep could be satisfied by an unrelated line.
        worker_src = inspect.getsource(main_worker.dispatch_tick)
        assert worker_src.strip(), (
            "inspect.getsource(main_worker.dispatch_tick) returned nothing, so "
            "the Python half of this contract was never actually inspected."
        )
        # ⚠️ Pin the COMPARISON, not the bare literal. A plain
        # `f'"{marker_value}"' in worker_src` check was written here first and
        # OBSERVED NOT TO FAIL when the comparison's literal was changed to
        # 'reconcile_sweep': the emission also passes the same string as a Sentry
        # TAG (`scope.set_tag("surface", "reconcile-sweep")`), which satisfied the
        # bare-literal form all by itself. The tag is cosmetic; the comparison is
        # what decides whether an event is emitted at all. Pinning the operator
        # with it is the difference between a gate that can fail and one that
        # cannot — see this repo's standing rule.
        assert f'== "{marker_value}"' in worker_src, (
            f"main_worker.dispatch_tick() no longer COMPARES the claimed job's "
            f"metadata against {marker_value!r}. The SQL body still stamps that "
            "value, so the sweep goes on healing dropped enqueues and NOTHING is "
            "ever reported — the silent-alert failure this contract exists to "
            "prevent. Note this assertion deliberately pins the comparison and "
            "not the bare literal, because the same string also appears as a "
            "Sentry tag and would satisfy a looser check. If the marker value "
            "legitimately changed, the migration and this test move in the SAME "
            "commit."
        )
        for key in marker_keys:
            assert f'.get("{key}")' in worker_src, (
                f"main_worker.dispatch_tick() no longer reads the {key!r} key "
                "off the claimed job's metadata. If the emission moved out of "
                "dispatch_tick, move this gate with it — an unmoved gate goes on "
                "inspecting a function that no longer carries the read, and "
                "stays green while the alert is dead."
            )


# ===========================================================================
# Phase 227 JOBLEDGER plan 08: claim renewal fence, heartbeat renewal, lost-mark
# attempt-error recording, first-hop heal capture.
# ===========================================================================

_WORKER_LOGGER = "quantalyze.analytics.worker"


@pytest.fixture(autouse=True)
def _renew_unavailable_log_is_test_scoped() -> Iterator[None]:
    """The 'renew RPC missing' log throttle is process-wide, so a test that trips
    it would silence the log for every later test. Reset it on the way in and
    restore it on the way out, like the claim latch above."""
    saved = main_worker._RENEW_UNAVAILABLE_LAST_LOGGED
    main_worker._RENEW_UNAVAILABLE_LAST_LOGGED = None
    try:
        yield
    finally:
        main_worker._RENEW_UNAVAILABLE_LAST_LOGGED = saved


def _ledger_supabase(
    jobs: list[dict[str, Any]],
    *,
    renew: Any = None,
    mark_failed: Any = None,
    mark_done: Any = None,
    record: Any = None,
) -> MagicMock:
    """Fake supabase answering every RPC the worker loop uses.

    `renew` / `mark_failed` / `mark_done` / `record` are optional callables
    taking the RPC params. They return the rpc `.data`, or raise to make the
    `.execute()` fail the way PostgREST does. Default renew answers the
    realistic "every row is still mine" (it echoes the requested ids)."""
    mock_supabase = MagicMock()

    def _rpc(name: str, params: dict[str, Any]) -> MagicMock:
        chain = MagicMock()
        if name == "claim_compute_jobs_with_priority":
            chain.execute.return_value = MagicMock(data=jobs)
            return chain
        handler = {
            "renew_compute_job_claims": renew,
            "mark_compute_job_failed": mark_failed,
            "mark_compute_job_done": mark_done,
            "record_compute_job_attempt_error": record,
        }.get(name)

        def _execute() -> MagicMock:
            if handler is not None:
                return MagicMock(data=handler(params))
            if name == "renew_compute_job_claims":
                return MagicMock(data=list(params["p_job_ids"]))
            return MagicMock(data=None)

        chain.execute.side_effect = _execute
        return chain

    mock_supabase.rpc.side_effect = _rpc
    return mock_supabase


def _calls_to(mock_supabase: MagicMock, name: str) -> list[dict[str, Any]]:
    return [c.args[1] for c in mock_supabase.rpc.call_args_list if c.args[0] == name]


def _events(caplog: pytest.LogCaptureFixture, event_type: str) -> list[logging.LogRecord]:
    return [r for r in caplog.records if getattr(r, "event_type", None) == event_type]


def _tokened_jobs(n: int, kind: str = "derive_allocator_equity") -> list[dict[str, Any]]:
    return [
        {
            "id": f"job-{i}",
            "kind": kind,
            "strategy_id": f"s-{i}",
            "claim_token": f"tok-{i}",
        }
        for i in range(1, n + 1)
    ]


_DONE = DispatchResult(outcome=DispatchOutcome.DONE)


class TestClaimFence:
    """HEAL-02 (worker half): never run a job the watchdog already took, and
    never stall the queue because the renew RPC is not deployed yet."""

    @pytest.mark.asyncio
    async def test_claim_fence_skips_job_the_watchdog_took(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Business rule: a job whose claim the watchdog reclaimed is never run
        a second time by the worker that lost it. The renew RPC answers only
        the rows the caller still owns, so a job missing from that answer is
        skipped before dispatch and the skip is logged for the operator."""
        jobs = _tokened_jobs(2)
        owned = {"job-1"}  # the watchdog took job-2 while job-1 was running
        mock_supabase = _ledger_supabase(
            jobs, renew=lambda p: [i for i in p["p_job_ids"] if i in owned]
        )
        dispatch = AsyncMock(return_value=_DONE)

        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-fence-skip")

        dispatched = [c.args[0]["id"] for c in dispatch.await_args_list]
        assert dispatched == ["job-1"], (
            f"the watchdog-taken job must not be dispatched, got {dispatched}"
        )
        renews = _calls_to(mock_supabase, "renew_compute_job_claims")
        # The fence renews the current job AND everything still waiting behind it.
        assert renews[0]["p_job_ids"] == ["job-1", "job-2"]
        assert renews[0]["p_claim_tokens"] == ["tok-1", "tok-2"]
        assert renews[1]["p_job_ids"] == ["job-2"]
        skips = _events(caplog, "claim_fence_skip")
        assert len(skips) == 1
        assert skips[0].job_id == "job-2"  # type: ignore[attr-defined]
        assert skips[0].kind == "derive_allocator_equity"  # type: ignore[attr-defined]
        assert skips[0].worker_id == "worker-fence-skip"  # type: ignore[attr-defined]
        # The skipped job is not marked either: it is the watchdog's, not ours.
        assert _calls_to(mock_supabase, "mark_compute_job_done") == [
            {"p_job_id": "job-1", "p_claim_token": "tok-1"}
        ]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("code", ["42883", "PGRST202"])
    async def test_claim_fence_dispatches_when_renew_rpc_missing(
        self, code: str, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Business rule: a worker deployed ahead of the migration (or after a
        rollback) must not stall the queue. A missing renew RPC, spelled 42883
        by Postgres or PGRST202 by PostgREST's schema cache, dispatches every
        job exactly as before, and the degradation is logged once per process,
        not once per job."""
        jobs = _tokened_jobs(2)

        def _missing(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error(code)

        mock_supabase = _ledger_supabase(jobs, renew=_missing)
        dispatch = AsyncMock(return_value=_DONE)

        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-fence-missing")

        assert [c.args[0]["id"] for c in dispatch.await_args_list] == ["job-1", "job-2"]
        assert len(_events(caplog, "claim_renew_unavailable")) == 1
        assert _events(caplog, "claim_fence_skip") == []
        assert _events(caplog, "claim_fence_renew_error") == []

    @pytest.mark.asyncio
    async def test_claim_fence_skips_on_renew_error(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Business rule: ownership that cannot be confirmed is treated as not
        owned (running a job twice is the defect), but only that one job is
        lost: the watchdog returns it to the queue and the loop carries on."""
        jobs = _tokened_jobs(2)
        calls = {"n": 0}

        def _renew(params: dict[str, Any]) -> Any:
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("connection reset")
            return list(params["p_job_ids"])

        mock_supabase = _ledger_supabase(jobs, renew=_renew)
        dispatch = AsyncMock(return_value=_DONE)

        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-fence-error")

        assert [c.args[0]["id"] for c in dispatch.await_args_list] == ["job-2"]
        errors = _events(caplog, "claim_fence_renew_error")
        assert len(errors) == 1
        assert errors[0].levelno == logging.ERROR
        assert errors[0].job_id == "job-1"  # type: ignore[attr-defined]

    @pytest.mark.asyncio
    async def test_missing_renew_rpc_relogs_at_error_level_while_it_stays_missing(
        self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        """SFH-05: PGRST202 also fires on a parameter-signature drift, so 'the RPC
        is missing' can be a permanent fault, and the fence is then off for the
        whole process. One warning at boot is how that goes unnoticed for days:
        the line is an ERROR (Sentry captures it) and it repeats every
        _RENEW_UNAVAILABLE_RELOG_S while the RPC stays unavailable, but never
        once per claimed job."""
        now = [1000.0]
        monkeypatch.setattr(main_worker, "time", types.SimpleNamespace(monotonic=lambda: now[0]))

        def _missing(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("PGRST202")

        mock_supabase = _ledger_supabase([], renew=_missing)
        relog = main_worker._RENEW_UNAVAILABLE_RELOG_S

        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase):
            assert await main_worker._renew_claims(["job-1"], ["tok-1"]) is None
            now[0] += relog - 1
            assert await main_worker._renew_claims(["job-1"], ["tok-1"]) is None
            inside = len(_events(caplog, "claim_renew_unavailable"))
            now[0] += 2
            assert await main_worker._renew_claims(["job-1"], ["tok-1"]) is None

        events = _events(caplog, "claim_renew_unavailable")
        assert inside == 1, "a second line inside the re-log interval"
        assert len(events) == 2, "the fence stayed off past the interval and nothing said so again"
        assert all(e.levelno == logging.ERROR for e in events)

    @pytest.mark.asyncio
    async def test_persistent_renew_failure_emits_one_distinct_sentry_event_per_tick(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """SFH-04: a renew RPC that keeps failing (a revoked grant, a signature
        drift, an outage) makes the fence skip every claimed job until each runs
        out of attempts. A per-job log line alone is how that starves the queue
        unnoticed, so the tick raises ONE distinct Sentry event naming the RPC
        (not one per skipped job), carrying the exception class and never its
        message, which a database error can fill with a row."""
        jobs = _tokened_jobs(3)

        def _renew(_params: dict[str, Any]) -> Any:
            raise RuntimeError("permission denied for row 4242")

        spy = _FakeSentry()
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)
        dispatch = AsyncMock(return_value=_DONE)

        with patch("main_worker.get_supabase", return_value=_ledger_supabase(jobs, renew=_renew)), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-fence-persistent")

        assert dispatch.await_count == 0, "an unconfirmed claim must never dispatch"
        assert len(spy.captures) == 1, spy.serialised()
        capture = spy.captures[0]
        assert capture["level"] == "error"
        assert capture["tags"].get("surface") == "claim-fence-renew"
        assert capture["tags"].get("rpc") == "renew_compute_job_claims"
        assert capture["extras"].get("exc_class") == "RuntimeError"
        assert "4242" not in spy.serialised()

    @pytest.mark.asyncio
    async def test_claim_fence_renew_hang_is_bounded_and_skips_the_job(
        self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        """WR-03: the pre-dispatch renew runs after the healthz stamp and before
        the heartbeat exists, so a renew that hangs on a slow database must be
        bounded by _CLAIM_RENEW_TIMEOUT_S like the heartbeat's. Unbounded, it
        would hold healthz stale past its 90 s threshold and the platform would
        restart the worker with the rest of the batch still running. A timeout
        reads as 'ownership unconfirmed': that job is skipped, the next one is
        fenced and dispatched."""
        import threading

        monkeypatch.setattr(main_worker, "_CLAIM_RENEW_TIMEOUT_S", 0.05)
        jobs = _tokened_jobs(2)
        release = threading.Event()
        calls = {"n": 0}

        def _renew(params: dict[str, Any]) -> Any:
            calls["n"] += 1
            if calls["n"] == 1:
                release.wait(10.0)  # the first (job-1) fence call hangs
            return list(params["p_job_ids"])

        mock_supabase = _ledger_supabase(jobs, renew=_renew)
        dispatch = AsyncMock(return_value=_DONE)

        try:
            with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
                 patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=dispatch):
                await asyncio.wait_for(dispatch_tick("worker-fence-hang"), timeout=3.0)
        finally:
            release.set()

        assert [c.args[0]["id"] for c in dispatch.await_args_list] == ["job-2"]
        errors = _events(caplog, "claim_fence_renew_error")
        assert [e.job_id for e in errors] == ["job-1"]  # type: ignore[attr-defined]

    @pytest.mark.asyncio
    async def test_claim_fence_dispatches_tokenless_job(self) -> None:
        """A row with no claim token (the legacy claim path) cannot be fenced,
        so it dispatches as before and the renew RPC is never called."""
        jobs = [{"id": "job-legacy", "kind": "sync_trades", "strategy_id": "s-1"}]
        mock_supabase = _ledger_supabase(jobs)
        dispatch = AsyncMock(return_value=_DONE)

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-fence-tokenless")

        assert dispatch.await_count == 1
        assert _calls_to(mock_supabase, "renew_compute_job_claims") == []




class TestHeartbeatClaimRenewal:
    """While one job runs, the claims of the jobs queued behind it stay fresh
    (HEAL-02), and a hung running job still ages out under its own override."""

    @staticmethod
    async def _await_until(predicate: Any, what: str, timeout: float = 5.0) -> None:
        deadline = time.monotonic() + timeout
        while not predicate() and time.monotonic() < deadline:
            await asyncio.sleep(0.005)
        assert predicate(), f"timed out waiting for: {what}"

    @pytest.mark.asyncio
    async def test_heartbeat_renews_waiting_rows_only(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Business rule: a job queued behind a slow batch-mate must not age
        out under the watchdog, and the RUNNING job must never be renewed, so
        a genuinely hung run still resets under its own threshold."""
        import main_worker_healthz

        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.01)
        monkeypatch.setattr(main_worker, "_CLAIM_RENEW_INTERVAL_S", 0.02)
        jobs = _tokened_jobs(3)
        running: dict[str, str | None] = {"id": None}
        seen: list[tuple[str | None, list[str]]] = []

        def _renew(params: dict[str, Any]) -> Any:
            seen.append((running["id"], list(params["p_job_ids"])))
            return list(params["p_job_ids"])

        mock_supabase = _ledger_supabase(jobs, renew=_renew)

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            running["id"] = job["id"]
            try:
                if job["id"] == "job-1":
                    await self._await_until(
                        lambda: any(r == "job-1" for r, _ in seen),
                        "a heartbeat renewal during job-1's run",
                    )
                return _DONE
            finally:
                running["id"] = None

        _saved = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=_dispatch):
                await dispatch_tick("worker-hb-renew")
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved

        during_job_1 = [ids for r, ids in seen if r == "job-1"]
        assert during_job_1, "the heartbeat never renewed the waiting rows"
        for ids in during_job_1:
            assert ids == ["job-2", "job-3"], (
                f"the heartbeat renewed {ids}: only the jobs still waiting may "
                "be renewed, never the running job-1"
            )

    @pytest.mark.asyncio
    async def test_heartbeat_renew_is_throttled(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The renewal rate is _CLAIM_RENEW_INTERVAL_S, not the 30 s healthz
        tick: with the renew interval far above the heartbeat, many heartbeat
        ticks pass during one run and none of them calls the renew RPC."""
        import main_worker_healthz

        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.01)
        monkeypatch.setattr(main_worker, "_CLAIM_RENEW_INTERVAL_S", 60.0)
        jobs = _tokened_jobs(2)
        running: dict[str, str | None] = {"id": None}
        seen: list[str | None] = []

        def _renew(params: dict[str, Any]) -> Any:
            seen.append(running["id"])
            return list(params["p_job_ids"])

        mock_supabase = _ledger_supabase(jobs, renew=_renew)
        ticks: list[float] = []

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            running["id"] = job["id"]
            try:
                if job["id"] == "job-1":
                    # Anti-vacuity: prove the heartbeat really ticked several
                    # times (LAST_TICK_AT keeps advancing) before asserting
                    # that none of those ticks renewed anything.
                    last = main_worker_healthz.LAST_TICK_AT
                    deadline = time.monotonic() + 5.0
                    while len(ticks) < 4 and time.monotonic() < deadline:
                        await asyncio.sleep(0.005)
                        if main_worker_healthz.LAST_TICK_AT != last:
                            last = main_worker_healthz.LAST_TICK_AT
                            ticks.append(last)
                return _DONE
            finally:
                running["id"] = None

        _saved = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=_dispatch):
                await dispatch_tick("worker-hb-throttle")
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved

        assert len(ticks) >= 4, "the heartbeat never ticked, so this proves nothing"
        assert seen, "the pre-dispatch fence should have renewed at least once"
        assert "job-1" not in seen, (
            "the heartbeat called the renew RPC during job-1's run despite the "
            "renew interval being far above the heartbeat interval"
        )

    @pytest.mark.asyncio
    async def test_heartbeat_renew_error_never_escapes(
        self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        """A failing renew inside the heartbeat is logged and swallowed: a
        heartbeat that raised would end its task and freeze the healthz tick,
        and the running job's own result must be untouched."""
        import main_worker_healthz

        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.01)
        monkeypatch.setattr(main_worker, "_CLAIM_RENEW_INTERVAL_S", 0.02)
        jobs = _tokened_jobs(2)
        running: dict[str, str | None] = {"id": None}
        failures: list[str] = []

        def _renew(params: dict[str, Any]) -> Any:
            if running["id"] == "job-1":
                failures.append("x")
                raise RuntimeError("renew transport down")
            return list(params["p_job_ids"])

        mock_supabase = _ledger_supabase(jobs, renew=_renew)

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            running["id"] = job["id"]
            try:
                if job["id"] == "job-1":
                    # Two failed renewals prove the heartbeat survived the
                    # first failure and kept running.
                    await self._await_until(
                        lambda: len(failures) >= 2, "two failed heartbeat renewals"
                    )
                return _DONE
            finally:
                running["id"] = None

        _saved = main_worker_healthz.LAST_TICK_AT
        try:
            with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
                 patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=_dispatch):
                await dispatch_tick("worker-hb-error")
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved

        assert _calls_to(mock_supabase, "mark_compute_job_done")[0] == {
            "p_job_id": "job-1",
            "p_claim_token": "tok-1",
        }, "the heartbeat renew failure must not change the running job's result"
        events = _events(caplog, "claim_renew_heartbeat_failed")
        assert len(events) >= 2
        assert all(e.levelno == logging.WARNING for e in events)

    @pytest.mark.asyncio
    async def test_heartbeat_renew_hang_does_not_freeze_healthz(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A renew call that hangs must not stop the healthz stamp: the
        heartbeat bounds the call, so a slow database cannot restart a worker
        mid-crawl (the FLIPRETRY-04 failure this heartbeat exists to prevent)."""
        import threading

        import main_worker_healthz

        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.01)
        monkeypatch.setattr(main_worker, "_CLAIM_RENEW_INTERVAL_S", 0.02)
        monkeypatch.setattr(main_worker, "_CLAIM_RENEW_TIMEOUT_S", 0.05)
        jobs = _tokened_jobs(2)
        running: dict[str, str | None] = {"id": None}
        release = threading.Event()
        entered = threading.Event()

        def _renew(params: dict[str, Any]) -> Any:
            if running["id"] == "job-1":
                entered.set()
                release.wait(5.0)
            return list(params["p_job_ids"])

        mock_supabase = _ledger_supabase(jobs, renew=_renew)
        advanced: list[float] = []

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            running["id"] = job["id"]
            try:
                if job["id"] == "job-1":
                    await self._await_until(entered.is_set, "the renew to start hanging")
                    last = main_worker_healthz.LAST_TICK_AT
                    deadline = time.monotonic() + 5.0
                    while len(advanced) < 3 and time.monotonic() < deadline:
                        await asyncio.sleep(0.005)
                        if main_worker_healthz.LAST_TICK_AT != last:
                            last = main_worker_healthz.LAST_TICK_AT
                            advanced.append(last)
                    release.set()
                return _DONE
            finally:
                running["id"] = None

        _saved = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=_dispatch):
                await dispatch_tick("worker-hb-hang")
        finally:
            release.set()
            main_worker_healthz.LAST_TICK_AT = _saved

        assert len(advanced) >= 3, (
            "healthz stopped advancing while a heartbeat renew call hung"
        )

    def test_claim_renew_interval_bound(self) -> None:
        """A misconfigured interval fails at import, not by letting waiting
        rows reset: it must be above 0 and below the smallest watchdog
        threshold in force (the 10-minute default or any per-kind override)."""
        smallest = min(
            [_watchdog_seconds("10 minutes")]
            + [_watchdog_seconds(v) for v in WATCHDOG_PER_KIND_OVERRIDES.values()]
        )
        assert main_worker._SMALLEST_WATCHDOG_THRESHOLD_S == smallest
        assert 0 < main_worker._CLAIM_RENEW_INTERVAL_S < smallest
        for bad in (0.0, -1.0, smallest, smallest + 1.0):
            with pytest.raises(ValueError):
                main_worker._validate_claim_renew_interval(bad, smallest)
        assert main_worker._validate_claim_renew_interval(smallest - 1.0, smallest) == (
            smallest - 1.0
        )




class TestAttemptErrorRecording:
    """MT5D-01 (worker half): when the failed mark cannot land, the real error
    is still recorded so the attempt reads as an error, not only as a reset."""

    @staticmethod
    def _failed_result() -> DispatchResult:
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message="exchange said no",
            error_kind="permanent",
        )

    @pytest.mark.asyncio
    async def test_lock_bound_failure_records_attempt_error(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """55P03 rolled the mark back, so the job stays running for the
        watchdog. The real failure is recorded once through the worker-lost
        RPC (job id, token, original message and kind), and the existing
        MARK_FAILED_LOCK_BOUND log still fires."""
        jobs = _tokened_jobs(1, kind="sync_trades")

        def _mark_failed(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("55P03")

        mock_supabase = _ledger_supabase(jobs, mark_failed=_mark_failed)

        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_result())):
            await dispatch_tick("worker-lock-bound")

        assert _calls_to(mock_supabase, "record_compute_job_attempt_error") == [
            {
                "p_job_id": "job-1",
                "p_claim_token": "tok-1",
                "p_error": "exchange said no",
                "p_error_kind": "permanent",
            }
        ]
        assert len(_events(caplog, "mark_failed_lock_bound")) == 1
        # No generic fallback re-mark of the job as 'unknown'.
        assert len(_calls_to(mock_supabase, "mark_compute_job_failed")) == 1

    @pytest.mark.asyncio
    async def test_late_mark_failed_records_attempt_error(self) -> None:
        """A 55006 on the mark_failed label (the watchdog took the row while it
        ran) is swallowed as a late mark, and the real error is recorded. On
        the mark_done label nothing is recorded: a finished job had no error,
        and the watchdog reset is recorded by the database."""
        def _preempted(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("55006")

        failed_sb = _ledger_supabase(
            _tokened_jobs(1, kind="sync_trades"), mark_failed=_preempted
        )
        with patch("main_worker.get_supabase", return_value=failed_sb), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_result())):
            await dispatch_tick("worker-late-failed")
        assert _calls_to(failed_sb, "record_compute_job_attempt_error") == [
            {
                "p_job_id": "job-1",
                "p_claim_token": "tok-1",
                "p_error": "exchange said no",
                "p_error_kind": "permanent",
            }
        ]

        done_sb = _ledger_supabase(
            _tokened_jobs(1, kind="sync_trades"), mark_done=_preempted
        )
        with patch("main_worker.get_supabase", return_value=done_sb), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=_DONE)):
            await dispatch_tick("worker-late-done")
        assert _calls_to(done_sb, "record_compute_job_attempt_error") == []

    @pytest.mark.asyncio
    async def test_not_running_refusal_on_failed_mark_records_the_jobs_own_error(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """WR-01: `mark_compute_job_failed` raises P0002 (not 55006) for a late
        mark when the watchdog reset the row and nobody re-claimed it, a re-run
        ended it, or the orphan reaper took it. The job's own error must still
        reach the ledger, exactly once, carrying the job's text. It must NOT
        fall into the catch-all, which would re-mark the job with the refusal
        text (and be refused again), so the failed mark is attempted once."""
        def _refused(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("P0002")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="sync_trades"), mark_failed=_refused
        )
        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_result())):
            await dispatch_tick("worker-p0002-failed")

        assert _calls_to(mock_supabase, "record_compute_job_attempt_error") == [
            {
                "p_job_id": "job-1",
                "p_claim_token": "tok-1",
                "p_error": "exchange said no",
                "p_error_kind": "permanent",
            }
        ]
        assert len(_calls_to(mock_supabase, "mark_compute_job_failed")) == 1
        assert len(_events(caplog, "late_mark_refused_not_running")) == 1

    @pytest.mark.asyncio
    async def test_not_running_refusal_on_fallback_mark_records_the_crash_text(self) -> None:
        """WR-01, catch-all half: dispatch itself crashed, and the fallback
        failed mark is refused with P0002. The crash text is the job's own
        error and is recorded as 'unknown'."""
        def _refused(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("P0002")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="sync_trades"), mark_failed=_refused
        )

        async def _explode(_job: dict[str, Any]) -> DispatchResult:
            raise RuntimeError("worker-level crash")

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_explode):
            await dispatch_tick("worker-p0002-fallback")

        assert _calls_to(mock_supabase, "record_compute_job_attempt_error") == [
            {
                "p_job_id": "job-1",
                "p_claim_token": "tok-1",
                "p_error": "worker-level crash",
                "p_error_kind": "unknown",
            }
        ]

    @pytest.mark.asyncio
    async def test_not_running_refusal_on_done_mark_records_no_error(self) -> None:
        """A late mark_done refused with P0002 reaches the catch-all, whose crash
        text IS the refusal. The refusal is not the job's error (the job
        finished), so nothing is recorded: a record would put 'not running' on
        an attempt that did not fail."""
        def _refused(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("P0002")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="sync_trades"), mark_done=_refused, mark_failed=_refused
        )
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=_DONE)):
            await dispatch_tick("worker-p0002-done")

        assert _calls_to(mock_supabase, "record_compute_job_attempt_error") == []

    @pytest.mark.asyncio
    async def test_late_fallback_mark_records_attempt_error(self) -> None:
        """The outer-catch path (dispatch itself raised) marks the job failed as
        'unknown'; if that mark is a swallowed 55006 the unknown error text is
        recorded the same way."""
        def _preempted(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("55006")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="sync_trades"), mark_failed=_preempted
        )

        async def _explode(_job: dict[str, Any]) -> DispatchResult:
            raise RuntimeError("worker-level crash")

        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_explode):
            await dispatch_tick("worker-late-fallback")

        assert _calls_to(mock_supabase, "record_compute_job_attempt_error") == [
            {
                "p_job_id": "job-1",
                "p_claim_token": "tok-1",
                "p_error": "worker-level crash",
                "p_error_kind": "unknown",
            }
        ]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("failure", ["missing-rpc", "runtime"])
    async def test_record_attempt_error_never_raises(
        self, failure: str, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Telemetry must never fail the work it observes: a record RPC that
        raises (including because the migration is not applied yet) is logged
        and swallowed, and the loop goes on to the next job."""
        jobs = _tokened_jobs(2, kind="sync_trades")

        def _mark_failed(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("55P03")

        def _record(_params: dict[str, Any]) -> Any:
            if failure == "missing-rpc":
                raise _make_worker_api_error("42883")
            raise RuntimeError("record transport down")

        mock_supabase = _ledger_supabase(jobs, mark_failed=_mark_failed, record=_record)
        dispatch = AsyncMock(return_value=self._failed_result())

        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-record-never-raises")

        assert dispatch.await_count == 2, "the loop must continue past the record failure"
        events = _events(caplog, "attempt_error_record_failed")
        assert len(events) == 2
        assert events[0].job_id == "job-1"  # type: ignore[attr-defined]

    @pytest.mark.asyncio
    async def test_record_attempt_error_false_answer_is_logged_with_job_and_token(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """SFH-06: the RPC answers FALSE when it could not attest the claim token
        or the attempt already carries an error, and then it wrote nothing. A
        FALSE that vanishes silently is the lost-error defect this RPC exists to
        close, so it is a WARNING naming the job and the token. A TRUE answer
        (the error was recorded) says nothing."""
        with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER):
            with patch(
                "main_worker.get_supabase",
                return_value=_ledger_supabase([], record=lambda _p: True),
            ):
                await main_worker._record_attempt_error("job-ok", "tok-ok", "boom", "permanent")
            assert _events(caplog, "attempt_error_not_recorded") == []

            with patch(
                "main_worker.get_supabase",
                return_value=_ledger_supabase([], record=lambda _p: False),
            ):
                await main_worker._record_attempt_error("job-x", "tok-x", "boom", "permanent")

        events = _events(caplog, "attempt_error_not_recorded")
        assert len(events) == 1
        assert events[0].levelno == logging.WARNING
        assert events[0].job_id == "job-x"  # type: ignore[attr-defined]
        assert events[0].claim_token == "tok-x"  # type: ignore[attr-defined]
        assert "job-x" in events[0].getMessage()

    @pytest.mark.asyncio
    async def test_record_attempt_error_without_token_is_a_noop(self) -> None:
        """No claim token means nothing to attest, so no RPC is attempted."""
        mock_supabase = _ledger_supabase([])
        with patch("main_worker.get_supabase", return_value=mock_supabase):
            await main_worker._record_attempt_error("job-x", None, "boom", "permanent")
        assert _calls_to(mock_supabase, "record_compute_job_attempt_error") == []


class TestFirstHopHealAlert:
    """A first sync_trades enqueue healed by the first-hop sweep alerts once,
    exactly as the reconcile-sweep heal does, so a healed first hop is never
    silent."""

    @pytest.fixture(autouse=True)
    def _clear_heal_dedupe(self) -> Any:
        main_worker._RECONCILE_ALERTED.clear()
        yield
        main_worker._RECONCILE_ALERTED.clear()

    @pytest.mark.asyncio
    async def test_first_hop_heal_claim_emits_sentry(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        strategy_id = "33333333-3333-4333-8333-333333333333"
        job = {
            "id": "job-first-hop",
            "kind": "sync_trades",
            "strategy_id": strategy_id,
            "claim_token": "tok-fh",
            "metadata": {"source": "first-hop-sweep", "detected_at": "2026-11-23T00:00:00Z"},
        }
        spy = _FakeSentry()
        monkeypatch.setattr(main_worker, "sentry_sdk", spy)
        dispatch = AsyncMock(return_value=_DONE)

        with patch("main_worker.get_supabase", return_value=_ledger_supabase([job])), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-first-hop-1")
        assert len(spy.captures) == 1, spy.serialised()
        capture = spy.captures[0]
        assert capture["message"] == "Dropped first sync_trades enqueue healed by first-hop sweep"
        assert capture["level"] == "warning"
        assert capture["tags"].get("surface") == "first-hop-sweep"
        assert capture["tags"].get("job_kind") == "sync_trades"
        assert capture["extras"].get("strategy_id") == strategy_id
        assert capture["extras"].get("detected_at") == "2026-11-23T00:00:00Z"

        # The SAME heal claimed again (watchdog reset, re-claim): no second alert.
        with patch("main_worker.get_supabase", return_value=_ledger_supabase([job])), \
             patch("main_worker.dispatch", new=dispatch):
            await dispatch_tick("worker-first-hop-2")
        assert len(spy.captures) == 1, "a re-claim of the same heal must not re-alert"
        assert dispatch.await_count == 2


class TestPostFailureRestoreHook:
    """Phase 269 / DEBT-10: a FAILED result may carry ``after_final_failure`` (set by
    ``dispatch`` for a protected, FINAL hop-2 failure). ``dispatch_tick`` awaits it
    ONLY after the failed mark LANDED. A swallowed 55006, a P0002 refusal and a 55P03
    rollback each leave the job to run again, so a restore that had already run would
    sit under that run's new headline.

    Neuter to redden: run the hook when the mark was swallowed instead of when it
    landed (N8), and remove the try/except around the hook (N9).
    """

    _ERROR = "400: Insufficient CSV history"

    @classmethod
    def _failed_with_hook(cls, hook: Any) -> DispatchResult:
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message=cls._ERROR,
            error_kind="permanent",
            after_final_failure=hook,
        )

    @pytest.mark.asyncio
    async def test_the_hook_runs_once_after_the_failed_mark_landed(self) -> None:
        order: list[str] = []

        def _mark_failed(_params: dict[str, Any]) -> Any:
            order.append("mark_failed")

        async def _hook() -> None:
            order.append("hook")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="compute_analytics_from_csv"), mark_failed=_mark_failed
        )
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_with_hook(_hook))):
            await dispatch_tick("worker-hook-order")

        assert order == ["mark_failed", "hook"], (
            "the restore must run exactly once and only after "
            f"mark_compute_job_failed returned; saw {order!r}"
        )

    @pytest.mark.asyncio
    @pytest.mark.parametrize("sqlstate", ["55006", "P0002", "55P03"])
    async def test_a_mark_that_did_not_land_leaves_the_hook_unrun(
        self, sqlstate: str
    ) -> None:
        """55006 (swallowed preemption), P0002 (row no longer running) and 55P03
        (lock-bound rollback) all leave the job to run again."""
        hook = AsyncMock()

        def _mark_failed(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error(sqlstate)

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="compute_analytics_from_csv"), mark_failed=_mark_failed
        )
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_with_hook(hook))):
            await dispatch_tick(f"worker-hook-{sqlstate}")

        hook.assert_not_awaited()
        assert len(_calls_to(mock_supabase, "record_compute_job_attempt_error")) == 1, (
            "this case would pass vacuously if the mark never reached the late-mark arms"
        )

    @pytest.mark.asyncio
    async def test_a_raising_hook_is_contained_and_never_masks_the_failure(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """The hook raising must not reach the catch-all, which would RE-MARK the
        job 'unknown' with the restore's error text (masking the real failure, and
        re-opening a job the queue just finalized), and must not stop the batch."""
        hook = AsyncMock(side_effect=RuntimeError("restore exploded"))
        jobs = _tokened_jobs(2, kind="compute_analytics_from_csv")
        mock_supabase = _ledger_supabase(jobs)

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            if job["id"] == "job-1":
                return self._failed_with_hook(hook)
            return _DONE

        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_dispatch), \
             patch.object(main_worker.sentry_sdk, "capture_exception") as capture:
            await dispatch_tick("worker-hook-raises")

        hook.assert_awaited_once()
        assert _calls_to(mock_supabase, "mark_compute_job_failed") == [
            {
                "p_job_id": "job-1",
                "p_error": self._ERROR,
                "p_error_kind": "permanent",
                "p_claim_token": "tok-1",
            }
        ], (
            "the failed job was marked more than once or with another cause: a "
            "raising restore must never re-mark the job with its own error text"
        )
        assert _calls_to(mock_supabase, "mark_compute_job_done") == [
            {"p_job_id": "job-2", "p_claim_token": "tok-2"}
        ], "the other job in the batch was not marked after the hook raised"
        errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
        assert any("restore" in r.getMessage() and "job-1" in r.getMessage() for r in errors), (
            f"no ERROR line named the failed restore. records={[r.getMessage() for r in errors]!r}"
        )
        assert not any("could not mark job" in r.getMessage() for r in errors)
        capture.assert_called_once()

    @pytest.mark.asyncio
    async def test_a_teardown_inside_the_hook_is_not_swallowed(self) -> None:
        """Only ``Exception`` is contained: a cancellation during the restore is a
        shutdown and must propagate."""
        hook = AsyncMock(side_effect=asyncio.CancelledError())
        mock_supabase = _ledger_supabase(_tokened_jobs(1, kind="compute_analytics_from_csv"))
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_with_hook(hook))):
            with pytest.raises(asyncio.CancelledError):
                await dispatch_tick("worker-hook-cancelled")

    @pytest.mark.asyncio
    async def test_a_failed_mark_that_raised_then_landed_via_the_fallback_says_the_restore_was_not_run(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review M2: ``mark_compute_job_failed`` raises outside 55006/P0002/55P03, the
        catch-all re-marks the job failed (kind 'unknown'), and the result's restore hook
        is never reached. The hook is deliberately NOT run (its finality was judged
        against the original kind; the fallback's 'unknown' finalizes only at
        attempts >= max_attempts), but that must not be silent: ERROR + Sentry say so.

        Neuter to redden: drop the restore-owed report from the catch-all.
        """
        hook = AsyncMock()
        marks: list[dict[str, Any]] = []

        def _mark_failed(params: dict[str, Any]) -> Any:
            marks.append(params)
            if len(marks) == 1:
                raise RuntimeError("database went away mid-mark")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="compute_analytics_from_csv"), mark_failed=_mark_failed
        )
        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_with_hook(hook))), \
             patch.object(main_worker.sentry_sdk, "capture_message") as capture_message:
            await dispatch_tick("worker-hook-fallback-mark")

        assert len(marks) == 2, (
            "this case would pass vacuously unless the first mark raised and the "
            f"catch-all fallback marked the job; saw {marks!r}"
        )
        assert marks[1]["p_error_kind"] == "unknown"
        hook.assert_not_awaited()
        errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert any("NOT run" in m and "job-1" in m for m in errors), errors
        capture_message.assert_called_once()
        assert "NOT run" in capture_message.call_args.args[0]
        assert capture_message.call_args.kwargs["level"] == "error"

    @pytest.mark.asyncio
    async def test_the_heartbeat_keeps_healthz_fresh_while_the_restore_hook_runs(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Review MEDIUM-1: same guarantee for the restore hook (its marker read retries a
        120 s ReadTimeout, so it can outlast healthz's 90 s STALE_THRESHOLD).

        Neuter to redden: cancel the heartbeat right after ``dispatch`` again.
        """
        import main_worker_healthz

        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.02)
        seen: dict[str, float] = {}

        async def _hook() -> None:
            seen["at_start"] = main_worker_healthz.LAST_TICK_AT
            deadline = time.monotonic() + 1.0
            while (
                main_worker_healthz.LAST_TICK_AT <= seen["at_start"]
                and time.monotonic() < deadline
            ):
                await asyncio.sleep(0.005)
            seen["at_end"] = main_worker_healthz.LAST_TICK_AT

        mock_supabase = _ledger_supabase(_tokened_jobs(1, kind="compute_analytics_from_csv"))
        _saved_tick = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_with_hook(_hook))):
                await dispatch_tick("worker-hook-heartbeat")
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved_tick

        assert seen["at_end"] > seen["at_start"], (
            "healthz was not refreshed while the restore ran: a restore that outlives "
            "STALE_THRESHOLD would get the worker restarted"
        )

    @staticmethod
    def _lost_response_marks(marks: list[dict[str, Any]]) -> Any:
        """The first mark COMMITTED but its response was lost (an httpx ReadTimeout on a
        write may follow a commit, ``services/db.py``); the catch-all's fallback mark is
        then refused with P0002 because the job is already terminal."""
        import httpx

        def _mark_failed(params: dict[str, Any]) -> Any:
            marks.append(params)
            if len(marks) == 1:
                raise httpx.ReadTimeout("response lost after the server committed")
            raise _make_worker_api_error("P0002")

        return _mark_failed

    @pytest.mark.asyncio
    async def test_a_failed_mark_that_committed_but_lost_its_response_still_runs_the_restore(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review WR-02: the first ``mark_compute_job_failed`` COMMITTED (the job is
        ``failed_final`` under the ORIGINAL kind the hook's finality was judged on) and its
        response was lost, so the fallback mark gets P0002. The restore is owed and safe
        (the hook re-reads the live marker, the SQL applies the compare-and-set), so it
        must run; before the fix it was skipped with only 'mark_failed also raised'.

        Neuter to redden: drop the restore-hook branch from the catch-all's
        ``except mark_exc`` arm.
        """
        hook = AsyncMock()
        marks: list[dict[str, Any]] = []
        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="compute_analytics_from_csv"),
            mark_failed=self._lost_response_marks(marks),
        )
        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._failed_with_hook(hook))), \
             patch.object(main_worker.sentry_sdk, "capture_message") as capture_message:
            await dispatch_tick("worker-hook-lost-response")

        assert len(marks) == 2, (
            "this case would pass vacuously unless the first mark raised a ReadTimeout and "
            f"the catch-all fallback was then refused; saw {marks!r}"
        )
        assert marks[1]["p_error_kind"] == "unknown"
        hook.assert_awaited_once()
        capture_message.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_raising_restore_after_a_lost_mark_response_is_contained_and_reported(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """WR-02: the restore run from the catch-all arm gets the same ERROR + Sentry
        containment as the FAILED branch's, and the next job in the batch still runs."""
        hook = AsyncMock(side_effect=RuntimeError("restore exploded"))
        marks: list[dict[str, Any]] = []
        mock_supabase = _ledger_supabase(
            _tokened_jobs(2, kind="compute_analytics_from_csv"),
            mark_failed=self._lost_response_marks(marks),
        )

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            if job["id"] == "job-1":
                return self._failed_with_hook(hook)
            return _DONE

        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_dispatch), \
             patch.object(main_worker.sentry_sdk, "capture_exception") as capture:
            await dispatch_tick("worker-hook-lost-response-raises")

        hook.assert_awaited_once()
        capture.assert_called_once()
        errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert any("restore" in m and "job-1" in m and "RuntimeError" in m for m in errors), errors
        assert _calls_to(mock_supabase, "mark_compute_job_done") == [
            {"p_job_id": "job-2", "p_claim_token": "tok-2"}
        ], "the next job in the batch was not marked after the restore raised"

    @pytest.mark.asyncio
    async def test_a_dispatch_crash_after_a_hooked_failure_does_not_report_a_restore_owed(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """The 'restore NOT run' report is per job: a later job whose ``dispatch`` itself
        crashes must not inherit the previous job's hook."""
        hook = AsyncMock()
        mock_supabase = _ledger_supabase(_tokened_jobs(2, kind="compute_analytics_from_csv"))

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            if job["id"] == "job-1":
                return self._failed_with_hook(hook)
            raise RuntimeError("dispatch crashed")

        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_dispatch), \
             patch.object(main_worker.sentry_sdk, "capture_message") as capture_message:
            await dispatch_tick("worker-hook-stale-state")

        hook.assert_awaited_once()
        capture_message.assert_not_called()
        assert not any("NOT run" in r.getMessage() for r in caplog.records)

    @pytest.mark.asyncio
    async def test_a_hook_that_outlives_its_bound_is_cut_off_and_reported(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review M3: the hook runs after the heartbeat is cancelled, so an unbounded one
        can hold healthz past STALE_THRESHOLD and get the worker restarted mid-restore.
        The bound turns the overrun into the same contained ERROR + Sentry arm, and the
        next job in the batch still runs.

        Neuter to redden: await the hook without ``asyncio.wait_for``.
        """
        async def _slow_hook() -> None:
            await asyncio.sleep(30)

        mock_supabase = _ledger_supabase(_tokened_jobs(2, kind="compute_analytics_from_csv"))

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            if job["id"] == "job-1":
                return self._failed_with_hook(_slow_hook)
            return _DONE

        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch.object(main_worker, "_POST_DISPATCH_HOOK_TIMEOUT_S", 0.05), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_dispatch), \
             patch.object(main_worker.sentry_sdk, "capture_exception") as capture:
            await asyncio.wait_for(dispatch_tick("worker-hook-timeout"), timeout=5)

        capture.assert_called_once()
        assert isinstance(capture.call_args.args[0], TimeoutError)
        errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert any("restore" in m and "job-1" in m and "TimeoutError" in m for m in errors), errors
        assert any("UNKNOWN" in m for m in errors), (
            "a cancelled hook's database call may still commit, so the report must not say "
            f"the restore did not happen: {errors!r}"
        )
        assert _calls_to(mock_supabase, "mark_compute_job_done") == [
            {"p_job_id": "job-2", "p_claim_token": "tok-2"}
        ], "the next job in the batch was not marked after the hook timed out"

    @pytest.mark.asyncio
    async def test_a_failed_result_without_a_hook_behaves_as_before(self) -> None:
        mock_supabase = _ledger_supabase(_tokened_jobs(1, kind="sync_trades"))
        result = DispatchResult(
            outcome=DispatchOutcome.FAILED, error_message="no", error_kind="transient"
        )
        assert result.after_final_failure is None
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=result)):
            await dispatch_tick("worker-no-hook")
        assert len(_calls_to(mock_supabase, "mark_compute_job_failed")) == 1
        assert _calls_to(mock_supabase, "record_compute_job_attempt_error") == []


class TestPostDoneAssetClassHook:
    """Phase 269 / DEBT-12: a DONE result may carry ``after_done`` (set by
    ``run_compute_analytics_from_csv_job``). ``dispatch_tick`` awaits it ONLY after the
    done-mark LANDED: a swallowed 55006 means another worker owns the job.

    Neuter to redden: delete the hook call (N2), run the hook when the mark was
    preempted instead of when it landed (N3), remove the try/except around it (N7).
    """

    @staticmethod
    def _done_with_hook(hook: Any) -> DispatchResult:
        return DispatchResult(outcome=DispatchOutcome.DONE, after_done=hook)

    @pytest.mark.asyncio
    async def test_the_hook_is_awaited_once_after_the_done_mark(self) -> None:
        order: list[str] = []

        def _mark_done(_params: dict[str, Any]) -> Any:
            order.append("mark_done")

        async def _hook() -> None:
            order.append("after_done")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="compute_analytics_from_csv"), mark_done=_mark_done
        )
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._done_with_hook(_hook))):
            await dispatch_tick("worker-done-hook-order")

        assert order == ["mark_done", "after_done"], (
            "the post-done check must run exactly once and only after "
            f"mark_compute_job_done returned; saw {order!r}"
        )

    @pytest.mark.asyncio
    async def test_a_preempted_done_mark_leaves_the_hook_unrun(self) -> None:
        """55006 swallowed by ``_safe_mark``: another worker owns the job, so this worker
        must not enqueue anything on its behalf."""
        hook = AsyncMock()

        def _mark_done(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error("55006")

        mock_supabase = _ledger_supabase(
            _tokened_jobs(1, kind="compute_analytics_from_csv"), mark_done=_mark_done
        )
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._done_with_hook(hook))):
            await dispatch_tick("worker-done-hook-55006")

        hook.assert_not_awaited()
        assert len(_calls_to(mock_supabase, "mark_compute_job_done")) == 1, (
            "this case would pass vacuously if the done-mark never ran"
        )

    @pytest.mark.asyncio
    async def test_a_raising_hook_is_contained_and_the_batch_continues(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """The hook raising must not reach the catch-all, which would re-mark a DONE
        job failed, and must not stop the other jobs in the batch."""
        hook = AsyncMock(side_effect=RuntimeError("check exploded"))
        jobs = _tokened_jobs(2, kind="compute_analytics_from_csv")
        mock_supabase = _ledger_supabase(jobs)

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            if job["id"] == "job-1":
                return self._done_with_hook(hook)
            return _DONE

        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_dispatch), \
             patch.object(main_worker.sentry_sdk, "capture_exception") as capture:
            await dispatch_tick("worker-done-hook-raises")

        hook.assert_awaited_once()
        assert _calls_to(mock_supabase, "mark_compute_job_done") == [
            {"p_job_id": "job-1", "p_claim_token": "tok-1"},
            {"p_job_id": "job-2", "p_claim_token": "tok-2"},
        ], "the other job in the batch was not marked after the hook raised"
        assert _calls_to(mock_supabase, "mark_compute_job_failed") == [], (
            "a raising post-done check must never re-mark a finished job as failed"
        )
        errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
        assert any(
            "post-done asset-class check" in r.getMessage() and "job-1" in r.getMessage()
            for r in errors
        ), f"no ERROR line named the failed check. records={[r.getMessage() for r in errors]!r}"
        capture.assert_called_once()

    @pytest.mark.asyncio
    async def test_a_hook_that_outlives_its_bound_is_cut_off_and_reported(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review M3: same bound on the post-done check, which runs after the heartbeat
        is cancelled. The overrun goes through the contained ERROR + Sentry arm, the
        DONE job is never re-marked failed, and the next job still runs.

        Neuter to redden: await the hook without ``asyncio.wait_for``.
        """
        async def _slow_hook() -> None:
            await asyncio.sleep(30)

        mock_supabase = _ledger_supabase(_tokened_jobs(2, kind="compute_analytics_from_csv"))

        async def _dispatch(job: dict[str, Any]) -> DispatchResult:
            if job["id"] == "job-1":
                return self._done_with_hook(_slow_hook)
            return _DONE

        with caplog.at_level(logging.ERROR, logger=_WORKER_LOGGER), \
             patch.object(main_worker, "_POST_DISPATCH_HOOK_TIMEOUT_S", 0.05), \
             patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=_dispatch), \
             patch.object(main_worker.sentry_sdk, "capture_exception") as capture:
            await asyncio.wait_for(dispatch_tick("worker-done-hook-timeout"), timeout=5)

        capture.assert_called_once()
        assert isinstance(capture.call_args.args[0], TimeoutError)
        errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert any(
            "post-done asset-class check" in m and "job-1" in m and "TimeoutError" in m
            for m in errors
        ), errors
        assert any("UNKNOWN" in m for m in errors), (
            "a cancelled hook's enqueue may still commit, so the report must not say no "
            f"follow-on was enqueued: {errors!r}"
        )
        assert _calls_to(mock_supabase, "mark_compute_job_failed") == []
        assert len(_calls_to(mock_supabase, "mark_compute_job_done")) == 2

    def test_the_hook_bound_leaves_room_for_the_retries_it_wraps(self) -> None:
        """Review MEDIUM-1: the bound must sit above the post-done check's own retry budget,
        or the WR-01 retry is unreachable for the errors it names (a ReadTimeout attempt
        is the 120 s client timeout, ``services/db.py``). The check makes up to four
        retried calls (three reads, the enqueue); surviving one ReadTimeout blip on each
        costs four attempts plus one backoff each.

        Neuter to redden: set ``_POST_DISPATCH_HOOK_TIMEOUT_S`` back to 30.
        """
        from services.db import DB_READ_BACKOFF_BASE_S, DB_READ_JITTER_MAX_S

        one_blip_per_call = 4 * (120.0 + DB_READ_BACKOFF_BASE_S + DB_READ_JITTER_MAX_S)
        assert main_worker._POST_DISPATCH_HOOK_TIMEOUT_S >= one_blip_per_call, (
            f"the hook bound {main_worker._POST_DISPATCH_HOOK_TIMEOUT_S}s cancels the "
            f"check before it can retry one ReadTimeout per call ({one_blip_per_call}s)"
        )

    @pytest.mark.asyncio
    async def test_the_heartbeat_keeps_healthz_fresh_while_the_hook_runs(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Review MEDIUM-1: the hook's retried reads and enqueue can outlast healthz's 90 s
        STALE_THRESHOLD (a ReadTimeout attempt alone is 120 s), so the heartbeat must stay
        alive WHILE the hook runs, or the platform restarts the worker mid-check. The
        old guarantee, 'heartbeat gap + hook bound < STALE_THRESHOLD', ignored the
        unbounded done-mark before the hook and capped the hook below its own retries.

        Neuter to redden: cancel the heartbeat right after ``dispatch`` again.
        """
        import main_worker_healthz

        monkeypatch.setattr(main_worker, "_HEARTBEAT_INTERVAL_S", 0.02)
        seen: dict[str, float] = {}

        async def _hook() -> None:
            seen["at_start"] = main_worker_healthz.LAST_TICK_AT
            deadline = time.monotonic() + 1.0
            while (
                main_worker_healthz.LAST_TICK_AT <= seen["at_start"]
                and time.monotonic() < deadline
            ):
                await asyncio.sleep(0.005)
            seen["at_end"] = main_worker_healthz.LAST_TICK_AT

        mock_supabase = _ledger_supabase(_tokened_jobs(1, kind="compute_analytics_from_csv"))
        _saved_tick = main_worker_healthz.LAST_TICK_AT
        try:
            with patch("main_worker.get_supabase", return_value=mock_supabase), \
                 patch("main_worker.dispatch", new=AsyncMock(return_value=self._done_with_hook(_hook))):
                await dispatch_tick("worker-done-hook-heartbeat")
        finally:
            main_worker_healthz.LAST_TICK_AT = _saved_tick

        assert seen["at_end"] > seen["at_start"], (
            "healthz was not refreshed while the post-done check ran: a check that "
            "outlives STALE_THRESHOLD would get the worker restarted"
        )

    @pytest.mark.asyncio
    async def test_a_teardown_inside_the_hook_is_not_swallowed(self) -> None:
        """Only ``Exception`` is contained: a cancellation is a shutdown and propagates."""
        hook = AsyncMock(side_effect=asyncio.CancelledError())
        mock_supabase = _ledger_supabase(_tokened_jobs(1, kind="compute_analytics_from_csv"))
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=self._done_with_hook(hook))):
            with pytest.raises(asyncio.CancelledError):
                await dispatch_tick("worker-done-hook-cancelled")

    @pytest.mark.asyncio
    async def test_a_done_result_without_a_hook_behaves_as_before(self) -> None:
        mock_supabase = _ledger_supabase(_tokened_jobs(1, kind="sync_trades"))
        assert _DONE.after_done is None
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=_DONE)):
            await dispatch_tick("worker-done-no-hook")
        assert len(_calls_to(mock_supabase, "mark_compute_job_done")) == 1
        assert _calls_to(mock_supabase, "mark_compute_job_failed") == []


class TestFinalFailureAlertPlacement:
    """Phase 306 D-04 / D-05: the alert helper runs only after a failed mark LANDED.
    Every other end of a failed attempt leaves the job to run again."""

    @staticmethod
    def _raising(code: str) -> Any:
        def _raise(_params: dict[str, Any]) -> Any:
            raise _make_worker_api_error(code)

        return _raise

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "outcome, mark_code, calls",
        [
            pytest.param(DispatchOutcome.FAILED, None, 1, id="mark-landed"),
            pytest.param(DispatchOutcome.FAILED, "55006", 0, id="swallowed-55006"),
            pytest.param(DispatchOutcome.FAILED, "P0002", 0, id="refused-P0002"),
            pytest.param(DispatchOutcome.FAILED, "55P03", 0, id="rolled-back-55P03"),
            pytest.param(DispatchOutcome.DONE, None, 0, id="done"),
            pytest.param(DispatchOutcome.DEFERRED, None, 0, id="deferred"),
        ],
    )
    async def test_the_helper_runs_only_after_a_landed_failed_mark(
        self,
        page_final: AsyncMock,
        outcome: DispatchOutcome,
        mark_code: str | None,
        calls: int,
    ) -> None:
        (job,) = _tokened_jobs(1, kind="sync_trades")
        result = DispatchResult(outcome=outcome, error_message="x", error_kind="permanent")
        mock_supabase = _ledger_supabase(
            [job], mark_failed=self._raising(mark_code) if mark_code else None
        )
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(return_value=result)):
            await dispatch_tick("worker-final-alert")

        assert page_final.await_count == calls
        if calls:
            page_final.assert_awaited_once_with(job, result)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "mark_code, calls",
        [
            pytest.param(None, 1, id="fallback-landed"),
            pytest.param("55006", 0, id="fallback-swallowed"),
            pytest.param("P0002", 0, id="fallback-raised"),
        ],
    )
    async def test_the_helper_runs_with_kind_unknown_only_after_a_landed_fallback_mark(
        self, page_final: AsyncMock, mark_code: str | None, calls: int
    ) -> None:
        (job,) = _tokened_jobs(1, kind="sync_trades")
        mock_supabase = _ledger_supabase(
            [job], mark_failed=self._raising(mark_code) if mark_code else None
        )
        with patch("main_worker.get_supabase", return_value=mock_supabase), \
             patch("main_worker.dispatch", new=AsyncMock(side_effect=RuntimeError("crash"))):
            await dispatch_tick("worker-final-alert-fallback")

        assert page_final.await_count == calls
        if calls:
            page_final.assert_awaited_once_with(
                job,
                DispatchResult(
                    outcome=DispatchOutcome.FAILED,
                    error_message="crash",
                    error_kind="unknown",
                ),
            )
