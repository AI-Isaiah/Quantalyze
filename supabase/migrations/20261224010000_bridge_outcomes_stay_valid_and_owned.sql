-- Migration: a recorded outcome survives its decision and its own age, and its owner writes only
-- the fields the outcome form sends. Phase 309 FLOWCARRY, PR D.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- What changes, all on public.bridge_outcomes
-- -------------------------------------------
-- A. An outcome with no strategy (the allocator removed or resized a holding) belongs to its
--    decision only. Deleting that decision runs the foreign key's ON DELETE SET NULL, which left
--    neither a strategy nor a decision, and the two kind CHECKs refused the delete (23514). The
--    sync trigger already records the deleted decision in former_match_decision_id, so the CHECKs
--    now accept that column as the third way to say what the outcome belongs to. A client cannot
--    set it: the trigger owns it. An outcome that belongs to nothing is still refused.
-- B. The 365-day limit on allocated_at was measured from TODAY, and PostgreSQL checks a row again
--    on every UPDATE. So an outcome became impossible to touch once its date was a year old: any
--    update of it, and the delete of its decision, raised 23514. The limit is now measured from
--    the day the outcome was recorded. A new outcome is limited exactly as before. POST
--    /api/bridge/outcome still measures from today, so a repeated POST with an old date is refused
--    there first (TODOS.md, 309-OUTCOME-EDIT-DATE-LIMIT).
--    compute_bridge_outcome_deltas keeps its own window and is not changed.
-- C. anon and authenticated lose the table-level INSERT and UPDATE. authenticated gets back the
--    nine columns POST /api/bridge/outcome sends. Until now an allocator could write its own
--    realized deltas and created_at, and could change original_holding_ref to pass the index that
--    stops a second outcome for one strategy.
-- D. Deltas measured for one strategy no longer stay on the row when its owner points it at another
--    strategy or decision: bridge_outcomes_set_updated_at clears them, as it already did for a new
--    date, size or kind. A deleted decision clears nothing: the measurement was real.
--
-- Writers, measured 2026-12-23 over src and analytics-service
-- -----------------------------------------------------------
--   POST /api/bridge/outcome, as the signed-in user: an upsert that names the nine columns below.
--     Its ON CONFLICT DO UPDATE sets every column it sends, so each needs INSERT and UPDATE. A
--     column that route starts to send needs a grant in the same change.
--   commit_scenario_batch, compute_bridge_outcome_deltas and the triggers: they run as the owner.
--   (reset_holding_bridge_outcomes_to_derived_basis is callable by the service role only.)
--
-- ⛔ A NON-MATCHING REVOKE IS A SILENT WARNING (measured 2026-09-12, migration 20260911130000), so
-- the grants are proven at the end and a miss aborts the apply.
-- ⛔ DELIBERATELY NO DATA-READING GUARD. Every row the old CHECKs admitted passes the new ones: A
-- only adds a way to pass, and a row is never recorded later than the last write that checked it
-- (unless a client moved its own created_at forward, which C ends; such a row aborts the apply).
--
-- VAC-04 ACKNOWLEDGEMENT. This migration changes ONE existing function body. The pragma is the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/bridge_outcomes_set_updated_at.sql <origin/main's copy>
-- derived LOCALLY from the committed snapshot. PROD's own body was read on 2026-12-23 and is that copy, line for line.
-- prod-body-ack: d8d819b9f9ed8fc461b10168e4f725df5a15305d00fa9abdae7090c911a893a9
--
-- Rollback: supabase/migrations/down/20261224010000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── A. what an outcome belongs to ────────────────────────────────────────────
ALTER TABLE public.bridge_outcomes
  DROP CONSTRAINT bridge_outcomes_kind_allocated,
  DROP CONSTRAINT bridge_outcomes_kind_rejected,
  ADD CONSTRAINT bridge_outcomes_kind_allocated CHECK (
    kind <> 'allocated'
    OR (percent_allocated IS NOT NULL AND allocated_at IS NOT NULL AND rejection_reason IS NULL
        AND (strategy_id IS NOT NULL OR match_decision_id IS NOT NULL OR former_match_decision_id IS NOT NULL))
  ),
  ADD CONSTRAINT bridge_outcomes_kind_rejected CHECK (
    kind <> 'rejected'
    OR (rejection_reason IS NOT NULL AND percent_allocated IS NULL AND allocated_at IS NULL
        AND (strategy_id IS NOT NULL OR match_decision_id IS NOT NULL OR former_match_decision_id IS NOT NULL))
  );

