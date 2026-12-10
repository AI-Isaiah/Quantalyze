-- ==========================================================================
-- Migration 20261209150000: a service-role-only snapshot of what a marked ledger
-- refresh's first hop overwrites, plus the two functions that capture and restore it.
-- Phase 269 RECOMPUTE, plan 01 (requirement DEBT-10, the SQL half).
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- A marked ledger refresh is a two-hop chain: `derive_broker_dailies` (hop 1) and then
-- `compute_analytics_from_csv` (hop 2). Hop 1 overwrites four columns of
-- strategy_analytics (data_quality_flags, series_completeness, unit_segments,
-- metrics_json_by_basis) and every basis series row it persists or heal-deletes in
-- strategy_analytics_series (kinds mtm_daily_returns, cash_settlement and
-- smoothed_mtm_daily_returns). When hop 2 then fails on a protected refresh, the figures
-- the strategy showed before the refresh must come back, and today only the two publish
-- columns do. The founder chose on 2026-08-25 (161.1-DEC D9) to snapshot hop 1's targets at
-- hop-1 entry and restore them on the hop-2 failure path.
--
-- FOUNDER RULING, 2026-12-09 (DEBT-10, "Side table"): a service-role-only table keyed to
-- the hop-1 job id (the chain id), plus SECURITY DEFINER capture and restore functions,
-- in this ONE migration.
--
-- WHY NOT THE HOP-2 JOB'S METADATA. compute_jobs carries the CHECK
-- compute_jobs_metadata_size_bounded at 8192 bytes, and the largest PROD cash series
-- measures 18054 bytes. An oversize enqueue would fail AFTER every hop-1 write had
-- landed. A side table has no such bound, and capture and restore are each ONE SQL call,
-- so a restore is one transaction and a series row's computed_at comes back exactly
-- (the upsert RPC stamps now() and could not do that).
--
-- DESIGN, each point pinned by the gate supabase/tests/test_refresh_snapshot_capture_restore.sql
-- -------------------------------------------------------------------------------------------
-- * TYPED columns, not one jsonb blob. Reading a column back out of a blob with the arrow
--   operator yields JSON null, never SQL NULL, and metrics_json_by_basis is SQL NULL on
--   every PROD key-backed strategy under a CHECK that allows only NULL or an object. One
--   column per snapshotted value removes that class: a SQL NULL stays a SQL NULL.
-- * A per-kind payload of SQL NULL means "the kind was absent at capture". The live
--   series payload is NOT NULL, so NULL is unambiguous, and a CHECK per kind ties the
--   payload and its computed_at together.
-- * analytics_row_present records whether a strategy_analytics row existed at capture.
--   When it did not, restore skips the UPDATE and still restores the series. A protected
--   refresh always has the row, so this is the fail-safe arm and not the expected one.
-- * ONCE PER CHAIN. A retried hop 1 must not re-snapshot its own half-written state, so
--   capture is one INSERT ... ON CONFLICT whose update arm fires only for a DIFFERENT
--   chain id. It answers 'captured' when it wrote (a first row, or a new chain replacing
--   an old one) and 'kept' when the same chain already holds the row.
-- * Restore refuses unless the caller's chain id owns the snapshot ('no_snapshot'), so a
--   deduped hop 2 cannot apply a snapshot it does not own, and a later chain's snapshot
--   is never applied by an earlier chain. It then refuses ('superseded', writing nothing)
--   when the live strategy_analytics.computed_at differs from the value captured, or when a
--   row exists now that did not exist at capture, because a successful compute landed since
--   and the snapshot would go back under a newer headline (review CR-01 and its round-2
--   follow-ups). The live row is read FOR UPDATE and that locked read decides, before any
--   write, so a compute's HEADLINE write cannot land between the check and the restore
--   writes. That lock alone does not cover a compute's SERIES write: the compute commits its
--   basis series row in a separate transaction BEFORE its headline, so a restore landing
--   between the two commits would pass the computed_at check, replace the compute's fresh
--   series with the pre-refresh ones, and the headline would then land on top. So the
--   restore also answers 'superseded', writing nothing, when compute_jobs holds another
--   non-terminal job (pending, running, done_pending_children or failed_retry) for the
--   strategy of a kind that writes the series or the headline (compute_analytics_from_csv,
--   derive_broker_dailies, stitch_composite; the chain's own hop-1 job is excluded, and the
--   hop-2 job is already failed_final when the worker calls the restore). A queued or
--   retrying job counts because when it succeeds it writes a newer headline over the
--   restored series. It answers 'restored' otherwise.
-- * The restore UPDATE names ONLY the four snapshotted columns. The three BEFORE UPDATE
--   triggers on strategy_analytics key on computation_error, computation_status and
--   computing_started_at (read 2026-12-09: strategy_analytics_drop_stale_error_provenance,
--   strategy_analytics_hold_computed_at_until_success, strategy_analytics_stamp_computing_started),
--   so an UPDATE that sets none of those leaves all three inert, and computation_status,
--   computed_at, computing_started_at and computation_error are not moved by it.
-- * The snapshot row is NOT deleted after a successful hop 2 or after a restore. The next
--   chain overwrites it and it cascades with the strategy (one row per strategy at most,
--   about 20 KB today), so a second restore with the same chain id is idempotent and the
--   hop-2 success path gains no write.
-- * There is NO exception handler in either function. A failure is a defect and a
--   swallowed one would be silent. Neither function decides WHEN a restore runs: the
--   worker calls it on a FINAL hop-2 failure and on the protected abort path, and that
--   decision lives in the worker (plans 03 and 04 of this phase).
-- * The restore re-writes values the producers wrote, byte for byte. It never invents a
--   verdict: the series_completeness column comment forbids backfills, and a restore
--   puts back what the producer had already decided.
--
-- NAMED RESIDUALS (founder ruling 2026-12-09, worded as the ruling words them)
-- ----------------------------------------------------------------------------
-- (1) A hop-2 job that ends `failed_final` through reclaim exhaustion never runs its
--     handler, so nothing restores it.
-- (2) Hop 1's key-level writes (`csv_daily_returns`, `allocator_equity_derived`, the
--     `api_keys` unit stamp, MT5 clock readings) are not snapshotted.
-- (3) (this phase's review, not the ruling's wording) An ORPHANED executor thread from a
--     FINAL-attempt timeout can still leave pre-refresh series under a newer headline. The
--     timeout cancels the awaiting task but not a blocking thread, so such a thread may
--     commit its series BEFORE the restore and its headline AFTER it. Its job is already
--     terminal, so the in-flight check in restore_refresh_snapshot cannot see it, and the
--     restore then replaces its series with the pre-refresh ones. A NON-final timeout is
--     transient (the job is failed_retry), and that status blocks the restore, so only the
--     final-attempt orphan remains.
-- (4) (this phase's review, not the ruling's wording) No serialising lock covers a strategy
--     with no headline row. When no row existed at capture, the FOR UPDATE on
--     strategy_analytics locks nothing, but in that branch the restore never writes the
--     headline; it only deletes and re-inserts the three basis series kinds, so a concurrent
--     first-row insert loses nothing in the headline. The series are protected by the
--     in-flight check in both branches; the row lock never covered them. Every writer of
--     those kinds runs inside a compute_analytics_from_csv, derive_broker_dailies or
--     stitch_composite job and must claim and load its inputs before its first series write,
--     while the gap between the check and the DELETE is one UPDATE on a row this
--     transaction already holds; a new-row insert racing the re-insert fails the restore
--     loudly with 23505. A shared advisory or strategies-row lock would have to be taken by
--     upsert_strategy_analytics_series_batch, the PostgREST series delete and every
--     headline upsert, and still would not span a compute's separate series and headline
--     commits, so it is not added.
--
-- OWNER AND ROW SECURITY. public.compute_jobs carries FORCE ROW LEVEL SECURITY with a
-- deny-all policy, and FORCE is the one clause under which owning the table is not an
-- exemption. restore_refresh_snapshot reads that table (the in-flight check) as its definer,
-- so the definer must be exempt from row security (rolsuper or rolbypassrls). A non-exempt
-- owner would see zero compute_jobs rows, the in-flight check would answer false, and the
-- restore would FAIL OPEN: it would write the pre-refresh series while a compute is still in
-- flight, which is exactly what that check exists to refuse. The verify block asserts the
-- owner is exempt.
--
-- DEPLOY ORDER. Until this migration is on a database, the worker's capture call fails
-- there, and a protected refresh's hop 1 fails TRANSIENT and retries. Merging
-- supabase/migrations applies to TEST and then to PROD automatically, so the worker
-- change ships behind this file.
--
-- ACL. Supabase default privileges grant EXECUTE on new functions to anon and
-- authenticated directly, and a default-grant event trigger can re-open it on a
-- CREATE (migration 20260515130001 records it). So the REVOKE names every grantee and is
-- restated after the DDL with full signatures, and the verify block asserts it. The
-- table is reachable only through the two SECURITY DEFINER functions, plus a
-- service_role SELECT for operators and the gate.
--
-- DEVIATION from the GSD schema gate, recorded as the orchestrator requires: no
-- `supabase db push` ran. This checkout's CLI is linked to PRODUCTION. A merge that
-- touches supabase/migrations applies to TEST first and then to PROD automatically once
-- TEST succeeds, with NO human gate. So this migration is proven on the throwaway
-- pg-lane and the mutation runner only, and every review it needs happens BEFORE the
-- merge. baseline-content-drift reports a SNAPSHOT_MISSING row for each new function
-- until the post-apply baseline re-dump.
--
-- Transaction style: NO explicit BEGIN or COMMIT. The migration runner wraps the file in
-- its own transaction, and the pg-lane runs these statements outside one, so nothing
-- here depends on ON COMMIT behaviour. SET LOCAL below applies to whichever transaction
-- that is. Every RAISE format string in this file is a SINGLE literal (Phase 85
-- invariant 21: no concatenation in a format slot).
--
-- The verify block at the end is CATALOGUE-ONLY (pg_proc, pg_class, pg_policy,
-- has_*_privilege, aclexplode). It reads no table's rows and raises on no data-dependent
-- condition, because TEST holds PROD's catalogue but not its data. It asserts no function
-- BODY text either: the gate's twins edit the body, and a verify that asserted it would
-- abort the twin's apply instead of letting the arm bite.
--
-- Rollback: supabase/migrations/down/20261209150000-rollback.sql (manual, never
-- auto-applied). It drops both functions and then the table.
-- ==========================================================================

