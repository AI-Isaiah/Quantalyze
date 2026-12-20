-- ============================================================================
-- ROLLBACK for 20261220120000_read_strategy_dollar_figures.sql
-- Phase 297 DOLLARREAD, PR-1 (plan 02, requirement DOLLAR-01).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs this
-- file unless a person does, after the marker query below has named the database.
--
-- WHAT IT UNDOES. It drops public.read_strategy_dollar_figures(uuid[]), the one gated
-- batch read of a strategy's four dollar-valued figures (strategies.aum and
-- strategy_analytics.trade_metrics, volume_metrics, exposure_metrics). It touches no
-- table, no policy and no grant on either table, because the migration changed none.
--
-- ⛔ WHAT ROLLING BACK COSTS. The readers that PR-2 moves onto the function call it for
-- the owner's and the allocator's dollar figures. With the function gone those pages
-- lose the figures they show to the users the rule admits.
--
-- ⛔ ORDER AFTER PR-3. Once PR-3 (the grant narrowing) has shipped, this file ALONE must
-- NOT be applied. PR-3 takes the four columns away from `authenticated`, so the function
-- is then the ONLY path that carries them, and dropping it alone leaves the four figures
-- unreadable to EVERY signed-in user, owners and allocators included. Apply PR-3's
-- rollback FIRST (it hands the columns back), then this one.
--
-- Before PR-3 the grant has not moved, so any signed-in user can still read the four
-- columns directly and dropping the function removes only the gated path.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still records
-- version 20261220120000 as applied while the function no longer exists, and
-- `supabase db push` will NOT re-apply the migration. To re-apply it, delete that ledger
-- row in the same change that re-applies it (or mark it reverted with
-- `supabase migration repair --status reverted 20261220120000` against the intended
-- database). The migration itself is a plain CREATE FUNCTION, so on a lane with no
-- ledger, re-running the migration file after this rollback restores the function.
--
-- ⛔ WHICH DATABASE? Run the marker query FIRST, every time, before this file or any
-- `--linked` command. This checkout's Supabase CLI is linked to PRODUCTION, and
-- `current_database()` is `postgres` on both projects and proves nothing:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
-- A NULL answer means the marker was lost: re-set it, do not proceed on a guess.
--
-- The closing DO block raises unless the function is gone. The whole file is one
-- transaction, so a failed check changes nothing.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP FUNCTION public.read_strategy_dollar_figures(uuid[]);

DO $verify$
BEGIN
  IF to_regprocedure('public.read_strategy_dollar_figures(uuid[])') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback 20261220120000 failed: public.read_strategy_dollar_figures(uuid[]) still exists after the DROP';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.proname = 'read_strategy_dollar_figures'
                AND p.pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'rollback 20261220120000 failed: another overload of public.read_strategy_dollar_figures survives the DROP';
  END IF;
  RAISE NOTICE 'rollback 20261220120000: read_strategy_dollar_figures dropped.';
END
$verify$;

COMMIT;
