-- ==========================================================================
-- Phase 294 KEYREMOVAL (KEY-02, KEY-03): a key removal racing a strategy link, proven with TWO REAL BACKENDS.
--
-- WHAT IS UNDER TEST. Three paths remove a key: the owner's delete (delete_allocator_api_key), the discard of a wizard
-- draft (delete_api_key_if_unreferenced) and the nightly sweep of abandoned drafts (cleanup_abandoned_wizard_drafts).
-- Two paths link one: strategies.api_key_id and a strategy_keys member row. Whichever transaction gets the key row
-- first must win: either the link is refused (KEY_DELETED), or the removal is refused or leaves the key alone. No order
-- may leave a strategy on a key that has no credentials, or without the key it was just given.
--
-- HOW. The shape of test_mark_rpc_bridge_advisory_lock.sql: session a runs its statement in an open transaction,
-- session b sends the other one, this session polls until b is seen waiting for a, then a commits and b's answer and the final
-- rows are read. Plain PL/pgSQL, RAISE EXCEPTION on failure. pgTAP is not installed and no psql meta-command is used.
--
-- NOT COVERED: a removal that goes first in the discard and sweep paths. The link then meets the same two triggers
-- that KR1 and KR2 hold.
--
-- NO BEGIN/ROLLBACK WRAPPER, by necessity: b cannot see uncommitted seeds. Acceptable only because this file is
-- LANE-ONLY and every lane run boots a fresh cluster. Identities are raised only in this session's DO bodies.
--
-- SETUP identities (<arm>-SETUP) come after the outcome and make a green arm mean something: b really waited for a. The
-- outcome is read first because a twin that removes a lock can also remove the wait.
--
-- ARMS, in file order, which is what makes each twin's FIRST failure its own arm:
--   KR1  a delete holds the key, then a strategy links it.
--   KR2  a delete holds the key, then a composite adds it as a member.
--   KR3  a strategy links the key, then a delete runs.
--   KR4  a composite adds the key as a member, then a delete runs.
--   KR5  a strategy links the key, then the discard of a draft on it sweeps the key.
--   KR6  a strategy links a key WITH a history, then the nightly sweep reaches it.
--   KR7  a strategy links a key with NO history, then the nightly sweep reaches it.
--   KR8  another session holds a key that is in use while the nightly sweep runs.
--   KR9  an owner saves the key windows of an old composite draft, then the nightly sweep reaches it.
--   KR10 one abandoned draft is too heavy for the statement timeout of the nightly sweep.
--   KR11 the nightly sweep has more to delete than it has time.
--   KR12 the slow drafts of one owner compete with the draft of another for the time of the nightly sweep.
--   KR13 the nightly sweep has used up its time before it reaches the first draft.
--
-- LANE-ONLY: {"object":"dblink","fixture":"scripts/pg-lane/fixtures/36-fixture-dblink.sql","job":"sql-mutation","reason":"Every arm drives two dblink sessions back into the database it runs in; that needs committed seed rows and a trust-auth superuser loopback connection, which the local Supabase stack behind sql-tests does not give without a password in a committed file, and the dblink extension is not in the schema of record. The arms execute and are mutation-checked twin-by-twin on the pg-lane under sql-mutation."}
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/36-fixture-dblink.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/23-fixture-contact-requests.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","scripts/pg-lane/fixtures/27-fixture-strategy-analytics-computation-error.sql","supabase/migrations/20260410225609_strategy_api_key_tenant_check.sql","supabase/migrations/20260410225610_sec005_follow_ups.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","scripts/pg-lane/fixtures/37-fixture-side-compute-job-kinds.sql","scripts/pg-lane/fixtures/36-fixture-compute-jobs-claim-token.sql","scripts/pg-lane/fixtures/44-fixture-compute-jobs-reclaim-count.sql","supabase/migrations/20260416125430_contact_request_metadata.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260420213754_allocator_equity_snapshots.sql","supabase/migrations/20260422101911_api_keys_disconnected_at.sql","supabase/migrations/20260510175507_process_key_long_compute_job_kinds_repair.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260515210300_scoring_weight_overrides_high_hardening.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","supabase/migrations/20260522111839_csv_daily_returns.sql","supabase/migrations/20260522111858_compute_analytics_from_csv_kind.sql","supabase/migrations/20260525074649_compute_jobs_kind_check_extend_csv.sql","supabase/migrations/20260527102050_replace_allocator_equity_snapshots.sql","supabase/migrations/20260529160000_allocator_equity_pre_terminus_flag.sql","supabase/migrations/20260602183000_b5b_api_key_delete_atomicity.sql","supabase/migrations/20260602190000_f6_wizard_session_idempotency.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","scripts/pg-lane/fixtures/08-fixture-scenario-shares.sql","supabase/migrations/20260621120000_scenarios_table_and_rls.sql","supabase/migrations/20260622120000_scenario_shares_and_read_rpc.sql","supabase/migrations/20260624120000_csv_daily_returns_per_key_axis.sql","supabase/migrations/20260708120000_sync_status_failed_final_bounce.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710130000_stitch_composite_kind.sql","scripts/pg-lane/fixtures/05-fixture-wizard-composite.sql","scripts/pg-lane/fixtures/13-fixture-csv-finalize-fold.sql","supabase/migrations/20260710180000_wizard_composite.sql","supabase/migrations/20260716090000_retire_compute_analytics_kind_rpc_guard.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","supabase/migrations/20260811210000_api_keys_attested_venue.sql","supabase/migrations/20260812083206_api_keys_venue_account_id.sql","supabase/migrations/20260825150000_sync_status_protect_marked_refresh.sql","supabase/migrations/20260826120000_computation_error_curated_copy.sql","supabase/migrations/20260826150000_destrict_enqueue_internal_10param.sql","supabase/migrations/20260906120000_computation_error_provenance.sql","supabase/migrations/20260922120000_api_keys_sync_status_sign_in_failed.sql","supabase/migrations/20260924230827_fanin_initial_status_10param.sql","scripts/pg-lane/fixtures/29-fixture-compute-jobs-priority.sql","supabase/migrations/20260925120000_api_keys_account_identity.sql","supabase/migrations/20260927120000_claim_pair_pre_rank_exclusion.sql","supabase/migrations/20260927180000_working_holder_rule_d18.sql","supabase/migrations/20261003120000_sync_status_bridge_residues.sql","supabase/migrations/20261009120000_sync_status_analytics_scope.sql","scripts/pg-lane/fixtures/40-fixture-match-decisions-bridge-outcomes.sql","supabase/migrations/20261023120000_sync_status_runner_stamps_computed_at.sql","supabase/migrations/20261029120000_api_key_nav_marks.sql","supabase/migrations/20261101120000_api_key_flow_prices.sql","supabase/migrations/20261105120000_sync_status_protect_refused_derive.sql","supabase/migrations/20261024120000_fan_in_graph_and_decision_cascade.sql","supabase/migrations/20261117120000_mt5_server_clock_readings.sql","supabase/migrations/20261123180000_api_keys_venue_server.sql","supabase/migrations/20261124120000_jobledger_attempt_failures.sql","supabase/migrations/20261124120100_jobledger_reset_ledger_and_bridge.sql","supabase/migrations/20260827120000_strategy_shares_generation_model.sql","supabase/migrations/20260827130000_sanitize_user_revoke_strategy_shares.sql","supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql","supabase/migrations/20261126140500_api_keys_venue_server_index.sql","supabase/migrations/20261201150000_sanitize_user_finite_ban.sql","scripts/pg-lane/fixtures/41-fixture-api-keys-user-id-fk.sql","supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql","supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","supabase/migrations/20261224052000_cron_sweep_locks_key_first.sql","supabase/migrations/20261224055000_draft_sweep_spares_submitted_and_older_key.sql","supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql"]}