SET LOCAL lock_timeout = '3s';

-- ==========================================================================
-- STEP 1: public.strategy_refresh_snapshots, the side table
-- ==========================================================================
-- Plain CREATE TABLE, not IF NOT EXISTS: the name is new, so a collision must fail loud.
-- chain_job_id has NO foreign key to compute_jobs, so job-retention deletes cannot
-- interact with it.
CREATE TABLE public.strategy_refresh_snapshots (
  strategy_id           uuid        PRIMARY KEY REFERENCES public.strategies(id) ON DELETE CASCADE,
  chain_job_id          uuid        NOT NULL,
  analytics_row_present boolean     NOT NULL,
  analytics_computed_at timestamptz,
  data_quality_flags    jsonb,
  series_completeness   text,
  unit_segments         jsonb,
  metrics_json_by_basis jsonb,
  mtm_payload           jsonb,
  mtm_computed_at       timestamptz,
  cash_payload          jsonb,
  cash_computed_at      timestamptz,
  smoothed_payload      jsonb,
  smoothed_computed_at  timestamptz,
  captured_at           timestamptz NOT NULL DEFAULT now(),
  -- The live series payload is NOT NULL, so a NULL payload here means "absent at
  -- capture", and a kind is either wholly present or wholly absent.
  CONSTRAINT strategy_refresh_snapshots_mtm_together_chk
    CHECK ((mtm_payload IS NULL) = (mtm_computed_at IS NULL)),
  CONSTRAINT strategy_refresh_snapshots_cash_together_chk
    CHECK ((cash_payload IS NULL) = (cash_computed_at IS NULL)),
  CONSTRAINT strategy_refresh_snapshots_smoothed_together_chk
    CHECK ((smoothed_payload IS NULL) = (smoothed_computed_at IS NULL))
);

