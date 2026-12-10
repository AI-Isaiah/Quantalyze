-- ============================================================================
-- ROLLBACK for 20261209150000_refresh_snapshot.sql
-- Phase 269 RECOMPUTE, plan 01 (requirement DEBT-10, the SQL half; founder ruling
-- 2026-12-09, "Side table").
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs
-- this file unless a person does, after the marker query in CLAUDE.md has named
-- the database.
--
-- WHAT IT UNDOES. It drops public.restore_refresh_snapshot(uuid, uuid) and
-- public.capture_refresh_snapshot(uuid, uuid), then the table
-- public.strategy_refresh_snapshots with its deny-all policy. It touches no other
-- table, policy or function, because the migration changed none: the restore only
-- ever wrote strategy_analytics and strategy_analytics_series rows, and nothing
-- here undoes a restore that already ran.
--
-- WHAT IT DROPS, AND WHY THAT IS SAFE. The table holds only derived, re-capturable
-- figures (a copy of four strategy_analytics columns and three series rows, at most
-- one row per strategy) and nothing else reads it. The next marked refresh captures
-- a fresh snapshot, so dropping the rows loses nothing that is not rebuilt.
--
-- CALLERS FIRST. Revert the worker changes of this phase (plans 03 and 04: the
-- capture call in hop 1 and the restore call after a final hop-2 failure) BEFORE
-- running this file, or in the same change.
--
-- WHAT ROLLING BACK COSTS. Once the functions are gone, the worker's capture call
-- fails, and every protected refresh's hop 1 fails TRANSIENT and retries until it
-- exhausts, so the refresh does not run. A hop-2 failure on a protected refresh
-- goes back to restoring only the publish state. No stored figure changes.
--
-- THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still
-- records version 20261209150000 as applied while the objects no longer exist.
-- `supabase db push` will therefore NOT re-apply the migration. To re-apply it,
-- delete that ledger row in the same change that re-applies it (or mark it
-- reverted with `supabase migration repair --status reverted 20261209150000`
-- against the intended database, after the marker query in CLAUDE.md names that
-- database). Until then VAC-08's ledger check reports the version as present,
-- which is true of the ledger and false of the objects.
-- ============================================================================

BEGIN;

SET lock_timeout = '3s';

-- Functions first, the table after: neither function is referenced by anything in
-- the database, and the table has no dependent object.
DROP FUNCTION IF EXISTS public.restore_refresh_snapshot(uuid, uuid);
DROP FUNCTION IF EXISTS public.capture_refresh_snapshot(uuid, uuid);
DROP TABLE IF EXISTS public.strategy_refresh_snapshots;

-- Catalogue-only check: both functions and the table are gone.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE proname IN ('capture_refresh_snapshot', 'restore_refresh_snapshot')
                AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'Rollback 20261209150000: a refresh snapshot function still exists after the DROP';
  END IF;
  IF to_regclass('public.strategy_refresh_snapshots') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback 20261209150000: strategy_refresh_snapshots still exists after the DROP';
  END IF;
  RAISE NOTICE 'Rollback 20261209150000: capture_refresh_snapshot, restore_refresh_snapshot and strategy_refresh_snapshots dropped.';
END $$;

COMMIT;
