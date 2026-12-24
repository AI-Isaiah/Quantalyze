-- Test: the client roles reach only the rows and functions they need when they talk to the database
-- directly (Phase 305 ACCESSLOCK, PR-1).
-- Guards migrations 20261223010000_tighten_direct_database_access.sql and
-- 20261224056600_intro_requests_written_by_the_server.sql (arm CR-INSERT).
--
-- WHY THIS FILE EXISTS. The pages and routes check who is asking, but the database API answers anon
-- and authenticated on its own terms: row-level security and grants are the only control there. This
-- gate re-reads that state on every run, so a later migration that widens it goes RED here.
--
-- THE SIXTEEN ARMS, in the order they run (the mutation runner reads the arm that raised FIRST):
--   FN-TRANSITION, FN-SESSION, FN-BRIDGE, FN-SYNC   four server-only functions are not callable by
--                 anon or authenticated.
--   FN-SVC        service_role still calls all four.
--   DEFAULT-FN    a function created now, with the house's REVOKE FROM PUBLIC, is callable by neither
--                 client role until something GRANTs it.
--   CENSUS-ANON, CENSUS-AUTH   every SECURITY DEFINER function a client role can call is on a list in
--                 this file. A new one fails until someone adds it here, which is the moment to check
--                 that it verifies its caller. Trigger functions are left out: they cannot be called.
--   PS-ANON       anon is refused position_snapshots at the grant layer.
--   PS-OTHER      a signed-in user who does not own the strategy reads none of its position rows,
--                 published or not.
--   PS-OWNER      the owner still reads them.
--   CR-UPDATE     the strategy's owner cannot UPDATE an intro request directly.
--   CR-INSERT     no client role can INSERT an intro request directly.
--   CR-KEEP       the owner still reads that request, and service_role still updates it.
--   CR-COLUMNS    authenticated reads exactly the listed columns of it, anon none (migration 20261224057100).
--   STORAGE-WRITE no policy lets a client write a file to any storage bucket (migration 20261224056030).
--
-- pgTAP is NOT installed (CLAUDE.md): plain PL/pgSQL with RAISE. One transaction, ending in ROLLBACK,
-- so nothing is left behind.
--
-- Usage: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_direct_database_access.sql
--
-- Every twin but STORAGE-WRITE's is a post-apply `sql` step: an edit of the migration would trip its own verification
-- block during the apply and the gate would never run. Schema: scripts/mutation-runner/GRAMMAR.md.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","supabase/migrations/20260405061912_rls_policies.sql","scripts/pg-lane/fixtures/13-fixture-csv-finalize-fold.sql","scripts/pg-lane/fixtures/50-fixture-direct-access-columns.sql","supabase/migrations/20260412094450_position_snapshots.sql","supabase/migrations/20260416125434_session_count_rpc.sql","supabase/migrations/20260426193121_first_api_key_added_trigger.sql","supabase/migrations/20260430055512_stamp_first_bridge_surfaced.sql","supabase/migrations/20260510172738_strategy_verifications_state_machine.sql","supabase/migrations/20261223010000_tighten_direct_database_access.sql","scripts/pg-lane/fixtures/56-fixture-storage-upload-policy.sql","supabase/migrations/20261224056030_no_client_upload_to_storage.sql","supabase/migrations/20261224056600_intro_requests_written_by_the_server.sql","supabase/migrations/20261224056900_intro_request_reads.sql","supabase/migrations/20261224057100_intro_request_columns.sql"]}

BEGIN;