-- ── B. the date limit counts from the day of recording ───────────────────────
ALTER TABLE public.bridge_outcomes
  DROP CONSTRAINT bridge_outcomes_allocated_at_check,
  ADD CONSTRAINT bridge_outcomes_allocated_at_check CHECK (
    allocated_at IS NULL
    OR (allocated_at <= CURRENT_DATE
        AND allocated_at >= (created_at AT TIME ZONE 'UTC')::date - 365)
  );
COMMENT ON CONSTRAINT bridge_outcomes_allocated_at_check ON public.bridge_outcomes IS
  'Not in the future, and at most 365 days before the outcome was recorded. Counted from created_at and not from today, so a stored row never becomes invalid. Phase 309.';

-- ── C. what a client may write ───────────────────────────────────────────────
-- The table-level grant goes first: under it a column grant limits nothing.
REVOKE INSERT, UPDATE ON TABLE public.bridge_outcomes FROM anon, authenticated;
GRANT INSERT (allocator_id, strategy_id, match_decision_id, kind, percent_allocated, allocated_at,
              rejection_reason, note, needs_recompute),
      UPDATE (allocator_id, strategy_id, match_decision_id, kind, percent_allocated, allocated_at,
              rejection_reason, note, needs_recompute)
  ON TABLE public.bridge_outcomes TO authenticated;

-- ── D. measured deltas belong to what the row names ─────────────────────────
-- Re-based on the only earlier definition, 20260418060747_bridge_outcomes.sql.
CREATE OR REPLACE FUNCTION public.bridge_outcomes_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' AND (
       NEW.allocated_at       IS DISTINCT FROM OLD.allocated_at
       OR NEW.percent_allocated IS DISTINCT FROM OLD.percent_allocated
       OR NEW.kind              IS DISTINCT FROM OLD.kind
       OR NEW.strategy_id       IS DISTINCT FROM OLD.strategy_id
       OR (NEW.match_decision_id IS NOT NULL
           AND NEW.match_decision_id IS DISTINCT FROM OLD.match_decision_id)
     ) THEN
    NEW.needs_recompute       := TRUE;
    NEW.delta_30d             := NULL;
    NEW.delta_90d             := NULL;
    NEW.delta_180d            := NULL;
    NEW.estimated_delta_bps   := NULL;
    NEW.estimated_days        := NULL;
    NEW.deltas_computed_at    := NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
DECLARE
  v_expected CONSTANT text[] := ARRAY[
    'allocated_at', 'allocator_id', 'kind', 'match_decision_id', 'needs_recompute', 'note',
    'percent_allocated', 'rejection_reason', 'strategy_id'
  ];
  v_verb text;
  v_cols text[];
BEGIN
  FOREACH v_verb IN ARRAY ARRAY['INSERT', 'UPDATE'] LOOP
    SELECT array_agg(a.attname::text ORDER BY a.attname::text COLLATE "C") INTO v_cols
      FROM pg_attribute a
     WHERE a.attrelid = 'public.bridge_outcomes'::regclass AND a.attnum > 0 AND NOT a.attisdropped
       AND has_column_privilege('authenticated', a.attrelid, a.attnum, v_verb);
    IF v_cols IS DISTINCT FROM v_expected THEN
      RAISE EXCEPTION 'migration 20261224010000 failed: authenticated can % columns %, expected %', v_verb, v_cols, v_expected;
    END IF;
    IF has_any_column_privilege('anon', 'public.bridge_outcomes', v_verb) THEN
      RAISE EXCEPTION 'migration 20261224010000 failed: anon can still % public.bridge_outcomes', v_verb;
    END IF;
    IF NOT has_table_privilege('service_role', 'public.bridge_outcomes', v_verb) THEN
      RAISE EXCEPTION 'migration 20261224010000 failed: service_role lost % on public.bridge_outcomes', v_verb;
    END IF;
  END LOOP;
  IF NOT has_table_privilege('authenticated', 'public.bridge_outcomes', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224010000 failed: authenticated lost SELECT on public.bridge_outcomes';
  END IF;
END
$verify$;

COMMIT;
