-- ============================================================================
-- ROLLBACK for 20261210120000_clear_compute_job_seed_hold.sql
-- Phase 273 SYNCFAULTS, plan 01 (founder rulings 2026-12-10).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs
-- this file unless a person does, after the marker query in CLAUDE.md has named
-- the database.
--
-- WHAT IT UNDOES. It drops public.clear_compute_job_seed_hold(uuid, uuid, bigint),
-- the claim-token-fenced remover of the seed-hold mark in compute_jobs.metadata.
-- It touches no table, no policy and no other function, because the migration
-- changed none. set_compute_job_seed_hold (20261128120000) is not touched.
--
-- CALLERS FIRST. Revert the caller (the analytics worker's run_sync_trades_job
-- clear call, plan 02 of this phase) BEFORE running this file. A worker whose
-- clear RPC has vanished logs the failed clear at ERROR and finishes, but marks
-- then never clear: every later run of that strategy re-reads from its oldest
-- mark until the 30-day `done` reaper or the 90-day failed reaper removes the
-- row, and on Bybit that can be the 420 s read deadline every run.
--
-- WHAT ROLLING BACK COSTS. No data changes: seed-hold marks stay on their job
-- rows (a key of compute_jobs.metadata) and age out with those reapers.
--
-- THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still
-- records version 20261210120000 as applied while the function no longer exists.
-- `supabase db push` will therefore NOT re-apply the migration. To re-apply it,
-- delete that ledger row in the same change that re-applies it (or mark it
-- reverted with `supabase migration repair --status reverted 20261210120000`
-- against the database the marker query in CLAUDE.md named). Until then VAC-08's
-- ledger check reports the version as present, which is true of the ledger and
-- false of the function.
-- ============================================================================

BEGIN;

SET lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.clear_compute_job_seed_hold(uuid, uuid, bigint);

-- Catalogue-only check: the function is gone.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE proname = 'clear_compute_job_seed_hold'
                AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'Rollback 20261210120000: clear_compute_job_seed_hold still exists after the DROP';
  END IF;
  RAISE NOTICE 'Rollback 20261210120000: clear_compute_job_seed_hold dropped.';
END $$;

COMMIT;
