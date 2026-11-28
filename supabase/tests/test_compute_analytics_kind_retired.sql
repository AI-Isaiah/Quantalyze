-- Test: the compute_analytics compute-job kind is retired at the RPC in BOTH
-- live _enqueue_compute_job_internal overloads
-- (migration 20260716090000_retire_compute_analytics_kind_rpc_guard.sql).
--
-- Root cause it guards (Phase 106 v1.10 backbone unification, Stage B / D3):
-- after the Stage-B deletions no code enqueues kind='compute_analytics'. A stray
-- enqueue of the retired kind must fail LOUD at the sole sanctioned insert path —
-- the SECURITY DEFINER _enqueue_compute_job_internal RPC — rather than land a
-- poison row the worker can only dead-letter (job_worker.py:5870-5882). The kind
-- has TWO live overloads (7-param 20260510180226:164, 10-param
-- 20260420073003:330); the guard must be in BOTH, or a caller reaching the
-- un-guarded overload would still enqueue the retired kind.
--
-- Phase 224 DEAD-02 (founder ruling 2026-11-28): both compute_jobs CHECKs
-- (compute_jobs_kind_check, compute_jobs_kind_target_coherence) now REFUSE the
-- kind, so a retired-kind row cannot be inserted even by a path that skips the
-- RPC. The registry row (compute_job_kinds) STAYS until the later change booked
-- in TODOS; this file does NOT assert registry absence (plan 08's gate pins
-- that the row is still there). Part (d) below asserts the CHECKs, matching the
-- QUOTED literal so that compute_analytics_from_csv cannot mask the kind.
--
-- pgTAP is not set up in this project (CLAUDE.md / Lane B), so assertions RAISE
-- EXCEPTION on failure; a clean run prints NOTICEs only. Run under
-- `psql -v ON_ERROR_STOP=1`. Run order: AFTER migrations 20260716090000 and 20261128210000.
--
-- RED-GUARDED until the TEST project (qmnijlgmdhviwzwfyzlc) catches up to prod:
-- the assertions read the LIVE function bodies, so on a test DB that has not yet
-- had this migration applied the file reddens and ON_ERROR_STOP aborts here —
-- that is expected and by design ([[project_test_project_catchup_unmasks_stale_tests]]).
-- Apply the migration to the test project via Supabase MCP BEFORE merge so CI
-- goes green (see the merge-gate note in the plan SUMMARY).
--
-- Structural only — reads pg_get_functiondef / pg_get_constraintdef, seeds no
-- rows, has zero side effects, and is revert-proof (fails on any re-base back to
-- an un-guarded body).

-- ==========================================================================
-- Part 1 — BOTH overloads carry the retired-kind reject with the
-- invalid_parameter_value ERRCODE, preserve SECDEF + search_path, and neither
-- compute_jobs CHECK admits compute_analytics (Phase 224).
-- ==========================================================================
DO $$
DECLARE
  v_oid7   oid := to_regprocedure(
    'public._enqueue_compute_job_internal(uuid, uuid, text, text, uuid[], text, jsonb)'
  );
  v_oid10  oid := to_regprocedure(
    'public._enqueue_compute_job_internal(uuid, uuid, text, text, uuid[], text, jsonb, uuid, uuid, timestamptz)'
  );
  v_fn7          text;
  v_fn10         text;
  v_check_clause text;
  v_conname      text;
BEGIN
  -- Both overloads must still exist (neither was dropped by the guard migration).
  IF v_oid7 IS NULL THEN
    RAISE EXCEPTION 'retired-kind: 7-param _enqueue_compute_job_internal overload not found';
  END IF;
  IF v_oid10 IS NULL THEN
    RAISE EXCEPTION 'retired-kind: 10-param _enqueue_compute_job_internal overload not found';
  END IF;

  v_fn7  := pg_get_functiondef(v_oid7);
  v_fn10 := pg_get_functiondef(v_oid10);

  -- (a) The retired-kind reject message is present in BOTH bodies. This is the
  -- fail-without-fix anchor: the pre-migration re-base sources have no such text.
  IF position('compute_analytics is retired' IN v_fn7) = 0 THEN
    RAISE EXCEPTION 'retired-kind: 7-param overload does not reject compute_analytics (guard missing — stray enqueue could poison the queue)';
  END IF;
  IF position('compute_analytics is retired' IN v_fn10) = 0 THEN
    RAISE EXCEPTION 'retired-kind: 10-param overload does not reject compute_analytics (guard missing — stray enqueue could poison the queue)';
  END IF;

  -- (b) The reject uses ERRCODE invalid_parameter_value in BOTH bodies (fail-loud
  -- domain error, distinguishable from an opaque 500).
  IF v_fn7 !~* 'invalid_parameter_value' THEN
    RAISE EXCEPTION 'retired-kind: 7-param overload guard is not raised with ERRCODE invalid_parameter_value';
  END IF;
  IF v_fn10 !~* 'invalid_parameter_value' THEN
    RAISE EXCEPTION 'retired-kind: 10-param overload guard is not raised with ERRCODE invalid_parameter_value';
  END IF;

  -- (c) SECDEF posture survives the full-body CREATE OR REPLACE in BOTH overloads.
  IF v_fn7 !~* 'SECURITY DEFINER' OR v_fn10 !~* 'SECURITY DEFINER' THEN
    RAISE EXCEPTION 'retired-kind: an overload lost SECURITY DEFINER in the re-base';
  END IF;
  IF v_fn7 !~* 'search_path' OR v_fn10 !~* 'search_path' THEN
    RAISE EXCEPTION 'retired-kind: an overload lost SET search_path in the re-base';
  END IF;

  -- (d) Phase 224 DEAD-02: NEITHER compute_jobs CHECK admits the retired kind.
  -- The match is the QUOTED literal 'compute_analytics' (a bare substring would
  -- also hit compute_analytics_from_csv, which stays live), and each clause must
  -- still carry 'compute_analytics_from_csv' so a CHECK that lost every kind
  -- cannot pass as "the retired kind is gone".
  FOR v_conname IN SELECT unnest(ARRAY['compute_jobs_kind_check', 'compute_jobs_kind_target_coherence']) LOOP
    SELECT pg_get_constraintdef(oid) INTO v_check_clause
      FROM pg_constraint
     WHERE conrelid = 'public.compute_jobs'::regclass
       AND conname = v_conname;
    IF v_check_clause IS NULL THEN
      RAISE EXCEPTION 'retired-kind: constraint % not found on public.compute_jobs', v_conname;
    END IF;
    IF position('''compute_analytics''' IN v_check_clause) > 0 THEN
      RAISE EXCEPTION 'retired-kind: constraint % still admits the retired compute_analytics kind (Phase 224 DEAD-02: both CHECKs must refuse it)', v_conname;
    END IF;
    IF position('''compute_analytics_from_csv''' IN v_check_clause) = 0 THEN
      RAISE EXCEPTION 'retired-kind: constraint % no longer names compute_analytics_from_csv, so a CHECK that lost every kind cannot stand as "the retired kind is gone"', v_conname;
    END IF;
  END LOOP;

  RAISE NOTICE 'Part 1 OK: both overloads reject compute_analytics via invalid_parameter_value; SECDEF + search_path intact; neither compute_jobs CHECK admits the retired kind (Phase 224).';
END $$;
