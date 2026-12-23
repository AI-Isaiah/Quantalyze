-- Rollback for 20261223040000_clear_stored_credential_copies.sql (Phase 305 ACCESSLOCK, PR-2).
-- MANUAL ONLY: this directory is off the auto-apply path. Cleared copies are not restored; nothing
-- read them.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER strategies_clear_verification_credentials ON public.strategies;
DROP TRIGGER strategy_keys_clear_verification_credentials ON public.strategy_keys;
DROP FUNCTION public.clear_verification_credentials();
GRANT SELECT ON TABLE public.strategy_verifications TO anon, authenticated;

COMMIT;
