-- Test: an erasure covers the sign-in identity and the personal text on shared rows
-- (Phase 305 ACCESSLOCK). Guards migration 20261224058000_sanitize_user_erases_identity_and_text.sql.
--
-- WHY THIS FILE EXISTS. sanitize_user names every table by hand, so a table it does not name keeps what
-- it holds. One arm per statement: the erased user's rows no longer hold the text, and the same rows
-- of another user still do.
--
-- THE 40 ARMS: E-RUN (the erasure runs and answers true), one per statement, E-KEEP (an intro
-- request keeps its row and status, a request that somebody else sent to the erased user's strategy
-- keeps its message, and an email log row that is not about them keeps its text), and E-REPEAT (a second call removes what
-- was written after the first), and E-FILL (so does a call for the copy of a fill on a funding row),
-- E-BARE (a log entry with bare details stops nothing), E-LATER (a second call covers every table), and E-NAME (a live account is erased whatever its name).
-- The eight L arms guard migration 20261224058800_clear_erased_log_details.sql: the personal details in the activity log.
--
-- pgTAP is NOT installed (CLAUDE.md): plain PL/pgSQL with RAISE. One transaction, ending in ROLLBACK,
-- so nothing is left behind.
--
-- Usage: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_sanitize_user_personal_text.sql
--
-- Twin schema: scripts/mutation-runner/GRAMMAR.md.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/23-fixture-contact-requests.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","scripts/pg-lane/fixtures/27-fixture-strategy-analytics-computation-error.sql","supabase/migrations/20260410225609_strategy_api_key_tenant_check.sql","supabase/migrations/20260410225610_sec005_follow_ups.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","scripts/pg-lane/fixtures/37-fixture-side-compute-job-kinds.sql","scripts/pg-lane/fixtures/36-fixture-compute-jobs-claim-token.sql","scripts/pg-lane/fixtures/44-fixture-compute-jobs-reclaim-count.sql","supabase/migrations/20260416125430_contact_request_metadata.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260420213754_allocator_equity_snapshots.sql","supabase/migrations/20260422101911_api_keys_disconnected_at.sql","supabase/migrations/20260510175507_process_key_long_compute_job_kinds_repair.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260515210300_scoring_weight_overrides_high_hardening.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","supabase/migrations/20260522111839_csv_daily_returns.sql","supabase/migrations/20260522111858_compute_analytics_from_csv_kind.sql","supabase/migrations/20260525074649_compute_jobs_kind_check_extend_csv.sql","supabase/migrations/20260527102050_replace_allocator_equity_snapshots.sql","supabase/migrations/20260529160000_allocator_equity_pre_terminus_flag.sql","supabase/migrations/20260602183000_b5b_api_key_delete_atomicity.sql","supabase/migrations/20260602190000_f6_wizard_session_idempotency.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","scripts/pg-lane/fixtures/08-fixture-scenario-shares.sql","supabase/migrations/20260621120000_scenarios_table_and_rls.sql","supabase/migrations/20260622120000_scenario_shares_and_read_rpc.sql","supabase/migrations/20260624120000_csv_daily_returns_per_key_axis.sql","supabase/migrations/20260708120000_sync_status_failed_final_bounce.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710130000_stitch_composite_kind.sql","scripts/pg-lane/fixtures/05-fixture-wizard-composite.sql","scripts/pg-lane/fixtures/13-fixture-csv-finalize-fold.sql","supabase/migrations/20260710180000_wizard_composite.sql","supabase/migrations/20260716090000_retire_compute_analytics_kind_rpc_guard.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","supabase/migrations/20260811210000_api_keys_attested_venue.sql","supabase/migrations/20260812083206_api_keys_venue_account_id.sql","supabase/migrations/20260825150000_sync_status_protect_marked_refresh.sql","supabase/migrations/20260826120000_computation_error_curated_copy.sql","supabase/migrations/20260826150000_destrict_enqueue_internal_10param.sql","supabase/migrations/20260906120000_computation_error_provenance.sql","supabase/migrations/20260922120000_api_keys_sync_status_sign_in_failed.sql","supabase/migrations/20260924230827_fanin_initial_status_10param.sql","scripts/pg-lane/fixtures/29-fixture-compute-jobs-priority.sql","supabase/migrations/20260925120000_api_keys_account_identity.sql","supabase/migrations/20260927120000_claim_pair_pre_rank_exclusion.sql","supabase/migrations/20260927180000_working_holder_rule_d18.sql","supabase/migrations/20261003120000_sync_status_bridge_residues.sql","supabase/migrations/20261009120000_sync_status_analytics_scope.sql","scripts/pg-lane/fixtures/40-fixture-match-decisions-bridge-outcomes.sql","supabase/migrations/20261023120000_sync_status_runner_stamps_computed_at.sql","supabase/migrations/20261029120000_api_key_nav_marks.sql","supabase/migrations/20261101120000_api_key_flow_prices.sql","supabase/migrations/20261105120000_sync_status_protect_refused_derive.sql","supabase/migrations/20261024120000_fan_in_graph_and_decision_cascade.sql","supabase/migrations/20261117120000_mt5_server_clock_readings.sql","supabase/migrations/20261123180000_api_keys_venue_server.sql","supabase/migrations/20261124120000_jobledger_attempt_failures.sql","supabase/migrations/20261124120100_jobledger_reset_ledger_and_bridge.sql","supabase/migrations/20260827120000_strategy_shares_generation_model.sql","supabase/migrations/20260827130000_sanitize_user_revoke_strategy_shares.sql","supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql","supabase/migrations/20261126140500_api_keys_venue_server_index.sql","supabase/migrations/20261201150000_sanitize_user_finite_ban.sql","scripts/pg-lane/fixtures/41-fixture-api-keys-user-id-fk.sql","supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","supabase/migrations/20261222010000_draft_sweep_keeps_key_with_holdings.sql","supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","scripts/pg-lane/fixtures/26-fixture-strategies-api-key-fk.sql","scripts/pg-lane/fixtures/51-fixture-verification-credentials.sql","supabase/migrations/20261223040000_clear_stored_credential_copies.sql","scripts/pg-lane/fixtures/54-fixture-sanitize-personal-text.sql","supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql","supabase/migrations/20261224058800_clear_erased_log_details.sql"]}

BEGIN;

CREATE FUNCTION pg_temp.es_mail(p uuid) RETURNS text LANGUAGE sql AS $f$ SELECT 'test-erasetext-' || p || '@quantalyze.test' $f$;
CREATE FUNCTION pg_temp.es_name(p uuid) RETURNS text LANGUAGE sql AS $f$ SELECT 'erase text ' || p $f$;

CREATE FUNCTION pg_temp.es_user() RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, email_change, phone_change, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000', pg_temp.es_mail(v_id), 'next-' || pg_temp.es_mail(v_id), '15550100', now(), now());
  INSERT INTO public.profiles (id, display_name, email)
  VALUES (v_id, pg_temp.es_name(v_id), pg_temp.es_mail(v_id))
  ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, email = EXCLUDED.email;
  RETURN v_id;
