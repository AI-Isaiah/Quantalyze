-- Test for migration 20261221120000_key_lifecycle_tombstone.sql: a delete is a TOMBSTONE that keeps
-- the row and its history and wipes every credential. Phase 294 KEYREMOVAL, PR1, plan 02
-- (requirement KEY-02, and KEY-01 for delete).
--
-- WHY THIS FILE EXISTS. Deleting a key on Profile -> Exchanges used to erase the api_keys row and, with
-- it, the key's daily returns, nav marks, flow prices and clock readings through the foreign-key cascades,
-- and a delete of the last key wiped the allocator's derived series too. P-10 (founder): a delete removes
-- the credentials and KEEPS the key's history. So the delete now stamps deleted_at, wipes the five
-- credential columns, keeps the row and everything that hangs off it, and enqueues the allocator compose
-- in the same transaction. Three CHECKs on api_keys are the backstop for every writer the RPC does not
-- control: a live row has a credential, a tombstone is departed, a tombstone holds no credential. Account
-- erasure stays a TRUE delete. This gate re-reads the posture AND the behaviour on every run: a later
-- migration that deletes a history row on a user delete, leaves a secret on a tombstone, lets a tombstone
-- be revived, mints a second delete overload, or hands the private writer to an API role goes RED here.
--
-- THE LOCKED CONTRACT (plan 02). public.delete_allocator_api_key(p_api_key_id uuid,
-- p_cascade_holdings boolean DEFAULT false, p_history_inclusion text DEFAULT NULL) RETURNS integer,
-- SECURITY DEFINER, search_path public, pg_temp, lock_timeout 3s; PUBLIC and anon hold no EXECUTE,
-- authenticated and service_role do. It returns 0 (p_cascade_holdings is accepted and ignored). The
-- private public._tombstone_api_key(p_api_key_id uuid, p_history_inclusion text DEFAULT NULL) RETURNS
-- boolean: no API role holds EXECUTE. api_keys.deleted_at timestamptz, api_key_encrypted nullable, the
-- three CHECKs api_keys_credential_required_unless_deleted, api_keys_tombstone_is_departed,
-- api_keys_tombstone_has_no_credentials, and GRANT SELECT (deleted_at) to authenticated.
--
-- THE ARMS, in the order they are listed AND executed. The order is LOAD-BEARING: the mutation runner
-- reads the arm that raised FIRST, so each arm's twin must make its own arm the first to raise.
--   FN-ONE-DELETE       exactly one delete overload and the three-argument form resolves.
--   FN-ARGS-DELETE, FN-SECDEF-DELETE, FN-PATH-DELETE, FN-LOCKTIMEOUT-DELETE   catalogue.
--   ACL-DELETE-PUBLIC, -ANON, -AUTH, -SVC   EXECUTE on the delete.
--   ACL-TOMBSTONE-PUBLIC, -ANON, -AUTH, -SVC   EXECUTE on the private writer: nobody holds it.
--   COL-DELETED-AT      authenticated may read the new column.
--   KD-TOMBSTONE-SHAPE  a delete leaves the row, deleted_at and the departure stamped, all five credential
--                       columns NULL, and the identity columns and kek_version untouched.
--   KD-HISTORY-KEPT     a delete erases no history row (daily returns, nav marks, flow prices, clock readings,
--                       holdings, the derived series), with the cascade flag true.
--   KD-NO-LAST-KEY-WIPE deleting the only key wipes no derived series.
--   KD-ENQUEUE          a delete enqueues one in-flight compose created in the same transaction.
--   KD-IDEMPOTENT       a second delete of a tombstone changes and enqueues nothing.
--   KD-SET-DEPARTED     set_departed_key_history_inclusion still works on a tombstone.
--   KD-INCLUDE-ARG      the history choice rides the delete; an invalid one raises 22023 with nothing written.
--   KD-OWNER            a non-owner, or no caller, gets 42501 and nothing happens.
--   KD-DISCONNECT-NOOP  disconnect on a tombstone returns false and enqueues nothing.
--   KD-CHECK-CRED-REQUIRED, KD-CHECK-DEPARTED, KD-CHECK-NO-CRED   each CHECK refuses its direction.
--   KD-SANITIZE-HOLDINGS (plan 05 amendment, D-02-1) sanitize_user erases a user whose live key has holdings (it raised 23503).
--   KD-LIFECYCLE-KEEPS-DERIVED (Phase 303) a disconnect and a reconnect outside an erasure change no derived row.
--   KD-SANITIZE-DERIVED, -FAMILIES, -CONTROL (Phase 303) sanitize_user erases the subject's derived book, every row
--                       family of it, and leaves another allocator's alone.
--   KD-ERASED-WRITE-DROPPED, KD-ERASED-WRITE-LIVE-NAME, KD-ERASED-WRITE-RENAMED, KD-ERASED-WRITE-LOCK, KD-SANITIZE-REPEAT (Phase 303) a late worker write for an erased user
--                       is dropped, the drop takes the profile lock, and a second erasure call removes a leftover row.
--   KD-SANITIZE-SCENARIOS, -CONTROL (Phase 303) the subject's scenarios and share links go, another user's stay.
--   KD-ERASED-SCENARIO-DROPPED (Phase 303) an insert of a scenario for an erased user leaves no row.
--   KD-SANITIZE-REPEAT-SCENARIOS (Phase 303) a second erasure call removes a scenario saved after the first.
--   KD-ERASURE-SANITIZE, KD-ERASURE-AUTH   account erasure (sanitize_user, the auth.users cascade) still
--                       removes a tombstone and its history; a control user is untouched.
--   KD-SLOT-FREED       a tombstone frees the venue-account slot for a new key.
--   KD-RECONNECT-REFUSED (plan 04) reconnect of a tombstone raises 55000 KEY_DELETED, changes nothing and queues nothing.
--   KD-SWEEP-IFUNREF-HISTORY (plan 05) the draft route's sweep tombstones a key with history instead of erasing it.
--   KD-SWEEP-IFUNREF-NOHISTORY, -LINKED, -OWNER, -TOMBSTONE (plan 05) the same sweep still hard-deletes a history-free key, leaves a
--                       strategy-linked key, another user's key and an existing tombstone alone.
--   KD-SWEEP-IFUNREF-HOLDINGS (migration 20261222010000) the same sweep leaves a key that carries holdings alone, with a history or without.
--   KD-HISTORY-NAV, KD-HISTORY-KEYINPUTS (plan 05) a key whose only history is a nav mark, or a key_inputs row, is tombstoned.
--   KD-SWEEP-NO-ENQUEUE (plan 05) neither sweep queues a compose. It runs BEFORE the other cron arms so its twin names it first.
--   KD-SWEEP-CRON-HISTORY, KD-SWEEP-CRON-NOHISTORY (plan 05) the cron tombstones an abandoned draft's key with history and still
--                       hard-deletes a history-free one.
--   KD-SWEEP-CRON-SPARE-STRATEGIES, KD-SWEEP-CRON-SPARE-SK, KD-SWEEP-CRON-SPARE-HOLDINGS (PR1 review WR-02) the cron leaves a key with history LIVE
--                       (deleted_at NULL, credentials kept: a tombstone also keeps its row) when a surviving strategy links it, a surviving
--                       composite lists it, or it carries holdings. Each twin edits both checks of the loop (before and after the
--                       row lock), because either one alone still spares the key.
--   KD-SWEEP-CRON-NOHIST-STRATEGIES, -SK, -HOLDINGS (PR1 review round 2, R2-01) the history-FREE twins of the three arms above: the hard
--                       delete spares a key that a surviving strategy links, a surviving composite lists, or that carries holdings.
--                       Each twin blinds the check for history-free keys only, so the three arms above stay green under it.
--   KD-SWEEP-CRON-RECHECK-LINK (PR1 review round 2, R2-03) a link written AFTER the sweep cursor opened (a test-local AFTER UPDATE
--                       trigger links the second candidate when the first is tombstoned) still spares the key: only a check
--                       inside the loop, which reads a fresh snapshot, can see it. The two-backend race is test_key_link_race.sql.
--   KD-SWEEP-CRON-SHARE-BATCH (migration 20261224052000) a run over more than ten candidates also sweeps a key whose account-share
--                       marker an earlier delete of the same run cleared.
--   KD-SWEEP-CRON-OLDER-KEY, -OLDER-MEMBER, -SAME-TIME-KEY, -SAME-TIME-MEMBER (migration 20261224055000) a key connected before the
--                       abandoned draft (single key, composite member) is kept; one created in the draft's own transaction is swept.
--   KD-SWEEP-CRON-SUBMITTED, -EDITED, -WINDOW, -EDITED-WINDOWS, -WORKER-WRITE (same migration) a strategy that was ever submitted is
--                       never swept; a draft is swept 30 days after its last edit, key windows included; a job's write is no edit.
--   KD-SWEEP-CRON-BLOCKED, -BLOCKED-REPORT, -OWNER-CAP, -CAP-TURN, -KEY-INDEX, -NO-FULL-READ (migration 20261224056200) a draft that a foreign key refuses to let go is kept
--                       and named while the drafts of other owners go; one run takes at most 50 drafts of one owner, not the same
--                       50 every night; a key is
--                       looked up by index in the two tables that link it.
--   ACL-HAS-HISTORY-PUBLIC, -ANON, -AUTH, -SVC (plan 05) nobody holds EXECUTE on the private history predicate.
--
-- WHY THE ARMS ARE IN THIS ORDER (each twin must make ITS arm the first failure):
--   * The catalogue arms come BEFORE every behaviour arm. The FN-ARGS-DELETE twin replaces the function
--     with one that does nothing, which would turn the first behaviour arm red if it ran earlier.
--   * KD-TOMBSTONE-SHAPE is the first arm that calls the delete, so the twin that breaks the delete for
--     everything after it (a surviving nonce) names it first. KD-HISTORY-KEPT's twin deletes the key row,
--     which KD-TOMBSTONE-SHAPE would name first, so that twin NEUTERS KD-TOMBSTONE-SHAPE.
--   * KD-NO-LAST-KEY-WIPE is a single-key case and KD-HISTORY-KEPT a two-key case, so the last-key wipe
--     twin does not fire in the earlier arm. KD-SET-DEPARTED runs before KD-INCLUDE-ARG: its twin forbids
--     history_inclusion = include on a tombstone, which KD-INCLUDE-ARG stores.
--   * KD-ERASURE-AUTH shares KD-ERASURE-SANITIZE's twin and NEUTERS it for the same reason.
--   * KD-IDEMPOTENT marks the first compose done: the enqueue dedup would otherwise fold a second enqueue
--     into the pending row and hide it.
--
-- ⭐ D-02-1 (plan 05 amendment, FIXED). sanitize_user used to delete a user's api_keys with no
-- allocator_holdings delete ahead of it, and the holdings foreign key is RESTRICT, so it raised 23503 for any user
-- whose key (LIVE or tombstone alike) had a holdings row. Since a key delete became a tombstone that KEEPS the
-- holdings, that reached every user who had deleted a key. Migration STEP 16 deletes the subject's holdings first.
-- KD-SANITIZE-HOLDINGS (live keys only, so its twin names it first) and KD-ERASURE-SANITIZE (a tombstone AND a live
-- key, both with holdings) hold it. KD-ERASURE-AUTH carries holdings through the auth.users cascade.
--
-- ⛔ THE SUPAUTILS RULE. No arm switches role (CLAUDE.md interim operating rule: a role switch followed
-- by a call to a function the role may not EXECUTE kills the backend on older Supabase images). Callers
-- are impersonated the way test_key_lifecycle_recompute.sql does it: request.jwt.claims carries sub + role
-- and the SECURITY DEFINER RPCs read auth.uid(). The private writer is called only through the delete and
-- its denial is read by CATALOGUE (has_function_privilege), never by a refused call.
--
-- ⛔ NO SKIP-WHEN-UNAPPLIED BRANCH. If the migration is absent, to_regprocedure answers NULL and
-- FN-ONE-DELETE fails by name. A gate that skipped when its migration was missing would pass on exactly
-- the database it exists to catch.
--
-- TEST is shared. Every assertion is about this file's own seeded ids, never a global count. Emails sit
-- on the reserved test domain and everything runs inside the BEGIN ... ROLLBACK frame.
--
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL `DO $$ ... $$` with RAISE EXCEPTION on failure and
-- RAISE NOTICE on pass. Lint R1: an exception handler only records state; every assertion is read after
-- the handler's END. The pg_temp helpers below raise no arm, so the DO block holds every TEST FAILED
-- raise directly.
--
-- Usage:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_key_lifecycle_tombstone.sql
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each prose RED-UNDER below carries an adjacent RED-UNDER-M object that
-- scripts/mutation-runner executes (schema in scripts/mutation-runner/GRAMMAR.md). The setup list is what
-- the lane applies before this gate, in order. It carries the history tables a delete must keep (per-key
-- daily returns, nav marks, flow prices, server clock readings, allocator holdings, the derived series),
-- the real sanitize_user and its dependencies, and this migration LAST. Catalogue and ACL twins are
-- post-apply `sql` steps (an `edit` of the migration would trip its own verify block during the apply);
-- behaviour twins are `edit` steps on the function bodies, because the verify block asserts no body text.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/23-fixture-contact-requests.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","scripts/pg-lane/fixtures/27-fixture-strategy-analytics-computation-error.sql","supabase/migrations/20260410225609_strategy_api_key_tenant_check.sql","supabase/migrations/20260410225610_sec005_follow_ups.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","scripts/pg-lane/fixtures/37-fixture-side-compute-job-kinds.sql","scripts/pg-lane/fixtures/36-fixture-compute-jobs-claim-token.sql","scripts/pg-lane/fixtures/44-fixture-compute-jobs-reclaim-count.sql","supabase/migrations/20260416125430_contact_request_metadata.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260420213754_allocator_equity_snapshots.sql","supabase/migrations/20260422101911_api_keys_disconnected_at.sql","supabase/migrations/20260510175507_process_key_long_compute_job_kinds_repair.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260515210300_scoring_weight_overrides_high_hardening.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","supabase/migrations/20260522111839_csv_daily_returns.sql","supabase/migrations/20260522111858_compute_analytics_from_csv_kind.sql","supabase/migrations/20260525074649_compute_jobs_kind_check_extend_csv.sql","supabase/migrations/20260527102050_replace_allocator_equity_snapshots.sql","supabase/migrations/20260529160000_allocator_equity_pre_terminus_flag.sql","supabase/migrations/20260602183000_b5b_api_key_delete_atomicity.sql","supabase/migrations/20260510173116_strategies_fingerprint_compute_similarity.sql","supabase/migrations/20260602190000_f6_wizard_session_idempotency.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","scripts/pg-lane/fixtures/08-fixture-scenario-shares.sql","supabase/migrations/20260621120000_scenarios_table_and_rls.sql","supabase/migrations/20260622120000_scenario_shares_and_read_rpc.sql","supabase/migrations/20260624120000_csv_daily_returns_per_key_axis.sql","supabase/migrations/20260708120000_sync_status_failed_final_bounce.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710130000_stitch_composite_kind.sql","scripts/pg-lane/fixtures/05-fixture-wizard-composite.sql","scripts/pg-lane/fixtures/13-fixture-csv-finalize-fold.sql","supabase/migrations/20260710180000_wizard_composite.sql","supabase/migrations/20260716090000_retire_compute_analytics_kind_rpc_guard.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","supabase/migrations/20260811210000_api_keys_attested_venue.sql","supabase/migrations/20260812083206_api_keys_venue_account_id.sql","supabase/migrations/20260825150000_sync_status_protect_marked_refresh.sql","supabase/migrations/20260826120000_computation_error_curated_copy.sql","supabase/migrations/20260826150000_destrict_enqueue_internal_10param.sql","supabase/migrations/20260906120000_computation_error_provenance.sql","supabase/migrations/20260922120000_api_keys_sync_status_sign_in_failed.sql","supabase/migrations/20260924230827_fanin_initial_status_10param.sql","scripts/pg-lane/fixtures/29-fixture-compute-jobs-priority.sql","supabase/migrations/20260925120000_api_keys_account_identity.sql","supabase/migrations/20260927120000_claim_pair_pre_rank_exclusion.sql","supabase/migrations/20260927180000_working_holder_rule_d18.sql","supabase/migrations/20261003120000_sync_status_bridge_residues.sql","supabase/migrations/20261009120000_sync_status_analytics_scope.sql","scripts/pg-lane/fixtures/40-fixture-match-decisions-bridge-outcomes.sql","supabase/migrations/20261023120000_sync_status_runner_stamps_computed_at.sql","supabase/migrations/20261029120000_api_key_nav_marks.sql","supabase/migrations/20261101120000_api_key_flow_prices.sql","supabase/migrations/20261105120000_sync_status_protect_refused_derive.sql","supabase/migrations/20261024120000_fan_in_graph_and_decision_cascade.sql","supabase/migrations/20261117120000_mt5_server_clock_readings.sql","supabase/migrations/20261123180000_api_keys_venue_server.sql","supabase/migrations/20261124120000_jobledger_attempt_failures.sql","supabase/migrations/20261124120100_jobledger_reset_ledger_and_bridge.sql","supabase/migrations/20260827120000_strategy_shares_generation_model.sql","supabase/migrations/20260827130000_sanitize_user_revoke_strategy_shares.sql","supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql","supabase/migrations/20261126140500_api_keys_venue_server_index.sql","supabase/migrations/20261201150000_sanitize_user_finite_ban.sql","scripts/pg-lane/fixtures/41-fixture-api-keys-user-id-fk.sql","supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql","supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","scripts/pg-lane/fixtures/26-fixture-strategies-api-key-fk.sql","scripts/pg-lane/fixtures/51-fixture-verification-credentials.sql","supabase/migrations/20261223040000_clear_stored_credential_copies.sql","supabase/migrations/20261224052000_cron_sweep_locks_key_first.sql","scripts/pg-lane/fixtures/53-fixture-allocation-events.sql","supabase/migrations/20261224055000_draft_sweep_spares_submitted_and_older_key.sql","supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql","scripts/pg-lane/fixtures/54-fixture-sanitize-personal-text.sql","supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql"]}

BEGIN;

-- Seeds one auth user and its profile. Emails sit on the reserved test domain. pg_temp functions live
-- and die with this transaction and raise no arm.
-- (Plan 05: the profile is written with ON CONFLICT DO UPDATE, because the stand-in for the draft sweep's columns,
-- scripts/pg-lane/fixtures/13-fixture-csv-finalize-fold.sql, also creates a profile on every auth.users insert with a
-- NULL display name, which would make sanitize_user read the user as already erased.)
CREATE FUNCTION pg_temp.kd_user() RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000',
          'test-keytombstone-' || v_id || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email)
  VALUES (v_id, 'key tombstone ' || v_id, 'test-keytombstone-' || v_id || '@quantalyze.test')
  ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, email = EXCLUDED.email;
  RETURN v_id;
END
$f$;

-- One LIVE api key carrying every credential column and every identity column, so a tombstone can be
-- measured against what it must wipe and what it must keep.
CREATE FUNCTION pg_temp.kd_key(p_owner uuid, p_label text, p_incl text DEFAULT 'exclude') RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted, api_secret_encrypted,
                               passphrase_encrypted, dek_encrypted, nonce, kek_version, is_active,
                               disconnected_at, attested_venue, venue_account_id, venue_server,
                               history_inclusion)
  VALUES (v_id, p_owner, 'mt5', 'key tombstone ' || p_label, 'enc-key', 'enc-secret', 'enc-pass',
          'enc-dek', 'enc-nonce', 3, true, NULL, 'mt5', 'acct-' || v_id, 'broker-live01', p_incl);
  RETURN v_id;
END
$f$;

-- One strategy of the owner, fed by the key when one is given, with one verification that stores a credential copy.
CREATE FUNCTION pg_temp.kd_verified_strategy(p_owner uuid, p_key uuid) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.strategies (user_id, api_key_id, name, status, strategy_types, subtypes, markets, supported_exchanges)
  VALUES (p_owner, p_key, 'kd verified', 'draft', '{}', '{}', '{}', '{}')
  RETURNING id INTO v_id;
  INSERT INTO public.strategy_verifications (strategy_id, wizard_session_id, status, trust_tier, flow_type, source, encrypted_credentials)
  VALUES (v_id, gen_random_uuid(), 'encrypted', 'api_verified', 'onboard', 'mt5', '{"stand_in":true}'::jsonb);
  RETURN v_id;
END
$f$;

-- How many verifications of the strategy still hold a credential copy.
CREATE FUNCTION pg_temp.kd_creds(p_strategy uuid) RETURNS integer
LANGUAGE sql AS $f$
  SELECT count(*)::integer FROM public.strategy_verifications
   WHERE strategy_id = p_strategy AND encrypted_credentials IS NOT NULL
$f$;

-- One call of delete_allocator_api_key as the given caller (p_sub NULL: no signed-in caller). With
-- p_shipped the call uses the shipped UI's shape (the key id and the cascade flag). The handler only
-- records the return, SQLSTATE and message (lint R1); the answer is read after the block, once the claims
-- are reset. It raises no arm.
CREATE FUNCTION pg_temp.kd_delete(p_sub uuid, p_key uuid, p_cascade boolean, p_incl text, p_shipped boolean) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_ret      integer;
  v_sqlstate text;
  v_msg      text;
BEGIN
  IF p_sub IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  END IF;
  BEGIN
    IF p_shipped THEN
      v_ret := public.delete_allocator_api_key(p_key, p_cascade);
    ELSE
      v_ret := public.delete_allocator_api_key(p_key, p_cascade, p_incl);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('ret', v_ret, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- Runs one statement as the session owner and reports whether and how it was refused. Used for the CHECK
-- arms: the handler records SQLSTATE and the violated constraint's name, nothing else.
CREATE FUNCTION pg_temp.kd_try(p_sql text) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_sqlstate text;
  v_con      text;
  v_msg      text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  RETURN jsonb_build_object('sqlstate', v_sqlstate, 'constraint', v_con, 'msg', v_msg);
END
$f$;

-- How many derive_allocator_equity rows of this allocator are IN FLIGHT (pending, running or
-- done_pending_children: the statuses the enqueue dedup and the unique index cover).
CREATE FUNCTION pg_temp.kd_inflight(p_alloc uuid) RETURNS integer
LANGUAGE sql AS $f$
  SELECT count(*)::integer FROM public.compute_jobs
   WHERE allocator_id = p_alloc AND kind = 'derive_allocator_equity'
     AND status IN ('pending', 'running', 'done_pending_children')
$f$;

-- Seeds one key's history in every table a delete must keep: a key-mode csv_daily_returns row, an
-- api_key_nav_marks row, an api_key_flow_prices row, an mt5_server_clock_readings row, optionally an
-- allocator_holdings row, and optionally the allocator's equity_curve and key_inputs:<key id> rows of
-- allocator_equity_derived. The session owner writes them (no role switch).
-- (Plan 05: the symbol carries the key's id prefix, so two keys of one owner can both hold a row on a database whose
-- holdings uniqueness is per owner and not per key, such as the pg-lane.)
CREATE FUNCTION pg_temp.kd_seed_history(p_owner uuid, p_key uuid, p_holdings boolean, p_derived boolean) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.csv_daily_returns (api_key_id, allocator_id, date, daily_return)
  VALUES (p_key, p_owner, DATE '2026-01-01', 0.0111);
  INSERT INTO public.api_key_nav_marks
    (api_key_id, allocator_id, mark_day, marked_at, venue, nav_usd, open_pnl_usd,
     nav_native, open_pnl_native, native_unit)
  VALUES (p_key, p_owner, DATE '2026-03-01', TIMESTAMPTZ '2026-03-02 00:10:00+00', 'okx',
          1000.50, 12.25, 1000.50, 12.25, 'USD');
  INSERT INTO public.api_key_flow_prices (api_key_id, instrument, minute_ms, price, source)
  VALUES (p_key, 'BTC_USDC-PERPETUAL', 1760000040000, 100.5, 'deribit_perp_1m_open');
  INSERT INTO public.mt5_server_clock_readings
    (api_key_id, job_id, read_at, configured_rule, verdict, reason, newest_tick_wall_ms,
     raw_offset_s, measured_offset_s, expected_offset_s, residual_s, newest_tick_age_s,
     symbols_visible, symbols_answered, server_label_hash)
  VALUES (p_key, NULL, now(), 'us', 'match', NULL, 1760000000000,
          10800.2, 10800, 10800, -0.2, 0.5, 12, 9, NULL);
  IF p_holdings THEN
    INSERT INTO public.allocator_holdings
      (allocator_id, api_key_id, venue, symbol, asof, holding_type, side, quantity, value_usd, mark_price)
    VALUES (p_owner, p_key, 'okx', 'BTC' || left(p_key::text, 8), DATE '2026-10-11', 'spot', 'flat', 1, 100, 100);
  END IF;
  IF p_derived THEN
    INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload)
    VALUES (p_owner, 'equity_curve', '{"curve": []}'::jsonb),
           (p_owner, 'key_inputs:' || p_key::text, '{}'::jsonb);
  END IF;
