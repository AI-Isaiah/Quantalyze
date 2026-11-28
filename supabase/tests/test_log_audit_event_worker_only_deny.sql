-- Test for migrations 20261014120100 and 20261103120000 — Phase 224 DEADLEFTOVERS PR-2
-- review fix WR-01 (the surviving arms of the retired test_api_keys_history_reconstruct_marker.sql).
--
-- WHY THIS FILE EXISTS. PR-2's migration 20261128210000 drops the two api_keys
-- reconstruct-marker columns and the backfill function, and the gate that pinned them
-- (test_api_keys_history_reconstruct_marker.sql, 27 arms) was deleted with them. Nine of
-- those 27 arms never pinned a dropped object. They pin two objects PR-2 KEEPS, and no other
-- gate in supabase/tests, src or analytics-service/tests covers either:
--   * public.log_audit_event (migration 20261014120100, D-18) refuses worker-only audit
--     actions (allocator.equity.%, the three worker-only allocator.holdings.* names) and the
--     process_key / verification_requests_legacy_write entity types to every caller that is
--     not service_role, with SQLSTATE 22023 and no row written; its ACL denies anon.
--   * public.request_allocator_holdings_sync (migration 20261103120000, D-04, D-13) enqueues
--     no reconstruct job, and a poll job in failed_retry does not make it answer already_inflight.
-- A stale CREATE OR REPLACE re-base has silently reverted that RPC three times already.
--
-- 9 arms: D1, D2, D3, D4, D6, D7, D5, R3, R4 (file order). They are LIFTED from the retired
-- file's GROUP D, ARM D5 and GROUP R, byte for byte, with exactly TWO edits: the closing
-- RAISE NOTICE names this file, and the RED-UNDER-SETUP apply list below leaves out
-- 20261014120000 (the migration that added the marker columns). None of the nine arms names a
-- marker column (SETUP D and SETUP R insert api_keys rows without them), so the columns are
-- not needed, and on the sql-tests lane they are already dropped.
-- The 18 arms that stayed behind pinned the marker columns, their grants, their CHECK and the
-- backfill (C1, B1-B12, A1-A3, K1, F1) and left with those objects.
--
-- pgTAP is not set up in this project, so every assertion RAISEs
-- `TEST FAILED (<arm>)` on failure and a clean run prints NOTICEs only.
-- ⚠️ supabase/tests/test_*.sql is the ONLY DB assertion form that runs in CI.
--
-- ISOLATION BY CONSTRUCTION. The whole file is ONE transaction: it opens with BEGIN and
-- closes with ROLLBACK, so no row it seeds, and no job its RPC calls enqueue, outlives it. A
-- RAISE aborts the transaction with the same effect. Every assertion reads only this file's own
-- synthetic ids, never a global count: CI runs every supabase/tests file on one database with
-- no per-file reset. SERIAL execution: keep it that way.
--
-- ⭐ ORDER IS LOAD-BEARING. Each arm must be the FIRST failure under its own mutation
-- (scripts/mutation-runner). File order, fixed: D1, D2, D3, D4, D6, D7, D5, R3, R4.
--
-- Interference walk, each mutation against every EARLIER arm's fixture:
--   D1   none earlier. Disabling the prefix branch leaves D2's exact-name branch and every
--        later arm untouched.
--   D2   D1: D1's action is allocator.equity.*, which the exact-name list never matched; D1's
--        mutation does not touch that list.
--   D3   D1, D2: their calls are refused or (under their mutation) ADMITTED, but they write
--        audit rows for their own key id only, which D3 never reads. D3's edit denies
--        sync_requested, which D1 and D2 do not call.
--   D4   D1-D3: they run as role authenticated; D4's edit refuses service_role too, which only
--        D4 calls as.
--   D6   D1-D4: their calls use entity types api_key / allocator; D6's edit renames only the
--        process_key member of the entity-type list. D4 writes process_key as service_role,
--        which the deny never refuses.
--   D7   D1-D6: likewise for verification_requests_legacy_write.
--   D5   all: changes one function grant; no earlier arm reads it.
--   R3   all D: they never call the RPC. The re-inserted enqueue only adds a reconstruct job
--        for R3's own key, which no other arm reads.
--   R4   R3: R3's key has no failed_retry POLL job, so adding failed_retry to the prefetch list
--        changes nothing for it.
-- A reviewer fix that adds an arm or changes a fixture adds its row here and re-walks the table
-- before re-running.
--
-- Usage:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_log_audit_event_worker_only_deny.sql
--
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/05-fixture-wizard-composite.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","scripts/pg-lane/fixtures/39-fixture-audit-log.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/36-fixture-compute-jobs-claim-token.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260420213754_allocator_equity_snapshots.sql","supabase/migrations/20260422101911_api_keys_disconnected_at.sql","supabase/migrations/20260527102050_replace_allocator_equity_snapshots.sql","supabase/migrations/20260529160000_allocator_equity_pre_terminus_flag.sql","supabase/migrations/20260602183000_b5b_api_key_delete_atomicity.sql","supabase/migrations/20260602190000_f6_wizard_session_idempotency.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710180000_wizard_composite.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","supabase/migrations/20260811210000_api_keys_attested_venue.sql","supabase/migrations/20260812083206_api_keys_venue_account_id.sql","supabase/migrations/20260922120000_api_keys_sync_status_sign_in_failed.sql","supabase/migrations/20260925120000_api_keys_account_identity.sql","supabase/migrations/20260526095850_log_audit_event_null_auth_errcode.sql","supabase/migrations/20260924233749_allocator_sync_restore_inflight_prefetch.sql","supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","supabase/migrations/20261103120000_request_allocator_holdings_sync_no_reconstruct.sql"]}