END
$f$;

CREATE FUNCTION pg_temp.es_strategy(p_owner uuid) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.strategies (user_id, name, status, strategy_types, subtypes, markets, supported_exchanges)
  VALUES (p_owner, 'erase text strategy', 'published', '{}', '{}', '{}', ARRAY['okx']) RETURNING id INTO v_id;
  RETURN v_id;
END
$f$;

-- Gives user p_u one row in every place an arm reads. p_other is another person's published strategy.
CREATE FUNCTION pg_temp.es_seed(p_u uuid, p_other uuid, p_org uuid, p_inviter uuid) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE
  v_s uuid := pg_temp.es_strategy(p_u);
  v_p uuid := gen_random_uuid();
  v_b uuid;
  v_c uuid;
BEGIN
  INSERT INTO public.portfolios (id, user_id, name) VALUES (v_p, p_u, 'erase text');
  INSERT INTO public.contact_requests (allocator_id, strategy_id, message, admin_note, founder_notes, allocation_amount, partner_tag, mandate_context, portfolio_snapshot)
  VALUES (p_u, p_other, 'words', 'words', 'words', 5, 'erase-text', '{"a":1}', '{"a":1}');
  INSERT INTO public.bridge_outcomes (allocator_id, strategy_id, kind, rejection_reason, note) VALUES (p_u, p_other, 'rejected', 'other', 'words');
  INSERT INTO public.match_batches (allocator_id, mode, engine_version, weights_version, effective_preferences, effective_thresholds, source_strategy_count)
  VALUES (p_u, 'personalized', 'erase-text', 'erase-text', '{}', '{}', 1) RETURNING id INTO v_b;
  INSERT INTO public.match_candidates (batch_id, allocator_id, strategy_id, score, score_breakdown, rank) VALUES (v_b, p_u, p_other, 1, '{}', 1) RETURNING id INTO v_c;
  INSERT INTO public.match_decisions (allocator_id, strategy_id, candidate_id, decision, decided_by, kind, founder_note) VALUES (p_u, p_other, v_c, 'thumbs_up', p_inviter, 'voluntary_add', 'words');
  INSERT INTO public.scenario_commit_idempotency (allocator_id, idempotency_key, request_hash, response) VALUES (p_u, 'erase-text-' || p_u, repeat('a', 64), '{"a":1}');
  INSERT INTO public.portfolio_strategies (portfolio_id, strategy_id, alias, founder_notes) VALUES (v_p, p_other, 'words', '[{"text":"words"}]');
  INSERT INTO public.allocation_events (portfolio_id, strategy_id, event_type, amount, event_date, notes) VALUES (v_p, p_other, 'deposit', 1, now(), 'words');
  INSERT INTO public.portfolio_alerts (portfolio_id, alert_type, severity, message) VALUES (v_p, 'drawdown', 'low', 'words');
  INSERT INTO public.portfolio_analytics (portfolio_id, narrative_summary) VALUES (v_p, 'words');
  INSERT INTO public.relationship_documents (portfolio_id, uploaded_by, file_url) VALUES (v_p, NULL, 'words'), (NULL, p_u, 'words');
  INSERT INTO public.funding_fees (strategy_id, exchange, symbol, amount, currency, "timestamp", match_key, raw_data) VALUES (v_s, 'okx', 'BTC', 1, 'USD', now(), 'erase-text-' || p_u, '{"billId":"1"}'),
    -- A funding row can also hold the copy of a whole deleted fill under one key.
    (v_s, 'bybit', 'BTC', 1, 'USD', now(), 'erase-text-fill-' || p_u, '{"stored_as_fill":{"exchange_order_id":"1"}}');
  INSERT INTO public.reconciliation_reports (strategy_id, report_date, status, discrepancies) VALUES (v_s, CURRENT_DATE, 'discrepancies', '[{"exchange_fill_id":"1"}]');
  INSERT INTO public.compute_jobs (strategy_id, allocator_id, portfolio_id, kind, status, last_error) VALUES
    (v_s, NULL, NULL, 'sync_trades', 'failed_final', 'words'),
    (NULL, p_u, NULL, 'rescore_allocator', 'failed_final', 'words'),
    (NULL, NULL, v_p, 'compute_portfolio', 'failed_final', 'words');
  INSERT INTO public.strategy_verifications (strategy_id, wizard_session_id, status, trust_tier, flow_type, source, errors, encrypted_credentials) VALUES (v_s, gen_random_uuid(), 'draft', 'api_verified', 'onboard', 'okx', '[{"code":"X"}]', '{"stand_in":true}');
  -- Upper case on purpose: an address is matched whatever its case.
  INSERT INTO public.organization_invites (organization_id, email, invited_by) VALUES (p_org, upper(pg_temp.es_mail(p_u)), p_inviter);
  INSERT INTO public.verification_requests_legacy (email, exchange, api_key_encrypted, dek_encrypted) VALUES (upper(pg_temp.es_mail(p_u)), 'okx', 'stand-in', 'stand-in');
  INSERT INTO public.for_quants_leads (name, firm, email) VALUES ('words', 'words', upper(pg_temp.es_mail(p_u)));
  INSERT INTO public.notification_dispatches (notification_type, recipient_email, subject, status, metadata) VALUES
    ('founder_intro', 'other-' || pg_temp.es_mail(p_other), 'words', 'sent', jsonb_build_object('cc', upper(pg_temp.es_mail(p_u)) )),
    ('founder_intro', 'other-' || pg_temp.es_mail(p_other), 'words', 'sent', jsonb_build_object('cc', jsonb_build_array('x@quantalyze.test', pg_temp.es_mail(p_u)))),
    ('allocator_admin_intro', 'other-' || pg_temp.es_mail(p_other), 'Introduction: ' || pg_temp.es_name(p_u) || ' — words', 'sent', NULL),
    ('manager_admin_intro', 'other-' || pg_temp.es_mail(p_other), 'Allocator introduction: ' || pg_temp.es_name(p_u) || ' → words', 'sent', NULL),
    -- The last three stay: an address and a name that only contain the subject's, and a founder alert.
    ('founder_intro', 'other-' || pg_temp.es_mail(p_other), 'words', 'queued', jsonb_build_object('cc', 'x' || pg_temp.es_mail(p_u))),
    ('allocator_admin_intro', 'other-' || pg_temp.es_mail(p_other), 'Introduction: ' || pg_temp.es_name(p_u) || 'x — words', 'queued', '{}'),
    ('founder_alert', 'other-' || pg_temp.es_mail(p_other), 'words', 'queued', jsonb_build_object('cc', pg_temp.es_mail(p_u)));
  INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
  VALUES (p_u::text, p_u, jsonb_build_object('sub', p_u, 'email', pg_temp.es_mail(p_u)), 'email', now(), now());
  INSERT INTO auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to) VALUES (gen_random_uuid(), p_u, 'recovery_token', 'erase-text-' || p_u, pg_temp.es_mail(p_u));
  INSERT INTO auth.flow_state (id, user_id, provider_type, authentication_method, auth_code, code_challenge, code_challenge_method) VALUES (gen_random_uuid(), p_u, 'email', 'email', 'erase-text-' || p_u, 'x', 's256');
  INSERT INTO public.audit_log (user_id, action, entity_type, entity_id, metadata) VALUES (p_u, 'erase-text', 'user', p_u, '{"ip":"192.0.2.1","user_agent":"words","partial":false}');
  INSERT INTO public.audit_log_cold (id, user_id, action, entity_type, entity_id, metadata, created_at) VALUES (gen_random_uuid(), p_u, 'erase-text', 'user', p_u, '{"ip":"192.0.2.1","user_agent":"words","partial":false}', now());
  INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at) VALUES (gen_random_uuid(), p_u, 'words', 'totp', 'unverified', now(), now());
