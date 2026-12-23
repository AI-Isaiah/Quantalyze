-- Migration: client roles read only the strategy and intro request columns the app shows them.
-- Phase 305 ACCESSLOCK, follow-up to PR-2.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- ⛔ ORDER. Merge only once the release that carries 20261223030000 is DEPLOYED. The version before
-- it selects these columns with the visitor's client, and would be answered 42501.
--
-- A. public.strategies: anon keeps the columns of STRATEGY_PUBLIC_COLUMNS plus user_id, which row
--    policies read as the caller. The owner's pages read review_note as authenticated, so that role
--    keeps its grants: a column grant cannot tell an owner from another signed-in user.
-- B. public.contact_requests: neither client role selects admin_note. The admin pages read it with
--    the service role. Every other column stays readable, and row policies are unchanged.
--    A column added to contact_requests later needs its own GRANT SELECT.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP in the self-check: only the catalogue is read, so the
-- schema-only shared TEST database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261224040000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $grants$
DECLARE
  r      record;
  v_cols text;
BEGIN
  -- A column REVOKE under a table-level grant does nothing, so SELECT goes from the table and every
  -- other column the role could read comes back. The list is read from the catalogue.
  FOR r IN
    SELECT * FROM (VALUES
      ('public.strategies'::regclass, 'anon',
       ARRAY['review_note', 'wizard_session_id', 'public_contact_email', 'tenant_id', 'partner_tag', 'fingerprint']),
      ('public.contact_requests'::regclass, 'anon', ARRAY['admin_note']),
      ('public.contact_requests'::regclass, 'authenticated', ARRAY['admin_note'])
    ) AS v(tbl, role_name, hidden)
  LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
      FROM pg_attribute a
     WHERE a.attrelid = r.tbl AND a.attnum > 0 AND NOT a.attisdropped
       AND a.attname <> ALL (r.hidden)
       AND has_column_privilege(r.role_name, a.attrelid, a.attnum, 'SELECT');
    EXECUTE format('REVOKE SELECT ON TABLE %s FROM %I', r.tbl, r.role_name);
    IF v_cols IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON TABLE %s TO %I', v_cols, r.tbl, r.role_name);
    END IF;
  END LOOP;
END
$grants$;

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO v_bad
    FROM pg_attribute a
   WHERE a.attrelid = 'public.strategies'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND a.attname IN ('review_note', 'wizard_session_id', 'public_contact_email', 'tenant_id', 'partner_tag', 'fingerprint')
     AND has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'migration 20261224040000 failed: anon can still SELECT public.strategies (%)', v_bad;
  END IF;

  IF has_column_privilege('anon', 'public.contact_requests', 'admin_note', 'SELECT')
     OR has_column_privilege('authenticated', 'public.contact_requests', 'admin_note', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224040000 failed: a client role can still SELECT contact_requests.admin_note';
  END IF;
  IF NOT has_column_privilege('anon', 'public.strategies', 'user_id', 'SELECT')
     OR NOT has_column_privilege('anon', 'public.contact_requests', 'id', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.contact_requests', 'founder_notes', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224040000 failed: a client role lost a column the app or a row policy reads';
  END IF;
END
$verify$;

COMMIT;
