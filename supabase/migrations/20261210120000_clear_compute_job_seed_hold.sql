-- ==========================================================================
-- Migration 20261210120000: the fenced seed-hold clear RPC.
-- Phase 273 SYNCFAULTS, plan 01 (TODO-02, the clear half; founder rulings 2026-12-10).
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- A sync_trades run that cannot write the per-strategy re-read bound leaves a seed-hold
-- mark on its own compute_jobs row (set_compute_job_seed_hold, migration 20261128120000),
-- and the next run reads it back as a further seed term. Without a clear, a mark lives as
-- long as its row does, so every later run re-reads from the oldest mark for the life of
-- the row. The bound table cannot record that a later run covered a mark: it keeps no job
-- id, and its R6 branch deletes its row. mark_compute_job_done carries no metadata. The
-- repo forbids a Python read-modify-write of compute_jobs.metadata (Phase 191
-- REFUSALRACE). So the clear is one fenced, single-statement, service-role-only RPC.
--
-- Founder rulings 2026-12-10 (AskUserQuestion, recorded in 273-CONTEXT.md), verbatim
-- choices:
--   "Durable hand-off (Recommended)" - a mark clears only once a later run records its
--     bound. The bound row is the durable record; the mark only bridges the window in
--     which the bound cannot be written.
--   "Every status (Recommended)" - take the earliest mark on any sync_trades job row of
--     the strategy, whatever its status, and clear it through clear_compute_job_seed_hold
--     once a run has recorded its bound.
--
-- WHAT IT DOES
-- ------------
-- One new service-role-only function:
--   public.clear_compute_job_seed_hold(p_job_id uuid, p_claim_token uuid, p_recorded_ms bigint)
--   RETURNS integer
-- It removes the key seed_hold_ms, in ONE UPDATE, from every compute_jobs row of kind
-- sync_trades of the CALLER's strategy, whatever its status (running, done, failed_final,
-- failed_retry), whose mark is a non-negative integer at or above p_recorded_ms or is
-- malformed. It keeps every other metadata key and returns the number of rows it changed.
-- The caller passes the floor it just recorded as its provisional bound (plan 02 of this
-- phase). Every mark at or above that floor is covered by a durable bound row that only
-- moves earlier until a complete run reads through it (R5 and R6 of
-- 20261126150000_strategy_fills_reread_bound.sql). A mark below the floor is left alone.
--
-- WHAT "MALFORMED" MEANS
-- ----------------------
-- Exactly what the Python reader rejects (parse_seed_hold): a JSON integer of zero or more
-- is the only valid mark. A string, a boolean, JSON null, an array, an object, a negative
-- number and a fractional number are all malformed, and all are cleared. The run that
-- read such a mark floored its seed at the reach anchor instead, so clearing it loses
-- nothing. The numeric cast sits behind a CASE guard (a JSON number whose text is digits
-- only), because WHERE-clause evaluation order is not guaranteed and no value may raise a
-- cast error that would abort the clear for the strategy forever.
--
-- THE FENCE
-- ---------
-- The clear acts only when the row with id p_job_id is kind sync_trades, status running,
-- and carries a non-NULL claim token equal to p_claim_token (the shape of
-- set_compute_job_progress, 20260712130000). A stale token (the watchdog reclaimed the job
-- and handed it to a second worker), a NULL token, a non-running or wrong-kind caller and
-- an unknown id return 0 and change nothing. The caller's strategy is read from that row,
-- never taken from a parameter, so a caller can only ever clear its own strategy.
--
-- WHY ONE STATEMENT IS ENOUGH
-- ---------------------------
-- A direct PostgREST update of the column would replace it and lose a concurrent writer's
-- key, the lost-update class Phase 191 REFUSALRACE removed. Under READ COMMITTED an UPDATE
-- that blocks on a row another transaction is changing re-evaluates its WHERE clause and
-- its SET expressions against the committed row it waited for, so the key removal always
-- applies to the latest committed metadata. There is no window between a read and a write
-- because there is no separate read.
--
-- LOCK ORDER
-- ----------
-- The rows to change are selected and locked in one pass in ascending id order that WAITS
-- and never skips. That equals the fan-in order of _fan_in_lock_rows (which sorts by depth,
-- then id, and which mark_compute_job_failed's cascade takes over descendants) whenever no
-- sync_trades row has parents. The reclaim function's skip-locked and limit are
-- deliberately NOT inherited: a clear that skipped a locked row would return a count that
-- silently misses it.
--
-- The wait is bounded by a lock_timeout of 3s pinned as a FUNCTION ATTRIBUTE (SET
-- lock_timeout on the CREATE FUNCTION below, the delete_allocator_api_key precedent of
-- 20260602183000), so it holds for every caller. A wait that expires raises SQLSTATE 55P03
-- and rolls the statement back: nothing is cleared. The caller (plan 02) must treat that
-- as a failed clear: log it, carry on, and accept the over-fetch on the next run. The
-- migration-level SET LOCAL further down is scoped to the migration transaction only and
-- bounds DDL lock waits during the apply, never a later call of this function.
--
-- WHY THE UNLOCKED CALLER READ IS SAFE
-- ------------------------------------
-- The caller's own row is read without a lock. A watchdog reclaim landing between that
-- read and the UPDATE is harmless: coverage rests on the durable bound row the caller wrote
-- while it owned the job, not on ownership at UPDATE time. A reclaimed caller's clear that
-- slips through clears marks its own bound already covers.
--
-- THE updated_at BUMP
-- -------------------
-- compute_jobs_set_updated_at_trigger stamps updated_at on every row this function
-- changes, including finished rows. Readers measured before writing this migration (every
-- function that names updated_at and compute_jobs, plus the analytics worker and the
-- app): none treats updated_at of a done, failed_final or failed_retry sync_trades row as
-- a fact a bump could corrupt. enqueue_poll_positions_for_all_strategies asks whether a
-- done sync_trades row was updated in the last 30 days; the bump only moves that window
-- later, and only for a strategy whose worker is syncing right now. The OKX archive spend
-- guard reads its own job kind. get_user_compute_jobs and the admin pages only display
-- the timestamp.
--
-- WHAT IT DOES NOT DO
-- -------------------
-- No table, column, policy, index, trigger or cron job changes, and no other function is
-- touched: set_compute_job_seed_hold and migration 20261128120000 are not edited. No caller
-- changes here: the analytics worker's run_sync_trades_job calls this in plan 02 of this
-- phase, after this migration has applied.
--
-- ACL. Supabase default privileges grant EXECUTE on new functions to anon and
-- authenticated directly, so a revoke from PUBLIC alone leaves them with it: the REVOKE
-- names all three. service_role is the only grantee.
--
-- Plain CREATE FUNCTION, not the replace form: the name is new, so a collision must fail
-- loud instead of replacing someone else's body.
--
-- The verify block is CATALOGUE-ONLY (pg_proc, proconfig, has_function_privilege,
-- aclexplode). It reads no table, so it applies on schema-only shared TEST exactly as on
-- PROD. The behavioural proof lives in supabase/tests/test_clear_compute_job_seed_hold.sql.
--
-- Rollback: supabase/migrations/down/20261210120000-rollback.sql (manual, never
-- auto-applied).
-- ==========================================================================

-- Migration-DDL-only: scoped to this migration's transaction, it bounds lock waits of the
-- statements below during the apply and has no effect on a later call of the function.
SET LOCAL lock_timeout = '3s';

-- ==========================================================================
-- STEP 1: clear_compute_job_seed_hold, the fenced clear
-- ==========================================================================
CREATE FUNCTION public.clear_compute_job_seed_hold(
  p_job_id      uuid,
  p_claim_token uuid,
  p_recorded_ms bigint
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
SET lock_timeout = '3s'
AS $$
DECLARE
  v_cleared integer;
BEGIN
  IF p_recorded_ms IS NULL OR p_recorded_ms < 0 THEN
    RAISE EXCEPTION 'clear_compute_job_seed_hold: p_recorded_ms must be a non-negative epoch-millisecond value (got %)', p_recorded_ms
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  WITH me AS (
    SELECT m.strategy_id
      FROM public.compute_jobs m
     WHERE m.id = p_job_id
       AND m.kind = 'sync_trades'
       AND m.status = 'running'
       AND m.claim_token IS NOT NULL
       AND m.claim_token IS NOT DISTINCT FROM p_claim_token
  ), tgt AS (
    SELECT j.id
      FROM public.compute_jobs j
      JOIN me ON j.strategy_id = me.strategy_id
     WHERE j.kind = 'sync_trades'
       AND jsonb_typeof(j.metadata) = 'object'
       AND j.metadata ? 'seed_hold_ms'
       AND CASE WHEN jsonb_typeof(j.metadata -> 'seed_hold_ms') = 'number'
                     AND (j.metadata ->> 'seed_hold_ms') ~ '^[0-9]+$'
                THEN (j.metadata ->> 'seed_hold_ms')::numeric >= p_recorded_ms
                ELSE TRUE
           END
     ORDER BY j.id
       FOR UPDATE OF j
  )
  UPDATE public.compute_jobs c
     SET metadata = c.metadata - 'seed_hold_ms'
    FROM tgt
   WHERE c.id = tgt.id;

  GET DIAGNOSTICS v_cleared = ROW_COUNT;
  RETURN v_cleared;
END;
$$;

COMMENT ON FUNCTION public.clear_compute_job_seed_hold(uuid, uuid, bigint) IS
  'Phase 273 SYNCFAULTS, migration 20261210120000 (founder rulings 2026-12-10, "Durable hand-off" and "Every status"): removes the key seed_hold_ms, in ONE UPDATE, from every sync_trades compute_jobs row of the CALLER''s strategy, whatever its status, whose mark is a non-negative integer at or above p_recorded_ms or is malformed (the Python reader''s rule: only a JSON integer >= 0 is valid). Keeps every other metadata key and returns the number of rows changed. Fenced like set_compute_job_progress: acts only when the row with id p_job_id is a running sync_trades row whose claim token equals p_claim_token and is not NULL, otherwise returns 0 and changes nothing. A NULL or negative p_recorded_ms raises 22023; 0 is accepted. Marks below the floor, other strategies, other kinds and non-object metadata are left alone. Service-role only; sole caller is the analytics worker run_sync_trades_job, after its provisional re-read bound write returned owned.';

-- ==========================================================================
-- STEP 2: REVOKE / GRANT EXECUTE (service_role only, grantees named)
-- ==========================================================================
REVOKE ALL ON FUNCTION public.clear_compute_job_seed_hold(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_compute_job_seed_hold(uuid, uuid, bigint) TO service_role;

-- ==========================================================================
-- STEP 3: self-verify, CATALOGUE ONLY (no table is read)
-- ==========================================================================
DO $$
DECLARE
  v_fn_oid OID;
BEGIN
  SELECT p.oid
    INTO v_fn_oid
    FROM pg_proc p
   WHERE p.proname = 'clear_compute_job_seed_hold'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_fn_oid IS NULL THEN
    RAISE EXCEPTION 'Migration 20261210120000: clear_compute_job_seed_hold function missing';
  END IF;

  IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
    RAISE EXCEPTION 'Migration 20261210120000: clear_compute_job_seed_hold is NOT SECURITY DEFINER';
  END IF;

  IF NOT COALESCE((SELECT 'search_path=public, pg_catalog' = ANY(p.proconfig)
                     FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
    RAISE EXCEPTION 'Migration 20261210120000: clear_compute_job_seed_hold missing SET search_path = public, pg_catalog';
  END IF;

  IF NOT COALESCE((SELECT 'lock_timeout=3s' = ANY(p.proconfig)
                     FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
    RAISE EXCEPTION 'Migration 20261210120000: clear_compute_job_seed_hold missing SET lock_timeout = 3s (its id-ordered lock wait would be unbounded)';
  END IF;

  IF NOT has_function_privilege('service_role', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Migration 20261210120000: service_role lacks EXECUTE on clear_compute_job_seed_hold (the worker cannot call it)';
  END IF;
  IF has_function_privilege('anon', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Migration 20261210120000: anon can EXECUTE clear_compute_job_seed_hold (a SECURITY DEFINER writer exposed through PostgREST)';
  END IF;
  IF has_function_privilege('authenticated', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Migration 20261210120000: authenticated can EXECUTE clear_compute_job_seed_hold (a SECURITY DEFINER writer exposed through PostgREST)';
  END IF;

  -- PUBLIC (grantee 0) must hold no EXECUTE: the grant list is explicit.
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_fn_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'Migration 20261210120000: PUBLIC still holds EXECUTE on clear_compute_job_seed_hold';
  END IF;

  RAISE NOTICE 'Migration 20261210120000: clear_compute_job_seed_hold installed (catalogue verified: SECDEF, pinned search_path, pinned lock_timeout, service_role-only EXECUTE).';
END $$;

-- ==========================================================================
-- END OF MIGRATION 20261210120000
-- ==========================================================================
-- Downstream consumer (plan 02 of Phase 273, after this migration has applied):
--   * analytics-service/services/job_worker.py run_sync_trades_job