CREATE EXTENSION IF NOT EXISTS dblink;

CREATE TEMP TABLE key_link_race_seed (
  arm         text PRIMARY KEY,
  owner_id    uuid NOT NULL,
  key_id      uuid NOT NULL,
  strategy_id uuid NOT NULL
);

-- ----- SEED (COMMITTED) ---------------------------------------------------
-- One owner, one live key and one unlinked strategy per arm. The discard arm and the history arm of the sweep seed a
-- book history, so a wrong removal there is a tombstone. The sweep arms also seed the abandoned draft that makes
-- the key a candidate; it is written directly before its arm runs, because one sweep takes every abandoned draft.
DO $$
DECLARE
  v_arm text;
  v_uid uuid;
  v_key uuid;
  v_str uuid;
BEGIN
  FOREACH v_arm IN ARRAY ARRAY['KR1', 'KR2', 'KR3', 'KR4', 'KR5', 'KR6', 'KR7', 'KR8', 'KR9'] LOOP
    v_uid := gen_random_uuid();
    INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
    VALUES (v_uid, '00000000-0000-0000-0000-000000000000', 'test-keyrace-' || v_uid || '@quantalyze.test', now(), now());
    INSERT INTO profiles (id, display_name, email)
    VALUES (v_uid, 'key race ' || v_uid, 'test-keyrace-' || v_uid || '@quantalyze.test')
    ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, email = EXCLUDED.email;
    INSERT INTO api_keys (user_id, exchange, label, api_key_encrypted, is_active)
    VALUES (v_uid, 'okx', 'key race ' || v_arm, 'enc-key', true) RETURNING id INTO v_key;
    INSERT INTO strategies (user_id, name) VALUES (v_uid, 'key race ' || v_arm) RETURNING id INTO v_str;
    IF v_arm IN ('KR5', 'KR6') THEN
      INSERT INTO csv_daily_returns (api_key_id, allocator_id, date, daily_return)
      VALUES (v_key, v_uid, current_date - 1, 0.01);
    END IF;
    INSERT INTO key_link_race_seed VALUES (v_arm, v_uid, v_key, v_str);
  END LOOP;