END
$f$;

-- One reading of that history as a single string, so "all of it is still there" is one comparison.
CREATE FUNCTION pg_temp.kd_hist(p_owner uuid, p_key uuid) RETURNS text
LANGUAGE sql AS $f$
  SELECT format('csv=%s marks=%s flow=%s clock=%s hold=%s curve=%s inputs=%s',
    (SELECT count(*) FROM public.csv_daily_returns WHERE api_key_id = p_key),
    (SELECT count(*) FROM public.api_key_nav_marks WHERE api_key_id = p_key),
    (SELECT count(*) FROM public.api_key_flow_prices WHERE api_key_id = p_key),
    (SELECT count(*) FROM public.mt5_server_clock_readings WHERE api_key_id = p_key),
    (SELECT count(*) FROM public.allocator_holdings WHERE api_key_id = p_key),
    (SELECT count(*) FROM public.allocator_equity_derived
      WHERE allocator_id = p_owner AND kind = 'equity_curve'),
    (SELECT count(*) FROM public.allocator_equity_derived
      WHERE allocator_id = p_owner AND kind = 'key_inputs:' || p_key::text))
$f$;

-- Every allocator_equity_derived row of one allocator as one string (NULL when there is none), so "nothing about the
-- derived book changed" is one comparison.
CREATE FUNCTION pg_temp.kd_derived(p_owner uuid) RETURNS text
LANGUAGE sql AS $f$
  SELECT string_agg(d.kind || ' ' || d.payload::text || ' ' || d.computed_at::text, '; ' ORDER BY d.kind)
    FROM public.allocator_equity_derived d WHERE d.allocator_id = p_owner
$f$;

