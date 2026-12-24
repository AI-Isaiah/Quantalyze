-- Migration: the client roles read exactly the intro request columns that signed-in code reads.
-- Phase 305 ACCESSLOCK. Follows 20261224056900.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
--
-- public.contact_requests:
--   authenticated  SELECT on the seven columns listed below, nothing else. A grant belongs to a role
--                  and not to a person, so it is the same list for both parties of a request.
--   anon           no SELECT. No page or route reads this table without a session.
-- The admin pages, the routes and the worker read the other columns with the service role. Row
-- policies are unchanged. A column added later stays unreadable until a migration grants it.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP: only the catalogue is read, so the schema-only shared TEST
-- database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261224057100-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- A table-level REVOKE also removes the column-level grants of 20261224056900.
REVOKE SELECT ON TABLE public.contact_requests FROM anon, authenticated;
GRANT SELECT (id, allocator_id, strategy_id, message, status, created_at, founder_notes)
  ON TABLE public.contact_requests TO authenticated;

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(a.attname, ', ' ORDER BY a.attname) INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = 'public.contact_requests'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT');
  IF v_cols IS DISTINCT FROM 'allocator_id, created_at, founder_notes, id, message, status, strategy_id' THEN
    RAISE EXCEPTION 'migration 20261224057100 failed: authenticated reads these contact_requests columns: %', COALESCE(v_cols, 'none');
  END IF;
  IF has_any_column_privilege('anon', 'public.contact_requests', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224057100 failed: anon can still SELECT from contact_requests';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.contact_requests', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224057100 failed: service_role lost SELECT on contact_requests';
  END IF;
END
$verify$;

COMMIT;