END
$$;

-- True as soon as session p_conn (backend p_pid) is SEEN waiting for backend p_by. False once it has answered without that, or
-- after 60 s. It looks at the state and never at a fixed time, so a slow machine only makes it take longer. The limit is no
-- risk for the 3 s lock_timeout of the removals: that one starts when the wait starts, and the wait is seen soon after.
CREATE FUNCTION pg_temp.seen_waiting(p_conn text, p_pid int, p_by int) RETURNS boolean
LANGUAGE plpgsql AS $f$
DECLARE
  v_from timestamptz := clock_timestamp();
BEGIN
  LOOP
    IF p_by = ANY(pg_blocking_pids(p_pid)) THEN RETURN true; END IF;
    IF dblink_is_busy(p_conn) = 0 OR clock_timestamp() > v_from + interval '60 seconds' THEN RETURN false; END IF;
    PERFORM pg_sleep(0.02);
  END LOOP;
END
$f$;

-- The connection of every session. JIT is off as on PROD: a server that has it compiles the plans of the sweep on each call
-- (enable_seqscan = off gives a full read a huge cost before PostgreSQL 18), which made the sweep slow on CI runners.
CREATE FUNCTION pg_temp.lane_dsn() RETURNS text LANGUAGE sql AS $f$
  SELECT format('host=127.0.0.1 port=%s dbname=%s user=%s options=''-c jit=off''', current_setting('port'), current_database(), current_user);
$f$;

-- Runs one race: p_first in session a, left open; p_second in session b; a commits; b answers. %1$, %2$ and %3$ in a
-- statement are the key, the strategy and the owner. p_second_as_service runs b without a signed-in user, as the cron
-- does. It raises no arm: it returns what happened.
CREATE FUNCTION pg_temp.key_link_race(p_arm text, p_first text, p_second text, p_second_as_service boolean)
RETURNS TABLE (waited boolean, answer text, live boolean, tomb boolean, linked boolean, took interval)
LANGUAGE plpgsql AS $f$
DECLARE
  cs       text := pg_temp.lane_dsn();
  r        key_link_race_seed;
  v_claims text;
  v_pid    int;
  v_pid_a  int;
  v_from   timestamptz;
  v_rows   text;
BEGIN
  SELECT * INTO STRICT r FROM key_link_race_seed s WHERE s.arm = p_arm;
  v_claims := json_build_object('sub', r.owner_id, 'role', 'authenticated')::text;
  PERFORM dblink_connect('kr_a', cs);
  PERFORM dblink_connect('kr_b', cs);
  PERFORM * FROM dblink('kr_a', format('SELECT set_config(%L, %L, false)', 'request.jwt.claims', v_claims)) AS x(v text);
  IF NOT p_second_as_service THEN
    PERFORM * FROM dblink('kr_b', format('SELECT set_config(%L, %L, false)', 'request.jwt.claims', v_claims)) AS x(v text);
  END IF;
  SELECT pid INTO v_pid FROM dblink('kr_b', 'SELECT pg_backend_pid()') AS x(pid int);
  SELECT pid INTO v_pid_a FROM dblink('kr_a', 'SELECT pg_backend_pid()') AS x(pid int);

  PERFORM dblink_exec('kr_a', 'BEGIN');
  PERFORM * FROM dblink('kr_a', format(p_first, r.key_id, r.strategy_id, r.owner_id)) AS x(v text);
  PERFORM dblink_send_query('kr_b', format(p_second, r.key_id, r.strategy_id, r.owner_id));
  v_from := clock_timestamp();
  waited := pg_temp.seen_waiting('kr_b', v_pid, v_pid_a);
  took := clock_timestamp() - v_from;
  PERFORM dblink_exec('kr_a', 'COMMIT');

  SELECT string_agg(x.v, ',') INTO v_rows FROM dblink_get_result('kr_b', false) AS x(v text);
  answer := COALESCE(v_rows, dblink_error_message('kr_b'));
  PERFORM dblink_disconnect('kr_a');
  PERFORM dblink_disconnect('kr_b');

  live   := EXISTS (SELECT 1 FROM api_keys k WHERE k.id = r.key_id AND k.deleted_at IS NULL AND k.api_key_encrypted IS NOT NULL);
  tomb   := EXISTS (SELECT 1 FROM api_keys k WHERE k.id = r.key_id AND k.deleted_at IS NOT NULL);
  linked := EXISTS (SELECT 1 FROM strategies s WHERE s.id = r.strategy_id AND s.api_key_id = r.key_id)
         OR EXISTS (SELECT 1 FROM strategy_keys m WHERE m.strategy_id = r.strategy_id AND m.api_key_id = r.key_id);
  RETURN NEXT;
END
$f$;

