-- ============================================================================
-- ROLLBACK for 20261206120000_api_keys_venue_server_normal_form.sql
-- Phase 265 CARRIEDMEDIUMS, plan 01 ([225-VENUE-SERVER-NORMALISED-CHECK]).
-- ============================================================================
-- Manual, off the auto-apply path. Run it as ONE transaction, so it either happens
-- whole or not at all (this file carries no transaction statements, like a migration):
--
--   psql --single-transaction -v ON_ERROR_STOP=1 -f <this file>
--
-- against the database the marker query in CLAUDE.md names. Run that query FIRST:
--
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
--
-- current_database() is `postgres` on BOTH projects and proves nothing; if the marker is
-- NULL, re-set it before running anything here. What this file undoes: it DROPs the CHECK
-- api_keys_venue_server_normal_form. It touches no row and no other constraint;
-- api_keys_venue_server_valid (blank and length) stays in place.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still records
-- version 20261206120000 as applied and `supabase db push` will not re-apply the
-- migration. To re-apply it, delete that ledger row in the same change (or mark it
-- reverted with `supabase migration repair --status reverted 20261206120000` against the
-- intended database, after the marker query above names that database).
--
-- The DO block before the change is a catalogue-only PRECONDITION and the DO block after
-- it is a catalogue-only verify. Neither reads a row.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ───────────── precondition — CATALOGUE ONLY, reads no row
DO $precondition$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
     WHERE c.conrelid = 'public.api_keys'::regclass
       AND c.conname = 'api_keys_venue_server_normal_form'
  ) THEN
    RAISE EXCEPTION 'Rollback 20261206120000 refused: api_keys_venue_server_normal_form is not present on public.api_keys, so this database does not carry 20261206120000 or the rollback already ran. Nothing was changed. Run the marker query in CLAUDE.md to see which database this is.';
  END IF;
END
$precondition$;

ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_venue_server_normal_form;

-- ───────────── verify — CATALOGUE ONLY, reads no row
DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_constraint c
     WHERE c.conrelid = 'public.api_keys'::regclass
       AND c.conname = 'api_keys_venue_server_normal_form'
  ) THEN
    RAISE EXCEPTION 'Rollback 20261206120000 verify failed: api_keys_venue_server_normal_form is still present on public.api_keys.';
  END IF;
END
$verify$;