-- One call of disconnect_allocator_api_key as the given caller. Records the return, SQLSTATE and message.
CREATE FUNCTION pg_temp.kd_disconnect(p_sub uuid, p_key uuid) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_ret      boolean;
  v_sqlstate text;
  v_msg      text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  BEGIN
    v_ret := public.disconnect_allocator_api_key(p_key);
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('ret', v_ret, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- One call of set_departed_key_history_inclusion as the given caller.
CREATE FUNCTION pg_temp.kd_setdep(p_sub uuid, p_key uuid, p_incl text) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_ret      boolean;
  v_sqlstate text;
  v_msg      text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  BEGIN
    v_ret := public.set_departed_key_history_inclusion(p_key, p_incl);
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('ret', v_ret, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- Gives a seeded user an explicit profile role (the profile default is manager, and KEY-03 is asserted for
-- every role). The session owner writes it; no role switch.
CREATE FUNCTION pg_temp.kd_role(p_user uuid, p_role text) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE public.profiles SET role = p_role WHERE id = p_user;
END
$f$;

-- One strategy of the owner, linked to the key by strategies.api_key_id, in the given status.
CREATE FUNCTION pg_temp.kd_strategy(p_owner uuid, p_key uuid, p_status text, p_name text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.strategies (id, user_id, name, status, api_key_id)
  VALUES (v_id, p_owner, COALESCE(p_name, 'kd strategy ' || v_id), p_status, p_key);
  RETURN v_id;
END
$f$;

-- One composite strategy of the owner in the given status, with the key as its member (a strategy_keys row).
CREATE FUNCTION pg_temp.kd_composite(p_owner uuid, p_key uuid, p_status text) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.strategies (id, user_id, name, status)
  VALUES (v_id, p_owner, 'kd composite ' || v_id, p_status);
  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
  VALUES (v_id, p_key, p_owner, DATE '2026-01-01', 0);
  RETURN v_id;
END
$f$;

-- delete_allocator_api_key with the WHOLE error captured (SQLSTATE, message, DETAIL, HINT), for the one arm that
-- pins the refusal's exact bytes. The handler only records (lint R1); it raises no arm.
CREATE FUNCTION pg_temp.kd_delete_diag(p_sub uuid, p_key uuid) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_ret      integer;
  v_sqlstate text;
  v_msg      text;
  v_detail   text;
  v_hint     text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  BEGIN
    v_ret := public.delete_allocator_api_key(p_key, false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('ret', v_ret, 'sqlstate', v_sqlstate, 'msg', v_msg, 'detail', v_detail, 'hint', v_hint);
END
$f$;

-- Runs one statement as the session owner with the given user's claims set (a signed-in owner's session), and
-- reports whether and how it was refused. The handler only records SQLSTATE and message; it raises no arm.
CREATE FUNCTION pg_temp.kd_try_as(p_sub uuid, p_sql text) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_sqlstate text;
  v_msg      text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- One call of delete_api_key_if_unreferenced (the draft sweep) as the given caller (p_sub NULL: no signed-in
-- caller, the service shape). Records the return, SQLSTATE and message; it raises no arm (lint R1).
CREATE FUNCTION pg_temp.kd_sweep(p_sub uuid, p_key uuid) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_ret      integer;
  v_sqlstate text;
  v_msg      text;
BEGIN
  IF p_sub IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  END IF;
  BEGIN
    v_ret := public.delete_api_key_if_unreferenced(p_key);
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('ret', v_ret, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- Seeds exactly ONE kind of history for a key: 'csv' (a key-mode csv_daily_returns row), 'nav' (an
-- api_key_nav_marks row) or 'inputs' (the allocator's key_inputs:<key id> row of allocator_equity_derived).
CREATE FUNCTION pg_temp.kd_seed_one(p_owner uuid, p_key uuid, p_which text) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  IF p_which = 'csv' THEN
    INSERT INTO public.csv_daily_returns (api_key_id, allocator_id, date, daily_return)
    VALUES (p_key, p_owner, DATE '2026-01-01', 0.0111);
  ELSIF p_which = 'nav' THEN
    INSERT INTO public.api_key_nav_marks
      (api_key_id, allocator_id, mark_day, marked_at, venue, nav_usd, open_pnl_usd,
       nav_native, open_pnl_native, native_unit)
    VALUES (p_key, p_owner, DATE '2026-03-01', TIMESTAMPTZ '2026-03-02 00:10:00+00', 'okx',
            1000.50, 12.25, 1000.50, 12.25, 'USD');
  ELSIF p_which = 'inputs' THEN
    INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload)
    VALUES (p_owner, 'key_inputs:' || p_key::text, '{}'::jsonb);
  END IF;
END
$f$;

-- One call of the cron's cleanup_abandoned_wizard_drafts() with no caller identity. Records the two returned
-- counts, SQLSTATE and message; it raises no arm.
CREATE FUNCTION pg_temp.kd_cron() RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_drafts   integer;
  v_swept    integer;
  v_blocked  jsonb;
  v_sqlstate text;
  v_msg      text;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    SELECT c.deleted_drafts, c.swept_keys, to_jsonb(c) -> 'blocked_drafts' INTO v_drafts, v_swept, v_blocked
      FROM public.cleanup_abandoned_wizard_drafts() c;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  RETURN jsonb_build_object('drafts', v_drafts, 'swept', v_swept, 'blocked', v_blocked, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- Makes a draft (and its key windows) look untouched for p_days. The stamp trigger owns draft_edited_at, so it is switched
-- off for this one write. A NULL stamp stays NULL: a strategy that was ever submitted has no age.
CREATE FUNCTION pg_temp.kd_age(p_id uuid, p_days integer) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  ALTER TABLE public.strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE public.strategies SET draft_edited_at = draft_edited_at - make_interval(days => p_days) WHERE id = p_id;
  ALTER TABLE public.strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE public.strategy_keys SET created_at = created_at - make_interval(days => p_days) WHERE strategy_id = p_id;
END
$f$;

-- One ABANDONED wizard draft of the owner (source wizard, status draft, no review note, untouched for 31 days) that
-- holds the key: as a composite member (a strategy_keys row, p_composite true) or as its single-key link.
CREATE FUNCTION pg_temp.kd_old_draft(p_owner uuid, p_key uuid, p_composite boolean) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  IF p_composite THEN
    INSERT INTO public.strategies (id, user_id, name, status, source, created_at)
    VALUES (v_id, p_owner, 'kd old draft ' || v_id, 'draft', 'wizard', now() - interval '31 days');
    INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
    VALUES (v_id, p_key, p_owner, DATE '2026-01-01', 0);
  ELSE
    INSERT INTO public.strategies (id, user_id, name, status, source, api_key_id, created_at)
    VALUES (v_id, p_owner, 'kd old draft ' || v_id, 'draft', 'wizard', p_key, now() - interval '31 days');
  END IF;
  PERFORM pg_temp.kd_age(v_id, 31);
  -- A key connected in the last 30 days would keep a composite draft (KD-SWEEP-CRON-NEW-KEY), so the owner's new keys are
  -- aged to just after the draft. An arm about a key as old as its draft, or older, sets that before this call.
  UPDATE public.api_keys SET created_at = now() - interval '30 days 12 hours' WHERE user_id = p_owner AND created_at > now() - interval '31 days';
  RETURN v_id;
END
$f$;

DO $$
DECLARE
  v_oid       oid;
  v_tb_oid    oid;
  v_n_fn      integer;
  v_n         integer;
  v_secdef    boolean;
  v_config    text[];
  v_result    text;
  v_identity  text;
  u_a         uuid;
  k_a         uuid;
  v_res       jsonb;
  v_res2      jsonb;
  v_res3      jsonb;
  v_before    text;
  v_after     text;
  v_row       public.api_keys%ROWTYPE;
  u_b         uuid;
  u_c         uuid;
  k_b         uuid;
  k_c         uuid;
  v_hist      text;
  v_hist2     text;
  v_hist_c    text;
  v_hist_c2   text;
  v_ts        timestamptz;
  v_ts2       timestamptz;
  v_str       text;
  v_str2      text;
  v_inflight  integer;
  v_jobs      integer;
  v_created   timestamptz;
  v_state     text;
  v_msg       text;
  v_san       boolean;
  s_a         uuid;
  s_b         uuid;
  s_1         uuid;
  s_2         uuid;
  s_3         uuid;
  v_case      record;
  v_cases     integer;
  v_expected  CONSTANT integer := 13;
  v_name      text;
  v_blob      text;
  v_before_jobs integer;
  v_read_before bigint;
  v_read_after  bigint;
BEGIN
  -- ===== ARM FN-ONE-DELETE - exactly one delete_allocator_api_key, and it resolves as (uuid, boolean, text)
  -- to_regprocedure, not a ::regprocedure cast: a database without the migration must fail this arm by
  -- name, never abort the file on a raw undefined_function error.
  -- RED-UNDER: on the live database, after the migration (and its own catalogue verification) has
  --            applied, CREATE the old two-argument overload `public.delete_allocator_api_key(uuid,
  --            boolean)` as a trivial SQL function. A post-apply `sql` step, because an edit of the
  --            migration would trip its own verification block during the apply. A second overload makes
  --            every call by the shipped UI ambiguous (42725; PostgREST answers PGRST203).
  -- RED-UNDER-M: {"arm":"FN-ONE-DELETE","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.delete_allocator_api_key(p_api_key_id uuid, p_cascade_holdings boolean DEFAULT false) RETURNS integer LANGUAGE sql AS $f$ SELECT 0 $f$"}]}
  v_oid := to_regprocedure('public.delete_allocator_api_key(uuid, boolean, text)');
  SELECT count(*) INTO v_n_fn
    FROM pg_proc p
   WHERE p.proname = 'delete_allocator_api_key'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_oid IS NULL OR v_n_fn <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (FN-ONE-DELETE): expected exactly one public.delete_allocator_api_key that resolves as (uuid, boolean, text), found % (resolves: %). A missing function leaves every delete failing, and a second overload makes every call by the shipped UI ambiguous.', v_n_fn, v_oid IS NOT NULL;
  END IF;

  v_tb_oid := to_regprocedure('public._tombstone_api_key(uuid, text)');

  SELECT p.prosecdef, p.proconfig, pg_get_function_result(p.oid), pg_get_function_identity_arguments(p.oid)
    INTO v_secdef, v_config, v_result, v_identity
    FROM pg_proc p
   WHERE p.oid = v_oid;

  -- ===== ARM FN-ARGS-DELETE - the argument list and the result =========================================
  -- The first two parameters keep their names and order (the shipped UI calls by p_api_key_id and
  -- p_cascade_holdings) and the optional history choice is the third.
  -- RED-UNDER: on the live database drop the three-argument function and create one whose first two
  --            parameter NAMES are swapped (two post-apply `sql` steps: an edit of the migration would trip
  --            its own verify block during the apply). The types stay (uuid, boolean, text), so
  --            FN-ONE-DELETE stays green. A call by the shipped UI's named parameter would then answer 42883.
  -- RED-UNDER-M: {"arm":"FN-ARGS-DELETE","apply":[{"kind":"sql","stmt":"DROP FUNCTION public.delete_allocator_api_key(uuid, boolean, text)"},{"kind":"sql","stmt":"CREATE FUNCTION public.delete_allocator_api_key(p_cascade_holdings uuid, p_api_key_id boolean DEFAULT false, p_history_inclusion text DEFAULT NULL) RETURNS integer LANGUAGE sql AS $f$ SELECT 0 $f$"}]}
  IF v_identity IS DISTINCT FROM 'p_api_key_id uuid, p_cascade_holdings boolean, p_history_inclusion text'
     OR v_result IS DISTINCT FROM 'integer' THEN
    RAISE EXCEPTION 'TEST FAILED (FN-ARGS-DELETE): public.delete_allocator_api_key has arguments "%" and result "%", expected "p_api_key_id uuid, p_cascade_holdings boolean, p_history_inclusion text" and integer. The shipped UI calls by the names p_api_key_id and p_cascade_holdings, so a renamed or reordered parameter breaks every delete.', v_identity, v_result;
  END IF;

  -- ===== ARM FN-SECDEF-DELETE - the function runs as its owner ========================================
  -- RED-UNDER: ALTER FUNCTION public.delete_allocator_api_key(uuid, boolean, text) SECURITY INVOKER on the
  --            live database (a post-apply `sql` step: the migration's own catalogue self-verify aborts
  --            the apply on a missing SECURITY DEFINER). The RPC would then update api_keys and enqueue
  --            under the caller's own grants, which the browser roles do not hold.
  -- RED-UNDER-M: {"arm":"FN-SECDEF-DELETE","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.delete_allocator_api_key(uuid, boolean, text) SECURITY INVOKER"}]}
  IF NOT COALESCE(v_secdef, false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-SECDEF-DELETE): public.delete_allocator_api_key is not SECURITY DEFINER. Run as its caller it would write api_keys and enqueue a compose under the caller''s own grants, which the browser roles do not hold, so every delete from the page would fail.';
  END IF;

  -- ===== ARM FN-PATH-DELETE - the SECURITY DEFINER search_path is pinned ===============================
  -- RED-UNDER: ALTER FUNCTION public.delete_allocator_api_key(uuid, boolean, text) RESET search_path on the
  --            live database (a `sql` step, for the same reason as FN-SECDEF-DELETE).
  -- RED-UNDER-M: {"arm":"FN-PATH-DELETE","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.delete_allocator_api_key(uuid, boolean, text) RESET search_path"}]}
  IF NOT COALESCE('search_path=public, pg_temp' = ANY (v_config), false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-PATH-DELETE): public.delete_allocator_api_key is missing SET search_path = public, pg_temp (config=%). A SECURITY DEFINER body with a mutable search_path can be hijacked by an object a caller plants in a schema it controls.', v_config;
  END IF;

  -- ===== ARM FN-LOCKTIMEOUT-DELETE - the delete never waits on a lock for long =========================
  -- The function carries its own lock_timeout so it applies to callers, not only to the migration (the
  -- shipped M-1021 posture): a delete queued behind a slow transaction fails fast instead of hanging.
  -- RED-UNDER: ALTER FUNCTION public.delete_allocator_api_key(uuid, boolean, text) RESET lock_timeout on
  --            the live database (a `sql` step).
  -- RED-UNDER-M: {"arm":"FN-LOCKTIMEOUT-DELETE","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.delete_allocator_api_key(uuid, boolean, text) RESET lock_timeout"}]}
  IF NOT COALESCE('lock_timeout=3s' = ANY (v_config), false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-LOCKTIMEOUT-DELETE): public.delete_allocator_api_key is missing SET lock_timeout = ''3s'' (config=%). Without it a delete waits indefinitely on the allocator''s advisory lock or the key row.', v_config;
  END IF;

  -- ===== ARM ACL-DELETE-PUBLIC - PUBLIC holds no EXECUTE on delete ====================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the function TO PUBLIC. A post-apply `sql` step,
  --            because an edit widening the grant would trip the migration's own verification block.
  --            Placed first of the four: a grant to PUBLIC is inherited by anon and authenticated.
  -- RED-UNDER-M: {"arm":"ACL-DELETE-PUBLIC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) TO PUBLIC"}]}
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DELETE-PUBLIC): PUBLIC holds EXECUTE on public.delete_allocator_api_key. A grant to PUBLIC reaches every role, anonymous visitors included.';
  END IF;

  -- ===== ARM ACL-DELETE-ANON - anon holds no EXECUTE (read by catalogue, never by a refused call) =====
  -- RED-UNDER: on the live database GRANT EXECUTE on the function TO anon. ACL-DELETE-PUBLIC stays
  --            green, because the grant names the role and not PUBLIC.
  -- RED-UNDER-M: {"arm":"ACL-DELETE-ANON","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) TO anon"}]}
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DELETE-ANON): anon holds EXECUTE on public.delete_allocator_api_key. Supabase default privileges grant EXECUTE on every new function to anon directly, so the DROP + CREATE must re-issue the revoke.';
  END IF;

  -- ===== ARM ACL-DELETE-AUTH - authenticated holds EXECUTE ============================================
  -- RED-UNDER: on the live database REVOKE EXECUTE on the function FROM authenticated. Every signed-in
  --            owner would lose the Delete button's RPC.
  -- RED-UNDER-M: {"arm":"ACL-DELETE-AUTH","apply":[{"kind":"sql","stmt":"REVOKE EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) FROM authenticated"}]}
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DELETE-AUTH): authenticated lacks EXECUTE on public.delete_allocator_api_key. Every signed-in owner deletes a key through it.';
  END IF;

  -- ===== ARM ACL-DELETE-SVC - service_role holds EXECUTE ==============================================
  -- RED-UNDER: on the live database REVOKE EXECUTE on the function FROM service_role: the explicit grant
  --            20261104120000 issued is then gone.
  -- RED-UNDER-M: {"arm":"ACL-DELETE-SVC","apply":[{"kind":"sql","stmt":"REVOKE EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) FROM service_role"}]}
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DELETE-SVC): service_role lacks EXECUTE on public.delete_allocator_api_key, which the shipped function granted it explicitly.';
  END IF;

  -- ===== ARM ACL-TOMBSTONE-PUBLIC - PUBLIC holds no EXECUTE on the private writer ====================
  -- The writer tombstones ANY key it is handed, with no owner check. A role that could reach it could wipe
  -- another allocator's credentials, so no API role may. Read by catalogue, never by a refused call.
  -- RED-UNDER: on the live database GRANT EXECUTE on the writer TO PUBLIC (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm":"ACL-TOMBSTONE-PUBLIC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._tombstone_api_key(uuid, text) TO PUBLIC"}]}
  IF v_tb_oid IS NULL OR EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_tb_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-TOMBSTONE-PUBLIC): public._tombstone_api_key is missing or PUBLIC holds EXECUTE on it (resolves: %). A caller that could reach the writer could wipe the credentials of any key.', v_tb_oid IS NOT NULL;
  END IF;

  -- ===== ARM ACL-TOMBSTONE-ANON ======================================================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the writer TO anon.
  -- RED-UNDER-M: {"arm":"ACL-TOMBSTONE-ANON","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._tombstone_api_key(uuid, text) TO anon"}]}
  IF has_function_privilege('anon', v_tb_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-TOMBSTONE-ANON): anon holds EXECUTE on public._tombstone_api_key. A new function inherits default EXECUTE for anon from pg_default_acl; the migration must revoke it.';
  END IF;

  -- ===== ARM ACL-TOMBSTONE-AUTH ======================================================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the writer TO authenticated. A signed-in browser
  --            could then wipe the credentials of any key through PostgREST.
  -- RED-UNDER-M: {"arm":"ACL-TOMBSTONE-AUTH","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._tombstone_api_key(uuid, text) TO authenticated"}]}
  IF has_function_privilege('authenticated', v_tb_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-TOMBSTONE-AUTH): authenticated holds EXECUTE on public._tombstone_api_key. A signed-in browser could wipe the credentials of any key.';
  END IF;

  -- ===== ARM ACL-TOMBSTONE-SVC =======================================================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the writer TO service_role.
  -- RED-UNDER-M: {"arm":"ACL-TOMBSTONE-SVC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._tombstone_api_key(uuid, text) TO service_role"}]}
  IF has_function_privilege('service_role', v_tb_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-TOMBSTONE-SVC): service_role holds EXECUTE on public._tombstone_api_key. Only the definer delete and the draft sweep call it, and they run as the owner.';
  END IF;

  -- ===== ARM COL-DELETED-AT - authenticated may read the new column ===================================
  -- The grant ships with the column and nothing in this PR reads it from the app (the column list moves
  -- after the PROD apply). SELECT only: no browser role writes a tombstone.
  -- RED-UNDER: on the live database REVOKE SELECT (deleted_at) ON public.api_keys FROM authenticated.
  -- RED-UNDER-M: {"arm":"COL-DELETED-AT","apply":[{"kind":"sql","stmt":"REVOKE SELECT (deleted_at) ON public.api_keys FROM authenticated"}]}
  IF NOT has_column_privilege('authenticated', 'public.api_keys', 'deleted_at', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (COL-DELETED-AT): authenticated lacks SELECT on public.api_keys.deleted_at. The app-backend PR reads the column through the owner-scoped list and would answer 42501.';
  END IF;

  -- ===== ARM ACL-TABLE-DELETE-AUTH - authenticated holds no DELETE on api_keys =========================
  -- KEY-02 / KEY-03 (CONTEXT [C7, OQ-3]): a direct REST DELETE would skip the tombstone and the strategy-linked
  -- refusal and cascade the key's history. The catalogue read is the claim; the exchange-not-writable gate's arm 4
  -- proves the refusal with a real DELETE as the owner.
  -- RED-UNDER: on the live database GRANT DELETE ON public.api_keys TO authenticated.
  -- RED-UNDER-M: {"arm":"ACL-TABLE-DELETE-AUTH","apply":[{"kind":"sql","stmt":"GRANT DELETE ON public.api_keys TO authenticated"}]}
  IF has_table_privilege('authenticated', 'public.api_keys', 'DELETE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-TABLE-DELETE-AUTH): authenticated holds DELETE on public.api_keys. A signed-in owner can delete a key row through PostgREST, skipping the tombstone and the strategy-linked refusal.';
  END IF;

  -- ===== ARM ACL-TABLE-DELETE-ANON - anon holds no DELETE on api_keys ===================================
  -- RED-UNDER: on the live database GRANT DELETE ON public.api_keys TO anon.
  -- RED-UNDER-M: {"arm":"ACL-TABLE-DELETE-ANON","apply":[{"kind":"sql","stmt":"GRANT DELETE ON public.api_keys TO anon"}]}
  IF has_table_privilege('anon', 'public.api_keys', 'DELETE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-TABLE-DELETE-ANON): anon holds DELETE on public.api_keys.';
  END IF;

  -- ===== ARM KD-TOMBSTONE-SHAPE - a delete leaves a credential-free tombstone that keeps its row =======
  -- An allocator with one live key carrying all five credential columns and every identity column deletes
  -- it with the shipped UI's call shape (the key id and the cascade flag). The RPC returns 0, the row is
  -- still there, deleted_at and disconnected_at are set, is_active is false, the five credential columns
  -- are NULL, and the identity columns (venue_account_id, venue_server, attested_venue, label, exchange,
  -- history_inclusion) and kek_version equal what was seeded.
  -- RED-UNDER: remove the nonce clear from the tombstone's UPDATE in migration 20261221120000. The CHECK
  --            api_keys_tombstone_has_no_credentials then refuses the UPDATE (a tombstone may hold no
  --            credential), the delete raises 23514 and the key stays live with every credential: the arm
  --            records the refusal and names it.
  -- RED-UNDER-M: {"arm":"KD-TOMBSTONE-SHAPE","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"         nonce                = NULL,\n","replace":"","occurrences":1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'shape');
  SELECT concat_ws('|', venue_account_id, venue_server, attested_venue, label, exchange,
                   history_inclusion, kek_version)
    INTO v_before FROM public.api_keys WHERE id = k_a;
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT concat_ws('|', venue_account_id, venue_server, attested_venue, label, exchange,
                   history_inclusion, kek_version)
    INTO v_after FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '0'
     OR v_row.id IS NULL OR v_row.deleted_at IS NULL OR v_row.disconnected_at IS NULL
     OR v_row.is_active IS DISTINCT FROM false
     OR v_row.api_key_encrypted IS NOT NULL OR v_row.api_secret_encrypted IS NOT NULL
     OR v_row.passphrase_encrypted IS NOT NULL OR v_row.dek_encrypted IS NOT NULL
     OR v_row.nonce IS NOT NULL
     OR v_after IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'TEST FAILED (KD-TOMBSTONE-SHAPE): a delete by the key id and the cascade flag did not leave a credential-free tombstone with its identity intact (answer %, row exists %, deleted_at %, disconnected_at %, is_active %, credential columns left [key % secret % passphrase % dek % nonce %], identity before % after %).', v_res, v_row.id IS NOT NULL, v_row.deleted_at, v_row.disconnected_at, v_row.is_active, v_row.api_key_encrypted IS NOT NULL, v_row.api_secret_encrypted IS NOT NULL, v_row.passphrase_encrypted IS NOT NULL, v_row.dek_encrypted IS NOT NULL, v_row.nonce IS NOT NULL, v_before, v_after;
  END IF;

  -- ===== ARM KD-HISTORY-KEPT - a delete erases no history =============================================
  -- The deleted key carries a key-mode csv_daily_returns row, an api_key_nav_marks row, an
  -- api_key_flow_prices row, an mt5_server_clock_readings row, an allocator_holdings row, and the
  -- allocator's equity_curve and key_inputs:<key id> rows exist. A SECOND live key keeps this from being
  -- the last-key case (KD-NO-LAST-KEY-WIPE owns that). The delete passes p_cascade_holdings = true, which
  -- the shipped meaning was "delete the holdings": it is now accepted and ignored. Every row is still there.
  -- RED-UNDER: turn the tombstone's UPDATE into a DELETE of the api_keys row in migration
  --            20261221120000. The cascades erase the daily returns, marks, prices and readings, and the
  --            RESTRICT holdings foreign key refuses the delete, which the arm records and names.
  --            KD-TOMBSTONE-SHAPE, which also calls the delete, is neutered: it would otherwise name the
  --            vanished row first.
  -- RED-UNDER-M: {"arm":"KD-HISTORY-KEPT","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  UPDATE public.api_keys\n     SET deleted_at           = now(),\n         disconnected_at      = COALESCE(disconnected_at, now()),\n         is_active            = false,\n         api_key_encrypted    = NULL,\n         api_secret_encrypted = NULL,\n         passphrase_encrypted = NULL,\n         dek_encrypted        = NULL,\n         nonce                = NULL,\n         history_inclusion    = COALESCE(p_history_inclusion, history_inclusion)\n   WHERE id = p_api_key_id\n     AND deleted_at IS NULL;","replace":"  DELETE FROM public.api_keys\n   WHERE id = p_api_key_id\n     AND deleted_at IS NULL;","occurrences":1}],"neuter":[{"arm":"KD-TOMBSTONE-SHAPE"}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'history');
  k_b := pg_temp.kd_key(u_a, 'historyother');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, true, true);
  v_hist := pg_temp.kd_hist(u_a, k_a);
  v_res := pg_temp.kd_delete(u_a, k_a, true, NULL, true);
  v_hist2 := pg_temp.kd_hist(u_a, k_a);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  IF v_hist IS DISTINCT FROM 'csv=1 marks=1 flow=1 clock=1 hold=1 curve=1 inputs=1'
     OR v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '0'
     OR v_row.id IS NULL OR v_row.deleted_at IS NULL
     OR v_hist2 IS DISTINCT FROM v_hist THEN
    RAISE EXCEPTION 'TEST FAILED (KD-HISTORY-KEPT): a delete (cascade flag true) erased history or did not tombstone the key (seeded %, after %, answer %, row exists %, deleted_at %). P-10: a delete removes the credentials and keeps the key''s history.', v_hist, v_hist2, v_res, v_row.id IS NOT NULL, v_row.deleted_at;
  END IF;

  -- ===== ARM KD-NO-LAST-KEY-WIPE - deleting the last key wipes no derived series =======================
  -- The allocator's ONLY key is deleted. The shipped delete wiped the allocator's equity_curve and the
  -- key's key_inputs rows in that case; P-10 keeps them (the curve is the book's history).
  -- RED-UNDER: insert, before the delete body's final RETURN 0 in migration 20261221120000, a delete of
  --            the caller's allocator_equity_derived rows when no live key is left.
  -- RED-UNDER-M: {"arm":"KD-NO-LAST-KEY-WIPE","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  -- DELETE-RETURN: always 0. The shipped value counted deleted holdings rows, and a delete\n  -- now removes none.\n  RETURN 0;","replace":"  -- DELETE-RETURN: always 0. The shipped value counted deleted holdings rows, and a delete\n  -- now removes none.\n  DELETE FROM public.allocator_equity_derived\n   WHERE allocator_id = v_uid\n     AND NOT EXISTS (SELECT 1 FROM public.api_keys WHERE user_id = v_uid AND deleted_at IS NULL);\n  RETURN 0;","occurrences":1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'lastkey');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, false, true);
  v_hist := pg_temp.kd_hist(u_a, k_a);
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_hist2 := pg_temp.kd_hist(u_a, k_a);
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a AND deleted_at IS NULL;
  IF v_hist IS DISTINCT FROM 'csv=1 marks=1 flow=1 clock=1 hold=0 curve=1 inputs=1'
     OR v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '0'
     OR v_n <> 0 OR v_hist2 IS DISTINCT FROM v_hist THEN
    RAISE EXCEPTION 'TEST FAILED (KD-NO-LAST-KEY-WIPE): deleting the allocator''s only key changed the derived series or its history (seeded %, after %, answer %, live keys left %, expected 0).', v_hist, v_hist2, v_res, v_n;
  END IF;

  -- ===== ARM KD-ENQUEUE - a delete enqueues the allocator compose in its own transaction ==============
  -- The delete leaves exactly one in-flight derive_allocator_equity row for the caller, created at the
  -- key's deleted_at (both are the transaction's now()), through the plan 01 helper.
  -- RED-UNDER: remove the delete body's enqueue (the PERFORM of _enqueue_lifecycle_recompute) in
  --            migration 20261221120000. The key is deleted and the book is not recomputed until the
  --            nightly run.
  -- RED-UNDER-M: {"arm":"KD-ENQUEUE","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  -- DELETE-ENQUEUE: the recompute commits with the delete, in this transaction, targeting the\n  -- caller's own uid and never a parameter.\n  PERFORM public._enqueue_lifecycle_recompute('derive_allocator_equity', v_uid);\n","replace":"  -- DELETE-ENQUEUE: the recompute commits with the delete, in this transaction, targeting the\n  -- caller's own uid and never a parameter.\n","occurrences":1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'enqueue');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_inflight := pg_temp.kd_inflight(u_a);
  SELECT deleted_at INTO v_ts FROM public.api_keys WHERE id = k_a;
  SELECT cj.created_at INTO v_created
    FROM public.compute_jobs cj
   WHERE cj.allocator_id = u_a AND cj.kind = 'derive_allocator_equity'
     AND cj.status IN ('pending', 'running', 'done_pending_children')
   LIMIT 1;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '0'
     OR v_ts IS NULL OR v_inflight <> 1 OR v_created IS DISTINCT FROM v_ts THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ENQUEUE): a delete did not leave exactly one in-flight derive_allocator_equity compose created at the key''s deleted_at (answer %, deleted_at %, in-flight rows %, job created_at %). The book would not recompute until the nightly run.', v_res, v_ts, v_inflight, v_created;
  END IF;

  -- ===== ARM KD-IDEMPOTENT - deleting a tombstone changes nothing a second time ========================
  -- The first delete tombstones the key and queues a compose; that compose is then marked done, so a second
  -- enqueue would be visible as a new in-flight row. The tombstone's deleted_at is set to a fixed past
  -- instant (allowed by every CHECK) so a re-stamp would be visible inside one transaction. The second
  -- call carries a different history choice, which must not be applied either.
  -- RED-UNDER: remove the already-a-tombstone early return in migration 20261221120000. A repeated delete
  --            then queues a compose although nothing changed.
  -- RED-UNDER-M: {"arm":"KD-IDEMPOTENT","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  IF v_deleted_at IS NOT NULL THEN\n    RETURN 0;\n  END IF;\n","replace":"","occurrences":1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'idempotent');
  v_res := pg_temp.kd_delete(u_a, k_a, false, 'exclude', false);
  UPDATE public.api_keys SET deleted_at = TIMESTAMPTZ '2026-01-01 00:00:00+00' WHERE id = k_a;
  UPDATE public.compute_jobs SET status = 'done'
   WHERE allocator_id = u_a AND kind = 'derive_allocator_equity' AND status = 'pending';
  v_res2 := pg_temp.kd_delete(u_a, k_a, false, 'include', false);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  v_inflight := pg_temp.kd_inflight(u_a);
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL
     OR (v_res2 ->> 'ret') IS DISTINCT FROM '0'
     OR v_row.deleted_at IS DISTINCT FROM TIMESTAMPTZ '2026-01-01 00:00:00+00'
     OR v_row.history_inclusion IS DISTINCT FROM 'exclude'
     OR v_row.api_key_encrypted IS NOT NULL OR v_row.dek_encrypted IS NOT NULL
     OR v_inflight <> 0 OR v_jobs <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-IDEMPOTENT): a second delete of a tombstone changed or queued something (first answer %, second answer %, deleted_at % expected 2026-01-01, history % expected exclude, in-flight rows % expected 0, compose rows % expected 1).', v_res, v_res2, v_row.deleted_at, v_row.history_inclusion, v_inflight, v_jobs;
  END IF;

  -- ===== ARM KD-SET-DEPARTED - a tombstone keeps its history switch ===================================
  -- The S8.5 row of a deleted key offers the include switch. set_departed_key_history_inclusion on the
  -- tombstone returns true and stores include; the compose the delete just queued is pending, not running,
  -- so the function's in-flight refusal does not apply.
  -- RED-UNDER: on the live database add a CHECK that forbids history_inclusion = 'include' on a row with
  --            deleted_at (a post-apply `sql` step). The switch's UPDATE is then refused.
  -- RED-UNDER-M: {"arm":"KD-SET-DEPARTED","apply":[{"kind":"sql","stmt":"ALTER TABLE public.api_keys ADD CONSTRAINT kd_twin_no_include_on_tombstone CHECK (deleted_at IS NULL OR history_inclusion IS DISTINCT FROM 'include')"}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'setdeparted', NULL);
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_setdep(u_a, k_a, 'include');
  SELECT history_inclusion INTO v_str FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR v_res2 ->> 'sqlstate' IS NOT NULL OR (v_res2 ->> 'ret') IS DISTINCT FROM 'true'
     OR v_str IS DISTINCT FROM 'include' THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SET-DEPARTED): the include switch did not work on a tombstone (delete answer %, switch answer %, history_inclusion % expected include).', v_res, v_res2, v_str;
  END IF;

  -- ===== ARM KD-INCLUDE-ARG - the history choice rides the delete ======================================
  -- include is stored by the same UPDATE that tombstones the key; any other value raises 22023
  -- HISTORY_INCLUSION_INVALID before any write, leaving the key live with its credentials and no job.
  -- RED-UNDER: drop the delete's value validation (IF FALSE) in migration 20261221120000. The value then
  --            reaches the column's CHECK and the caller sees 23514 instead of the named refusal.
  -- RED-UNDER-M: {"arm":"KD-INCLUDE-ARG","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  IF p_history_inclusion IS NOT NULL\n     AND p_history_inclusion NOT IN ('include', 'exclude') THEN","replace":"  IF FALSE THEN","occurrences":1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'includearg');
  v_res := pg_temp.kd_delete(u_a, k_a, false, 'include', false);
  SELECT history_inclusion INTO v_str FROM public.api_keys WHERE id = k_a;
  u_b := pg_temp.kd_user();
  k_b := pg_temp.kd_key(u_b, 'includebogus');
  v_res2 := pg_temp.kd_delete(u_b, k_b, false, 'bogus', false);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_b;
  v_jobs := pg_temp.kd_inflight(u_b);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_str IS DISTINCT FROM 'include'
     OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '22023'
     OR v_res2 ->> 'msg' IS DISTINCT FROM 'HISTORY_INCLUSION_INVALID'
     OR v_row.deleted_at IS NOT NULL OR v_row.api_key_encrypted IS NULL OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-INCLUDE-ARG): the history choice was not stored with the delete or a bogus value was not refused 22023 HISTORY_INCLUSION_INVALID with the key left live (include call %, stored % expected include; bogus call %, deleted_at % expected NULL, credential kept %, in-flight rows % expected 0).', v_res, v_str, v_res2, v_row.deleted_at, v_row.api_key_encrypted IS NOT NULL, v_jobs;
  END IF;

  -- ===== ARM KD-OWNER - only the key's owner may delete it ===========================================
  -- User B calls on user A's key and gets 42501 with nothing written or queued; a call with no signed-in
  -- caller (no sub claim) gets 42501 too: the lookup is scoped to auth.uid(), and the enqueue needs the
  -- caller's id as its target.
  -- RED-UNDER: drop the caller scope from the delete's row lookup in migration 20261221120000. B's call
  --            then tombstones A's key.
  -- RED-UNDER-M: {"arm":"KD-OWNER","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"   WHERE id = p_api_key_id\n     AND user_id = v_uid\n     FOR UPDATE;","replace":"   WHERE id = p_api_key_id\n     FOR UPDATE;","occurrences":1}]}
  u_a := pg_temp.kd_user();
  u_b := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'owner');
  v_res := pg_temp.kd_delete(u_b, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_delete(NULL, k_a, false, NULL, true);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id IN (u_a, u_b);
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '42501' OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '42501'
     OR v_row.deleted_at IS NOT NULL OR v_row.api_key_encrypted IS NULL OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-OWNER): a caller who does not own the key, or no caller, was not refused 42501 with nothing written (other user''s answer %, no-caller answer %, deleted_at % expected NULL, credential kept %, compose rows % expected 0).', v_res, v_res2, v_row.deleted_at, v_row.api_key_encrypted IS NOT NULL, v_jobs;
  END IF;

  -- ===== ARM KD-DISCONNECT-NOOP - disconnecting a tombstone does nothing ===============================
  -- A tombstone is already departed, so disconnect_allocator_api_key answers false as for any departed
  -- key, changes nothing and enqueues nothing (the compose the delete queued is marked done first, so a new
  -- enqueue would be visible).
  -- RED-UNDER: disable the disconnect body's already-departed return in migration 20261221120000. The
  --            disconnect then enqueues a compose for a key that did not change.
  -- RED-UNDER-M: {"arm":"KD-DISCONNECT-NOOP","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  IF v_already_disc IS NOT NULL THEN\n    RETURN false;","replace":"  IF FALSE THEN\n    RETURN false;","occurrences":1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'disconnectnoop');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  SELECT deleted_at, disconnected_at INTO v_ts, v_ts2 FROM public.api_keys WHERE id = k_a;
  UPDATE public.compute_jobs SET status = 'done'
   WHERE allocator_id = u_a AND kind = 'derive_allocator_equity' AND status = 'pending';
  v_res2 := pg_temp.kd_disconnect(u_a, k_a);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  v_inflight := pg_temp.kd_inflight(u_a);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL
     OR (v_res2 ->> 'ret') IS DISTINCT FROM 'false'
     OR v_row.deleted_at IS DISTINCT FROM v_ts OR v_row.disconnected_at IS DISTINCT FROM v_ts2
     OR v_inflight <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-DISCONNECT-NOOP): disconnecting a tombstone did not return false with nothing changed and nothing queued (delete answer %, disconnect answer %, deleted_at % then %, disconnected_at % then %, in-flight rows % expected 0).', v_res, v_res2, v_ts, v_row.deleted_at, v_ts2, v_row.disconnected_at, v_inflight;
  END IF;

  -- ===== ARM KD-CHECK-CRED-REQUIRED - a LIVE row must carry a credential ===============================
  -- As the session owner (who bypasses RLS and every grant), inserting a row with no deleted_at and a NULL
  -- api_key_encrypted is refused 23514 naming api_keys_credential_required_unless_deleted. The column lost
  -- its NOT NULL so a tombstone can clear it; this CHECK is what keeps every OTHER row credentialled.
  -- RED-UNDER: on the live database ALTER TABLE public.api_keys DROP CONSTRAINT
  --            api_keys_credential_required_unless_deleted. A credential-less live row is then accepted.
  -- RED-UNDER-M: {"arm":"KD-CHECK-CRED-REQUIRED","apply":[{"kind":"sql","stmt":"ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_credential_required_unless_deleted"}]}
  u_a := pg_temp.kd_user();
  v_res := pg_temp.kd_try(format('INSERT INTO public.api_keys (user_id, exchange, label, api_key_encrypted) VALUES (%L, %L, %L, NULL)', u_a, 'okx', 'key tombstone nocred'));
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a;
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '23514'
     OR v_res ->> 'constraint' IS DISTINCT FROM 'api_keys_credential_required_unless_deleted'
     OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CHECK-CRED-REQUIRED): inserting a live api_keys row with a NULL api_key_encrypted was not refused 23514 by api_keys_credential_required_unless_deleted (answer %, rows stored %, expected 0). Without the CHECK any writer could leave a live key with nothing to sign requests with.', v_res, v_n;
  END IF;

  -- ===== ARM KD-CHECK-DEPARTED - a tombstone cannot be revived ========================================
  -- On a tombstone made by the RPC, an UPDATE setting is_active = true, and separately one setting
  -- disconnected_at = NULL, are each refused 23514 naming api_keys_tombstone_is_departed. Every reader
  -- that filters disconnected_at IS NULL relies on a tombstone staying departed.
  -- RED-UNDER: on the live database ALTER TABLE public.api_keys DROP CONSTRAINT
  --            api_keys_tombstone_is_departed. A writer could then revive a tombstone by hand.
  -- RED-UNDER-M: {"arm":"KD-CHECK-DEPARTED","apply":[{"kind":"sql","stmt":"ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_tombstone_is_departed"}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'departed');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_try(format('UPDATE public.api_keys SET is_active = true WHERE id = %L', k_a));
  v_res3 := pg_temp.kd_try(format('UPDATE public.api_keys SET disconnected_at = NULL WHERE id = %L', k_a));
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '23514'
     OR v_res2 ->> 'constraint' IS DISTINCT FROM 'api_keys_tombstone_is_departed'
     OR v_res3 ->> 'sqlstate' IS DISTINCT FROM '23514'
     OR v_res3 ->> 'constraint' IS DISTINCT FROM 'api_keys_tombstone_is_departed' THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CHECK-DEPARTED): a tombstone was revived or the refusal did not name api_keys_tombstone_is_departed (delete answer %, is_active=true answer %, disconnected_at=NULL answer %, expected 23514 twice).', v_res, v_res2, v_res3;
  END IF;

  -- ===== ARM KD-CHECK-NO-CRED - a tombstone cannot be re-credentialled ================================
  -- On a tombstone, writing api_key_encrypted, and separately dek_encrypted, is refused 23514 naming
  -- api_keys_tombstone_has_no_credentials. A writer that did not know the key was deleted (a stale worker
  -- write, a rotate-secret route) must not put a secret back.
  -- RED-UNDER: on the live database ALTER TABLE public.api_keys DROP CONSTRAINT
  --            api_keys_tombstone_has_no_credentials. A secret could then be written onto a tombstone.
  -- RED-UNDER-M: {"arm":"KD-CHECK-NO-CRED","apply":[{"kind":"sql","stmt":"ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_tombstone_has_no_credentials"}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'nocred');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_try(format('UPDATE public.api_keys SET api_key_encrypted = %L WHERE id = %L', 'x', k_a));
  v_res3 := pg_temp.kd_try(format('UPDATE public.api_keys SET dek_encrypted = %L WHERE id = %L', 'x', k_a));
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '23514'
     OR v_res2 ->> 'constraint' IS DISTINCT FROM 'api_keys_tombstone_has_no_credentials'
     OR v_res3 ->> 'sqlstate' IS DISTINCT FROM '23514'
     OR v_res3 ->> 'constraint' IS DISTINCT FROM 'api_keys_tombstone_has_no_credentials' THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CHECK-NO-CRED): a credential was written onto a tombstone or the refusal did not name api_keys_tombstone_has_no_credentials (delete answer %, api_key_encrypted answer %, dek_encrypted answer %, expected 23514 twice).', v_res, v_res2, v_res3;
  END IF;

  -- ===== ARM KD-SANITIZE-HOLDINGS - sanitize_user erases a user whose live key has holdings ===========
  -- Phase 294 plan 05 amendment (D-02-1). allocator_holdings.api_key_id is ON DELETE RESTRICT, and sanitize_user
  -- deleted the subject's api_keys with no holdings delete ahead of it, so it raised 23503 for any user with a
  -- holdings row and erased nothing (measured). Two LIVE keys of one user (no tombstone anywhere, so the keep-
  -- tombstone twin of KD-ERASURE-SANITIZE cannot reach this arm), one with a holdings row: after sanitize_user the
  -- call returned true, raised nothing, and the user's keys and holdings are gone. This arm runs BEFORE
  -- KD-ERASURE-SANITIZE, which also seeds holdings, so the twin names this arm first.
  -- RED-UNDER: remove the holdings delete from sanitize_user in migration 20261224058000 (its newest body). The call then
  --            raises 23503 on the RESTRICT foreign key and the user's keys survive.
  -- RED-UNDER-M: {"arm": "KD-SANITIZE-HOLDINGS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM allocator_holdings WHERE allocator_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sanitizeholdings');
  k_b := pg_temp.kd_key(u_a, 'sanitizeholdingsplain');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, true, false);
  v_state := NULL; v_msg := NULL; v_san := NULL;
  BEGIN
    v_san := public.sanitize_user(u_a);
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE; v_msg := SQLERRM;
  END;
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a;
  SELECT count(*) INTO v_jobs FROM public.allocator_holdings WHERE allocator_id = u_a;
  IF v_state IS NOT NULL OR v_san IS NOT TRUE OR v_n <> 0 OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-HOLDINGS): sanitize_user did not erase a user whose live key has a holdings row (raised % (%), returned %, key rows left % expected 0, holdings left % expected 0). allocator_holdings.api_key_id is ON DELETE RESTRICT, so the holdings must go before the keys.', COALESCE(v_state, 'none'), COALESCE(v_msg, 'none'), COALESCE(v_san::text, 'NULL'), v_n, v_jobs;
  END IF;

  -- ===== ARM KD-LIFECYCLE-KEEPS-DERIVED - a disconnect and a reconnect keep the derived book ===========
  -- Phase 303 ERASEBOOK (SC-2). sanitize_user now deletes the subject's allocator_equity_derived rows; nothing else
  -- may. A user with an equity_curve and a key_inputs row disconnects the key and reconnects it: both calls answer
  -- true and the user's derived rows are byte-equal after each. (A delete outside an erasure is held by
  -- KD-HISTORY-KEPT and KD-NO-LAST-KEY-WIPE above.)
  -- RED-UNDER: on the live database create an AFTER UPDATE trigger on public.api_keys that deletes the owner's
  --            allocator_equity_derived rows when a live key becomes disconnected (two post-apply `sql` steps).
  -- RED-UNDER-M: {"arm":"KD-LIFECYCLE-KEEPS-DERIVED","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public._kd_twin_wipe_derived() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN DELETE FROM public.allocator_equity_derived WHERE allocator_id = NEW.user_id; RETURN NULL; END $f$"},{"kind":"sql","stmt":"CREATE TRIGGER _kd_twin_wipe_derived AFTER UPDATE ON public.api_keys FOR EACH ROW WHEN (OLD.disconnected_at IS NULL AND NEW.disconnected_at IS NOT NULL AND NEW.deleted_at IS NULL) EXECUTE FUNCTION public._kd_twin_wipe_derived()"}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'lifecyclederived');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, false, true);
  v_before := pg_temp.kd_derived(u_a);
  v_res := pg_temp.kd_disconnect(u_a, k_a);
  v_str := pg_temp.kd_derived(u_a);
  v_res2 := pg_temp.kd_try_as(u_a, format('SELECT public.reconnect_allocator_api_key(%L)', k_a));
  v_after := pg_temp.kd_derived(u_a);
  SELECT count(*) INTO v_n FROM public.api_keys WHERE id = k_a AND disconnected_at IS NULL AND reconnected_at IS NOT NULL;
  IF v_before IS NULL OR v_res ->> 'ret' IS DISTINCT FROM 'true' OR v_res2 ->> 'sqlstate' IS NOT NULL OR v_n <> 1
     OR v_str IS DISTINCT FROM v_before OR v_after IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LIFECYCLE-KEEPS-DERIVED): a disconnect or a reconnect outside an erasure changed the owner''s allocator_equity_derived rows, or did not run (disconnect answer %, reconnect answer %, reconnected rows % expected 1, derived before %, after the disconnect %, after the reconnect %).', v_res, v_res2, v_n, COALESCE(v_before, 'none'), COALESCE(v_str, 'none'), COALESCE(v_after, 'none');
  END IF;

  -- ===== ARM KD-SANITIZE-DERIVED - sanitize_user erases the subject's derived equity curve =============
  -- Phase 303 ERASEBOOK (SC-1, 294 D-02-2). allocator_equity_derived references auth.users only, and sanitize_user
  -- updates that row and never deletes it, so no cascade ever removed the curve. The subject owns two live
  -- keys, both with history, an equity_curve row, and rows of three other families (two key_inputs, and a family
  -- no code writes, because the kind column has no CHECK and a new family needs no migration). One erasure is read by
  -- this arm and the two after it; a control allocator with the same rows is read by KD-SANITIZE-DERIVED-CONTROL. No
  -- tombstone here: the keep-tombstone twin of KD-ERASURE-SANITIZE, which holds that case, must not reach these arms.
  -- RED-UNDER: remove the added derived-book delete from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm":"KD-SANITIZE-DERIVED","apply":[{"kind":"edit","file":"supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","find":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n\n  DELETE FROM api_keys","replace":"  DELETE FROM api_keys","occurrences":1}]}
  u_a := pg_temp.kd_user();
  u_c := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sanitizederived');
  k_b := pg_temp.kd_key(u_a, 'sanitizederivedlive');
  k_c := pg_temp.kd_key(u_c, 'sanitizederivedctl');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, true, true);
  PERFORM pg_temp.kd_seed_history(u_a, k_b, true, false);
  PERFORM pg_temp.kd_seed_history(u_c, k_c, true, true);
  INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload)
  VALUES (u_a, 'key_inputs:' || k_b::text, '{}'::jsonb), (u_a, 'kd_future_family', '{}'::jsonb),
         (u_c, 'kd_future_family', '{}'::jsonb);
  SELECT count(*) INTO v_jobs FROM public.allocator_equity_derived WHERE allocator_id = u_a;
  v_hist_c := pg_temp.kd_hist(u_c, k_c) || ' ' || COALESCE(pg_temp.kd_derived(u_c), 'none');
  v_state := NULL; v_msg := NULL; v_san := NULL;
  BEGIN
    v_san := public.sanitize_user(u_a);
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE; v_msg := SQLERRM;
  END;
  SELECT count(*) INTO v_n FROM public.allocator_equity_derived WHERE allocator_id = u_a AND kind = 'equity_curve';
  IF v_jobs <> 4 OR v_state IS NOT NULL OR v_san IS NOT TRUE OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-DERIVED): sanitize_user did not erase the subject''s derived equity curve (derived rows before the erasure % expected 4, sanitize raised % (%) and returned %, equity_curve rows left % expected 0).', v_jobs, COALESCE(v_state, 'none'), COALESCE(v_msg, 'none'), COALESCE(v_san::text, 'NULL'), v_n;
  END IF;

  -- ===== ARM KD-SANITIZE-DERIVED-FAMILIES - every other stored derivative of the book goes too =========
  -- Phase 303 ERASEBOOK (SC-1). After the erasure above no derived row of ANY family is left for the subject, and none
  -- of the per-key derivatives (daily returns, nav marks, flow prices, clock readings) or holdings of either key.
  -- RED-UNDER: narrow the added delete to kind equity_curve in migration 20261224058000.
  -- RED-UNDER-M: {"arm":"KD-SANITIZE-DERIVED-FAMILIES","apply":[{"kind":"edit","file":"supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","find":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n\n  DELETE FROM api_keys","replace":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id AND kind = 'equity_curve';\n\n  DELETE FROM api_keys","occurrences":1}]}
  SELECT string_agg(kind, ', ' ORDER BY kind) INTO v_str FROM public.allocator_equity_derived WHERE allocator_id = u_a;
  v_hist := pg_temp.kd_hist(u_a, k_a);
  v_hist2 := pg_temp.kd_hist(u_a, k_b);
  IF v_str IS NOT NULL
     OR v_hist IS DISTINCT FROM 'csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=0'
     OR v_hist2 IS DISTINCT FROM 'csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=0' THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-DERIVED-FAMILIES): a stored derivative of the subject''s book survived sanitize_user (derived kinds left: % expected none, first key history %, second key history %, expected all zero).', COALESCE(v_str, 'none'), v_hist, v_hist2;
  END IF;

  -- ===== ARM KD-SANITIZE-DERIVED-CONTROL - another allocator's derived book is untouched ===============
  -- Phase 303 ERASEBOOK (SC-1). The control allocator's derived rows and key history read the same before and after
  -- the subject's erasure.
  -- RED-UNDER: drop the allocator filter of the added delete in migration 20261224058000.
  -- RED-UNDER-M: {"arm":"KD-SANITIZE-DERIVED-CONTROL","apply":[{"kind":"edit","file":"supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","find":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n\n  DELETE FROM api_keys","replace":"  DELETE FROM allocator_equity_derived;\n\n  DELETE FROM api_keys","occurrences":1}]}
  v_hist_c2 := pg_temp.kd_hist(u_c, k_c) || ' ' || COALESCE(pg_temp.kd_derived(u_c), 'none');
  SELECT count(*) INTO v_n FROM public.allocator_equity_derived WHERE allocator_id = u_c;
  IF v_n <> 3 OR v_hist_c2 IS DISTINCT FROM v_hist_c THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-DERIVED-CONTROL): erasing one user changed another allocator''s book (control derived rows % expected 3, before %, after %).', v_n, v_hist_c, v_hist_c2;
  END IF;

  -- ===== ARM KD-ERASED-WRITE-DROPPED - a late worker write for an erased user leaves no row ===========
  -- Phase 303 ERASEBOOK. A compose or derive that was queued or running during the erasure upserts into
  -- allocator_equity_derived afterwards, and its only foreign key (auth.users) still holds. The trigger drops the write
  -- for the erased subject and lets the control allocator's upsert through.
  -- RED-UNDER: make the trigger's ban test never true in migration 20261222230000.
  -- RED-UNDER-M: {"arm":"KD-ERASED-WRITE-DROPPED","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"AND banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN","replace":"AND false) THEN","occurrences":1}]}
  INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload)
  VALUES (u_a, 'equity_curve', '{"v": "late"}'::jsonb), (u_c, 'equity_curve', '{"v": "late"}'::jsonb)
  ON CONFLICT (allocator_id, kind) DO UPDATE SET payload = EXCLUDED.payload;
  SELECT count(*) INTO v_n FROM public.allocator_equity_derived WHERE allocator_id = u_a;
  SELECT count(*) INTO v_jobs FROM public.allocator_equity_derived WHERE allocator_id = u_c AND payload ->> 'v' = 'late';
  IF v_n <> 0 OR v_jobs <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ERASED-WRITE-DROPPED): a write for an erased user was kept, or a live allocator''s write was dropped (erased user rows % expected 0, live allocator rows written % expected 1).', v_n, v_jobs;
  END IF;

  -- ===== ARM KD-ERASED-WRITE-LIVE-NAME - a live user named '[deleted]' keeps their writes ==============
  -- Phase 303 ERASEBOOK. A signup can carry the display name '[deleted]' (handle_new_user copies it), and dropping that
  -- user's writes would empty a live book in silence. The trigger reads the ban, not the name.
  -- RED-UNDER: make the trigger read the profile name instead of the ban in migration 20261222230000.
  -- RED-UNDER-M: {"arm":"KD-ERASED-WRITE-LIVE-NAME","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"SELECT 1 FROM auth.users\n              WHERE id = NEW.allocator_id AND banned_until = '9999-12-31 00:00:00+00'::timestamptz)","replace":"SELECT 1 FROM profiles WHERE id = NEW.allocator_id AND display_name = '[deleted]')","occurrences":1}]}
  u_b := pg_temp.kd_user();
  UPDATE public.profiles SET display_name = '[deleted]' WHERE id = u_b;
  INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload) VALUES (u_b, 'equity_curve', '{}'::jsonb);
  SELECT count(*) INTO v_n FROM public.allocator_equity_derived WHERE allocator_id = u_b;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ERASED-WRITE-LIVE-NAME): the derived write of a live user whose display name is [deleted] was dropped (rows % expected 1).', v_n;
  END IF;

  -- ===== ARM KD-ERASED-WRITE-RENAMED - an erased user cannot rename themselves past the trigger =========
  -- Phase 303 ERASEBOOK. An erased user's access token still updates their own profiles row until it expires, so a test on
  -- the name could be lifted by a rename. The subject is renamed, written for, and named back for the arms below.
  -- RED-UNDER: add a test on the profile name to the trigger in migration 20261222230000.
  -- RED-UNDER-M: {"arm":"KD-ERASED-WRITE-RENAMED","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN","replace":"banned_until = '9999-12-31 00:00:00+00'::timestamptz AND EXISTS (SELECT 1 FROM profiles WHERE id = NEW.allocator_id AND display_name = '[deleted]')) THEN","occurrences":1}]}
  UPDATE public.profiles SET display_name = 'kd renamed' WHERE id = u_a;
  INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload) VALUES (u_a, 'equity_curve', '{}'::jsonb);
  SELECT count(*) INTO v_n FROM public.allocator_equity_derived WHERE allocator_id = u_a;
  UPDATE public.profiles SET display_name = '[deleted]' WHERE id = u_a;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ERASED-WRITE-RENAMED): an erased user who renamed themselves was written for again (rows % expected 0).', v_n;
  END IF;

  -- ===== ARM KD-ERASED-WRITE-LOCK - the trigger locks the owner's profile row ==========================
  -- Phase 303 ERASEBOOK. Without the row lock a write still open while sanitize_user runs is invisible to its delete and
  -- commits afterwards (measured with two sessions). One session cannot show the wait, so the arm reads the lock itself:
  -- xmax of the owner's fresh profiles row is 0 before a derived write and set after it (the derived table's foreign key
  -- names auth.users, so nothing else locks profiles). xmax cannot tell the lock strength, and FOR KEY SHARE does not
  -- conflict with sanitize_user's update, so the arm also reads that the body, comments stripped, says FOR SHARE.
  -- RED-UNDER: remove FOR SHARE from the trigger's read in migration 20261222230000.
  -- RED-UNDER-M: {"arm":"KD-ERASED-WRITE-LOCK","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"WHERE id = NEW.allocator_id FOR SHARE;","replace":"WHERE id = NEW.allocator_id;","occurrences":1}]}
  -- Seeded by plain INSERTs, never kd_user: its ON CONFLICT DO UPDATE already locks the row in this transaction.
  u_b := gen_random_uuid();
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (u_b, '00000000-0000-0000-0000-000000000000', 'test-keytombstone-' || u_b || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name)
  SELECT u_b, 'key tombstone ' || u_b WHERE NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = u_b);
  SELECT xmax::text INTO v_str FROM public.profiles WHERE id = u_b;
  INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload) VALUES (u_b, 'equity_curve', '{}'::jsonb);
  SELECT xmax::text INTO v_str2 FROM public.profiles WHERE id = u_b;
  SELECT count(*) INTO v_n FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.drop_erased_allocator_write()')
     AND position('FOR SHARE;' IN regexp_replace(p.prosrc, '--[^' || chr(10) || ']*', '', 'g')) > 0;
  IF v_str IS DISTINCT FROM '0' OR v_str2 IS NOT DISTINCT FROM '0' OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ERASED-WRITE-LOCK): a derived write did not lock its owner''s profiles row, so an open write can outlive an erasure (xmax before % expected 0, after % expected non-zero, bodies that say FOR SHARE % expected 1).', v_str, v_str2, v_n;
  END IF;

  -- ===== ARM KD-SANITIZE-REPEAT - a second erasure call removes a row that got in after the first ======
  -- Phase 303 ERASEBOOK. With the trigger off, a derived row is written for the erased subject (the state an erasure
  -- before the trigger existed could leave). A second sanitize_user still answers false and removes the row.
  -- RED-UNDER: skip the derived-book delete when the account is already erased, in migration 20261224058000.
  -- RED-UNDER-M: {"arm":"KD-SANITIZE-REPEAT","apply":[{"kind":"edit","file":"supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","find":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n\n  DELETE FROM api_keys","replace":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id AND NOT v_already_sanitized;\n\n  DELETE FROM api_keys","occurrences":1}]}
  ALTER TABLE public.allocator_equity_derived DISABLE TRIGGER allocator_equity_derived_drop_erased;
  INSERT INTO public.allocator_equity_derived (allocator_id, kind, payload) VALUES (u_a, 'equity_curve', '{}'::jsonb);
  ALTER TABLE public.allocator_equity_derived ENABLE TRIGGER allocator_equity_derived_drop_erased;
  SELECT count(*) INTO v_jobs FROM public.allocator_equity_derived WHERE allocator_id = u_a;
  v_san := public.sanitize_user(u_a);
  SELECT count(*) INTO v_n FROM public.allocator_equity_derived WHERE allocator_id = u_a;
  IF v_jobs <> 1 OR v_san IS NOT FALSE OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-REPEAT): a second sanitize_user did not remove a derived row left after the first (rows before % expected 1, returned % expected false, rows after % expected 0).', v_jobs, COALESCE(v_san::text, 'NULL'), v_n;
  END IF;

  -- ===== ARM KD-SANITIZE-SCENARIOS - the subject's saved scenarios and share links are erased ==========
  -- Phase 303 ERASEBOOK. scenarios and scenario_shares reference profiles, which sanitize_user keeps, so no cascade
  -- fired and get_shared_scenario kept serving an erased user's draft. The link resolves before the erasure and not
  -- after it, and no scenario or share row of the subject is left. The control's link is read by the next arm.
  -- RED-UNDER: remove the scenarios delete from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm":"KD-SANITIZE-SCENARIOS","apply":[{"kind":"edit","file":"supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","find":"  DELETE FROM scenarios WHERE allocator_id = p_user_id;\n\n","replace":"\n","occurrences":1}]}
  u_a := pg_temp.kd_user();
  u_c := pg_temp.kd_user();
  INSERT INTO public.scenarios (allocator_id, name, draft, schema_version)
  VALUES (u_a, 'kd scenario', '{}'::jsonb, 4), (u_c, 'kd scenario', '{}'::jsonb, 4);
  INSERT INTO public.scenario_shares (scenario_id, created_by, token_hash)
  SELECT s.id, s.allocator_id, 'kd-' || s.allocator_id::text FROM public.scenarios s WHERE s.allocator_id IN (u_a, u_c);
  SELECT count(*) INTO v_jobs FROM public.get_shared_scenario('kd-' || u_a::text);
  v_san := public.sanitize_user(u_a);
  SELECT count(*) INTO v_n FROM public.get_shared_scenario('kd-' || u_a::text);
  SELECT count(*) INTO v_inflight
    FROM (SELECT id FROM public.scenarios WHERE allocator_id = u_a
          UNION ALL SELECT id FROM public.scenario_shares WHERE created_by = u_a) r;
  IF v_jobs <> 1 OR v_san IS NOT TRUE OR v_n <> 0 OR v_inflight <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-SCENARIOS): an erased user''s scenario or its share link survived sanitize_user (link resolved before % expected 1, returned %, link resolves after % expected 0, scenario and share rows left % expected 0).', v_jobs, COALESCE(v_san::text, 'NULL'), v_n, v_inflight;
  END IF;

  -- ===== ARM KD-SANITIZE-SCENARIOS-CONTROL - another user's scenario and link still work ===============
  -- RED-UNDER: drop the allocator filter of the scenarios delete in migration 20261224058000.
  -- RED-UNDER-M: {"arm":"KD-SANITIZE-SCENARIOS-CONTROL","apply":[{"kind":"edit","file":"supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","find":"  DELETE FROM scenarios WHERE allocator_id = p_user_id;\n\n","replace":"  DELETE FROM scenarios;\n\n","occurrences":1}]}
  SELECT count(*) INTO v_n FROM public.get_shared_scenario('kd-' || u_c::text);
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-SCENARIOS-CONTROL): erasing one user broke another user''s scenario share link (resolves % expected 1).', v_n;
  END IF;

  -- ===== ARM KD-ERASED-SCENARIO-DROPPED - an erased user cannot save a scenario =========================
  -- Phase 303 ERASEBOOK. An access token stays valid until it expires, so an erased user could still insert a scenario
  -- through PostgREST and share it. After the erasure above the subject's insert leaves no row, and the control's lands.
  -- RED-UNDER: drop the trigger scenarios_drop_erased on the live database (one post-apply `sql` step).
  -- RED-UNDER-M: {"arm":"KD-ERASED-SCENARIO-DROPPED","apply":[{"kind":"sql","stmt":"DROP TRIGGER scenarios_drop_erased ON public.scenarios"}]}
  INSERT INTO public.scenarios (allocator_id, name, draft, schema_version)
  VALUES (u_a, 'kd late scenario', '{}'::jsonb, 4), (u_c, 'kd late scenario', '{}'::jsonb, 4);
  SELECT count(*) INTO v_n FROM public.scenarios WHERE allocator_id = u_a;
  SELECT count(*) INTO v_jobs FROM public.scenarios WHERE allocator_id = u_c AND name = 'kd late scenario';
  IF v_n <> 0 OR v_jobs <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ERASED-SCENARIO-DROPPED): an erased user could save a scenario, or a live user could not (erased user rows % expected 0, live user rows % expected 1).', v_n, v_jobs;
  END IF;

  -- ===== ARM KD-SANITIZE-REPEAT-SCENARIOS - a second erasure call removes a scenario saved after the first
  -- Phase 303 ERASEBOOK. With the trigger off, a scenario and a link are saved for the erased subject (the state an
  -- erasure before the trigger existed could leave). A second sanitize_user still answers false and the link stops resolving.
  -- RED-UNDER: skip the scenarios delete when the account is already erased, in migration 20261224058000.
  -- RED-UNDER-M: {"arm":"KD-SANITIZE-REPEAT-SCENARIOS","apply":[{"kind":"edit","file":"supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","find":"  DELETE FROM scenarios WHERE allocator_id = p_user_id;\n\n","replace":"  DELETE FROM scenarios WHERE allocator_id = p_user_id AND NOT v_already_sanitized;\n\n","occurrences":1}]}
  ALTER TABLE public.scenarios DISABLE TRIGGER scenarios_drop_erased;
  INSERT INTO public.scenarios (allocator_id, name, draft, schema_version) VALUES (u_a, 'kd scenario', '{}'::jsonb, 4);
  ALTER TABLE public.scenarios ENABLE TRIGGER scenarios_drop_erased;
  INSERT INTO public.scenario_shares (scenario_id, created_by, token_hash)
  SELECT s.id, s.allocator_id, 'kd-late-' || s.allocator_id::text FROM public.scenarios s WHERE s.allocator_id = u_a;
  SELECT count(*) INTO v_jobs FROM public.get_shared_scenario('kd-late-' || u_a::text);
  v_san := public.sanitize_user(u_a);
  SELECT count(*) INTO v_n FROM public.get_shared_scenario('kd-late-' || u_a::text);
  IF v_jobs <> 1 OR v_san IS NOT FALSE OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SANITIZE-REPEAT-SCENARIOS): a second sanitize_user left a scenario share link working (resolved before % expected 1, returned % expected false, resolves after % expected 0).', v_jobs, COALESCE(v_san::text, 'NULL'), v_n;
  END IF;

  -- ===== ARM KD-CREDS-REPLACED - replacing a strategy's key clears the copy its verification stored =====
  -- Phase 305. A verification keeps its own wrapped copy of the exchange credentials. The app deletes a key only after
  -- its strategy uses another one, so by then no link leads from the key to the copy. The arm takes that path: the
  -- strategy moves from key A to key B, then key A is deleted.
  -- RED-UNDER: drop the trigger on strategies on the live database.
  -- RED-UNDER-M: {"arm":"KD-CREDS-REPLACED","apply":[{"kind":"sql","stmt":"DROP TRIGGER strategies_clear_verification_credentials ON public.strategies"}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'credsreplaced');
  k_b := pg_temp.kd_key(u_a, 'credscontrol');
  s_1 := pg_temp.kd_verified_strategy(u_a, k_a);
  s_2 := pg_temp.kd_verified_strategy(u_a, NULL);
  s_3 := pg_temp.kd_verified_strategy(u_a, k_b);
  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
  VALUES (s_2, k_a, u_a, DATE '2026-01-01', 0);
  UPDATE public.strategies SET api_key_id = k_b WHERE id = s_1;
  DELETE FROM public.strategy_keys WHERE strategy_id = s_2 AND api_key_id = k_a;
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  IF v_res ->> 'sqlstate' IS NOT NULL OR pg_temp.kd_creds(s_1) <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CREDS-REPLACED): a replaced and deleted key left a credential copy on its former strategy''s verification (delete answer %, copies left % expected 0)', v_res, pg_temp.kd_creds(s_1);
  END IF;

  -- ===== ARM KD-CREDS-MEMBER - removing a key from a composite strategy clears the copy ================
  -- RED-UNDER: drop the trigger on strategy_keys on the live database.
  -- RED-UNDER-M: {"arm":"KD-CREDS-MEMBER","apply":[{"kind":"sql","stmt":"DROP TRIGGER strategy_keys_clear_verification_credentials ON public.strategy_keys"}]}
  IF pg_temp.kd_creds(s_2) <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CREDS-MEMBER): a removed member key left a credential copy on the composite strategy''s verification (copies left % expected 0)', pg_temp.kd_creds(s_2);
  END IF;

  -- ===== ARM KD-CREDS-CONTROL - a strategy whose key did not change keeps its copy ======================
  -- RED-UNDER: make the trigger function match every strategy in migration 20261223040000.
  -- RED-UNDER-M: {"arm":"KD-CREDS-CONTROL","apply":[{"kind":"edit","file":"supabase/migrations/20261223040000_clear_stored_credential_copies.sql","find":"WHERE v.strategy_id = v_strategy","replace":"WHERE true","occurrences":1}]}
  IF pg_temp.kd_creds(s_3) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CREDS-CONTROL): replacing one strategy''s key cleared the credential copy of another strategy (copies left % expected 1)', pg_temp.kd_creds(s_3);
  END IF;

  -- ===== ARM KD-CREDS-DELETE - removing the key row clears the copy ====================================
  -- The foreign key empties strategies.api_key_id, which fires the same trigger.
  -- RED-UNDER: make the trigger ignore a link that is emptied and not replaced.
  -- RED-UNDER-M: {"arm":"KD-CREDS-DELETE","apply":[{"kind":"sql","stmt":"DROP TRIGGER strategies_clear_verification_credentials ON public.strategies"},{"kind":"sql","stmt":"CREATE TRIGGER strategies_clear_verification_credentials AFTER UPDATE OF api_key_id ON public.strategies FOR EACH ROW WHEN (OLD.api_key_id IS NOT NULL AND NEW.api_key_id <> OLD.api_key_id) EXECUTE FUNCTION public.clear_verification_credentials()"}]}
  DELETE FROM public.api_keys WHERE id = k_b;
  IF pg_temp.kd_creds(s_3) <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CREDS-DELETE): a removed key row left a credential copy on its strategy''s verification (copies left % expected 0)', pg_temp.kd_creds(s_3);
  END IF;

  -- ===== ARM KD-CREDS-ACL - no client role can select the copy, and the other columns stay readable =====
  -- RED-UNDER: GRANT SELECT on the column TO authenticated on the live database.
  -- RED-UNDER-M: {"arm":"KD-CREDS-ACL","apply":[{"kind":"sql","stmt":"GRANT SELECT (encrypted_credentials) ON public.strategy_verifications TO authenticated"}]}
  IF has_column_privilege('anon', 'public.strategy_verifications', 'encrypted_credentials', 'SELECT')
     OR has_column_privilege('authenticated', 'public.strategy_verifications', 'encrypted_credentials', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.strategy_verifications', 'trust_tier', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.strategy_verifications', 'encrypted_credentials', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (KD-CREDS-ACL): strategy_verifications.encrypted_credentials must be selectable by service_role only, and trust_tier must stay readable by authenticated';
  END IF;

  -- ===== ARM KD-ERASURE-SANITIZE - account erasure through sanitize_user stays a TRUE delete ===========
  -- A tombstone carrying key-mode daily returns, nav marks, flow prices, clock readings AND a holdings row, plus a
  -- LIVE key of the same user that also carries a holdings row; sanitize_user for its user removes both keys, the
  -- holdings and every one of those rows; a control user's key and history are untouched. (Phase 294 plan 05 D-02-1:
  -- this arm used to seed no holdings row because sanitize_user raised 23503 for one; STEP 16 fixed that.) The
  -- allocator's derived series is not seeded here: KD-SANITIZE-DERIVED and its two siblings above hold its erasure
  -- (Phase 303, which closed D-02-2).
  -- RED-UNDER: on the live database create a BEFORE DELETE trigger on public.api_keys that skips every
  --            row with deleted_at set (two post-apply `sql` steps). sanitize_user's delete of the user's
  --            keys then leaves the tombstone behind.
  -- RED-UNDER-M: {"arm":"KD-ERASURE-SANITIZE","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public._kd_twin_keep_tombstone() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF OLD.deleted_at IS NOT NULL THEN RETURN NULL; END IF; RETURN OLD; END $f$"},{"kind":"sql","stmt":"CREATE TRIGGER _kd_twin_keep_tombstone BEFORE DELETE ON public.api_keys FOR EACH ROW EXECUTE FUNCTION public._kd_twin_keep_tombstone()"}]}
  u_a := pg_temp.kd_user();
  u_c := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sanitize');
  k_c := pg_temp.kd_key(u_c, 'sanitizecontrol');
  k_b := pg_temp.kd_key(u_a, 'sanitizelive');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, true, false);
  PERFORM pg_temp.kd_seed_history(u_a, k_b, true, false);
  PERFORM pg_temp.kd_seed_history(u_c, k_c, true, true);
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_hist := pg_temp.kd_hist(u_a, k_a);
  v_hist_c := pg_temp.kd_hist(u_c, k_c);
  v_state := NULL; v_msg := NULL; v_san := NULL;
  BEGIN
    v_san := public.sanitize_user(u_a);
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE; v_msg := SQLERRM;
  END;
  v_hist2 := pg_temp.kd_hist(u_a, k_a);
  v_hist_c2 := pg_temp.kd_hist(u_c, k_c);
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a;
  SELECT count(*) INTO v_jobs FROM public.allocator_holdings WHERE allocator_id = u_a;
  IF v_hist IS DISTINCT FROM 'csv=1 marks=1 flow=1 clock=1 hold=1 curve=0 inputs=0'
     OR v_res ->> 'sqlstate' IS NOT NULL
     OR v_state IS NOT NULL OR v_san IS NOT TRUE
     OR v_n <> 0 OR v_jobs <> 0
     OR v_hist2 IS DISTINCT FROM 'csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=0'
     OR v_hist_c2 IS DISTINCT FROM v_hist_c
     OR EXISTS (SELECT 1 FROM public.api_keys WHERE id = k_c AND api_key_encrypted IS NOT NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ERASURE-SANITIZE): sanitize_user did not remove a tombstone, a live key, their holdings and the history, or touched the control user (delete answer %, history before %, sanitize raised % (%) and returned %, key rows left % expected 0, holdings left % expected 0, history after % expected all zero, control history before % after %).', v_res, v_hist, COALESCE(v_state, 'none'), COALESCE(v_msg, 'none'), COALESCE(v_san::text, 'NULL'), v_n, v_jobs, v_hist2, v_hist_c, v_hist_c2;
  END IF;

  -- ===== ARM KD-ERASURE-AUTH - deleting the account removes a tombstone, its holdings and its history ==
  -- A second user's tombstone carries holdings, key-mode daily returns, nav marks, flow prices, clock
  -- readings and the allocator's derived series. DELETE FROM auth.users for that user removes every one of
  -- them (the cascade reaches the tombstone; the RESTRICT holdings foreign key does not block it because
  -- the holdings go with the allocator); a control user's rows are untouched.
  -- RED-UNDER: the same protecting BEFORE DELETE trigger as KD-ERASURE-SANITIZE. KD-ERASURE-SANITIZE is
  --            neutered, because the shared twin would otherwise name it first.
  -- RED-UNDER-M: {"arm":"KD-ERASURE-AUTH","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public._kd_twin_keep_tombstone() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF OLD.deleted_at IS NOT NULL THEN RETURN NULL; END IF; RETURN OLD; END $f$"},{"kind":"sql","stmt":"CREATE TRIGGER _kd_twin_keep_tombstone BEFORE DELETE ON public.api_keys FOR EACH ROW EXECUTE FUNCTION public._kd_twin_keep_tombstone()"}],"neuter":[{"arm":"KD-ERASURE-SANITIZE"}]}
  u_b := pg_temp.kd_user();
  u_c := pg_temp.kd_user();
  k_b := pg_temp.kd_key(u_b, 'authdelete');
  k_c := pg_temp.kd_key(u_c, 'authcontrol');
  PERFORM pg_temp.kd_seed_history(u_b, k_b, true, true);
  PERFORM pg_temp.kd_seed_history(u_c, k_c, true, true);
  v_res := pg_temp.kd_delete(u_b, k_b, false, NULL, true);
  v_hist := pg_temp.kd_hist(u_b, k_b);
  v_hist_c := pg_temp.kd_hist(u_c, k_c);
  v_state := NULL; v_msg := NULL;
  BEGIN
    DELETE FROM auth.users WHERE id = u_b;
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE; v_msg := SQLERRM;
  END;
  v_hist2 := pg_temp.kd_hist(u_b, k_b);
  v_hist_c2 := pg_temp.kd_hist(u_c, k_c);
  SELECT count(*) INTO v_n FROM public.api_keys WHERE id = k_b;
  IF v_hist IS DISTINCT FROM 'csv=1 marks=1 flow=1 clock=1 hold=1 curve=1 inputs=1'
     OR v_res ->> 'sqlstate' IS NOT NULL
     OR v_state IS NOT NULL
     OR v_n <> 0
     OR v_hist2 IS DISTINCT FROM 'csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=0'
     OR v_hist_c2 IS DISTINCT FROM v_hist_c THEN
    RAISE EXCEPTION 'TEST FAILED (KD-ERASURE-AUTH): deleting the auth user did not remove a tombstone, its holdings and its history, or touched the control user (delete answer %, history before %, auth delete raised % (%), tombstone rows left % expected 0, history after % expected all zero, control history before % after %).', v_res, v_hist, COALESCE(v_state, 'none'), COALESCE(v_msg, 'none'), v_n, v_hist2, v_hist_c, v_hist_c2;
  END IF;

  -- ===== ARM KD-SLOT-FREED - a tombstone frees the venue-account slot ================================
  -- The unique index on (owner, exchange, account, server) applies while disconnected_at IS NULL, and a
  -- tombstone is departed, so a new live key for the same owner, exchange, account and server is admitted.
  -- RED-UNDER: on the live database replace api_keys_user_exchange_venue_account_uniq with one that omits
  --            the disconnected_at IS NULL predicate (two post-apply `sql` steps). The new key is then
  --            refused 23505 by the tombstone that still holds the account.
  -- RED-UNDER-M: {"arm":"KD-SLOT-FREED","apply":[{"kind":"sql","stmt":"DROP INDEX public.api_keys_user_exchange_venue_account_uniq"},{"kind":"sql","stmt":"CREATE UNIQUE INDEX api_keys_user_exchange_venue_account_uniq ON public.api_keys (user_id, exchange, venue_account_id, (COALESCE(venue_server, ''))) WHERE venue_account_id IS NOT NULL"}]}
  u_a := pg_temp.kd_user();
  k_a := gen_random_uuid();
  INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted, attested_venue, venue_account_id)
  VALUES (k_a, u_a, 'okx', 'key tombstone slot', 'enc-key', 'okx', 'slot-acct-' || u_a);
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_try(format('INSERT INTO public.api_keys (user_id, exchange, label, api_key_encrypted, attested_venue, venue_account_id) VALUES (%L, %L, %L, %L, %L, %L)', u_a, 'okx', 'key tombstone slot again', 'enc-key-2', 'okx', 'slot-acct-' || u_a));
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a;
  SELECT count(*) INTO v_jobs FROM public.api_keys WHERE user_id = u_a AND deleted_at IS NULL AND disconnected_at IS NULL;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL OR v_n <> 2 OR v_jobs <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SLOT-FREED): a key on the account of a deleted key was not admitted (delete answer %, insert answer %, rows % expected 2, live rows % expected 1). A tombstone is departed and must not hold the venue-account slot.', v_res, v_res2, v_n, v_jobs;
  END IF;

  -- ===== ARM KD-LINKED-SINGLE - a key linked by strategies.api_key_id is not deleted ====================
  -- KEY-03. The owner (profile role allocator) links a draft strategy to the key and deletes the key with
  -- the shipped UI's call shape. The RPC raises SQLSTATE 23503 with the message KEY_LINKED_TO_STRATEGY (the
  -- prefix is read here; KD-LINKED-NO-NAME reads the whole message), the key row is untouched (all five
  -- credential columns kept, deleted_at NULL, still active and connected) and nothing was enqueued.
  -- RED-UNDER: replace the refusal's IF condition with FALSE in migration 20261221120000. The delete then
  --            tombstones a key a strategy still reads its credentials from.
  -- RED-UNDER-M: {"arm":"KD-LINKED-SINGLE","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  IF public._api_key_feeds_strategy(p_api_key_id) THEN\n","replace":"  IF FALSE THEN\n","occurrences":1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'allocator');
  k_a := pg_temp.kd_key(u_a, 'linkedsingle');
  PERFORM pg_temp.kd_strategy(u_a, k_a, 'draft');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id = u_a;
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '23503'
     OR COALESCE(position('KEY_LINKED_TO_STRATEGY' IN (v_res ->> 'msg')), 0) <> 1
     OR (v_res ->> 'ret') IS NOT NULL
     OR v_row.id IS NULL OR v_row.deleted_at IS NOT NULL OR v_row.disconnected_at IS NOT NULL
     OR v_row.is_active IS DISTINCT FROM true
     OR v_row.api_key_encrypted IS NULL OR v_row.api_secret_encrypted IS NULL
     OR v_row.passphrase_encrypted IS NULL OR v_row.dek_encrypted IS NULL OR v_row.nonce IS NULL
     OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINKED-SINGLE): deleting a key linked by strategies.api_key_id was not refused 23503 KEY_LINKED_TO_STRATEGY with the key untouched and nothing queued (answer %, row exists %, deleted_at %, disconnected_at %, is_active %, credential columns kept [key % secret % passphrase % dek % nonce %], compose rows % expected 0).', v_res, v_row.id IS NOT NULL, v_row.deleted_at, v_row.disconnected_at, v_row.is_active, v_row.api_key_encrypted IS NOT NULL, v_row.api_secret_encrypted IS NOT NULL, v_row.passphrase_encrypted IS NOT NULL, v_row.dek_encrypted IS NOT NULL, v_row.nonce IS NOT NULL, v_jobs;
  END IF;

  -- ===== ARM KD-LINKED-COMPOSITE - a key that is a strategy_keys member is not deleted ====================
  -- KEY-03, the composite half of the predicate. The key is the member of an ARCHIVED composite strategy of the
  -- owner (profile role both): the status does not matter, any strategy_keys row refuses. 23503, row untouched.
  -- RED-UNDER: drop the predicate's strategy_keys EXISTS (OR FALSE) in migration 20261221120000. A key that
  --            feeds a composite is then deleted out from under it.
  -- RED-UNDER-M: {"arm":"KD-LINKED-COMPOSITE","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "      OR EXISTS (SELECT 1 FROM public.strategy_keys sk WHERE sk.api_key_id = p_api_key_id);", "replace": "      OR FALSE;", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'both');
  k_a := pg_temp.kd_key(u_a, 'linkedcomposite');
  PERFORM pg_temp.kd_composite(u_a, k_a, 'archived');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '23503'
     OR COALESCE(position('KEY_LINKED_TO_STRATEGY' IN (v_res ->> 'msg')), 0) <> 1
     OR v_row.id IS NULL OR v_row.deleted_at IS NOT NULL OR v_row.api_key_encrypted IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINKED-COMPOSITE): deleting a key that is a member of an archived composite was not refused 23503 KEY_LINKED_TO_STRATEGY with the key untouched (answer %, row exists %, deleted_at %, credential kept %).', v_res, v_row.id IS NOT NULL, v_row.deleted_at, v_row.api_key_encrypted IS NOT NULL;
  END IF;

  -- ===== ARM KD-LINKED-ROLES - the refusal applies to every caller role (FQ-10) ===========================
  -- A caller whose profile role is allocator, both and manager each delete a key linked to their own draft
  -- strategy; every one is refused 23503 with the key untouched. The delete reads no profile role, and this
  -- arm is what keeps a later change from making the refusal depend on one.
  -- RED-UNDER: make the refusal apply only when the caller's profile role is not manager, in migration
  --            20261221120000. A manager's delete then goes through although the key feeds their strategy.
  -- RED-UNDER-M: {"arm":"KD-LINKED-ROLES","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  IF public._api_key_feeds_strategy(p_api_key_id) THEN\n", "replace": "  IF public._api_key_feeds_strategy(p_api_key_id)\n     AND NOT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = v_uid AND pr.role = 'manager') THEN\n", "occurrences": 1}]}
  v_str := NULL;
  FOR v_case IN SELECT r FROM unnest(ARRAY['allocator', 'both', 'manager']) AS r LOOP
    u_a := pg_temp.kd_user();
    PERFORM pg_temp.kd_role(u_a, v_case.r);
    k_a := pg_temp.kd_key(u_a, 'linkedroles-' || v_case.r);
    PERFORM pg_temp.kd_strategy(u_a, k_a, 'draft');
    v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
    SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
    IF v_res ->> 'sqlstate' IS DISTINCT FROM '23503'
       OR COALESCE(position('KEY_LINKED_TO_STRATEGY' IN (v_res ->> 'msg')), 0) <> 1
       OR v_row.id IS NULL OR v_row.deleted_at IS NOT NULL OR v_row.api_key_encrypted IS NULL THEN
      v_str := COALESCE(v_str, '') || format('[role %s: answer %s, deleted_at %s, credential kept %s]', v_case.r, v_res, v_row.deleted_at, v_row.api_key_encrypted IS NOT NULL);
    END IF;
  END LOOP;
  IF v_str IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINKED-ROLES): a key linked to a strategy was not refused 23503 for every caller role (FQ-10): %', v_str;
  END IF;

  -- ===== ARM KD-LINKED-NO-NAME - the refusal names nothing =============================================
  -- The captured message equals the constant KEY_LINKED_TO_STRATEGY exactly, DETAIL and HINT are empty, and
  -- neither the seeded strategy's name, nor its id, the key id or the owner id appears in any of them (UI-SPEC
  -- S8.3 R9, ADR-0020: a composite's name may belong to another tenant, so the UI names the strategy from its own
  -- feeds read).
  -- RED-UNDER: append the key id to the refusal's message in migration 20261221120000.
  -- RED-UNDER-M: {"arm":"KD-LINKED-NO-NAME","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "    RAISE EXCEPTION 'KEY_LINKED_TO_STRATEGY'\n", "replace": "    RAISE EXCEPTION 'KEY_LINKED_TO_STRATEGY %', p_api_key_id\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'allocator');
  k_a := pg_temp.kd_key(u_a, 'linkednoname');
  v_name := 'kd-secret-strategy-name-' || gen_random_uuid();
  s_a := pg_temp.kd_strategy(u_a, k_a, 'draft', v_name);
  v_res := pg_temp.kd_delete_diag(u_a, k_a);
  v_blob := concat_ws(' ', v_res ->> 'msg', v_res ->> 'detail', v_res ->> 'hint');
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '23503'
     OR v_res ->> 'msg' IS DISTINCT FROM 'KEY_LINKED_TO_STRATEGY'
     OR COALESCE(v_res ->> 'detail', '') <> '' OR COALESCE(v_res ->> 'hint', '') <> ''
     OR position(v_name IN v_blob) > 0 OR position(s_a::text IN v_blob) > 0
     OR position(k_a::text IN v_blob) > 0 OR position(u_a::text IN v_blob) > 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINKED-NO-NAME): the refusal is not the bare constant KEY_LINKED_TO_STRATEGY with empty DETAIL and HINT and no strategy name, strategy id, key id or owner id (answer %).', v_res;
  END IF;

  -- ===== ARM KD-LINKED-DISCONNECT-OK - disconnect stays available on a linked key =======================
  -- KEY-03 refuses a DELETE only. Disconnecting a linked key returns true, stamps disconnected_at and enqueues
  -- the compose (exactly one in-flight row for the caller); the strategy link is left as it is.
  -- RED-UNDER: add the predicate refusal to the disconnect body in migration 20261221120000. The disconnect then
  --            raises 23503 and an owner can no longer take a linked key out of the book.
  -- RED-UNDER-M: {"arm":"KD-LINKED-DISCONNECT-OK","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  -- DISCONNECT-UPDATE: the departure and the history choice are one statement.\n", "replace": "  IF public._api_key_feeds_strategy(p_api_key_id) THEN\n    RAISE EXCEPTION 'KEY_LINKED_TO_STRATEGY'\n      USING ERRCODE = '23503';\n  END IF;\n  -- DISCONNECT-UPDATE: the departure and the history choice are one statement.\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'allocator');
  k_a := pg_temp.kd_key(u_a, 'linkeddisconnect');
  s_a := pg_temp.kd_strategy(u_a, k_a, 'draft');
  v_res := pg_temp.kd_disconnect(u_a, k_a);
  v_inflight := pg_temp.kd_inflight(u_a);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_n FROM public.strategies WHERE id = s_a AND api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true'
     OR v_row.disconnected_at IS NULL OR v_row.deleted_at IS NOT NULL
     OR v_inflight <> 1 OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINKED-DISCONNECT-OK): disconnecting a key linked to a strategy did not return true with one compose queued and the link kept (answer %, disconnected_at %, deleted_at %, in-flight rows % expected 1, link kept % expected 1).', v_res, v_row.disconnected_at, v_row.deleted_at, v_inflight, v_n;
  END IF;

  -- ===== ARM KD-LINK-TOMBSTONE-STRATEGIES - no strategy can be pointed at a tombstone ===================
  -- As the owner (claims set), inserting a strategy whose api_key_id is a tombstone, and updating an existing
  -- strategy's api_key_id to it, are each refused SQLSTATE 55000 with the constant message KEY_DELETED, and no
  -- strategy points at the tombstone afterwards. The key was deleted through the RPC (it feeds nothing then).
  -- RED-UNDER: remove the tombstone raise of check_strategy_api_key_ownership in migration 20261221120000.
  -- RED-UNDER-M: {"arm":"KD-LINK-TOMBSTONE-STRATEGIES","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  IF v_key_deleted_at IS NOT NULL THEN\n", "replace": "  IF FALSE THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'allocator');
  k_a := pg_temp.kd_key(u_a, 'linktombstone');
  s_a := gen_random_uuid();
  INSERT INTO public.strategies (id, user_id, name, status) VALUES (s_a, u_a, 'kd link target ' || s_a, 'draft');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_try_as(u_a, format('INSERT INTO public.strategies (user_id, name, status, api_key_id) VALUES (%L, %L, %L, %L)', u_a, 'kd link tombstone insert', 'draft', k_a));
  v_res3 := pg_temp.kd_try_as(u_a, format('UPDATE public.strategies SET api_key_id = %L WHERE id = %L', k_a, s_a));
  SELECT count(*) INTO v_n FROM public.strategies WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '55000' OR v_res2 ->> 'msg' IS DISTINCT FROM 'KEY_DELETED'
     OR v_res3 ->> 'sqlstate' IS DISTINCT FROM '55000' OR v_res3 ->> 'msg' IS DISTINCT FROM 'KEY_DELETED'
     OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINK-TOMBSTONE-STRATEGIES): a strategy was linked to a tombstone or the refusal was not 55000 KEY_DELETED (delete answer %, insert answer %, update answer %, strategies pointing at the tombstone % expected 0).', v_res, v_res2, v_res3, v_n;
  END IF;

  -- ===== ARM KD-LINK-TOMBSTONE-SK - no composite membership can be added for a tombstone ==================
  -- Inserting a strategy_keys row for a tombstone is refused 55000 KEY_DELETED, and no member row exists for it.
  -- The owner checks run first, so a row that also fails them keeps their messages (test_strategy_keys_rls.sql).
  -- RED-UNDER: remove the tombstone raise of enforce_strategy_keys_owner_coherence in migration 20261221120000.
  -- RED-UNDER-M: {"arm":"KD-LINK-TOMBSTONE-SK","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  IF (TG_OP = 'INSERT' OR NEW.api_key_id IS DISTINCT FROM OLD.api_key_id)\n     AND v_key_deleted IS NOT NULL THEN\n", "replace": "  IF FALSE THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'allocator');
  k_a := pg_temp.kd_key(u_a, 'sktombstone');
  s_a := gen_random_uuid();
  INSERT INTO public.strategies (id, user_id, name, status) VALUES (s_a, u_a, 'kd sk target ' || s_a, 'draft');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_try_as(u_a, format('INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq) VALUES (%L, %L, %L, DATE ''2026-01-01'', 0)', s_a, k_a, u_a));
  SELECT count(*) INTO v_n FROM public.strategy_keys WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '55000' OR v_res2 ->> 'msg' IS DISTINCT FROM 'KEY_DELETED'
     OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINK-TOMBSTONE-SK): a strategy_keys row was added for a tombstone or the refusal was not 55000 KEY_DELETED (delete answer %, insert answer %, member rows for the tombstone % expected 0).', v_res, v_res2, v_n;
  END IF;

  -- ===== ARM KD-LINK-UNRELATED-UPDATE - an unrelated edit of an existing member row is not newly refused ===
  -- A member row of a LIVE key is seeded, then the key is tombstoned directly by the session owner through the
  -- private writer (bypassing the RPC, which would refuse a linked key). Updating a column of the member row
  -- that is not api_key_id is NOT refused: only a new link, or a changed api_key_id, is.
  -- RED-UNDER: drop the TG_OP / changed-api_key_id condition of enforce_strategy_keys_owner_coherence in
  --            migration 20261221120000, so any UPDATE of a member row of a tombstone is refused.
  -- RED-UNDER-M: {"arm":"KD-LINK-UNRELATED-UPDATE","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  IF (TG_OP = 'INSERT' OR NEW.api_key_id IS DISTINCT FROM OLD.api_key_id)\n     AND v_key_deleted IS NOT NULL THEN\n", "replace": "  IF v_key_deleted IS NOT NULL THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'allocator');
  k_a := pg_temp.kd_key(u_a, 'unrelatedupdate');
  s_a := pg_temp.kd_composite(u_a, k_a, 'draft');
  PERFORM public._tombstone_api_key(k_a);
  v_res := pg_temp.kd_try_as(u_a, format('UPDATE public.strategy_keys SET window_end = DATE ''2026-12-31'' WHERE strategy_id = %L AND api_key_id = %L', s_a, k_a));
  SELECT count(*) INTO v_n FROM public.strategy_keys WHERE strategy_id = s_a AND api_key_id = k_a AND window_end = DATE '2026-12-31';
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-LINK-UNRELATED-UPDATE): an UPDATE of a column other than api_key_id on a member row of a tombstoned key was refused or did not apply (answer %, rows updated % expected 1).', v_res, v_n;
  END IF;

  -- ===== ARM KD-PREDICATE-PARITY - the SQL predicate answers what /api/keys/feeds lists ====================
  -- One literal table of cases: each seeds a fresh key with (a) a single-key link in <single_status> or none, and
  -- (b) a composite membership in a strategy of <member_status> or none, and the predicate must equal <linked>.
  -- The route lists every strategy_keys row of an owned key, with no status filter, redacted rows included
  -- (compositeFeedFromRow), and every owned strategies.api_key_id link at any status: so every case with a link of
  -- either kind is true and only the case with neither is false. The statuses are strategies_status_check's five.
  -- ROW GRAMMAR (the TS parity test parses this and no other): between the two marker comments, one line per
  -- case `('<case_id>', '<single_status>', '<member_status>', <linked>)`, the status `none` meaning no link of
  -- that kind, a trailing comma on every line but the last. The arm raises by name on a row count other than the
  -- expected one, so a table that was emptied or truncated cannot pass.
  -- RED-UNDER: add a status filter to the strategies EXISTS of the predicate (published strategies excluded) in
  --            migration 20261221120000. The case with a single link in a published strategy then reads false.
  -- RED-UNDER-M: {"arm":"KD-PREDICATE-PARITY","apply":[{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "EXISTS (SELECT 1 FROM public.strategies s WHERE s.api_key_id = p_api_key_id)", "replace": "EXISTS (SELECT 1 FROM public.strategies s WHERE s.api_key_id = p_api_key_id AND s.status <> 'published')", "occurrences": 1}]}
  v_cases := 0;
  v_str := NULL;
  FOR v_case IN
    SELECT * FROM (VALUES
      -- PARITY-TABLE BEGIN
      ('single_draft', 'draft', 'none', true),
      ('single_pending_review', 'pending_review', 'none', true),
      ('single_published', 'published', 'none', true),
      ('single_archived', 'archived', 'none', true),
      ('single_private', 'private', 'none', true),
      ('member_draft', 'none', 'draft', true),
      ('member_pending_review', 'none', 'pending_review', true),
      ('member_published', 'none', 'published', true),
      ('member_archived', 'none', 'archived', true),
      ('member_private', 'none', 'private', true),
      ('both_draft_archived', 'draft', 'archived', true),
      ('both_published_private', 'published', 'private', true),
      ('neither', 'none', 'none', false)
      -- PARITY-TABLE END
    ) AS t(case_id, single_status, member_status, linked)
  LOOP
    v_cases := v_cases + 1;
    u_a := pg_temp.kd_user();
    PERFORM pg_temp.kd_role(u_a, 'allocator');
    k_a := pg_temp.kd_key(u_a, 'parity-' || v_case.case_id);
    IF v_case.single_status <> 'none' THEN
      PERFORM pg_temp.kd_strategy(u_a, k_a, v_case.single_status);
    END IF;
    IF v_case.member_status <> 'none' THEN
      PERFORM pg_temp.kd_composite(u_a, k_a, v_case.member_status);
    END IF;
    IF public._api_key_feeds_strategy(k_a) IS DISTINCT FROM v_case.linked THEN
      v_str := COALESCE(v_str, '') || format('[%s: expected %s]', v_case.case_id, v_case.linked);
    END IF;
  END LOOP;
  IF v_cases <> v_expected THEN
    RAISE EXCEPTION 'TEST FAILED (KD-PREDICATE-PARITY): the parity table holds % cases, expected %. A table that lost rows proves nothing about the predicate.', v_cases, v_expected;
  END IF;
  IF v_str IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (KD-PREDICATE-PARITY): _api_key_feeds_strategy disagrees with the cases /api/keys/feeds would list: %', v_str;
  END IF;

  -- ===== ARM KD-RECONNECT-REFUSED - a tombstone is never reconnected ===================================
  -- Phase 294 plan 04 (KEY-02). reconnect_allocator_api_key on a deleted key raises SQLSTATE 55000 with the
  -- constant message KEY_DELETED (NOT 23505, which the shipped UI reads as "already connected"), and changes
  -- nothing: deleted_at and disconnected_at stay, reconnected_at stays NULL, the five credential columns stay
  -- NULL, and no job of any kind is created (the compose the delete queued is marked done first, so a new
  -- enqueue would be visible). The CHECK api_keys_tombstone_is_departed is the backstop for a writer that
  -- skips the refusal: with the refusal neutered the UPDATE dies on 23514, which this arm names as a failure.
  -- RED-UNDER: disable the tombstone IF in the reconnect body in migration 20261221120000.
  -- RED-UNDER-M: {"arm": "KD-RECONNECT-REFUSED", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  IF v_deleted_at IS NOT NULL THEN\n    RAISE EXCEPTION 'KEY_DELETED'", "replace": "  IF FALSE THEN\n    RAISE EXCEPTION 'KEY_DELETED'", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'reconnectrefused');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  UPDATE public.compute_jobs SET status = 'done'
   WHERE allocator_id = u_a AND kind = 'derive_allocator_equity' AND status = 'pending';
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  v_ts := v_row.deleted_at;
  v_ts2 := v_row.disconnected_at;
  v_res2 := pg_temp.kd_try_as(u_a, format('SELECT public.reconnect_allocator_api_key(%L)', k_a));
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  v_inflight := pg_temp.kd_inflight(u_a);
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '55000' OR v_res2 ->> 'msg' IS DISTINCT FROM 'KEY_DELETED'
     OR v_row.deleted_at IS DISTINCT FROM v_ts OR v_row.disconnected_at IS DISTINCT FROM v_ts2
     OR v_row.deleted_at IS NULL OR v_row.reconnected_at IS NOT NULL
     OR v_row.api_key_encrypted IS NOT NULL OR v_row.api_secret_encrypted IS NOT NULL
     OR v_row.passphrase_encrypted IS NOT NULL OR v_row.dek_encrypted IS NOT NULL OR v_row.nonce IS NOT NULL
     OR v_inflight <> 0 OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-RECONNECT-REFUSED): a reconnect of a tombstone was not refused with SQLSTATE 55000 KEY_DELETED with the row and the queue unchanged (delete answer %, reconnect answer %, deleted_at % then %, disconnected_at % then %, reconnected_at % expected NULL; in-flight composes %, expected 0; key job rows %, expected 0). 23505 would read as "already connected" in the shipped UI, and a revived tombstone would hold no credentials.', v_res, v_res2, v_ts, v_row.deleted_at, v_ts2, v_row.disconnected_at, v_row.reconnected_at, v_inflight, v_jobs;
  END IF;

  -- ===== ARM KD-SWEEP-IFUNREF-HISTORY - the draft route's sweep tombstones a key with history ========
  -- Phase 294 plan 05 (KEY-02, CONTEXT [C8, OQ-4]). delete_api_key_if_unreferenced, the RPC the wizard-draft delete
  -- route calls with the signed-in user's client, used to hard-delete an unreferenced key and so erased the key's
  -- daily returns through the cascade. A key with a key-mode csv_daily_returns row is now TOMBSTONED: the call
  -- returns 1 (a key whose credentials were removed), the row stays with deleted_at set, disconnected_at stamped and
  -- all five credential columns NULL, and the csv_daily_returns row survives.
  -- RED-UNDER: make the history branch of the sweep take the hard delete in migration 20261222010000 (the branch
  --            condition becomes FALSE). The key row and its csv_daily_returns row are then gone.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-IFUNREF-HISTORY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql", "find": "  -- SWEEP-HISTORY-BRANCH (single key): a key with history is tombstoned, never erased.\n  IF public._api_key_has_history(p_api_key_id) THEN\n", "replace": "  -- SWEEP-HISTORY-BRANCH (single key): a key with history is tombstoned, never erased.\n  IF FALSE THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sweephistory');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  v_res := pg_temp.kd_sweep(u_a, k_a);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_n FROM public.csv_daily_returns WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '1'
     OR v_row.id IS NULL OR v_row.deleted_at IS NULL OR v_row.disconnected_at IS NULL
     OR v_row.api_key_encrypted IS NOT NULL OR v_row.api_secret_encrypted IS NOT NULL
     OR v_row.passphrase_encrypted IS NOT NULL OR v_row.dek_encrypted IS NOT NULL OR v_row.nonce IS NOT NULL
     OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-IFUNREF-HISTORY): the draft route''s sweep did not tombstone a key that carries a csv_daily_returns row (answer %, row exists %, deleted_at %, disconnected_at %, credential columns wiped [key % secret % passphrase % dek % nonce %], csv rows kept % expected 1). A draft sweep must never erase a book history.', v_res, v_row.id IS NOT NULL, v_row.deleted_at, v_row.disconnected_at, v_row.api_key_encrypted IS NULL, v_row.api_secret_encrypted IS NULL, v_row.passphrase_encrypted IS NULL, v_row.dek_encrypted IS NULL, v_row.nonce IS NULL, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-IFUNREF-NOHISTORY - a key with no history is still hard-deleted by the sweep ===
  -- A key with no history at all is erased as before: the call returns 1 and the row is gone (nothing to keep).
  -- RED-UNDER: route every key through the tombstone in migration 20261222010000 (the history branch condition
  --            becomes TRUE). The row then survives as a tombstone.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-IFUNREF-NOHISTORY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql", "find": "  -- SWEEP-HISTORY-BRANCH (single key): a key with history is tombstoned, never erased.\n  IF public._api_key_has_history(p_api_key_id) THEN\n", "replace": "  -- SWEEP-HISTORY-BRANCH (single key): a key with history is tombstoned, never erased.\n  IF TRUE THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sweepnohistory');
  v_res := pg_temp.kd_sweep(u_a, k_a);
  SELECT count(*) INTO v_n FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '1' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-IFUNREF-NOHISTORY): the draft route''s sweep did not hard-delete a key with no history (answer %, rows left % expected 0).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-IFUNREF-LINKED - a key linked to a strategy is left alone by the sweep =========
  -- CONTEXT [C8]. A key that is a strategy_keys member of a live composite, and a key that is the single link of a
  -- draft strategy, each carry a csv_daily_returns row. The sweep returns 0 for both and touches nothing: the row is
  -- live (deleted_at NULL, credentials kept) and its history is there. The composite case is the one the shipped
  -- strategies-only check could not see.
  -- RED-UNDER: restore the strategies-only link check in migration 20261222010000 (the composite member is then
  --            invisible, and a key with history is tombstoned out from under its composite).
  -- RED-UNDER-M: {"arm": "KD-SWEEP-IFUNREF-LINKED", "apply": [{"kind": "edit", "file": "supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql", "find": "  v_linked := public._api_key_feeds_strategy(p_api_key_id);\n", "replace": "  v_linked := EXISTS (SELECT 1 FROM public.strategies s2 WHERE s2.api_key_id = p_api_key_id);\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  PERFORM pg_temp.kd_role(u_a, 'both');
  k_a := pg_temp.kd_key(u_a, 'sweeplinkedcomposite');
  k_b := pg_temp.kd_key(u_a, 'sweeplinkedsingle');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  PERFORM pg_temp.kd_seed_one(u_a, k_b, 'csv');
  PERFORM pg_temp.kd_composite(u_a, k_a, 'draft');
  PERFORM pg_temp.kd_strategy(u_a, k_b, 'draft');
  v_res := pg_temp.kd_sweep(u_a, k_a);
  v_res2 := pg_temp.kd_sweep(u_a, k_b);
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id IN (k_a, k_b) AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  SELECT count(*) INTO v_jobs FROM public.csv_daily_returns WHERE api_key_id IN (k_a, k_b);
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '0'
     OR v_res2 ->> 'sqlstate' IS NOT NULL OR (v_res2 ->> 'ret') IS DISTINCT FROM '0'
     OR v_n <> 2 OR v_jobs <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-IFUNREF-LINKED): the draft route''s sweep did not leave a strategy-linked key alone (composite member answer %, single link answer %, untouched live keys % expected 2, csv rows kept % expected 2).', v_res, v_res2, v_n, v_jobs;
  END IF;

  -- ===== ARM KD-SWEEP-IFUNREF-OWNER - the sweep touches only the caller's own key ====================
  -- The sweep is SECURITY DEFINER and authenticated holds EXECUTE on it, and the private tombstone writer checks no
  -- owner. Another signed-in user's call, on a key with history and on a key without, returns 0 and changes nothing:
  -- the dual-mode owner gate sits in front of BOTH branches.
  -- RED-UNDER: remove the owner gate from the sweep's lock statement in migration 20261222010000. A stranger's call
  --            then tombstones the owner's key (the history branch) and its credentials are wiped.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-IFUNREF-OWNER", "apply": [{"kind": "edit", "file": "supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql", "find": "     AND (\n       user_id = auth.uid()\n       OR (auth.uid() IS NULL AND auth.role() IS DISTINCT FROM 'anon')\n     )\n     FOR UPDATE;", "replace": "     FOR UPDATE;", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  u_b := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sweepownerhist');
  k_b := pg_temp.kd_key(u_a, 'sweepownerplain');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  v_res := pg_temp.kd_sweep(u_b, k_a);
  v_res2 := pg_temp.kd_sweep(u_b, k_b);
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id IN (k_a, k_b) AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '0'
     OR v_res2 ->> 'sqlstate' IS NOT NULL OR (v_res2 ->> 'ret') IS DISTINCT FROM '0'
     OR v_n <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-IFUNREF-OWNER): another signed-in user''s sweep call changed a key it does not own (history key answer %, plain key answer %, untouched live keys % expected 2).', v_res, v_res2, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-IFUNREF-TOMBSTONE - the sweep never erases a tombstone =========================
  -- A key the owner already deleted (a tombstone with no history) is left as it is: returns 0, the row stays with its
  -- deleted_at. Only account erasure removes a tombstone.
  -- RED-UNDER: remove the sweep's deleted_at IS NULL filter in migration 20261222010000. A history-free tombstone
  --            is then hard-deleted.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-IFUNREF-TOMBSTONE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql", "find": "   WHERE id = p_api_key_id\n     AND deleted_at IS NULL\n     -- Dual-mode owner gate (M-0347)", "replace": "   WHERE id = p_api_key_id\n     -- Dual-mode owner gate (M-0347)", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sweeptombstone');
  v_res := pg_temp.kd_delete(u_a, k_a, false, NULL, true);
  v_res2 := pg_temp.kd_sweep(u_a, k_a);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL
     OR (v_res2 ->> 'ret') IS DISTINCT FROM '0' OR v_row.id IS NULL OR v_row.deleted_at IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-IFUNREF-TOMBSTONE): the draft route''s sweep did not leave an existing tombstone alone (delete answer %, sweep answer %, row exists %, deleted_at %).', v_res, v_res2, v_row.id IS NOT NULL, v_row.deleted_at;
  END IF;

  -- ===== ARM KD-SWEEP-IFUNREF-HOLDINGS - a key that carries holdings is left alone by the sweep =======
  -- A key with holdings is a connected account, so the sweep returns 0 and touches nothing: the row is live, its
  -- credentials are kept and its holdings are there. Two keys, one WITH a history and one without, so the check is
  -- held in front of both removal branches.
  -- RED-UNDER: remove the SWEEP-HOLDINGS check in migration 20261222010000. The first call then answers 1.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-IFUNREF-HOLDINGS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql", "find": "  IF EXISTS (SELECT 1 FROM public.allocator_holdings h WHERE h.api_key_id = p_api_key_id) THEN\n", "replace": "  IF FALSE THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'sweepholdhist');
  k_b := pg_temp.kd_key(u_a, 'sweepholdplain');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, true, false);
  INSERT INTO public.allocator_holdings
    (allocator_id, api_key_id, venue, symbol, asof, holding_type, side, quantity, value_usd, mark_price)
  VALUES (u_a, k_b, 'okx', 'BTC' || left(k_b::text, 8), DATE '2026-10-11', 'spot', 'flat', 1, 100, 100);
  v_res := pg_temp.kd_sweep(u_a, k_a);
  v_res2 := pg_temp.kd_sweep(u_a, k_b);
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id IN (k_a, k_b) AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  SELECT count(*) INTO v_jobs FROM public.allocator_holdings WHERE api_key_id IN (k_a, k_b);
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '0'
     OR v_res2 ->> 'sqlstate' IS NOT NULL OR (v_res2 ->> 'ret') IS DISTINCT FROM '0'
     OR v_n <> 2 OR v_jobs <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-IFUNREF-HOLDINGS): the draft route''s sweep did not leave a key that carries holdings live with its credentials (key with a history answer %, key without answer %, untouched live keys % expected 2, holdings rows kept % expected 2).', v_res, v_res2, v_n, v_jobs;
  END IF;

  -- ===== ARM KD-HISTORY-NAV - a key whose only history is an api_key_nav_marks row is tombstoned =====
  -- _api_key_has_history reads three tables. Here the key carries a nav mark and nothing else: the sweep tombstones it
  -- (returns 1, the row stays as a tombstone) and the nav mark survives.
  -- RED-UNDER: remove the api_key_nav_marks EXISTS from _api_key_has_history in migration 20261221120000. The key
  --            reads as history-free, is hard-deleted, and the cascade erases its nav mark.
  -- RED-UNDER-M: {"arm": "KD-HISTORY-NAV", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "OR EXISTS (SELECT 1 FROM public.api_key_nav_marks m WHERE m.api_key_id = p_api_key_id)", "replace": "OR FALSE", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'historynav');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'nav');
  v_res := pg_temp.kd_sweep(u_a, k_a);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_n FROM public.api_key_nav_marks WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '1'
     OR v_row.id IS NULL OR v_row.deleted_at IS NULL OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-HISTORY-NAV): a key whose only history is an api_key_nav_marks row was not tombstoned with the mark kept (answer %, row exists %, deleted_at %, nav marks kept % expected 1).', v_res, v_row.id IS NOT NULL, v_row.deleted_at, v_n;
  END IF;

  -- ===== ARM KD-HISTORY-KEYINPUTS - a key whose only history is a key_inputs row is tombstoned =======
  -- The allocator's allocator_equity_derived key_inputs:<key id> row is history too. A key carrying only that row is
  -- tombstoned by the sweep and the row survives.
  -- RED-UNDER: remove the allocator_equity_derived EXISTS from _api_key_has_history in migration 20261221120000.
  -- RED-UNDER-M: {"arm": "KD-HISTORY-KEYINPUTS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "OR EXISTS (SELECT 1 FROM public.allocator_equity_derived d WHERE d.kind = 'key_inputs:' || p_api_key_id::text);", "replace": "OR FALSE;", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'historyinputs');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'inputs');
  v_res := pg_temp.kd_sweep(u_a, k_a);
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_n FROM public.allocator_equity_derived WHERE allocator_id = u_a AND kind = 'key_inputs:' || k_a::text;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM '1'
     OR v_row.id IS NULL OR v_row.deleted_at IS NULL OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-HISTORY-KEYINPUTS): a key whose only history is a key_inputs row was not tombstoned with the row kept (answer %, row exists %, deleted_at %, key_inputs rows kept % expected 1).', v_res, v_row.id IS NOT NULL, v_row.deleted_at, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-NO-ENQUEUE - neither sweep queues a compose ====================================
  -- The draft route's sweep (as the owner) and the cron (no caller identity) each tombstone a key with history. Neither
  -- creates a compute_jobs row for the allocator or the key, and neither raises: the cron has no auth.uid(), so an
  -- enqueue there would be refused, and the 00:40 UTC recompute reads the departure (phase-agent decision).
  -- This arm runs BEFORE the cron arms that also call the cron, so the twin below names it first.
  -- RED-UNDER: add an allocator-compose enqueue to the cron's sweep loop in migration 20261224056200. With no
  --            caller identity the helper's enqueue is refused (or a row appears): either way this arm fails.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-NO-ENQUEUE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    swept_keys := swept_keys + 1;\n", "replace": "    swept_keys := swept_keys + 1;\n    PERFORM public._enqueue_lifecycle_recompute('derive_allocator_equity', (SELECT k2.user_id FROM public.api_keys k2 WHERE k2.id = v_key));\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  u_b := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'noenqueueifunref');
  k_b := pg_temp.kd_key(u_b, 'noenqueuecron');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  PERFORM pg_temp.kd_seed_one(u_b, k_b, 'csv');
  PERFORM pg_temp.kd_old_draft(u_b, k_b, true);
  SELECT count(*) INTO v_before_jobs FROM public.compute_jobs WHERE allocator_id IN (u_a, u_b) OR api_key_id IN (k_a, k_b);
  v_res := pg_temp.kd_sweep(u_a, k_a);
  v_res2 := pg_temp.kd_cron();
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id IN (u_a, u_b) OR api_key_id IN (k_a, k_b);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL
     OR v_jobs <> v_before_jobs THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-NO-ENQUEUE): a draft sweep queued a compose or raised (route sweep answer %, cron answer %, compute_jobs rows of these allocators and keys before % and after %). The cron has no caller identity; the 00:40 UTC recompute reads the departure.', v_res, v_res2, v_before_jobs, v_jobs;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-HISTORY - the cron tombstones an abandoned draft's key that carries history ===
  -- An abandoned wizard composite draft (eight days old, wizard, draft, no review note) holds a key with a key-mode
  -- csv_daily_returns row. After cleanup_abandoned_wizard_drafts() the draft is gone, the key is a TOMBSTONE (not
  -- erased) and its history row survives. A control key on a one-day-old draft is untouched.
  -- RED-UNDER: make the sweep loop's history branch never true in migration 20261224056200. The key
  --            is then erased and the cascade takes its history row.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-HISTORY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    IF public._api_key_has_history(v_key) THEN\n", "replace": "    IF FALSE THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronhistory');
  k_b := pg_temp.kd_key(u_a, 'croncontrol');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  s_a := pg_temp.kd_old_draft(u_a, k_a, true);
  s_b := gen_random_uuid();
  INSERT INTO public.strategies (id, user_id, name, status, source, api_key_id, created_at)
  VALUES (s_b, u_a, 'kd fresh draft ' || s_b, 'draft', 'wizard', k_b, now() - interval '1 day');
  v_res := pg_temp.kd_cron();
  SELECT * INTO v_row FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_n FROM public.csv_daily_returns WHERE api_key_id = k_a;
  SELECT count(*) INTO v_jobs FROM public.strategies WHERE id IN (s_a, s_b);
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR v_row.id IS NULL OR v_row.deleted_at IS NULL
     OR v_row.api_key_encrypted IS NOT NULL OR v_row.api_secret_encrypted IS NOT NULL
     OR v_row.passphrase_encrypted IS NOT NULL OR v_row.dek_encrypted IS NOT NULL OR v_row.nonce IS NOT NULL
     OR v_n <> 1 OR v_jobs <> 1
     OR NOT EXISTS (SELECT 1 FROM public.api_keys WHERE id = k_b AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-HISTORY): the cron did not tombstone the abandoned draft''s key that carries a csv_daily_returns row with the history kept (cron answer %, key exists %, deleted_at %, credential columns wiped [key % dek %], csv rows kept % expected 1, drafts left % expected 1 (the fresh one), control key live %). A draft sweep must never erase a book history.', v_res, v_row.id IS NOT NULL, v_row.deleted_at, v_row.api_key_encrypted IS NULL, v_row.dek_encrypted IS NULL, v_n, v_jobs, EXISTS (SELECT 1 FROM public.api_keys WHERE id = k_b AND deleted_at IS NULL);
  END IF;

  -- ===== ARM KD-SWEEP-CRON-NOHISTORY - the cron still hard-deletes a history-free key ================
  -- Two abandoned drafts hold history-free keys, one as a composite member and one as the single-key link. After the
  -- cron both keys are gone (nothing to keep), which also proves both candidate-capture paths still reach the sweep.
  -- RED-UNDER: make the sweep loop's history branch always true in migration 20261224056200. The
  --            history-free keys then survive as tombstones.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-NOHISTORY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    IF public._api_key_has_history(v_key) THEN\n", "replace": "    IF TRUE THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronplaincomposite');
  k_b := pg_temp.kd_key(u_a, 'cronplainsingle');
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  PERFORM pg_temp.kd_old_draft(u_a, k_b, false);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys WHERE id IN (k_a, k_b);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-NOHISTORY): the cron did not hard-delete the history-free keys of two abandoned drafts (cron answer %, keys left % expected 0).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-SPARE-STRATEGIES - the cron never tombstones a key a strategy still links =====
  -- (Review WR-02.) An abandoned wizard draft holds a key that carries a key-mode csv_daily_returns row, and a SURVIVING
  -- strategy of the same owner links that key through strategies.api_key_id. The key is a sweep candidate with a history,
  -- so only the sweep loop's link check keeps it: after the cron it is still LIVE (deleted_at NULL, credentials kept),
  -- not merely still present, because a tombstone also leaves a row behind.
  -- RED-UNDER: make both link checks of the sweep loop forget strategies.api_key_id in migration 20261224056200. The cron then
  --            tombstones a key a live strategy points at and wipes the strategy's credentials.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-SPARE-STRATEGIES", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategy_keys sk WHERE sk.api_key_id = v_key)\n", "occurrences": 2, "nth": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategy_keys sk WHERE sk.api_key_id = v_key)\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronsparestrat');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  PERFORM pg_temp.kd_old_draft(u_a, k_a, false);
  s_a := pg_temp.kd_strategy(u_a, k_a, 'draft');
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id = k_a AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  SELECT count(*) INTO v_jobs FROM public.csv_daily_returns WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 1 OR v_jobs <> 1
     OR NOT EXISTS (SELECT 1 FROM public.strategies WHERE id = s_a AND api_key_id = k_a) THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-SPARE-STRATEGIES): the cron did not leave a key that a surviving strategy links (strategies.api_key_id) live with its credentials (cron answer %, live keys with credentials % expected 1, csv rows kept % expected 1, strategy still linked %).', v_res, v_n, v_jobs, EXISTS (SELECT 1 FROM public.strategies WHERE id = s_a AND api_key_id = k_a);
  END IF;

  -- ===== ARM KD-SWEEP-CRON-SPARE-SK - the cron never tombstones a key a composite still lists ===========
  -- The same shape with a composite: the key is a member (a strategy_keys row) of a SURVIVING strategy as well as of the
  -- doomed draft, which is the published-composite case the sweep exists to protect. After the cron the key is live.
  -- RED-UNDER: make both link checks of the sweep loop forget strategy_keys in migration 20261224056200. The cron then wipes
  --            the credentials of a key a composite still lists.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-SPARE-SK", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategies s WHERE s.api_key_id = v_key)\n", "occurrences": 2, "nth": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategies s WHERE s.api_key_id = v_key)\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronsparesk');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  s_a := pg_temp.kd_composite(u_a, k_a, 'draft');
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id = k_a AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  SELECT count(*) INTO v_jobs FROM public.csv_daily_returns WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 1 OR v_jobs <> 1
     OR NOT EXISTS (SELECT 1 FROM public.strategy_keys WHERE strategy_id = s_a AND api_key_id = k_a) THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-SPARE-SK): the cron did not leave a key that a surviving composite lists (strategy_keys) live with its credentials (cron answer %, live keys with credentials % expected 1, csv rows kept % expected 1, composite member row still there %).', v_res, v_n, v_jobs, EXISTS (SELECT 1 FROM public.strategy_keys WHERE strategy_id = s_a AND api_key_id = k_a);
  END IF;

  -- ===== ARM KD-SWEEP-CRON-SPARE-HOLDINGS - the cron never tombstones a key that carries holdings =======
  -- A candidate key with a history AND an allocator_holdings row (kd_seed_history writes both) is left live: the sweep
  -- loop's holdings check spares it. After the cron the key is live and its holdings are intact.
  -- RED-UNDER: drop both holdings checks from the sweep loop in migration 20261224056200. The cron then tombstones a key
  --            with holdings.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-SPARE-HOLDINGS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key);\n", "replace": "       OR FALSE;\n", "occurrences": 2, "nth": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key);\n", "replace": "       OR FALSE;\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronsparehold');
  PERFORM pg_temp.kd_seed_history(u_a, k_a, true, false);
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id = k_a AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  SELECT count(*) INTO v_jobs FROM public.allocator_holdings WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 1 OR v_jobs <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-SPARE-HOLDINGS): the cron did not leave a key that carries holdings live with its credentials (cron answer %, live keys with credentials % expected 1, holdings rows kept % expected 1).', v_res, v_n, v_jobs;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-NOHIST-STRATEGIES - the cron's hard delete never erases a history-free key a strategy still links =====
  -- (Review round 2, R2-01.) The three arms above only use keys WITH a history, so the hard delete's own checks were held by
  -- no assertion once the orphan-sweep gate gave its spared keys a history. This arm is the history-FREE twin of
  -- KD-SWEEP-CRON-SPARE-STRATEGIES: an abandoned wizard draft and a SURVIVING draft of the same owner both link a key that has
  -- no history at all, so the loop's link check is the only thing between it and a hard DELETE (the foreign key would silently SET NULL the
  -- surviving strategy's link). After the cron the key is LIVE, with its credentials, and the survivor still links it.
  -- RED-UNDER: make both checks of the sweep loop see a strategies.api_key_id link only on a key WITH a history in migration
  --            20261224056200, so the three arms above stay green. The key is erased and the surviving strategy loses its link.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-NOHIST-STRATEGIES", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategy_keys sk WHERE sk.api_key_id = v_key)\n       OR (EXISTS (SELECT 1 FROM strategies s WHERE s.api_key_id = v_key) AND public._api_key_has_history(v_key))\n", "occurrences": 2, "nth": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategy_keys sk WHERE sk.api_key_id = v_key)\n       OR (EXISTS (SELECT 1 FROM strategies s WHERE s.api_key_id = v_key) AND public._api_key_has_history(v_key))\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronstep3strat');
  PERFORM pg_temp.kd_old_draft(u_a, k_a, false);
  s_a := pg_temp.kd_strategy(u_a, k_a, 'draft');
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id = k_a AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 1
     OR NOT EXISTS (SELECT 1 FROM public.strategies WHERE id = s_a AND api_key_id = k_a) THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-NOHIST-STRATEGIES): the cron did not leave a history-free key that a surviving strategy links (strategies.api_key_id) live with its credentials (cron answer %, live keys with credentials % expected 1, strategy still linked %).', v_res, v_n, EXISTS (SELECT 1 FROM public.strategies WHERE id = s_a AND api_key_id = k_a);
  END IF;

  -- ===== ARM KD-SWEEP-CRON-NOHIST-SK - the cron's hard delete never erases a history-free key a composite still lists =====
  -- (Review round 2, R2-01.) The strategy_keys shape of the arm above: the key is a member of an abandoned draft AND of a
  -- surviving draft composite, with no history. The foreign key CASCADEs, so a hard delete would drop the survivor's member row.
  -- RED-UNDER: make both checks of the sweep loop see a strategy_keys row only on a key WITH a history in migration 20261224056200. The
  --            key is erased and the surviving composite loses a member.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-NOHIST-SK", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategies s WHERE s.api_key_id = v_key)\n       OR (EXISTS (SELECT 1 FROM strategy_keys sk WHERE sk.api_key_id = v_key) AND public._api_key_has_history(v_key))\n", "occurrences": 2, "nth": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN EXISTS (SELECT 1 FROM strategies s WHERE s.api_key_id = v_key)\n       OR (EXISTS (SELECT 1 FROM strategy_keys sk WHERE sk.api_key_id = v_key) AND public._api_key_has_history(v_key))\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronstep3sk');
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  s_a := pg_temp.kd_composite(u_a, k_a, 'draft');
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id = k_a AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 1
     OR NOT EXISTS (SELECT 1 FROM public.strategy_keys WHERE strategy_id = s_a AND api_key_id = k_a) THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-NOHIST-SK): the cron did not leave a history-free key that a surviving composite lists (strategy_keys) live with its credentials (cron answer %, live keys with credentials % expected 1, composite member row still there %).', v_res, v_n, EXISTS (SELECT 1 FROM public.strategy_keys WHERE strategy_id = s_a AND api_key_id = k_a);
  END IF;

  -- ===== ARM KD-SWEEP-CRON-NOHIST-HOLDINGS - the cron's hard delete never erases a history-free key that carries holdings =====
  -- (Review round 2, R2-01.) A holdings row is not a history (_api_key_has_history ignores it), and the holdings foreign key is
  -- RESTRICT, so a hard delete of such a key would abort the WHOLE cron with 23503. After the cron the key is live, its holdings
  -- are intact and the call raised nothing.
  -- RED-UNDER: make both checks of the sweep loop see holdings only on a key WITH a history in migration 20261224056200. The delete raises
  --            23503 and the whole sweep aborts.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-NOHIST-HOLDINGS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key);\n", "replace": "       OR (EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key) AND public._api_key_has_history(v_key));\n", "occurrences": 2, "nth": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key);\n", "replace": "       OR (EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key) AND public._api_key_has_history(v_key));\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronstep3hold');
  INSERT INTO public.allocator_holdings
    (allocator_id, api_key_id, venue, symbol, asof, holding_type, side, quantity, value_usd, mark_price)
  VALUES (u_a, k_a, 'okx', 'BTC' || left(k_a::text, 8), DATE '2026-10-11', 'spot', 'flat', 1, 100, 100);
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE id = k_a AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  SELECT count(*) INTO v_jobs FROM public.allocator_holdings WHERE api_key_id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 1 OR v_jobs <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-NOHIST-HOLDINGS): the cron did not leave a history-free key that carries holdings live with its credentials (cron answer %, live keys with credentials % expected 1, holdings rows kept % expected 1).', v_res, v_n, v_jobs;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-RECHECK-LINK - a link committed after the cursor opened still spares the key =====
  -- (Review round 2, R2-03.) The sweep's cursor reads the candidates once, and its loop checks each one in a NEW
  -- statement after the row lock. This arm plays the attach that lands between the two: two
  -- abandoned-draft keys of one owner carry a history, and a test-local AFTER UPDATE trigger on api_keys, fired by the
  -- FIRST tombstone, links the OTHER (still live) key to a surviving draft strategy. The cursor's snapshot predates that
  -- link, so only a check made inside the loop can see it. One session, no second backend: the trigger is the
  -- interleaving. It guards itself: it links only a key that is still live, so the second tombstone (under the twin) finds
  -- no one to link. Exactly one key ends tombstoned and the other live and linked.
  -- RED-UNDER: move the link check from the sweep loop into its cursor in migration 20261224056200 (three edits), so it runs
  --            before the first key is handled. The second candidate is then tombstoned although a strategy links it.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-RECHECK-LINK", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    SELECT DISTINCT c FROM unnest(v_candidate_keys) AS c ORDER BY c\n", "replace": "    SELECT DISTINCT c FROM unnest(v_candidate_keys) AS c WHERE NOT public._api_key_feeds_strategy(c) ORDER BY c\n", "occurrences": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN FALSE\n", "occurrences": 2, "nth": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    CONTINUE WHEN public._api_key_feeds_strategy(v_key)\n", "replace": "    CONTINUE WHEN FALSE\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'recheckone');
  k_b := pg_temp.kd_key(u_a, 'rechecktwo');
  PERFORM pg_temp.kd_seed_one(u_a, k_a, 'csv');
  PERFORM pg_temp.kd_seed_one(u_a, k_b, 'csv');
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  PERFORM pg_temp.kd_old_draft(u_a, k_b, true);
  CREATE FUNCTION public._kd_recheck_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
  DECLARE
    v_other uuid;
  BEGIN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      SELECT k.id INTO v_other FROM public.api_keys k
       WHERE k.user_id = NEW.user_id AND k.id <> NEW.id AND k.deleted_at IS NULL
         AND k.label LIKE 'key tombstone recheck%'
       LIMIT 1;
      IF v_other IS NOT NULL THEN
        INSERT INTO public.strategies (id, user_id, name, status, api_key_id)
        VALUES (gen_random_uuid(), NEW.user_id, 'kd recheck survivor', 'draft', v_other);
      END IF;
    END IF;
    RETURN NEW;
  END $f$;
  CREATE TRIGGER _kd_recheck_trg AFTER UPDATE ON public.api_keys
    FOR EACH ROW EXECUTE FUNCTION public._kd_recheck_trg();
  v_res := pg_temp.kd_cron();
  DROP TRIGGER _kd_recheck_trg ON public.api_keys;
  DROP FUNCTION public._kd_recheck_trg();
  SELECT count(*) INTO v_n FROM public.api_keys WHERE id IN (k_a, k_b) AND deleted_at IS NOT NULL;
  SELECT count(*) INTO v_jobs FROM public.api_keys
   WHERE id IN (k_a, k_b) AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL AND dek_encrypted IS NOT NULL;
  SELECT count(*) INTO v_inflight FROM public.strategies s
    JOIN public.api_keys k ON k.id = s.api_key_id
   WHERE s.user_id = u_a AND s.name = 'kd recheck survivor' AND k.id IN (k_a, k_b) AND k.deleted_at IS NULL;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'swept') IS DISTINCT FROM '1'
     OR v_n <> 1 OR v_jobs <> 1 OR v_inflight <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-RECHECK-LINK): a key that a strategy linked after the sweep cursor opened was tombstoned anyway (cron answer %, expected swept 1; tombstoned keys of the two candidates %, expected 1; live keys with credentials %, expected 1; the survivor strategy links a live key %, expected 1).', v_res, v_n, v_jobs, v_inflight;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-SHARE-BATCH - a key changed by an earlier delete of the same run is still swept =====
  -- Twelve abandoned drafts hold twelve history-free keys of one owner, and the key with the highest id is marked as a
  -- duplicate of the one with the lowest. The sweep deletes in id order, so its first delete clears that marker (ON DELETE
  -- SET NULL) and changes the last key's row. Twelve, because a PL/pgSQL cursor reads ten rows ahead: with one FOR UPDATE
  -- cursor the last key's row lock would come after the change, and PostgreSQL then drops the row without an error. The key
  -- would keep its credentials for good, because the draft that made it a candidate is gone.
  -- RED-UNDER: read the candidates with one FOR UPDATE cursor in migration 20261224056200. The last key is then left behind.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-SHARE-BATCH", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    SELECT DISTINCT c FROM unnest(v_candidate_keys) AS c ORDER BY c\n", "replace": "    SELECT k.id FROM api_keys k WHERE k.id = ANY(v_candidate_keys) AND k.deleted_at IS NULL ORDER BY k.id FOR UPDATE OF k\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  FOR v_n IN 1..12 LOOP
    PERFORM pg_temp.kd_old_draft(u_a, pg_temp.kd_key(u_a, 'cronbatch' || v_n), false);
  END LOOP;
  UPDATE public.api_keys SET account_shared_with_api_key_id = (SELECT id FROM public.api_keys WHERE user_id = u_a ORDER BY id LIMIT 1),
                             account_share_kind = 'duplicate'
   WHERE id = (SELECT id FROM public.api_keys WHERE user_id = u_a ORDER BY id DESC LIMIT 1);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'swept') IS DISTINCT FROM '12' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-SHARE-BATCH): the cron did not sweep all twelve history-free keys of twelve abandoned drafts in one run (cron answer %, expected swept 12; keys left % expected 0).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-OLDER-KEY - a key connected before the abandoned draft is kept =====
  -- Two drafts reuse two keys that were connected a day before them, one without a history (it would be erased) and one with
  -- (it would be tombstoned). Neither has holdings, so only the age rule keeps them.
  -- RED-UNDER: drop the age condition of step 2 in migration 20261224056200. Both keys are then taken.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-OLDER-KEY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": " AND k.created_at >= v_draft.created_at);\n", "replace": ");\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronolda');
  k_b := pg_temp.kd_key(u_a, 'cronoldb');
  PERFORM pg_temp.kd_seed_history(u_a, k_b, false, false);
  UPDATE public.api_keys SET created_at = now() - interval '32 days' WHERE user_id = u_a;
  PERFORM pg_temp.kd_old_draft(u_a, k_a, false);
  PERFORM pg_temp.kd_old_draft(u_a, k_b, false);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE user_id = u_a AND deleted_at IS NULL AND disconnected_at IS NULL AND is_active AND api_key_encrypted IS NOT NULL;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '2' OR (v_res ->> 'swept') IS DISTINCT FROM '0' OR v_n <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-OLDER-KEY): the nightly sweep took a key that was connected before the abandoned draft that used it (cron answer %, live keys with credentials % expected 2: one without a history and one with). Such a key is the owner''s account, not a leftover of the draft.', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-OLDER-MEMBER - the same for a member of an abandoned composite draft =====
  -- The members come from step 1, which has its own condition.
  -- RED-UNDER: drop the age condition of step 1 in migration 20261224056200. Both keys are then taken.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-OLDER-MEMBER", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": " AND k.created_at >= s.created_at\n", "replace": "\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronolda');
  k_b := pg_temp.kd_key(u_a, 'cronoldb');
  PERFORM pg_temp.kd_seed_history(u_a, k_b, false, false);
  UPDATE public.api_keys SET created_at = now() - interval '32 days' WHERE user_id = u_a;
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  PERFORM pg_temp.kd_old_draft(u_a, k_b, true);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys
   WHERE user_id = u_a AND deleted_at IS NULL AND disconnected_at IS NULL AND is_active AND api_key_encrypted IS NOT NULL;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '2' OR (v_res ->> 'swept') IS DISTINCT FROM '0' OR v_n <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-OLDER-MEMBER): the nightly sweep took a key that was connected before the abandoned composite draft that used it (cron answer %, live keys with credentials % expected 2: one without a history and one with). Such a key is the owner''s account, not a leftover of the draft.', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-SAME-TIME-KEY - a key created with its draft is still swept =====
  -- create_wizard_strategy writes both rows in one transaction, so their created_at is equal.
  -- RED-UNDER: compare with > in step 2 of migration 20261224056200. The key of every ordinary abandoned draft is then kept for good.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-SAME-TIME-KEY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": " AND k.created_at >= v_draft.created_at);\n", "replace": " AND k.created_at > v_draft.created_at);\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronolda');
  UPDATE public.api_keys SET created_at = now() - interval '31 days' WHERE user_id = u_a;
  PERFORM pg_temp.kd_old_draft(u_a, k_a, false);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'swept') IS DISTINCT FROM '1' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-SAME-TIME-KEY): the nightly sweep kept a key that was created together with its abandoned draft (cron answer %, expected swept 1; keys left % expected 0). Both rows carry one created_at because one transaction wrote them.', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-SAME-TIME-MEMBER - the same for the first member of a composite draft =====
  -- add_wizard_composite_key writes the draft and its first key in one transaction.
  -- RED-UNDER: compare with > in step 1 of migration 20261224056200.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-SAME-TIME-MEMBER", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": " AND k.created_at >= s.created_at\n", "replace": " AND k.created_at > s.created_at\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronolda');
  UPDATE public.api_keys SET created_at = now() - interval '31 days' WHERE user_id = u_a;
  PERFORM pg_temp.kd_old_draft(u_a, k_a, true);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.api_keys WHERE user_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'swept') IS DISTINCT FROM '1' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-SAME-TIME-MEMBER): the nightly sweep kept a key that was created together with its abandoned composite draft (cron answer %, expected swept 1; keys left % expected 0). Both rows carry one created_at because one transaction wrote them.', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-SUBMITTED - a strategy that was ever submitted is never swept =====
  -- The path of "Restore to Draft": submitted, archived, then a draft again with the review note cleared. The key was made
  -- with the draft, so without the rule it would go too.
  -- RED-UNDER: let the trigger stamp every draft, whatever it was before, in migration 20261224055000.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-SUBMITTED", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224055000_draft_sweep_spares_submitted_and_older_key.sql", "find": "NEW.status <> 'draft' OR OLD.status <> 'draft' OR OLD.draft_edited_at IS NULL THEN", "replace": "NEW.status <> 'draft' THEN", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronage');
  s_b := pg_temp.kd_old_draft(u_a, k_a, false);
  UPDATE public.strategies SET status = 'pending_review' WHERE id = s_b;
  UPDATE public.strategies SET status = 'archived' WHERE id = s_b;
  UPDATE public.strategies SET status = 'draft', review_note = NULL WHERE id = s_b;
  PERFORM pg_temp.kd_age(s_b, 60);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies st JOIN public.api_keys k ON k.id = k_a AND k.deleted_at IS NULL
   WHERE st.id = s_b;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '0' OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-SUBMITTED): the nightly sweep deleted a strategy that had been submitted, archived and restored to a draft (cron answer %, strategy and key still there % expected 1).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-EDITED - a draft edited today is kept, however old it is =====
  -- Created 31 days ago, untouched for 31 days, then renamed today.
  -- RED-UNDER: keep the old stamp when a draft changes, in migration 20261224055000.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-EDITED", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224055000_draft_sweep_spares_submitted_and_older_key.sql", "find": "    NEW.draft_edited_at := now();\n", "replace": "    NEW.draft_edited_at := OLD.draft_edited_at;\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronage');
  s_b := pg_temp.kd_old_draft(u_a, k_a, false);
  UPDATE public.strategies SET name = name || ' renamed' WHERE id = s_b;
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies st JOIN public.api_keys k ON k.id = k_a AND k.deleted_at IS NULL
   WHERE st.id = s_b;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '0' OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-EDITED): the nightly sweep deleted a draft that its owner had edited today (cron answer %, strategy and key still there % expected 1).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-WINDOW - a draft untouched for 29 days is kept =====
  -- The product says 30 days. The arms above show that 31 days is swept.
  -- RED-UNDER: put the 7 days back in steps 0 and 2 of migration 20261224056200.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-WINDOW", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "       AND s.draft_edited_at < now() - interval '30 days'\n", "replace": "       AND s.draft_edited_at < now() - interval '7 days'\n", "occurrences": 1}, {"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "AND s.review_note IS NULL AND s.draft_edited_at < now() - interval '30 days'\n    ) c\n", "replace": "AND s.review_note IS NULL AND s.draft_edited_at < now() - interval '7 days'\n    ) c\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronage');
  s_b := pg_temp.kd_strategy(u_a, k_a, 'draft');
  UPDATE public.strategies SET source = 'wizard' WHERE id = s_b;
  PERFORM pg_temp.kd_age(s_b, 29);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies st JOIN public.api_keys k ON k.id = k_a AND k.deleted_at IS NULL
   WHERE st.id = s_b;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '0' OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-WINDOW): the nightly sweep deleted a draft 29 days after its last edit; the product promises 30 (cron answer %, strategy and key still there % expected 1).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-EDITED-WINDOWS - a composite draft whose key windows were saved today is kept =====
  -- set_wizard_composite_members rewrites strategy_keys and never touches the strategies row.
  -- RED-UNDER: drop the key-window check of step 2 in migration 20261224056200.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-EDITED-WINDOWS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "       AND s.id <> ALL(COALESCE(v_edited, '{}'))\n", "replace": "", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronage');
  s_b := pg_temp.kd_old_draft(u_a, k_a, true);
  UPDATE public.strategy_keys SET created_at = now() WHERE strategy_id = s_b;
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies st JOIN public.api_keys k ON k.id = k_a AND k.deleted_at IS NULL
   WHERE st.id = s_b;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '0' OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-EDITED-WINDOWS): the nightly sweep deleted a composite draft whose key windows its owner had saved today (cron answer %, strategy and key still there % expected 1).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-NEW-KEY - an old composite draft to which its owner added a key today is kept =====
  -- add_wizard_composite_key writes only the api_keys row when the draft exists, so the key is the only trace.
  -- RED-UNDER: drop the new-key check of step 2 in migration 20261224056200.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-NEW-KEY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "       AND (s.api_key_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM api_keys n WHERE n.user_id = s.user_id AND n.created_at >= now() - interval '30 days'))\n", "replace": "", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronage');
  s_b := pg_temp.kd_old_draft(u_a, k_a, true);
  k_b := pg_temp.kd_key(u_a, 'cronadd');
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies st JOIN public.api_keys k ON k.id = k_a AND k.deleted_at IS NULL
   WHERE st.id = s_b;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '0' OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-NEW-KEY): the nightly sweep deleted a composite draft to which its owner had added a key today (cron answer %, strategy and key still there % expected 1).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-WORKER-WRITE - the workers fingerprint write is no edit =====
  -- Otherwise a draft that a job keeps writing to would never go, and its credentials would stay for good.
  -- RED-UNDER: count the fingerprint as an edit in migration 20261224055000.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-WORKER-WRITE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224055000_draft_sweep_spares_submitted_and_older_key.sql", "find": "ARRAY['draft_edited_at', 'fingerprint']", "replace": "ARRAY['draft_edited_at']", "occurrences": 2}]}
  u_a := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronage');
  s_b := pg_temp.kd_old_draft(u_a, k_a, false);
  UPDATE public.strategies SET fingerprint = '{"version": 1}'::jsonb WHERE id = s_b;
  UPDATE public.strategies SET name = name WHERE id = s_b;
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies WHERE id = s_b;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '1' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-WORKER-WRITE): the nightly sweep kept an abandoned draft because a job had written its fingerprint (cron answer %, drafts left % expected 0).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-BLOCKED - one owner's draft that cannot be deleted does not keep the drafts of the others =====
  -- allocation_events.strategy_id has no ON DELETE action, and a signed-in user may insert such a row about any strategy.
  -- Owner a names a draft of their own. The drafts of owner b must still go, and the row that blocks must stay.
  -- RED-UNDER: migration 20261224056200 no longer catches the refused delete, so it ends the whole run, as before.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-BLOCKED", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "    EXCEPTION WHEN integrity_constraint_violation THEN\n", "replace": "    EXCEPTION WHEN division_by_zero THEN\n", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  u_b := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronblock');
  s_a := pg_temp.kd_old_draft(u_a, k_a, false);
  WITH book AS (INSERT INTO public.portfolios (user_id, name) VALUES (u_a, 'kd blocking book') RETURNING id)
  INSERT INTO public.allocation_events (portfolio_id, strategy_id, event_type, amount, event_date)
  SELECT book.id, s_a, 'deposit', 1, now() FROM book;
  FOR v_n IN 1..3 LOOP
    PERFORM pg_temp.kd_old_draft(u_b, pg_temp.kd_key(u_b, 'cronblock' || v_n), v_n = 3);
  END LOOP;
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies WHERE user_id = u_b;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '3' OR (v_res ->> 'swept') IS DISTINCT FROM '3' OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-BLOCKED): one draft that could not be deleted kept the abandoned drafts of another owner (cron answer %, drafts of the other owner left % expected 0).', v_res, v_n;
  END IF;
  SELECT count(*) INTO v_n FROM public.strategies st JOIN public.allocation_events e ON e.strategy_id = st.id
    JOIN public.api_keys k ON k.id = st.api_key_id AND k.deleted_at IS NULL AND k.api_key_encrypted IS NOT NULL WHERE st.id = s_a;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-BLOCKED): the blocked draft, its key and the row that blocks it must all still be there (found % expected 1).', v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-BLOCKED-REPORT - the sweep names the draft it could not delete =====
  -- The run above. Without the name the draft and its stored credentials would stay for good and nobody would know.
  -- RED-UNDER: migration 20261224056200 skips the draft without naming it.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-BLOCKED-REPORT", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "      blocked_drafts := blocked_drafts || v_draft.id;\n", "replace": "      NULL;\n", "occurrences": 2}]}
  IF v_res -> 'blocked' IS DISTINCT FROM jsonb_build_array(s_a) THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-BLOCKED-REPORT): the sweep must name exactly the draft it could not delete (cron answer %).', v_res;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-OWNER-CAP - one owner with very many drafts does not hold up the run =====
  -- The whole run is one call with a statement timeout. A run takes at most 50 drafts of one owner, the next one goes on.
  -- RED-UNDER: raise the limit in migration 20261224056200 out of reach.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-OWNER-CAP", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "     WHERE c.nth_of_owner <= 50;\n", "replace": "     WHERE c.nth_of_owner <= 50000;\n", "occurrences": 1}]}
  DELETE FROM public.allocation_events e WHERE e.strategy_id = s_a;
  u_a := pg_temp.kd_user();
  u_b := pg_temp.kd_user();
  INSERT INTO public.strategies (user_id, name, status, source, created_at)
  SELECT u_a, 'kd many ' || g, 'draft', 'wizard', now() - interval '31 days' FROM generate_series(1, 52) g;
  ALTER TABLE public.strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE public.strategies SET draft_edited_at = now() - interval '31 days' WHERE user_id = u_a;
  ALTER TABLE public.strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
  PERFORM pg_temp.kd_old_draft(u_b, pg_temp.kd_key(u_b, 'croncap'), false);
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies WHERE user_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_n <> 2 OR EXISTS (SELECT 1 FROM public.strategies WHERE user_id = u_b) THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-OWNER-CAP): one run must take 50 of the 52 drafts of one owner and the draft of the other owner (cron answer %, drafts of the first owner left % expected 2).', v_res, v_n;
  END IF;
  v_res := pg_temp.kd_cron();
  SELECT count(*) INTO v_n FROM public.strategies WHERE user_id = u_a;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-OWNER-CAP): the next run must take the rest (cron answer %, drafts left % expected 0).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-CAP-TURN - drafts that the sweep keeps do not use up the owner's 50 places every night =====
  -- Fifty composite drafts with very low ids are kept, because their owner connected a key today. The 51st draft is a
  -- single-key one and abandoned. A choice by id would take the same fifty every night and never say that one is left.
  -- RED-UNDER: number the drafts of an owner by id in migration 20261224056200.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-CAP-TURN", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "(PARTITION BY s.user_id ORDER BY random())", "replace": "(PARTITION BY s.user_id ORDER BY s.id)", "occurrences": 1}]}
  u_a := pg_temp.kd_user();
  s_a := pg_temp.kd_old_draft(u_a, pg_temp.kd_key(u_a, 'cronturn'), false);
  INSERT INTO public.strategies (id, user_id, name, status, source, created_at)
  SELECT ('00000000-0000-0294-0000-' || lpad(g::text, 12, '0'))::uuid, u_a, 'kd kept ' || g, 'draft', 'wizard', now() - interval '31 days' FROM generate_series(1, 50) g;
  ALTER TABLE public.strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE public.strategies SET draft_edited_at = now() - interval '31 days' WHERE user_id = u_a;
  ALTER TABLE public.strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
  PERFORM pg_temp.kd_key(u_a, 'cronturnnew');
  FOR i IN 1..4 LOOP
    v_res := pg_temp.kd_cron();
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.strategies WHERE id = s_a);
  END LOOP;
  SELECT count(*) INTO v_n FROM public.strategies WHERE user_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR EXISTS (SELECT 1 FROM public.strategies WHERE id = s_a) OR v_n <> 50 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-CAP-TURN): an abandoned draft must have its turn although its owner has 50 drafts that the sweep keeps (cron answer %, drafts left % expected 50).', v_res, v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-KEY-INDEX - a key is looked up without reading all of strategies and strategy_keys =====
  -- The sweep asks for every candidate key which strategies use it, and the delete of a key asks again. Without an index each
  -- question reads the whole table, so rows that any user adds make the cleanup slower for all, up to its timeout.
  -- RED-UNDER: migration 20261224056200 creates no index on strategy_keys.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-KEY-INDEX", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "CREATE INDEX strategy_keys_api_key_idx ON public.strategy_keys (api_key_id);\n", "replace": "", "occurrences": 1}]}
  SELECT count(DISTINCT i.indrelid) INTO v_n
    FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
   WHERE i.indrelid IN ('public.strategies'::regclass, 'public.strategy_keys'::regclass)
     AND a.attname = 'api_key_id' AND i.indpred IS NULL AND i.indisvalid;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-KEY-INDEX): strategies and strategy_keys must each have a full index that starts with api_key_id (tables with one: % expected 2).', v_n;
  END IF;

  -- ===== ARM KD-SWEEP-CRON-NO-FULL-READ - the rows of one user do not make the sweep of the others read them =====
  -- One owner has 5,000 key windows on a draft they still edit, and nobody else has any when the statistics are taken. Then
  -- three drafts of another owner go. The planner expects every lookup to match the rows of the one owner, and reads the
  -- whole table for a key although an index exists. The windows of the arms above would give it a better guess, so they go
  -- first. Counted in rows and index entries read, not in time.
  -- RED-UNDER: migration 20261224056200 lets the planner choose the full read.
  -- RED-UNDER-M: {"arm": "KD-SWEEP-CRON-NO-FULL-READ", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224056200_blocked_draft_does_not_stop_the_sweep.sql", "find": "  SET enable_seqscan = off\n", "replace": "", "occurrences": 1}]}
  DELETE FROM public.strategies WHERE user_id = u_a;
  DELETE FROM public.strategy_keys;
  PERFORM pg_temp.kd_cron();  -- takes the drafts that only those windows had kept
  u_a := pg_temp.kd_user();
  u_b := pg_temp.kd_user();
  k_a := pg_temp.kd_key(u_a, 'cronread');
  INSERT INTO public.strategies (user_id, name, status, source) VALUES (u_a, 'kd live composite', 'draft', 'wizard') RETURNING id INTO s_a;
  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
  SELECT s_a, k_a, u_a, DATE '2026-01-01', g FROM generate_series(1, 5000) g;
  ANALYZE public.strategy_keys;
  FOR v_n IN 1..3 LOOP
    PERFORM pg_temp.kd_old_draft(u_b, pg_temp.kd_key(u_b, 'cronread' || v_n), v_n = 3);
  END LOOP;
  SELECT sum(pg_stat_get_xact_tuples_returned(o)) INTO v_read_before
    FROM (SELECT 'public.strategy_keys'::regclass::oid AS o UNION ALL SELECT indexrelid FROM pg_index WHERE indrelid = 'public.strategy_keys'::regclass) t;
  v_res := pg_temp.kd_cron();
  SELECT sum(pg_stat_get_xact_tuples_returned(o)) INTO v_read_after
    FROM (SELECT 'public.strategy_keys'::regclass::oid AS o UNION ALL SELECT indexrelid FROM pg_index WHERE indrelid = 'public.strategy_keys'::regclass) t;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'drafts') IS DISTINCT FROM '3' OR (v_res ->> 'swept') IS DISTINCT FROM '3' OR (v_read_after - v_read_before) >= 5000 THEN
    RAISE EXCEPTION 'TEST FAILED (KD-SWEEP-CRON-NO-FULL-READ): the sweep of three small drafts must not read the 5,000 key windows of another owner (cron answer %, rows read % expected under 5000).', v_res, v_read_after - v_read_before;
  END IF;

  -- ===== ARM ACL-HAS-HISTORY-PUBLIC - PUBLIC holds no EXECUTE on the private predicate ===============
  -- Read by catalogue, never by a refused call.
  -- RED-UNDER: on the live database GRANT EXECUTE on the predicate TO PUBLIC (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm": "ACL-HAS-HISTORY-PUBLIC", "apply": [{"kind": "sql", "stmt": "GRANT EXECUTE ON FUNCTION public._api_key_has_history(uuid) TO PUBLIC"}]}
  v_oid := to_regprocedure('public._api_key_has_history(uuid)');
  IF v_oid IS NULL OR EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HAS-HISTORY-PUBLIC): public._api_key_has_history is missing or PUBLIC holds EXECUTE on it (resolves: %). A caller that could reach the predicate could read whether any key carries a history.', v_oid IS NOT NULL;
  END IF;

  -- ===== ARM ACL-HAS-HISTORY-ANON - anon holds no EXECUTE on the private predicate ===================
  -- Read by catalogue, never by a refused call.
  -- RED-UNDER: on the live database GRANT EXECUTE on the predicate TO anon (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm": "ACL-HAS-HISTORY-ANON", "apply": [{"kind": "sql", "stmt": "GRANT EXECUTE ON FUNCTION public._api_key_has_history(uuid) TO anon"}]}
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HAS-HISTORY-ANON): anon holds EXECUTE on public._api_key_has_history. A new function inherits default EXECUTE for anon from pg_default_acl; the migration must revoke it.';
  END IF;

  -- ===== ARM ACL-HAS-HISTORY-AUTH - authenticated holds no EXECUTE on the private predicate ==========
  -- Read by catalogue, never by a refused call.
  -- RED-UNDER: on the live database GRANT EXECUTE on the predicate TO authenticated (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm": "ACL-HAS-HISTORY-AUTH", "apply": [{"kind": "sql", "stmt": "GRANT EXECUTE ON FUNCTION public._api_key_has_history(uuid) TO authenticated"}]}
  IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HAS-HISTORY-AUTH): authenticated holds EXECUTE on public._api_key_has_history. A signed-in browser could probe any key for a history.';
  END IF;

  -- ===== ARM ACL-HAS-HISTORY-SVC - service_role holds no EXECUTE on the private predicate ============
  -- Read by catalogue, never by a refused call.
  -- RED-UNDER: on the live database GRANT EXECUTE on the predicate TO service_role (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm": "ACL-HAS-HISTORY-SVC", "apply": [{"kind": "sql", "stmt": "GRANT EXECUTE ON FUNCTION public._api_key_has_history(uuid) TO service_role"}]}
  IF has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HAS-HISTORY-SVC): service_role holds EXECUTE on public._api_key_has_history. Only the two definer sweeps call it, and they run as the owner.';
  END IF;

  RAISE NOTICE 'ALL 99 ARMS EXECUTED (FN-ONE-DELETE, FN-ARGS-DELETE, FN-SECDEF-DELETE, FN-PATH-DELETE, FN-LOCKTIMEOUT-DELETE, ACL-DELETE-PUBLIC, ACL-DELETE-ANON, ACL-DELETE-AUTH, ACL-DELETE-SVC, ACL-TOMBSTONE-PUBLIC, ACL-TOMBSTONE-ANON, ACL-TOMBSTONE-AUTH, ACL-TOMBSTONE-SVC, COL-DELETED-AT, ACL-TABLE-DELETE-AUTH, ACL-TABLE-DELETE-ANON, KD-TOMBSTONE-SHAPE, KD-HISTORY-KEPT, KD-NO-LAST-KEY-WIPE, KD-ENQUEUE, KD-IDEMPOTENT, KD-SET-DEPARTED, KD-INCLUDE-ARG, KD-OWNER, KD-DISCONNECT-NOOP, KD-CHECK-CRED-REQUIRED, KD-CHECK-DEPARTED, KD-CHECK-NO-CRED, KD-SANITIZE-HOLDINGS, KD-LIFECYCLE-KEEPS-DERIVED, KD-SANITIZE-DERIVED, KD-SANITIZE-DERIVED-FAMILIES, KD-SANITIZE-DERIVED-CONTROL, KD-ERASED-WRITE-DROPPED, KD-ERASED-WRITE-LIVE-NAME, KD-ERASED-WRITE-RENAMED, KD-ERASED-WRITE-LOCK, KD-SANITIZE-REPEAT, KD-SANITIZE-SCENARIOS, KD-SANITIZE-SCENARIOS-CONTROL, KD-ERASED-SCENARIO-DROPPED, KD-SANITIZE-REPEAT-SCENARIOS, KD-CREDS-REPLACED, KD-CREDS-MEMBER, KD-CREDS-CONTROL, KD-CREDS-DELETE, KD-CREDS-ACL, KD-ERASURE-SANITIZE, KD-ERASURE-AUTH, KD-SLOT-FREED, KD-LINKED-SINGLE, KD-LINKED-COMPOSITE, KD-LINKED-ROLES, KD-LINKED-NO-NAME, KD-LINKED-DISCONNECT-OK, KD-LINK-TOMBSTONE-STRATEGIES, KD-LINK-TOMBSTONE-SK, KD-LINK-UNRELATED-UPDATE, KD-PREDICATE-PARITY, KD-RECONNECT-REFUSED, KD-SWEEP-IFUNREF-HISTORY, KD-SWEEP-IFUNREF-NOHISTORY, KD-SWEEP-IFUNREF-LINKED, KD-SWEEP-IFUNREF-OWNER, KD-SWEEP-IFUNREF-TOMBSTONE, KD-SWEEP-IFUNREF-HOLDINGS, KD-HISTORY-NAV, KD-HISTORY-KEYINPUTS, KD-SWEEP-NO-ENQUEUE, KD-SWEEP-CRON-HISTORY, KD-SWEEP-CRON-NOHISTORY, KD-SWEEP-CRON-SPARE-STRATEGIES, KD-SWEEP-CRON-SPARE-SK, KD-SWEEP-CRON-SPARE-HOLDINGS, KD-SWEEP-CRON-NOHIST-STRATEGIES, KD-SWEEP-CRON-NOHIST-SK, KD-SWEEP-CRON-NOHIST-HOLDINGS, KD-SWEEP-CRON-RECHECK-LINK, KD-SWEEP-CRON-SHARE-BATCH, KD-SWEEP-CRON-OLDER-KEY, KD-SWEEP-CRON-OLDER-MEMBER, KD-SWEEP-CRON-SAME-TIME-KEY, KD-SWEEP-CRON-SAME-TIME-MEMBER, KD-SWEEP-CRON-SUBMITTED, KD-SWEEP-CRON-EDITED, KD-SWEEP-CRON-WINDOW, KD-SWEEP-CRON-EDITED-WINDOWS, KD-SWEEP-CRON-NEW-KEY, KD-SWEEP-CRON-WORKER-WRITE, KD-SWEEP-CRON-BLOCKED, KD-SWEEP-CRON-BLOCKED-REPORT, KD-SWEEP-CRON-OWNER-CAP, KD-SWEEP-CRON-CAP-TURN, KD-SWEEP-CRON-KEY-INDEX, KD-SWEEP-CRON-NO-FULL-READ, ACL-HAS-HISTORY-PUBLIC, ACL-HAS-HISTORY-ANON, ACL-HAS-HISTORY-AUTH, ACL-HAS-HISTORY-SVC): delete_allocator_api_key is one three-argument SECURITY DEFINER function with the pinned search_path and lock_timeout and the shipped argument names, PUBLIC and anon hold no EXECUTE on it while authenticated and service_role do, no API role holds EXECUTE on the private writer, authenticated reads deleted_at, a delete leaves a credential-free tombstone with its identity intact, keeps every history row including when it was the last key, enqueues one compose, is idempotent, stores the history choice, refuses a non-owner, leaves disconnect a no-op and the include switch working, the three CHECKs refuse a credential-less live row, a revived tombstone and a re-credentialled tombstone, and account erasure through sanitize_user and through auth.users still removes a tombstone with its history while a tombstone frees its venue-account slot, and a reconnect of a tombstone is refused 55000 KEY_DELETED with nothing changed or queued (KD-RECONNECT-REFUSED), and the draft route''s sweep (delete_api_key_if_unreferenced) tombstones a key with a key-mode history row, keeping its credentials wiped and its history, instead of erasing it (KD-SWEEP-IFUNREF-HISTORY), and the same sweep still hard-deletes a history-free key and leaves a strategy-linked key, another user''s key and an existing tombstone alone (KD-SWEEP-IFUNREF-NOHISTORY, -LINKED, -OWNER, -TOMBSTONE), a key whose only history is a nav mark or a key_inputs row is tombstoned (KD-HISTORY-NAV, KD-HISTORY-KEYINPUTS), neither sweep queues a compose (KD-SWEEP-NO-ENQUEUE), the cron tombstones an abandoned draft''s key with history and still hard-deletes a history-free one (KD-SWEEP-CRON-HISTORY, KD-SWEEP-CRON-NOHISTORY), and leaves a key with history live when a surviving strategy links it, a surviving composite lists it or it carries holdings (KD-SWEEP-CRON-SPARE-*), leaves a key WITHOUT history live in the same three cases (KD-SWEEP-CRON-NOHIST-*), spares a key that a strategy linked after the sweep cursor opened (KD-SWEEP-CRON-RECHECK-LINK), and no API role holds EXECUTE on the private history predicate (ACL-HAS-HISTORY-*), and sanitize_user erases a user whose key has holdings (KD-SANITIZE-HOLDINGS), a tombstone and a live key with holdings included (KD-ERASURE-SANITIZE)';
END $$;

ROLLBACK;