END
$f$;

-- How many rows of the user still hold what the arm names. An unknown arm answers NULL, which fails it.
CREATE FUNCTION pg_temp.es_left(p_arm text, u uuid) RETURNS bigint
LANGUAGE sql AS $f$
  SELECT CASE p_arm
    WHEN 'E-INTRO' THEN (SELECT count(*) FROM public.contact_requests WHERE allocator_id = u AND num_nonnulls(message, admin_note, founder_notes, allocation_amount, partner_tag, mandate_context, portfolio_snapshot) > 0)
    WHEN 'E-OUTCOME' THEN (SELECT count(*) FROM public.bridge_outcomes WHERE allocator_id = u)
    WHEN 'E-DECISION' THEN (SELECT count(*) FROM public.match_decisions WHERE allocator_id = u AND founder_note IS NOT NULL)
    WHEN 'E-IDEMPOTENCY' THEN (SELECT count(*) FROM public.scenario_commit_idempotency WHERE allocator_id = u)
    WHEN 'E-POSITION' THEN (SELECT count(*) FROM public.portfolio_strategies ps JOIN public.portfolios p ON p.id = ps.portfolio_id WHERE p.user_id = u)
    WHEN 'E-EVENT' THEN (SELECT count(*) FROM public.allocation_events e JOIN public.portfolios p ON p.id = e.portfolio_id WHERE p.user_id = u AND e.notes IS NOT NULL)
    WHEN 'E-ALERTS' THEN (SELECT count(*) FROM public.portfolio_alerts a JOIN public.portfolios p ON p.id = a.portfolio_id WHERE p.user_id = u)
    WHEN 'E-ANALYTICS' THEN (SELECT count(*) FROM public.portfolio_analytics a JOIN public.portfolios p ON p.id = a.portfolio_id WHERE p.user_id = u)
    WHEN 'E-DOCS' THEN (SELECT count(*) FROM public.relationship_documents WHERE uploaded_by = u OR portfolio_id IN (SELECT id FROM public.portfolios WHERE user_id = u))
    WHEN 'E-FUNDING' THEN (SELECT count(*) FROM public.funding_fees f JOIN public.strategies s ON s.id = f.strategy_id WHERE s.user_id = u AND f.raw_data IS NOT NULL)
    WHEN 'E-RECON' THEN (SELECT count(*) FROM public.reconciliation_reports r JOIN public.strategies s ON s.id = r.strategy_id WHERE s.user_id = u AND r.discrepancies <> '[]'::jsonb)
    WHEN 'E-JOBS' THEN (SELECT count(*) FROM public.compute_jobs WHERE last_error IS NOT NULL AND (allocator_id = u OR strategy_id IN (SELECT id FROM public.strategies WHERE user_id = u) OR portfolio_id IN (SELECT id FROM public.portfolios WHERE user_id = u)))
    WHEN 'E-VERIFY' THEN (SELECT count(*) FROM public.strategy_verifications v JOIN public.strategies s ON s.id = v.strategy_id WHERE s.user_id = u AND v.errors IS NOT NULL)
    WHEN 'E-CREDS' THEN (SELECT count(*) FROM public.strategy_verifications v JOIN public.strategies s ON s.id = v.strategy_id WHERE s.user_id = u AND v.encrypted_credentials IS NOT NULL)
    WHEN 'E-INVITES' THEN (SELECT count(*) FROM public.organization_invites WHERE email = upper(pg_temp.es_mail(u)))
    WHEN 'E-LEADS' THEN (SELECT count(*) FROM public.for_quants_leads WHERE email = upper(pg_temp.es_mail(u)))
    WHEN 'E-CHECKS' THEN (SELECT count(*) FROM public.verification_requests_legacy WHERE email = upper(pg_temp.es_mail(u)))
    WHEN 'E-MAILLOG' THEN (SELECT count(*) FROM public.notification_dispatches WHERE status = 'sent' AND (lower(metadata::text) LIKE '%' || pg_temp.es_mail(u) || '%' OR subject LIKE '%' || pg_temp.es_name(u) || '%'))
    WHEN 'E-IDENTITY' THEN (SELECT count(*) FROM auth.identities WHERE user_id = u)
    WHEN 'E-TOKENS' THEN (SELECT count(*) FROM auth.one_time_tokens WHERE user_id = u)
    WHEN 'E-FLOW' THEN (SELECT count(*) FROM auth.flow_state WHERE user_id = u)
    WHEN 'E-MFA' THEN (SELECT count(*) FROM auth.mfa_factors WHERE user_id = u)
    WHEN 'E-LOG' THEN (SELECT count(*) FROM public.audit_log WHERE user_id = u AND metadata ?| ARRAY['ip', 'user_agent'])
    WHEN 'E-ARCHIVE' THEN (SELECT count(*) FROM public.audit_log_cold WHERE user_id = u AND metadata ?| ARRAY['ip', 'user_agent'])
    WHEN 'E-CHANGE' THEN (SELECT count(*) FROM auth.users WHERE id = u AND (email_change <> '' OR phone_change <> ''))
  END
$f$;

-- One entry in the live log and the same in the archive.
CREATE FUNCTION pg_temp.es_log(p_actor uuid, p_action text, p_type text, p_id uuid, p_meta jsonb) RETURNS void
LANGUAGE sql AS $f$
  INSERT INTO public.audit_log (user_id, action, entity_type, entity_id, metadata) VALUES (p_actor, p_action, p_type, p_id, p_meta);
  INSERT INTO public.audit_log_cold (id, user_id, action, entity_type, entity_id, metadata, created_at) VALUES (gen_random_uuid(), p_actor, p_action, p_type, p_id, p_meta, now());
$f$;

