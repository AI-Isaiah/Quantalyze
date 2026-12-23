-- Migration: direct database access is limited to the rows and calls each role needs.
-- Phase 305 ACCESSLOCK, PR-1.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- What changes
-- ------------
-- A. public.position_snapshots is readable by the strategy's owner only, the rule its sibling
--    tables positions and trades already follow. anon loses every privilege on the table.
-- B. Four SECURITY DEFINER functions become service-role only:
--      transition_strategy_verification(uuid, text, jsonb)
--      increment_user_session_count(uuid, integer)
--      stamp_first_bridge_surfaced(uuid)
--      stamp_first_sync_success(uuid)
-- C. A function a migration creates in schema public is no longer granted to anon or
--    authenticated by default. The migration that adds a client-callable function must GRANT it.
-- D. anon and authenticated lose UPDATE on public.contact_requests: every write to an existing
--    request goes through a server route. authenticated INSERTs only the eight columns /api/intro
--    writes; status and the server-side columns take their defaults.
--
-- Callers, measured 2026-12-23 over src and analytics-service
-- -----------------------------------------------------------
--   position_snapshots: the analytics service only (service role). No page reads it.
--   transition_strategy_verification: process_key.py and long_fetch.py (service role).
--   increment_user_session_count: api/usage/session-start, on the admin client.
--   stamp_first_bridge_surfaced: lib/analytics/onboarding-funnel, on the admin client.
--   stamp_first_sync_success: job_worker.py (service role).
--   contact_requests UPDATE: api/intro, api/intro-response, api/admin/intro-request, each on the
--   admin client, and job_worker.py (service role).
--   contact_requests INSERT as a user: api/intro only, naming the eight columns granted below. A
--   column that route starts to write needs a grant in the same change.
--
-- C, precisely
-- ------------
-- The default grants on schema public that apply to a migration belong to role `postgres`, which
-- runs every migration. They granted each new function to anon and authenticated BY NAME, so the
-- usual `REVOKE ... FROM PUBLIC` in a migration did not take them away. PostgreSQL's own default,
-- EXECUTE to PUBLIC, is separate: it can only be changed for every schema at once, which would
-- also reach extensions, so it stays, and a migration must still REVOKE from PUBLIC. The gate
-- supabase/tests/test_direct_database_access.sql pins the list of SECURITY DEFINER functions the
-- client roles may call, so one left open to them by accident fails CI. Existing functions keep
-- the grants they have: ALTER DEFAULT PRIVILEGES is not retroactive.
--
-- ⛔ A NON-MATCHING REVOKE IS A SILENT WARNING (measured 2026-09-12, migration 20260911130000), so
-- the statements and their proof live in one DO block that raises and aborts the apply.
-- ⛔ DELIBERATELY NO DATA-READING STEP: only the catalogue is read, so the schema-only shared TEST
-- database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261223010000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migrate$
DECLARE
  v_functions CONSTANT text[] := ARRAY[
    'public.transition_strategy_verification(uuid, text, jsonb)',
    'public.increment_user_session_count(uuid, integer)',
    'public.stamp_first_bridge_surfaced(uuid)',
    'public.stamp_first_sync_success(uuid)'
  ];
  -- What /api/intro inserts with the signed-in client.
  v_insertable CONSTANT text[] := ARRAY[
    'allocator_id', 'mandate_context', 'message', 'portfolio_snapshot',
    'replacement_for', 'snapshot_status', 'source', 'strategy_id'
  ];
  v_cols        text[];
  v_kept_before text[];
  v_kept_after  text[];
  v_bad         text;
