-- ============================================================================
-- ROLLBACK for 20261207120000_prod_prober_dispatch.sql
-- Phase 280 PROBER, plan 03 (requirement OPSA-01, database half).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs
-- this file unless a person does, after the marker query in CLAUDE.md has named
-- the database.
--
-- WHAT IT UNDOES. It drops public.prod_prober_dispatch(), the owner-only function
-- that posts the Vault-held GitHub token to the prober workflow's dispatch
-- endpoint. It touches no table, no policy and no other function, because the
-- migration changed none.
--
-- CALLERS FIRST. Unschedule the `prod_prober_dispatch` cron job and re-capture
-- scripts/prod-prober/cron-manifest.json in the same session BEFORE running this
-- file, following the rollback section of
-- docs/runbooks/prod-prober-dispatch-go-live.md. A live job whose function has
-- vanished errors on every tick, and the manifest would still list a job that no
-- longer exists.
--
-- WHAT ROLLING BACK COSTS. Delivery reverts to GitHub's best-effort `schedule:`
-- trigger. The 10 h 25 m contact watchdog (prod_prober_cadence_check) is not
-- touched by this migration or by this file, so it keeps alarming on the gaps that
-- schedule produces.
--
-- THE TOKEN. This file does not touch the Vault. The founder revokes the token in
-- GitHub and deletes the Vault secret github_prober_dispatch_token through the
-- dashboard, never by a statement carrying its value.
--
-- THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still
-- records version 20261207120000 as applied while the function no longer exists.
-- `supabase db push` will therefore NOT re-apply the migration. To re-apply it,
-- delete that ledger row in the same change that re-applies it (or mark it
-- reverted with `supabase migration repair --status reverted 20261207120000`
-- against the intended database, after the marker query in CLAUDE.md names that
-- database). Until then VAC-08's ledger check reports the version as present,
-- which is true of the ledger and false of the function.
-- ============================================================================

BEGIN;

SET lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.prod_prober_dispatch();

-- Catalogue-only check: the function is gone.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE proname = 'prod_prober_dispatch'
                AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'Rollback 20261207120000: prod_prober_dispatch still exists after the DROP';
  END IF;
  RAISE NOTICE 'Rollback 20261207120000: prod_prober_dispatch dropped.';
END $$;

COMMIT;
