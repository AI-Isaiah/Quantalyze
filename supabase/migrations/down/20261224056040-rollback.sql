-- Rollback for 20261224056040_approval_names_the_review_it_saw.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. Put back an app version that reads neither column first.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER stamp_strategy_review_version_trigger ON public.strategies;
DROP FUNCTION public.stamp_strategy_review_version();
ALTER TABLE public.strategies DROP COLUMN review_version, DROP COLUMN figures_inputs_changed_at;

COMMIT;
