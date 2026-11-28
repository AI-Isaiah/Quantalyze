-- Test: the Phase 224 DEADLEFTOVERS PR-2 migration (20261128210000_deadleftovers_drop.sql).
--
-- PR-2 is the one migration of the phase. It merges only after PR-1 (every caller
-- of the objects below deleted) is live on Railway and Vercel, and it auto-applies
-- to TEST and then PROD on merge with no human stop. This gate proves the catalogue
-- AFTER it applies: the dead objects are gone, the retired kind is refused by both
-- CHECKs while every other kind and arm survives, and the sweep names the contact
-- form. It reads the catalogue, one refused INSERT (K3) and, for INT-01's exact-match
-- UPDATE, two strategy_analytics rows it seeds itself (C3), so it passes on an empty
-- database; the file is one transaction and every seeded row rolls back.
--
-- Founder rulings (CONTEXT 2026-11-28): DEAD-02 "Block it, delete later" (the
-- compute_analytics compute_job_kinds row STAYS, so no arm asserts registry absence
-- and K4 pins the kept row), and INT-01 "Debt, fix early v1.23" (the first-hop sweep
-- names the contact form; arms C1 and C2).
--
-- No ALL N ARMS EXECUTED sentinel: this gate does not join ci.yml's anti-skip table,
-- so no workflow file grows.
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each arm carries a RED-UNDER-M twin that
-- scripts/mutation-runner executes on a throwaway pg-lane cluster. A twin that
-- removes a statement the migration's own self-verify block checks ALSO neuters
-- that check (IF FALSE THEN), or the apply would abort and no arm could be the first
-- failure. Schema: scripts/mutation-runner/GRAMMAR.md.
--
-- Usage:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_deadleftovers_drop.sql
--
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/30-fixture-strategies-status-default.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/05-fixture-wizard-composite.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","supabase/migrations/20260405061912_rls_policies.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","scripts/pg-lane/fixtures/13-fixture-csv-finalize-fold.sql","scripts/pg-lane/fixtures/39-fixture-audit-log.sql","scripts/pg-lane/fixtures/27-fixture-strategy-analytics-computation-error.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","scripts/pg-lane/fixtures/29-fixture-compute-jobs-priority.sql","scripts/pg-lane/fixtures/37-fixture-side-compute-job-kinds.sql","supabase/migrations/20260412094449_compute_jobs_admin_and_defer.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260420213754_allocator_equity_snapshots.sql","supabase/migrations/20260422101911_api_keys_disconnected_at.sql","supabase/migrations/20260510175507_process_key_long_compute_job_kinds_repair.sql","supabase/migrations/20260515114555_compute_jobs_claim_token_fencing.sql","supabase/migrations/20260522111839_csv_daily_returns.sql","supabase/migrations/20260522111858_compute_analytics_from_csv_kind.sql","supabase/migrations/20260527102050_replace_allocator_equity_snapshots.sql","supabase/migrations/20260529160000_allocator_equity_pre_terminus_flag.sql","supabase/migrations/20260602183000_b5b_api_key_delete_atomicity.sql","supabase/migrations/20260602190000_f6_wizard_session_idempotency.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","supabase/migrations/20260624120000_csv_daily_returns_per_key_axis.sql","supabase/migrations/20260708120000_sync_status_failed_final_bounce.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710130000_stitch_composite_kind.sql","supabase/migrations/20260710180000_wizard_composite.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","supabase/migrations/20260811210000_api_keys_attested_venue.sql","supabase/migrations/20260812083206_api_keys_venue_account_id.sql","supabase/migrations/20260825150000_sync_status_protect_marked_refresh.sql","supabase/migrations/20260826120000_computation_error_curated_copy.sql","supabase/migrations/20260906120000_computation_error_provenance.sql","supabase/migrations/20260922120000_api_keys_sync_status_sign_in_failed.sql","supabase/migrations/20260925120000_api_keys_account_identity.sql","supabase/migrations/20260526095850_log_audit_event_null_auth_errcode.sql","supabase/migrations/20260924233749_allocator_sync_restore_inflight_prefetch.sql","supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","scripts/pg-lane/fixtures/41-fixture-api-keys-user-id-fk.sql","supabase/migrations/20261014120000_api_keys_history_reconstruct_marker.sql","supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql","supabase/migrations/20261026120000_okx_archive_rebuild.sql","supabase/migrations/20261031120000_allocator_trade_reads.sql","supabase/migrations/20261103120000_request_allocator_holdings_sync_no_reconstruct.sql","supabase/migrations/20261124120400_first_hop_enqueue_sweep.sql","supabase/migrations/20261128210000_deadleftovers_drop.sql"]}

