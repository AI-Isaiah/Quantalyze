-- ============================================================================
-- ROLLBACK for 20261224058900_drop_erased_strategy_write.sql
-- ============================================================================
-- Manual, off the auto-apply path. Removes the trigger and its function; no row is touched. After it, a worker job that
-- is still running when an account is erased can store that user's trades again.

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trades_drop_erased ON public.trades;
DROP FUNCTION IF EXISTS public.drop_erased_strategy_write();
COMMIT;
