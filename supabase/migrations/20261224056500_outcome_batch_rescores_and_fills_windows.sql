-- Migration: the nightly bridge-outcome batch refreshes match scores again, and the 90- and 180-day
-- results of strategy and voluntary-add outcomes fill. Phase 309 FLOWCARRY.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- One function is replaced, public.compute_bridge_outcome_deltas() (cron, 03:00Z, as postgres).
-- Re-based on its latest definition, 20261102120000_bridge_outcome_holding_branch_derived.sql.
--
-- 1. THE RESCORE. 20260419061003 made the batch enqueue one `rescore_allocator` job per allocator
--    whose outcome just landed. 20260421154030 re-defined the function without that step, and every
--    later definition inherited the loss, so a measured outcome reached the match scores only when
--    something else rescored the allocator. The step is back, for all three branches. It can not be
--    copied as it was: 20260515210300 has since closed enqueue_compute_job's allocator branch to
--    everybody but the allocator and service_role, and pg_cron is neither. The old step swallowed
--    that refusal as a NOTICE. This one calls _enqueue_compute_job_internal, as the owner.
-- 2. THE LATER WINDOWS. The strategy and voluntary_add branches took a row only while delta_30d was
--    NULL. The nightly run after day 30 fills it, so delta_90d and delta_180d were never measured.
--    The holding branch got its refill in Phase 176; the other two now have the same rule: picked
--    again while a matured window is NULL, written only when one fills, a stored delta kept. Not
--    refilled: an outcome whose decision was deleted, because the basis of its +30d is unknown.
--
-- Rows measured before this migration need no backfill: the refill picks them at the next run.
--
-- VAC-04 ACKNOWLEDGEMENT. This migration changes ONE existing function body. The pragma is the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/compute_bridge_outcome_deltas.sql <origin/main's copy>
-- PROD's own body was read on 2026-12-23 and is byte-equal to that copy (20261102120000).
-- prod-body-ack: 3279d3a554c9b32ed606d12aaabeeaa42d4d7ecfec6165f3259a6d914e22b24b
--
-- Rollback: supabase/migrations/down/20261224056500-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.compute_bridge_outcome_deltas()
RETURNS TABLE(updated_count INT, failed_count INT, batch_started_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $func$
DECLARE
  v_updated INT := 0;
  v_failed  INT := 0;
  v_started TIMESTAMPTZ := NOW();
  v_allocators UUID[];
  v_allocator  UUID;
BEGIN
  WITH
  -- ---------------- strategy branch (migration 073; fix round 1 adds the allocated_at window conjunct) ----------------
  strategy_candidates AS (
    SELECT
      bo.id,
      bo.allocated_at,
      sa.returns_series AS series
    FROM public.bridge_outcomes AS bo
    LEFT JOIN public.match_decisions md ON md.id = bo.match_decision_id
    JOIN public.strategy_analytics sa ON sa.strategy_id = bo.strategy_id
    WHERE bo.kind = 'allocated'
      AND bo.allocated_at IS NOT NULL
      AND bo.allocated_at >= (CURRENT_DATE - '365 days'::interval)
      -- Phase 309: a row whose +30d landed is picked again while its +90d or +180d is NULL
      -- and old enough, as the holding branch does.
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE
           OR (bo.delta_90d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '91 days'::interval))
           OR (bo.delta_180d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '181 days'::interval)))
      AND (
        bo.match_decision_id IS NULL
        OR (md.original_strategy_id IS NOT NULL AND md.original_holding_ref IS NULL)
      )
      -- An outcome whose decision was deleted lands in this branch, and nothing on the row says
      -- whether its stored +30d is the strategy's return or the account's. Its later windows stay NULL.
      AND (bo.former_match_decision_id IS NULL OR bo.delta_30d IS NULL OR bo.needs_recompute = TRUE)
  ),
  strategy_computed AS (
    SELECT
      c.id,
      public.extract_delta(c.series, c.allocated_at, 30)  AS d30,
      public.extract_delta(c.series, c.allocated_at, 90)  AS d90,
      public.extract_delta(c.series, c.allocated_at, 180) AS d180,
      est.bps  AS est_bps,
      est.days AS est_days
    FROM strategy_candidates c
    LEFT JOIN LATERAL public.extract_estimated(c.series, c.allocated_at) AS est ON TRUE
  ),
  strategy_updated AS (
    UPDATE public.bridge_outcomes AS bo
    SET
      -- A stored delta is kept unless needs_recompute asks for a new measurement.
      delta_30d           = CASE WHEN bo.needs_recompute THEN COALESCE(c.d30,  bo.delta_30d)  ELSE COALESCE(bo.delta_30d,  c.d30)  END,
      delta_90d           = CASE WHEN bo.needs_recompute THEN COALESCE(c.d90,  bo.delta_90d)  ELSE COALESCE(bo.delta_90d,  c.d90)  END,
      delta_180d          = CASE WHEN bo.needs_recompute THEN COALESCE(c.d180, bo.delta_180d) ELSE COALESCE(bo.delta_180d, c.d180) END,
      estimated_delta_bps = COALESCE(c.est_bps,  bo.estimated_delta_bps),
      estimated_days      = COALESCE(c.est_days, bo.estimated_days),
      needs_recompute     = FALSE,
      deltas_computed_at  = v_started
    FROM strategy_computed c
    WHERE bo.id = c.id
      AND bo.kind = 'allocated'
      -- A row picked again is written only when a window that was NULL fills.
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE
           OR (bo.delta_90d IS NULL AND c.d90 IS NOT NULL)
           OR (bo.delta_180d IS NULL AND c.d180 IS NOT NULL))
    RETURNING bo.id, bo.allocator_id, bo.delta_30d, bo.delta_90d, bo.delta_180d
  ),
  -- ---------------- holding branch (Phase 176 LEGACYRETIRE, D-03 / D-05) ----------------
  -- Measured PER ACCOUNT, not per symbol: the +30, +90 and +180 day outcome compounds
  -- the account's flow-neutral daily returns (allocator_equity_derived, kind
  -- equity_curve, payload.returns) over (allocated_at, allocated_at + N] through
  -- public.derived_account_return_over. A window the derived curve does not cover is
  -- NULL. The candidate set and the UPDATE are as migration 073 had them, plus the
  -- allocated_at window conjunct below, plus (fix round 1) a matured-window refill: a
  -- row whose +30d landed is picked again while its +90d or +180d is NULL and old enough.
  holding_candidates AS (
    SELECT
      bo.id,
      bo.allocator_id,
      bo.allocated_at,
      hp.symbol
    FROM public.bridge_outcomes bo
    JOIN public.match_decisions md ON md.id = bo.match_decision_id
    LEFT JOIN LATERAL public.parse_holding_ref(md.original_holding_ref) hp ON TRUE
    WHERE bo.kind = 'allocated'
      AND bo.allocated_at IS NOT NULL
      AND (
        bo.delta_30d IS NULL OR bo.needs_recompute = TRUE
        OR (bo.delta_90d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '91 days'::interval))
        OR (bo.delta_180d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '181 days'::interval))
      )
      AND md.original_strategy_id IS NULL
      AND md.original_holding_ref IS NOT NULL
      AND hp.symbol IS NOT NULL
      -- The batch stops at 365 days, in all three branches: +180d is long measured by then.
      -- (Until 20261224056000 the table's own check also raised 23514 on touching an older row.)
      AND bo.allocated_at >= (CURRENT_DATE - '365 days'::interval)
  ),
  holding_computed AS (
    SELECT
      hc.id,
      public.derived_account_return_over(hc.allocator_id, hc.allocated_at, 30)  AS d30,
      public.derived_account_return_over(hc.allocator_id, hc.allocated_at, 90)  AS d90,
      public.derived_account_return_over(hc.allocator_id, hc.allocated_at, 180) AS d180
    FROM holding_candidates hc
  ),
  holding_updated AS (
    UPDATE public.bridge_outcomes AS bo
    SET
      delta_30d          = CASE WHEN bo.needs_recompute THEN COALESCE(hc.d30,  bo.delta_30d)  ELSE COALESCE(bo.delta_30d,  hc.d30)  END,
      delta_90d          = CASE WHEN bo.needs_recompute THEN COALESCE(hc.d90,  bo.delta_90d)  ELSE COALESCE(bo.delta_90d,  hc.d90)  END,
      delta_180d         = CASE WHEN bo.needs_recompute THEN COALESCE(hc.d180, bo.delta_180d) ELSE COALESCE(bo.delta_180d, hc.d180) END,
      needs_recompute    = FALSE,
      deltas_computed_at = v_started
    FROM holding_computed hc
    WHERE bo.id = hc.id
      AND bo.kind = 'allocated'
      AND (
        bo.delta_30d IS NULL OR bo.needs_recompute = TRUE
        OR (bo.delta_90d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '91 days'::interval))
        OR (bo.delta_180d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '181 days'::interval))
      )
      -- A row whose three new deltas are all NULL measured nothing: it is not written,
      -- so it stays needs_recompute TRUE, and holding_failed below counts it.
      AND (hc.d30 IS NOT NULL OR hc.d90 IS NOT NULL OR hc.d180 IS NOT NULL)
      -- A stored delta is kept. A row picked again only because a matured window is still
      -- NULL is written (and counted, and stamped) only when a NULL window actually filled;
      -- a row with needs_recompute set is re-measured, new value first.
      AND (
        bo.needs_recompute = TRUE
        OR (bo.delta_30d  IS NULL AND hc.d30  IS NOT NULL)
        OR (bo.delta_90d  IS NULL AND hc.d90  IS NOT NULL)
        OR (bo.delta_180d IS NULL AND hc.d180 IS NOT NULL)
      )
    RETURNING bo.id, bo.allocator_id, bo.delta_30d, bo.delta_90d, bo.delta_180d
  ),
  -- ---------------- voluntary_add branch (NEW — Phase 10 / H2) ----------------
  -- voluntary_add rows: md.kind='voluntary_add', original_* both NULL,
  -- strategy_id (the suggested strategy) NOT NULL. Match against
  -- strategy_analytics.returns_series the same way the strategy branch does — but
  -- gate on md.kind='voluntary_add' to be unambiguous and avoid double-counting
  -- bridge_recommended rows that the strategy branch already covers. Fix round 1 adds the
  -- allocated_at window conjunct (see the holding branch for why).
  voluntary_add_candidates AS (
    SELECT
      bo.id,
      bo.allocated_at,
      sa.returns_series AS series
    FROM public.bridge_outcomes AS bo
    JOIN public.match_decisions md ON md.id = bo.match_decision_id
    JOIN public.strategy_analytics sa ON sa.strategy_id = bo.strategy_id
    WHERE bo.kind = 'allocated'
      AND bo.allocated_at IS NOT NULL
      AND bo.allocated_at >= (CURRENT_DATE - '365 days'::interval)
      -- Phase 309: a row whose +30d landed is picked again while its +90d or +180d is NULL
      -- and old enough, as the holding branch does.
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE
           OR (bo.delta_90d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '91 days'::interval))
           OR (bo.delta_180d IS NULL AND bo.allocated_at <= (CURRENT_DATE - '181 days'::interval)))
      AND md.kind = 'voluntary_add'
      AND md.strategy_id IS NOT NULL
      AND md.original_holding_ref IS NULL
      AND md.original_strategy_id IS NULL
  ),
  voluntary_add_computed AS (
    SELECT
      vc.id,
      public.extract_delta(vc.series, vc.allocated_at, 30)  AS d30,
      public.extract_delta(vc.series, vc.allocated_at, 90)  AS d90,
      public.extract_delta(vc.series, vc.allocated_at, 180) AS d180,
      est.bps  AS est_bps,
      est.days AS est_days
    FROM voluntary_add_candidates vc
    LEFT JOIN LATERAL public.extract_estimated(vc.series, vc.allocated_at) AS est ON TRUE
  ),
  voluntary_add_updated AS (
    UPDATE public.bridge_outcomes AS bo
    SET
      -- A stored delta is kept unless needs_recompute asks for a new measurement.
      delta_30d           = CASE WHEN bo.needs_recompute THEN COALESCE(c.d30,  bo.delta_30d)  ELSE COALESCE(bo.delta_30d,  c.d30)  END,
      delta_90d           = CASE WHEN bo.needs_recompute THEN COALESCE(c.d90,  bo.delta_90d)  ELSE COALESCE(bo.delta_90d,  c.d90)  END,
      delta_180d          = CASE WHEN bo.needs_recompute THEN COALESCE(c.d180, bo.delta_180d) ELSE COALESCE(bo.delta_180d, c.d180) END,
      estimated_delta_bps = COALESCE(c.est_bps,  bo.estimated_delta_bps),
      estimated_days      = COALESCE(c.est_days, bo.estimated_days),
      needs_recompute     = FALSE,
      deltas_computed_at  = v_started
    FROM voluntary_add_computed c
    WHERE bo.id = c.id
      AND bo.kind = 'allocated'
      -- A row picked again is written only when a window that was NULL fills.
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE
           OR (bo.delta_90d IS NULL AND c.d90 IS NOT NULL)
           OR (bo.delta_180d IS NULL AND c.d180 IS NOT NULL))
    RETURNING bo.id, bo.allocator_id, bo.delta_30d, bo.delta_90d, bo.delta_180d
  ),
  -- ---------------- whose match scores to refresh (Phase 309) ----------------
  -- An allocator with at least one window that went from NULL to a value in this run. `before_run`
  -- is the table as this statement found it: a data-modifying CTE's changes are not visible
  -- to the rest of its own statement.
  landed AS (
    SELECT u.allocator_id
    FROM (SELECT * FROM strategy_updated
          UNION ALL SELECT * FROM holding_updated
          UNION ALL SELECT * FROM voluntary_add_updated) AS u
    JOIN public.bridge_outcomes AS before_run ON before_run.id = u.id
    WHERE (before_run.delta_30d  IS NULL AND u.delta_30d  IS NOT NULL)
       OR (before_run.delta_90d  IS NULL AND u.delta_90d  IS NOT NULL)
       OR (before_run.delta_180d IS NULL AND u.delta_180d IS NOT NULL)
  )
  SELECT
    (SELECT COUNT(*)::INT FROM strategy_updated) +
    (SELECT COUNT(*)::INT FROM holding_updated) +
    (SELECT COUNT(*)::INT FROM voluntary_add_updated),
    (SELECT COUNT(*)::INT FROM holding_computed hc
      WHERE hc.d30 IS NULL AND hc.d90 IS NULL AND hc.d180 IS NULL),
    (SELECT array_agg(DISTINCT allocator_id) FROM landed)
  INTO v_updated, v_failed, v_allocators;

  -- One rescore per allocator. Through the INTERNAL function on purpose: the public
  -- enqueue_compute_job admits an allocator job only from that allocator or service_role,
  -- and pg_cron runs this as postgres with no JWT, so it would refuse every one (42501).
  -- A failed enqueue must not undo the measured outcomes, so it is reported and passed over.
  FOREACH v_allocator IN ARRAY COALESCE(v_allocators, '{}'::uuid[]) LOOP
    BEGIN
      PERFORM public._enqueue_compute_job_internal(
        NULL::uuid, NULL::uuid, 'rescore_allocator', NULL::text, '{}'::uuid[], NULL::text,
        NULL::jsonb, v_allocator, NULL::uuid, NULL::timestamptz);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'compute_bridge_outcome_deltas: a rescore_allocator enqueue failed (SQLSTATE %); the outcomes are stored, that allocator''s match scores are not refreshed', SQLSTATE;
    END;
  END LOOP;

  RETURN QUERY SELECT v_updated, v_failed, v_started;
