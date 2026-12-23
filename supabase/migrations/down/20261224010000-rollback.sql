-- Rollback for 20261224010000_bridge_outcomes_stay_valid_and_owned.sql (Phase 309 FLOWCARRY, PR D).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the CHECKs and the wider
-- client grants that were in force before.
-- ⚠️ The old CHECKs refuse rows the new ones admit (an outcome whose only decision was deleted, an
-- outcome dated more than a year ago). They come back NOT VALID, so the rollback applies over such
-- rows and still refuses new ones; an update of such a row then raises 23514, as it did before.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.bridge_outcomes
  DROP CONSTRAINT bridge_outcomes_kind_allocated,
  DROP CONSTRAINT bridge_outcomes_kind_rejected,
  DROP CONSTRAINT bridge_outcomes_allocated_at_check,
  ADD CONSTRAINT bridge_outcomes_kind_allocated CHECK (
    kind <> 'allocated'
    OR (percent_allocated IS NOT NULL AND allocated_at IS NOT NULL AND rejection_reason IS NULL
        AND (strategy_id IS NOT NULL OR match_decision_id IS NOT NULL))
  ) NOT VALID,
  ADD CONSTRAINT bridge_outcomes_kind_rejected CHECK (
    kind <> 'rejected'
    OR (rejection_reason IS NOT NULL AND percent_allocated IS NULL AND allocated_at IS NULL
        AND (strategy_id IS NOT NULL OR match_decision_id IS NOT NULL))
  ) NOT VALID,
  ADD CONSTRAINT bridge_outcomes_allocated_at_check CHECK (
    allocated_at IS NULL
    OR (allocated_at <= CURRENT_DATE AND allocated_at >= CURRENT_DATE - INTERVAL '365 days')
  ) NOT VALID;

REVOKE INSERT, UPDATE ON TABLE public.bridge_outcomes FROM authenticated;
GRANT INSERT, UPDATE ON TABLE public.bridge_outcomes TO anon, authenticated;

COMMIT;