-- ===== ARM KR1 - a delete holds the key, then a strategy links it =====
-- RED-UNDER: the locking read of check_strategy_api_key_ownership in 20261221120000 becomes a plain read, so the link passes on the row version from before the tombstone.
-- RED-UNDER-M: {"arm":"KR1","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"     AND k.user_id = NEW.user_id\n     FOR SHARE;","replace":"     AND k.user_id = NEW.user_id;","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR1',
    'SELECT delete_allocator_api_key(%1$L)::text',
    'UPDATE strategies SET api_key_id = %1$L WHERE id = %2$L RETURNING id::text', false);
  IF NOT (t.tomb AND NOT t.linked) OR position('KEY_DELETED' IN t.answer) = 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR1): The key must be a tombstone and the strategy must not hold it: a strategy must never point at a key that has no credentials. The second session must be refused with KEY_DELETED. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR1-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ===== ARM KR2 - a delete holds the key, then a composite adds it as a member =====
-- RED-UNDER: the locking read of enforce_strategy_keys_owner_coherence in 20261221120000 becomes a plain read.
-- RED-UNDER-M: {"arm":"KR2","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"FROM api_keys WHERE id = NEW.api_key_id FOR SHARE;","replace":"FROM api_keys WHERE id = NEW.api_key_id;","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR2',
    'SELECT delete_allocator_api_key(%1$L)::text',
    'INSERT INTO strategy_keys (strategy_id, api_key_id, owner_id, seq, window_start) VALUES (%2$L, %1$L, %3$L, 1, current_date - 30) RETURNING id::text', false);
  IF NOT (t.tomb AND NOT t.linked) OR position('KEY_DELETED' IN t.answer) = 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR2): The key must be a tombstone and the strategy must not hold it: a strategy must never point at a key that has no credentials. The second session must be refused with KEY_DELETED. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR2-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ===== ARM KR3 - a strategy links the key, then a delete runs =====
-- RED-UNDER: delete_allocator_api_key in 20261221120000 reads the key row without locking it, so its link check runs before the link has committed.
-- RED-UNDER-M: {"arm":"KR3","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"   WHERE id = p_api_key_id\n     AND user_id = v_uid\n     FOR UPDATE;","replace":"   WHERE id = p_api_key_id\n     AND user_id = v_uid;","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR3',
    'UPDATE strategies SET api_key_id = %1$L WHERE id = %2$L RETURNING id::text',
    'SELECT delete_allocator_api_key(%1$L)::text', false);
  IF NOT (t.live AND t.linked) OR position('KEY_LINKED_TO_STRATEGY' IN t.answer) = 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR3): The link committed first, so the key must still be live with its credentials and the strategy must still hold it. The second session must be refused with KEY_LINKED_TO_STRATEGY. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR3-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ===== ARM KR4 - a composite adds the key as a member, then a delete runs =====
-- RED-UNDER: the one link predicate in 20261221120000 forgets strategy_keys.
-- RED-UNDER-M: {"arm":"KR4","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"      OR EXISTS (SELECT 1 FROM public.strategy_keys sk WHERE sk.api_key_id = p_api_key_id);","replace":";","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR4',
    'INSERT INTO strategy_keys (strategy_id, api_key_id, owner_id, seq, window_start) VALUES (%2$L, %1$L, %3$L, 1, current_date - 30) RETURNING id::text',
    'SELECT delete_allocator_api_key(%1$L)::text', false);
  IF NOT (t.live AND t.linked) OR position('KEY_LINKED_TO_STRATEGY' IN t.answer) = 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR4): The link committed first, so the key must still be live with its credentials and the strategy must still hold it. The second session must be refused with KEY_LINKED_TO_STRATEGY. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR4-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ===== ARM KR5 - a strategy links the key, then the discard of a draft on it sweeps the key =====
