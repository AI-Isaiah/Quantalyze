-- ============================================================================
-- VAC-04 ACKNOWLEDGEMENT: the PROD body that section 4's CREATE OR REPLACE overwrites is
-- the 20261124120400 definition of public.first_hop_enqueue_sweep(). It equals the
-- committed baseline snapshot (PROD-dumped), so overwriting it is intended. MEASURED
-- 2026-11-28 with the gate's own normalizer, on the snapshot regenerated from this file:
--   node scripts/sql-body-normalize.mjs --diff-bodies \
--     supabase/schema/functions/first_hop_enqueue_sweep.sql supabase/schema/baseline.sql
-- reports one DRIFT row for first_hop_enqueue_sweep/0: PROD-side hash below, new body
-- hash 43a75596b597a5f2c34fe076a9bd487e7952160445be6193b4dc53d854c88d5c, and exactly 2
-- differing normalized lines (the sentence's tail and nothing else; a second change
-- anywhere in the body would read 6).
--
-- prod-body-ack: 5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905
--
-- The ack is EARNED only if VAC-04 on the PR reports that SAME hash for PROD. If it
-- reports a different one, PROD carries an out-of-band body: read it, fold the
-- difference in, and re-derive. Never edit the pragma to match a gate log.
--
-- ============================================================================
-- Phase 224 DEADLEFTOVERS, PR-2: drop the dead SQL leftovers (2026-11-28)
-- ============================================================================
--
-- ⚠️ OPS: merging a change to the supabase migrations directory to main applies it to
-- TEST and then to PROD with no human stop (the Production reviewer gate is gone since
-- 2026-09-23). This file drops objects on PROD. It is ONE-WAY production DDL. PR-1 (the
-- deletion of every caller of the objects below) must be merged and live on Railway and
-- Vercel first; the census taken before this merge (224-PR2-CENSUS.md) found no live
-- reference on PROD or TEST.
--
-- What this file does, in order
-- -----------------------------
--   1. DEAD-01. Drops public.get_admin_compute_jobs(integer, integer, text, text, text),
--      the only overload on PROD and TEST (census Q1). It failed on every call and its
--      only caller was deleted in PR-1.
--   2. DEAD-04. Drops public.backfill_api_keys_history_reconstructed_at() (the only
--      function that names the marker columns, census Q3), the two empty trade-read tables
--      public.allocator_trade_read_windows and public.allocator_trade_reads (0 rows on PROD
--      and TEST, census Q6), and the two api_keys columns history_reconstructed_at and
--      history_reconstruct_attempts, which takes their CHECK and column grants with them.
--      No cascading modifier anywhere in this file, and no existence-tolerant modifier on the
--      function, table and column drops (the two CHECK re-declarations keep the idiom of
--      20261026120000): an unseen dependant fails the apply and names itself, and a signature
--      mismatch is an error instead of a silent no-op. The apply goes to shared TEST first, and a failed
--      TEST apply blocks the PROD apply.
--   3. DEAD-02. Re-declares compute_jobs_kind_check and compute_jobs_kind_target_coherence
--      from their newest declaration (20261026120000 sections 1(b) and 1(c), measured: no
--      later migration declares either) without the retired compute_analytics kind.
--      FOUNDER RULING 2026-11-28, verbatim choice "Block it, delete later (Recommended)": the
--      compute_job_kinds registry row STAYS. Nothing here deletes from that table (CI's
--      reference-insert audit stays green). ADD CONSTRAINT validates every existing row, so
--      it refuses loudly if a compute_analytics job exists (census Q5: 0 on PROD and TEST).
--   4. INT-01. Redefines public.first_hop_enqueue_sweep() so its named-state sentence
--      names the contact form, and rewrites any row still holding the old sentence.
--   Z. A catalogue-only verify block.
--
-- INT-01, in detail
-- -----------------
-- FOUNDER RULING 2026-11-28, verbatim choice "Debt, fix early v1.23 (Recommended)". The
-- sweep writes one fixed sentence into strategy_analytics.computation_error when a first
-- sync was never queued and the automatic retry did not complete. Its tail named the old
-- support pointer, a channel that does not exist. Phase 222 moved computation_error_copy to
-- the contact form; this brings the sweep's sentence to the same tail, byte-equal to the
-- ELSE arm of computation_error_copy: "Retry the sync, or use the contact form if this
-- persists."
--   Re-base. The only definition of the sweep is 20261124120400 (measured: grepping every
--   migration for a CREATE of public.first_hop_enqueue_sweep names that one file), so the
--   body is copied from it byte for byte, comments included. The one change is the
--   c_named_state_copy literal. CREATE OR REPLACE keeps the function's OID, so its owner,
--   ACL and COMMENT carry over, and the COMMENT is therefore NOT re-issued. The REVOKE is
--   re-issued: it is idempotent, and it covers a lane on which the function is new.
--   The UPDATE. One exact-match statement on literal values: no FROM, no RETURNING, no
--   other column and no status filter (the sentence is the sweep's alone). It runs inside a
--   write-only DO block that reports its row count as a NOTICE and reads nothing.
--   The census found 0 matching rows on TEST and PROD on 2026-11-28 (Q8) and the count is
--   re-taken immediately before this merges. strategy_analytics is not a table the TEST
--   restore replay fills, so extract-reference-inserts --audit neither replays nor refuses
--   the UPDATE, and a schema-only restore holds no such row.
--   What the three BEFORE UPDATE triggers on strategy_analytics do to a matched row (read
--   in their snapshots). strategy_analytics_drop_stale_error_provenance sets
--   computation_error_source and computation_error_job_id to NULL when only the sentence
--   changes; the sweep writes both as NULL already, so for a row the sweep wrote it
--   changes nothing. strategy_analytics_hold_computed_at_until_success keeps computed_at
--   as it was while the status is failed or computing. strategy_analytics_stamp_computing_started
--   sets computing_started_at to NULL for any status but computing (the sweep writes NULL)
--   and keeps an existing stamp while the status stays computing. No trigger touches any
--   other column. So a matched row changes its sentence and, only if a later transition
--   gave it markers or a clock while it kept the sentence, those two markers and that
--   clock. The lane proof is arm C3 of supabase/tests/test_deadleftovers_drop.sql: it seeds a
--   matched row and a near-miss, runs a byte-copy of the statement under those triggers and
--   asserts both. The migration's own NOTICE reports the production row count.
--
-- ⛔ NO DATA CENSUS RUNS INSIDE THIS MIGRATION. Shared TEST holds PROD's catalogue and none
-- of its data, so a check that reads rows would pass on PROD and refuse on TEST (or the
-- reverse), and a failed TEST apply blocks the PROD apply. The verify block reads the
-- catalogue only (pg_proc, pg_class, pg_constraint, information_schema). The zero-row
-- precondition for the retired kind is the orchestrator's census, re-taken before merge.
--
-- What it deliberately does NOT touch: _enqueue_compute_job_internal (it keeps its retired-
-- kind guard), enqueue_poll_positions_for_all_strategies and daily_enqueue_tick (ROADMAP
-- F-8), any pg_cron registration, and the sweep's COMMENT.
--
-- Transaction control. NO explicit BEGIN/COMMIT: Supabase wraps each migration in an
-- implicit transaction, so a RAISE in the verify block rolls the whole file back. The first
-- statement is SET LOCAL lock_timeout, because the DDL here needs locks an in-flight call
-- may hold (the 04:00 UTC positions poll writes api_keys), and queueing behind one would
-- block every new call behind this statement. Merge outside 04:00-05:45 UTC.
--
-- BLAST RADIUS AND REVERSIBILITY. The rollback file,
-- supabase/migrations/down/20261128210000-rollback.sql, restores the DEFINITIONS and nothing
-- more: both functions, both trade-read tables empty, both api_keys columns with their CHECK
-- and grant, both CHECKs with the retired kind, and the 20261124120400 sweep body. The five
-- PROD values the marker columns held are not recoverable, and the INT-01 UPDATE is not
-- reversed. It is manual, off the auto-apply path.
--
-- NAME_SET_RATCHET in scripts/dump-sql-functions.ts carries two dated baseline-only rows
-- (get_admin_compute_jobs and backfill_api_keys_history_reconstructed_at). They clear only
-- when the baseline is re-dumped after the PROD apply of this file, a separate reviewed act.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ───────────── 1. DEAD-01: the admin compute-jobs RPC.
DROP FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text);