BEGIN;

-- ==========================================================================
-- GROUP D — public.log_audit_event refuses the worker-only audit actions to a
-- non-service_role caller (D-18, migration 20261014120100). The caller is set
-- through request.jwt.claims, which is what auth.uid() and auth.role() read.
-- Each refused / admitted call is captured in a handler and judged AFTER its END
-- (lint rule R1), so a mutation that breaks a call reddens THAT arm by name.
-- ==========================================================================
DO $grpd$
DECLARE
  v_run   text := replace(gen_random_uuid()::text, '-', '');
  u_d     uuid := gen_random_uuid();
  k_d     uuid := gen_random_uuid();
  k_d6    uuid := gen_random_uuid();
  k_d7    uuid := gen_random_uuid();
  v_e1    text;
  v_e2a   text;
  v_e2b   text;
  v_e2c   text;
  v_e3a   text;
  v_e3b   text;
  v_e4    text;
  v_e4b   text;
  v_e4c   text;
  v_e6    text;
  v_e7    text;
  v_n     int;
  v_m     int;
BEGIN
  -- SETUP D BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (u_d, '00000000-0000-0000-0000-000000000000', 'test-recon-marker-d-' || v_run || '@quantalyze.test', now(), now());
  INSERT INTO profiles (id, display_name, email)
  VALUES (u_d, 'recon marker D', 'test-recon-marker-d-' || v_run || '@quantalyze.test')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO api_keys (id, user_id, exchange, label, api_key_encrypted, is_active)
  VALUES (k_d, u_d, 'okx', 'recon marker D', 'enc', true);

  -- An authenticated session.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_d, 'role', 'authenticated')::text, true);

  BEGIN
    PERFORM public.log_audit_event('allocator.equity.reconstruct_complete', 'api_key', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e1 := SQLSTATE;
  END;
  SELECT count(*) INTO v_n FROM audit_log WHERE entity_id = k_d AND action LIKE 'allocator.equity.%';
  -- SETUP D END

  -- ARM D1 BEGIN
  -- ----- D1 (D-18): an authenticated session calling log_audit_event with an
  --           allocator.equity.* action is refused 22023 and no row is written --
  -- RED-UNDER: disable the allocator.equity. prefix branch of the deny condition
  --            in migration 20261014120100 (AND FALSE; the verify's needles stay
  --            satisfied), which is the 20260526095850 behaviour for that prefix.
  -- RED-UNDER-M: {"arm":"D1","apply":[{"kind":"edit","file":"supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","find":"p_action LIKE 'allocator.equity.%'","replace":"p_action LIKE 'allocator.equity.%' AND FALSE","occurrences":1}]}
  IF v_e1 IS DISTINCT FROM '22023' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D1): an authenticated session writing allocator.equity.reconstruct_complete through log_audit_event must be refused with SQLSTATE 22023 and leave no row; the call raised % and % row(s) were written. Any signed-in user could forge the evidence the reconstruct marker backfill reads.', v_e1, v_n;
  END IF;
  -- ARM D1 END

  -- SETUP D2 BEGIN
  BEGIN
    PERFORM public.log_audit_event('allocator.holdings.sync_completed', 'api_key', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e2a := SQLSTATE;
  END;
  BEGIN
    PERFORM public.log_audit_event('allocator.holdings.sync_failed', 'api_key', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e2b := SQLSTATE;
  END;
  BEGIN
    PERFORM public.log_audit_event('allocator.holdings.persist_failed', 'api_key', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e2c := SQLSTATE;
  END;
  SELECT count(*) INTO v_m
    FROM audit_log
   WHERE entity_id = k_d AND action IN ('allocator.holdings.sync_completed', 'allocator.holdings.sync_failed', 'allocator.holdings.persist_failed');
  -- SETUP D2 END
  -- ARM D2 BEGIN
  -- ----- D2 (D-18): the three worker-only allocator.holdings.* actions are
  --           refused by exact name, and no row is written ---------------------
  -- RED-UNDER: disable the exact-name list of the deny condition in migration
  --            20261014120100 (FALSE AND the IN list), so only the prefix branch
  --            is left.
  -- RED-UNDER-M: {"arm":"D2","apply":[{"kind":"edit","file":"supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","find":"OR p_action IN ('allocator.holdings.sync_completed',","replace":"OR FALSE AND p_action IN ('allocator.holdings.sync_completed',","occurrences":1}]}
  IF v_e2a IS DISTINCT FROM '22023' OR v_e2b IS DISTINCT FROM '22023' OR v_e2c IS DISTINCT FROM '22023' OR v_m <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D2): an authenticated session writing allocator.holdings.sync_completed, sync_failed or persist_failed through log_audit_event must be refused with SQLSTATE 22023 and leave no row; the calls raised %, %, % and % row(s) were written.', v_e2a, v_e2b, v_e2c, v_m;
  END IF;
  -- ARM D2 END

  -- SETUP D3 BEGIN
  BEGIN
    PERFORM public.log_audit_event('allocator.holdings.sync_requested', 'api_key', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e3a := SQLSTATE;
  END;
  BEGIN
    PERFORM public.log_audit_event('scenario.commit', 'allocator', u_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e3b := SQLSTATE;
  END;
  SELECT count(*) INTO v_n
    FROM audit_log
   WHERE user_id = u_d
     AND ((action = 'allocator.holdings.sync_requested' AND entity_id = k_d)
          OR (action = 'scenario.commit' AND entity_id = u_d));
  -- SETUP D3 END
  -- ARM D3 BEGIN
  -- ----- D3 (D-18, positive control): the client action a real session writes,
  --           allocator.holdings.sync_requested, and an ordinary action still
  --           succeed and are attributed to the caller ------------------------
  -- RED-UNDER: add allocator.holdings.sync_requested to the exact-name deny list
  --            in migration 20261014120100, so "Sync now" auditing is refused.
  -- RED-UNDER-M: {"arm":"D3","apply":[{"kind":"edit","file":"supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","find":"OR p_action IN ('allocator.holdings.sync_completed',","replace":"OR p_action IN ('allocator.holdings.sync_requested', 'allocator.holdings.sync_completed',","occurrences":1}]}
  IF v_e3a IS NOT NULL OR v_e3b IS NOT NULL OR v_n <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (D3): an authenticated session must still be able to write allocator.holdings.sync_requested (the sync route writes it with the user session) and an ordinary action through log_audit_event, attributed to itself; the calls raised % and %, and % of 2 attributed rows exist.', v_e3a, v_e3b, v_n;
  END IF;
  -- ARM D3 END

  -- SETUP D4 BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_d, 'role', 'service_role')::text, true);
  BEGIN
    PERFORM public.log_audit_event('allocator.equity.reconstruct_complete', 'api_key', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e4 := SQLSTATE;
  END;
  -- O-1: service_role also still writes the two worker-only ENTITY TYPES.
  BEGIN
    PERFORM public.log_audit_event('process_key.entry', 'process_key', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e4b := SQLSTATE;
  END;
  BEGIN
    PERFORM public.log_audit_event('insert', 'verification_requests_legacy_write', k_d, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e4c := SQLSTATE;
  END;
  SELECT count(*) INTO v_n FROM audit_log WHERE entity_id = k_d AND action = 'allocator.equity.reconstruct_complete';
  SELECT count(*) INTO v_m
    FROM audit_log
   WHERE entity_id = k_d AND entity_type IN ('process_key', 'verification_requests_legacy_write');
  PERFORM set_config('request.jwt.claims', '', true);
  -- SETUP D4 END
  -- ARM D4 BEGIN
  -- ----- D4 (D-18): the refusal is for NON-service_role callers: with role
  --           service_role in the claims the same action is written -------------
  -- RED-UNDER: make the deny condition ignore the caller's role in migration
  --            20261014120100 (OR TRUE beside the auth.role() test), so
  --            service_role is refused too.
  -- RED-UNDER-M: {"arm":"D4","apply":[{"kind":"edit","file":"supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","find":"AND auth.role() IS DISTINCT FROM 'service_role' THEN","replace":"AND (auth.role() IS DISTINCT FROM 'service_role' OR TRUE) THEN","occurrences":1}]}
  IF v_e4 IS NOT NULL OR v_n <> 1 OR v_e4b IS NOT NULL OR v_e4c IS NOT NULL OR v_m <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (D4): a caller whose auth.role() is service_role must still be able to write allocator.equity.reconstruct_complete and the process_key and verification_requests_legacy_write entity types through log_audit_event; the calls raised %, % and %, % allocator.equity row(s) exist (expected 1) and % worker-only entity-type row(s) exist (expected 2).', v_e4, v_e4b, v_e4c, v_n, v_m;
  END IF;
  -- ARM D4 END

  -- SETUP D6 BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_d, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.log_audit_event('process_key.entry', 'process_key', k_d6, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e6 := SQLSTATE;
  END;
  SELECT count(*) INTO v_n FROM audit_log WHERE entity_id = k_d6;
  -- SETUP D6 END
  -- ARM D6 BEGIN
  -- ----- D6 (O-1): an authenticated session writing entity_type process_key (the
  --           flag-monitor error-rate DENOMINATOR) through log_audit_event is
  --           refused 22023 and no row is written -----------------------------
  -- RED-UNDER: rename the process_key member of the entity-type deny list in
  --            migration 20261014120100 (the verify's unquoted needle survives
  --            the suffix), which is the 20260526095850 behaviour for it.
  -- RED-UNDER-M: {"arm":"D6","apply":[{"kind":"edit","file":"supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","find":"p_entity_type IN ('process_key',","replace":"p_entity_type IN ('process_key_x',","occurrences":1}]}
  IF v_e6 IS DISTINCT FROM '22023' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D6): an authenticated session writing entity_type process_key through log_audit_event must be refused with SQLSTATE 22023 and leave no row; the call raised % and % row(s) were written. Any signed-in user could inflate the flag-monitor error-rate denominator and silence the alert.', v_e6, v_n;
  END IF;
  -- ARM D6 END

  -- SETUP D7 BEGIN
  BEGIN
    PERFORM public.log_audit_event('insert', 'verification_requests_legacy_write', k_d7, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_e7 := SQLSTATE;
  END;
  SELECT count(*) INTO v_n FROM audit_log WHERE entity_id = k_d7;
  PERFORM set_config('request.jwt.claims', '', true);
  -- SETUP D7 END
  -- ARM D7 BEGIN
  -- ----- D7 (O-1): an authenticated session writing entity_type
  --           verification_requests_legacy_write (counted by phase19_soak_status)
  --           is refused 22023 and no row is written --------------------------
  -- RED-UNDER: rename the verification_requests_legacy_write member of the
  --            entity-type deny list in migration 20261014120100.
  -- RED-UNDER-M: {"arm":"D7","apply":[{"kind":"edit","file":"supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","find":"'verification_requests_legacy_write'))","replace":"'verification_requests_legacy_write_x'))","occurrences":1}]}
  IF v_e7 IS DISTINCT FROM '22023' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D7): an authenticated session writing entity_type verification_requests_legacy_write through log_audit_event must be refused with SQLSTATE 22023 and leave no row; the call raised % and % row(s) were written.', v_e7, v_n;
  END IF;
  -- ARM D7 END
END $grpd$;

-- ==========================================================================
-- ARM D5 — log_audit_event's ACL is unchanged: anon cannot EXECUTE, authenticated
-- and service_role can.
-- ==========================================================================
DO $d5$
DECLARE
  v_oid oid := to_regprocedure('public.log_audit_event(text,text,uuid,jsonb)');
BEGIN
  -- ARM D5 BEGIN
  -- ----- D5: anon holds no EXECUTE on log_audit_event; authenticated and
  --           service_role hold it -------------------------------------------
  -- RED-UNDER: GRANT EXECUTE ON FUNCTION public.log_audit_event(text,text,uuid,jsonb)
  --            TO anon on the LIVE database, after the apply.
  -- RED-UNDER-M: {"arm":"D5","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.log_audit_event(text,text,uuid,jsonb) TO anon"}]}
  IF v_oid IS NULL
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (D5): log_audit_event(text,text,uuid,jsonb) is missing (oid %), or anon can EXECUTE it, or authenticated / service_role cannot.', v_oid;
  END IF;
  -- ARM D5 END
END $d5$;

-- ==========================================================================
-- GROUP R — request_allocator_holdings_sync (SC-5, D-04, D-13). The caller is
-- the key's owner: request.jwt.claims carries the owner's sub, which is what
-- auth.uid() reads. SETUP R names no M1 column (see the header).
-- ==========================================================================
DO $grpr$
DECLARE
  v_run   text := replace(gen_random_uuid()::text, '-', '');
  u_r     uuid := gen_random_uuid();
  k_r3    uuid := gen_random_uuid();
  k_r4    uuid := gen_random_uuid();
  v_res   jsonb;
  v_n     int;
  v_m     int;
BEGIN
  -- SETUP R BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (u_r, '00000000-0000-0000-0000-000000000000', 'test-recon-marker-r-' || v_run || '@quantalyze.test', now(), now());
  INSERT INTO profiles (id, display_name, email)
  VALUES (u_r, 'recon marker R', 'test-recon-marker-r-' || v_run || '@quantalyze.test')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO api_keys (id, user_id, exchange, label, api_key_encrypted, is_active)
  VALUES (k_r3, u_r, 'okx', 'recon marker R3', 'enc', true),
         (k_r4, u_r, 'okx', 'recon marker R4', 'enc', true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_r)::text, true);
  -- SETUP R END

  -- SETUP R3 BEGIN
  v_res := public.request_allocator_holdings_sync(k_r3);
  -- SETUP R3 END
  -- ARM R3 BEGIN
  -- ----- R3 (D-04): a key with NO reconstruct job and NO marker, synced by its
  --           owner, gets {ok: true, job_id}, exactly ONE poll job and NO
  --           reconstruct job: the RPC no longer enqueues a history reconstruct
  --           (Phase 176 LEGACYRETIRE plan 09) --------------------------------
  -- RED-UNDER: re-insert a reconstruct_allocator_history enqueue (idempotency label
  --            reconstruct-alloc-<key>-initial) ahead of the sync_status UPDATE in
  --            migration 20261103120000, so the RPC enqueues the retired job again
  --            and the key gets one reconstruct job besides its poll job.
  -- RED-UNDER-M: {"arm":"R3","apply":[{"kind":"edit","file":"supabase/migrations/20261103120000_request_allocator_holdings_sync_no_reconstruct.sql","find":"UPDATE api_keys SET sync_status = 'syncing' WHERE id = p_api_key_id;","replace":"PERFORM enqueue_compute_job(p_strategy_id := NULL, p_kind := 'reconstruct_allocator_history', p_idempotency_key := 'reconstruct-alloc-' || p_api_key_id::text || '-initial', p_api_key_id := p_api_key_id); UPDATE api_keys SET sync_status = 'syncing' WHERE id = p_api_key_id;","occurrences":1}]}
  SELECT count(*) INTO v_n
    FROM compute_jobs
   WHERE api_key_id = k_r3
     AND kind = 'reconstruct_allocator_history';
  SELECT count(*) INTO v_m
    FROM compute_jobs
   WHERE api_key_id = k_r3
     AND kind = 'poll_allocator_positions';
  IF (v_res ->> 'ok')::boolean IS NOT TRUE OR (v_res ->> 'job_id') IS NULL OR v_n <> 0 OR v_m <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (R3): request_allocator_holdings_sync must answer {ok, job_id} and enqueue exactly one poll_allocator_positions job and NO reconstruct_allocator_history job (D-04, Phase 176: the history reconstruct is retired); it answered % with % poll job(s) and % reconstruct job(s). Likely cause: the reconstruct enqueue is back in the RPC body.', v_res, v_m, v_n;
  END IF;
  -- ARM R3 END

  -- SETUP R4 BEGIN
  INSERT INTO compute_jobs (kind, api_key_id, status)
  VALUES ('poll_allocator_positions', k_r4, 'failed_retry');
  v_res := public.request_allocator_holdings_sync(k_r4);
  SELECT count(*) INTO v_m
    FROM compute_jobs
   WHERE api_key_id = k_r4 AND kind = 'poll_allocator_positions';
  -- SETUP R4 END
  -- ARM R4 BEGIN
  -- ----- R4 (D-13): a key whose POLL job sits in failed_retry still gets a fresh
  --           poll enqueued, and the RPC does not return already_inflight: the
  --           poll prefetch list is unchanged ----------------------------------
  -- RED-UNDER: add 'failed_retry' to the poll prefetch list in migration
  --            20261103120000, so "Sync now" answers already_inflight for up to an
  --            hour during a poll backoff. One edit: the migration's verify block
  --            asserts no body text, so nothing else needs to move (apply survival).
  -- RED-UNDER-M: {"arm":"R4","apply":[{"kind":"edit","file":"supabase/migrations/20261103120000_request_allocator_holdings_sync_no_reconstruct.sql","find":"AND status IN ('pending', 'running', 'done_pending_children')","replace":"AND status IN ('pending', 'running', 'done_pending_children', 'failed_retry')","occurrences":1}]}
  IF v_res ->> 'already_inflight' IS NOT NULL OR v_m <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (R4): a key whose poll job sits in failed_retry must get a fresh poll job and no already_inflight answer (D-13: the poll prefetch list is pending, running, done_pending_children only); the answer was % and the key has % poll jobs, expected 2.', v_res, v_m;
  END IF;
  -- ARM R4 END

  PERFORM set_config('request.jwt.claims', '', true);
  RAISE NOTICE 'test_log_audit_event_worker_only_deny: every arm passed, D1 through R4';
END $grpr$;

ROLLBACK;
