-- Rollback for 20261224056010_reviewed_strategy_columns_locked.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the wider access that was in force before.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER guard_reviewed_strategy_columns_trigger ON public.strategies;
DROP FUNCTION public.guard_reviewed_strategy_columns();
GRANT INSERT, UPDATE, DELETE ON TABLE public.strategy_keys TO authenticated;

COMMIT;