COMMENT ON TABLE public.strategy_refresh_snapshots IS
  'Phase 269 DEBT-10 (migration 20261209150000): at most one row per strategy, the state a marked ledger refresh''s first hop (derive_broker_dailies) is about to overwrite, so a final hop-2 failure can put it back. Keyed to the hop-1 job id (chain_job_id, no foreign key). Holds derived, re-capturable figures only and dies with its strategy through the FK. There is NO delete-guard trigger; if one is ever added it must exempt quantalyze.sanitize_in_progress = ''on''. No user_id column, so the GDPR export does not cover it. Reachable only through the SECURITY DEFINER functions capture_refresh_snapshot and restore_refresh_snapshot; service_role holds SELECT for operators.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.strategy_id IS
  'The strategy whose figures were captured. Primary key: one snapshot per strategy. ON DELETE CASCADE.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.chain_job_id IS
  'The hop-1 compute job id that owns this snapshot (the chain id). A second capture with the same id keeps the row; a different id replaces it. A restore with any other id is refused.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.analytics_row_present IS
  'Whether a strategy_analytics row existed at capture. False means the restore skips the UPDATE and still restores the series rows.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.analytics_computed_at IS
  'strategy_analytics.computed_at at capture, the generation stamp of the headline. It moves only on a successful compute. The restore compares it with the live value and refuses (answers superseded, writes nothing) when they differ, because a success has landed since and restoring would put pre-refresh figures under a newer headline.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.data_quality_flags IS
  'strategy_analytics.data_quality_flags at capture. SQL NULL stays SQL NULL.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.series_completeness IS
  'strategy_analytics.series_completeness at capture. Restored verbatim, never derived.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.unit_segments IS
  'strategy_analytics.unit_segments at capture. SQL NULL stays SQL NULL.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.metrics_json_by_basis IS
  'strategy_analytics.metrics_json_by_basis at capture. SQL NULL stays SQL NULL (it is SQL NULL on every key-backed PROD strategy).';