BEGIN;

-- ==========================================================================
-- ARM D1 — no function named get_admin_compute_jobs exists in public. Counted by
-- proname and namespace, not by one signature, so a stray overload also fails.
-- ==========================================================================
DO $d1$
DECLARE
  v_n integer;
BEGIN
  -- ARM D1 BEGIN
  -- RED-UNDER: turn the migration's DROP FUNCTION public.get_admin_compute_jobs
  --            statement into a no-op SELECT, and (LAYERED, apply survival)
  --            neuter the migration's own self-verify guard for it.
  -- RED-UNDER-M: {"arm":"D1","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"DROP FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text);","replace":"SELECT 1;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_admin_n <> 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  SELECT count(*) INTO v_n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'get_admin_compute_jobs';
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D1): % overload(s) of public.get_admin_compute_jobs still exist; PR-2 drops the function (DEAD-01), its only caller is gone since PR-1.', v_n;
  END IF;
  -- ARM D1 END
END $d1$;

-- ==========================================================================
-- ARM D2 — public.backfill_api_keys_history_reconstructed_at is gone (counted by name).
-- ==========================================================================
DO $d2$
DECLARE
  v_n integer;
BEGIN
  -- ARM D2 BEGIN
  -- RED-UNDER: turn the migration's DROP FUNCTION public.backfill_api_keys_history_reconstructed_at
  --            statement into a no-op SELECT, and (LAYERED, apply survival) neuter the
  --            migration's own self-verify guards that read the function (the by-name count
  --            and the dependant scan, whose subject is this function's own body).
  -- RED-UNDER-M: {"arm":"D2","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"DROP FUNCTION public.backfill_api_keys_history_reconstructed_at();","replace":"SELECT 1;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_backfill_n <> 0 THEN","replace":"IF FALSE THEN","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_dep_n <> 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  SELECT count(*) INTO v_n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'backfill_api_keys_history_reconstructed_at';
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D2): % overload(s) of public.backfill_api_keys_history_reconstructed_at still exist; PR-2 drops it with the marker columns it writes (DEAD-04).', v_n;
  END IF;
  -- ARM D2 END
END $d2$;

-- ==========================================================================
-- ARM D3 — public.allocator_trade_reads is gone (the dead trade-read store, empty on PROD).
-- ==========================================================================
DO $d3$
BEGIN
  -- ARM D3 BEGIN
  -- RED-UNDER: turn the migration's DROP TABLE public.allocator_trade_reads statement into a
  --            no-op SELECT, and (LAYERED, apply survival) neuter the self-verify guard for it.
  -- RED-UNDER-M: {"arm":"D3","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"DROP TABLE public.allocator_trade_reads;","replace":"SELECT 1;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF to_regclass('public.allocator_trade_reads') IS NOT NULL THEN","replace":"IF FALSE THEN","occurrences":1}]}
  IF to_regclass('public.allocator_trade_reads') IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D3): public.allocator_trade_reads still exists; PR-2 drops the dead trade-read state table (DEAD-04).';
  END IF;
  -- ARM D3 END
END $d3$;

-- ==========================================================================
-- ARM D4 — public.allocator_trade_read_windows is gone.
-- ==========================================================================
DO $d4$
BEGIN
  -- ARM D4 BEGIN
  -- RED-UNDER: turn the migration's DROP TABLE public.allocator_trade_read_windows statement
  --            into a no-op SELECT, and (LAYERED, apply survival) neuter the self-verify guard.
  -- RED-UNDER-M: {"arm":"D4","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"DROP TABLE public.allocator_trade_read_windows;","replace":"SELECT 1;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF to_regclass('public.allocator_trade_read_windows') IS NOT NULL THEN","replace":"IF FALSE THEN","occurrences":1}]}
  IF to_regclass('public.allocator_trade_read_windows') IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D4): public.allocator_trade_read_windows still exists; PR-2 drops the dead trade-read windows table (DEAD-04).';
  END IF;
  -- ARM D4 END
END $d4$;

