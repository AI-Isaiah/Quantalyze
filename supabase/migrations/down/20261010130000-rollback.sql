-- ============================================================================
-- ROLLBACK for 20261010130000_strategy_analytics_trade_fetch_provenance.sql
-- Phase 167.1.2.2.2 TRADESYNC, plan 02 (SC-4, D-02, D-03, D-07, D-08).
-- ============================================================================
-- ⛔ ROLL THE READERS BACK FIRST. Code from plans 05 (the cron stamp), 09, 10, 11
-- and 22 reads or writes trades_fetched_at and series_provenance. Dropping a
-- column under a deployed reader makes a PostgREST select that names it fail the
-- WHOLE query (42703 / PGRST204), which would break the public list pages.
-- Revert and DEPLOY those readers before this runs.
--
-- Manual, off the auto-apply path. What it drops: the
-- strategy_analytics_series_provenance_is_object CHECK and the two columns
-- trades_fetched_at and series_provenance. What it CREATES first: the backup table
-- public.strategy_analytics_provenance_backup_20261010130000 (Phase 248 SQLGATES2).
--
-- ⚠️ DATA: the stored fetch instants and provenance range records are COPIED to
-- public.strategy_analytics_provenance_backup_20261010130000 before the columns are
-- dropped, and the copy is COUNTED: the script refuses, and drops nothing, when the
-- backup does not hold exactly the non-NULL values the table holds. Before this
-- change the values were simply lost with the columns. trades_fetched_at refills on
-- the next cron tick; series_provenance is runbook-written, so the copy is the only
-- record of it. The copy is the OPERATOR'S to restore from and to drop once the
-- restore or the re-apply is verified; nothing else reads or removes it. It is
-- created with plain CREATE TABLE (never IF NOT EXISTS), so a backup left behind by
-- an earlier rollback fails this run loudly instead of being silently reused. It
-- lands in the PostgREST-exposed `public` schema, so row-level security is enabled
-- and every privilege is revoked from PUBLIC, anon and authenticated in this same
-- transaction; only the owner and the service role (BYPASSRLS) can read it.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still
-- records version 20261010130000 as applied while the schema no longer carries
-- it. `supabase db push` will therefore NOT re-apply the migration. To re-apply
-- it, delete that ledger row in the same change that re-applies it (or mark it
-- reverted with `supabase migration repair --status reverted 20261010130000`
-- against the intended database, after the marker query in CLAUDE.md names that
-- database). Until then VAC-08's ledger check reports the version as present,
-- which is true of the ledger and false of the schema.
--
-- The DO block at the top is a catalogue-only PRECONDITION: it RAISEs, before any
-- DROP runs, unless both columns the migration added exist. Every DROP below is
-- IF EXISTS, so without it this file run against a database that never had
-- 20261010130000 would drop nothing and still report success.
--
-- The backup block sits between the precondition and the first DROP: it takes a
-- SHARE ROW EXCLUSIVE lock on strategy_analytics (readers continue, writers wait, and
-- the 3s lock_timeout above bounds the wait), so no write can land between the copy
-- and the DROP. The writers it holds off are the cron stamp of trades_fetched_at and
-- public.apply_okx_archive_rebuild (20261026120000), which writes series_provenance;
-- after this rollback that function fails at runtime, so roll it back too. The block
-- then creates and locks down the backup table, and a DO block counts the non-NULL
-- values of each column in the source and in the copy and RAISEs on any mismatch,
-- before any DROP.
--
-- The DO block at the end is catalogue-only: it RAISEs, and so aborts the whole
-- rollback, if either column or the constraint survives.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- ───────────── precondition — CATALOGUE ONLY, reads no row
DO $precondition$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(c, ', ') INTO v_missing
    FROM unnest(ARRAY['trades_fetched_at', 'series_provenance']) AS c
   WHERE NOT EXISTS (
     SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.strategy_analytics'::regclass
        AND attname = c
        AND NOT attisdropped
   );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback 20261010130000 refused: strategy_analytics lacks column(s) % that the migration adds, so this database does not carry 20261010130000. Nothing was dropped. Run the marker query in CLAUDE.md to see which database this is.', v_missing;
  END IF;
END
$precondition$;

-- ───────────── backup — COPY and COUNT the values before anything is dropped
LOCK TABLE public.strategy_analytics IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.strategy_analytics_provenance_backup_20261010130000 AS
  SELECT strategy_id, trades_fetched_at, series_provenance, now() AS backed_up_at
    FROM public.strategy_analytics
   WHERE series_provenance IS NOT NULL OR trades_fetched_at IS NOT NULL;

ALTER TABLE public.strategy_analytics_provenance_backup_20261010130000 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.strategy_analytics_provenance_backup_20261010130000 FROM PUBLIC, anon, authenticated;

DO $backup$
DECLARE
  v_src_s bigint;
  v_src_t bigint;
  v_bak_s bigint;
  v_bak_t bigint;
BEGIN
  SELECT count(series_provenance), count(trades_fetched_at) INTO v_src_s, v_src_t
    FROM public.strategy_analytics;
  SELECT count(series_provenance), count(trades_fetched_at) INTO v_bak_s, v_bak_t
    FROM public.strategy_analytics_provenance_backup_20261010130000;
  IF v_bak_s IS DISTINCT FROM v_src_s OR v_bak_t IS DISTINCT FROM v_src_t THEN
    RAISE EXCEPTION 'Rollback 20261010130000 refused: the backup holds % series_provenance / % trades_fetched_at value(s) but the table holds % / %. Nothing was dropped.', v_bak_s, v_bak_t, v_src_s, v_src_t;
  END IF;
  RAISE NOTICE 'Rollback 20261010130000: backed up % series_provenance value(s) and % trades_fetched_at value(s) to public.strategy_analytics_provenance_backup_20261010130000 before dropping them.', v_bak_s, v_bak_t;
END
$backup$;

ALTER TABLE public.strategy_analytics
  DROP CONSTRAINT IF EXISTS strategy_analytics_series_provenance_is_object;

ALTER TABLE public.strategy_analytics
  DROP COLUMN IF EXISTS trades_fetched_at,
  DROP COLUMN IF EXISTS series_provenance;

-- ───────────── verify — CATALOGUE ONLY
DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'public.strategy_analytics'::regclass
       AND attname IN ('trades_fetched_at', 'series_provenance')
       AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Rollback 20261010130000 failed: trades_fetched_at or series_provenance survives on strategy_analytics';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.strategy_analytics'::regclass
       AND conname = 'strategy_analytics_series_provenance_is_object'
  ) THEN
    RAISE EXCEPTION 'Rollback 20261010130000 failed: constraint strategy_analytics_series_provenance_is_object survives';
  END IF;

  RAISE NOTICE 'Rollback 20261010130000: both columns and the object CHECK are gone. The migration ledger row is left in place (see the header).';
END
$verify$;

COMMIT;