COMMENT ON COLUMN public.strategy_refresh_snapshots.mtm_payload IS
  'strategy_analytics_series.payload of kind mtm_daily_returns at capture; NULL means no such row existed.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.mtm_computed_at IS
  'The computed_at of that row; NULL exactly when mtm_payload is NULL.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.cash_payload IS
  'strategy_analytics_series.payload of kind cash_settlement at capture; NULL means no such row existed.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.cash_computed_at IS
  'The computed_at of that row; NULL exactly when cash_payload is NULL.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.smoothed_payload IS
  'strategy_analytics_series.payload of kind smoothed_mtm_daily_returns at capture; NULL means no such row existed.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.smoothed_computed_at IS
  'The computed_at of that row; NULL exactly when smoothed_payload is NULL.';
COMMENT ON COLUMN public.strategy_refresh_snapshots.captured_at IS
  'When the snapshot was taken.';

-- RLS: ENABLE, deliberately WITHOUT FORCE, and this is a DECISION. The only writers are
-- SECURITY DEFINER functions running as the table owner. FORCE ROW LEVEL SECURITY would
-- subject that owner to the deny-all policy below unless the owner is itself exempt (rolsuper
-- or rolbypassrls). For a non-exempt owner it would turn the capture INSERT into a
-- policy refusal that fails EVERY protected refresh. This table has no other reader or
-- writer for FORCE to protect, and a silent failure on PROD is the cost (the
-- compute_job_dedup_events migration, 20261114130000, reasons the same way).
ALTER TABLE public.strategy_refresh_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY strategy_refresh_snapshots_deny_all ON public.strategy_refresh_snapshots
  FOR ALL
  USING (false)
  WITH CHECK (false);

COMMENT ON POLICY strategy_refresh_snapshots_deny_all ON public.strategy_refresh_snapshots IS
  'Deny every row to every non-owner role. The only writers, public.capture_refresh_snapshot and public.restore_refresh_snapshot, run as the table owner, which bypasses RLS because the table is ENABLEd and not FORCEd.';

-- Grants. Supabase default privileges hand new tables to anon, authenticated and
-- service_role, so everything is revoked first and the one positive grant is restated.
-- service_role keeps SELECT only: the writers run as the table owner and need no grant,
-- so a direct service_role writer fails loud with 42501 instead of working by accident.
REVOKE ALL ON TABLE public.strategy_refresh_snapshots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.strategy_refresh_snapshots TO service_role;