-- ───────────── 2. DEAD-04: the reconstruct marker, its backfill and the trade-read store.
-- The backfill function first: it is the only function that names the two api_keys
-- columns (census Q3). The two trade-read tables are empty on PROD and on TEST (census
-- Q6). No cascading modifier: a dependant nobody listed fails the apply and names itself. The
-- DROP COLUMN removes the CHECK api_keys_history_reconstruct_attempts_nonneg and the
-- column-level SELECT grants to authenticated together with the columns.
DROP FUNCTION public.backfill_api_keys_history_reconstructed_at();
DROP TABLE public.allocator_trade_read_windows;
DROP TABLE public.allocator_trade_reads;
ALTER TABLE public.api_keys DROP COLUMN history_reconstructed_at, DROP COLUMN history_reconstruct_attempts;

-- ───────────── 3. DEAD-02: the retired kind leaves both CHECKs (the registry row STAYS).
-- FOUNDER RULING 2026-11-28, verbatim choice "Block it, delete later (Recommended)":
-- keep the compute_analytics compute_job_kinds row, remove the kind from both CHECK
-- constraints. Both are re-declared VERBATIM from the newest declaration
-- (20261026120000 sections 1(b) and 1(c), measured: no later migration declares
-- either) with the one kind removed, so every other kind and arm survives. ADD
-- CONSTRAINT validates every existing row, so it refuses loudly if a compute_analytics
-- job exists (the census found 0 on PROD and TEST, 224-PR2-CENSUS.md Q5).
ALTER TABLE compute_jobs DROP CONSTRAINT IF EXISTS compute_jobs_kind_check;
ALTER TABLE compute_jobs ADD CONSTRAINT compute_jobs_kind_check CHECK (
  kind = ANY (ARRAY[
    'sync_trades'::text,
    'compute_portfolio'::text,
    'poll_positions'::text,
    'sync_funding'::text,
    'reconcile_strategy'::text,
    'compute_intro_snapshot'::text,
    'rescore_allocator'::text,
    'poll_allocator_positions'::text,
    'reconstruct_allocator_history'::text,
    'refresh_allocator_equity_daily'::text,
    'process_key_long'::text,
    'compute_analytics_from_csv'::text,
    'derive_broker_dailies'::text,
    'stitch_composite'::text,
    'derive_allocator_equity'::text,
    'okx_archive_rebuild'::text
  ])
);

