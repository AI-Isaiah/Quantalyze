-- Phase 294 KEYREMOVAL plan 03: the client ACL of `api_keys` as PROD holds it, for a gate that
-- needs a signed-in OWNER to act on its own row AND applies migrations that assert the ciphertext
-- stays unreadable.
--
-- WHY THIS FIXTURE EXISTS. Two lane orderings were measured and neither serves such a gate:
--   * 07-fixture-supabase-default-privileges.sql BEFORE 02-fixture-sanitize-tables.sql gives
--     api_keys the bootstrap defaults (ALL to anon and authenticated, table-level SELECT
--     included). 20260925120000 and 20260410225610 then refuse to apply: they assert that no
--     anon or authenticated SELECT survives on the credential columns.
--   * 07 AFTER 02 (every other gate's order) leaves api_keys with NO client grant, so a signed-in
--     owner cannot read or write its own row and a client arm dies on a bare
--     `permission denied for table api_keys` with no `TEST FAILED (...)` line.
-- PROD's actual ACL is neither: INSERT, UPDATE and DELETE at table level for anon and
-- authenticated (revoked later by 20260810120000, 20260823120000 and 20261221120000), and SELECT
-- for authenticated per COLUMN, ALL for service_role, on everything except the five ciphertext columns (migration
-- 20260410225608). This file reproduces exactly that, on the columns that exist when it runs.
--
-- ORDER IS LOAD-BEARING. Apply it AFTER 02/03/21 (the columns it lists must exist) and BEFORE
-- 20260810120000, whose positive self-check asserts INSERT, DELETE and column SELECT survive its
-- UPDATE revoke. A column a later migration adds carries no client grant here, as on PROD.
--
-- Stand-in, not schema: nothing here is asserted about; it only makes the ACL the real
-- migrations were written against.
GRANT INSERT, UPDATE, DELETE ON public.api_keys TO anon, authenticated;
GRANT ALL ON public.api_keys TO service_role;

DO $fixture$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum)
    INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = 'public.api_keys'::regclass
     AND a.attnum > 0
     AND NOT a.attisdropped
     AND a.attname NOT IN ('api_key_encrypted', 'api_secret_encrypted', 'passphrase_encrypted', 'dek_encrypted', 'nonce');
  EXECUTE format('GRANT SELECT (%s) ON public.api_keys TO authenticated', v_cols);
END
$fixture$;
