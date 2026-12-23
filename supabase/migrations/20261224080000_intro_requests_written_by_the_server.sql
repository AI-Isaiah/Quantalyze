-- Migration: a new intro request is written by the server only.
-- Phase 305 ACCESSLOCK, follow-up to 20261223010000 (section D).
--
-- ⛔ PRECONDITION: the app version in which /api/intro inserts with the service role must be LIVE
-- on production before this file merges. An older version inserts as the signed-in user, and every
-- intro request would fail once this applies.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
--
-- What changes
-- ------------
-- anon and authenticated lose INSERT on public.contact_requests. /api/intro is the only way to
-- create a request, so its limits, audit entry and notices always apply. UPDATE went the same way
-- in 20261223010000. Both roles keep SELECT under contact_requests_read. The policy
-- contact_requests_insert stays as a second layer, should the grant ever come back.
--
-- Callers, measured 2026-12-23 over src, analytics-service, scripts and the function snapshots:
-- /api/intro, send_intro_with_decision (service role only) and the demo seed (service role).
--
-- ⛔ DELIBERATELY NO DATA-READING STEP: only the catalogue is read, so the schema-only shared TEST
-- database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261224080000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migrate$
BEGIN
  -- A table-level REVOKE also removes the column grants of 20261223010000.
  REVOKE INSERT ON TABLE public.contact_requests FROM anon, authenticated;

  -- Proof: the privilege functions count PUBLIC grants, role inheritance and column grants. A
  -- REVOKE that matches nothing is only a warning, so the result is checked and aborts the apply.
  IF has_any_column_privilege('anon', 'public.contact_requests', 'INSERT')
     OR has_any_column_privilege('authenticated', 'public.contact_requests', 'INSERT') THEN
    RAISE EXCEPTION 'migration 20261224080000 failed: a client role can still INSERT into public.contact_requests';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.contact_requests', 'INSERT')
     OR NOT has_any_column_privilege('authenticated', 'public.contact_requests', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224080000 failed: service_role lacks INSERT or authenticated lacks SELECT on public.contact_requests';
  END IF;
END
$migrate$;

COMMIT;
