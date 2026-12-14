-- Migration: anon can no longer read the dollar-valued columns public.strategies.aum and
-- public.strategy_analytics.trade_metrics, volume_metrics, exposure_metrics, and the
-- lazy-metrics function no longer serves its exposure panel to anyone.
-- Phase 285.1 ANONGRANTS, PR-B (part 1: the migration).
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- Why this migration exists
-- -------------------------
-- Row-level security decides WHICH strategies and strategy_analytics rows an anonymous
-- visitor sees (published ones) but never WHICH COLUMNS of them, so the grant layer is the
-- only column control. Phase 283 recorded the class as its known limit KL-283-01 (review
-- WR-03): the factsheet strips dollar-valued figures for anyone but the owner and a
-- permitted allocator at the page layer, while anon could still read the same figures at
-- the API layer, as column SELECT on `strategies.aum` and on the three dollar-valued
-- analytics blobs, and through the SECURITY DEFINER lazy-metrics function's exposure panel.
-- This closes the access level half of that rule for the anon role (194 D-22).
--
-- D-01: THE READERS WERE NARROWED AND DEPLOYED FIRST (PR-A)
-- ---------------------------------------------------------
-- After this migration any anon query that names one of the four columns answers 42501 on
-- the WHOLE select. PR-A (a no-migration PR) narrowed every anonymous reader so none names
-- a revoked column, and it was confirmed live on production before this file was written.
-- APPLYING THIS MIGRATION BEFORE THAT DEPLOY IS LIVE IS THE OUTAGE D-01 EXISTS TO PREVENT:
-- a migration applies to PROD on the merge push in parallel with the Vercel build.
--
-- The grant shape
-- ---------------
-- anon holds NO table-level SELECT on either table (20261022120000 and 20261127220000 took
-- it away and granted column SELECT on the rest), so a column-level REVOKE bites. Had a
-- table-level SELECT stood, a column REVOKE would be a silent no-op (a table-level
-- privilege covers every column), which is why the first DO block REFUSES to run unless
-- that precondition holds:
--   REVOKE SELECT (aum) ON TABLE public.strategies FROM anon;
--   REVOKE SELECT (trade_metrics, volume_metrics, exposure_metrics)
--     ON TABLE public.strategy_analytics FROM anon;
--
-- DEFAULT-DENY INTERPLAY: the two existing anon-grant gates
-- (supabase/tests/test_strategies_anon_grants.sql and
-- supabase/tests/test_strategy_analytics_anon_grants.sql) read "anon holds every column
-- but the hidden ones" and go RED on a column anon lost without a recorded decision. They
-- now list these columns in their HIDDEN_COLUMN_EXEMPTIONS, which records "anon must NOT
-- see this" as a decision rather than an accident.
--
-- The lazy-metrics function (D-03)
-- --------------------------------
-- fetch_strategy_lazy_metrics is re-created from the 20260428120919 body (the ONLY earlier
-- migration defining it, and the shape PROD serves) with exactly ONE line removed: the
-- WHEN line that mapped the exposure panel id to its two series kinds. That panel id now
-- falls to `ELSE ARRAY[]::TEXT[]` and answers `{}` like any unknown panel, for every
-- caller. Why drop rather than restrict: no application reader remains, and the factsheet
-- reads those series through the service role, which this does not touch. Every other arm,
-- the visibility check, SECURITY DEFINER, `SET search_path = public, pg_temp`, STABLE and
-- the signature are unchanged.
--   * Grants and the comment survive CREATE OR REPLACE (PostgreSQL CREATE FUNCTION docs),
--     so the EXECUTE grants are not re-stated here.
--   * No comment inside the body names the removed series kinds, so the second self-check
--     (which reads the stored source text) cannot be satisfied or broken by prose.
--
-- What is deliberately NOT changed
-- --------------------------------
--   * authenticated and service_role grants on both tables (the owner pages read these
--     columns as authenticated; the analytics writer writes them as service_role). The
--     first DO block proves, by a before/after snapshot, that none of them moved.
--   * strategies.max_capacity and strategies.avg_daily_turnover keep their anon grant
--     (D-02, founder ruling 2026-12-14: "Keep them public").
--   * Every other column anon held on either table.
--   * The EXECUTE grants on the function, and no RLS policy.
--
-- KNOWN LIMIT: authenticated keeps table-level SELECT on both tables and EXECUTE on the
-- function, and signing up is public, so a signed-in NON-owner and non-allocator can still
-- read these four columns for a published strategy. This phase is scoped to the anon role
-- by the ROADMAP; the signed-in half is booked for v1.25 (founder ruling 2026-12-14).
--
-- ⛔ A NON-MATCHING REVOKE IS A SILENT WARNING. REVOKE removes only grants made by the
-- current user or a role it is a member of, and on a grantor mismatch it prints REVOKE,
-- exits 0 and the privilege survives (MEASURED 2026-09-12, migration 20260911130000). A
-- statement that cannot fail loudly is not a proof. So the REVOKEs and their proof live in
-- ONE DO block: after the statements, has_column_privilege (which counts PUBLIC grants and
-- role inheritance) is asked, and each failure raises `migration 20261211120000 failed: ...`
-- and aborts the apply.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP. Both DO blocks read pg_attribute, pg_proc and the
-- has_*_privilege functions and NOTHING else. No row of any table is read, so the
-- schema-only shared TEST database behaves exactly like PROD
-- ([164.8-DATA-DEPENDENT-MIGRATION-ESCAPE] class).
--
-- Not asserted here, on purpose: that authenticated and service_role can read all FOUR
-- columns (an absolute check would abort the apply on a pg-lane whose strategy_analytics
-- carries no grants at all; the relative before/after check holds on every shape, and the
-- SQL gate arm that asserts the absolute reading owns it), that the function pre-existed
-- (the gates' lanes create it fresh), and that the equity panel answers.
--
-- Rollback: supabase/migrations/down/20261211120000-rollback.sql restores the four column
-- grants and the exposure panel. It is a manual file, off the auto-apply path.
--
-- ══════════════════════════════════════════════════════════════════════════
-- VAC-04 ACKNOWLEDGEMENT — the PROD body this CREATE OR REPLACE overwrites
-- ══════════════════════════════════════════════════════════════════════════
-- ONE entry, because exactly one function body is replaced. The gate compares the
-- COMMITTED SNAPSHOT (supabase/schema/functions/) against PROD's live body; on any
-- function-changing migration PR the two necessarily disagree once the snapshot carries
-- the new body, and the pragma means "I read PROD's body and intend to overwrite it".
--
-- MEASURED 2026-12-14 with the gate's own normalizer aimed at the committed snapshot
-- BEFORE it was regenerated for this file (the snapshot then carried the 20260428120919
-- body and stands in for PROD):
--
--   node scripts/sql-body-normalize.mjs --diff-bodies \
--     supabase/schema/functions/fetch_strategy_lazy_metrics.sql \
--     supabase/schema/functions/fetch_strategy_lazy_metrics.sql
--
-- The acked hash is the `live` column (the FIFTH field) of that output, never `--hash` of
-- a file:
--
-- prod-body-ack: b5662413bdac9167035ba032aaf36f30b0d17067d14dcf0934ddd45ad280cdbe
--
-- ⚠️ THE ACK IS OF THE COMMITTED SNAPSHOT, WHICH STANDS IN FOR PROD. It is EARNED only if
-- VAC-04 on the PR reports that SAME hash for PROD. If it differs, PROD drifted OUT OF
-- BAND: fold the difference into this migration and re-derive, never edit the pragma to
-- match a gate log.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- --------------------------------------------------------------------------
-- STEP 1: the four column REVOKEs and their catalogue self-check, one DO block
-- --------------------------------------------------------------------------
DO $verify$
DECLARE
  v_strategies  regclass := 'public.strategies'::regclass;
  v_analytics   regclass := 'public.strategy_analytics'::regclass;
  v_before      text[];
  v_after       text[];
  v_lost        text;
  v_gained      text;
BEGIN
  -- (1) Preconditions: the four columns exist, and anon holds NO table-level SELECT on
  -- either table. With a table-level grant standing, a column REVOKE has no effect.
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute a
     WHERE a.attrelid = v_strategies AND a.attname = 'aum' AND a.attnum > 0 AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: public.strategies has no aum column; this migration is running against the wrong shape';
  END IF;

  IF (SELECT count(*) FROM pg_attribute a
       WHERE a.attrelid = v_analytics
         AND a.attname IN ('trade_metrics', 'volume_metrics', 'exposure_metrics')
         AND a.attnum > 0 AND NOT a.attisdropped) <> 3 THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: public.strategy_analytics is missing one of trade_metrics, volume_metrics, exposure_metrics; this migration is running against the wrong shape';
  END IF;

  IF has_table_privilege('anon', v_strategies, 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: anon holds table-level SELECT on public.strategies, so a column REVOKE would be a silent no-op (a table-level privilege covers every column)';
  END IF;

  IF has_table_privilege('anon', v_analytics, 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: anon holds table-level SELECT on public.strategy_analytics, so a column REVOKE would be a silent no-op (a table-level privilege covers every column)';
  END IF;

  -- (2) BEFORE snapshot, as a sorted array of role/table/column strings: every column
  -- SELECT that authenticated and service_role hold on both tables, and every column anon
  -- can SELECT on both tables EXCEPT the four. has_column_privilege reads the effective
  -- privilege, PUBLIC grants and role inheritance included.
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_before
    FROM (
      SELECT r.rolname || '/' || c.relname || '/' || a.attname AS x
        FROM unnest(ARRAY['authenticated', 'service_role', 'anon']) AS r(rolname)
        CROSS JOIN (VALUES ('public.strategies'::regclass), ('public.strategy_analytics'::regclass)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE has_column_privilege(r.rolname, t.oid, a.attnum, 'SELECT')
         AND NOT (r.rolname = 'anon' AND (
                   (c.relname = 'strategies' AND a.attname = 'aum')
                OR (c.relname = 'strategy_analytics' AND a.attname IN ('trade_metrics', 'volume_metrics', 'exposure_metrics'))))
    ) s;

  -- (3) The revokes. Each is a warning, not an error, when it matches nothing.
  REVOKE SELECT (aum) ON TABLE public.strategies FROM anon;
  REVOKE SELECT (trade_metrics, volume_metrics, exposure_metrics) ON TABLE public.strategy_analytics FROM anon;

  -- (4) ABSOLUTE checks: anon can SELECT none of the four, and still holds no
  -- table-level SELECT on either table.
  IF has_column_privilege('anon', v_strategies, 'aum', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: anon can still SELECT public.strategies.aum. REVOKE removes only grants made by the current user or a role it is a member of and prints nothing on a grantor mismatch (MEASURED, 20260911130000); find the grantor with aclexplode(attacl) and re-run the REVOKE under that grantor, or look for a PUBLIC grant';
  END IF;

  IF has_column_privilege('anon', v_analytics, 'trade_metrics', 'SELECT')
     OR has_column_privilege('anon', v_analytics, 'volume_metrics', 'SELECT')
     OR has_column_privilege('anon', v_analytics, 'exposure_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: anon can still SELECT one of public.strategy_analytics.trade_metrics, volume_metrics, exposure_metrics. REVOKE removes only grants made by the current user or a role it is a member of and prints nothing on a grantor mismatch (MEASURED, 20260911130000); find the grantor with aclexplode(attacl) and re-run the REVOKE under that grantor, or look for a PUBLIC grant';
  END IF;

  IF has_table_privilege('anon', v_strategies, 'SELECT') OR has_table_privilege('anon', v_analytics, 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: anon holds table-level SELECT on public.strategies or public.strategy_analytics after the REVOKE';
  END IF;

  -- (5) RELATIVE check: the AFTER snapshot, taken by the same query, equals the BEFORE
  -- snapshot. authenticated and service_role lost nothing, and anon lost no column other
  -- than the four (D-02).
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_after
    FROM (
      SELECT r.rolname || '/' || c.relname || '/' || a.attname AS x
        FROM unnest(ARRAY['authenticated', 'service_role', 'anon']) AS r(rolname)
        CROSS JOIN (VALUES ('public.strategies'::regclass), ('public.strategy_analytics'::regclass)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE has_column_privilege(r.rolname, t.oid, a.attnum, 'SELECT')
         AND NOT (r.rolname = 'anon' AND (
                   (c.relname = 'strategies' AND a.attname = 'aum')
                OR (c.relname = 'strategy_analytics' AND a.attname IN ('trade_metrics', 'volume_metrics', 'exposure_metrics'))))
    ) s;

  IF v_after IS DISTINCT FROM v_before THEN
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_lost FROM (SELECT unnest(v_before) EXCEPT SELECT unnest(v_after)) d(x);
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_gained FROM (SELECT unnest(v_after) EXCEPT SELECT unnest(v_before)) d(x);
    RAISE EXCEPTION 'migration 20261211120000 failed: a column SELECT privilege moved beyond the four anon revokes (lost: %, gained: %)', coalesce(v_lost, 'none'), coalesce(v_gained, 'none');
  END IF;
END
$verify$;

-- --------------------------------------------------------------------------
-- STEP 2: the lazy-metrics function, re-created without its exposure panel
-- --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fetch_strategy_lazy_metrics(
  p_strategy_id UUID,
  p_panel_id    TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  v_kinds   TEXT[];
  v_visible BOOLEAN;
BEGIN
  -- Visibility check: matches getStrategyDetail / getPublicStrategyDetail
  -- — published strategies visible to all; private strategies to owner.
  SELECT EXISTS(
    SELECT 1 FROM strategies
     WHERE id = p_strategy_id
       AND (status = 'published' OR user_id = auth.uid())
  ) INTO v_visible;

  IF NOT v_visible THEN
    -- Empty object (NOT an error); never leaks private-strategy
    -- existence by error-vs-empty signal.
    RETURN jsonb_build_object();
  END IF;

  -- Panel-id → applicable sibling kinds (D-04 panel mapping).
  -- 'overview', 'drawdown', 'trades' resolve to empty arrays — those
  -- panels read scalars from metrics_json directly, no sibling rows.
  v_kinds := CASE p_panel_id
    WHEN 'overview'     THEN ARRAY[]::TEXT[]
    WHEN 'equity'       THEN ARRAY['log_returns_series']
    WHEN 'drawdown'     THEN ARRAY[]::TEXT[]
    WHEN 'returns_dist' THEN ARRAY['daily_returns_grid']
    WHEN 'rolling'      THEN ARRAY[
      'rolling_sortino_3m', 'rolling_sortino_6m', 'rolling_sortino_12m',
      'rolling_volatility_3m', 'rolling_volatility_6m', 'rolling_volatility_12m',
      'rolling_alpha', 'rolling_beta'
    ]
    WHEN 'trades'       THEN ARRAY[]::TEXT[]
    ELSE ARRAY[]::TEXT[]
  END;

  -- Aggregate matching rows into {kind: payload}. COALESCE protects
  -- against jsonb_object_agg returning NULL on zero matched rows.
  RETURN COALESCE((
    SELECT jsonb_object_agg(kind, payload)
      FROM strategy_analytics_series
     WHERE strategy_id = p_strategy_id
       AND kind = ANY(v_kinds)
  ), jsonb_build_object());
END;
$$;

-- --------------------------------------------------------------------------
-- STEP 3: catalogue self-check of the re-created function, one DO block
-- --------------------------------------------------------------------------
-- No assertion that the function pre-existed (the gates' lanes create it fresh) and none
-- about the equity panel (a separate SQL gate arm owns that reading).
DO $verify_fn$
DECLARE
  v_proc pg_proc%ROWTYPE;
  v_n    integer;
BEGIN
  SELECT count(*) INTO v_n
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname = 'fetch_strategy_lazy_metrics'
     AND pg_get_function_identity_arguments(p.oid) = 'p_strategy_id uuid, p_panel_id text';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: expected exactly one public.fetch_strategy_lazy_metrics(p_strategy_id uuid, p_panel_id text), found %', v_n;
  END IF;

  SELECT p.* INTO v_proc
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname = 'fetch_strategy_lazy_metrics'
     AND pg_get_function_identity_arguments(p.oid) = 'p_strategy_id uuid, p_panel_id text';

  IF NOT v_proc.prosecdef THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: public.fetch_strategy_lazy_metrics is not SECURITY DEFINER';
  END IF;

  IF v_proc.provolatile <> 's' THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: public.fetch_strategy_lazy_metrics is not STABLE (provolatile = %)', v_proc.provolatile;
  END IF;

  IF v_proc.proconfig IS NULL OR NOT ('search_path=public, pg_temp' = ANY (v_proc.proconfig)) THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: public.fetch_strategy_lazy_metrics does not pin search_path = public, pg_temp (proconfig = %)', v_proc.proconfig;
  END IF;

  IF position('exposure_series' IN v_proc.prosrc) > 0 OR position('turnover_series' IN v_proc.prosrc) > 0 THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: public.fetch_strategy_lazy_metrics still names an exposure series kind in its body';
  END IF;

  IF NOT has_function_privilege('anon', v_proc.oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_proc.oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_proc.oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261211120000 failed: anon, authenticated and service_role must all hold EXECUTE on public.fetch_strategy_lazy_metrics';
  END IF;
END
$verify_fn$;

COMMIT;