-- ==========================================================================
-- ARM D5 — both api_keys marker columns, their CHECK and every column privilege on the two
-- names are gone. The catalogue is read by NAME, so a column re-added under either name fails.
-- ==========================================================================
DO $d5$
DECLARE
  v_cols text;
  v_chk  integer;
  v_priv integer;
BEGIN
  -- ARM D5 BEGIN
  -- RED-UNDER: turn the migration's ALTER TABLE public.api_keys DROP COLUMN statement into a
  --            no-op SELECT, and (LAYERED, apply survival) neuter its three self-verify guards
  --            (the column count, the CHECK count and the column-privilege count).
  -- RED-UNDER-M: {"arm":"D5","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"ALTER TABLE public.api_keys DROP COLUMN history_reconstructed_at, DROP COLUMN history_reconstruct_attempts;","replace":"SELECT 1;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_cols_n <> 0 THEN","replace":"IF FALSE THEN","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_chk_n <> 0 THEN","replace":"IF FALSE THEN","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_priv_n <> 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  SELECT string_agg(c.column_name, ', ' ORDER BY c.column_name) INTO v_cols
    FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = 'api_keys'
     AND c.column_name IN ('history_reconstructed_at', 'history_reconstruct_attempts');
  IF v_cols IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D5): public.api_keys still carries the marker column(s) [%]; PR-2 drops both (DEAD-04).', v_cols;
  END IF;
  SELECT count(*) INTO v_chk
    FROM pg_constraint
   WHERE conrelid = 'public.api_keys'::regclass AND conname = 'api_keys_history_reconstruct_attempts_nonneg';
  IF v_chk <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D5): the CHECK api_keys_history_reconstruct_attempts_nonneg still exists on public.api_keys.';
  END IF;
  SELECT count(*) INTO v_priv
    FROM information_schema.column_privileges cp
   WHERE cp.table_schema = 'public' AND cp.table_name = 'api_keys'
     AND cp.column_name IN ('history_reconstructed_at', 'history_reconstruct_attempts')
     AND cp.grantee = 'authenticated';
  IF v_priv <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D5): authenticated still holds % column privilege(s) on a dropped api_keys marker column.', v_priv;
  END IF;
  -- ARM D5 END
END $d5$;

-- ==========================================================================
-- ARM K1 — the kind CHECK no longer admits the retired compute_analytics kind and
-- still admits compute_analytics_from_csv, the two retained Phase 176 kinds and
-- okx_archive_rebuild. The QUOTED literal is matched, because a bare substring also
-- matches compute_analytics_from_csv.
-- ==========================================================================
DO $k1$
DECLARE
  v_def text;
  v_why text;
