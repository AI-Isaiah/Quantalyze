-- ============================================================================
-- Phase 265 CARRIEDMEDIUMS, plan 01: [225-VENUE-SERVER-NORMALISED-CHECK].
--
-- WHAT: adds the CHECK api_keys_venue_server_normal_form on public.api_keys, so the
-- database itself refuses a venue_server that is not in normal form (no ASCII upper-case
-- letter, no leading or trailing space, tab, CR or LF).
--
-- WHY: the account index api_keys_user_exchange_venue_account_uniq (20261126140500)
-- compares venue_server BYTE FOR BYTE through COALESCE(venue_server, ''). Every writer
-- normalises today (normalise_venue_server in analytics-service/services/account_identity.py,
-- normaliseVenueServer in src/lib/venue-identity.ts, and the SQL stamp
-- NULLIF(lower(btrim(p_venue_server, E' \t\r\n')), '')), and PROD held 0 non-normalised
-- servers of 11 when measured on 2026-12-06. A FUTURE writer that skipped the normaliser
-- would silently make 'SRV-A' and 'srv-a' two accounts. This CHECK is the backstop.
--
-- THIS REVERSES, ON PURPOSE, the sentence in the 20261123180000 header that the column
-- carries "NO normal-form CHECK". That sentence rested on lower() depending on the
-- database collation; the COLLATE "C" pin below removes that dependence.
--
-- THE EXPRESSION, in words: venue_server IS NULL, OR the value is blank (btrim of space,
-- tab, CR, LF leaves nothing), OR the value equals its own trimmed, lower-cased form.
--   * The CONTEXT literal is  venue_server IS NULL OR venue_server = lower(btrim(venue_server, E' \t\r\n')).
--     The extra blank leg makes this CHECK DISJOINT from blank values: api_keys_venue_server_valid
--     already refuses every blank value and must keep refusing it BY NAME (gate arms
--     6v-check-blank and 6v-check-ws assert that name). Without the leg, Postgres evaluates
--     CHECKs in name order and this one would refuse a blank value first. For every
--     non-blank value the two forms are the same test, and (this CHECK AND _valid) admits
--     exactly what (the CONTEXT form AND _valid) admits.
--
-- COLLATE "C": under "C", lower() folds ASCII letters only, so the CHECK does not depend on
-- the database collation (TEST and PROD report en_US.UTF-8 today; this migration must not
-- rely on that) and can never refuse a normaliser's output, because that output carries no
-- ASCII upper-case letter. THE COST, stated so nobody reads this as "refuses all
-- non-normal input": an upper-case NON-ASCII letter is ADMITTED. Broker servers are ASCII
-- (PROD: 0 non-ASCII of 11), so this CHECK enforces the ASCII normal form, not every
-- Unicode case fold.
--
-- NO DATA-READING DO GUARD. A validated ADD CONSTRAINT scans the existing rows itself and
-- refuses the apply on a violation, so no census runs here (scripts/lint-migration-data-dependence.mjs).
-- The verify block below reads pg_constraint only. If the TEST apply is ever refused, the
-- remedy is to REVERT THE MERGE. Never edit supabase-migrate.yml to get a deploy out
-- (CLAUDE.md).
--
-- Transaction style: NO explicit transaction statements (migration-reviewer invariant 14;
-- Supabase wraps each migration). SET LOCAL lock_timeout applies to that wrap.
--
-- Rollback (manual, off the auto-apply path): supabase/migrations/down/20261206120000-rollback.sql.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- Validated immediately (not NOT VALID): the scan over the existing rows is the validation.
ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_venue_server_normal_form
  CHECK (
    venue_server IS NULL
    OR btrim(venue_server, E' \t\r\n') = ''
    OR venue_server = lower(btrim(venue_server, E' \t\r\n') COLLATE "C")
  );

-- ───────────── verify — CATALOGUE ONLY, reads no row
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
     WHERE c.conrelid = 'public.api_keys'::regclass
       AND c.conname = 'api_keys_venue_server_normal_form'
       AND c.contype = 'c'
       AND c.convalidated
  ) THEN
    RAISE EXCEPTION 'Migration 20261206120000 verify failed: api_keys_venue_server_normal_form is missing from public.api_keys or is not validated.';
  END IF;
END
$verify$;