COMMENT ON CONSTRAINT compute_jobs_kind_check ON compute_jobs IS
  'Simple list-form kind admission check. 2026-11-28 (Phase 224 DEADLEFTOVERS, DEAD-02): compute_analytics removed (retired kind, founder ruling "Block it, delete later"); its compute_job_kinds registry row stays until the later change that deletes it. Every other kind is unchanged. Re-based on 20261026120000.';

ALTER TABLE compute_jobs DROP CONSTRAINT IF EXISTS compute_jobs_kind_target_coherence;
ALTER TABLE compute_jobs ADD CONSTRAINT compute_jobs_kind_target_coherence CHECK (
  ((kind = 'compute_portfolio') AND (portfolio_id IS NOT NULL) AND (strategy_id IS NULL) AND (allocator_id IS NULL))
  OR ((kind = 'rescore_allocator') AND (allocator_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL))
  OR ((kind = ANY (ARRAY['sync_trades', 'poll_positions', 'sync_funding', 'reconcile_strategy', 'compute_intro_snapshot', 'compute_analytics_from_csv', 'derive_broker_dailies', 'stitch_composite'])) AND (strategy_id IS NOT NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL))
  OR ((kind = 'poll_allocator_positions') AND (api_key_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL))
  OR ((kind = 'reconstruct_allocator_history') AND (api_key_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL))
  OR ((kind = 'refresh_allocator_equity_daily') AND (api_key_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL))
  OR ((kind = 'derive_broker_dailies') AND (api_key_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL))
  OR ((kind = 'process_key_long') AND (strategy_id IS NOT NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL) AND (api_key_id IS NULL))
  -- 2026-07-18 (Phase 115.1): allocator-scoped compose. Same target shape as
  -- rescore_allocator (allocator_id NOT NULL, all other targets NULL).
  OR ((kind = 'derive_allocator_equity') AND (allocator_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL) AND (api_key_id IS NULL))
  -- 2026-10-26 (Phase 167.1.2.2.2.1): api_key-scoped archive rebuild. strategy_id
  -- MUST be NULL (SC-1): a strategy-scoped job would flip a published strategy to
  -- `computing` for the whole archive wait.
  OR ((kind = 'okx_archive_rebuild') AND (api_key_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL))
);