-- RED-UNDER: delete_api_key_if_unreferenced in 20261222010000 reads the key row without locking it.
-- RED-UNDER-M: {"arm":"KR5","apply":[{"kind":"edit","file":"supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql","find":"     )\n     FOR UPDATE;","replace":"     );","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR5',
    'UPDATE strategies SET api_key_id = %1$L WHERE id = %2$L RETURNING id::text',
    'SELECT delete_api_key_if_unreferenced(%1$L)::text', false);
  IF NOT (t.live AND t.linked) THEN
    RAISE EXCEPTION 'TEST FAILED (KR5): The link committed first, so the key must still be live with its credentials and the strategy must still hold it. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR5-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ===== ARM KR6 - a strategy links a key WITH a history, then the nightly sweep reaches it =====
DO $$
BEGIN
  INSERT INTO strategies (user_id, name, api_key_id, source, status, created_at)
  SELECT s.owner_id, 'abandoned ' || s.arm, s.key_id, 'wizard', 'draft', now() - interval '31 days'
    FROM key_link_race_seed s WHERE s.arm = 'KR6';
  -- Untouched for 31 days. The stamp trigger owns draft_edited_at, so it is switched off for this one write.
  ALTER TABLE strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE strategies SET draft_edited_at = now() - interval '31 days' WHERE name = 'abandoned KR6';
  ALTER TABLE strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
END
$$;
-- RED-UNDER: the sweep loop in 20261224056200 no longer locks the key row, so its second check also runs before the link has committed.
-- RED-UNDER-M: {"arm":"KR6","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":" AND k.deleted_at IS NULL FOR UPDATE OF k;","replace":" AND k.deleted_at IS NULL;","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR6',
    'UPDATE strategies SET api_key_id = %1$L WHERE id = %2$L RETURNING id::text',
    'SELECT cleanup_abandoned_wizard_drafts()::text', true);
  IF NOT (t.live AND t.linked) THEN
    RAISE EXCEPTION 'TEST FAILED (KR6): The link committed first, so the key must still be live with its credentials and the strategy must still hold it. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR6-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ===== ARM KR7 - a strategy links a key with NO history, then the nightly sweep reaches it =====
DO $$
BEGIN
  INSERT INTO strategies (user_id, name, api_key_id, source, status, created_at)
  SELECT s.owner_id, 'abandoned ' || s.arm, s.key_id, 'wizard', 'draft', now() - interval '31 days'
    FROM key_link_race_seed s WHERE s.arm = 'KR7';
  -- Untouched for 31 days. The stamp trigger owns draft_edited_at, so it is switched off for this one write.
  ALTER TABLE strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE strategies SET draft_edited_at = now() - interval '31 days' WHERE name = 'abandoned KR7';
  ALTER TABLE strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
END
$$;
-- RED-UNDER: put the shipped step 3 back in front of the loop in 20261224056200: one DELETE whose probes run before its row lock. This is the defect the migration fixes.
-- RED-UNDER-M: {"arm":"KR7","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":"  swept_keys := 0;\n","replace":"  WITH swept AS (\n    DELETE FROM api_keys k\n     WHERE k.id = ANY(v_candidate_keys)\n       AND NOT EXISTS (SELECT 1 FROM strategies        s  WHERE s.api_key_id  = k.id)\n       AND NOT EXISTS (SELECT 1 FROM strategy_keys     sk WHERE sk.api_key_id = k.id)\n       AND NOT EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = k.id)\n       AND NOT public._api_key_has_history(k.id)\n     RETURNING 1\n  )\n  SELECT count(*)::int INTO swept_keys FROM swept;\n","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR7',
    'UPDATE strategies SET api_key_id = %1$L WHERE id = %2$L RETURNING id::text',
    'SELECT cleanup_abandoned_wizard_drafts()::text', true);
  IF NOT (t.live AND t.linked) THEN
    RAISE EXCEPTION 'TEST FAILED (KR7): The link committed first, so the key must still be live with its credentials and the strategy must still hold it. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR7-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ===== ARM KR8 - the nightly sweep does not wait for a key that is in use =====
-- A live strategy already holds the key when the draft on it is abandoned, and another session share-locks the key row, as
-- any save of that strategy's key does. The sweep must pass it by without waiting: a lock it does not need can time the
-- whole sweep out, and can deadlock with a save that takes two such keys in the other order.
DO $$
BEGIN
  UPDATE strategies s SET api_key_id = r.key_id FROM key_link_race_seed r WHERE r.arm = 'KR8' AND s.id = r.strategy_id;
  INSERT INTO strategies (user_id, name, api_key_id, source, status, created_at)
  SELECT s.owner_id, 'abandoned ' || s.arm, s.key_id, 'wizard', 'draft', now() - interval '31 days'
    FROM key_link_race_seed s WHERE s.arm = 'KR8';
  -- Untouched for 31 days. The stamp trigger owns draft_edited_at, so it is switched off for this one write.
  ALTER TABLE strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE strategies SET draft_edited_at = now() - interval '31 days' WHERE name = 'abandoned KR8';
  ALTER TABLE strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
END
$$;
-- RED-UNDER: remove the first check from the sweep loop in 20261224056200, so the key is locked before it is judged.
-- RED-UNDER-M: {"arm":"KR8","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":"    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key);\n","replace":"","occurrences":2,"nth":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR8',
    'SELECT id::text FROM api_keys WHERE id = %1$L FOR SHARE',
    'SELECT cleanup_abandoned_wizard_drafts()::text', true);
  IF t.waited OR NOT (t.live AND t.linked) THEN
    RAISE EXCEPTION 'TEST FAILED (KR8): the sweep must leave a key that a live strategy holds alone without waiting for its row lock. Read: waited %, answer %, live %, linked %.', t.waited, t.answer, t.live, t.linked;
  END IF;
END
$$;

-- ===== ARM KR9 - an owner saves the key windows of an old composite draft, then the nightly sweep reaches it =====
-- The save (the shape of set_wizard_composite_members: it replaces the members) only share-locks the draft. The draft and
-- its key came 31 days ago, so only the windows being saved right now keep it.
DO $$
BEGIN
  UPDATE api_keys k SET created_at = now() - interval '31 days' FROM key_link_race_seed r WHERE r.arm = 'KR9' AND k.id = r.key_id;
  INSERT INTO strategy_keys (strategy_id, api_key_id, owner_id, seq, window_start, created_at)
  SELECT r.strategy_id, r.key_id, r.owner_id, 1, current_date - 30, now() - interval '31 days' FROM key_link_race_seed r WHERE r.arm = 'KR9';
  ALTER TABLE strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE strategies s SET source = 'wizard', status = 'draft', created_at = now() - interval '31 days', draft_edited_at = now() - interval '31 days'
    FROM key_link_race_seed r WHERE r.arm = 'KR9' AND s.id = r.strategy_id;
  ALTER TABLE strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
END
$$;
-- RED-UNDER: drop step 0 of 20261224056200, so the DELETE itself waits for the save and then takes the draft: a wait on a row that was only share-locked re-checks nothing.
-- RED-UNDER-M: {"arm":"KR9","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":"  PERFORM 1 FROM strategies s WHERE s.id = ANY(v_drafts) ","replace":"  PERFORM 1 FROM strategies s WHERE FALSE AND s.id = ANY(v_drafts) ","occurrences":1}]}
DO $$
DECLARE
  t record;