-- ==========================================================================
-- STEP 2: public.capture_refresh_snapshot
-- ==========================================================================
-- Plain CREATE FUNCTION, not OR REPLACE: the name is new, so a collision fails loud.
-- ONE statement reads the four columns, the row's presence and the three kinds, and
-- writes them; the update arm fires only for a different chain id. The kind literals are
-- the values of _KIND_BY_BASIS in analytics-service/services/basis_series.py.
CREATE FUNCTION public.capture_refresh_snapshot(
  p_strategy_id  uuid,
  p_chain_job_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_strategy_id IS NULL OR p_chain_job_id IS NULL THEN
    RAISE EXCEPTION 'capture_refresh_snapshot: p_strategy_id and p_chain_job_id are both required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  INSERT INTO public.strategy_refresh_snapshots (
    strategy_id, chain_job_id, analytics_row_present, analytics_computed_at,
    data_quality_flags, series_completeness, unit_segments, metrics_json_by_basis,
    mtm_payload, mtm_computed_at,
    cash_payload, cash_computed_at,
    smoothed_payload, smoothed_computed_at
  )
  SELECT p_strategy_id, p_chain_job_id, sa.strategy_id IS NOT NULL, sa.computed_at,
         sa.data_quality_flags, sa.series_completeness, sa.unit_segments, sa.metrics_json_by_basis,
         mtm.payload, mtm.computed_at,
         cash.payload, cash.computed_at,
         smoothed.payload, smoothed.computed_at
    FROM (SELECT 1) AS one
    LEFT JOIN public.strategy_analytics sa
           ON sa.strategy_id = p_strategy_id
    LEFT JOIN public.strategy_analytics_series mtm
           ON mtm.strategy_id = p_strategy_id AND mtm.kind = 'mtm_daily_returns'
    LEFT JOIN public.strategy_analytics_series cash
           ON cash.strategy_id = p_strategy_id AND cash.kind = 'cash_settlement'
    LEFT JOIN public.strategy_analytics_series smoothed
           ON smoothed.strategy_id = p_strategy_id AND smoothed.kind = 'smoothed_mtm_daily_returns'
  ON CONFLICT (strategy_id) DO UPDATE SET
    chain_job_id          = EXCLUDED.chain_job_id,
    analytics_row_present = EXCLUDED.analytics_row_present,
    analytics_computed_at = EXCLUDED.analytics_computed_at,
    data_quality_flags    = EXCLUDED.data_quality_flags,
    series_completeness   = EXCLUDED.series_completeness,
    unit_segments         = EXCLUDED.unit_segments,
    metrics_json_by_basis = EXCLUDED.metrics_json_by_basis,
    mtm_payload           = EXCLUDED.mtm_payload,
    mtm_computed_at       = EXCLUDED.mtm_computed_at,
    cash_payload          = EXCLUDED.cash_payload,
    cash_computed_at      = EXCLUDED.cash_computed_at,
    smoothed_payload      = EXCLUDED.smoothed_payload,
    smoothed_computed_at  = EXCLUDED.smoothed_computed_at,
    captured_at           = EXCLUDED.captured_at
  WHERE public.strategy_refresh_snapshots.chain_job_id IS DISTINCT FROM EXCLUDED.chain_job_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN 'captured';
  END IF;
  RETURN 'kept';
END;
$$;

COMMENT ON FUNCTION public.capture_refresh_snapshot(uuid, uuid) IS
  'Phase 269 DEBT-10 (migration 20261209150000): snapshot, in ONE statement, the four strategy_analytics columns hop 1 of a marked ledger refresh overwrites (data_quality_flags, series_completeness, unit_segments, metrics_json_by_basis), whether the row existed, and the three basis series kinds (mtm_daily_returns, cash_settlement, smoothed_mtm_daily_returns) with their computed_at. Keyed to p_chain_job_id: a second call with the SAME chain id keeps the first snapshot (answers kept), a different chain id replaces it (answers captured). A NULL argument raises. No exception handler. Service-role only.';