BEGIN
  -- ARM K1 BEGIN
  -- RED-UNDER: put 'compute_analytics' back into the migration's compute_jobs_kind_check
  --            array, and (LAYERED, apply survival) neuter the migration's own
  --            self-verify guard for it.
  -- RED-UNDER-M: {"arm":"K1","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"    'sync_trades'::text,\n    'compute_portfolio'::text,","replace":"    'sync_trades'::text,\n    'compute_analytics'::text,\n    'compute_portfolio'::text,","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_kind_check IS NULL OR position('''compute_analytics''' IN v_kind_check) > 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
   WHERE conrelid = 'public.compute_jobs'::regclass AND conname = 'compute_jobs_kind_check';
  -- ONE raise per arm: a neuter (K3's twin) replaces the arm's first RAISE only, so an arm
  -- that must be neutered by another arm's twin has exactly one.
  v_why := CASE
    WHEN v_def IS NULL THEN
      'compute_jobs_kind_check does not exist on public.compute_jobs.'
    WHEN position('''compute_analytics''' IN v_def) > 0 THEN
      'compute_jobs_kind_check still admits the retired compute_analytics kind (Phase 224 DEAD-02), so a retired-kind job can still be inserted.'
    WHEN position('''compute_analytics_from_csv''' IN v_def) = 0
      OR position('''reconstruct_allocator_history''' IN v_def) = 0
      OR position('''refresh_allocator_equity_daily''' IN v_def) = 0
      OR position('''okx_archive_rebuild''' IN v_def) = 0 THEN
      'compute_jobs_kind_check lost a kind that must stay admitted (compute_analytics_from_csv, reconstruct_allocator_history, refresh_allocator_equity_daily or okx_archive_rebuild); the re-base dropped it.'
  END;
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (K1): %', v_why;
  END IF;
  -- ARM K1 END
END $k1$;

-- ==========================================================================
-- ARM K2 — the coherence CHECK's strategy arm lacks the retired kind, and the api_key
-- arms for derive_broker_dailies, okx_archive_rebuild and both retained Phase 176
-- kinds plus the derive_allocator_equity allocator arm are all still present.
-- ==========================================================================
DO $k2$
DECLARE
  v_def text;
  v_why text;
BEGIN
  -- ARM K2 BEGIN
  -- RED-UNDER: put 'compute_analytics' back into the strategy arm of the migration's
  --            compute_jobs_kind_target_coherence, and (LAYERED, apply survival)
  --            neuter the migration's own self-verify guard for it.
  -- RED-UNDER-M: {"arm":"K2","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"ARRAY['sync_trades', 'poll_positions',","replace":"ARRAY['sync_trades', 'compute_analytics', 'poll_positions',","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_coherence IS NULL OR position('''compute_analytics''' IN v_coherence) > 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
   WHERE conrelid = 'public.compute_jobs'::regclass AND conname = 'compute_jobs_kind_target_coherence';
  -- ONE raise per arm: see K1.
  v_why := CASE
    WHEN v_def IS NULL THEN
      'compute_jobs_kind_target_coherence does not exist on public.compute_jobs.'
    WHEN position('''compute_analytics''' IN v_def) > 0 THEN
      'compute_jobs_kind_target_coherence still names the retired compute_analytics kind in its strategy arm (Phase 224 DEAD-02).'
    WHEN position('(kind = ''derive_broker_dailies''::text) AND (api_key_id IS NOT NULL)' IN v_def) = 0
      OR position('(kind = ''okx_archive_rebuild''::text) AND (api_key_id IS NOT NULL)' IN v_def) = 0
      OR position('(kind = ''reconstruct_allocator_history''::text) AND (api_key_id IS NOT NULL)' IN v_def) = 0
      OR position('(kind = ''refresh_allocator_equity_daily''::text) AND (api_key_id IS NOT NULL)' IN v_def) = 0 THEN
      'an api_key arm (derive_broker_dailies, okx_archive_rebuild, reconstruct_allocator_history or refresh_allocator_equity_daily) is missing from compute_jobs_kind_target_coherence; the re-base dropped it.'
    WHEN position('(kind = ''derive_allocator_equity''::text) AND (allocator_id IS NOT NULL)' IN v_def) = 0 THEN
      'the derive_allocator_equity allocator arm is missing from compute_jobs_kind_target_coherence; the re-base dropped it.'
  END;
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (K2): %', v_why;
  END IF;
  -- ARM K2 END
END $k2$;

-- ==========================================================================
-- ARM K3 — an INSERT of a compute_analytics job with a strategy target is refused
-- with SQLSTATE 23514 by one of the two kind CHECKs. The target is a random uuid: a
-- CHECK is evaluated before the foreign keys, so a refusal here is the CHECK, and an
-- admitted row would instead end in a 23503 that this arm also reports.
-- ==========================================================================
DO $k3$
DECLARE
  v_state  text;
  v_cname  text;
  v_raised boolean := false;
BEGIN
  -- ARM K3 BEGIN
  -- RED-UNDER: put 'compute_analytics' back into BOTH arrays of the migration (the kind
  --            CHECK and the coherence strategy arm), neuter both of the migration's
  --            self-verify guards, and neuter K1 and K2 (they read the same arrays
  --            and would otherwise be the first failure).
  -- RED-UNDER-M: {"arm":"K3","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"    'sync_trades'::text,\n    'compute_portfolio'::text,","replace":"    'sync_trades'::text,\n    'compute_analytics'::text,\n    'compute_portfolio'::text,","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"ARRAY['sync_trades', 'poll_positions',","replace":"ARRAY['sync_trades', 'compute_analytics', 'poll_positions',","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_kind_check IS NULL OR position('''compute_analytics''' IN v_kind_check) > 0 THEN","replace":"IF FALSE THEN","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_coherence IS NULL OR position('''compute_analytics''' IN v_coherence) > 0 THEN","replace":"IF FALSE THEN","occurrences":1}],"neuter":[{"arm":"K1"},{"arm":"K2"}]}
  BEGIN
    INSERT INTO public.compute_jobs (kind, strategy_id) VALUES ('compute_analytics', gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_cname = CONSTRAINT_NAME;
    v_raised := true;
  END;
  IF NOT v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (K3): a compute_analytics job with a strategy target was INSERTED; the retired kind must be refused by compute_jobs_kind_check and compute_jobs_kind_target_coherence.';
  END IF;
  IF v_state IS DISTINCT FROM '23514' OR v_cname NOT IN ('compute_jobs_kind_check', 'compute_jobs_kind_target_coherence') THEN
    RAISE EXCEPTION 'TEST FAILED (K3): the compute_analytics INSERT was refused with SQLSTATE % on constraint %, expected 23514 on compute_jobs_kind_check or compute_jobs_kind_target_coherence.', COALESCE(v_state, 'NULL'), COALESCE(v_cname, 'NULL');
  END IF;
  -- ARM K3 END
END $k3$;

-- ==========================================================================
-- ARM K4 — the compute_job_kinds row named compute_analytics still exists. FOUNDER
-- RULING 2026-11-28, verbatim choice "Block it, delete later (Recommended)": the
-- registry row stays and a later change removes it, so nothing in PR-2 deletes it
-- (CI's reference-insert audit stays green).
-- ==========================================================================
DO $k4$
BEGIN
  -- ARM K4 BEGIN
  -- RED-UNDER: delete the compute_analytics row from compute_job_kinds on the live database.
  -- RED-UNDER-M: {"arm":"K4","apply":[{"kind":"sql","stmt":"DELETE FROM compute_job_kinds WHERE name = 'compute_analytics'"}]}
  IF NOT EXISTS (SELECT 1 FROM public.compute_job_kinds WHERE name = 'compute_analytics') THEN
    RAISE EXCEPTION 'TEST FAILED (K4): the compute_analytics row is gone from public.compute_job_kinds; the founder ruling keeps it until the later change that deletes the retired kind from the registry, so PR-2 must not remove it.';
  END IF;
  -- ARM K4 END
END $k4$;

-- ==========================================================================
-- ARM C1 — INT-01. The comment-stripped definition of public.first_hop_enqueue_sweep()
-- contains no old support pointer, case-insensitively. That pointer named a channel that
-- does not exist; the contact form is the one that does. A NULL definition (the function
-- is missing) is a failure too, so a lane without the function cannot pass vacuously.
-- ==========================================================================
DO $c1$
DECLARE
  v_def text;
BEGIN
  -- ARM C1 BEGIN
  -- RED-UNDER: put the old support pointer back into the sweep's sentence (the migration's
  --            c_named_state_copy literal), and (LAYERED, apply survival) neuter the
  --            migration's own two self-verify sentence guards, or the apply aborts and no
  --            arm can be the first failure.
  -- RED-UNDER-M: {"arm":"C1","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"c_named_state_copy CONSTANT TEXT :=\n    'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.'","replace":"c_named_state_copy CONSTANT TEXT :=\n    'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists.'","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF v_sweep_body ILIKE '%contact support%' THEN","replace":"IF FALSE THEN","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF position('Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.' IN v_sweep_body) = 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  v_def := regexp_replace(pg_get_functiondef(to_regprocedure('public.first_hop_enqueue_sweep()')), '--[^\n]*', '', 'g');
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (C1): public.first_hop_enqueue_sweep() does not exist, so the named-state sentence cannot be read.';
  END IF;
  IF v_def ILIKE '%contact support%' THEN
    RAISE EXCEPTION 'TEST FAILED (C1): the first-hop sweep still offers a support channel that does not exist in its named-state sentence; the contact form is the one that does (Phase 224 INT-01).';
  END IF;
  -- ARM C1 END
END $c1$;

-- ==========================================================================
-- ARM C2 — INT-01. The same comment-stripped definition contains the exact new sentence,
-- whose tail is byte-equal to the ELSE arm of computation_error_copy. C1 must precede C2:
-- under C1's twin C2 would also fail, and the first failure has to name C1.
-- ==========================================================================
DO $c2$
DECLARE
  v_def      text;
  c_expected CONSTANT text := 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.';
BEGIN
  -- ARM C2 BEGIN
  -- RED-UNDER: change the sweep's sentence tail in the migration to `Retry the sync if this
  --            persists.` (no channel, and not the banned phrase, so C1 still passes), and
  --            (LAYERED, apply survival) neuter the migration's exact-sentence self-verify guard.
  -- RED-UNDER-M: {"arm":"C2","apply":[{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"c_named_state_copy CONSTANT TEXT :=\n    'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.'","replace":"c_named_state_copy CONSTANT TEXT :=\n    'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync if this persists.'","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261128210000_deadleftovers_drop.sql","find":"IF position('Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.' IN v_sweep_body) = 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  v_def := regexp_replace(pg_get_functiondef(to_regprocedure('public.first_hop_enqueue_sweep()')), '--[^\n]*', '', 'g');
  IF v_def IS NULL OR position(c_expected IN v_def) = 0 THEN
    RAISE EXCEPTION 'TEST FAILED (C2): the first-hop sweep does not carry the exact named-state sentence [%] (Phase 224 INT-01), so a stalled first sync would show the user no real channel.', c_expected;
  END IF;
  -- ARM C2 END
END $c2$;


-- ==========================================================================
-- ARM C3 — INT-01. The migration's exact-match UPDATE moves a row holding the old sentence
-- to the new one and leaves a near-miss row (the old sentence plus one trailing space)
-- untouched. The statement below is the migration's INT-01 UPDATE, byte for byte, plus one
-- conjunct, `AND strategy_id = ANY (v_seeded)`, which D-05 (analytics-service/tests/
-- test_sql_gate_scoped_updates.py) requires of every strategy_analytics UPDATE in this corpus
-- (the migration cannot be replayed over rows seeded here), so it is run under the real
-- strategy_analytics BEFORE UPDATE triggers of the apply list. The matched row is seeded
-- failed, as the sweep writes it. The UPDATE runs in a handler and is judged after its END
-- (lint rule R1).
-- ==========================================================================
DO $c3$
DECLARE
  v_run    text := replace(gen_random_uuid()::text, '-', '');
  u_c3     uuid := gen_random_uuid();
  s_hit    uuid;
  s_near   uuid;
  c_old    CONSTANT text := 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists.';
  c_new    CONSTANT text := 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.';
  v_err    text;
  v_rows   bigint;
  v_hit    text;
  v_near   text;
  v_seeded uuid[];
BEGIN
  -- SETUP C3 BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (u_c3, '00000000-0000-0000-0000-000000000000', 'int01-' || v_run || '@quantalyze.test', now(), now());
  INSERT INTO profiles (id, display_name, email, role)
  VALUES (u_c3, 'int01', 'int01-' || v_run || '@quantalyze.test', 'manager')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
  INSERT INTO strategies (user_id, name, status) VALUES (u_c3, 'int01 matched', 'private') RETURNING id INTO s_hit;
  INSERT INTO strategies (user_id, name, status) VALUES (u_c3, 'int01 near miss', 'private') RETURNING id INTO s_near;
  INSERT INTO public.strategy_analytics (strategy_id, computation_status, computation_error)
  VALUES (s_hit, 'failed', c_old), (s_near, 'failed', c_old || ' ');
  v_seeded := ARRAY[s_hit, s_near];
  BEGIN
    UPDATE public.strategy_analytics SET computation_error = 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.' WHERE computation_error = 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists.' AND strategy_id = ANY (v_seeded);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  SELECT a.computation_error INTO v_hit FROM public.strategy_analytics a WHERE a.strategy_id = s_hit;
  SELECT a.computation_error INTO v_near FROM public.strategy_analytics a WHERE a.strategy_id = s_near;
  -- SETUP C3 END
  -- ARM C3 BEGIN
  -- RED-UNDER: add a CHECK on strategy_analytics that refuses the new sentence on the live
  --            database, after the apply, so the UPDATE the migration runs cannot land.
  -- RED-UNDER-M: {"arm":"C3","apply":[{"kind":"sql","stmt":"ALTER TABLE public.strategy_analytics ADD CONSTRAINT int01_twin_refuse_new_sentence CHECK (computation_error IS NULL OR computation_error NOT LIKE '%use the contact form%') NOT VALID"}]}
  IF v_err IS NOT NULL OR v_rows IS NULL OR v_rows < 1 OR v_hit IS DISTINCT FROM c_new OR v_near IS DISTINCT FROM c_old || ' ' THEN
    RAISE EXCEPTION 'TEST FAILED (C3): the INT-01 exact-match UPDATE must move the seeded old-sentence row to the contact-form sentence and leave the near-miss row alone; the UPDATE raised % (NULL = none), reported % row(s) (at least 1 expected), the matched row reads [%] and the near-miss row reads [%].', COALESCE(v_err, 'NULL'), v_rows, v_hit, v_near;
  END IF;
  -- ARM C3 END
END $c3$;

ROLLBACK;
