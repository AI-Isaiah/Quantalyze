-- Rollback for 20261224075000_approval_before_strategy_and_share.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the wider access that was in force before.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER strategy_shares_require_approved_caller ON public.strategy_shares;
DROP TRIGGER strategies_require_approved_caller ON public.strategies;
DROP FUNCTION public.require_approved_caller();

COMMIT;