-- ==========================================================================
-- STEP 3: public.restore_refresh_snapshot
-- ==========================================================================
-- Plain CREATE FUNCTION. Answers 'no_snapshot' before any write when the strategy has no
-- snapshot or the caller's chain id does not own it, and 'superseded' before any write when
-- the live headline's computed_at is no longer the captured one, the headline row did not
-- exist at capture and does now, or another compute job that writes the series or the
-- headline is in flight for the strategy. Otherwise it puts the four columns
-- back (only those four, so the three BEFORE UPDATE triggers stay inert), deletes the
-- live rows of the three kinds, and re-inserts each kind that was present at capture
-- with its snapshot payload and snapshot computed_at verbatim.
CREATE FUNCTION public.restore_refresh_snapshot(
  p_strategy_id  uuid,
  p_chain_job_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_snap         public.strategy_refresh_snapshots%ROWTYPE;
  v_live_present boolean;
  v_live_at      timestamptz;
  v_inflight     boolean;
BEGIN
  IF p_strategy_id IS NULL OR p_chain_job_id IS NULL THEN
    RAISE EXCEPTION 'restore_refresh_snapshot: p_strategy_id and p_chain_job_id are both required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO v_snap
    FROM public.strategy_refresh_snapshots
   WHERE strategy_id = p_strategy_id
     FOR UPDATE;

  IF NOT FOUND
     OR v_snap.chain_job_id IS DISTINCT FROM p_chain_job_id THEN
    RETURN 'no_snapshot';
  END IF;

  -- Compare-and-set on the headline's generation stamp. strategy_analytics.computed_at moves
  -- only on a successful compute, so a live value that differs from the captured one means a
  -- success landed after the capture (a final-attempt timeout after the headline write, a fresh
  -- compute during the marked hop 2's retry gap, or a hop-1 retry that captured after a
  -- success). Restoring then would put pre-refresh figures under a NEWER headline, so write
  -- nothing. A row that did not exist at capture and exists now is the same case (a first
  -- compute landed), so it answers superseded too. The live row is read FOR UPDATE and this
  -- locked read decides, before any write to strategy_analytics or the series rows, so a
  -- headline write cannot land between the check and the writes below: it waits for this
  -- transaction and then overwrites the restore, which is the right order. A row absent at
  -- capture and absent now restores as before.
  --
  -- That lock covers the headline write only. A compute commits its series row in a separate
  -- transaction BEFORE its headline, so it can be mid-flight with fresh series committed and
  -- its headline still to come, which the computed_at compare cannot see. The restore
  -- therefore also answers superseded, writing nothing, while compute_jobs holds another
  -- non-terminal job (pending, running, done_pending_children or failed_retry) for this
  -- strategy of a kind that writes the series or the headline. A queued or retrying job counts
  -- too: an unmarked sibling chain (sync_trades -> derive_broker_dailies ->
  -- compute_analytics_from_csv) whose derive is done and whose compute is failed_retry or
  -- pending is not running, yet when that compute succeeds it writes a newer headline over the
  -- restored series, because run_csv_strategy_analytics rewrites only the cash kind. Only
  -- failed_final and done will not write again. The kinds are the callers of
  -- persist_basis_series and upsert_strategy_analytics_series_batch: compute_analytics_from_csv
  -- (run_csv_strategy_analytics), derive_broker_dailies (strategy mode) and stitch_composite.
  -- The chain's own hop-1 job is excluded (its writes are the ones being undone). The hop-2 job
  -- is failed_final when the worker calls this, so it does not match itself.
  SELECT sa.computed_at INTO v_live_at
    FROM public.strategy_analytics sa
   WHERE sa.strategy_id = p_strategy_id
     FOR UPDATE;
  v_live_present := FOUND;

  v_inflight := EXISTS (
    SELECT 1
      FROM public.compute_jobs cj
     WHERE cj.strategy_id = p_strategy_id
       AND cj.id <> p_chain_job_id
       AND cj.status IN ('pending', 'running', 'done_pending_children', 'failed_retry')
       AND cj.kind IN ('compute_analytics_from_csv', 'derive_broker_dailies', 'stitch_composite')
  );

  IF v_inflight OR (v_live_present AND (NOT v_snap.analytics_row_present OR v_live_at IS DISTINCT FROM v_snap.analytics_computed_at)) THEN
    RETURN 'superseded';
  END IF;

  IF v_snap.analytics_row_present THEN
    UPDATE public.strategy_analytics
       SET data_quality_flags    = v_snap.data_quality_flags,
           metrics_json_by_basis = v_snap.metrics_json_by_basis,
           series_completeness   = v_snap.series_completeness,
           unit_segments         = v_snap.unit_segments
     WHERE strategy_id = p_strategy_id;
  END IF;

  DELETE FROM public.strategy_analytics_series
   WHERE strategy_id = p_strategy_id
     AND kind IN ('mtm_daily_returns', 'cash_settlement', 'smoothed_mtm_daily_returns');

  IF v_snap.mtm_payload IS NOT NULL THEN
    INSERT INTO public.strategy_analytics_series (strategy_id, kind, payload, computed_at)
    VALUES (p_strategy_id, 'mtm_daily_returns', v_snap.mtm_payload, v_snap.mtm_computed_at);
  END IF;
  IF v_snap.cash_payload IS NOT NULL THEN
    INSERT INTO public.strategy_analytics_series (strategy_id, kind, payload, computed_at)
    VALUES (p_strategy_id, 'cash_settlement', v_snap.cash_payload, v_snap.cash_computed_at);
  END IF;
  IF v_snap.smoothed_payload IS NOT NULL THEN
    INSERT INTO public.strategy_analytics_series (strategy_id, kind, payload, computed_at)
    VALUES (p_strategy_id, 'smoothed_mtm_daily_returns', v_snap.smoothed_payload, v_snap.smoothed_computed_at);
  END IF;

  RETURN 'restored';
END;
$$;

COMMENT ON FUNCTION public.restore_refresh_snapshot(uuid, uuid) IS
  'Phase 269 DEBT-10 (migration 20261209150000): put back what capture_refresh_snapshot recorded. Answers no_snapshot, writing nothing, when the strategy has no snapshot or p_chain_job_id does not own it. Answers superseded, writing nothing, when the live strategy_analytics row exists and either its computed_at differs from the captured one or the row did not exist at capture (a successful compute landed since, so a restore would put pre-refresh figures under a newer headline); the live row is read FOR UPDATE and that locked read decides before any write, so a headline write cannot land between the check and the restore writes. Also answers superseded, writing nothing, while compute_jobs holds ANOTHER non-terminal job (pending, running, done_pending_children or failed_retry) for the strategy of a kind that writes the series or the headline (compute_analytics_from_csv, derive_broker_dailies, stitch_composite; the chain''s own hop-1 job is excluded), because a compute commits its series before its headline in separate transactions. Residual: an orphaned thread of a final-attempt timeout that commits its series before the restore and its headline after it is not seen. That in-flight check reads compute_jobs, which carries FORCE ROW LEVEL SECURITY, as the function owner: the owner must be exempt from row security (rolsuper or rolbypassrls), or the check sees no rows and the restore fails open (the migration''s verify block asserts it). A row absent at capture and absent now restores. Otherwise it restores the four strategy_analytics columns (naming only those four, so computation_status, computed_at, computing_started_at and computation_error do not move), then deletes the live rows of the three basis series kinds and re-inserts each kind present at capture with its snapshot payload and computed_at verbatim, so a kind absent at capture is absent afterwards. Answers restored. Does not delete the snapshot, so a repeat with the same chain id is idempotent. A NULL argument raises. No exception handler. Service-role only. The caller (the analytics worker) decides when: on a final hop-2 failure of a protected refresh.';

-- ==========================================================================
-- STEP 4: ACL, restated for both signatures with every grantee named
-- ==========================================================================
REVOKE ALL ON FUNCTION public.capture_refresh_snapshot(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capture_refresh_snapshot(uuid, uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.restore_refresh_snapshot(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_refresh_snapshot(uuid, uuid)
  TO service_role;

-- ==========================================================================
-- STEP 5: self-verify, CATALOGUE ONLY (no table row is read, nothing raises on data)
-- ==========================================================================
DO $$
DECLARE
  v_sigs      TEXT[] := ARRAY[
    'public.capture_refresh_snapshot(uuid, uuid)',
    'public.restore_refresh_snapshot(uuid, uuid)'
  ];
  v_sig       TEXT;
  v_fn_oid    OID;
  v_tbl_oid   OID := to_regclass('public.strategy_refresh_snapshots');
  v_role      TEXT;
  v_priv      TEXT;
  v_defowner  TEXT;
  v_bypass    BOOLEAN;
  v_super     BOOLEAN;
BEGIN
  -- ----- the two functions --------------------------------------------------
  FOREACH v_sig IN ARRAY v_sigs LOOP
    v_fn_oid := to_regprocedure(v_sig);
    IF v_fn_oid IS NULL THEN
      RAISE EXCEPTION 'Migration 20261209150000: function % missing', v_sig;
    END IF;

    IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
      RAISE EXCEPTION 'Migration 20261209150000: % is NOT SECURITY DEFINER', v_sig;
    END IF;

    IF NOT COALESCE((SELECT 'search_path=public, pg_catalog' = ANY(p.proconfig)
                       FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
      RAISE EXCEPTION 'Migration 20261209150000: % missing SET search_path = public, pg_catalog', v_sig;
    END IF;

    IF NOT has_function_privilege('service_role', v_fn_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Migration 20261209150000: service_role lacks EXECUTE on % (the worker cannot call it)', v_sig;
    END IF;
    IF has_function_privilege('anon', v_fn_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Migration 20261209150000: anon can EXECUTE % (a SECURITY DEFINER function exposed through PostgREST)', v_sig;
    END IF;
    IF has_function_privilege('authenticated', v_fn_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Migration 20261209150000: authenticated can EXECUTE % (a SECURITY DEFINER function exposed through PostgREST)', v_sig;
    END IF;

    -- PUBLIC (grantee 0) must hold no EXECUTE: the grant list is explicit.
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_fn_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'Migration 20261209150000: PUBLIC still holds EXECUTE on %', v_sig;
    END IF;
  END LOOP;

  -- ----- the definer is exempt from row security ----------------------------
  -- rolsuper OR rolbypassrls, NEVER rolbypassrls alone. restore_refresh_snapshot reads
  -- compute_jobs, which carries FORCE ROW LEVEL SECURITY, under which owning the table is
  -- not an exemption, so a non-exempt owner would see no rows, the in-flight check would
  -- answer false and the restore would fail open.
  SELECT r.rolname, r.rolbypassrls, r.rolsuper
    INTO v_defowner, v_bypass, v_super
    FROM pg_proc p
    JOIN pg_roles r ON r.oid = p.proowner
   WHERE p.oid = to_regprocedure('public.restore_refresh_snapshot(uuid, uuid)');
  IF v_defowner IS NULL THEN
    RAISE EXCEPTION 'Migration 20261209150000: could not resolve the owner of public.restore_refresh_snapshot, pg_proc.proowner has no matching pg_roles row';
  END IF;
  IF NOT (COALESCE(v_bypass, FALSE) OR COALESCE(v_super, FALSE)) THEN
    RAISE EXCEPTION 'Migration 20261209150000: public.restore_refresh_snapshot is owned by role "%" (rolsuper=%, rolbypassrls=%), exempt from row security by neither route; compute_jobs carries FORCE ROW LEVEL SECURITY, so the in-flight check would see no rows and the restore would fail open', v_defowner, v_super, v_bypass;
  END IF;

  -- ----- the side table -----------------------------------------------------
  IF v_tbl_oid IS NULL THEN
    RAISE EXCEPTION 'Migration 20261209150000: public.strategy_refresh_snapshots missing';
  END IF;

  IF NOT COALESCE((SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = v_tbl_oid), false) THEN
    RAISE EXCEPTION 'Migration 20261209150000: strategy_refresh_snapshots does not have row level security enabled';
  END IF;
  IF COALESCE((SELECT c.relforcerowsecurity FROM pg_class c WHERE c.oid = v_tbl_oid), true) THEN
    RAISE EXCEPTION 'Migration 20261209150000: strategy_refresh_snapshots has row level security forced on, which would refuse its own SECURITY DEFINER writers';
  END IF;

  IF (SELECT count(*) FROM pg_policy pol WHERE pol.polrelid = v_tbl_oid) <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_policy pol
                     WHERE pol.polrelid = v_tbl_oid
                       AND pol.polname = 'strategy_refresh_snapshots_deny_all'
                       AND pol.polcmd = '*') THEN
    RAISE EXCEPTION 'Migration 20261209150000: strategy_refresh_snapshots is not governed by exactly the one deny-all FOR ALL policy';
  END IF;

  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF has_table_privilege(v_role, v_tbl_oid, v_priv) THEN
        RAISE EXCEPTION 'Migration 20261209150000: % holds % on strategy_refresh_snapshots', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;

  IF NOT has_table_privilege('service_role', v_tbl_oid, 'SELECT') THEN
    RAISE EXCEPTION 'Migration 20261209150000: service_role lacks SELECT on strategy_refresh_snapshots';
  END IF;
  IF has_table_privilege('service_role', v_tbl_oid, 'INSERT') THEN
    RAISE EXCEPTION 'Migration 20261209150000: service_role can INSERT into strategy_refresh_snapshots (the only writers are the SECURITY DEFINER functions)';
  END IF;

  RAISE NOTICE 'Migration 20261209150000: strategy_refresh_snapshots, capture_refresh_snapshot and restore_refresh_snapshot installed (catalogue verified: SECDEF, pinned search_path, service_role-only EXECUTE, definer exempt from row security, deny-all RLS without FORCE).';
END $$;

-- ==========================================================================
-- END OF MIGRATION 20261209150000
-- ==========================================================================