-- Both logs, only this test's users: nobody else's entries are counted.
CREATE FUNCTION pg_temp.es_logs() RETURNS TABLE (user_id uuid, action text, entity_id uuid, metadata jsonb)
LANGUAGE sql AS $f$
  SELECT l.user_id, l.action, l.entity_id, l.metadata
    FROM (SELECT a.user_id, a.action, a.entity_id, a.metadata FROM public.audit_log a
          UNION ALL SELECT c.user_id, c.action, c.entity_id, c.metadata FROM public.audit_log_cold c) l
   WHERE l.user_id IN (SELECT id FROM auth.users WHERE created_at = now());
$f$;

DO $$
DECLARE
  u_gone   uuid := pg_temp.es_user();
  u_stays  uuid := pg_temp.es_user();
  u_other  uuid := pg_temp.es_user();
  u_name   uuid := pg_temp.es_user();
  s_other  uuid;
  s_gone   uuid;
  s_name   uuid;
  d_gone   uuid;
  d_other  uuid;
  v_org    uuid := gen_random_uuid();
  v_res    boolean;
  v_err    text;
  v_n      integer;
  v_m      integer;
  v_k      integer;
BEGIN
  s_other := pg_temp.es_strategy(u_other);
  INSERT INTO public.organizations (id, name, slug) VALUES (v_org, 'erase text', 'erase-text-' || v_org);
  PERFORM pg_temp.es_seed(u_gone, s_other, v_org, u_other);
  PERFORM pg_temp.es_seed(u_stays, s_other, v_org, u_other);
  SELECT id INTO s_gone FROM public.strategies WHERE user_id = u_gone;
  INSERT INTO public.contact_requests (allocator_id, strategy_id, message) VALUES (u_other, s_gone, 'words to the erased manager');
  BEGIN
    v_res := public.sanitize_user(u_gone);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE || ' ' || SQLERRM;
  END;

  -- ===== ARM E-RUN - the erasure runs with a row in every table and answers true =====
  -- RED-UNDER: answer false at the end of an erasure that ran.
  -- RED-UNDER-M: {"arm": "E-RUN", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  RETURN TRUE;\n", "replace": "  RETURN FALSE;\n", "occurrences": 1}]}
  IF v_err IS NOT NULL OR v_res IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED (E-RUN): sanitize_user answered % (expected true), error %', v_res, COALESCE(v_err, 'none');
  END IF;

  -- ===== ARM E-INTRO - an erasure covers the subject's text on their own intro requests =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-INTRO", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  -- The manager is the counterparty, so the row stays with its strategy, status and dates.\n  UPDATE contact_requests SET\n    message            = NULL,\n    admin_note         = NULL,\n    founder_notes      = NULL,\n    allocation_amount  = NULL,\n    partner_tag        = NULL,\n    mandate_context    = NULL,\n    portfolio_snapshot = NULL\n  WHERE allocator_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-INTRO', u_gone) <> 0 OR pg_temp.es_left('E-INTRO', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-INTRO): after an erasure % rows still hold the subject''s text on their own intro requests (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-INTRO', u_gone), pg_temp.es_left('E-INTRO', u_stays);
  END IF;

  -- ===== ARM E-OUTCOME - an erasure covers their recorded outcomes =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-OUTCOME", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  -- Their own record of what they did with a suggestion.\n  DELETE FROM bridge_outcomes WHERE allocator_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-OUTCOME', u_gone) <> 0 OR pg_temp.es_left('E-OUTCOME', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-OUTCOME): after an erasure % rows still hold their recorded outcomes (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-OUTCOME', u_gone), pg_temp.es_left('E-OUTCOME', u_stays);
  END IF;

  -- ===== ARM E-DECISION - an erasure covers the founder's note about them on a match decision =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-DECISION", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE match_decisions SET founder_note = NULL\n   WHERE allocator_id = p_user_id AND founder_note IS NOT NULL;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-DECISION', u_gone) <> 0 OR pg_temp.es_left('E-DECISION', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-DECISION): after an erasure % rows still hold the founder''s note about them on a match decision (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-DECISION', u_gone), pg_temp.es_left('E-DECISION', u_stays);
  END IF;

  -- ===== ARM E-IDEMPOTENCY - an erasure covers stored answers to their scenario commits =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-IDEMPOTENCY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM scenario_commit_idempotency WHERE allocator_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-IDEMPOTENCY', u_gone) <> 0 OR pg_temp.es_left('E-IDEMPOTENCY', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-IDEMPOTENCY): after an erasure % rows still hold stored answers to their scenario commits (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-IDEMPOTENCY', u_gone), pg_temp.es_left('E-IDEMPOTENCY', u_stays);
  END IF;

  -- ===== ARM E-POSITION - an erasure covers their portfolio positions =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-POSITION", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  -- Deleted, so the daily sync has no portfolio left to compute figures for.\n  DELETE FROM portfolio_strategies WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-POSITION', u_gone) <> 0 OR pg_temp.es_left('E-POSITION', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-POSITION): after an erasure % rows still hold their portfolio positions (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-POSITION', u_gone), pg_temp.es_left('E-POSITION', u_stays);
  END IF;

  -- ===== ARM E-EVENT - an erasure covers the notes on their allocation events =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-EVENT", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE allocation_events SET notes = NULL\n   WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id) AND notes IS NOT NULL;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-EVENT', u_gone) <> 0 OR pg_temp.es_left('E-EVENT', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-EVENT): after an erasure % rows still hold the notes on their allocation events (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-EVENT', u_gone), pg_temp.es_left('E-EVENT', u_stays);
  END IF;

  -- ===== ARM E-ALERTS - an erasure covers the alerts of their portfolios =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-ALERTS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM portfolio_alerts WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-ALERTS', u_gone) <> 0 OR pg_temp.es_left('E-ALERTS', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-ALERTS): after an erasure % rows still hold the alerts of their portfolios (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-ALERTS', u_gone), pg_temp.es_left('E-ALERTS', u_stays);
  END IF;

  -- ===== ARM E-ANALYTICS - an erasure covers the derived figures of their portfolios =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-ANALYTICS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM portfolio_analytics WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-ANALYTICS', u_gone) <> 0 OR pg_temp.es_left('E-ANALYTICS', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-ANALYTICS): after an erasure % rows still hold the derived figures of their portfolios (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-ANALYTICS', u_gone), pg_temp.es_left('E-ANALYTICS', u_stays);
  END IF;

  -- ===== ARM E-DOCS - an erasure covers documents they uploaded or that belong to their portfolios =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-DOCS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM relationship_documents\n   WHERE uploaded_by = p_user_id OR portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-DOCS', u_gone) <> 0 OR pg_temp.es_left('E-DOCS', u_stays) <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (E-DOCS): after an erasure % rows still hold documents they uploaded or that belong to their portfolios (expected 0), and % of another user''s (expected 2)', pg_temp.es_left('E-DOCS', u_gone), pg_temp.es_left('E-DOCS', u_stays);
  END IF;

  -- ===== ARM E-FUNDING - an erasure covers the exchange's own record behind a funding fee =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-FUNDING", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE funding_fees SET raw_data = NULL\n   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND raw_data IS NOT NULL;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-FUNDING', u_gone) <> 0 OR pg_temp.es_left('E-FUNDING', u_stays) <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (E-FUNDING): after an erasure % rows still hold the exchange''s own record behind a funding fee (expected 0), and % of another user''s (expected 2)', pg_temp.es_left('E-FUNDING', u_gone), pg_temp.es_left('E-FUNDING', u_stays);
  END IF;

  -- ===== ARM E-RECON - an erasure covers the fill details in their reconciliation reports =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-RECON", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE reconciliation_reports SET discrepancies = '[]'::jsonb\n   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND discrepancies <> '[]'::jsonb;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-RECON', u_gone) <> 0 OR pg_temp.es_left('E-RECON', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-RECON): after an erasure % rows still hold the fill details in their reconciliation reports (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-RECON', u_gone), pg_temp.es_left('E-RECON', u_stays);
  END IF;

  -- ===== ARM E-JOBS - an erasure covers the error text of their jobs =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-JOBS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE compute_jobs SET last_error = NULL\n   WHERE last_error IS NOT NULL\n     AND (allocator_id = p_user_id\n          OR strategy_id  IN (SELECT id FROM strategies WHERE user_id = p_user_id)\n          OR portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id));\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-JOBS', u_gone) <> 0 OR pg_temp.es_left('E-JOBS', u_stays) <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED (E-JOBS): after an erasure % rows still hold the error text of their jobs (expected 0), and % of another user''s (expected 3)', pg_temp.es_left('E-JOBS', u_gone), pg_temp.es_left('E-JOBS', u_stays);
  END IF;

  -- ===== ARM E-VERIFY - an erasure covers the error text of their verifications =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-VERIFY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE strategy_verifications SET errors = NULL\n   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND errors IS NOT NULL;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-VERIFY', u_gone) <> 0 OR pg_temp.es_left('E-VERIFY', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-VERIFY): after an erasure % rows still hold the error text of their verifications (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-VERIFY', u_gone), pg_temp.es_left('E-VERIFY', u_stays);
  END IF;

  -- ===== ARM E-CREDS - an erasure covers a credential copy stored on their verifications =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-CREDS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  -- Also cleared when a strategy stops using a key; this reaches a copy whose strategy no key feeds any more.\n  UPDATE strategy_verifications SET encrypted_credentials = NULL\n   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND encrypted_credentials IS NOT NULL;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-CREDS', u_gone) <> 0 OR pg_temp.es_left('E-CREDS', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-CREDS): after an erasure % rows still hold a credential copy stored on their verifications (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-CREDS', u_gone), pg_temp.es_left('E-CREDS', u_stays);
  END IF;

  -- ===== ARM E-INVITES - an erasure covers an invite sent to their address =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-INVITES", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "    DELETE FROM organization_invites WHERE LOWER(email) = LOWER(v_target_email);\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-INVITES', u_gone) <> 0 OR pg_temp.es_left('E-INVITES', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-INVITES): after an erasure % rows still hold an invite sent to their address (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-INVITES', u_gone), pg_temp.es_left('E-INVITES', u_stays);
  END IF;

  -- ===== ARM E-LEADS - an erasure covers a contact form sent with their address =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-LEADS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "    DELETE FROM for_quants_leads WHERE LOWER(email) = LOWER(v_target_email);\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-LEADS', u_gone) <> 0 OR pg_temp.es_left('E-LEADS', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-LEADS): after an erasure % rows still hold a contact form sent with their address (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-LEADS', u_gone), pg_temp.es_left('E-LEADS', u_stays);
  END IF;

  -- ===== ARM E-CHECKS - an erasure covers old key checks under their address, whatever its case =====
  -- RED-UNDER: match the address of a key check with its case in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-CHECKS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "verification_requests_legacy WHERE LOWER(email) = LOWER(v_target_email)", "replace": "verification_requests_legacy WHERE email = v_target_email", "occurrences": 1}]}
  IF pg_temp.es_left('E-CHECKS', u_gone) <> 0 OR pg_temp.es_left('E-CHECKS', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-CHECKS): after an erasure % rows still hold an old key check under their address (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-CHECKS', u_gone), pg_temp.es_left('E-CHECKS', u_stays);
  END IF;

  -- ===== ARM E-MAILLOG - an erasure covers their address or name in the log of an email sent to someone else =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-MAILLOG", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "    -- The address matches as a whole cc value, alone or in a list. A name matches only in the two emails whose subject carries one. A\n    -- founder alert names nobody, and its subject and metadata drive its re-send.\n    UPDATE notification_dispatches SET subject = NULL, metadata = NULL, error = NULL\n     WHERE notification_type <> 'founder_alert'\n       AND (position('\"' || LOWER(v_target_email) || '\"' IN LOWER((metadata->'cc')::text)) > 0\n            OR (notification_type IN ('allocator_admin_intro', 'manager_admin_intro')\n                AND (starts_with(subject, 'Introduction: ' || v_target_name || ' — ')\n                     OR starts_with(subject, 'Allocator introduction: ' || v_target_name || ' → '))));\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-MAILLOG', u_gone) <> 0 OR pg_temp.es_left('E-MAILLOG', u_stays) <> 4 THEN
    RAISE EXCEPTION 'TEST FAILED (E-MAILLOG): after an erasure % rows still hold their address or name in the log of an email sent to someone else (expected 0), and % of another user''s (expected 4)', pg_temp.es_left('E-MAILLOG', u_gone), pg_temp.es_left('E-MAILLOG', u_stays);
  END IF;

  -- ===== ARM E-IDENTITY - an erasure covers the sign-in identity, which holds the address =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-IDENTITY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM auth.identities WHERE user_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-IDENTITY', u_gone) <> 0 OR pg_temp.es_left('E-IDENTITY', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-IDENTITY): after an erasure % rows still hold the sign-in identity, which holds the address (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-IDENTITY', u_gone), pg_temp.es_left('E-IDENTITY', u_stays);
  END IF;

  -- ===== ARM E-TOKENS - an erasure covers a one-time token, which names the address =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-TOKENS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM auth.one_time_tokens WHERE user_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-TOKENS', u_gone) <> 0 OR pg_temp.es_left('E-TOKENS', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-TOKENS): after an erasure % rows still hold a one-time token, which names the address (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-TOKENS', u_gone), pg_temp.es_left('E-TOKENS', u_stays);
  END IF;

  -- ===== ARM E-FLOW - an erasure covers an unfinished sign-in, which can hold provider tokens =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-FLOW", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM auth.flow_state WHERE user_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-FLOW', u_gone) <> 0 OR pg_temp.es_left('E-FLOW', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-FLOW): after an erasure % rows still hold an unfinished sign-in, which can hold provider tokens (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-FLOW', u_gone), pg_temp.es_left('E-FLOW', u_stays);
  END IF;

  -- ===== ARM E-MFA - an erasure covers a second factor, which can hold a phone number =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-MFA", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  DELETE FROM auth.mfa_factors WHERE user_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-MFA', u_gone) <> 0 OR pg_temp.es_left('E-MFA', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-MFA): after an erasure % rows still hold a second factor, which can hold a phone number (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-MFA', u_gone), pg_temp.es_left('E-MFA', u_stays);
  END IF;

  -- ===== ARM E-CHANGE - an erasure covers a pending address or phone change =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-CHANGE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE auth.users SET email_change = '', phone_change = ''\n   WHERE id = p_user_id AND (email_change <> '' OR phone_change <> '');\n", "replace": "", "occurrences": 1}]}
  IF pg_temp.es_left('E-CHANGE', u_gone) <> 0 OR pg_temp.es_left('E-CHANGE', u_stays) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-CHANGE): after an erasure % rows still hold a pending address or phone change (expected 0), and % of another user''s (expected 1)', pg_temp.es_left('E-CHANGE', u_gone), pg_temp.es_left('E-CHANGE', u_stays);
  END IF;

  -- ===== ARM E-LOG - an erasure covers the IP address and browser in the activity log, and the entry stays =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-LOG", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE audit_log SET metadata = metadata - 'ip' - 'user_agent'\n   WHERE user_id = p_user_id AND jsonb_typeof(metadata) = 'object' AND metadata ?| ARRAY['ip', 'user_agent'];\n", "replace": "", "occurrences": 1}]}
  SELECT count(*) INTO v_n FROM public.audit_log WHERE user_id = u_gone AND action = 'erase-text' AND metadata = '{"partial":false}';
  IF pg_temp.es_left('E-LOG', u_gone) <> 0 OR pg_temp.es_left('E-LOG', u_stays) <> 1 OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-LOG): after an erasure % entries in the activity log still hold an IP address or browser (expected 0), % of another user''s (expected 1), and % entries stayed with the rest of their details (expected 1)', pg_temp.es_left('E-LOG', u_gone), pg_temp.es_left('E-LOG', u_stays), v_n;
  END IF;

  -- ===== ARM E-ARCHIVE - an erasure covers the IP address and browser in the log archive, and the entry stays =====
  -- RED-UNDER: remove that statement from sanitize_user in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-ARCHIVE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  UPDATE audit_log_cold SET metadata = metadata - 'ip' - 'user_agent'\n   WHERE user_id = p_user_id AND jsonb_typeof(metadata) = 'object' AND metadata ?| ARRAY['ip', 'user_agent'];\n", "replace": "", "occurrences": 1}]}
  SELECT count(*) INTO v_n FROM public.audit_log_cold WHERE user_id = u_gone AND action = 'erase-text' AND metadata = '{"partial":false}';
  IF pg_temp.es_left('E-ARCHIVE', u_gone) <> 0 OR pg_temp.es_left('E-ARCHIVE', u_stays) <> 1 OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E-ARCHIVE): after an erasure % entries in the log archive still hold an IP address or browser (expected 0), % of another user''s (expected 1), and % entries stayed with the rest of their details (expected 1)', pg_temp.es_left('E-ARCHIVE', u_gone), pg_temp.es_left('E-ARCHIVE', u_stays), v_n;
  END IF;

  -- ===== ARM E-KEEP - the request row stays, and another person's words stay =====
  -- RED-UNDER: also blank the requests sent to the erased user's strategies.
  -- RED-UNDER-M: {"arm": "E-KEEP", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "    portfolio_snapshot = NULL\n  WHERE allocator_id = p_user_id;", "replace": "    portfolio_snapshot = NULL\n  WHERE allocator_id = p_user_id\n     OR strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id);", "occurrences": 1}]}
  SELECT count(*) INTO v_n FROM public.contact_requests WHERE allocator_id = u_gone AND strategy_id = s_other AND status = 'pending';
  SELECT count(*) INTO v_m FROM public.contact_requests WHERE strategy_id = s_gone AND message = 'words to the erased manager';
  SELECT count(*) INTO v_k FROM public.notification_dispatches WHERE status = 'queued' AND subject IS NOT NULL AND metadata IS NOT NULL
     AND (metadata::text LIKE '%' || pg_temp.es_mail(u_gone) || '%' OR subject LIKE '%' || pg_temp.es_name(u_gone) || '%');
  IF v_n <> 1 OR v_m <> 1 OR v_k <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED (E-KEEP): the erased user''s request row or its status was lost (% kept, expected 1), or a request sent to their strategy lost its message (% kept, expected 1), or an email log row that is not about them lost its text (% kept, expected 3)', v_n, v_m, v_k;
  END IF;

  -- ===== ARM E-REPEAT - a second call removes what was written after the first =====
  -- RED-UNDER: leave the function before the block when the account is already erased.
  -- RED-UNDER-M: {"arm": "E-REPEAT", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  -- Phase 305: personal text, raw payloads", "replace": "  IF v_already_sanitized THEN RETURN FALSE; END IF;\n  -- Phase 305: personal text, raw payloads", "occurrences": 1}]}
  UPDATE public.contact_requests SET message = 'later words' WHERE allocator_id = u_gone;
  INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
  VALUES (u_gone::text, u_gone, jsonb_build_object('sub', u_gone), 'email', now(), now());
  SELECT count(*) INTO v_n FROM public.contact_requests WHERE allocator_id = u_gone AND message = 'later words';
  UPDATE public.strategy_verifications SET encrypted_credentials = '{"stand_in":true}' WHERE strategy_id = s_gone;
  v_res := public.sanitize_user(u_gone);
  v_m := pg_temp.es_left('E-INTRO', u_gone) + pg_temp.es_left('E-CREDS', u_gone) + pg_temp.es_left('E-IDENTITY', u_gone);
  IF v_n <> 1 OR v_res IS NOT FALSE OR v_m <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E-REPEAT): with % request text written after the erasure (expected 1), % rows survived a second call (expected 0), which answered % (expected false)', v_n, v_m, v_res;
  END IF;

  -- ===== ARM E-FILL - a repeat call empties a funding row that holds a copy of a fill =====
  -- A funding row can hold the copy of a whole deleted fill in raw_data under stored_as_fill. E-FUNDING
  -- seeds one for the first call; here it is written back after the erasure. The funding row itself stays.
  -- RED-UNDER: skip the funding statement when the account is already erased.
  -- RED-UNDER-M: {"arm": "E-FILL", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "AND raw_data IS NOT NULL;", "replace": "AND raw_data IS NOT NULL AND NOT v_already_sanitized;", "occurrences": 1}]}
  UPDATE public.funding_fees SET raw_data = '{"stored_as_fill":{"exchange_order_id":"1"},"other":1}' WHERE strategy_id = s_gone;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_res := public.sanitize_user(u_gone);
  SELECT count(*) INTO v_m FROM public.funding_fees WHERE strategy_id = s_gone AND raw_data IS NULL;
  IF v_n <> 2 OR v_m <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (E-FILL): of % funding rows given a fill copy after the erasure (expected 2), % were kept and emptied by a repeat call (expected 2)', v_n, v_m;
  END IF;

  -- ===== ARM E-BARE - a log entry whose details are a bare value does not stop an erasure =====
  -- RED-UNDER: remove the type check from both log statements in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-BARE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "AND jsonb_typeof(metadata) = 'object' ", "replace": "", "occurrences": 2}]}
  INSERT INTO public.audit_log (user_id, action, entity_type, entity_id, metadata) VALUES (u_gone, 'erase-text-bare', 'user', u_gone, '"ip"');
  INSERT INTO public.audit_log_cold (id, user_id, action, entity_type, entity_id, metadata, created_at) VALUES (gen_random_uuid(), u_gone, 'erase-text-bare', 'user', u_gone, '"ip"', now());
  v_err := NULL;
  BEGIN
    v_res := public.sanitize_user(u_gone);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE || ' ' || SQLERRM;
  END;
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E-BARE): a log entry whose details are a bare value stopped the erasure: %', v_err;
  END IF;

  -- ===== ARM E-LATER - a second call removes what the person's own access token wrote after the first =====
  -- RED-UNDER: leave the function before the per-table statements when the account is already erased.
  -- RED-UNDER-M: {"arm": "E-LATER", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  SELECT email, display_name INTO v_target_email, v_target_name FROM profiles WHERE id = p_user_id;\n", "replace": "  IF v_already_sanitized THEN RETURN FALSE; END IF;\n  SELECT email, display_name INTO v_target_email, v_target_name FROM profiles WHERE id = p_user_id;\n", "occurrences": 1}]}
  UPDATE public.profiles SET bio = 'later words' WHERE id = u_gone;
  UPDATE public.strategies SET description = 'later words' WHERE id = s_gone;
  UPDATE public.portfolios SET description = 'later words' WHERE user_id = u_gone;
  INSERT INTO public.user_notes (user_id, content, scope_kind, scope_ref) VALUES (u_gone, 'later words', 'dashboard', 'allocations');
  INSERT INTO public.allocator_preferences (user_id) VALUES (u_gone);
  INSERT INTO public.user_favorites (user_id, strategy_id) VALUES (u_gone, s_other);
  v_res := public.sanitize_user(u_gone);
  SELECT (SELECT count(*) FROM public.profiles WHERE id = u_gone AND bio IS NOT NULL)
       + (SELECT count(*) FROM public.strategies WHERE id = s_gone AND description IS NOT NULL)
       + (SELECT count(*) FROM public.portfolios WHERE user_id = u_gone AND description IS NOT NULL)
       + (SELECT count(*) FROM public.user_notes WHERE user_id = u_gone)
       + (SELECT count(*) FROM public.allocator_preferences WHERE user_id = u_gone)
       + (SELECT count(*) FROM public.user_favorites WHERE user_id = u_gone) INTO v_n;
  IF v_res IS NOT FALSE OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E-LATER): a second call answered % (expected false) and left % of the 6 rows written after the erasure (expected 0)', v_res, v_n;
  END IF;

  -- ===== ARM E-NAME - a live account is erased whatever its name =====
  -- A signup can carry any display name. The erasure's own ban says that an account was erased, a name does not.
  -- RED-UNDER: take the display name as the sign of an earlier erasure in migration 20261224058000.
  -- RED-UNDER-M: {"arm": "E-NAME", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql", "find": "  SELECT (u.banned_until IS NOT DISTINCT FROM '9999-12-31 00:00:00+00'::timestamptz) INTO v_already_sanitized\n  FROM profiles p LEFT JOIN auth.users u ON u.id = p.id WHERE p.id = p_user_id;\n", "replace": "  SELECT (display_name = '[deleted]') INTO v_already_sanitized\n  FROM profiles WHERE id = p_user_id;\n", "occurrences": 1}]}
  UPDATE public.profiles SET display_name = '[deleted]' WHERE id = u_name;
  s_name := pg_temp.es_strategy(u_name);
  UPDATE public.strategies SET name = '[deleted strategy]', public_contact_email = 'words' WHERE id = s_name;
  INSERT INTO public.portfolios (user_id, name, description) VALUES (u_name, '[deleted portfolio]', 'words');
  v_res := public.sanitize_user(u_name);
  SELECT (SELECT count(*) FROM public.profiles WHERE id = u_name AND email IS NOT NULL)
       + (SELECT count(*) FROM public.strategies WHERE id = s_name AND public_contact_email IS NOT NULL)
       + (SELECT count(*) FROM public.portfolios WHERE user_id = u_name AND description IS NOT NULL)
       + (SELECT count(*) FROM auth.users WHERE id = u_name AND (email IS NOT NULL OR banned_until IS NULL)) INTO v_n;
  IF v_res IS NOT TRUE OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E-NAME): the erasure of a live account named [deleted] answered % (expected true) and left % rows as they were (expected 0)', v_res, v_n;
  END IF;

  -- ===== Phase 305, migration 20261224058800: the personal details in the activity log ==================
  -- u_other plays the admin. Every entry is written to the live log and to the archive.
  INSERT INTO public.data_deletion_requests (user_id, rejected_at, rejection_reason) VALUES (u_gone, now(), 'words') RETURNING id INTO d_gone;
  INSERT INTO public.data_deletion_requests (user_id, rejected_at, rejection_reason) VALUES (u_other, now(), 'words') RETURNING id INTO d_other;
  PERFORM pg_temp.es_log(u_gone, 'strategy.rename', 'strategy', s_gone, '{"name":"words","kept":1}');
  PERFORM pg_temp.es_log(u_gone, 'allocation.update', 'portfolio_strategy', s_other, '{"alias":"words","kept":1}');
  PERFORM pg_temp.es_log(u_gone, 'admin.access.denied', 'user', u_gone, '{"email":"words","ip":"192.0.2.1","kept":1}');
  PERFORM pg_temp.es_log(u_other, 'strategy.reject', 'strategy', s_gone, '{"review_note":"words","kept":1}');
  PERFORM pg_temp.es_log(u_other, 'deletion.request.reject', 'data_deletion_request', d_gone, '{"reason":"words","kept":1}');
  -- These stay as they are: they concern somebody else, although the erased person wrote two of them.
  PERFORM pg_temp.es_log(u_gone, 'strategy.reject', 'strategy', s_other, '{"review_note":"words","other":1}');
  PERFORM pg_temp.es_log(u_gone, 'deletion.request.reject', 'data_deletion_request', d_other, '{"reason":"words","other":1}');
  PERFORM pg_temp.es_log(u_other, 'strategy.rename', 'strategy', s_other, '{"name":"words","other":1}');

  -- ===== ARM L-LIVE - an account that is not erased is refused =====
  -- RED-UNDER: remove the check for the erasure's ban in migration 20261224058800.
  -- RED-UNDER-M: {"arm": "L-LIVE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058800_clear_erased_log_details.sql", "find": "  IF NOT EXISTS (SELECT 1 FROM auth.users\n                  WHERE id = p_user_id AND banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN", "replace": "  IF false THEN", "occurrences": 1}]}
  v_err := NULL;
  BEGIN
    PERFORM public.clear_erased_log_details(u_other);
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    v_err := SQLSTATE;
  END;
  IF v_err IS DISTINCT FROM '55000' THEN
    RAISE EXCEPTION 'TEST FAILED (L-LIVE): the log details of an account that is not erased were cleared (error %, expected 55000)', COALESCE(v_err, 'none');
  END IF;

  -- ===== ARM L-BARE - an entry whose details are a bare value stops nothing =====
  -- RED-UNDER: remove the type check from every statement in migration 20261224058800.
  -- RED-UNDER-M: {"arm": "L-BARE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058800_clear_erased_log_details.sql", "find": "jsonb_typeof(metadata) = 'object'", "replace": "true", "occurrences": 6}]}
  PERFORM pg_temp.es_log(u_gone, 'bare', 'user', u_gone, '"email"');
  PERFORM pg_temp.es_log(u_other, 'bare', 'strategy', s_gone, '"review_note"');
  PERFORM pg_temp.es_log(u_other, 'bare', 'data_deletion_request', d_gone, '"reason"');
  v_err := NULL;
  BEGIN
    PERFORM public.clear_erased_log_details(u_gone);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE || ' ' || SQLERRM;
  END;
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (L-BARE): clearing the log details stopped: %', v_err;
  END IF;

  -- ===== ARM L-OWN - names, address and request details leave the person's own entries =====
  -- RED-UNDER: remove only the browser from the person's own entries in migration 20261224058800.
  -- RED-UNDER-M: {"arm": "L-OWN", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058800_clear_erased_log_details.sql", "find": "metadata - ARRAY['name', 'alias', 'email', 'admin_email', 'matched_user_email', 'ip', 'user_agent']", "replace": "metadata - ARRAY['user_agent']", "occurrences": 2}]}
  SELECT count(*) INTO v_n FROM pg_temp.es_logs() WHERE action IN ('strategy.rename', 'allocation.update', 'admin.access.denied') AND user_id = u_gone AND metadata = '{"kept":1}';
  IF v_n <> 6 THEN
    RAISE EXCEPTION 'TEST FAILED (L-OWN): % of the 6 own entries (three in each log) stayed with only the rest of their details', v_n;
  END IF;

  -- ===== ARM L-NOTE - a review note about their strategy goes, whoever wrote it =====
  -- RED-UNDER: keep the review note in migration 20261224058800.
  -- RED-UNDER-M: {"arm": "L-NOTE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058800_clear_erased_log_details.sql", "find": "metadata - 'review_note'", "replace": "metadata", "occurrences": 2}]}
  SELECT count(*) INTO v_n FROM pg_temp.es_logs() WHERE action = 'strategy.reject' AND entity_id = s_gone AND metadata = '{"kept":1}';
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (L-NOTE): % of the 2 entries about their strategy (one in each log) stayed without the review note', v_n;
  END IF;

  -- ===== ARM L-REASON - the reason for refusing their erasure request goes =====
  -- RED-UNDER: keep the reason in migration 20261224058800.
  -- RED-UNDER-M: {"arm": "L-REASON", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058800_clear_erased_log_details.sql", "find": "metadata - 'reason'", "replace": "metadata", "occurrences": 2}]}
  SELECT count(*) INTO v_n FROM pg_temp.es_logs() WHERE action = 'deletion.request.reject' AND entity_id = d_gone AND metadata = '{"kept":1}';
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (L-REASON): % of the 2 entries about their request (one in each log) stayed without the reason', v_n;
  END IF;

  -- ===== ARM L-REQUEST - the reason leaves their request row too, and the row stays =====
  -- RED-UNDER: remove that statement in migration 20261224058800.
  -- RED-UNDER-M: {"arm": "L-REQUEST", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058800_clear_erased_log_details.sql", "find": "  UPDATE data_deletion_requests SET rejection_reason = NULL\n   WHERE user_id = p_user_id AND rejection_reason IS NOT NULL;\n", "replace": "", "occurrences": 1}]}
  SELECT count(*) INTO v_n FROM public.data_deletion_requests WHERE id = d_gone AND rejection_reason IS NULL AND rejected_at IS NOT NULL;
  SELECT count(*) INTO v_m FROM public.data_deletion_requests WHERE id = d_other AND rejection_reason = 'words';
  IF v_n <> 1 OR v_m <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (L-REQUEST): % refused request of the erased person stayed without its reason (expected 1), and % of another person kept it (expected 1)', v_n, v_m;
  END IF;

  -- ===== ARM L-OTHERS - entries about somebody else's strategy or request keep their text =====
  -- RED-UNDER: clear the review note on every strategy in migration 20261224058800.
  -- RED-UNDER-M: {"arm": "L-OTHERS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058800_clear_erased_log_details.sql", "find": " AND entity_id IN (SELECT id FROM strategies WHERE user_id = p_user_id)", "replace": "", "occurrences": 2}]}
  SELECT count(*) INTO v_n FROM pg_temp.es_logs() WHERE metadata ->> 'other' = '1' AND metadata ?| ARRAY['review_note', 'reason', 'name'];
  IF v_n <> 6 THEN
    RAISE EXCEPTION 'TEST FAILED (L-OTHERS): % of the 6 entries about somebody else (three in each log) kept their text', v_n;
  END IF;

  -- ===== ARM L-ACL - only the service role may call it =====
  -- RED-UNDER: let a signed-in user call the function.
  -- RED-UNDER-M: {"arm": "L-ACL", "apply": [{"kind": "sql", "stmt": "GRANT EXECUTE ON FUNCTION public.clear_erased_log_details(uuid) TO authenticated"}]}
  IF has_function_privilege('authenticated', 'public.clear_erased_log_details(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.clear_erased_log_details(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.clear_erased_log_details(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (L-ACL): clear_erased_log_details is not callable by the service role alone';
  END IF;

  RAISE NOTICE 'ALL 40 ARMS EXECUTED (E-RUN, E-INTRO, E-OUTCOME, E-DECISION, E-IDEMPOTENCY, E-POSITION, E-EVENT, E-ALERTS, E-ANALYTICS, E-DOCS, E-FUNDING, E-RECON, E-JOBS, E-VERIFY, E-CREDS, E-INVITES, E-LEADS, E-CHECKS, E-MAILLOG, E-IDENTITY, E-TOKENS, E-FLOW, E-MFA, E-CHANGE, E-LOG, E-ARCHIVE, E-KEEP, E-REPEAT, E-FILL, E-BARE, E-LATER, E-NAME, L-LIVE, L-BARE, L-OWN, L-NOTE, L-REASON, L-REQUEST, L-OTHERS, L-ACL)';
END $$;

ROLLBACK;
