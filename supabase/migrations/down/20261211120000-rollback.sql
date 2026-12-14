-- ============================================================================
-- ROLLBACK for 20261211120000_anon_dollar_columns_revoke.sql
-- Phase 285.1 ANONGRANTS, PR-B (plan 07).
-- ============================================================================
-- Manual, off the auto-apply path. Restores what the migration took away, and nothing
-- else:
--   * anon column SELECT on public.strategies.aum and on public.strategy_analytics
--     trade_metrics, volume_metrics, exposure_metrics;
--   * the exposure arm of public.fetch_strategy_lazy_metrics(uuid, text), by re-creating
--     the body the function carried before the migration (migration 20260428120919).
-- authenticated and service_role are not touched: the migration did not move them. The
-- EXECUTE grants on the function are not touched either: CREATE OR REPLACE keeps them.
--
-- ⛔ APPLYING THIS FILE REOPENS TWO EXPOSURES. (1) anon can SELECT four dollar-valued
-- columns again, and row-level security never restricts columns, so any visitor holding
-- the publishable key can read them for a published strategy. (2) The lazy-metrics
-- function answers its exposure panel to every caller again, the same dollar-valued
-- series through the function. Run it only to undo the migration deliberately, and
-- re-apply the migration afterwards.
--
-- Safe for the readers. PR-A narrowed every anonymous reader so none names a revoked
-- column, and that works under either grant shape, so rolling back needs no reader
-- change, and re-applying the migration later needs none either.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations. To re-apply the migration after running this
-- rollback, delete that ledger row in the same change (or
-- `supabase migration repair --status reverted 20261211120000` against the intended
-- database). On a lane that has no ledger, re-run the migration file itself: it is
-- re-runnable by construction (column REVOKEs, CREATE OR REPLACE, catalogue-only checks).
--
-- ⛔ WHICH DATABASE? Run the marker query FIRST, every time, before this file or any
-- `--linked` command. `current_database()` is `postgres` on both projects and proves
-- nothing:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
-- A NULL answer means the marker was lost: re-set it, do not proceed on a guess.
--
-- The closing DO block raises unless anon can SELECT all four columns again and the
-- function body names the exposure kinds again. The whole file is one transaction, so a
-- failed check changes nothing.

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT SELECT (aum) ON TABLE public.strategies TO anon;
GRANT SELECT (trade_metrics, volume_metrics, exposure_metrics) ON TABLE public.strategy_analytics TO anon;

-- The pre-migration body, verbatim from 20260428120919_strategy_analytics_series.sql
-- (name qualified as public.), exposure arm included.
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
    WHEN 'exposure'     THEN ARRAY['exposure_series', 'turnover_series']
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

DO $verify$
DECLARE
  v_fn regprocedure := to_regprocedure('public.fetch_strategy_lazy_metrics(uuid, text)');
  v_src text;
BEGIN
  IF NOT has_column_privilege('anon', 'public.strategies'::regclass, 'aum', 'SELECT') THEN
    RAISE EXCEPTION 'rollback 20261211120000 failed: anon cannot SELECT public.strategies.aum after the re-grant';
  END IF;

  IF NOT has_column_privilege('anon', 'public.strategy_analytics'::regclass, 'trade_metrics', 'SELECT')
     OR NOT has_column_privilege('anon', 'public.strategy_analytics'::regclass, 'volume_metrics', 'SELECT')
     OR NOT has_column_privilege('anon', 'public.strategy_analytics'::regclass, 'exposure_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'rollback 20261211120000 failed: anon cannot SELECT one of public.strategy_analytics.trade_metrics, volume_metrics, exposure_metrics after the re-grant';
  END IF;

  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'rollback 20261211120000 failed: public.fetch_strategy_lazy_metrics(uuid, text) does not exist after the re-create';
  END IF;

  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_fn;
  IF position('exposure_series' IN v_src) = 0 OR position('turnover_series' IN v_src) = 0 THEN
    RAISE EXCEPTION 'rollback 20261211120000 failed: public.fetch_strategy_lazy_metrics does not name the exposure series kinds after the re-create';
  END IF;
END
$verify$;

COMMIT;