COMMENT ON CONSTRAINT compute_jobs_kind_target_coherence ON compute_jobs IS
  'Kind<->target-type coherence. 2026-11-28 (Phase 224 DEADLEFTOVERS, DEAD-02): compute_analytics removed from the strategy-scoped arm (retired kind; its registry row stays). Preserves the derive_broker_dailies api_key arm, the derive_allocator_equity allocator arm, the okx_archive_rebuild api_key arm and both retained Phase 176 kinds from 20261026120000 - copying an older def would silently drop them.';

-- ───────────── 4. INT-01: the first-hop sweep's named-state sentence names the contact form.
-- Phase 224 INT-01 (founder ruling 2026-11-28, "Debt, fix early v1.23"): the sentence the
-- sweep writes into strategy_analytics.computation_error used to end with the old support
-- pointer, a channel that does not exist. Only that tail changes; it is now byte-equal to
-- the tail of the ELSE arm of computation_error_copy. Re-based on the only definition,
-- 20261124120400, so the function is that body byte for byte except the one literal.
CREATE OR REPLACE FUNCTION public.first_hop_enqueue_sweep()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $sweep$
DECLARE
  -- The named failed state's user-visible sentence (DEC-05-E). It is DECLAREd
  -- ONCE, here, and every write below reads this constant. A fixed literal,
  -- never data: nothing a caller or a row can supply reaches computation_error.
  c_named_state_copy CONSTANT TEXT :=
    'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.';

  v_cleared   INTEGER;
  v_observed  INTEGER;
  v_reenq     INTEGER;
  v_named     INTEGER;
