-- Migration: internal columns are read by the server only, and two unused access rules go.
-- Phase 305 ACCESSLOCK (D-62, D-63, D-64).
--
-- ⛔ PRECONDITION: the app version that reads these columns on the server only must be LIVE on
-- production before this file merges. An older version selects them as the signed-in user and
-- would be answered 42501.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
--
-- A. strategies and strategy_analytics: anon and authenticated lose SELECT on eleven columns that
--    hold review, wizard, contact and job details. A column grant cannot tell the owner from
--    another signed-in user, so owners get theirs through the server, after an ownership check.
-- B. organization_invites: the UPDATE policy goes, and with it both roles' UPDATE privilege. It
--    did not limit which columns an answer may change. No step of the organisation screens works
--    today, so nothing in use depends on it.
-- C. verification_requests_legacy: the SELECT policy for public links goes, and anon's unused
--    write privileges. No screen reads this table; the status route uses the newer one.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP: only the catalogue is read, so the schema-only shared TEST
-- database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261224090000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- Both roles hold SELECT per column on these two tables, so a column REVOKE is enough. Under a
-- table-level grant it would do nothing, and the check below would abort.
REVOKE SELECT (review_note, wizard_session_id, public_contact_email, tenant_id, partner_tag, fingerprint)
  ON TABLE public.strategies FROM anon, authenticated;
REVOKE SELECT (computation_error, computation_error_job_id, computation_error_source, computation_warned, computing_started_at)
  ON TABLE public.strategy_analytics FROM anon, authenticated;

DROP POLICY IF EXISTS org_invites_update ON public.organization_invites;
REVOKE UPDATE ON TABLE public.organization_invites FROM anon, authenticated;

DROP POLICY IF EXISTS verification_requests_legacy_public_token_select ON public.verification_requests_legacy;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.verification_requests_legacy FROM anon;

DO $verify$
DECLARE
  v_bad text;
BEGIN
  -- Proof: the privilege functions count PUBLIC grants and role inheritance. A REVOKE that matches
  -- nothing is only a warning, so the result is checked and aborts the apply.
  SELECT string_agg(r.role || ': ' || a.attrelid::regclass || '.' || a.attname, ', ' ORDER BY r.role, a.attrelid, a.attnum) INTO v_bad
    FROM pg_attribute a
    CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r(role)
   WHERE a.attnum > 0 AND NOT a.attisdropped
     AND ((a.attrelid = 'public.strategies'::regclass
           AND a.attname IN ('review_note', 'wizard_session_id', 'public_contact_email', 'tenant_id', 'partner_tag', 'fingerprint'))
       OR (a.attrelid = 'public.strategy_analytics'::regclass
           AND a.attname IN ('computation_error', 'computation_error_job_id', 'computation_error_source', 'computation_warned', 'computing_started_at')))
     AND has_column_privilege(r.role, a.attrelid, a.attnum, 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'migration 20261224090000 failed: a client role can still read %', v_bad;
  END IF;
  IF NOT has_column_privilege('anon', 'public.strategies', 'user_id', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.strategies', 'api_key_id', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.strategy_analytics', 'data_quality_flags', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.strategies', 'review_note', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.strategy_analytics', 'computation_error', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224090000 failed: a role lost a column the app reads';
  END IF;
  IF has_any_column_privilege('anon', 'public.organization_invites', 'UPDATE')
     OR has_any_column_privilege('authenticated', 'public.organization_invites', 'UPDATE')
     OR has_any_column_privilege('anon', 'public.verification_requests_legacy', 'INSERT')
     OR has_any_column_privilege('anon', 'public.verification_requests_legacy', 'UPDATE')
     OR has_table_privilege('anon', 'public.verification_requests_legacy', 'DELETE') THEN
    RAISE EXCEPTION 'migration 20261224090000 failed: a client role keeps an unused write privilege on organization_invites or verification_requests_legacy';
  END IF;
END
$verify$;

COMMIT;
