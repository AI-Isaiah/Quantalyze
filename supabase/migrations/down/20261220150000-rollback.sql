-- ============================================================================
-- ROLLBACK for 20261220150000_authenticated_dollar_columns_revoke.sql
-- Phase 297 DOLLARREAD, PR-3 (plan 14).
-- ============================================================================
-- Manual, off the auto-apply path. Restores what the migration took away, and nothing
-- else: table-level SELECT for `authenticated` on public.strategies and
-- public.strategy_analytics. It first removes the column-level SELECT grants the migration
-- derived, so the two tables end in the shape they had before the migration: a table-level
-- SELECT and no column-level SELECT for `authenticated` (read on PROD 2026-12-20, both
-- table grants made by the postgres role, which owns the tables and runs the migrations;
-- no PUBLIC SELECT grant and no column-level SELECT grant to `authenticated`).
-- Every other privilege, every anon and service_role grant, every RLS policy and
-- public.read_strategy_dollar_figures are not touched.
--
-- ⛔ APPLYING THIS FILE REOPENS THE SIGNED-IN READ of the four dollar-valued columns
-- (public.strategies.aum and public.strategy_analytics.trade_metrics, volume_metrics,
-- exposure_metrics) TO EVERY SIGNED-IN USER. Row-level security never restricts columns and
-- sign-up is public, so any account, neither owner nor allocator, can read them for a
-- published strategy straight from the API (194 D-22, 194 D-12). It also restores the
-- table-level grant, so every column a later migration adds becomes signed-in readable
-- without a decision. Run it only to undo the migration deliberately, and re-apply the
-- migration afterwards.
--
-- Safe for the readers. PR-2 moved every signed-in reader onto
-- public.read_strategy_dollar_figures, which works under either grant shape, so rolling
-- back needs no reader change and re-applying the migration later needs none either.
--
-- ⛔ DO NOT apply PR-1's rollback (supabase/migrations/down/20261220120000-rollback.sql)
-- while 20261220150000 is live. It drops the gated read, and with authenticated's column
-- grants gone the owner and the approved allocator would have no path to their figures.
-- This file does not touch the gated read.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations. To re-apply the migration after running this
-- rollback, delete that ledger row in the same change (or
-- `supabase migration repair --status reverted 20261220150000` against the intended
-- database). On a lane that has no ledger, re-run the migration file itself: it is
-- re-runnable by construction (it derives the column list from the catalogue, and its
-- self-check compares before and after).
--
-- ⛔ WHICH DATABASE? Run the marker query FIRST, every time, before this file or any
-- `--linked` command. `current_database()` is `postgres` on both projects and proves
-- nothing:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
-- A NULL answer means the marker was lost: re-set it, do not proceed on a guess.
--
-- The whole file is one transaction, so a failed check changes nothing. The closing DO
-- block raises unless authenticated holds table-level SELECT on both tables (so it reads
-- all four columns again) and holds no column-level SELECT grant of its own.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- A table-level REVOKE also removes the column-level SELECT grants made by the same grantor,
-- which is where the migration's derived list lives. Then the table-level grant is restored.
REVOKE SELECT ON TABLE public.strategies FROM authenticated;
REVOKE SELECT ON TABLE public.strategy_analytics FROM authenticated;
GRANT SELECT ON TABLE public.strategies TO authenticated;
GRANT SELECT ON TABLE public.strategy_analytics TO authenticated;

DO $verify$
BEGIN
  IF NOT has_table_privilege('authenticated', 'public.strategies'::regclass, 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.strategy_analytics'::regclass, 'SELECT') THEN
    RAISE EXCEPTION 'rollback 20261220150000 failed: authenticated does not hold table-level SELECT on public.strategies and public.strategy_analytics after the re-grant';
  END IF;

  IF NOT has_column_privilege('authenticated', 'public.strategies'::regclass, 'aum', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.strategy_analytics'::regclass, 'trade_metrics', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.strategy_analytics'::regclass, 'volume_metrics', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.strategy_analytics'::regclass, 'exposure_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'rollback 20261220150000 failed: authenticated cannot SELECT one of the four dollar-valued columns after the re-grant';
  END IF;

  -- The pre-migration shape carried no column-level SELECT for authenticated; a leftover
  -- column-level grant means the REVOKE above matched a different grantor.
  IF EXISTS (
    SELECT 1
      FROM pg_attribute a, aclexplode(a.attacl) x
     WHERE a.attrelid IN ('public.strategies'::regclass, 'public.strategy_analytics'::regclass)
       AND a.attnum > 0 AND NOT a.attisdropped
       AND x.privilege_type = 'SELECT'
       AND x.grantee = 'authenticated'::regrole
  ) THEN
    RAISE EXCEPTION 'rollback 20261220150000 failed: authenticated still holds a column-level SELECT grant on public.strategies or public.strategy_analytics; the REVOKE matched a different grantor, so find it with aclexplode(attacl)';
  END IF;
END
$verify$;

COMMIT;