BEGIN
  -- ONE statement, ONE candidate predicate. The `cand` CTE is written once and
  -- shared by the clear, the observe and the re-enqueue below, so the three can
  -- never disagree about what a candidate is. Data-modifying CTEs share a
  -- snapshot: an observation this call inserts is invisible to the re-enqueue in
  -- the same call, and the 90-minute grace could not have elapsed for it anyway.
  WITH cand AS MATERIALIZED (
    SELECT s.id
      FROM public.strategies s
     WHERE s.status = 'private'
       AND EXISTS (
             SELECT 1
               FROM public.api_keys ak
              WHERE ak.id = s.api_key_id
                AND ak.is_active
                AND ak.disconnected_at IS NULL
           )
       AND NOT EXISTS (
             SELECT 1
               FROM public.compute_jobs cj
              WHERE cj.strategy_id = s.id
                 OR (cj.api_key_id = s.api_key_id
                     AND cj.status IN ('pending', 'running', 'done_pending_children', 'failed_retry')
                     AND cj.kind NOT IN ('poll_allocator_positions',
                                         'refresh_allocator_equity_daily',
                                         'reconstruct_allocator_history'))
           )
       AND NOT EXISTS (SELECT 1 FROM public.trades t WHERE t.strategy_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.csv_daily_returns d WHERE d.strategy_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.strategy_keys sk WHERE sk.strategy_id = s.id)
       AND NOT EXISTS (
             SELECT 1
               FROM public.strategy_analytics sa
              WHERE sa.strategy_id = s.id
                AND sa.computation_status <> 'pending'
           )
  ),
  -- (1) An observation whose first hop arrived late is healthy: forget it. Only
  -- an observation that has NOT been re-enqueued is forgotten; one that has is
  -- the once-only guard and is never deleted.
  cleared AS (
    DELETE FROM public.first_hop_enqueue_retries r
     WHERE r.reenqueued_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM cand c WHERE c.id = r.strategy_id)
    RETURNING r.strategy_id
  ),
  -- (2) Observe every candidate not yet observed.
  observed AS (
    INSERT INTO public.first_hop_enqueue_retries (strategy_id)
    SELECT c.id
      FROM cand c
     WHERE NOT EXISTS (
             SELECT 1 FROM public.first_hop_enqueue_retries r0 WHERE r0.strategy_id = c.id
           )
     LIMIT 100
    ON CONFLICT (strategy_id) DO NOTHING
    RETURNING strategy_id
  ),
  -- (3) Observed for more than the grace, still a candidate, not yet re-enqueued.
  due AS (
    SELECT r.strategy_id
      FROM public.first_hop_enqueue_retries r
      JOIN cand c ON c.id = r.strategy_id
     WHERE r.reenqueued_at IS NULL
       AND r.first_seen_at < now() - interval '90 minutes'
     ORDER BY r.first_seen_at
     LIMIT 25
       FOR UPDATE OF r SKIP LOCKED
  ),
  enq AS (
    INSERT INTO public.compute_jobs (strategy_id, kind, metadata)
    SELECT d.strategy_id,
           'sync_trades',
           jsonb_build_object('source', 'first-hop-sweep', 'detected_at', now())
      FROM due d
    ON CONFLICT DO NOTHING
    RETURNING id, strategy_id
  ),
  stamped AS (
    UPDATE public.first_hop_enqueue_retries r
       SET reenqueued_at = now(),
           reenqueued_job_id = e.id
      FROM enq e
     WHERE r.strategy_id = e.strategy_id
    RETURNING r.strategy_id
  )
  SELECT (SELECT count(*) FROM cleared),
         (SELECT count(*) FROM observed),
         (SELECT count(*) FROM stamped)
    INTO v_cleared, v_observed, v_reenq;

  -- (4) THE NAMED STATE, only when the retry ALSO ended without a result. A
  -- re-enqueued strategy is ripe when it has at least one failed_final job and
  -- NO job in any other status (so nothing is queued, running or retrying), and
  -- its analytics row is absent or still 'pending'. A strategy with no job row
  -- at all is NOT ripe: retention pruned the retry or someone removed it, and
  -- "the retry did not complete" would be a claim nobody measured.
  --
  -- A retry that the bridge already turned into its own 'failed' row (its
  -- curated, per-kind sentence) is KEPT, by two layers that are redundant on
  -- purpose: the admission test below excludes any row not 'pending', and the
  -- DO UPDATE's WHERE clause refuses to overwrite anything but 'pending' even
  -- if a row appears between the two.
  WITH ripe AS (
    SELECT r.strategy_id
      FROM public.first_hop_enqueue_retries r
     WHERE r.reenqueued_at IS NOT NULL
       AND r.named_state_at IS NULL
       AND EXISTS (
             SELECT 1
               FROM public.compute_jobs cjf
              WHERE cjf.strategy_id = r.strategy_id
                AND cjf.status = 'failed_final'
           )
       AND NOT EXISTS (
             SELECT 1
               FROM public.compute_jobs cjn
              WHERE cjn.strategy_id = r.strategy_id
                AND cjn.status <> 'failed_final'
           )
       AND NOT EXISTS (
             SELECT 1
               FROM public.strategy_analytics san
              WHERE san.strategy_id = r.strategy_id
                AND san.computation_status <> 'pending'
           )
     ORDER BY r.reenqueued_at
     LIMIT 25
       FOR UPDATE OF r SKIP LOCKED
  ),
  named AS (
    INSERT INTO public.strategy_analytics (strategy_id, computation_status, computation_error, computing_started_at, computation_error_source, computation_error_job_id)
    SELECT p.strategy_id, 'failed', c_named_state_copy, NULL, NULL, NULL
      FROM ripe p
    ON CONFLICT (strategy_id) DO UPDATE
       SET computation_status = EXCLUDED.computation_status,
           computation_error = EXCLUDED.computation_error,
           computing_started_at = EXCLUDED.computing_started_at,
           computation_error_source = EXCLUDED.computation_error_source,
           computation_error_job_id = EXCLUDED.computation_error_job_id
     WHERE strategy_analytics.computation_status = 'pending'
    RETURNING strategy_id
  )
  UPDATE public.first_hop_enqueue_retries r
     SET named_state_at = now()
    FROM named n
   WHERE r.strategy_id = n.strategy_id;
  GET DIAGNOSTICS v_named = ROW_COUNT;

  RETURN jsonb_build_object(
    'cleared', v_cleared,
    'observed', v_observed,
    'reenqueued', v_reenq,
    'named_state', v_named
  );