BEGIN
  SELECT * INTO t FROM pg_temp.key_link_race('KR9',
    'WITH gone AS (DELETE FROM strategy_keys WHERE strategy_id = %2$L) INSERT INTO strategy_keys (strategy_id, api_key_id, owner_id, seq, window_start) VALUES (%2$L, %1$L, %3$L, 2, current_date - 20) RETURNING id::text',
    'SELECT cleanup_abandoned_wizard_drafts()::text', true);
  IF NOT (t.live AND t.linked) THEN
    RAISE EXCEPTION 'TEST FAILED (KR9): The owner saved the key windows of this draft before the sweep took it, so the draft must still be there with its key. Read: answer %, live %, tombstone %, linked %.', t.answer, t.live, t.tomb, t.linked;
  END IF;
  IF NOT t.waited THEN
    RAISE EXCEPTION 'TEST FAILED (KR9-SETUP): the second session never waited for the first, so the two transactions did not overlap and nothing below was observed (it answered %, after %).', t.answer, t.took;
  END IF;
END
$$;

-- ----- THE SWEEP UNDER A STATEMENT TIMEOUT ---------------------------------
-- The cron calls the sweep through the API, as one statement with a timeout; passing it rolls back the drafts of everybody.
-- A signed-in user can make a draft of their own that heavy (rows under it are not limited). Here a trigger makes it slow
-- instead: kr_slow says how long the delete of a draft takes.
CREATE TABLE public.kr_slow (strategy_id uuid PRIMARY KEY, seconds numeric NOT NULL);
-- Counts the slow deletes that began. A sequence, because a run that is rolled back must leave its mark too.
CREATE SEQUENCE public.kr_slow_started;
CREATE FUNCTION public.kr_slow_delete() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE r public.kr_slow;
BEGIN
  SELECT * INTO r FROM public.kr_slow k WHERE k.strategy_id = OLD.id;
  IF FOUND THEN PERFORM nextval('public.kr_slow_started'); PERFORM pg_sleep(r.seconds); END IF;
  RETURN OLD;
END
$f$;
CREATE TRIGGER kr_slow_delete BEFORE DELETE ON public.strategies FOR EACH ROW EXECUTE FUNCTION public.kr_slow_delete();

-- Seeds p_drafts abandoned drafts for a new owner and returns the ids. The ids sort before every random one, so an order by
-- id would always take them first.
CREATE FUNCTION pg_temp.slow_drafts(p_group int, p_drafts int, p_seconds numeric) RETURNS uuid[]
LANGUAGE plpgsql AS $f$
DECLARE
  v_uid uuid := gen_random_uuid();
  v_ids uuid[];
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_uid, '00000000-0000-0000-0000-000000000000', 'test-keyrace-' || v_uid || '@quantalyze.test', now(), now());
  INSERT INTO profiles (id, display_name, email) VALUES (v_uid, 'key race ' || v_uid, 'test-keyrace-' || v_uid || '@quantalyze.test')
  ON CONFLICT (id) DO NOTHING;
  SELECT array_agg(('00000000-0000-0000-' || lpad(p_group::text, 4, '0') || '-' || lpad(g::text, 12, '0'))::uuid) INTO v_ids FROM generate_series(1, p_drafts) g;
  INSERT INTO strategies (id, user_id, name, status, source, created_at)
  SELECT x, v_uid, 'slow ' || x, 'draft', 'wizard', now() - interval '31 days' FROM unnest(v_ids) x;
  ALTER TABLE strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE strategies SET draft_edited_at = now() - interval '31 days' WHERE id = ANY(v_ids);
  ALTER TABLE strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
  IF p_seconds > 0 THEN INSERT INTO kr_slow SELECT x, p_seconds FROM unnest(v_ids) x; END IF;
  RETURN v_ids;
