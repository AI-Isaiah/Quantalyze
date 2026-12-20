-- Migration 20261220120000: public.read_strategy_dollar_figures(uuid[]), the one gated
-- batch read of a strategy's four dollar-valued figures.
-- Phase 297 DOLLARREAD, PR-1 (migration alone), plan 01 (requirement DOLLAR-01).
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- Why this migration exists
-- -------------------------
-- 194 D-22 (founder, 2026-11-08): a strategy's AUM shows "only to an allocator or the
-- strategy's own manager". 194 D-12 (founder): an admin who is neither gets no AUM.
-- Phase 285.1 ANONGRANTS closed the anonymous half for strategies.aum and the three
-- dollar-valued analytics blobs strategy_analytics.trade_metrics, volume_metrics and
-- exposure_metrics. The signed-in half is still open: `authenticated` holds table-level
-- SELECT on both tables and sign-up is public, so a signed-in user who is neither the
-- owner nor an approved allocator can read the four figures of a published strategy.
-- A column grant cannot close that by itself, because it cannot tell two `authenticated`
-- users apart. The fix therefore has two halves: narrow the grant (a later PR) and carry
-- the four figures through one gated read path for the users the rule admits. THIS file is
-- the read path. It is the second half, shipped first so that the readers (PR-2) can call
-- it before any grant moves (PR-3).
--
-- What this migration does
-- ------------------------
-- 1. CREATE FUNCTION public.read_strategy_dollar_figures(p_strategy_ids uuid[]), LANGUAGE
--    sql, STABLE, SECURITY DEFINER, SET search_path = public, pg_temp. It takes a BATCH of
--    strategy ids (Discovery and My Strategies are lists, one call per row is not
--    acceptable) and returns one row per ADMITTED id and no row otherwise:
--      TABLE (strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb,
--             exposure_metrics jsonb)
--    A null `aum` is a legitimate stored value, so "refused" must not look like "stated
--    none". A missing row is the unambiguous refusal.
--    The caller is admitted for an id when
--      (a) it OWNS the strategy, in any status, or
--      (b) the strategy is published AND the caller is an approved allocator: profiles.role
--          in (allocator, both) and approved (is_admin, or allocator verified for role
--          allocator, or both statuses verified for role both). This is the profiles half
--          of the Phase 204 predicate (20261110150000 STEP 1) and the SQL form of
--          canViewAum / isProfileApproved in the app. An admin whose role is manager is
--          NOT admitted (194 D-12).
--    An id that does not exist and an id the caller may not see produce the same empty
--    answer, and the function never raises on either, so it leaks neither existence nor
--    authorisation. A call with no signed-in caller answers empty.
--    Plain CREATE FUNCTION, not the replace form: the name is new, so a collision fails
--    loud instead of replacing someone else's body.
-- 2. REVOKE ALL FROM PUBLIC and anon, GRANT EXECUTE TO authenticated and service_role.
--    Supabase default privileges grant EXECUTE on every new function to anon directly, so
--    revoking PUBLIC alone is not enough.
-- 3. A CATALOGUE-ONLY self-verify. It reads pg_proc and the privilege functions and nothing
--    else, so it applies on schema-only TEST exactly as on PROD. It asserts no function
--    BODY text: the SQL gate's twins edit the body, and a verify that asserted it would
--    abort the twin's apply instead of letting the arm bite. The behavioural proof lives
--    in the SQL gate supabase/tests added later in this phase.
--
-- What is deliberately NOT changed
-- --------------------------------
--   * No grant on public.strategies or public.strategy_analytics, and no RLS policy
--     (that is PR-3). This PR is additive and breaks no reader.
--   * No organisation arm. Measured on PROD 2026-12-20: no organisations, no members and
--     no strategy carrying an organisation id, and the analytics read policy has no
--     organisation arm either. Leaving it out only narrows the answer (fails closed). If
--     organisations ever ship, the arm is added then.
--   * fetch_strategy_lazy_metrics: Phase 285.1 already dropped its exposure panel for every
--     caller, so it reads none of the four figures.
--   * The body reads the profiles table of the CALLER (its own row) and the two strategy
--     tables only. No table is written, and no role is switched.
--
-- KNOWN LIMIT until PR-3 ships: any signed-in user can still read the four columns directly,
-- because the grant has not moved. This function carries them for the readers that PR-2
-- moves onto it; it does not close the leak by itself.
--
-- No data-reading step: the self-verify below is catalogue only, so a schema-only database
-- applies this file as cleanly as PROD.
--
-- Rollback: supabase/migrations/down/20261220120000-rollback.sql (manual, never
-- auto-applied; written by plan 02 of this phase).

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ==========================================================================
-- STEP 1: the gated batch read
-- ==========================================================================
-- Every object is schema-qualified and every column alias-qualified (s. / a. / p.), so the
-- OUT-parameter names (strategy_id, aum, ...) never shadow a source column. strategy_analytics
-- holds at most one row per strategy, so the LEFT JOIN cannot fan out; a strategy with no
-- analytics row still answers its aum with three null blobs.
CREATE FUNCTION public.read_strategy_dollar_figures(p_strategy_ids uuid[])
RETURNS TABLE (strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.id,
         s.aum,
         a.trade_metrics,
         a.volume_metrics,
         a.exposure_metrics
    FROM public.strategies s
    LEFT JOIN public.strategy_analytics a ON a.strategy_id = s.id
   WHERE s.id = ANY (p_strategy_ids)
     AND auth.uid() IS NOT NULL
     AND (
           s.user_id = auth.uid()
           OR (
                s.status = 'published'
                AND EXISTS (
                      SELECT 1
                        FROM public.profiles p
                       WHERE p.id = auth.uid()
                         AND p.role IN ('allocator', 'both')
                         AND (p.is_admin
                              OR (p.role = 'allocator' AND p.allocator_status = 'verified')
                              OR (p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'))
                    )
              )
         );
$$;

COMMENT ON FUNCTION public.read_strategy_dollar_figures(uuid[]) IS
  'Phase 297 DOLLARREAD (DOLLAR-01, 194 D-22 and D-12): the one gated batch read of strategies.aum and strategy_analytics.trade_metrics, volume_metrics and exposure_metrics. Answers a row per id only for the strategy''s owner (any status) or an approved allocator (published strategies only); an id that does not exist and an id the caller may not see get the same empty answer, and the function never raises on either. SECURITY DEFINER with a pinned search_path. EXECUTE for authenticated and service_role only.';

-- ==========================================================================
-- STEP 2: REVOKE / GRANT EXECUTE (least privilege, explicit grantees)
-- ==========================================================================
REVOKE ALL ON FUNCTION public.read_strategy_dollar_figures(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_strategy_dollar_figures(uuid[]) TO authenticated, service_role;

-- ==========================================================================
-- STEP 3: self-verify, CATALOGUE ONLY (no table is read)
-- ==========================================================================
DO $verify$
DECLARE
  v_n      INTEGER;
  v_fn_oid OID;
BEGIN
  SELECT count(*) INTO v_n
    FROM pg_proc p
   WHERE p.proname = 'read_strategy_dollar_figures'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: expected exactly one public.read_strategy_dollar_figures, found %', v_n;
  END IF;

  v_fn_oid := to_regprocedure('public.read_strategy_dollar_figures(uuid[])');
  IF v_fn_oid IS NULL THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: public.read_strategy_dollar_figures(uuid[]) missing';
  END IF;

  IF pg_get_function_identity_arguments(v_fn_oid) IS DISTINCT FROM 'p_strategy_ids uuid[]' THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: argument list is "%", expected "p_strategy_ids uuid[]"', pg_get_function_identity_arguments(v_fn_oid);
  END IF;

  IF pg_get_function_result(v_fn_oid) IS DISTINCT FROM
     'TABLE(strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)' THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: result shape is "%", expected the five-column allow-list', pg_get_function_result(v_fn_oid);
  END IF;

  IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: read_strategy_dollar_figures is not SECURITY DEFINER';
  END IF;

  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = v_fn_oid) IS DISTINCT FROM 's' THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: read_strategy_dollar_figures is not STABLE';
  END IF;

  IF NOT COALESCE((SELECT 'search_path=public, pg_temp' = ANY (p.proconfig)
                     FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: read_strategy_dollar_figures is missing SET search_path = public, pg_temp';
  END IF;

  IF NOT has_function_privilege('authenticated', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: authenticated lacks EXECUTE on read_strategy_dollar_figures';
  END IF;
  IF NOT has_function_privilege('service_role', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: service_role lacks EXECUTE on read_strategy_dollar_figures';
  END IF;
  IF has_function_privilege('anon', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: anon still holds EXECUTE on read_strategy_dollar_figures';
  END IF;

  -- PUBLIC (grantee 0) must hold no EXECUTE: the grant list is explicit.
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_fn_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261220120000 failed: PUBLIC still holds EXECUTE on read_strategy_dollar_figures';
  END IF;

  RAISE NOTICE 'migration 20261220120000: read_strategy_dollar_figures installed (catalogue verified: one definer function, pinned search_path, STABLE, five-column allow-list, EXECUTE for authenticated and service_role only).';
END
$verify$;

COMMIT;

-- ==========================================================================
-- END OF MIGRATION 20261220120000
-- ==========================================================================