END
$sweep$;

REVOKE ALL ON FUNCTION public.first_hop_enqueue_sweep() FROM PUBLIC, anon, authenticated, service_role;

-- One exact-match UPDATE: every row still holding the old sentence gets the new one.
-- Literal values only, no FROM, no RETURNING, no other column, no status filter. It sits in a
-- WRITE-ONLY DO block whose only job is to report the row count as a NOTICE: the block reads
-- no row and raises nothing, so it cannot pass on PROD and refuse on TEST. The statement is
-- byte-equal to the one arm C3 of supabase/tests/test_deadleftovers_drop.sql runs.
DO $int01$
DECLARE
  v_rows bigint;
BEGIN
  UPDATE public.strategy_analytics SET computation_error = 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.' WHERE computation_error = 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists.';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RAISE NOTICE 'INT-01: % strategy_analytics row(s) moved from the old sentence to the contact-form sentence', v_rows;
END
$int01$;

-- ───────────── Z. Self-verify: CATALOGUE ONLY.
DO $verify$
DECLARE
  v_admin_n    integer;
  v_backfill_n integer;
  v_cols_n     integer;
  v_chk_n      integer;
  v_priv_n     integer;
  v_dep_n      integer;
  v_kind_check text;
  v_coherence  text;
  v_sw_oid     oid := to_regprocedure('public.first_hop_enqueue_sweep()');
  v_sw_n       integer;
  v_sw_secdef  boolean;
  v_sw_cfg     text[];
  v_sw_srch    text;
  v_sw_owner   text;
  v_sw_bypass  boolean;
  v_sw_super   boolean;
  v_sw_grantees text;
  v_sweep_body text;