DO $$
DECLARE
  -- The columns of an intro request that signed-in code reads. Both parties get the same list.
  c_request_columns CONSTANT text[] := ARRAY[
    'id', 'allocator_id', 'strategy_id', 'message', 'status', 'created_at', 'founder_notes'
  ];
  -- SECURITY DEFINER functions anon may call. Adding a name here is a decision that a signed-out
  -- visitor may run it with the owner's rights.
  c_anon CONSTANT text[] := ARRAY[
    'current_user_has_app_role(text[])',
    'fetch_strategy_lazy_metrics(uuid, text)',
    'get_published_trade_venues(uuid[])',
    'get_published_trust_signals(uuid[])',
    'is_org_admin(uuid)',
    'is_org_member(uuid)',
    'phase19_soak_status(timestamp with time zone)'
  ];
  -- The ones authenticated may call in addition.
  c_auth CONSTANT text[] := ARRAY[
    'commit_scenario_batch(uuid, jsonb, text, text, text)',
    'delete_allocator_api_key(uuid, boolean, text)',
    'delete_api_key_if_unreferenced(uuid)',
    'disconnect_allocator_api_key(uuid, text)',
    'finalize_csv_strategy_with_returns(uuid, uuid, text, text, jsonb, text)',
    'finalize_wizard_strategy(uuid, uuid, text, text, uuid, text[], text[], text[], text[], text, numeric, numeric, text)',
    'get_allocator_latest_batch_meta(uuid)',
    'get_allocator_recommendations(uuid)',
    'get_allocator_recompute_state()',
    'get_latest_portfolio_analytics_for_user(uuid)',
    'get_shared_scenario(text)',
    'get_user_compute_jobs(uuid, integer)',
    'get_verified_cohort_rank(double precision, double precision, double precision)',
    -- Answers only about the caller's own strategies (Phase 305 PR-2, the profiles read policy).
    'is_intro_requester_of_caller(uuid)',
    'log_audit_event(text, text, uuid, jsonb)',
    'read_strategy_dollar_figures(uuid[])',
    'reconnect_allocator_api_key(uuid)',
    'request_allocator_holdings_sync(uuid)',
    'set_departed_key_history_inclusion(uuid, text)',
    'set_wizard_composite_members(uuid, uuid, jsonb)',
    'update_allocator_mandates(numeric, text[], text[], numeric, text, numeric, numeric, text, text[], text[])'
  ];
  v_owner    uuid := gen_random_uuid();
  v_other    uuid := gen_random_uuid();
  v_strategy uuid;
  v_request  uuid;
  v_n        integer;
  v_bad      text;
  v_state    text;
  v_sqlstate text;
  v_msg      text;