END
$f$;

-- One nightly run: a statement of its own, on its own connection, with the given timeout. Returns the row as JSON text, or the
-- first line of the error.
CREATE FUNCTION pg_temp.nightly_run(p_timeout text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_answer text;
BEGIN
  PERFORM dblink_connect('kr_n', pg_temp.lane_dsn());
  PERFORM dblink_exec('kr_n', format('SET statement_timeout = %L', p_timeout));
  SELECT string_agg(x.v, ',') INTO v_answer
    FROM dblink('kr_n', 'SELECT to_jsonb(c)::text FROM cleanup_abandoned_wizard_drafts() c', false) AS x(v text);
  v_answer := COALESCE(v_answer, split_part(dblink_error_message('kr_n'), E'\n', 1));
  PERFORM dblink_disconnect('kr_n');
  RETURN v_answer;
END
$f$;

-- A short statement timeout for this machine: one second more than three times what a run with nothing to delete takes here.
CREATE FUNCTION pg_temp.short_timeout() RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_from timestamptz := clock_timestamp();
BEGIN
  PERFORM pg_temp.nightly_run('0');
  RETURN (1000 + 3 * ceil(extract(epoch FROM clock_timestamp() - v_from) * 1000))::int || 'ms';
END
$f$;

-- ===== ARM KR10 - one draft that is too heavy for the timeout does not undo the run =====
-- RED-UNDER: 20261224056200 no longer catches the timeout, so it ends the run and rolls back what the run had deleted.
-- RED-UNDER-M: {"arm":"KR10","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":"    WHEN query_canceled THEN\n","replace":"    WHEN division_by_zero THEN\n","occurrences":1}]}
DO $$
DECLARE
  v_timeout text := pg_temp.short_timeout();
  v_other uuid[] := pg_temp.slow_drafts(1, 1, 0);
  v_heavy uuid[] := pg_temp.slow_drafts(2, 1, 30);
  v_answer text;
  v_seen bigint := 0;
  v_now bigint;
BEGIN
  -- The order is random: the heavy draft comes first in every second run and ends it. Twenty times in a row is one in a million.
  -- A night that was over before the heavy draft was tried, on a slow machine, is a lost night and no verdict.
  FOR i IN 1..20 LOOP
    COMMIT;
    v_answer := pg_temp.nightly_run(v_timeout);
    SELECT CASE WHEN q.is_called THEN q.last_value ELSE 0 END INTO v_now FROM public.kr_slow_started q;
    CONTINUE WHEN v_now = v_seen;
    v_seen := v_now;
    IF v_answer NOT LIKE '{%' OR (v_answer::jsonb -> 'blocked_drafts') IS DISTINCT FROM to_jsonb(v_heavy) THEN
      RAISE EXCEPTION 'TEST FAILED (KR10): a draft that runs into the statement timeout must be kept and named, and must not end the run with an error (answer %).', v_answer;
    END IF;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM strategies WHERE id = ANY(v_other));
  END LOOP;
  IF EXISTS (SELECT 1 FROM strategies WHERE id = ANY(v_other)) OR NOT EXISTS (SELECT 1 FROM strategies WHERE id = ANY(v_heavy)) THEN
    RAISE EXCEPTION 'TEST FAILED (KR10): the draft of the other owner must be gone after twenty nights and the heavy one must still be there (last answer %).', v_answer;
  END IF;
  TRUNCATE kr_slow;
  DELETE FROM strategies WHERE id = ANY(v_heavy);
END
$$;

-- ===== ARM KR11 - a run starts no further draft once it is 4 seconds old =====
-- The rest of the timeout is for the draft that is running and for the keys, which are removed after the last draft.
-- RED-UNDER: remove the time limit of the loop in 20261224056200. The run then goes on and takes all three.
-- RED-UNDER-M: {"arm":"KR11","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":"    IF deleted_drafts + cardinality(blocked_drafts) > 0 AND clock_timestamp() > v_started + interval '4 seconds' THEN\n","replace":"    IF FALSE THEN\n","occurrences":1}]}
DO $$
DECLARE
  v_ids uuid[] := pg_temp.slow_drafts(3, 3, 2.1);
  v_answer text;
  v_left int;
BEGIN
  COMMIT;
  v_answer := pg_temp.nightly_run('60s');
  SELECT count(*) INTO v_left FROM strategies WHERE id = ANY(v_ids);
  -- Two of them take over 4 s, so the third never starts. A slow machine may stop after the first: that is the same rule.
  IF v_left NOT IN (1, 2) OR v_answer NOT LIKE '{%' OR v_answer::jsonb -> 'blocked_drafts' IS DISTINCT FROM '[]'::jsonb
     OR v_answer::jsonb -> 'stopped_early' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (KR11): with 2.1 s per draft a run must not take all three, must leave the rest for the next night, unnamed, and say that it stopped early (answer %, left % expected 1 or 2).', v_answer, v_left;
  END IF;
  TRUNCATE kr_slow;
  DELETE FROM strategies WHERE id = ANY(v_ids);
