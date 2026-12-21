-- Test: api_keys.exchange is NOT writable by the row's own owner.
--
-- Phase 153.2 code review CR-01. Guards migration
-- 20260810120000_lock_api_keys_exchange_column.sql.
--
-- Background
-- ----------
-- `api_keys` is exposed to PostgREST. `api_keys_owner` (20260405061912) is a
-- `FOR ALL` policy that constrains the ROW (user_id = auth.uid()), not the
-- COLUMNS, and migration 027 (20260410225608) revoked/re-granted SELECT only —
-- so the inherited `GRANT ALL ON api_keys TO anon, authenticated` left UPDATE
-- intact. `finalize-wizard` reads this column to decide whether to run the
-- submit-time scope-broadening probe (the ASVS V4 defence against a key
-- broadened to trade/withdraw between Connect and Submit) and to stamp
-- `strategies.asset_class` (√365 crypto vs √252 traditional). A key owner could
-- therefore PATCH their own row to a probe-exempt venue, submit with the probe
-- skipped, and PATCH it back.
--
-- Asserted invariants
-- -------------------
--   1. POSITIVE (always active): acting as `authenticated` with the row owner's
--      forged JWT, the owner can still SELECT their own key's `exchange`. This
--      is the anti-vacuity control — without it, assertion 2 would "pass" for a
--      session that simply could not see the row at all.
--   2. NEGATIVE (gated on the fix being present): the same session cannot
--      change `exchange`. Asserted TWO ways, because "an error was raised" is
--      the weaker claim: the statement must be REFUSED, and the stored value
--      read back by the owner must be UNCHANGED.
--   3. NEGATIVE (gated): the same session cannot change any other column
--      either. The migration re-grants NOTHING, because the 2026-08-10 call-site
--      audit found zero user-scoped UPDATEs on this table. If a legitimate
--      user-editable column is ever introduced, this row is the one that must
--      be revisited deliberately — with a column GRANT in a migration, not by
--      deleting the assertion.
--   4. NEGATIVE (since Phase 294, migration 20261221120000): the owner can NOT
--      DELETE their own key row. This arm was POSITIVE until then ("the owner can
--      still DELETE their own key; DELETE is a live client path"), because no
--      browser code deleted api_keys yet the grant stood. Phase 294 made a delete
--      a TOMBSTONE written by `delete_allocator_api_key` and refused for a key that
--      feeds a strategy, so a direct `DELETE /rest/v1/api_keys` would skip both and
--      cascade the key's history: migration 20261221120000 revokes DELETE from
--      anon and authenticated. The arm now asserts the refusal (SQLSTATE 42501,
--      a TABLE-permission denial, not an RLS filter) and that the row survives.
--   5. THE ROUND TRIP (Phase 153.6 / D-05, gated on 20260811210000). Assertions
--      2-4 together showed that the in-place rewrite is refused while DELETE and
--      INSERT both survive — which is precisely the shape of the bypass 2 was
--      meant to close: DELETE the row, re-INSERT it under a forged venue. (Since
--      Phase 294 the client DELETE half is itself refused, see 4; this assertion
--      still drives the re-INSERT half, with the row removed by the privileged
--      role so the re-INSERT has a free primary key.) This
--      assertion drives that round trip and asserts the outcome that makes it
--      harmless: the re-INSERT SUCCEEDS (D-02/D-03 — the client INSERT path
--      stays open on purpose) AND the stored `attested_venue` reads back NULL,
--      because the BEFORE INSERT trigger scrubbed the client's value. It is
--      preceded by a privileged-path positive control, without which "the value
--      was scrubbed" would be indistinguishable from "the column never stores
--      anything".
--
--   5d-5h. THE SECOND DOOR (Phase 153.6 code review CR-01; door SHUT by Phase
--      156 Migration B, 20260814120000). Assertions 2-5c all exercise the CLIENT
--      INSERT path. The other writer is the wizard RPC itself — SECURITY
--      DEFINER, reachable directly over PostgREST — and it does NOT validate the
--      venue it is handed.
--
--      ⚠️ 5d FLIPPED POLARITY IN PHASE 156, AND A READER WHO MISSES THAT WILL
--      MISREAD THE WHOLE BLOCK. Before 20260814120000, `authenticated` held
--      EXECUTE and 5d asserted the call SUCCEEDS, because it did; the only
--      guarantee available was that the forgery could not be SELECTIVE.
--      20260814120000 withdrew that EXECUTE and narrowed both bodies to a
--      service_role-only gate, so 5d now asserts the call is REFUSED — three
--      ways, because each alone is weaker: the privilege is gone (asserted in
--      both directions, since "authenticated cannot call it" also reads true of
--      a function that was DROPPED), the refusal carries SQLSTATE 42501, and the
--      api_keys row count is unchanged.
--
--      5d+ and 5g are the anti-vacuity positives: the SAME calls made
--      service-role-shaped must SUCCEED and store attested_venue = exchange, so
--      "refused" can never quietly mean CONNECT-A-KEY IS BROKEN.
--      5f/5g are the composite twin, `add_wizard_composite_key`, which had NO
--      assertion anywhere in this repository until Phase 156. The two RPCs are
--      ONE CONTRACT WITH TWO ENTRY POINTS; 153.6 exists because a fix landed on
--      one of them and not the other.
--      5e asserts the exchange/attested_venue coupling is a CHECK constraint
--      rather than a property of today's two function bodies, because "the
--      current writers happen to agree" is the shape of claim this phase exists
--      to stop shipping as a control.
--      5h asserts the ACL CLASS — neither `authenticated` nor `anon` holds
--      EXECUTE on EITHER signature, and `service_role` holds it on both. It
--      exists because the REVOKE is ONE-SHOT: Supabase's pg_default_acl
--      re-grants `anon` and `authenticated` on any DROP + CREATE of a public
--      function owned by `postgres`, and a migration post-verify cannot guard
--      that (it runs once, at apply, on a migration already shipped). ⛔ 5h is
--      armed from pg_get_functiondef, NOT from a comment marker, because a
--      marker-armed assertion can be disarmed by editing prose.
--
--      ⛔ WHAT IS STILL NOT CLAIMED: not "the venue cannot be forged". Any
--      server route holding a service-role client can still pass any value —
--      the standing service_role trust boundary (ADR-0001/ADR-0003). The
--      guarantee is "the venue THIS SERVER OBSERVED a successful read-only
--      authentication at". The stronger reading would license removing the
--      probe gate.
--
--      ⚠️ WHAT THIS FILE CANNOT PROVE (D-05's honest limit). SQL can assert that
--      the probe's INPUT is unforgeable. It cannot invoke the probe, so it
--      cannot assert the probe's OUTCOME — that a row with exchange='mt5' and a
--      NULL/foreign attested_venue is actually PROBED. That half lives in
--      src/app/api/strategies/finalize-wizard/route.test.ts. NEITHER HALF ALONE
--      DISCHARGES D-05; a reviewer who sees only one of them is looking at half
--      a guard.
--
-- Test DB lag: the shared test DB tracks prod but lags main, so on a PR branch
-- the migration may not be applied yet (the exploit is still live there). The
-- negative assertions are therefore gated on the fix being present, and the
-- CHOICE OF GATE is load-bearing — it was measured, not assumed:
--
--   * NOT a column-privilege bit. test_profiles_privileged_columns_locked.sql
--     records why: `authenticated` holds a table-level UPDATE grant, so a
--     per-column privilege bit does not flip until the table REVOKE runs, and
--     keying on it risks never enforcing.
--   * NOT the `api_keys_lock_exchange` trigger either, even though that is the
--     precedent's gate. Measured on a local PG16 fixture: with the trigger
--     dropped and the REVOKE left in place, a trigger-keyed gate SKIPS — so
--     deleting one of the two protections silently disarms the assertions that
--     guard it. A gate must not be disarmable by removing what it guards.
--   * The gate is the COLUMN COMMENT the migration stamps on
--     `api_keys.exchange`, which names the migration id. It is a marker, not a
--     control: dropping the trigger or re-granting UPDATE leaves it intact, so
--     either regression RE-ARMS as a failure instead of a skip.
--
-- The gate emits a loud NOTICE skip and becomes a hard regression guard once the
-- test DB catches up. The POSITIVE controls (1 and 4) run unconditionally, so
-- this file can never be entirely inert.
--
-- pgTAP is not set up in this project (CLAUDE.md / Lane B), so assertions RAISE
-- EXCEPTION on failure; a clean run prints NOTICEs only. Run with
-- `psql -v ON_ERROR_STOP=1`. CI auto-discovers supabase/tests/test_*.sql.
--
-- Run order: AFTER 20260810120000. The whole test rolls back.
--
-- ⭐ MACHINE-EXECUTABLE TWINS (phase 164.4, REDUNDER-BACKFILL). Each prose
-- RED-UNDER below carries an adjacent `RED-UNDER-M` object that
-- scripts/mutation-runner executes on every push: it mutates COPIES on a
-- throwaway pg-lane cluster, requires the FIRST `TEST FAILED (…)` to name that
-- arm, and restores GREEN. Schema: scripts/mutation-runner/GRAMMAR.md.
-- ⚠️ THE APPLY LIST BELOW IS SIZED BY THE FOUR `SKIP` NOTICES, NOT BY THE
-- HEADER. A section behind a still-firing SKIP is un-falsifiable, so the list
-- must carry every migration those skips key on — 20260810120000 (SKIP 2,3),
-- 20260811210000 (SKIP 5), 20260814120000 (SKIP 5d/5f/5g) and, for `5h`, the
-- body-read that the same migration satisfies. MEASURED 2026-09-04 on the lane:
-- with this list the baseline prints ZERO `SKIP` lines and every assertion from
-- 1 through 5h runs.
-- ⚠️ 20260823120000 IS IN THE LIST AND IT NEEDS A DATA SIGNATURE. The `5c scrub
-- half` block exists only inside `IF v_insert_revoked`, so without that
-- migration that whole section is unreachable. Its pre-flight census REFUSES to
-- apply on an unidentified database, and the evidence it accepts for a non-PROD
-- one is an `api_keys` row labelled `e2e-%` — hence the seed stand-in
-- 25-fixture-api-keys-e2e-census-seed.sql, applied between 20260814120000 and
-- it. Nothing under test changes: the REVOKE, the marker and every structural
-- post-verify run identically on both census branches.
-- ⚠️ 20260405061912 IS IN THE LIST because `api_keys_owner` is the object that
-- makes assertions 1 and 4 falsifiable AT ALL. Their negation is "the owner
-- cannot reach its own row", and on this table that can only come from the ROW
-- filter: withdrawing the SELECT or DELETE privilege instead raises a bare
-- `permission denied for table api_keys`, which carries no `TEST FAILED (…)`
-- and is scored NO-IDENTITY rather than RED (MEASURED 2026-09-04). It needs
-- 10-fixture-strategies-rls-baseline.sql ahead of it for the three empty
-- relations it writes policies for.
-- ⭐ PHASE 294 KEYREMOVAL plan 03: THE APPLY LIST NOW CARRIES migration 20261221120000, AND WHAT IT
-- PULLED IN. That migration withdraws DELETE on api_keys (arm 4 below is inverted for it) and it only
-- applies on a lane that has the key-lifecycle chain it re-creates (disconnect_allocator_api_key, the
-- delete RPC, compute_jobs, the history tables, the real strategy link triggers). MEASURED by applying
-- the union on the lane: this file's own list, with every migration and fixture the tombstone gate
-- (test_key_lifecycle_tombstone.sql) needs inserted at its chronological position, then iterating on
-- each refusal:
--   * fixture 07 stays AFTER 02/03, as in every other gate of that chain. In THIS file's old order (07
--     before 02) api_keys carried the bootstrap defaults, table-level SELECT included, and 20260925120000
--     refuses to apply ("anon unexpectedly holds SELECT on a new api_keys column").
--   * fixture 49 (NEW, scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql) restores the
--     client ACL this file's assertions need and PROD holds: INSERT/UPDATE/DELETE for anon and
--     authenticated, ALL for service_role, per-column SELECT for authenticated except the five
--     ciphertext columns. Without it the owner cannot reach its own row and assertion 1 dies on a bare
--     `permission denied`. It sits just before 20260810120000, whose self-check asserts those grants.
--   * fixture 10 and 20260405061912 (the api_keys_owner policy that makes assertions 1 and 4 falsifiable)
--     moved to AFTER fixture 27: earlier, fixture 10's contact_requests stub (no id column) shadows
--     fixture 23's table, and later, 20260405061912 meets policies the chain already created.
--   * 20260410225609 / 20260410225610 ARE in this list (the tombstone gate's chain carries them) and apply
--     because fixture 07 now follows 02: their SEC-005 self-check refuses a table that holds client
--     table-level SELECT, which the old 07-before-02 order gave api_keys.
--   * fixture 41 is NOT in this list: it adds a user FK that fixture 25's e2e census row (no auth.users
--     row) violates, and nothing here erases a user.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/23-fixture-contact-requests.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","scripts/pg-lane/fixtures/27-fixture-strategy-analytics-computation-error.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","supabase/migrations/20260405061912_rls_policies.sql","supabase/migrations/20260410225609_strategy_api_key_tenant_check.sql","supabase/migrations/20260410225610_sec005_follow_ups.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","scripts/pg-lane/fixtures/37-fixture-side-compute-job-kinds.sql","scripts/pg-lane/fixtures/36-fixture-compute-jobs-claim-token.sql","scripts/pg-lane/fixtures/44-fixture-compute-jobs-reclaim-count.sql","supabase/migrations/20260416125430_contact_request_metadata.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260420213754_allocator_equity_snapshots.sql","supabase/migrations/20260422101911_api_keys_disconnected_at.sql","supabase/migrations/20260510175507_process_key_long_compute_job_kinds_repair.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260515210300_scoring_weight_overrides_high_hardening.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","supabase/migrations/20260522111839_csv_daily_returns.sql","supabase/migrations/20260522111858_compute_analytics_from_csv_kind.sql","supabase/migrations/20260525074649_compute_jobs_kind_check_extend_csv.sql","supabase/migrations/20260527102050_replace_allocator_equity_snapshots.sql","supabase/migrations/20260529160000_allocator_equity_pre_terminus_flag.sql","supabase/migrations/20260602183000_b5b_api_key_delete_atomicity.sql","supabase/migrations/20260602190000_f6_wizard_session_idempotency.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","supabase/migrations/20260624120000_csv_daily_returns_per_key_axis.sql","supabase/migrations/20260708120000_sync_status_failed_final_bounce.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710130000_stitch_composite_kind.sql","scripts/pg-lane/fixtures/05-fixture-wizard-composite.sql","supabase/migrations/20260710180000_wizard_composite.sql","supabase/migrations/20260716090000_retire_compute_analytics_kind_rpc_guard.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql","supabase/migrations/20260810120000_lock_api_keys_exchange_column.sql","supabase/migrations/20260811210000_api_keys_attested_venue.sql","supabase/migrations/20260812083206_api_keys_venue_account_id.sql","supabase/migrations/20260813150106_wizard_rpcs_service_role_writer.sql","supabase/migrations/20260814120000_wizard_rpcs_revoke_authenticated.sql","scripts/pg-lane/fixtures/25-fixture-api-keys-e2e-census-seed.sql","supabase/migrations/20260823120000_revoke_api_keys_insert.sql","supabase/migrations/20260825150000_sync_status_protect_marked_refresh.sql","supabase/migrations/20260826120000_computation_error_curated_copy.sql","supabase/migrations/20260826150000_destrict_enqueue_internal_10param.sql","supabase/migrations/20260906120000_computation_error_provenance.sql","supabase/migrations/20260922120000_api_keys_sync_status_sign_in_failed.sql","supabase/migrations/20260924230827_fanin_initial_status_10param.sql","scripts/pg-lane/fixtures/29-fixture-compute-jobs-priority.sql","supabase/migrations/20260925120000_api_keys_account_identity.sql","supabase/migrations/20260927120000_claim_pair_pre_rank_exclusion.sql","supabase/migrations/20260927180000_working_holder_rule_d18.sql","supabase/migrations/20261003120000_sync_status_bridge_residues.sql","supabase/migrations/20261009120000_sync_status_analytics_scope.sql","scripts/pg-lane/fixtures/40-fixture-match-decisions-bridge-outcomes.sql","supabase/migrations/20261023120000_sync_status_runner_stamps_computed_at.sql","supabase/migrations/20261029120000_api_key_nav_marks.sql","supabase/migrations/20261101120000_api_key_flow_prices.sql","supabase/migrations/20261105120000_sync_status_protect_refused_derive.sql","supabase/migrations/20261024120000_fan_in_graph_and_decision_cascade.sql","supabase/migrations/20261117120000_mt5_server_clock_readings.sql","supabase/migrations/20261123180000_api_keys_venue_server.sql","supabase/migrations/20261124120000_jobledger_attempt_failures.sql","supabase/migrations/20261124120100_jobledger_reset_ledger_and_bridge.sql","supabase/migrations/20260827120000_strategy_shares_generation_model.sql","supabase/migrations/20260827130000_sanitize_user_revoke_strategy_shares.sql","supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql","supabase/migrations/20261126140500_api_keys_venue_server_index.sql","supabase/migrations/20261127220100_api_keys_insert_fence.sql","supabase/migrations/20261201150000_sanitize_user_finite_ban.sql","supabase/migrations/20261221120000_key_lifecycle_tombstone.sql"]}

BEGIN;

DO $$
DECLARE
  v_uid        uuid := gen_random_uuid();
  v_key        uuid := gen_random_uuid();
  v_key5       uuid := gen_random_uuid();
  v_key_rpc    uuid;
  v_session    uuid := gen_random_uuid();
  -- A DISTINCT wizard session for the composite twin, so 5f/5g exercise the
  -- 'wizcomposite:' advisory-lock space rather than colliding with 5d's
  -- 'wizdraft:' draft on strategies_user_wizard_session_uniq.
  v_session_c  uuid := gen_random_uuid();
  v_fix_live   boolean;
  v_attest_live boolean;
  -- Migration B's own marker on the SAME column comment. Gates ONLY the
  -- RPC-door assertions (5d/5d+/5f/5g), so a database carrying Migration A but
  -- not Migration B skips those three cleanly instead of failing for a state it
  -- is legitimately in. 5b/5c/5e stay on v_attest_live.
  v_revoke_live boolean;
  -- 5h's arming source, and it is deliberately NOT a marker: read from the
  -- function BODY via pg_get_functiondef. See the block that computes it.
  v_revoke_landed boolean;
  -- Phase 160 / RANK-03. A THIRD marker, on the api_keys.EXCHANGE comment (not
  -- attested_venue): migration 20260823120000 withdraws client INSERT. It flips
  -- 5c's polarity — see 5c. Without this gate 5c hard-fails the moment that
  -- migration lands, because 5c's whole premise is that the client INSERT path
  -- stays open.
  v_insert_revoked boolean;
  v_fence_enabled text;
  v_seen       text;
  v_after      text;
  v_attested   text;
  v_raised     boolean;
  v_sqlstate   text;
  v_deleted    int;
  v_ins_err    text;
  v_rows_before int;
  v_rows_after  int;
  -- The two signatures, spelled once. ⛔ These must stay byte-identical to the
  -- REVOKE/GRANT targets: 13 args for create_wizard_strategy (migration
  -- 20261123180000; 20260814120000 §3 carried the 12-arg form) and 11 args for
  -- the composite. The arity pin lives in test_api_keys_venue_identity_uniq.sql.
  v_create_sig CONSTANT text :=
    'public.create_wizard_strategy(uuid,text,text,text,text,text,text,text,integer,text,uuid,text,text)';
  v_composite_sig CONSTANT text :=
    'public.add_wizard_composite_key(uuid,text,text,text,text,text,text,text,integer,text,uuid)';
BEGIN
  -- ---- fixture (seeded as the migration/owner role, not as the client) ------
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at, raw_user_meta_data)
  VALUES (v_uid, '00000000-0000-0000-0000-000000000000',
          'cr01-' || v_uid::text || '@quantalyze.test', now(), now(),
          '{"role":"manager"}'::jsonb);
  INSERT INTO public.profiles (id, display_name)
  VALUES (v_uid, 'cr01-owner') ON CONFLICT (id) DO NOTHING;

  -- A key whose TRUE venue answers the scope probe. The forgery under test is
  -- rewriting this to a probe-exempt venue.
  INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted)
  VALUES (v_key, v_uid, 'binance', 'cr01-key', 'x');

  -- Forge the JWT sub so auth.uid() = v_uid (the api_keys_owner row predicate
  -- passes), then act as the authenticated role — i.e. exactly what a browser
  -- session holding this user's own JWT can do through PostgREST.
  PERFORM set_config('request.jwt.claims',
                     json_build_object('sub', v_uid::text, 'role', 'authenticated')::text,
                     true);

  -- ---- (1) POSITIVE: the owner's session really can see its own row ---------
  -- RED-UNDER: narrow `api_keys_owner`'s USING clause in migration
  --            20260405061912 so the owner's own row stops matching — the row
  --            filter, not the privilege. ⚠️ Withdrawing SELECT instead raises
  --            a bare `permission denied for table api_keys`, which carries no
  --            `TEST FAILED (…)` at all and is scored NO-IDENTITY rather than
  --            RED (MEASURED 2026-09-04); RLS returns zero rows instead, which
  --            is what this anti-vacuity control is written to catch.
  -- RED-UNDER-M: {"arm":"1","apply":[{"kind":"edit","file":"supabase/migrations/20260405061912_rls_policies.sql","find":"CREATE POLICY api_keys_owner ON api_keys FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());","replace":"CREATE POLICY api_keys_owner ON api_keys FOR ALL USING (false) WITH CHECK (user_id = auth.uid());","occurrences":1}]}
  SET LOCAL ROLE authenticated;
  SELECT exchange INTO v_seen FROM public.api_keys WHERE id = v_key;
  RESET ROLE;
  IF v_seen IS DISTINCT FROM 'binance' THEN
    RAISE EXCEPTION
      'TEST FAILED (1): the owner''s authenticated session cannot read its own api_keys row (got %). Every negative assertion below would pass vacuously.',
      v_seen;
  END IF;
  RAISE NOTICE 'Assertion 1 OK: owner session reads its own api_keys.exchange (anti-vacuity control).';

  -- ---- gate the negatives on the fix being live on THIS database -----------
  -- Keyed on the migration's column-comment MARKER, deliberately not on either
  -- protection it installs (see the header). Removing the trigger or re-granting
  -- UPDATE leaves this marker in place, so the negatives below stay armed and
  -- report a regression rather than skipping past it.
  SELECT COALESCE(
    col_description(
      'public.api_keys'::regclass,
      (SELECT attnum FROM pg_attribute
        WHERE attrelid = 'public.api_keys'::regclass
          AND attname = 'exchange'
          AND NOT attisdropped)
    ) LIKE '%20260810120000%',
    false
  ) INTO v_fix_live;

  IF v_fix_live THEN
    SET LOCAL ROLE authenticated;

    -- ---- (2) NEGATIVE: the venue cannot be rewritten -----------------------
    v_raised := false;
    BEGIN
      UPDATE public.api_keys SET exchange = 'mt5' WHERE id = v_key;
    EXCEPTION WHEN OTHERS THEN
      v_raised := true;
      v_sqlstate := SQLSTATE;
    END;
    RESET ROLE;

    IF NOT v_raised THEN
      RAISE EXCEPTION
        'CR-01 REGRESSION (2): authenticated rewrote api_keys.exchange on its own row — the submit-time scope-broadening probe can be switched off by the key''s owner.';
    END IF;
    IF v_sqlstate <> '42501' THEN
      RAISE EXCEPTION
        'CR-01 (2): the UPDATE was refused with SQLSTATE % rather than 42501 insufficient_privilege — it was blocked for the wrong reason, so this assertion is not testing the privilege lock.',
        v_sqlstate;
    END IF;

    -- The stronger half of the same claim: refused AND unchanged. A raise alone
    -- would still pass if some later arm had already committed the rewrite.
    SELECT exchange INTO v_after FROM public.api_keys WHERE id = v_key;
    IF v_after IS DISTINCT FROM 'binance' THEN
      RAISE EXCEPTION
        'CR-01 REGRESSION (2): api_keys.exchange is now % despite the UPDATE being refused.',
        v_after;
    END IF;
    RAISE NOTICE 'Assertion 2 OK: authenticated cannot rewrite api_keys.exchange (refused 42501, value unchanged).';

    -- ---- (3) NEGATIVE: no column is client-updatable ------------------------
    SET LOCAL ROLE authenticated;
    v_raised := false;
    BEGIN
      UPDATE public.api_keys SET label = 'cr01-relabelled' WHERE id = v_key;
    EXCEPTION WHEN OTHERS THEN
      v_raised := true;
    END;
    RESET ROLE;
    IF NOT v_raised THEN
      RAISE EXCEPTION
        'CR-01 (3): authenticated still holds UPDATE on api_keys (label succeeded). Migration 20260810120000 re-grants NOTHING by design — if a user-editable column was added, grant it explicitly in a migration and update this assertion; do not delete it.';
    END IF;
    RAISE NOTICE 'Assertion 3 OK: no api_keys column is client-updatable.';
  ELSE
    RAISE NOTICE 'SKIP (2,3): migration 20260810120000 not yet applied here (api_keys.exchange carries no migration marker comment). Negative assertions enforce once the test DB catches up.';
  END IF;

  -- ---- (4) NEGATIVE (Phase 294): the owner cannot DELETE its own key row directly --
  -- INVERTED by Phase 294 (KEYREMOVAL, migration 20261221120000). It was the POSITIVE
  -- canary "the REVOKE was surgical — DELETE still works"; DELETE is now the one grant
  -- that migration withdraws, because a direct REST DELETE would skip the tombstone and
  -- the strategy-linked refusal (KEY-02 / KEY-03) and cascade the key's history. The
  -- statement must be REFUSED with SQLSTATE 42501 and the message of a TABLE-permission
  -- denial (an RLS filter would delete zero rows without raising, which this arm must not
  -- mistake for the revoke), and the row must survive, read back as the privileged role.
  -- Runs unconditionally and AFTER the gated negatives, as before. Assertion 1 remains the
  -- anti-vacuity control that the owner's session reaches its own row at all.
  -- RED-UNDER: on the live database GRANT DELETE ON public.api_keys TO authenticated (the
  --            grant migration 20261221120000 withdrew). The owner's DELETE then removes
  --            the row and the arm names it.
  -- RED-UNDER-M: {"arm":"4","apply":[{"kind":"sql","stmt":"GRANT DELETE ON public.api_keys TO authenticated"}]}
  v_sqlstate := NULL;
  v_seen := NULL;
  v_deleted := 0;
  SET LOCAL ROLE authenticated;
  BEGIN
    DELETE FROM public.api_keys WHERE id = v_key;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_seen := SQLERRM;
  END;
  RESET ROLE;
  SELECT count(*)::int INTO v_rows_after FROM public.api_keys WHERE id = v_key;
  IF v_sqlstate IS DISTINCT FROM '42501'
     OR v_seen NOT LIKE 'permission denied for table api_keys%'
     OR v_deleted <> 0 OR v_rows_after <> 1 THEN
    RAISE EXCEPTION
      'TEST FAILED (4): authenticated''s direct DELETE of its own api_keys row was not refused with a 42501 table-permission denial that left the row in place (SQLSTATE %, message %, rows deleted %, rows surviving % expected 1). Migration 20261221120000 withdraws DELETE so the only delete is delete_allocator_api_key (the tombstone, with the strategy-linked refusal).',
      COALESCE(v_sqlstate, '<none>'), COALESCE(v_seen, '<none>'), v_deleted, v_rows_after;
  END IF;
  RAISE NOTICE 'Assertion 4 OK: the owner cannot DELETE its own api_keys row directly (42501 table-permission denial, row kept).';

  -- ---- (5) THE ROUND TRIP: DELETE + re-INSERT under a forged attestation ----
  -- Phase 153.6 / D-05. Its OWN gate, keyed on the NEWER migration's marker —
  -- the same column-comment idiom and for the same measured reason as the gate
  -- above (see the header), just pointed at 20260811210000's column. The test DB
  -- lags main, so on a branch where that migration has not applied this skips
  -- LOUDLY rather than erroring on a column that does not exist yet. plpgsql
  -- prepares a statement the first time it RUNS, so the attested_venue
  -- statements inside this branch are never parsed on a database without the
  -- column.
  SELECT COALESCE(
    col_description(
      'public.api_keys'::regclass,
      (SELECT attnum FROM pg_attribute
        WHERE attrelid = 'public.api_keys'::regclass
          AND attname = 'attested_venue'
          AND NOT attisdropped)
    ) LIKE '%20260811210000%',
    false
  ) INTO v_attest_live;

  -- The SECOND marker, on the SAME comment: Phase 156 Migration B. It arms only
  -- the RPC-door assertions, because those are the ones that are legitimately
  -- FALSE on a database carrying Migration A alone — during PR A's window
  -- `authenticated` still holds EXECUTE on purpose, and asserting otherwise
  -- there would red CI for a correct state.
  SELECT COALESCE(
    col_description(
      'public.api_keys'::regclass,
      (SELECT attnum FROM pg_attribute
        WHERE attrelid = 'public.api_keys'::regclass
          AND attname = 'attested_venue'
          AND NOT attisdropped)
    ) LIKE '%20260814120000%',
    false
  ) INTO v_revoke_live;

  -- The THIRD marker — Phase 160 / RANK-03, and note it reads a DIFFERENT
  -- column's comment (exchange, not attested_venue), because that is the column
  -- migration 20260823120000 re-stamps. It arms ONLY 5c's polarity flip.
  SELECT COALESCE(
    col_description(
      'public.api_keys'::regclass,
      (SELECT attnum FROM pg_attribute
        WHERE attrelid = 'public.api_keys'::regclass
          AND attname = 'exchange'
          AND NOT attisdropped)
    ) LIKE '%revoke_api_keys_insert%',
    false
  ) INTO v_insert_revoked;

  -- ---- 5h's ARMING SOURCE: THE FUNCTION BODY, NOT ANY COMMENT MARKER -------
  -- ⛔ COMPUTED BEFORE THE `IF v_attest_live` BRANCH ON PURPOSE, so BOTH arms
  -- can read it — (5a‴) in the ELSE needs it precisely when the marker gate has
  -- failed.
  --
  -- ⛔ WHY NOT v_revoke_live, AND WHY NOT ANY col_description. 5h exists because
  -- a DROP+CREATE or a comment re-stamp can silently undo state. Arming it on
  -- the mechanism it distrusts would reproduce the defect: a re-stamp that
  -- dropped the id would leave the door RE-OPENED, 5h skipped, and CI green.
  -- v_revoke_live keeps gating 5d/5d+/5f/5g; this is the SECOND, INDEPENDENT
  -- source — the same two-sources discipline (5a′)/(5a″) apply above.
  --
  -- The structural signature of Migration B is the ABSENCE of auth.uid():
  -- Migration A's bodies carry it (its `authenticated` arm needs it), Migration
  -- B's carry none. 20260814120000's post-verify (e) and
  -- test_wizard_session_idempotency.sql's canary pin that independently.
  --
  -- ⛔⛔ THE COMMENT STRIP IS LOAD-BEARING AND WAS MEASURED, NOT ASSUMED. On a
  -- PG16 fixture carrying Migration B, the RAW pg_get_functiondef STILL contains
  -- the literal `auth.uid()` — Migration B's own Trap B comment block explains
  -- at length why auth.uid() must be absent and, in doing so, contains the
  -- string. pg_get_functiondef reconstructs the body from prosrc, which stores
  -- the source VERBATIM including comments. A naive raw match therefore reads
  -- FALSE on exactly the database 5h exists to guard, leaving it PERMANENTLY
  -- UN-ARMED and silently green — this file's own signature failure, committed
  -- by its own remedy. 20260814120000's post-verify strips the same way for the
  -- same reason.
  -- ⚠️ to_regprocedure, not `::regprocedure`: the cast ERRORS on a database
  -- where the function does not exist, where 5h's correct behaviour is to NOT
  -- ARM (a missing function is 5d+'s and 5g's business to report).
  SELECT COALESCE(
    regexp_replace(
      pg_get_functiondef(to_regprocedure(v_create_sig)),
      '--[^\n]*', '', 'g'
    ) NOT LIKE '%auth.uid()%',
    false
  ) INTO v_revoke_landed;

  -- ---- (5a′) THE OLDER MARKER MUST SURVIVE THE NEWER RE-STAMP --------------
  -- ⛔ DELIBERATELY OUTSIDE `IF v_attest_live`, and that placement is the whole
  -- assertion: inside that branch v_attest_live is true by construction, so the
  -- check would be unreachable. The failure it exists to catch is exactly the
  -- arm where the block skips.
  -- 20260814120000 §4 RE-STAMPS the attested_venue comment and is required to
  -- preserve the 20260811210000 substring. Since it sorts AFTER 20260811210000,
  -- a database carrying its marker must carry the older one too. This is 5a's
  -- reasoning applied one generation forward: without it, a re-stamp that
  -- dropped the old substring would make the ENTIRE 5-block fall through to a
  -- NOTICE with exit code 0 — green CI, zero coverage, and nobody looking.
  IF v_revoke_live AND NOT v_attest_live THEN
    RAISE EXCEPTION
      'CR-01/156 REGRESSION (5a''): api_keys.attested_venue carries the 20260814120000 marker but no longer carries 20260811210000. Migration 20260814120000 (Phase 156 Migration B) re-stamps that comment and MUST preserve the older substring — a re-stamp dropped it, so the entire 5a-5g block SKIPPED with exit code 0 rather than running. Restore the substring in whichever migration re-stamped the comment.';
  END IF;

  -- ---- (5a″) PRIVILEGE STATE AND MARKER MUST AGREE -------------------------
  -- ⭐ THE CROSS-CHECK THAT CLOSES THE TRAP IN THE DIRECTION THAT BITES. The
  -- marker is prose; the ACL is state. If this database HAS Migration B — read
  -- from has_function_privilege, NEVER from the comment, or the cross-check has
  -- only one source — then the marker must say so. Without this, a re-stamp
  -- that dropped the new id would leave the door correctly shut, 5d/5d+/5f/5g
  -- silently skipped, and CI green: the precise shape that lets a LATER
  -- regression through unobserved, because by then nobody is looking at a gate
  -- that has been reporting success for months.
  -- ⚠️ to_regprocedure rather than a bare cast: `::regprocedure` ERRORS on a
  -- database where the function does not exist, and a missing function is 5d+'s
  -- and 5g's business to report, not this cross-check's.
  IF to_regprocedure(v_create_sig) IS NOT NULL
     AND NOT has_function_privilege('authenticated', v_create_sig, 'EXECUTE')
     AND NOT v_revoke_live THEN
    RAISE EXCEPTION
      'CR-01/156 REGRESSION (5a"): authenticated holds NO EXECUTE on create_wizard_strategy — so this database DOES carry migration 20260814120000 — but api_keys.attested_venue does not carry the 20260814120000 marker. The RPC-door assertions 5d/5d+/5f/5g therefore SKIPPED with exit code 0 on a database they were written to guard. A comment re-stamp dropped the id; restore it in whichever migration re-stamped that comment.';
  END IF;

  IF v_attest_live THEN
    -- (5a) MARKER-PRESENT POSITIVE CONTROL for the gate above (153.6 P4).
    -- 20260811210000 re-stamps the `exchange` comment, and is required to
    -- preserve the 20260810120000 substring. Since it sorts AFTER
    -- 20260810120000, a database carrying its marker must carry the older one
    -- too. Asserting that here is what turns "the re-stamp dropped the marker"
    -- into a FAILURE instead of assertions 2 and 3 quietly skipping forever —
    -- and a skip is the worse outcome, because it looks green.
    IF NOT v_fix_live THEN
      RAISE EXCEPTION
        'CR-01/153.6 REGRESSION (5a): api_keys.attested_venue carries the 20260811210000 marker but api_keys.exchange no longer names 20260810120000. A comment re-stamp dropped the gate marker, so assertions 2 and 3 above SKIPPED rather than ran. Restore the substring in whichever migration re-stamped that comment.';
    END IF;
    RAISE NOTICE 'Assertion 5a OK: the 20260810120000 gate marker survived the re-stamp, so assertions 2 and 3 really ran.';

    -- (5b) POSITIVE CONTROL on the PRIVILEGED path, before any negative.
    -- Seeded as the migration/owner role, so the trigger's privileged-caller
    -- branch applies and the value must survive. Without this, "the client's
    -- value was scrubbed" is indistinguishable from "this column never stores
    -- anything", and 5c would pass vacuously.
    -- RED-UNDER: make `scrub_client_supplied_attested_venue` scrub the
    --            PRIVILEGED writer too — dead-code its early `RETURN NEW` in
    --            migration 20260811210000 — so the owner-role INSERT below
    --            lands NULL instead of 'binance'.
    --            ⚠️ The three role literals must SURVIVE the mutation: that
    --            migration's own post-verify re-reads the body with
    --            `pg_get_functiondef` and aborts the apply if any of
    --            'postgres' / 'service_role' / 'supabase_admin' is missing, so
    --            deleting the condition (rather than falsifying it) never
    --            reaches a lane at all.
    -- RED-UNDER-M: {"arm":"5b","apply":[{"kind":"edit","file":"supabase/migrations/20260811210000_api_keys_attested_venue.sql","find":"  IF current_user IN ('postgres', 'service_role', 'supabase_admin') THEN","replace":"  IF FALSE AND current_user IN ('postgres', 'service_role', 'supabase_admin') THEN","occurrences":1}]}
    INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted, attested_venue)
    VALUES (v_key5, v_uid, 'binance', 'cr01-roundtrip', 'x', 'binance');

    SELECT attested_venue INTO v_attested FROM public.api_keys WHERE id = v_key5;
    IF v_attested IS DISTINCT FROM 'binance' THEN
      RAISE EXCEPTION
        'TEST FAILED (5b): a privileged INSERT did not persist attested_venue (got %). The scrub trigger is firing for the owner role too, so the wizard RPCs cannot attest anything and every key would be probed — and assertion 5c below would pass for the wrong reason.',
        v_attested;
    END IF;
    RAISE NOTICE 'Assertion 5b OK: the privileged path still stores an attestation (anti-vacuity control for 5c).';

    -- (5c) THE ROUND TRIP as the row's own owner: DELETE, then re-INSERT with a
    -- forged venue AND a forged attestation. Both halves of the double are
    -- asserted, because "the INSERT was refused" and "the value was stored"
    -- are each the weaker claim on their own:
    --   * the re-INSERT SUCCEEDS — D-02/D-03 keep the client INSERT path open
    --     deliberately, and a refusal here would mean connect-a-key is broken;
    --   * the stored attested_venue is NULL — the trigger scrubbed it, so the
    --     probe gate sees "unattested" and probes.
    -- Phase 294: the client DELETE half of this round trip is refused now (arm 4), so the
    -- row is removed by the privileged role. What this arm exercises is the re-INSERT under
    -- the client role; the DELETE only frees the primary key.
    DELETE FROM public.api_keys WHERE id = v_key5;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    SET LOCAL ROLE authenticated;

    v_ins_err := NULL;
    BEGIN
      INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted, attested_venue)
      VALUES (v_key5, v_uid, 'mt5', 'cr01-roundtrip', 'x', 'mt5');
    EXCEPTION WHEN OTHERS THEN
      v_ins_err := SQLSTATE || ' ' || SQLERRM;
    END;
    RESET ROLE;

    IF v_deleted <> 1 THEN
      RAISE EXCEPTION
        'TEST FAILED (5c): the privileged DELETE of the round trip''s row removed % rows — the round trip cannot be exercised at all.',
        v_deleted;
    END IF;
    -- ⭐ PHASE 160 / RANK-03 — 5c's POLARITY IS STATE-DEPENDENT, and the two
    -- states assert OPPOSITE things about the same INSERT:
    --
    --   * BEFORE 20260823120000: the re-INSERT must SUCCEED. 153.6 D-02/D-03
    --     kept the client INSERT path open on purpose — the defense was the
    --     trigger scrubbing the attestation, not a privilege change — so a
    --     refusal meant connect-a-key was broken.
    --   * AFTER it: the re-INSERT must be REFUSED with 42501. Phase 160 moved
    --     the write server-side (validate-and-encrypt's persist arm) and
    --     withdrew the grant, so a SUCCESS now means the REVOKE was rolled back
    --     or re-granted and the browser can mint rows again.
    --
    -- ⛔ Gating on the marker rather than deleting the old arm is deliberate:
    -- the test DB lags main, so during PR-2's window BOTH states are legitimate
    -- and each must keep real teeth. Neither branch may be a silent skip.
    IF v_insert_revoked THEN
      IF v_ins_err IS NULL THEN
        RAISE EXCEPTION
          'CR-01/160 REGRESSION (5c): the client re-INSERT SUCCEEDED on a database whose api_keys.exchange comment carries the revoke_api_keys_insert marker. Migration 20260823120000 withdrew INSERT from anon+authenticated (RANK-03); a success here means the grant is back — by a rollback, a re-GRANT, or a restore from a pre-REVOKE dump — and the browser can once again create api_keys rows carrying a venue the server never validated.';
      END IF;
      -- ⚠️ 42501 ALONE DOES NOT DISCRIMINATE — MEASURED: a REVOKE and an RLS
      -- refusal BOTH raise 42501. They differ in the message ('permission denied
      -- for table api_keys' vs 'new row violates row-level security policy'), so
      -- match on that. And do not rest the branch's premise on marker prose at
      -- all: read the ACL directly, so "this database has the REVOKE" is sourced
      -- from state rather than from a comment somebody could edit.
      IF v_ins_err NOT LIKE '42501 permission denied for table%' THEN
        RAISE EXCEPTION
          'TEST FAILED (5c): the client re-INSERT was refused, but with "%" rather than a 42501 table-permission denial. An RLS refusal also raises 42501 ("new row violates row-level security policy"), as would a CHECK or NOT NULL with its own code — any of which would mean this assertion is passing for a reason unrelated to the withdrawn grant, i.e. vacuously.',
          v_ins_err;
      END IF;
      IF has_table_privilege('authenticated', 'public.api_keys', 'INSERT') THEN
        RAISE EXCEPTION
          'TEST FAILED (5c): the api_keys.exchange comment carries the revoke_api_keys_insert marker, but authenticated STILL HOLDS INSERT on api_keys. The marker and the ACL disagree, so this branch was armed by prose rather than by state — the refusal above therefore came from something other than the REVOKE.';
      END IF;
      RAISE NOTICE 'Assertion 5c OK (post-REVOKE polarity): the client re-INSERT is refused with a 42501 TABLE-permission denial, and the ACL independently confirms authenticated holds no INSERT.';
    ELSE
      IF v_ins_err IS NOT NULL THEN
        RAISE EXCEPTION
          'TEST FAILED (5c): the client re-INSERT was REFUSED (%). 153.6 D-02/D-03 keep this path open on purpose — the fix is the trigger scrubbing the value, not a privilege change. A refusal here means connect-a-key is broken. (If migration 20260823120000 HAS applied, this is instead a marker regression: it re-stamps the api_keys.exchange comment and MUST leave the substring revoke_api_keys_insert in it, or this assertion flips to the wrong polarity.)',
          v_ins_err;
      END IF;
    END IF;

    -- ⛔ THE SCRUB HALF MUST SURVIVE THE REVOKE, AND SKIPPING IT WAS WRONG.
    -- These assertions inspect the row the client re-INSERTed. Post-REVOKE that
    -- INSERT is correctly refused, so no row exists and the naive path would
    -- fire "the round trip did not happen" on the very state just proved
    -- correct. An earlier draft skipped the half and claimed assertions 2/3/5e
    -- still covered the trigger — that claim was FALSE: in THIS file 2 and 3 are
    -- UPDATE-privilege assertions and 5e is the exchange/attested_venue CHECK.
    -- None of them fires api_keys_scrub_attested_venue at all, so the skip would
    -- have left the trigger's NON-PRIVILEGED branch — a client-supplied
    -- attestation being scrubbed to NULL — covered NOWHERE in the repository.
    --
    -- So instead of skipping, restore the door for the length of the probe. The
    -- whole file runs inside `BEGIN; … ROLLBACK;`, so a GRANT here never
    -- outlives the test, and it is immediately withdrawn again either way. This
    -- keeps the trigger under a real client-role INSERT in BOTH states.
    -- RED-UNDER: point the withdrawal below at the wrong role — `REVOKE INSERT
    --            … FROM anon` instead of `FROM authenticated` — so the
    --            temporary grant this block mints outlives the probe.
    --            ⚠️ The mutation is in THIS file rather than a migration, and
    --            that is the honest target: the arm's whole claim is that the
    --            gate withdrew the door IT opened, and the only statement that
    --            can falsify it is the gate's own REVOKE. Nothing a migration
    --            can do reaches it — every route that leaves `authenticated`
    --            holding INSERT here also leaves it holding INSERT thirty
    --            lines earlier, where `TEST FAILED (5c)` fires first
    --            (MEASURED 2026-09-04).
    --            ⚠️ The needle spans the preceding `RESET ROLE;` ON PURPOSE. A
    --            single-line needle also matches THIS twin's own JSON, so the
    --            runner measured it 2x and refused the mutation
    --            (`occurrence-mismatch`, MEASURED 2026-09-04); a `\n` inside
    --            the needle cannot appear in a one-line comment.
    -- RED-UNDER-M: {"arm":"5c scrub half","apply":[{"kind":"edit","file":"supabase/tests/test_api_keys_exchange_not_user_writable.sql","find":"      RESET ROLE;\n      EXECUTE 'REVOKE INSERT ON public.api_keys FROM authenticated';","replace":"      RESET ROLE;\n      EXECUTE 'REVOKE INSERT ON public.api_keys FROM anon';","occurrences":1}]}
    -- ⭐ PHASE 243 DBBACKSTOP plan 10 (DBACC-02). The insert fence
    -- (20261127220100, last in this file's apply list) refuses EVERY client-role INSERT
    -- on api_keys, so the scrub trigger's non-privileged branch can no longer be
    -- reached by a real INSERT unless the fence is out of the way. That branch is
    -- defence in depth behind the fence and must stay covered under a real client-role
    -- INSERT, so the fence is DISABLED for this probe only and ENABLED again beside the
    -- grant withdrawal. The whole file runs inside BEGIN ... ROLLBACK, so neither
    -- statement outlives the test. The trigger names in the two statements are literal
    -- on purpose: arm `5c fence restored` below and its twin read them.
    IF v_insert_revoked THEN
      EXECUTE 'GRANT INSERT ON public.api_keys TO authenticated';
      ALTER TABLE public.api_keys DISABLE TRIGGER api_keys_insert_writer_fence;
      DELETE FROM public.api_keys WHERE id = v_key5;  -- privileged since Phase 294: the client DELETE is refused (arm 4)
      SET LOCAL ROLE authenticated;
      INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted, attested_venue)
      VALUES (v_key5, v_uid, 'mt5', 'cr01-roundtrip', 'x', 'mt5');
      RESET ROLE;
      EXECUTE 'REVOKE INSERT ON public.api_keys FROM authenticated';
      ALTER TABLE public.api_keys ENABLE TRIGGER api_keys_insert_writer_fence;

      -- Anti-vacuity: the temporary grant must actually have been withdrawn
      -- again, or every later assertion in this file runs against a database
      -- whose ACL this test itself mutated.
      IF has_table_privilege('authenticated', 'public.api_keys', 'INSERT') THEN
        RAISE EXCEPTION
          'TEST FAILED (5c scrub half): the temporary INSERT grant was not withdrawn after the probe — this test has left the ACL more permissive than it found it.';
      END IF;
      RAISE NOTICE 'Assertion 5c scrub half: INSERT briefly re-granted inside the rolled-back transaction so the trigger stays under a real client-role INSERT post-REVOKE; grant withdrawn again and verified.';
    END IF;

    -- ---- (5c fence restored) the fence this probe disabled is ENABLED again --------
    -- Phase 243 plan 10. The scrub-half block above disables the insert fence for its own
    -- rolled-back probe. A fence left disabled would make every arm below, and every
    -- later statement of this transaction, run against a database more permissive than
    -- the one under test, with nothing failing. tgenabled 'O' = enabled on origin.
    -- RED-UNDER: point the ENABLE statement at the wrong trigger
    --            (api_keys_scrub_attested_venue), so the fence stays disabled.
    --            ⚠️ The needle spans the preceding `EXECUTE 'REVOKE ...'` line because
    --            the statement alone also names the fence in this twin's own JSON.
    -- RED-UNDER-M: {"arm":"5c fence restored","apply":[{"kind":"edit","file":"supabase/tests/test_api_keys_exchange_not_user_writable.sql","find":"      EXECUTE 'REVOKE INSERT ON public.api_keys FROM authenticated';\n      ALTER TABLE public.api_keys ENABLE TRIGGER api_keys_insert_writer_fence;","replace":"      EXECUTE 'REVOKE INSERT ON public.api_keys FROM authenticated';\n      ALTER TABLE public.api_keys ENABLE TRIGGER api_keys_scrub_attested_venue;","occurrences":1}]}
    SELECT t.tgenabled::text INTO v_fence_enabled
      FROM pg_trigger t
     WHERE t.tgrelid = 'public.api_keys'::regclass
       AND t.tgname  = 'api_keys_insert_writer_fence'
       AND NOT t.tgisinternal;
    IF v_fence_enabled IS DISTINCT FROM 'O' THEN
      RAISE EXCEPTION
        'TEST FAILED (5c fence restored): api_keys_insert_writer_fence has tgenabled % after the scrub-half probe (expected O = enabled on origin). The probe disabled the fence and did not enable it again, so everything after it runs against a fence that refuses nobody.',
        COALESCE(v_fence_enabled, '<missing>');
    END IF;
    RAISE NOTICE 'Assertion 5c fence restored: the insert fence is enabled again after the scrub-half probe.';

    IF TRUE THEN

    SELECT exchange, attested_venue INTO v_after, v_attested
      FROM public.api_keys WHERE id = v_key5;
    IF v_after IS DISTINCT FROM 'mt5' THEN
      RAISE EXCEPTION
        'TEST FAILED (5c): the re-INSERTed row does not carry the forged exchange (got %) — the round trip did not actually happen, so the scrub assertion below proves nothing.',
        v_after;
    END IF;
    IF v_attested IS NOT NULL THEN
      RAISE EXCEPTION
        'CR-01/153.6 REGRESSION (5c): a client-supplied attested_venue PERSISTED as % after DELETE + re-INSERT. The api_keys_scrub_attested_venue BEFORE INSERT trigger is not firing for the authenticated role, so a key owner can once again hand the finalize-wizard scope-broadening probe a venue of their choosing and have the ASVS V4 check skipped on their own key.',
        v_attested;
    END IF;
    RAISE NOTICE 'Assertion 5c OK: DELETE + re-INSERT with a forged attested_venue SUCCEEDS and stores NULL — the probe gate''s input is unforgeable from the client.';

    END IF;  -- end of the 5c scrub half (runs in BOTH states — see above)

    IF v_revoke_live THEN
      -- ---- (5d) THE OTHER DOOR: the RPC, called directly as `authenticated` ----
      -- Phase 153.6 code review CR-01, and INVERTED by Phase 156 Migration B
      -- (20260814120000). Assertions 2-5c all exercise the CLIENT INSERT door.
      -- They say nothing about the SECOND writer, and it is the one the design
      -- actually leans on: `create_wizard_strategy` is SECURITY DEFINER and
      -- Supabase exposes public-schema functions over PostgREST, so until
      -- 20260814120000 a browser holding its own server-minted ciphertext (which
      -- /api/keys/validate-and-encrypt hands back) could POST
      -- /rest/v1/rpc/create_wizard_strategy with ANY p_exchange it liked and have
      -- that value stamped as the server''s attestation. The RPC does not validate
      -- that parameter; it writes it.
      --
      -- ⭐ WHAT CHANGED, AND WHY THIS ASSERTION FLIPPED POLARITY. Before Migration
      -- B this block asserted the call SUCCEEDS, because it did, and the only
      -- guarantee available was that the forgery could not be SELECTIVE. Migration
      -- B withdrew `authenticated` EXECUTE and narrowed both bodies to a
      -- service_role-only gate, so the browser tier can no longer reach the writer
      -- at all. Asserting the old success here would now assert the vulnerability.
      --
      -- ⛔ WHAT IS STILL NOT CLAIMED. Not "the venue cannot be forged". Any server
      -- route holding a service-role client can still pass any p_exchange — the
      -- standing service_role trust boundary (ADR-0001/ADR-0003). The guarantee is
      -- "the venue THIS SERVER OBSERVED a successful read-only authentication at".
      -- The stronger reading would license removing the probe gate.
      --
      -- Three parts, because each on its own is the weaker claim:
      --   (i)   the PRIVILEGE is gone, asserted in BOTH directions. "authenticated
      --         lacks EXECUTE" also reads TRUE on a database where the function
      --         was DROPPED, so service_role''s EXECUTE is asserted beside it.
      --   (ii)  the call is REFUSED, and refused with SQLSTATE 42501. ⚠️ After
      --         Migration B two distinct mechanisms both answer 42501 — the GRANT
      --         layer (this call, which shifts the database role) and the in-body
      --         auth.role() gate (callers holding EXECUTE by OWNERSHIP, which sail
      --         past the REVOKE). Both are correct and this does not distinguish
      --         them; any OTHER sqlstate means it was blocked for the wrong reason
      --         and this assertion is not testing the grant.
      --   (iii) NOTHING WAS MINTED. "An error was raised" would still pass if some
      --         arm had already written the row.
      SELECT count(*) INTO v_rows_before FROM public.api_keys WHERE user_id = v_uid;

      IF has_function_privilege('authenticated', v_create_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5d): authenticated holds EXECUTE on create_wizard_strategy. Migration 20260814120000 revoked it; a later migration re-granted it, or DROPped and re-CREATEd the function so Supabase pg_default_acl re-granted it silently. Any browser session can POST /rest/v1/rpc/create_wizard_strategy and mint an attestation of its choosing.';
      END IF;
      IF NOT has_function_privilege('service_role', v_create_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'OUTAGE (5d): service_role lacks EXECUTE on create_wizard_strategy — a REVOKE went one role too far and EVERY connect-a-key is broken. This is also the anti-vacuity control for the assertion above: without it, "authenticated cannot call it" would pass on a database where the function no longer exists.';
      END IF;

      PERFORM set_config('request.jwt.claims',
                         json_build_object('sub', v_uid::text, 'role', 'authenticated')::text,
                         true);
      SET LOCAL ROLE authenticated;
      v_key_rpc  := NULL;
      v_sqlstate := NULL;
      v_ins_err  := NULL;
      BEGIN
        SELECT api_key_id INTO v_key_rpc
          FROM public.create_wizard_strategy(
            v_uid,
            'mt5',              -- the forged, probe-exempt venue
            'cr01-rpc-door', 'ct', 'ct', NULL, 'dek', 'nonce', 1,
            'cr01-rpc-draft', v_session
          );
      EXCEPTION WHEN OTHERS THEN
        v_sqlstate := SQLSTATE;
        v_ins_err  := SQLERRM;
      END;
      RESET ROLE;
      PERFORM set_config('request.jwt.claims', NULL, true);

      IF v_sqlstate IS NULL THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5d): create_wizard_strategy was CALLED SUCCESSFULLY by an authenticated browser session. The RPC does not validate p_exchange, so this is a browser minting its own attested_venue and buying itself a skip of the finalize-wizard scope-broadening probe.';
      END IF;
      IF v_sqlstate <> '42501' THEN
        RAISE EXCEPTION
          'CONNECT-01 (5d): the authenticated RPC call was refused with SQLSTATE % (%) rather than 42501 insufficient_privilege — it was blocked for the wrong reason, so this assertion is not testing the grant or the in-body role gate.',
          v_sqlstate, v_ins_err;
      END IF;

      SELECT count(*) INTO v_rows_after FROM public.api_keys WHERE user_id = v_uid;
      IF v_rows_after <> v_rows_before THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5d): the refused RPC call still changed the api_keys row count for this user (% -> %). "An error was raised" is the weaker claim; a row minted anyway is the actual harm.',
          v_rows_before, v_rows_after;
      END IF;
      RAISE NOTICE 'Assertion 5d OK: authenticated holds no EXECUTE on create_wizard_strategy, the direct call is refused 42501, and no row was minted.';

      -- ---- (5d+) ANTI-VACUITY POSITIVE CONTROL on the privileged path ---------
      -- Shaped on 5b, and load-bearing for the same reason: without it, "refused"
      -- is indistinguishable from "the signature drifted" or "the function is
      -- gone" — i.e. from CONNECT-A-KEY IS BROKEN, which 5d alone would
      -- green-light. Service-role-shaped call, the
      -- test_api_key_delete_atomicity.sql:261 idiom: RESET ROLE (so EXECUTE is
      -- held by ownership) plus a service_role JWT claim (so the in-body
      -- auth.role() gate admits it). Both doors must open for our own server.
      PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
      v_key_rpc := NULL;
      v_ins_err := NULL;
      BEGIN
        SELECT api_key_id INTO v_key_rpc
          FROM public.create_wizard_strategy(
            v_uid,
            'mt5',
            'cr01-rpc-privileged', 'ct', 'ct', NULL, 'dek', 'nonce', 1,
            'cr01-rpc-draft', v_session
          );
      EXCEPTION WHEN OTHERS THEN
        v_ins_err := SQLSTATE || ' ' || SQLERRM;
      END;
      PERFORM set_config('request.jwt.claims', NULL, true);

      IF v_ins_err IS NOT NULL THEN
        RAISE EXCEPTION
          'OUTAGE (5d+): create_wizard_strategy REFUSED a service-role-shaped call (%). This is the wizard''s own connect path and the only remaining caller — a refusal here means connect-a-key is broken for every user, and it also means 5d''s negative proves nothing.',
          v_ins_err;
      END IF;
      IF v_key_rpc IS NULL THEN
        RAISE EXCEPTION
          'OUTAGE (5d+): create_wizard_strategy returned no api_key_id under a service-role-shaped call, so no row was minted and 5d''s negative is vacuous.';
      END IF;

      SELECT exchange, attested_venue INTO v_after, v_attested
        FROM public.api_keys WHERE id = v_key_rpc;
      -- The DEFINER body must still out-run the scrub trigger, or every
      -- wizard-minted key is unattested and every MT5 finalize is permanently
      -- KEY_SCOPE_CHECK_UNAVAILABLE. (Distinct from 5b: that seeded as the test
      -- session's own role; this is the REAL writer, running as its owner.)
      IF v_attested IS NULL THEN
        RAISE EXCEPTION
          'CR-01/153.6 REGRESSION (5d+): a wizard RPC minted a key with attested_venue NULL — the scrub trigger is firing for the RPC''s owner too. Every wizard key would be probed, and for MT5 that is a permanent KEY_SCOPE_CHECK_UNAVAILABLE with no remedy.';
      END IF;
      IF v_after IS DISTINCT FROM v_attested THEN
        RAISE EXCEPTION
          'CR-01/153.6 REGRESSION (5d+): the RPC minted exchange=% with attested_venue=%. The two columns MUST move together — a row where they differ is a probe skip bought without the routing label that pays for it, i.e. a genuinely free forgery.',
          v_after, v_attested;
      END IF;
      RAISE NOTICE 'Assertion 5d+ OK: the privileged path still mints a key and stores attested_venue = exchange (%), so 5d''s refusal means "shut", not "gone".', v_attested;

      -- ---- (5f/5g) THE TWIN DOOR: add_wizard_composite_key -------------------
      -- ⭐ THIS PAIR EXISTS BECAUSE ITS ABSENCE IS THE DEFECT CLASS. 5d/5d+ close
      -- ONE of two identical doors. `add_wizard_composite_key` is the same
      -- contract with a second entry point — same SECURITY DEFINER, same
      -- attested_venue stamp from the same unvalidated p_exchange, same PostgREST
      -- exposure — and before this file was extended it had NO assertion anywhere
      -- in this repository. Phase 153.6 was convened precisely because a fix
      -- landed on one twin and not the other, and the Phase 153 span verification
      -- found that class still open on 2026-08-13. Closing 5d without 5f/5g would
      -- reproduce it inside the very phase that exists to end it.
      --
      -- Structure is 5d/5d+ verbatim in intent: privilege polarity both ways,
      -- refusal with SQLSTATE exactly 42501, zero row delta, then a privileged
      -- positive so "refused" cannot mean "gone". The wizard session id is
      -- DISTINCT (v_session_c), so this exercises the 'wizcomposite:' advisory
      -- lock space and does not collide with 5d+'s 'wizdraft:' draft on
      -- strategies_user_wizard_session_uniq.
      SELECT count(*) INTO v_rows_before FROM public.api_keys WHERE user_id = v_uid;

      IF has_function_privilege('authenticated', v_composite_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5f): authenticated holds EXECUTE on add_wizard_composite_key. Migration 20260814120000 revoked it from BOTH wizard RPCs; a later migration re-granted it, or DROPped and re-CREATEd this function so Supabase pg_default_acl re-granted it silently. The composite door is open even if the single-key door is shut — that asymmetry is the exact defect class Phase 153.6 exists to end.';
      END IF;
      IF NOT has_function_privilege('service_role', v_composite_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'OUTAGE (5f): service_role lacks EXECUTE on add_wizard_composite_key — a REVOKE went one role too far and EVERY composite connect-a-key is broken. This is also the anti-vacuity control: without it, "authenticated cannot call it" would pass on a database where the function no longer exists.';
      END IF;

      PERFORM set_config('request.jwt.claims',
                         json_build_object('sub', v_uid::text, 'role', 'authenticated')::text,
                         true);
      SET LOCAL ROLE authenticated;
      v_key_rpc  := NULL;
      v_sqlstate := NULL;
      v_ins_err  := NULL;
      BEGIN
        SELECT api_key_id INTO v_key_rpc
          FROM public.add_wizard_composite_key(
            v_uid,
            'mt5',              -- the forged, probe-exempt venue
            'cr01-composite-door', 'ct', 'ct', NULL, 'dek', 'nonce', 1,
            'cr01-composite-draft', v_session_c
          );
      EXCEPTION WHEN OTHERS THEN
        v_sqlstate := SQLSTATE;
        v_ins_err  := SQLERRM;
      END;
      RESET ROLE;
      PERFORM set_config('request.jwt.claims', NULL, true);

      IF v_sqlstate IS NULL THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5f): add_wizard_composite_key was CALLED SUCCESSFULLY by an authenticated browser session. The composite twin does not validate p_exchange either, so this is a browser minting its own attested_venue on every member key of a composite and buying a skip of the finalize-wizard scope-broadening probe.';
      END IF;
      IF v_sqlstate <> '42501' THEN
        RAISE EXCEPTION
          'CONNECT-01 (5f): the authenticated composite RPC call was refused with SQLSTATE % (%) rather than 42501 insufficient_privilege — it was blocked for the wrong reason, so this assertion is not testing the grant or the in-body role gate.',
          v_sqlstate, v_ins_err;
      END IF;

      SELECT count(*) INTO v_rows_after FROM public.api_keys WHERE user_id = v_uid;
      IF v_rows_after <> v_rows_before THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5f): the refused composite RPC call still changed the api_keys row count for this user (% -> %). "An error was raised" is the weaker claim; a row minted anyway is the actual harm.',
          v_rows_before, v_rows_after;
      END IF;
      RAISE NOTICE 'Assertion 5f OK: authenticated holds no EXECUTE on add_wizard_composite_key, the direct call is refused 42501, and no row was minted.';

      -- (5g) the composite twin's anti-vacuity positive control.
      PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
      v_key_rpc := NULL;
      v_ins_err := NULL;
      BEGIN
        SELECT api_key_id INTO v_key_rpc
          FROM public.add_wizard_composite_key(
            v_uid,
            'mt5',
            'cr01-composite-privileged', 'ct', 'ct', NULL, 'dek', 'nonce', 1,
            'cr01-composite-draft', v_session_c
          );
      EXCEPTION WHEN OTHERS THEN
        v_ins_err := SQLSTATE || ' ' || SQLERRM;
      END;
      PERFORM set_config('request.jwt.claims', NULL, true);

      IF v_ins_err IS NOT NULL THEN
        RAISE EXCEPTION
          'OUTAGE (5g): add_wizard_composite_key REFUSED a service-role-shaped call (%). This is the composite wizard''s per-key writer and the only remaining caller — a refusal here means composite connect-a-key is broken for every user, and it also means 5f''s negative proves nothing.',
          v_ins_err;
      END IF;
      IF v_key_rpc IS NULL THEN
        RAISE EXCEPTION
          'OUTAGE (5g): add_wizard_composite_key returned no api_key_id under a service-role-shaped call, so no row was minted and 5f''s negative is vacuous.';
      END IF;

      SELECT exchange, attested_venue INTO v_after, v_attested
        FROM public.api_keys WHERE id = v_key_rpc;
      IF v_attested IS NULL THEN
        RAISE EXCEPTION
          'CR-01/153.6 REGRESSION (5g): add_wizard_composite_key minted a key with attested_venue NULL — the scrub trigger is firing for the RPC''s owner too. Every composite member key would be probed, and for MT5 that is a permanent KEY_SCOPE_CHECK_UNAVAILABLE with no remedy.';
      END IF;
      IF v_after IS DISTINCT FROM v_attested THEN
        RAISE EXCEPTION
          'CR-01/153.6 REGRESSION (5g): the composite RPC minted exchange=% with attested_venue=%. The two columns MUST move together — a row where they differ is a probe skip bought without the routing label that pays for it.',
          v_after, v_attested;
      END IF;
      RAISE NOTICE 'Assertion 5g OK: the privileged path still mints a composite member key and stores attested_venue = exchange (%), so 5f''s refusal means "shut", not "gone".', v_attested;
    ELSE
      RAISE NOTICE 'SKIP (5d/5f/5g): migration 20260814120000 (Phase 156 Migration B) is not applied here — api_keys.attested_venue carries the 20260811210000 marker but not this one, so authenticated legitimately still holds EXECUTE on both wizard RPCs. The RPC-door assertions enforce once the test DB catches up.';
    END IF;

    -- ---- (5e) the coupling is a CONSTRAINT, not a coincidence --------------
    -- 5d shows today''s two writers happen to keep the columns equal. That is
    -- an argument about the current bodies, and CR-01''s finding was precisely
    -- that such an argument had been written down as a security property. This
    -- asserts the invariant is ENFORCED, so a future writer (a distinct
    -- p_attested_venue, a service_role route, one column normalised and not the
    -- other) FAILS instead of quietly minting a forgeable attestation.
    --
    -- ⚠️ RUN AS THE PRIVILEGED ROLE, and that is anti-vacuity, not convenience.
    -- As `authenticated` the BEFORE INSERT trigger NULLs attested_venue first,
    -- so the CHECK is never reached and a "refused" result would be the
    -- trigger''s doing, not the constraint''s.
    v_ins_err := NULL;
    BEGIN
      INSERT INTO public.api_keys (user_id, exchange, label, api_key_encrypted, attested_venue)
      VALUES (v_uid, 'binance', 'cr01-divergent', 'x', 'mt5');
    EXCEPTION WHEN OTHERS THEN
      v_ins_err := SQLSTATE;
    END;

    IF v_ins_err IS NULL THEN
      RAISE EXCEPTION
        'CR-01/153.6 REGRESSION (5e): a privileged writer persisted exchange=binance with attested_venue=mt5. The api_keys_attested_venue_matches_exchange CHECK is missing, so an attestation can be forged WITHOUT forging the routing label — the coupling 5d relies on is back to being an accident.';
    END IF;
    IF v_ins_err <> '23514' THEN
      RAISE EXCEPTION
        'CR-01/153.6 (5e): the divergent INSERT was refused with SQLSTATE % rather than 23514 check_violation — it was blocked for the wrong reason, so this assertion is not testing the coupling constraint.',
        v_ins_err;
    END IF;
    RAISE NOTICE 'Assertion 5e OK: a privileged writer CANNOT persist attested_venue <> exchange (refused 23514) — the coupling is enforced, not incidental.';


    -- ---- (5h′) MARKER-VS-BODY CROSS-CHECK -----------------------------------
    -- ⛔ ORDERED BEFORE 5h DELIBERATELY, AND THE ORDER IS THE ASSERTION. Placed
    -- AFTER 5h this is provably DEAD CODE, which in the phase whose whole
    -- subject is decorative controls would be the worst possible thing to ship.
    -- The proof: (5h′) needs v_revoke_landed AND NOT v_revoke_live. Reaching it
    -- requires (5a″) to have stayed silent, which requires `authenticated` to
    -- HOLD EXECUTE on create_wizard_strategy; and it requires 5h to have stayed
    -- silent, which — 5h being armed, since v_revoke_landed is true — requires
    -- `authenticated` NOT to hold it. Contradiction, so it could never fire.
    --
    -- ⭐ STRICTLY STRONGER THAN (5a″), and the difference is the case that
    -- actually kills you. (5a″) infers "Migration B is live" FROM the missing
    -- privilege, so it only speaks while the ACL is still correct. After a
    -- DROP + CREATE re-granted `authenticated` AND a re-stamp dropped the id,
    -- (5a″)'s premise is false. This reads the BODY, which a re-grant does not
    -- change, so its premise is still true and it still reds. That double
    -- failure is exactly the state in which 5d/5d+/5f/5g are asleep AND the door
    -- is open — the worst state this file can be in, and the only assertion that
    -- names BOTH halves of it.
    IF v_revoke_landed AND NOT v_revoke_live THEN
      RAISE EXCEPTION
        'CR-01/156 REGRESSION (5h''): create_wizard_strategy''s body carries ZERO auth.uid(), so this database demonstrably carries migration 20260814120000 (Phase 156 Migration B) — but api_keys.attested_venue does not carry the 20260814120000 marker, so assertions 5d, 5d+, 5f and 5g SILENTLY SKIPPED with exit code 0. A comment re-stamp dropped the id. ⛔ 5h has NOT run either: after restoring the substring, re-run this gate and check the ACL on BOTH wizard signatures, because a DROP + CREATE that re-granted anon or authenticated would have been invisible for as long as the marker was missing. Restore the id in whichever migration re-stamped that comment; do not delete these assertions.';
    END IF;
    -- ---- (5h) THE ACL CLASS: the assertion that makes the REVOKE *STAY* -----
    -- ⛔ WHY THIS EXISTS. 20260814120000's `REVOKE … FROM authenticated` is NOT
    -- DURABLE. Measured (156-MEASUREMENTS.md § A4): Supabase's pg_default_acl
    -- for `public` functions granted by role `postgres` is
    --     postgres=X  anon=X  authenticated=X  service_role=X
    -- so EVERY function `postgres` creates in `public` is AUTOMATICALLY granted
    -- EXECUTE to `anon` AND `authenticated`. Any future migration that DROPs and
    -- re-CREATEs either wizard RPC silently re-grants both — no error, nothing
    -- in the diff to read. Not hypothetical: 20260812083206 did exactly that on
    -- create_wizard_strategy three days before Phase 156, and its post-verify at
    -- :867 exists BECAUSE THE AUTHOR HIT THIS FOR `anon`.
    --
    -- ⛔ A MIGRATION POST-VERIFY CANNOT CLOSE THIS. It runs ONCE, at apply, on a
    -- migration that has already shipped; the migration that reopens the door is
    -- one nobody has written yet. Only a gate in supabase/tests/test_*.sql,
    -- re-run by `sql-tests` on every PR, can. That is this block.
    --
    -- ⭐ BOTH TWINS IN ONE PLACE IS THE POINT. `anon` is asserted today only
    -- per-function and in two different files — test_wizard_session_idempotency
    -- covers create_wizard_strategy, test_wizard_composite_fence covers
    -- add_wizard_composite_key — so NO SINGLE GATE ASSERTS THE CLASS. 5h does,
    -- and the class is what this phase is about. Six assertions: two roles that
    -- must NOT hold EXECUTE and one that MUST, across both signatures.
    IF v_revoke_landed THEN
      -- Anti-vacuity for the twin: has_function_privilege on a text signature
      -- ERRORS if the function is gone, and "the composite RPC vanished" should
      -- read as itself, not as a parse failure.
      IF to_regprocedure(v_composite_sig) IS NULL THEN
        RAISE EXCEPTION
          'CONNECT-01 (5h): add_wizard_composite_key(uuid,text,text,text,text,text,text,text,integer,text,uuid) does not exist, so its ACL cannot be asserted at all. The two wizard RPCs are ONE CONTRACT WITH TWO ENTRY POINTS — if a migration dropped or re-signatured the composite twin, composite connect-a-key is broken and this gate is blind to the half it was written to cover.';
      END IF;

      IF has_function_privilege('authenticated', v_create_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5h): authenticated holds EXECUTE on create_wizard_strategy. MECHANISM: Supabase pg_default_acl for public functions granted by role postgres is postgres=X anon=X authenticated=X service_role=X, so a DROP + CREATE of a public function owned by postgres SILENTLY RE-GRANTS anon and authenticated — no error, nothing in the diff to read (it bit 20260812083206, whose post-verify at :867 exists for that reason). REMEDY: the migration that re-created this function must re-issue, in the same migration, REVOKE ALL ON FUNCTION public.create_wizard_strategy(uuid,text,text,text,text,text,text,text,integer,text,uuid,text,text) FROM PUBLIC, anon, authenticated; and GRANT EXECUTE ON FUNCTION public.create_wizard_strategy(uuid,text,text,text,text,text,text,text,integer,text,uuid,text,text) TO service_role;';
      END IF;
      IF has_function_privilege('anon', v_create_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5h): anon holds EXECUTE on create_wizard_strategy — an UNAUTHENTICATED caller can POST /rest/v1/rpc/create_wizard_strategy. MECHANISM: Supabase pg_default_acl re-grants anon on any DROP + CREATE of a public function owned by postgres (this is the exact regression 20260812083206:867 was written to catch). REMEDY: re-issue REVOKE ALL ON FUNCTION … FROM PUBLIC, anon, authenticated; and GRANT EXECUTE ON FUNCTION … TO service_role; in the migration that re-created it.';
      END IF;
      IF NOT has_function_privilege('service_role', v_create_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'OUTAGE (5h): service_role lacks EXECUTE on create_wizard_strategy — a REVOKE went one role too far and EVERY connect-a-key is broken for every user. This is also the anti-vacuity positive for the two assertions above, which both read TRUE on a database where the function no longer exists. REMEDY: GRANT EXECUTE ON FUNCTION public.create_wizard_strategy(uuid,text,text,text,text,text,text,text,integer,text,uuid,text,text) TO service_role;';
      END IF;

      IF has_function_privilege('authenticated', v_composite_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5h): authenticated holds EXECUTE on add_wizard_composite_key. MECHANISM: Supabase pg_default_acl for public functions granted by role postgres is postgres=X anon=X authenticated=X service_role=X, so a DROP + CREATE SILENTLY RE-GRANTS anon and authenticated (it bit 20260812083206, post-verify :867). ⭐ Note the single-key twin may still be correctly shut — that asymmetry is the instance-not-class failure Phase 153.6 was convened to end. REMEDY: the migration that re-created this function must re-issue, in the same migration, REVOKE ALL ON FUNCTION public.add_wizard_composite_key(uuid,text,text,text,text,text,text,text,integer,text,uuid) FROM PUBLIC, anon, authenticated; and GRANT EXECUTE ON FUNCTION public.add_wizard_composite_key(uuid,text,text,text,text,text,text,text,integer,text,uuid) TO service_role;';
      END IF;
      IF has_function_privilege('anon', v_composite_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'CONNECT-01 REGRESSION (5h): anon holds EXECUTE on add_wizard_composite_key — an UNAUTHENTICATED caller can POST /rest/v1/rpc/add_wizard_composite_key. MECHANISM: Supabase pg_default_acl re-grants anon on any DROP + CREATE of a public function owned by postgres (20260812083206:867 is the in-repo precedent). REMEDY: re-issue REVOKE ALL ON FUNCTION … FROM PUBLIC, anon, authenticated; and GRANT EXECUTE ON FUNCTION … TO service_role; in the migration that re-created it.';
      END IF;
      IF NOT has_function_privilege('service_role', v_composite_sig, 'EXECUTE') THEN
        RAISE EXCEPTION
          'OUTAGE (5h): service_role lacks EXECUTE on add_wizard_composite_key — a REVOKE went one role too far and EVERY composite connect-a-key is broken for every user. This is also the anti-vacuity positive for the two assertions above. REMEDY: GRANT EXECUTE ON FUNCTION public.add_wizard_composite_key(uuid,text,text,text,text,text,text,text,integer,text,uuid) TO service_role;';
      END IF;
      RAISE NOTICE 'Assertion 5h OK: the ACL CLASS holds — neither authenticated nor anon holds EXECUTE on EITHER wizard RPC, and service_role holds it on both. A future DROP + CREATE that lets pg_default_acl re-grant them reds here, on every PR.';
    ELSE
      RAISE NOTICE 'SKIP (5h): Migration B is not applied here — both wizard RPC bodies still carry auth.uid(), so authenticated legitimately still holds EXECUTE (the PR-A window). 5h enforces once the REVOKE lands.';
    END IF;

  ELSE
    -- ---- (5a‴) THE OUTER MARKER'S OWN DURABILITY ---------------------------
    -- ⭐ This converts THIS FILE'S OLDEST SILENT-GREEN PATH into a red, from a
    -- source no comment re-stamp can reach. Reaching this ELSE means the whole
    -- 5-block is inert. That is legitimate on a database predating
    -- 20260811210000 — and a catastrophe on one that carries Migration B, whose
    -- own §4 re-stamps this very comment and is REQUIRED to preserve the older
    -- substring. The body says Migration B landed; the comment says the block
    -- may sleep. Believe the body.
    IF v_revoke_landed THEN
      RAISE EXCEPTION
        'CR-01/156 REGRESSION (5a‴): create_wizard_strategy''s body carries ZERO auth.uid(), so migration 20260814120000 (Phase 156 Migration B) IS applied here — but the 20260811210000 marker has been dropped from the api_keys.attested_venue comment, so the ENTIRE 5a-5h block skipped with exit code 0 on a fully-migrated database. Every assertion this file makes about the RPC door, the scrub trigger and the coupling CHECK has been reporting green while asserting nothing. Restore the 20260811210000 substring in whichever migration re-stamped that comment.';
    END IF;

    -- ⚠️ TWO DISTINCT SKIPPABLE STATES, and an operator reading a skip must be
    -- able to tell WHICH. This one is the outer marker: no 20260811210000 on the
    -- attested_venue comment ⇒ migration 20260811210000 is not applied here, so
    -- the whole 5-block is inert. The other is the inner `SKIP (5d/5f/5g)` above:
    -- 20260811210000 present but 20260814120000 absent ⇒ Migration B is not
    -- applied here and only the RPC-door assertions are inert.
    RAISE NOTICE 'SKIP (5): migration 20260811210000 not yet applied here (api_keys.attested_venue carries no 20260811210000 marker comment), so the ENTIRE 5a-5h block is inert — not merely the RPC-door assertions, which have their own SKIP (5d/5f/5g) notice keyed on 20260814120000. The round-trip assertions enforce once the test DB catches up.';
  END IF;
END $$;

ROLLBACK;