END;
$func$;

COMMENT ON FUNCTION public.compute_bridge_outcome_deltas() IS
  'Daily batch: realized 30/90/180-day deltas for bridge_outcomes where kind = ''allocated'' and allocated_at is within 365 days. '
  'Strategy and voluntary_add rows read strategy_analytics.returns_series through extract_delta; holding rows compound the account''s '
  'flow-neutral derived returns through derived_account_return_over (Phase 176). A row stays a candidate while its +30d is NULL, '
  'needs_recompute is set, or a matured +90d or +180d is NULL; a stored delta is kept unless needs_recompute is set. '
  'A holding row whose three new deltas are all NULL is not written and is counted in failed_count. '
  'Each allocator with a window that landed in the run gets one rescore_allocator job (Phase 309).';

-- CREATE OR REPLACE keeps the ACL; it is stated again so it never depends on an earlier definer.
REVOKE ALL ON FUNCTION public.compute_bridge_outcome_deltas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_bridge_outcome_deltas() TO service_role;

-- ── self-verify: catalogue only, passes on an empty database ─────────────────
DO $verify$
DECLARE
  v_oid  oid := to_regprocedure('public.compute_bridge_outcome_deltas()');
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND p.prosecdef
                   AND 'search_path=public, pg_catalog' = ANY (p.proconfig)) THEN
    RAISE EXCEPTION 'Migration 20261224056500 failed: compute_bridge_outcome_deltas must be SECURITY DEFINER with search_path pinned to public, pg_catalog';
  END IF;
  IF to_regprocedure('public._enqueue_compute_job_internal(uuid,uuid,text,text,uuid[],text,jsonb,uuid,uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'Migration 20261224056500 failed: the ten-argument _enqueue_compute_job_internal does not exist, so no rescore could be queued';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_function_privilege(v_role, v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Migration 20261224056500 failed: anon or authenticated can EXECUTE compute_bridge_outcome_deltas';
    END IF;
  END LOOP;
END
$verify$;

COMMIT;