BEGIN
  -- ===== ARM FN-TRANSITION - transition_strategy_verification is not callable by a client role =====
  -- WHY: the analytics service moves a verification through its states; no browser or signed-in client has a reason to.
  -- RED-UNDER: GRANT EXECUTE on the function TO authenticated on the live lane, after the migration's own
  --            verification block has passed.
  -- RED-UNDER-M: {"arm":"FN-TRANSITION","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.transition_strategy_verification(uuid, text, jsonb) TO authenticated"}]}
  IF has_function_privilege('anon', 'public.transition_strategy_verification(uuid, text, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.transition_strategy_verification(uuid, text, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (FN-TRANSITION): anon or authenticated can EXECUTE public.transition_strategy_verification(uuid, text, jsonb), only service_role may call it';
  END IF;

  -- ===== ARM FN-SESSION - increment_user_session_count is not callable by a client role =====
  -- WHY: the session-start route calls it on the admin client; no browser or signed-in client has a reason to.
  -- RED-UNDER: GRANT EXECUTE on the function TO anon on the live lane, after the migration's own
  --            verification block has passed.
  -- RED-UNDER-M: {"arm":"FN-SESSION","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.increment_user_session_count(uuid, integer) TO anon"}]}
  IF has_function_privilege('anon', 'public.increment_user_session_count(uuid, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.increment_user_session_count(uuid, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (FN-SESSION): anon or authenticated can EXECUTE public.increment_user_session_count(uuid, integer), only service_role may call it';
  END IF;

  -- ===== ARM FN-BRIDGE - stamp_first_bridge_surfaced is not callable by a client role =====
  -- WHY: the onboarding funnel calls it on the admin client; no browser or signed-in client has a reason to.
  -- RED-UNDER: GRANT EXECUTE on the function TO anon on the live lane, after the migration's own
  --            verification block has passed.
  -- RED-UNDER-M: {"arm":"FN-BRIDGE","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.stamp_first_bridge_surfaced(uuid) TO anon"}]}
  IF has_function_privilege('anon', 'public.stamp_first_bridge_surfaced(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.stamp_first_bridge_surfaced(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (FN-BRIDGE): anon or authenticated can EXECUTE public.stamp_first_bridge_surfaced(uuid), only service_role may call it';
  END IF;

  -- ===== ARM FN-SYNC - stamp_first_sync_success is not callable by a client role =====
  -- WHY: the analytics worker calls it; no browser or signed-in client has a reason to.
  -- RED-UNDER: GRANT EXECUTE on the function TO authenticated on the live lane, after the migration's own
  --            verification block has passed.
  -- RED-UNDER-M: {"arm":"FN-SYNC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.stamp_first_sync_success(uuid) TO authenticated"}]}
  IF has_function_privilege('anon', 'public.stamp_first_sync_success(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.stamp_first_sync_success(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (FN-SYNC): anon or authenticated can EXECUTE public.stamp_first_sync_success(uuid), only service_role may call it';
  END IF;

  -- ===== ARM FN-SVC - service_role still calls the four functions =====
  -- WHY: every real caller holds the service role, so losing it breaks verification and onboarding.
  -- RED-UNDER: REVOKE EXECUTE on one of the four FROM service_role.
  -- RED-UNDER-M: {"arm":"FN-SVC","apply":[{"kind":"sql","stmt":"REVOKE EXECUTE ON FUNCTION public.stamp_first_sync_success(uuid) FROM service_role"}]}
  IF NOT (has_function_privilege('service_role', 'public.transition_strategy_verification(uuid, text, jsonb)', 'EXECUTE')
      AND has_function_privilege('service_role', 'public.increment_user_session_count(uuid, integer)', 'EXECUTE')
      AND has_function_privilege('service_role', 'public.stamp_first_bridge_surfaced(uuid)', 'EXECUTE')
      AND has_function_privilege('service_role', 'public.stamp_first_sync_success(uuid)', 'EXECUTE')) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-SVC): service_role lost EXECUTE on one of the four server-only functions';
  END IF;

  -- ===== ARM DEFAULT-FN - a new function is not granted to a client role by default =====
  -- WHY: the default privileges granted each new function to anon and authenticated by name, so the
  -- usual REVOKE FROM PUBLIC did not close it. The probe is created the way a migration creates one.
  -- RED-UNDER: put the default grant back.
  -- RED-UNDER-M: {"arm":"DEFAULT-FN","apply":[{"kind":"sql","stmt":"ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated"}]}
  CREATE FUNCTION public.accesslock_default_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1';
  REVOKE ALL ON FUNCTION public.accesslock_default_probe() FROM PUBLIC;
  IF has_function_privilege('anon', 'public.accesslock_default_probe()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.accesslock_default_probe()', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (DEFAULT-FN): a newly created function in schema public is granted to a client role by default';
  END IF;
  DROP FUNCTION public.accesslock_default_probe();

  -- ===== ARM CENSUS-ANON - every definer function anon can call is on the list =====
  -- RED-UNDER: create a SECURITY DEFINER function and forget its REVOKE FROM PUBLIC.
  -- RED-UNDER-M: {"arm":"CENSUS-ANON","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.accesslock_unlisted() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public AS 'SELECT 1'"}]}
  SELECT string_agg(f.sig, ', ' ORDER BY f.sig) INTO v_bad
    FROM (SELECT p.proname || '(' || oidvectortypes(p.proargtypes) || ')' AS sig, p.oid
            FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
             AND p.prorettype <> 'trigger'::regtype) f
   WHERE has_function_privilege('anon', f.oid, 'EXECUTE') AND f.sig <> ALL (c_anon);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (CENSUS-ANON): anon can call SECURITY DEFINER function(s) not on this gate''s list: %. REVOKE EXECUTE from PUBLIC and anon, or, if a signed-out visitor needs it and it checks what it returns, add it to c_anon', v_bad;
  END IF;

  -- ===== ARM CENSUS-AUTH - every definer function authenticated can call is on the list =====
  -- RED-UNDER: create a SECURITY DEFINER function, revoke it from PUBLIC and grant it to
  --            authenticated without listing it. CENSUS-ANON stays green: anon has no grant.
  -- RED-UNDER-M: {"arm":"CENSUS-AUTH","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.accesslock_unlisted() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public AS 'SELECT 1'"},{"kind":"sql","stmt":"REVOKE ALL ON FUNCTION public.accesslock_unlisted() FROM PUBLIC"},{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.accesslock_unlisted() TO authenticated"}]}
  SELECT string_agg(f.sig, ', ' ORDER BY f.sig) INTO v_bad
    FROM (SELECT p.proname || '(' || oidvectortypes(p.proargtypes) || ')' AS sig, p.oid
            FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
             AND p.prorettype <> 'trigger'::regtype) f
   WHERE has_function_privilege('authenticated', f.oid, 'EXECUTE') AND f.sig <> ALL (c_anon || c_auth);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (CENSUS-AUTH): authenticated can call SECURITY DEFINER function(s) not on this gate''s list: %. REVOKE EXECUTE from authenticated, or, if a signed-in user needs it and it checks its caller, add it to c_auth', v_bad;
  END IF;

  -- ----- SEED (as the connecting role, which bypasses RLS) -----
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  SELECT u, '00000000-0000-0000-0000-000000000000', 'test-accesslock-' || u || '@quantalyze.test', now(), now()
    FROM unnest(ARRAY[v_owner, v_other]) AS u;
  INSERT INTO public.profiles (id, display_name, email, role)
  SELECT u, 'accesslock', 'test-accesslock-' || u || '@quantalyze.test', 'manager'
    FROM unnest(ARRAY[v_owner, v_other]) AS u
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.strategies (user_id, name, status, strategy_types, subtypes, markets, supported_exchanges)
  VALUES (v_owner, 'accesslock strategy', 'published', '{}', '{}', '{}', ARRAY['binance'])
  RETURNING id INTO v_strategy;
  INSERT INTO public.position_snapshots (strategy_id, snapshot_date, symbol, side, size_usd, exchange)
  VALUES (v_strategy, DATE '2026-01-02', 'BTCUSDT', 'long', 1, 'binance');
  INSERT INTO public.contact_requests (allocator_id, strategy_id)
  VALUES (v_other, v_strategy)
  RETURNING id INTO v_request;

  -- ===== ARM PS-ANON - anon is refused position_snapshots =====
  -- RED-UNDER: GRANT SELECT on the table back TO anon. The read is then answered with no rows
  --            instead of a refusal, and one policy edit away from answering with them.
  -- RED-UNDER-M: {"arm":"PS-ANON","apply":[{"kind":"sql","stmt":"GRANT SELECT ON TABLE public.position_snapshots TO anon"}]}
  PERFORM set_config('request.jwt.claims', NULL, true);
  v_state := NULL; v_sqlstate := NULL; v_msg := NULL;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM count(*) FROM public.position_snapshots WHERE strategy_id = v_strategy;
    v_state := 'permitted';
  EXCEPTION WHEN OTHERS THEN
    v_state := 'denied'; v_sqlstate := SQLSTATE; v_msg := SQLERRM;
  END;
  RESET ROLE;
  IF v_state IS DISTINCT FROM 'denied' OR v_sqlstate IS DISTINCT FROM '42501'
     OR v_msg NOT LIKE '%permission denied for table position_snapshots%' THEN
    RAISE EXCEPTION 'TEST FAILED (PS-ANON): an anon read of position_snapshots was % (SQLSTATE %, message %), expected a 42501 refusal at the table grant',
      COALESCE(v_state, 'unknown'), COALESCE(v_sqlstate, 'none'), COALESCE(v_msg, 'none');
  END IF;

  -- ===== ARM PS-OTHER - a signed-in non-owner reads no position rows =====
  -- RED-UNDER: let the policy admit a published strategy's rows as well as the owner's.
  -- RED-UNDER-M: {"arm":"PS-OTHER","apply":[{"kind":"sql","stmt":"ALTER POLICY position_snapshots_read ON public.position_snapshots USING (EXISTS (SELECT 1 FROM public.strategies s WHERE s.id = position_snapshots.strategy_id AND (s.status = 'published' OR s.user_id = auth.uid())))"}]}
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.position_snapshots WHERE strategy_id = v_strategy;
  RESET ROLE;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (PS-OTHER): a signed-in user who does not own the published strategy reads % of its position rows, expected 0', v_n;
  END IF;

  -- ===== ARM PS-OWNER - the owner still reads their own position rows =====
  -- RED-UNDER: make the policy refuse everyone.
  -- RED-UNDER-M: {"arm":"PS-OWNER","apply":[{"kind":"sql","stmt":"ALTER POLICY position_snapshots_read ON public.position_snapshots USING (false)"}]}
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.position_snapshots WHERE strategy_id = v_strategy;
  RESET ROLE;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (PS-OWNER): the strategy''s owner reads % of the 1 seeded position row', v_n;
  END IF;

  -- ===== ARM CR-UPDATE - the strategy's owner cannot UPDATE an intro request directly =====
  -- WHY: accepting and declining go through /api/intro-response, which writes two columns.
  -- The write below probes one column; the catalogue check covers every column and anon.
  -- RED-UNDER: GRANT UPDATE on a column the probe does not write TO authenticated: the UPDATE
  --            policy still admits the owner, so only the grant stands in the way.
  -- RED-UNDER-M: {"arm":"CR-UPDATE","apply":[{"kind":"sql","stmt":"GRANT UPDATE (status) ON TABLE public.contact_requests TO authenticated"}]}
  v_state := NULL; v_sqlstate := NULL; v_msg := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.contact_requests SET message = 'rewritten' WHERE id = v_request;
    v_state := 'permitted';
  EXCEPTION WHEN OTHERS THEN
    v_state := 'denied'; v_sqlstate := SQLSTATE; v_msg := SQLERRM;
  END;
  RESET ROLE;
  IF has_any_column_privilege('anon', 'public.contact_requests', 'UPDATE')
     OR has_any_column_privilege('authenticated', 'public.contact_requests', 'UPDATE')
     OR v_state IS DISTINCT FROM 'denied' OR v_sqlstate IS DISTINCT FROM '42501'
     OR v_msg NOT LIKE '%permission denied for table contact_requests%' THEN
    RAISE EXCEPTION 'TEST FAILED (CR-UPDATE): a client role can UPDATE an intro request directly: it holds UPDATE on a column, or the owner''s write was not refused at the grant (write %, SQLSTATE %, message %)',
      COALESCE(v_state, 'unknown'), COALESCE(v_sqlstate, 'none'), COALESCE(v_msg, 'none');
  END IF;

  -- ===== ARM CR-INSERT - no client role can INSERT an intro request directly =====
  -- WHY: /api/intro applies the limits, writes the audit entry and sends the notices, so it is the
  -- only way to create a request. One granted column would be enough to go around it.
  -- RED-UNDER: GRANT INSERT on two columns TO authenticated, as before 20261224056600.
  -- RED-UNDER-M: {"arm":"CR-INSERT","apply":[{"kind":"sql","stmt":"GRANT INSERT (allocator_id, strategy_id) ON TABLE public.contact_requests TO authenticated"}]}
  SELECT string_agg(r.role || '.' || a.attname, ', ' ORDER BY r.role, a.attname) INTO v_bad
    FROM pg_attribute a
    CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r(role)
   WHERE a.attrelid = 'public.contact_requests'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND has_column_privilege(r.role, a.attrelid, a.attnum, 'INSERT');
  IF v_bad IS NOT NULL OR NOT has_table_privilege('service_role', 'public.contact_requests', 'INSERT') THEN
    RAISE EXCEPTION 'TEST FAILED (CR-INSERT): only service_role may INSERT an intro request; client roles can write: % (service_role INSERT: %)',
      COALESCE(v_bad, 'nothing'), has_table_privilege('service_role', 'public.contact_requests', 'INSERT');
  END IF;

  -- ===== ARM CR-KEEP - the owner still reads the request and the server still updates it =====
  -- RED-UNDER: make the read policy refuse everyone, so the manager's intro inbox is empty.
  -- RED-UNDER-M: {"arm":"CR-KEEP","apply":[{"kind":"sql","stmt":"ALTER POLICY contact_requests_read ON public.contact_requests USING (false)"}]}
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.contact_requests WHERE id = v_request;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', NULL, true);
  IF v_n <> 1 OR NOT has_table_privilege('service_role', 'public.contact_requests', 'UPDATE') THEN
    RAISE EXCEPTION 'TEST FAILED (CR-KEEP): the strategy''s owner reads % of the 1 seeded intro request (service_role UPDATE: %)',
      v_n, has_table_privilege('service_role', 'public.contact_requests', 'UPDATE');
  END IF;

  -- ===== ARM CR-COLUMNS - the client roles read exactly the listed columns of an intro request =====
  -- WHY: both parties of a request pass the row policy, so the column list is all that keeps the rest
  -- on the server. The comparison is exact: one column granted back, or a new column that became
  -- readable, is RED until someone adds it here and has checked who sees it.
  -- RED-UNDER: GRANT SELECT on one more column TO authenticated.
  -- RED-UNDER-M: {"arm":"CR-COLUMNS","apply":[{"kind":"sql","stmt":"GRANT SELECT (snapshot_status) ON TABLE public.contact_requests TO authenticated"}]}
  SELECT string_agg(r.role || '.' || a.attname, ', ' ORDER BY r.role, a.attname) INTO v_bad
    FROM pg_attribute a
    CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r(role)
   WHERE a.attrelid = 'public.contact_requests'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND has_column_privilege(r.role, a.attrelid, a.attnum, 'SELECT')
         IS DISTINCT FROM (r.role = 'authenticated' AND a.attname = ANY (c_request_columns));
  IF v_bad IS NOT NULL OR NOT has_table_privilege('service_role', 'public.contact_requests', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (CR-COLUMNS): SELECT on public.contact_requests differs from the list for: % (service_role SELECT: %)',
      COALESCE(v_bad, 'nothing'), has_table_privilege('service_role', 'public.contact_requests', 'SELECT');
  END IF;

  -- ===== ARM STORAGE-WRITE - no client writes a file to storage; the server's role needs no policy =====
  -- WHY: a bucket without limits takes any file of any size. A new upload feature sets its bucket's limits first.
  -- RED-UNDER: leave the unused upload policy in place.
  -- RED-UNDER-M: {"arm":"STORAGE-WRITE","apply":[{"kind":"edit","file":"supabase/migrations/20261224056030_no_client_upload_to_storage.sql","find":"DROP POLICY IF EXISTS portfolio_docs_owner_upload ON storage.objects;","replace":"","occurrences":1}]}
  SELECT string_agg(policyname::text, ', ' ORDER BY policyname) INTO v_bad
    FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd IN ('INSERT', 'UPDATE', 'ALL') AND permissive = 'PERMISSIVE';
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (STORAGE-WRITE): these policies let a client write to storage: %', v_bad;
  END IF;

  RAISE NOTICE 'ALL 16 ARMS EXECUTED (FN-TRANSITION, FN-SESSION, FN-BRIDGE, FN-SYNC, FN-SVC, DEFAULT-FN, CENSUS-ANON, CENSUS-AUTH, PS-ANON, PS-OTHER, PS-OWNER, CR-UPDATE, CR-INSERT, CR-KEEP, CR-COLUMNS, STORAGE-WRITE)';
END $$;

ROLLBACK;