BEGIN
  SELECT count(*) INTO v_admin_n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'get_admin_compute_jobs';
  IF v_admin_n <> 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: a public.get_admin_compute_jobs overload still exists after the drop';
  END IF;

  -- DEAD-04: the backfill, both tables, both columns and the CHECK are gone.
  SELECT count(*) INTO v_backfill_n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'backfill_api_keys_history_reconstructed_at';
  IF v_backfill_n <> 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: a public.backfill_api_keys_history_reconstructed_at overload still exists after the drop';
  END IF;
  IF to_regclass('public.allocator_trade_reads') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: public.allocator_trade_reads still exists after the drop';
  END IF;
  IF to_regclass('public.allocator_trade_read_windows') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: public.allocator_trade_read_windows still exists after the drop';
  END IF;
  SELECT count(*) INTO v_cols_n
    FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = 'api_keys'
     AND c.column_name IN ('history_reconstructed_at', 'history_reconstruct_attempts');
  IF v_cols_n <> 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: an api_keys history reconstruct marker column still exists after the drop';
  END IF;
  SELECT count(*) INTO v_chk_n
    FROM pg_constraint
   WHERE conrelid = 'public.api_keys'::regclass AND conname = 'api_keys_history_reconstruct_attempts_nonneg';
  IF v_chk_n <> 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: the CHECK api_keys_history_reconstruct_attempts_nonneg still exists after the column drop';
  END IF;
  SELECT count(*) INTO v_priv_n
    FROM information_schema.column_privileges cp
   WHERE cp.table_schema = 'public' AND cp.table_name = 'api_keys'
     AND cp.column_name IN ('history_reconstructed_at', 'history_reconstruct_attempts');
  IF v_priv_n <> 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: a column privilege on a dropped api_keys marker column still exists';
  END IF;

  -- No function in schema public names a dropped object in its executable text. `--`
  -- and block comments are stripped first. This is the only check that catches a missed
  -- plpgsql or SQL-language dependant: those are not tracked in pg_depend.
  SELECT count(*) INTO v_dep_n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND regexp_replace(regexp_replace(p.prosrc, '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')
         ~* '(get_admin_compute_jobs|backfill_api_keys_history_reconstructed_at|allocator_trade_reads|allocator_trade_read_windows|history_reconstructed_at|history_reconstruct_attempts)';
  IF v_dep_n <> 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: a function in schema public still names a dropped object';
  END IF;

  -- INT-01: the sweep names the contact form, and nothing else about it moved.
  SELECT count(*) INTO v_sw_n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'first_hop_enqueue_sweep' AND p.pronargs = 0;
  IF v_sw_n <> 1 OR v_sw_oid IS NULL THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: expected exactly one public.first_hop_enqueue_sweep() taking no arguments, so the scheduled sweep would run a stale or ambiguous body';
  END IF;
  SELECT count(*) INTO v_sw_n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'first_hop_enqueue_sweep';
  IF v_sw_n <> 1 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: public.first_hop_enqueue_sweep resolves to more than one function, so an overload carrying the default ACL could sit beside the redefined one';
  END IF;
  SELECT regexp_replace(p.prosrc, '--[^\n]*', '', 'g') INTO v_sweep_body
    FROM pg_proc p WHERE p.oid = v_sw_oid;
  IF v_sweep_body IS NULL THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: could not read the body of public.first_hop_enqueue_sweep, so the sentence checks cannot run';
  END IF;
  IF v_sweep_body ILIKE '%contact support%' THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: the sweep body still names the old support pointer, a channel that does not exist';
  END IF;
  IF position('Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or use the contact form if this persists.' IN v_sweep_body) = 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: the sweep body does not carry the contact-form sentence, so a stalled first sync would show the user no real channel';
  END IF;
  SELECT p.prosecdef, p.proconfig INTO v_sw_secdef, v_sw_cfg FROM pg_proc p WHERE p.oid = v_sw_oid;
  IF NOT v_sw_secdef THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: first_hop_enqueue_sweep is no longer SECURITY DEFINER, so it would write compute_jobs and strategy_analytics as the caller and fail for every role but the owner';
  END IF;
  SELECT c INTO v_sw_srch FROM unnest(COALESCE(v_sw_cfg, ARRAY[]::text[])) AS c WHERE c LIKE 'search_path=%';
  IF v_sw_srch IS NULL OR regexp_replace(v_sw_srch, '\s', '', 'g') <> 'search_path=public,pg_catalog' THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: first_hop_enqueue_sweep does not pin search_path to public, pg_catalog, which on a SECURITY DEFINER function is a privilege-escalation route';
  END IF;
  SELECT r.rolname, r.rolbypassrls, r.rolsuper INTO v_sw_owner, v_sw_bypass, v_sw_super
    FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.oid = v_sw_oid;
  IF v_sw_owner IS NULL OR NOT (COALESCE(v_sw_bypass, FALSE) OR COALESCE(v_sw_super, FALSE)) THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: first_hop_enqueue_sweep is owned by a role exempt from row security by neither route, so its job insert would write zero rows under FORCE ROW LEVEL SECURITY and report healthy forever';
  END IF;
  SELECT string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, ','
                    ORDER BY CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END)
    INTO v_sw_grantees
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = v_sw_oid AND a.privilege_type = 'EXECUTE';
  IF v_sw_grantees IS DISTINCT FROM v_sw_owner THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: EXECUTE on public.first_hop_enqueue_sweep is held by a role other than the owner, which could force job inserts and a user-visible failed status on demand';
  END IF;
  IF COALESCE(obj_description(v_sw_oid, 'pg_proc'), '') NOT LIKE 'Phase 227 / plan 05 (HEAL-01)%' THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: the COMMENT on first_hop_enqueue_sweep is not the Phase 227 comment, so the CREATE OR REPLACE dropped or replaced it';
  END IF;

  -- The retired kind is refused by both CHECKs. The QUOTED literal is matched: a bare
  -- substring would also match compute_analytics_from_csv and refuse every apply.
  SELECT pg_get_constraintdef(oid) INTO v_kind_check
    FROM pg_constraint
   WHERE conrelid = 'public.compute_jobs'::regclass AND conname = 'compute_jobs_kind_check';
  IF v_kind_check IS NULL OR position('''compute_analytics''' IN v_kind_check) > 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: compute_jobs_kind_check still admits the retired compute_analytics kind';
  END IF;
  IF position('''compute_analytics_from_csv''' IN v_kind_check) = 0
     OR position('''reconstruct_allocator_history''' IN v_kind_check) = 0
     OR position('''refresh_allocator_equity_daily''' IN v_kind_check) = 0
     OR position('''okx_archive_rebuild''' IN v_kind_check) = 0
     OR position('''derive_broker_dailies''' IN v_kind_check) = 0
     OR position('''derive_allocator_equity''' IN v_kind_check) = 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: a kind regressed out of compute_jobs_kind_check (re-base dropped it)';
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_coherence
    FROM pg_constraint
   WHERE conrelid = 'public.compute_jobs'::regclass AND conname = 'compute_jobs_kind_target_coherence';
  IF v_coherence IS NULL OR position('''compute_analytics''' IN v_coherence) > 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: compute_jobs_kind_target_coherence still admits the retired compute_analytics kind';
  END IF;
  IF position('''compute_analytics_from_csv''' IN v_coherence) = 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: compute_analytics_from_csv regressed out of compute_jobs_kind_target_coherence';
  END IF;
  IF position('(kind = ''derive_broker_dailies''::text) AND (api_key_id IS NOT NULL)' IN v_coherence) = 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: the derive_broker_dailies api_key arm regressed out of compute_jobs_kind_target_coherence (re-base dropped it)';
  END IF;
  IF v_coherence NOT LIKE '%okx_archive_rebuild%api_key_id IS NOT NULL%' THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: the okx_archive_rebuild api_key arm regressed out of compute_jobs_kind_target_coherence';
  END IF;
  IF v_coherence NOT LIKE '%derive_allocator_equity%allocator_id IS NOT NULL%' THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: the derive_allocator_equity allocator arm regressed out of compute_jobs_kind_target_coherence';
  END IF;
  IF position('process_key_long' IN v_coherence) = 0 OR position('stitch_composite' IN v_coherence) = 0 THEN
    RAISE EXCEPTION 'Migration 20261128210000 failed: process_key_long or stitch_composite regressed out of compute_jobs_kind_target_coherence';
  END IF;

  RAISE NOTICE 'Migration 20261128210000: first_hop_enqueue_sweep names the contact form; public.get_admin_compute_jobs, the history-reconstruct backfill, both trade-read tables and both api_keys marker columns are gone, no public function names them; compute_analytics is refused by both compute_jobs CHECKs and every other kind and arm survives.';
END
$verify$;