BEGIN
  -- What must NOT move: the signed-in client still reads position_snapshots (its own rows) and
  -- still reads contact_requests; the service role keeps everything.
  SELECT array_agg(x ORDER BY x) INTO v_kept_before
    FROM (
      SELECT r.role || '/' || t.tab || '/' || p.verb AS x
        FROM unnest(ARRAY['authenticated', 'service_role']) AS r(role)
        CROSS JOIN unnest(ARRAY['public.position_snapshots', 'public.contact_requests']) AS t(tab)
        CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(verb)
       WHERE has_table_privilege(r.role, t.tab, p.verb)
         AND NOT (r.role = 'authenticated' AND t.tab = 'public.contact_requests' AND p.verb IN ('INSERT', 'UPDATE'))
    ) s;

  -- A. position_snapshots: the owner only.
  ALTER POLICY position_snapshots_read ON public.position_snapshots
    TO authenticated
    USING (
      EXISTS (
        SELECT 1 FROM public.strategies s
         WHERE s.id = position_snapshots.strategy_id
           AND s.user_id = (SELECT auth.uid())
      )
    );
  COMMENT ON POLICY position_snapshots_read ON public.position_snapshots IS
    'The strategy''s owner reads its daily position snapshots, and nobody else does through the API. The analytics service writes and reads them with the service role. Phase 305.';
  REVOKE ALL ON TABLE public.position_snapshots FROM anon;

  -- B. The four functions: service role only.
  REVOKE ALL ON FUNCTION public.transition_strategy_verification(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.increment_user_session_count(uuid, integer) FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.stamp_first_bridge_surfaced(uuid) FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.stamp_first_sync_success(uuid) FROM PUBLIC, anon, authenticated;

  -- C. New functions are not granted to the client roles by default.
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

  -- D. contact_requests: no direct UPDATE by a client role, and a signed-in INSERT names only the
  -- columns the intro route writes. The table-level INSERT must go first: under it a column grant
  -- limits nothing.
  REVOKE UPDATE ON TABLE public.contact_requests FROM anon, authenticated;
  REVOKE INSERT ON TABLE public.contact_requests FROM authenticated;
  GRANT INSERT (allocator_id, strategy_id, message, source, replacement_for, mandate_context,
                portfolio_snapshot, snapshot_status)
    ON TABLE public.contact_requests TO authenticated;

  -- Proof. The has_*_privilege functions count PUBLIC grants and role inheritance.
  SELECT string_agg(r.role || ' on ' || f.sig, ', ') INTO v_bad
    FROM unnest(ARRAY['anon', 'authenticated']) AS r(role)
    CROSS JOIN unnest(v_functions) AS f(sig)
   WHERE has_function_privilege(r.role, f.sig, 'EXECUTE');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'migration 20261223010000 failed: EXECUTE survived the REVOKE (%). Look for another grantor with aclexplode(proacl)', v_bad;
  END IF;

  SELECT string_agg(f.sig, ', ') INTO v_bad
    FROM unnest(v_functions) AS f(sig)
   WHERE NOT has_function_privilege('service_role', f.sig, 'EXECUTE');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'migration 20261223010000 failed: service_role cannot EXECUTE %', v_bad;
  END IF;

  IF has_table_privilege('anon', 'public.position_snapshots', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR has_any_column_privilege('anon', 'public.position_snapshots', 'SELECT, INSERT, UPDATE, REFERENCES') THEN
    RAISE EXCEPTION 'migration 20261223010000 failed: anon still holds a privilege on public.position_snapshots';
  END IF;

  IF has_any_column_privilege('anon', 'public.contact_requests', 'UPDATE')
     OR has_any_column_privilege('authenticated', 'public.contact_requests', 'UPDATE') THEN
    RAISE EXCEPTION 'migration 20261223010000 failed: a client role can still UPDATE public.contact_requests';
  END IF;

  SELECT array_agg(a.attname::text ORDER BY a.attname::text COLLATE "C") INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = 'public.contact_requests'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT');
  IF v_cols IS DISTINCT FROM v_insertable THEN
    RAISE EXCEPTION 'migration 20261223010000 failed: authenticated can INSERT % on public.contact_requests, expected %', v_cols, v_insertable;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_default_acl d
      CROSS JOIN LATERAL aclexplode(d.defaclacl) a
     WHERE d.defaclrole = 'postgres'::regrole
       AND d.defaclnamespace = 'public'::regnamespace
       AND d.defaclobjtype = 'f'
       AND a.grantee IN ('anon'::regrole, 'authenticated'::regrole)
  ) THEN
    RAISE EXCEPTION 'migration 20261223010000 failed: new functions in schema public are still granted to a client role by default';
  END IF;

  SELECT array_agg(x ORDER BY x) INTO v_kept_after
    FROM (
      SELECT r.role || '/' || t.tab || '/' || p.verb AS x
        FROM unnest(ARRAY['authenticated', 'service_role']) AS r(role)
        CROSS JOIN unnest(ARRAY['public.position_snapshots', 'public.contact_requests']) AS t(tab)
        CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(verb)
       WHERE has_table_privilege(r.role, t.tab, p.verb)
    ) s;
  IF v_kept_after IS DISTINCT FROM v_kept_before THEN
    RAISE EXCEPTION 'migration 20261223010000 failed: a table privilege outside this change moved (before: %, after: %)', v_kept_before, v_kept_after;
  END IF;
END
$migrate$;

COMMIT;
