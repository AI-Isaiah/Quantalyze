-- Test: a signed-in user files a deletion request for their own account, one open request at a time (Phase 308 TRUEPANELS).
-- Guards migration 20261224059200_deletion_request_insert_columns.sql.
--
-- THE 14 ARMS: DI-OWN (the one insert a user may make), one arm for every other column (DI-ID, DI-REQUESTED,
-- DI-COMPLETED, DI-REJECTED, DI-REASON, DI-NOTES), DI-OTHER (another account), DI-ANON (no session), DI-SECOND (a second
-- open request), DI-AFTER-REJECTED and DI-AFTER-COMPLETED (a new request once the last one is answered), DI-SERVICE (the
-- server's own insert), DI-OLDER (rows from before the rule). Each insert runs as the role itself.
--
-- pgTAP is NOT installed (CLAUDE.md): plain PL/pgSQL with RAISE. One transaction, ending in ROLLBACK,
-- so nothing is left behind.
--
-- Usage: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_deletion_request_insert.sql
--
-- Twin schema: scripts/mutation-runner/GRAMMAR.md. Every twin is a `sql` step after the apply: an edit of the
-- migration would trip its own verification block, and the gate would never run.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/59-fixture-deletion-requests.sql","supabase/migrations/20261224059200_deletion_request_insert_columns.sql"]}

BEGIN;

CREATE FUNCTION pg_temp.di_user() RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000', 'test-deletionrequest-' || v_id || '@quantalyze.test', now(), now());
  RETURN v_id;
END
$f$;

-- One insert as the given role, for p_for, with at most one further column. Answers 'stored <requests of that account>'
-- or the SQLSTATE and message of the refusal. The handler only assigns (lint rule R1).
CREATE FUNCTION pg_temp.di_insert(p_role text, p_sub uuid, p_for uuid, p_column text DEFAULT NULL, p_value text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_refused text;
  v_n       integer;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_sub IS NOT NULL THEN json_build_object('sub', p_sub::text, 'role', p_role)::text END, true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    IF p_column IS NULL THEN
      INSERT INTO public.data_deletion_requests (user_id) VALUES (p_for);
    ELSE
      EXECUTE format('INSERT INTO public.data_deletion_requests (user_id, %I) VALUES (%L, %s)', p_column, p_for, p_value);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_refused := SQLSTATE || ' ' || SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', NULL, true);
  SELECT count(*) INTO v_n FROM public.data_deletion_requests WHERE user_id = p_for;
  RETURN coalesce(v_refused, 'stored ' || v_n);
END
$f$;

DO $$
DECLARE
  u_own    uuid := pg_temp.di_user();
  u_forge  uuid := pg_temp.di_user();
  u_other  uuid := pg_temp.di_user();
  u_old    uuid := pg_temp.di_user();
  u_server uuid := pg_temp.di_user();
  v_got    text;
BEGIN
  -- ===== ARM DI-OWN - a signed-in user files a request for their own account =====
  -- RED-UNDER: take the one column grant away.
  -- RED-UNDER-M: {"arm": "DI-OWN", "apply": [{"kind": "sql", "stmt": "REVOKE INSERT (user_id) ON public.data_deletion_requests FROM authenticated"}]}
  v_got := pg_temp.di_insert('authenticated', u_own, u_own);
  IF v_got NOT LIKE 'stored 1' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-OWN): a user could not file a request for their own account, got: %', v_got;
  END IF;

  -- ===== ARM DI-ID - a signed-in user cannot set id =====
  -- RED-UNDER: grant INSERT on id.
  -- RED-UNDER-M: {"arm": "DI-ID", "apply": [{"kind": "sql", "stmt": "GRANT INSERT (id) ON public.data_deletion_requests TO authenticated"}]}
  v_got := pg_temp.di_insert('authenticated', u_forge, u_forge, 'id', 'gen_random_uuid()');
  IF v_got NOT LIKE '42501 permission denied for table%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-ID): a user could set id on their own request, got: %', v_got;
  END IF;

  -- ===== ARM DI-REQUESTED - a signed-in user cannot set requested_at =====
  -- RED-UNDER: grant INSERT on requested_at.
  -- RED-UNDER-M: {"arm": "DI-REQUESTED", "apply": [{"kind": "sql", "stmt": "GRANT INSERT (requested_at) ON public.data_deletion_requests TO authenticated"}]}
  v_got := pg_temp.di_insert('authenticated', u_forge, u_forge, 'requested_at', '''2030-01-01''');
  IF v_got NOT LIKE '42501 permission denied for table%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-REQUESTED): a user could set requested_at on their own request, got: %', v_got;
  END IF;

  -- ===== ARM DI-COMPLETED - a signed-in user cannot set completed_at =====
  -- RED-UNDER: grant INSERT on completed_at.
  -- RED-UNDER-M: {"arm": "DI-COMPLETED", "apply": [{"kind": "sql", "stmt": "GRANT INSERT (completed_at) ON public.data_deletion_requests TO authenticated"}]}
  v_got := pg_temp.di_insert('authenticated', u_forge, u_forge, 'completed_at', 'now()');
  IF v_got NOT LIKE '42501 permission denied for table%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-COMPLETED): a user could set completed_at on their own request, got: %', v_got;
  END IF;

  -- ===== ARM DI-REJECTED - a signed-in user cannot set rejected_at =====
  -- RED-UNDER: grant INSERT on rejected_at.
  -- RED-UNDER-M: {"arm": "DI-REJECTED", "apply": [{"kind": "sql", "stmt": "GRANT INSERT (rejected_at) ON public.data_deletion_requests TO authenticated"}]}
  v_got := pg_temp.di_insert('authenticated', u_forge, u_forge, 'rejected_at', 'now()');
  IF v_got NOT LIKE '42501 permission denied for table%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-REJECTED): a user could set rejected_at on their own request, got: %', v_got;
  END IF;

  -- ===== ARM DI-REASON - a signed-in user cannot set rejection_reason =====
  -- RED-UNDER: grant INSERT on rejection_reason.
  -- RED-UNDER-M: {"arm": "DI-REASON", "apply": [{"kind": "sql", "stmt": "GRANT INSERT (rejection_reason) ON public.data_deletion_requests TO authenticated"}]}
  v_got := pg_temp.di_insert('authenticated', u_forge, u_forge, 'rejection_reason', '''words''');
  IF v_got NOT LIKE '42501 permission denied for table%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-REASON): a user could set rejection_reason on their own request, got: %', v_got;
  END IF;

  -- ===== ARM DI-NOTES - a signed-in user cannot set notes =====
  -- RED-UNDER: grant INSERT on notes.
  -- RED-UNDER-M: {"arm": "DI-NOTES", "apply": [{"kind": "sql", "stmt": "GRANT INSERT (notes) ON public.data_deletion_requests TO authenticated"}]}
  v_got := pg_temp.di_insert('authenticated', u_forge, u_forge, 'notes', '''words''');
  IF v_got NOT LIKE '42501 permission denied for table%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-NOTES): a user could set notes on their own request, got: %', v_got;
  END IF;

  -- ===== ARM DI-OTHER - a signed-in user cannot file a request for another account =====
  -- RED-UNDER: let the policy admit any account.
  -- RED-UNDER-M: {"arm": "DI-OTHER", "apply": [{"kind": "sql", "stmt": "ALTER POLICY deletion_self_insert ON public.data_deletion_requests WITH CHECK (true)"}]}
  v_got := pg_temp.di_insert('authenticated', u_forge, u_other);
  IF v_got NOT LIKE '42501 new row violates row-level security%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-OTHER): a user could file a request for another account, got: %', v_got;
  END IF;

  -- ===== ARM DI-ANON - a visitor who is not signed in cannot file a request =====
  -- RED-UNDER: grant the column to anon as well.
  -- RED-UNDER-M: {"arm": "DI-ANON", "apply": [{"kind": "sql", "stmt": "GRANT INSERT (user_id) ON public.data_deletion_requests TO anon"}]}
  v_got := pg_temp.di_insert('anon', NULL, u_other);
  IF v_got NOT LIKE '42501 permission denied for table%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-ANON): the insert of a visitor was not refused by the grant, got: %', v_got;
  END IF;

  -- ===== ARM DI-SECOND - a second open request is refused =====
  -- RED-UNDER: drop the index.
  -- RED-UNDER-M: {"arm": "DI-SECOND", "apply": [{"kind": "sql", "stmt": "DROP INDEX public.data_deletion_requests_one_open"}]}
  v_got := pg_temp.di_insert('authenticated', u_own, u_own);
  IF v_got NOT LIKE '23505 %data_deletion_requests_one_open%' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-SECOND): a second open request of one account was not refused by the index, got: %', v_got;
  END IF;

  -- ===== ARM DI-AFTER-REJECTED - a new request is possible after a rejection =====
  -- RED-UNDER: let the index count rejected requests.
  -- RED-UNDER-M: {"arm": "DI-AFTER-REJECTED", "apply": [{"kind": "sql", "stmt": "DROP INDEX public.data_deletion_requests_one_open; CREATE UNIQUE INDEX data_deletion_requests_one_open ON public.data_deletion_requests (user_id) WHERE completed_at IS NULL AND requested_at >= '2026-12-31 00:00:00+00'::timestamptz"}]}
  UPDATE public.data_deletion_requests SET rejected_at = now() WHERE user_id = u_own;
  v_got := pg_temp.di_insert('authenticated', u_own, u_own);
  IF v_got NOT LIKE 'stored 2' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-AFTER-REJECTED): no new request was possible after a rejection, got: %', v_got;
  END IF;

  -- ===== ARM DI-AFTER-COMPLETED - a new request is possible after a completed one =====
  -- RED-UNDER: let the index count completed requests.
  -- RED-UNDER-M: {"arm": "DI-AFTER-COMPLETED", "apply": [{"kind": "sql", "stmt": "DROP INDEX public.data_deletion_requests_one_open; CREATE UNIQUE INDEX data_deletion_requests_one_open ON public.data_deletion_requests (user_id) WHERE rejected_at IS NULL AND requested_at >= '2026-12-31 00:00:00+00'::timestamptz"}]}
  UPDATE public.data_deletion_requests SET completed_at = now() WHERE user_id = u_own AND rejected_at IS NULL;
  v_got := pg_temp.di_insert('authenticated', u_own, u_own);
  IF v_got NOT LIKE 'stored 3' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-AFTER-COMPLETED): no new request was possible after a completed one, got: %', v_got;
  END IF;

  -- ===== ARM DI-SERVICE - the server files a request =====
  -- RED-UNDER: take INSERT away from the service role.
  -- RED-UNDER-M: {"arm": "DI-SERVICE", "apply": [{"kind": "sql", "stmt": "REVOKE INSERT ON public.data_deletion_requests FROM service_role"}]}
  v_got := pg_temp.di_insert('service_role', NULL, u_server);
  IF v_got NOT LIKE 'stored 1' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-SERVICE): the service role could not file a request, got: %', v_got;
  END IF;

  -- ===== ARM DI-OLDER - open requests from before the rule are left alone, duplicates included =====
  -- RED-UNDER: let the index count every open request.
  -- RED-UNDER-M: {"arm": "DI-OLDER", "apply": [{"kind": "sql", "stmt": "DROP INDEX public.data_deletion_requests_one_open; CREATE UNIQUE INDEX data_deletion_requests_one_open ON public.data_deletion_requests (user_id) WHERE completed_at IS NULL AND rejected_at IS NULL"}]}
  PERFORM pg_temp.di_insert('service_role', NULL, u_old, 'requested_at', '''2026-12-30''');
  v_got := pg_temp.di_insert('service_role', NULL, u_old, 'requested_at', '''2026-12-30''');
  IF v_got NOT LIKE 'stored 2' THEN
    RAISE EXCEPTION 'TEST FAILED (DI-OLDER): two older open requests of one account were not accepted, got: %', v_got;
  END IF;

  RAISE NOTICE 'ALL 14 ARMS EXECUTED (DI-OWN, DI-ID, DI-REQUESTED, DI-COMPLETED, DI-REJECTED, DI-REASON, DI-NOTES, DI-OTHER, DI-ANON, DI-SECOND, DI-AFTER-REJECTED, DI-AFTER-COMPLETED, DI-SERVICE, DI-OLDER)';
END
$$;

ROLLBACK;
