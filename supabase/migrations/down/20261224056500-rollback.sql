-- Rollback of 20261224056500_outcome_batch_rescores_and_fills_windows.sql. MANUAL, off the apply path.
-- Restores compute_bridge_outcome_deltas() as 20261102120000 defined it: no rescore is queued and the
-- 90- and 180-day windows of strategy and voluntary-add outcomes stop filling. Values already
-- measured and jobs already queued stay.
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
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE)
      AND (
        bo.match_decision_id IS NULL
        OR (md.original_strategy_id IS NOT NULL AND md.original_holding_ref IS NULL)
      )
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
      delta_30d           = COALESCE(c.d30,      bo.delta_30d),
      delta_90d           = COALESCE(c.d90,      bo.delta_90d),
      delta_180d          = COALESCE(c.d180,     bo.delta_180d),
      estimated_delta_bps = COALESCE(c.est_bps,  bo.estimated_delta_bps),
      estimated_days      = COALESCE(c.est_days, bo.estimated_days),
      needs_recompute     = FALSE,
      deltas_computed_at  = v_started
    FROM strategy_computed c
    WHERE bo.id = c.id
      AND bo.kind = 'allocated'
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE)
    RETURNING bo.id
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
      -- bridge_outcomes_allocated_at_check admits only allocated_at inside
      -- [CURRENT_DATE - 365 days, CURRENT_DATE] and PostgreSQL re-checks it on EVERY
      -- UPDATE of a row, so touching a row aged past the window raises 23514 and
      -- aborts this whole statement for every allocator. Such a row is not a candidate.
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
    RETURNING bo.id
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
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE)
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
      delta_30d           = COALESCE(c.d30,      bo.delta_30d),
      delta_90d           = COALESCE(c.d90,      bo.delta_90d),
      delta_180d          = COALESCE(c.d180,     bo.delta_180d),
      estimated_delta_bps = COALESCE(c.est_bps,  bo.estimated_delta_bps),
      estimated_days      = COALESCE(c.est_days, bo.estimated_days),
      needs_recompute     = FALSE,
      deltas_computed_at  = v_started
    FROM voluntary_add_computed c
    WHERE bo.id = c.id
      AND bo.kind = 'allocated'
      AND (bo.delta_30d IS NULL OR bo.needs_recompute = TRUE)
    RETURNING bo.id
  )
  SELECT
    (SELECT COUNT(*)::INT FROM strategy_updated) +
    (SELECT COUNT(*)::INT FROM holding_updated) +
    (SELECT COUNT(*)::INT FROM voluntary_add_updated),
    (SELECT COUNT(*)::INT FROM holding_computed hc
      WHERE hc.d30 IS NULL AND hc.d90 IS NULL AND hc.d180 IS NULL)
  INTO v_updated, v_failed;

  RETURN QUERY SELECT v_updated, v_failed, v_started;
END;
$func$;

REVOKE ALL ON FUNCTION public.compute_bridge_outcome_deltas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_bridge_outcome_deltas() TO service_role;

COMMIT;