END
$$;

-- ===== ARM KR12 - slow drafts of one owner do not come first every night =====
-- Twenty drafts of one owner are too heavy for the timeout, so each ends the run it comes first in and never goes. The one
-- draft of the other owner comes before them in every second run, so it must have its turn within twenty nights.
-- RED-UNDER: order the drafts by id again in 20261224056200. The same slow draft then comes first in every run.
-- RED-UNDER-M: {"arm":"KR12","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":"array_agg(c.id ORDER BY c.nth_of_owner, random())","replace":"array_agg(c.id ORDER BY c.id)","occurrences":1}]}
DO $$
DECLARE
  v_timeout text := pg_temp.short_timeout();
  v_slow uuid[] := pg_temp.slow_drafts(4, 20, 60);
  v_other uuid[] := pg_temp.slow_drafts(5, 1, 0);
  v_answer text;
BEGIN
  FOR i IN 1..20 LOOP
    COMMIT;
    v_answer := pg_temp.nightly_run(v_timeout);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM strategies WHERE id = ANY(v_other));
  END LOOP;
  IF EXISTS (SELECT 1 FROM strategies WHERE id = ANY(v_other)) THEN
    RAISE EXCEPTION 'TEST FAILED (KR12): the slow drafts of one owner used up twenty nights and the draft of the other owner was never reached (last answer %).', v_answer;
  END IF;
  TRUNCATE kr_slow;
  DELETE FROM strategies WHERE id = ANY(v_slow);
END
$$;

-- ===== ARM KR13 - a run always tries one draft, however late it is =====
-- Choosing and locking the drafts takes time too. Were the limit checked before the first draft, a run that is late there
-- would delete nothing, night after night. Four sessions hold one draft each. Each lets go 1.1 s after the run was SEEN to wait
-- for it, so the run is at least 4.4 s old at its first draft on any machine, and no single wait comes near its 3 s lock timeout.
-- RED-UNDER: check the time before the first draft as well in 20261224056200.
-- RED-UNDER-M: {"arm":"KR13","apply":[{"kind":"edit","file":"supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","find":"    IF deleted_drafts + cardinality(blocked_drafts) > 0 AND clock_timestamp()","replace":"    IF clock_timestamp()","occurrences":1}]}
DO $$
DECLARE
  cs text := pg_temp.lane_dsn();
  v_ids uuid[] := pg_temp.slow_drafts(6, 4, 0);
  v_pid int;
  v_by int[] := '{}';
  v_answer text;
  v_left int;
BEGIN
  COMMIT;
  PERFORM dblink_connect('kr_n', cs);
  SELECT x.p INTO v_pid FROM dblink('kr_n', 'SELECT pg_backend_pid()') AS x(p int);
  FOR i IN 1..4 LOOP
    PERFORM dblink_connect('kr_h' || i, cs);
    v_by := v_by || (SELECT x.p FROM dblink('kr_h' || i, 'SELECT pg_backend_pid()') AS x(p int));
    PERFORM dblink_exec('kr_h' || i, 'BEGIN');
    PERFORM * FROM dblink('kr_h' || i, format('SELECT id::text FROM strategies WHERE id = %L FOR UPDATE', v_ids[i])) AS x(v text);
  END LOOP;
  PERFORM dblink_send_query('kr_n', 'SELECT to_jsonb(c)::text FROM cleanup_abandoned_wizard_drafts() c');
  FOR i IN 1..4 LOOP
    IF NOT pg_temp.seen_waiting('kr_n', v_pid, v_by[i]) THEN
      RAISE EXCEPTION 'TEST FAILED (KR13-SETUP): the run never waited for the session that holds draft %, so it was not made late.', i;
    END IF;
    PERFORM pg_sleep(1.1);
    PERFORM dblink_exec('kr_h' || i, 'COMMIT');
    PERFORM dblink_disconnect('kr_h' || i);
  END LOOP;
  SELECT string_agg(x.v, ',') INTO v_answer FROM dblink_get_result('kr_n', false) AS x(v text);
  v_answer := COALESCE(v_answer, split_part(dblink_error_message('kr_n'), E'\n', 1));
  PERFORM dblink_disconnect('kr_n');
  SELECT count(*) INTO v_left FROM strategies WHERE id = ANY(v_ids);
  IF v_left <> 3 OR v_answer NOT LIKE '{%' OR v_answer::jsonb -> 'stopped_early' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (KR13): a run that is already late must still take one of the four drafts and say that it stopped early (answer %, left % expected 3).', v_answer, v_left;
  END IF;
END
$$;

DO $$
BEGIN
  RAISE NOTICE 'ALL 13 ARMS EXECUTED (KR1, KR2, KR3, KR4, KR5, KR6, KR7, KR8, KR9, KR10, KR11, KR12, KR13)';
END
$$;
