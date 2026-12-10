-- Test: a marked ledger refresh's hop-1 snapshot is captured once per chain and restored whole.
-- Phase 269 RECOMPUTE, plan 01 (requirement DEBT-10, the SQL half).
-- Guards migration 20261209150000_refresh_snapshot.sql.
--
-- Background
-- ----------
-- Hop 1 of a marked ledger refresh (`derive_broker_dailies`) overwrites four columns of
-- strategy_analytics (data_quality_flags, series_completeness, unit_segments,
-- metrics_json_by_basis) and the basis series rows of strategy_analytics_series (kinds
-- mtm_daily_returns, cash_settlement, smoothed_mtm_daily_returns). When hop 2 then fails on a
-- protected refresh, the figures from before the refresh must come back. The founder ruled on
-- 2026-12-09 that the transport is a service-role-only side table keyed to the hop-1 job id
-- (the chain id) plus two SECURITY DEFINER functions: capture_refresh_snapshot (hop 1 entry)
-- and restore_refresh_snapshot (a final hop-2 failure). This gate proves the SQL half; the
-- worker's calls are plans 03 and 04.
--
-- Arms (LISTED and EXECUTED in this order; the order is LOAD-BEARING because each twin's
-- FIRST `TEST FAILED (N)` must name its own arm, so an arm can only depend on arms listed
-- before it). The shared scenario below the helpers captures a strategy under chain A,
-- simulates hop 1 and hop 2's cash persist overwriting everything, then restores with chain A.
--   RESTORE-ABSENT  the kind absent at capture (smoothed_mtm_daily_returns, which the simulated
--           hop 1 then wrote) has no row after the restore.
--   RESTORE-PRESENT  the restore answered 'restored'; the mtm row the simulated hop 1 deleted
--           and the cash row it overwrote each come back exactly once with the captured payload.
--   RESTORE-COLUMNS  the four strategy_analytics columns equal their captured values, a SQL NULL
--           staying a SQL NULL and never becoming JSON null.
--   RESTORE-COMPUTED-AT  the restored series rows carry the captured computed_at, not now() and
--           not the overwrite's value.
--   RESTORE-SCOPE  the restore moved nothing but its four columns: every other column of the
--           strategy_analytics row (status, computed_at, computing_started_at, computation_error
--           where the lane has it) equals its value just before the restore.
--   NEW-CHAIN  a capture for a DIFFERENT chain id replaces the snapshot. ORDERED BEFORE
--           RETRY-KEEPS on purpose: the NEW-CHAIN twin makes a second capture answer 'kept', and
--           no earlier arm re-captures a strategy, so this arm is the first to fail.
--   RETRY-KEEPS  a second capture for the SAME chain id keeps the first snapshot.
--   NO-SNAPSHOT  a restore with a chain id that does not own the snapshot, or for a strategy with
--           no snapshot, answers 'no_snapshot' and writes nothing.
--   SUPERSEDED  a restore after a newer success landed (the live strategy_analytics.computed_at is
--           no longer the captured one) answers 'superseded' and writes nothing (review CR-01).
--   SUPERSEDED-NEW-ROW  a strategy captured with no strategy_analytics row whose headline then
--           appears answers 'superseded' and writes nothing; a row absent at capture and now still
--           restores (round-2 fail-open).
--   SUPERSEDED-INFLIGHT-WRITER  a restore while another compute job that writes the series or the
--           headline (compute_analytics_from_csv, derive_broker_dailies, stitch_composite) is running
--           or done_pending_children for the strategy (the in-flight statuses; see
--           SUPERSEDED-QUEUED-WRITER for the queued ones) answers 'superseded' and writes nothing; once
--           the job is gone the same restore answers 'restored'. A compute commits its series before
--           its headline in separate transactions, so the computed_at compare alone cannot see it.
--   SUPERSEDED-QUEUED-WRITER  the same for a writer job that is not running yet or again: a
--           compute_analytics_from_csv in failed_retry or pending (an unmarked sibling chain whose
--           derive is done) answers 'superseded' and writes nothing, because when it later succeeds
--           it writes a newer headline over restored series. Every non-terminal status blocks.
--   INFLIGHT-OTHER-STRATEGY  an in-flight writer job of ANOTHER strategy does not block the restore.
--   INFLIGHT-STATUS  a failed_final or done writer job of this strategy does not block it (the two
--           terminal statuses; the hop-2 job itself is failed_final when the restore runs).
--   INFLIGHT-KIND  a running job of a kind that writes neither the series nor the headline
--           (sync_trades, reconcile_strategy) does not block it.
--   INFLIGHT-CHAIN-EXCLUDED  the chain's own hop-1 job (its id is the chain id), even running or
--           done_pending_children, does not block it: its writes are the ones being undone.
--   LOCK-BEFORE-WRITE  the restore reads the live strategy_analytics row FOR UPDATE and answers
--           superseded from that locked read before any write (round-2 time-of-check race). A
--           single-session gate cannot interleave a second writer, so this arm pins the order
--           structurally in the comment-stripped function body.
--   ACL-CAPTURE  capture_refresh_snapshot is SECURITY DEFINER with a pinned search_path and EXECUTE
--           for service_role only (not anon, authenticated or PUBLIC).
--   ACL-RESTORE  the same for restore_refresh_snapshot.
--   TABLE   strategy_refresh_snapshots has RLS enabled and NOT forced, exactly one deny-all policy,
--           no PUBLIC/anon/authenticated privilege, and service_role SELECT only.
--
-- Every `TEST FAILED (N)` raise sits DIRECTLY in the DO body (the mutation runner reads an
-- identity only from a single-frame `inline_code_block` raise); the pg_temp helpers return
-- values and never raise an identity.
--
-- Lanes. This file runs on BOTH lanes: the pg-lane under `sql-mutation` (with the setup list
-- below) and the local Supabase stack under `sql-tests` (the committed dump plus the D-F replay
-- of the migration), where the real BEFORE UPDATE triggers and the (strategy_id, kind) primary
-- key on the series table are present. It uses no dblink and no psql meta-command, so there is
-- no LANE-ONLY line. Seeds are one auth user, profile and strategy per scenario, ids are
-- gen_random_uuid(), emails end in @invalid.local, and every assertion is scoped to this file's
-- own fixture ids (shared-DB hygiene: TEST is shared with other people's CI). The file creates
-- no table. The whole file is BEGIN ... ROLLBACK.
--
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL DO block, RAISE EXCEPTION on failure.
--
-- Usage:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_refresh_snapshot_capture_restore.sql
--
-- ⭐ RED-UNDER ANNOTATIONS. Each arm carries a prose `RED-UNDER:` and a machine-readable
-- `RED-UNDER-M:` twin the mutation runner applies on a throwaway pg-lane cluster to PROVE the arm
-- reds on its own, then restores GREEN. Schema: scripts/mutation-runner/GRAMMAR.md. The setup list
-- below is the strategy_analytics + series lane: fixtures 01, 02 and 03, the bootstrap default
-- privileges (07, so the migration's REVOKE bites), the strategies RLS baseline (10) and the RLS
-- policies migration that the unit_segments migration's own verify block demands, fixture 45 for
-- metrics_json_by_basis, fixture 46 for the series payload column, fixture 47 for the compute_jobs stand-in the in-flight check reads, the two self-contained column
-- migrations that add series_completeness and unit_segments (the latter on the same chain
-- test_strategy_analytics_unit_segments.sql uses), then the migration under test.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","supabase/migrations/20260405061912_rls_policies.sql","scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql","scripts/pg-lane/fixtures/46-fixture-strategy-analytics-series-payload.sql","scripts/pg-lane/fixtures/47-fixture-compute-jobs-inflight-writers.sql","supabase/migrations/20260803150000_strategy_analytics_series_completeness.sql","supabase/migrations/20261127200000_strategy_analytics_unit_segments.sql","supabase/migrations/20261209150000_refresh_snapshot.sql"]}

BEGIN;

-- Seeds one auth user, profile and strategy. Returns the strategy id. pg_temp functions live
-- and die with this transaction and carry no arm identity.
CREATE FUNCTION pg_temp.rs_strat() RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_user  uuid := gen_random_uuid();
  v_strat uuid;
BEGIN
  INSERT INTO auth.users (id, email)
    VALUES (v_user, 'rs-' || v_user || '@invalid.local');
  INSERT INTO public.profiles (id, display_name)
    VALUES (v_user, 'rs') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.strategies (user_id, name)
    VALUES (v_user, 'rs-strat') RETURNING id INTO v_strat;
  RETURN v_strat;
END
$f$;

-- Seeds a strategy_analytics row for the strategy with the four snapshotted columns at the
-- scenario's "before" values (unit_segments and metrics_json_by_basis stay SQL NULL, the PROD
-- state of a key-backed strategy) and a status and computed_at the restore must not move.
CREATE FUNCTION pg_temp.rs_analytics(p_strat uuid) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.strategy_analytics
    (strategy_id, computation_status, computed_at, data_quality_flags, series_completeness)
  VALUES
    (p_strat, 'complete', '2026-01-05T00:00:00Z', '{"seed": "before"}'::jsonb, 'ledger_complete');
END
$f$;

-- Inserts one series row. The series table carries a payload column on the pg-lane through
-- fixture 46 and on the real schema natively.
CREATE FUNCTION pg_temp.rs_series(p_strat uuid, p_kind text, p_payload jsonb, p_at timestamptz) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.strategy_analytics_series (strategy_id, kind, payload, computed_at)
  VALUES (p_strat, p_kind, p_payload, p_at);
END
$f$;

-- The number of series rows of this strategy and kind.
CREATE FUNCTION pg_temp.rs_series_count(p_strat uuid, p_kind text) RETURNS integer
LANGUAGE sql AS $f$
  SELECT count(*)::integer FROM public.strategy_analytics_series
   WHERE strategy_id = p_strat AND kind = p_kind
$f$;

-- The character position of the single match of a regex in a comment-stripped function body, or
-- -1 when the pattern matches zero times or more than once. Returns a value, never raises.
CREATE FUNCTION pg_temp.rs_pos(p_code text, p_pat text) RETURNS integer
LANGUAGE plpgsql AS $f$
DECLARE
  v_parts text[] := regexp_split_to_array(p_code, p_pat);
BEGIN
  IF array_length(v_parts, 1) <> 2 THEN
    RETURN -1;
  END IF;
  RETURN length(v_parts[1]);
END
$f$;

-- Seeds a strategy that looks like a protected refresh whose hop 2 just failed: a strategy_analytics
-- row (flags {"seed": "before"}), a cash_settlement series row, a capture under p_chain, and then
-- the simulated hop writes over both (flags {"seed": "hop"}, payload [{"hop": 2}]). Returns the id.
CREATE FUNCTION pg_temp.rs_prepared(p_chain uuid) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_s   uuid := pg_temp.rs_strat();
  v_ans text;
BEGIN
  PERFORM pg_temp.rs_analytics(v_s);
  PERFORM pg_temp.rs_series(v_s, 'cash_settlement', '[{"date": "2026-01-02", "value": 0.02}]'::jsonb, '2026-01-04T00:00:00Z');
  v_ans := public.capture_refresh_snapshot(v_s, p_chain);
  UPDATE public.strategy_analytics SET data_quality_flags = '{"seed": "hop"}'::jsonb WHERE strategy_id = v_s;
  UPDATE public.strategy_analytics_series SET payload = '[{"hop": 2}]'::jsonb, computed_at = now()
   WHERE strategy_id = v_s AND kind = 'cash_settlement';
  RETURN v_s;
END
$f$;

-- True when the strategy still shows the simulated hop writes (a restore wrote nothing).
CREATE FUNCTION pg_temp.rs_untouched(p_strat uuid) RETURNS boolean
LANGUAGE sql AS $f$
  SELECT (SELECT data_quality_flags FROM public.strategy_analytics WHERE strategy_id = p_strat)
           IS NOT DISTINCT FROM '{"seed": "hop"}'::jsonb
     AND (SELECT payload FROM public.strategy_analytics_series
           WHERE strategy_id = p_strat AND kind = 'cash_settlement')
           IS NOT DISTINCT FROM '[{"hop": 2}]'::jsonb
$f$;

-- True when the strategy shows its captured, pre-refresh figures (a restore put them back).
CREATE FUNCTION pg_temp.rs_put_back(p_strat uuid) RETURNS boolean
LANGUAGE sql AS $f$
  SELECT (SELECT data_quality_flags FROM public.strategy_analytics WHERE strategy_id = p_strat)
           IS NOT DISTINCT FROM '{"seed": "before"}'::jsonb
     AND (SELECT payload FROM public.strategy_analytics_series
           WHERE strategy_id = p_strat AND kind = 'cash_settlement')
           IS NOT DISTINCT FROM '[{"date": "2026-01-02", "value": 0.02}]'::jsonb
$f$;

-- Inserts one compute_jobs row for the strategy. The lane's stand-in table has exactly these four
-- columns; the real table defaults the rest.
CREATE FUNCTION pg_temp.rs_job(p_strat uuid, p_kind text, p_status text, p_id uuid) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.compute_jobs (id, strategy_id, kind, status)
  VALUES (p_id, p_strat, p_kind, p_status);
END
$f$;

DO $$
DECLARE
  v_strat      uuid;
  v_chain_a    uuid := gen_random_uuid();
  v_ans        text;
  v_restore    text;
  v_n          integer;
  v_other_before jsonb;
  v_other_after  jsonb;
  v_mtm_payload  jsonb := '[{"date": "2026-01-02", "value": 0.01}]'::jsonb;
  v_cash_payload jsonb := '[{"date": "2026-01-02", "value": 0.02}]'::jsonb;
  v_mtm_at     timestamptz := '2026-01-03T00:00:00Z';
  v_cash_at    timestamptz := '2026-01-04T00:00:00Z';
  v_row        record;
  v_chain_b    uuid := gen_random_uuid();
  v_chain_c    uuid := gen_random_uuid();
  v_chain_d    uuid := gen_random_uuid();
  v_chain_e    uuid := gen_random_uuid();
  v_chain_f    uuid := gen_random_uuid();
  v_chain_g    uuid := gen_random_uuid();
  v_strat_n    uuid;
  v_strat_p    uuid;
  v_code       text;
  v_lock_pos   integer;
  v_ret_pos    integer;
  v_upd_pos    integer;
  v_del_pos    integer;
  v_strat_s    uuid;
  v_strat_i    uuid;
  v_strat_o    uuid;
  v_cj         uuid;
  v_i          integer;
  v_kind       text;
  v_stat       text;
  v_strat_b    uuid;
  v_strat_d    uuid;
  v_strat_none uuid;
  v_oid        oid;
  v_cfg        text[];
  v_secdef     boolean;
  v_rel        regclass;
  v_pol        record;
  v_privs      text;
BEGIN
  -- ===== SHARED SCENARIO ======================================================
  -- One strategy with a strategy_analytics row and series rows for mtm_daily_returns and
  -- cash_settlement (distinct payloads, distinct past computed_at) and NO smoothed row. Capture
  -- under chain A. Then simulate hop 1 and hop 2's cash persist: overwrite the four columns
  -- (an object for unit_segments and metrics_json_by_basis, which were SQL NULL), replace the
  -- cash payload and computed_at, delete the mtm row, insert a smoothed row. Then restore.
  v_strat := pg_temp.rs_strat();
  PERFORM pg_temp.rs_analytics(v_strat);
  PERFORM pg_temp.rs_series(v_strat, 'mtm_daily_returns', v_mtm_payload, v_mtm_at);
  PERFORM pg_temp.rs_series(v_strat, 'cash_settlement', v_cash_payload, v_cash_at);

  v_ans := public.capture_refresh_snapshot(v_strat, v_chain_a);
  IF v_ans IS DISTINCT FROM 'captured' THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-ABSENT): the first capture for the strategy answered % (expected captured), so no snapshot exists for the restore arms to read', v_ans;
  END IF;

  UPDATE public.strategy_analytics
     SET data_quality_flags    = '{"seed": "hop1"}'::jsonb,
         series_completeness   = 'sampled_gapped',
         unit_segments         = '{"version": 1}'::jsonb,
         metrics_json_by_basis = '{"mark_to_market": {}}'::jsonb
   WHERE strategy_id = v_strat;
  UPDATE public.strategy_analytics_series
     SET payload = '[{"hop": 2}]'::jsonb, computed_at = now()
   WHERE strategy_id = v_strat AND kind = 'cash_settlement';
  DELETE FROM public.strategy_analytics_series
   WHERE strategy_id = v_strat AND kind = 'mtm_daily_returns';
  PERFORM pg_temp.rs_series(v_strat, 'smoothed_mtm_daily_returns', '[{"hop": 1}]'::jsonb, now());

  v_other_before := (SELECT to_jsonb(sa) - 'data_quality_flags' - 'series_completeness'
                            - 'unit_segments' - 'metrics_json_by_basis'
                       FROM public.strategy_analytics sa WHERE sa.strategy_id = v_strat);
  v_restore := public.restore_refresh_snapshot(v_strat, v_chain_a);

  -- ===== ARM RESTORE-ABSENT - a kind absent at capture is absent after the restore ======
  -- The simulated hop 1 wrote a smoothed row for a strategy that had none at capture.
  -- RED-UNDER: in the migration's restore, turn the DELETE of the three kinds' live rows into a
  --            read-only PERFORM. Hop 1's new smoothed row then survives the restore, so the
  --            figures a failed refresh left behind are still on the strategy. This arm is the
  --            first in the file, so it is the first failure.
  -- RED-UNDER-M: {"arm":"RESTORE-ABSENT","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"DELETE FROM public.strategy_analytics_series","replace":"PERFORM 1 FROM public.strategy_analytics_series","occurrences":1}]}
  v_n := pg_temp.rs_series_count(v_strat, 'smoothed_mtm_daily_returns');
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-ABSENT): % smoothed_mtm_daily_returns row(s) remain after the restore, but the kind was absent at capture (expected 0)', v_n;
  END IF;

  -- ===== ARM RESTORE-PRESENT - a kind present at capture comes back exactly once ======
  -- The simulated hop 1 deleted the mtm row and overwrote the cash row.
  -- RED-UNDER: in the migration's restore, turn the mtm kind's `IF v_snap.mtm_payload IS NOT
  --            NULL THEN` guard into `IF false THEN`. The mtm row hop 1 deleted is never put
  --            back, while the DELETE still removes the live rows, so RESTORE-ABSENT stays
  --            green and this arm is the first failure.
  -- RED-UNDER-M: {"arm":"RESTORE-PRESENT","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"IF v_snap.mtm_payload IS NOT NULL THEN","replace":"IF false THEN","occurrences":1}]}
  IF v_restore IS DISTINCT FROM 'restored' THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-PRESENT): the restore with the owning chain id answered % (expected restored)', v_restore;
  END IF;
  v_n := pg_temp.rs_series_count(v_strat, 'mtm_daily_returns');
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-PRESENT): % mtm_daily_returns row(s) after the restore (expected exactly 1, the captured one)', v_n;
  END IF;
  IF (SELECT payload FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat AND kind = 'mtm_daily_returns') IS DISTINCT FROM v_mtm_payload THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-PRESENT): the restored mtm_daily_returns payload is not the captured one';
  END IF;
  v_n := pg_temp.rs_series_count(v_strat, 'cash_settlement');
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-PRESENT): % cash_settlement row(s) after the restore (expected exactly 1, the captured one)', v_n;
  END IF;
  IF (SELECT payload FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat AND kind = 'cash_settlement') IS DISTINCT FROM v_cash_payload THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-PRESENT): the restored cash_settlement payload is not the captured one (hop 2''s own cash persist is still on the strategy)';
  END IF;

  -- ===== ARM RESTORE-COLUMNS - the four columns return, SQL NULL staying SQL NULL ======
  -- unit_segments and metrics_json_by_basis were SQL NULL at capture and an object after the
  -- simulated hop 1.
  -- RED-UNDER: in the migration's restore UPDATE, drop the `metrics_json_by_basis =
  --            v_snap.metrics_json_by_basis` assignment. The series arms stay green and the
  --            by-basis figures hop 1 wrote stay on the strategy, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"RESTORE-COLUMNS","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"           metrics_json_by_basis = v_snap.metrics_json_by_basis,\n","replace":"","occurrences":1}]}
  SELECT sa.data_quality_flags, sa.series_completeness, sa.unit_segments, sa.metrics_json_by_basis
    INTO v_row
    FROM public.strategy_analytics sa WHERE sa.strategy_id = v_strat;
  IF v_row.data_quality_flags IS DISTINCT FROM '{"seed": "before"}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-COLUMNS): data_quality_flags is % after the restore, not the captured value', v_row.data_quality_flags;
  END IF;
  IF v_row.series_completeness IS DISTINCT FROM 'ledger_complete' THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-COLUMNS): series_completeness is % after the restore, not the captured value', v_row.series_completeness;
  END IF;
  IF v_row.unit_segments IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-COLUMNS): unit_segments is % after the restore, but it was SQL NULL at capture', v_row.unit_segments;
  END IF;
  IF v_row.metrics_json_by_basis IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-COLUMNS): metrics_json_by_basis is % after the restore, but it was SQL NULL at capture', v_row.metrics_json_by_basis;
  END IF;

  -- ===== ARM RESTORE-COMPUTED-AT - restored series rows keep the captured computed_at ======
  -- The simulated overwrite stamped the cash row with now(); the mtm row was deleted outright.
  -- A restore that re-inserted through the upsert RPC (which stamps now()) would fail here.
  -- RED-UNDER: in the migration's restore, insert the mtm row with `now()` instead of the
  --            snapshot's computed_at. The payload still matches, so RESTORE-PRESENT stays green,
  --            and the restored row claims it was computed during the failed refresh.
  -- RED-UNDER-M: {"arm":"RESTORE-COMPUTED-AT","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"v_snap.mtm_computed_at","replace":"now()","occurrences":1}]}
  IF (SELECT computed_at FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat AND kind = 'mtm_daily_returns') IS DISTINCT FROM v_mtm_at THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-COMPUTED-AT): the restored mtm_daily_returns computed_at is not the captured one (%)', v_mtm_at;
  END IF;
  IF (SELECT computed_at FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat AND kind = 'cash_settlement') IS DISTINCT FROM v_cash_at THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-COMPUTED-AT): the restored cash_settlement computed_at is not the captured one (%)', v_cash_at;
  END IF;

  -- ===== ARM RESTORE-SCOPE - the restore moves only its four columns ======================
  -- Every other column of the strategy_analytics row (computation_status, computed_at,
  -- computing_started_at, computation_error where the lane has it, and the rest) must equal its
  -- value read just before the restore. On the local stack this also keeps the three BEFORE UPDATE
  -- triggers honest: they key on those columns, and an UPDATE that names none of them leaves them inert.
  -- RED-UNDER: in the migration's restore UPDATE, also assign `computed_at = now()`. The four
  --            snapshotted columns and the series still restore, so every arm above stays green,
  --            and the restore silently re-stamps the strategy as freshly computed.
  -- RED-UNDER-M: {"arm":"RESTORE-SCOPE","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"unit_segments         = v_snap.unit_segments","replace":"unit_segments         = v_snap.unit_segments,\n           computed_at           = now()","occurrences":1}]}
  v_other_after := (SELECT to_jsonb(sa) - 'data_quality_flags' - 'series_completeness'
                           - 'unit_segments' - 'metrics_json_by_basis'
                      FROM public.strategy_analytics sa WHERE sa.strategy_id = v_strat);
  IF v_other_after IS DISTINCT FROM v_other_before THEN
    RAISE EXCEPTION 'TEST FAILED (RESTORE-SCOPE): the restore moved a column outside its four: before % after %', v_other_before, v_other_after;
  END IF;

  -- ===== ARM NEW-CHAIN - a capture for a different chain id replaces the snapshot =========
  -- ORDERED BEFORE RETRY-KEEPS: no earlier arm re-captures a strategy, so under this arm's twin
  -- (the second capture answers 'kept') this is the first arm to fail.
  -- RED-UNDER: in the migration's capture, replace the ON CONFLICT predicate `IS DISTINCT FROM
  --            EXCLUDED.chain_job_id` with `= EXCLUDED.chain_job_id`. The migration still applies
  --            (only the predicate changes), a new chain's capture answers 'kept' and the old
  --            chain's snapshot survives, so a refresh restores a stale chain's figures.
  -- RED-UNDER-M: {"arm":"NEW-CHAIN","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"IS DISTINCT FROM EXCLUDED.chain_job_id","replace":"= EXCLUDED.chain_job_id","occurrences":1}]}
  v_strat_b := pg_temp.rs_strat();
  PERFORM pg_temp.rs_analytics(v_strat_b);
  v_ans := public.capture_refresh_snapshot(v_strat_b, v_chain_b);
  IF v_ans IS DISTINCT FROM 'captured' THEN
    RAISE EXCEPTION 'TEST FAILED (NEW-CHAIN): the first capture for chain B answered % (expected captured)', v_ans;
  END IF;
  UPDATE public.strategy_analytics
     SET data_quality_flags = '{"seed": "overwritten"}'::jsonb
   WHERE strategy_id = v_strat_b;
  v_ans := public.capture_refresh_snapshot(v_strat_b, v_chain_c);
  IF v_ans IS DISTINCT FROM 'captured' THEN
    RAISE EXCEPTION 'TEST FAILED (NEW-CHAIN): a capture for a new chain id answered % (expected captured: a new chain replaces the old snapshot)', v_ans;
  END IF;
  SELECT chain_job_id, data_quality_flags INTO v_row
    FROM public.strategy_refresh_snapshots WHERE strategy_id = v_strat_b;
  IF v_row.chain_job_id IS DISTINCT FROM v_chain_c THEN
    RAISE EXCEPTION 'TEST FAILED (NEW-CHAIN): the snapshot is owned by % after chain C captured (expected C)', v_row.chain_job_id;
  END IF;
  IF v_row.data_quality_flags IS DISTINCT FROM '{"seed": "overwritten"}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (NEW-CHAIN): the snapshot holds % after chain C captured (expected the figures current at C''s capture)', v_row.data_quality_flags;
  END IF;

  -- ===== ARM RETRY-KEEPS - a second capture for the SAME chain id keeps the first snapshot ====
  -- A retried hop 1 must not re-snapshot its own half-written state.
  -- RED-UNDER: in the migration's capture, replace the whole ON CONFLICT predicate
  --            (`WHERE public.strategy_refresh_snapshots.chain_job_id IS DISTINCT FROM
  --            EXCLUDED.chain_job_id`) with `WHERE true`. A new chain still replaces, so NEW-CHAIN
  --            stays green, but a retried hop 1 overwrites the snapshot with its own half-written
  --            state and a later restore puts that back.
  -- RED-UNDER-M: {"arm":"RETRY-KEEPS","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"WHERE public.strategy_refresh_snapshots.chain_job_id IS DISTINCT FROM EXCLUDED.chain_job_id","replace":"WHERE true","occurrences":1}]}
  v_strat_d := pg_temp.rs_strat();
  PERFORM pg_temp.rs_analytics(v_strat_d);
  v_ans := public.capture_refresh_snapshot(v_strat_d, v_chain_d);
  IF v_ans IS DISTINCT FROM 'captured' THEN
    RAISE EXCEPTION 'TEST FAILED (RETRY-KEEPS): the first capture for chain D answered % (expected captured)', v_ans;
  END IF;
  UPDATE public.strategy_analytics
     SET data_quality_flags = '{"seed": "half-written"}'::jsonb
   WHERE strategy_id = v_strat_d;
  v_ans := public.capture_refresh_snapshot(v_strat_d, v_chain_d);
  IF v_ans IS DISTINCT FROM 'kept' THEN
    RAISE EXCEPTION 'TEST FAILED (RETRY-KEEPS): a second capture for the same chain answered % (expected kept)', v_ans;
  END IF;
  IF (SELECT data_quality_flags FROM public.strategy_refresh_snapshots WHERE strategy_id = v_strat_d)
       IS DISTINCT FROM '{"seed": "before"}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (RETRY-KEEPS): the snapshot no longer holds the first capture''s figures after a retry for the same chain';
  END IF;

  -- ===== ARM NO-SNAPSHOT - a restore the chain does not own, or with no snapshot, writes nothing ===
  -- NEW-CHAIN's strategy is owned by chain C, so a restore under chain B is refused. A strategy
  -- with no snapshot row at all is refused too.
  -- RED-UNDER: in the migration's restore, delete the `OR v_snap.chain_job_id IS DISTINCT FROM
  --            p_chain_job_id` conjunct. A deduped hop 2 (a different chain) then applies a
  --            snapshot it does not own: the restore answers 'restored' and rewrites the figures.
  -- RED-UNDER-M: {"arm":"NO-SNAPSHOT","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"\n     OR v_snap.chain_job_id IS DISTINCT FROM p_chain_job_id","replace":"","occurrences":1}]}
  PERFORM pg_temp.rs_series(v_strat_b, 'cash_settlement', '[{"live": true}]'::jsonb, '2026-02-01T00:00:00Z');
  v_ans := public.restore_refresh_snapshot(v_strat_b, v_chain_b);
  IF v_ans IS DISTINCT FROM 'no_snapshot' THEN
    RAISE EXCEPTION 'TEST FAILED (NO-SNAPSHOT): a restore under chain B answered % although chain C owns the snapshot (expected no_snapshot)', v_ans;
  END IF;
  IF (SELECT data_quality_flags FROM public.strategy_analytics WHERE strategy_id = v_strat_b)
       IS DISTINCT FROM '{"seed": "overwritten"}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (NO-SNAPSHOT): a refused restore still rewrote data_quality_flags';
  END IF;
  IF (SELECT payload FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat_b AND kind = 'cash_settlement') IS DISTINCT FROM '[{"live": true}]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (NO-SNAPSHOT): a refused restore still rewrote the live cash_settlement row';
  END IF;
  v_strat_none := pg_temp.rs_strat();
  v_ans := public.restore_refresh_snapshot(v_strat_none, v_chain_b);
  IF v_ans IS DISTINCT FROM 'no_snapshot' THEN
    RAISE EXCEPTION 'TEST FAILED (NO-SNAPSHOT): a restore for a strategy with no snapshot answered % (expected no_snapshot)', v_ans;
  END IF;

  -- ===== ARM SUPERSEDED - a restore after a newer success writes nothing ==================
  -- Review CR-01. strategy_analytics.computed_at moves only on a successful compute, so a live
  -- value different from the captured one means a success landed after the capture (a final-attempt
  -- timeout after the headline write, a fresh compute in the marked hop 2's retry gap, a hop-1 retry
  -- that captured after a success). The restore must answer 'superseded' and leave the newer
  -- figures, the newer series and the newer headline exactly as they are.
  -- RED-UNDER: in the migration's restore, replace the compare-and-set conjunct `v_live_at IS
  --            DISTINCT FROM v_snap.analytics_computed_at` with `false`. The restore then answers
  --            'restored' and puts the pre-refresh flags and cash series back under the newer
  --            headline; every arm above stays green, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"SUPERSEDED","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"v_live_at IS DISTINCT FROM v_snap.analytics_computed_at","replace":"false","occurrences":1}]}
  v_strat_s := pg_temp.rs_strat();
  PERFORM pg_temp.rs_analytics(v_strat_s);
  PERFORM pg_temp.rs_series(v_strat_s, 'cash_settlement', v_cash_payload, v_cash_at);
  v_ans := public.capture_refresh_snapshot(v_strat_s, v_chain_e);
  IF v_ans IS DISTINCT FROM 'captured' THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED): the capture for chain E answered % (expected captured)', v_ans;
  END IF;
  UPDATE public.strategy_analytics
     SET data_quality_flags = '{"seed": "newer-success"}'::jsonb,
         computed_at        = '2026-02-10T00:00:00Z'
   WHERE strategy_id = v_strat_s;
  UPDATE public.strategy_analytics_series
     SET payload = '[{"newer": "success"}]'::jsonb, computed_at = '2026-02-10T00:00:00Z'
   WHERE strategy_id = v_strat_s AND kind = 'cash_settlement';
  v_ans := public.restore_refresh_snapshot(v_strat_s, v_chain_e);
  IF v_ans IS DISTINCT FROM 'superseded' THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED): a restore after a newer success landed answered % (expected superseded)', v_ans;
  END IF;
  IF (SELECT data_quality_flags FROM public.strategy_analytics WHERE strategy_id = v_strat_s)
       IS DISTINCT FROM '{"seed": "newer-success"}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED): a superseded restore still rewrote data_quality_flags under the newer headline';
  END IF;
  IF (SELECT computed_at FROM public.strategy_analytics WHERE strategy_id = v_strat_s)
       IS DISTINCT FROM '2026-02-10T00:00:00Z'::timestamptz THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED): the newer headline computed_at moved';
  END IF;
  IF (SELECT payload FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat_s AND kind = 'cash_settlement') IS DISTINCT FROM '[{"newer": "success"}]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED): a superseded restore still rewrote the newer cash_settlement series';
  END IF;

  -- ===== ARM SUPERSEDED-NEW-ROW - a headline that appeared after the capture supersedes ====
  -- Round-2 review (fail-open). A strategy captured with NO strategy_analytics row whose first
  -- compute then lands has a headline the snapshot knows nothing about. The restore must answer
  -- 'superseded' and write nothing; the conjunct that skipped the check when the row was absent
  -- at capture let it overwrite the series under the new headline. The positive control: a row
  -- absent at capture AND now still restores (the series come back, no headline row is created).
  -- RED-UNDER: in the migration's restore, replace the supersede condition `v_live_present AND
  --            (NOT v_snap.analytics_row_present OR v_live_at IS DISTINCT FROM
  --            v_snap.analytics_computed_at)` with the old fail-open form `v_snap.analytics_row_present
  --            AND v_live_at IS DISTINCT FROM v_snap.analytics_computed_at`. A row absent at
  --            capture skips the check, the restore answers 'restored' and deletes and re-writes the
  --            series under the newer headline; every arm above stays green, so this arm is the
  --            first failure.
  -- RED-UNDER-M: {"arm":"SUPERSEDED-NEW-ROW","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"v_live_present AND (NOT v_snap.analytics_row_present OR v_live_at IS DISTINCT FROM v_snap.analytics_computed_at)","replace":"v_snap.analytics_row_present AND v_live_at IS DISTINCT FROM v_snap.analytics_computed_at","occurrences":1}]}
  v_strat_n := pg_temp.rs_strat();
  PERFORM pg_temp.rs_series(v_strat_n, 'cash_settlement', v_cash_payload, v_cash_at);
  v_ans := public.capture_refresh_snapshot(v_strat_n, v_chain_f);
  IF v_ans IS DISTINCT FROM 'captured' THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): the capture for chain F answered % (expected captured)', v_ans;
  END IF;
  IF (SELECT analytics_row_present FROM public.strategy_refresh_snapshots WHERE strategy_id = v_strat_n) THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): the capture recorded a headline row for a strategy that had none';
  END IF;
  PERFORM pg_temp.rs_analytics(v_strat_n);
  UPDATE public.strategy_analytics_series
     SET payload = '[{"newer": "success"}]'::jsonb, computed_at = '2026-02-10T00:00:00Z'
   WHERE strategy_id = v_strat_n AND kind = 'cash_settlement';
  v_ans := public.restore_refresh_snapshot(v_strat_n, v_chain_f);
  IF v_ans IS DISTINCT FROM 'superseded' THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): a restore after a headline appeared answered % (expected superseded)', v_ans;
  END IF;
  IF (SELECT payload FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat_n AND kind = 'cash_settlement') IS DISTINCT FROM '[{"newer": "success"}]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): a superseded restore still rewrote the newer cash_settlement series';
  END IF;
  IF (SELECT data_quality_flags FROM public.strategy_analytics WHERE strategy_id = v_strat_n)
       IS DISTINCT FROM '{"seed": "before"}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): a superseded restore still rewrote the new headline row';
  END IF;
  -- Positive control: absent at capture, absent now.
  v_strat_p := pg_temp.rs_strat();
  PERFORM pg_temp.rs_series(v_strat_p, 'cash_settlement', v_cash_payload, v_cash_at);
  v_ans := public.capture_refresh_snapshot(v_strat_p, v_chain_g);
  IF v_ans IS DISTINCT FROM 'captured' THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): the capture for chain G answered % (expected captured)', v_ans;
  END IF;
  UPDATE public.strategy_analytics_series
     SET payload = '[{"hop": 2}]'::jsonb, computed_at = now()
   WHERE strategy_id = v_strat_p AND kind = 'cash_settlement';
  v_ans := public.restore_refresh_snapshot(v_strat_p, v_chain_g);
  IF v_ans IS DISTINCT FROM 'restored' THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): a restore for a strategy with no headline at capture or now answered % (expected restored)', v_ans;
  END IF;
  IF (SELECT payload FROM public.strategy_analytics_series
       WHERE strategy_id = v_strat_p AND kind = 'cash_settlement') IS DISTINCT FROM v_cash_payload THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): the headline-less restore did not put the captured cash_settlement series back';
  END IF;
  IF EXISTS (SELECT 1 FROM public.strategy_analytics WHERE strategy_id = v_strat_p) THEN
    RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-NEW-ROW): the restore created a strategy_analytics row for a strategy that had none';
  END IF;

  -- ===== ARM SUPERSEDED-INFLIGHT-WRITER - a restore under an in-flight compute writes nothing ===
  -- Migration-review finding (MEDIUM, data integrity). The FOR UPDATE on the strategy_analytics
  -- row closes the race only for a compute's HEADLINE write. A compute commits its basis series
  -- row BEFORE its headline, in a separate transaction, so a restore landing between the two
  -- commits passes the computed_at compare, replaces the compute's fresh series with the
  -- pre-refresh ones, and the headline then lands on top of them. A same-kind successor can be
  -- claimed once hop 2 is failed_final, so the window is reachable. The restore therefore answers
  -- 'superseded', writing nothing, while another running or done_pending_children job of a kind
  -- that writes the series or the headline exists for the strategy: compute_analytics_from_csv
  -- (run_csv_strategy_analytics), derive_broker_dailies (strategy mode) and stitch_composite are
  -- the callers of persist_basis_series and upsert_strategy_analytics_series_batch. Each kind is
  -- exercised, with both in-flight statuses. The in-flight job's id is NOT the chain id.
  -- RED-UNDER: in the migration's restore, replace the condition `IF v_inflight OR (` with
  --            `IF false OR (`. The computed_at compare alone cannot see a compute whose series
  --            is committed and whose headline is not, so the restore answers 'restored' and puts
  --            the pre-refresh series back under the compute's coming headline; every arm above
  --            stays green, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"SUPERSEDED-INFLIGHT-WRITER","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"IF v_inflight OR (","replace":"IF false OR (","occurrences":1}]}
  FOR v_i IN 1..3 LOOP
    v_kind := (ARRAY['compute_analytics_from_csv', 'derive_broker_dailies', 'stitch_composite'])[v_i];
    v_stat := (ARRAY['running', 'running', 'done_pending_children'])[v_i];
    v_cj := gen_random_uuid();
    v_strat_i := pg_temp.rs_prepared(v_cj);
    PERFORM pg_temp.rs_job(v_strat_i, v_kind, v_stat, gen_random_uuid());
    v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
    IF v_ans IS DISTINCT FROM 'superseded' THEN
      RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-INFLIGHT-WRITER): a restore while a % job is % for the strategy answered % (expected superseded)', v_kind, v_stat, v_ans;
    END IF;
    IF NOT pg_temp.rs_untouched(v_strat_i) THEN
      RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-INFLIGHT-WRITER): a superseded restore under a % job still rewrote the headline flags or the cash series', v_kind;
    END IF;
    -- Control: once the job is gone the same restore proceeds, so the refusal above was the job.
    DELETE FROM public.compute_jobs WHERE strategy_id = v_strat_i;
    v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
    IF v_ans IS DISTINCT FROM 'restored' OR NOT pg_temp.rs_put_back(v_strat_i) THEN
      RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-INFLIGHT-WRITER): with the % job gone the restore answered % and did not put the captured figures back', v_kind, v_ans;
    END IF;
  END LOOP;

  -- ===== ARM SUPERSEDED-QUEUED-WRITER - a queued or retrying writer blocks the restore too =====
  -- Migration-review finding (MEDIUM, data integrity), round G. The in-flight check first counted
  -- only running and done_pending_children. An unmarked sibling chain (sync_trades ->
  -- derive_broker_dailies -> compute_analytics_from_csv) whose derive is done and whose compute is
  -- failed_retry or pending is not running, yet it WILL write: the restore would put the
  -- pre-refresh mtm and smoothed series and the four headline columns back, and when that compute
  -- later succeeds it writes a newer headline (computed_at moves) over them, because
  -- run_csv_strategy_analytics rewrites only the cash kind. So every non-terminal status
  -- (pending, running, done_pending_children, failed_retry) blocks; failed_final and done do not
  -- (arm INFLIGHT-STATUS). The queued job's id is NOT the chain id.
  -- RED-UNDER: in the migration's restore, replace the in-flight status list `AND cj.status IN
  --            ('pending', 'running', 'done_pending_children', 'failed_retry')` with the earlier
  --            `AND cj.status IN ('running', 'done_pending_children')`. A compute_analytics_from_csv
  --            job in failed_retry or pending is then invisible, the restore answers 'restored'
  --            and puts the pre-refresh figures back under the headline that job writes next. The
  --            arm SUPERSEDED-INFLIGHT-WRITER above stays green (its jobs are running), so this
  --            arm is the first failure.
  -- RED-UNDER-M: {"arm":"SUPERSEDED-QUEUED-WRITER","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"AND cj.status IN ('pending', 'running', 'done_pending_children', 'failed_retry')","replace":"AND cj.status IN ('running', 'done_pending_children')","occurrences":1}]}
  FOR v_i IN 1..2 LOOP
    v_stat := (ARRAY['failed_retry', 'pending'])[v_i];
    v_cj := gen_random_uuid();
    v_strat_i := pg_temp.rs_prepared(v_cj);
    PERFORM pg_temp.rs_job(v_strat_i, 'derive_broker_dailies', 'done', gen_random_uuid());
    PERFORM pg_temp.rs_job(v_strat_i, 'compute_analytics_from_csv', v_stat, gen_random_uuid());
    v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
    IF v_ans IS DISTINCT FROM 'superseded' THEN
      RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-QUEUED-WRITER): a restore while a compute_analytics_from_csv job is % for the strategy answered % (expected superseded)', v_stat, v_ans;
    END IF;
    IF NOT pg_temp.rs_untouched(v_strat_i) THEN
      RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-QUEUED-WRITER): a superseded restore under a % compute job still rewrote the headline flags or the cash series', v_stat;
    END IF;
    -- Control: once the job is gone the same restore proceeds, so the refusal above was the job.
    DELETE FROM public.compute_jobs WHERE strategy_id = v_strat_i;
    v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
    IF v_ans IS DISTINCT FROM 'restored' OR NOT pg_temp.rs_put_back(v_strat_i) THEN
      RAISE EXCEPTION 'TEST FAILED (SUPERSEDED-QUEUED-WRITER): with the % compute job gone the restore answered % and did not put the captured figures back', v_stat, v_ans;
    END IF;
  END LOOP;

  -- ===== ARM INFLIGHT-OTHER-STRATEGY - another strategy's in-flight compute does not block ====
  -- The in-flight check is scoped to the strategy being restored. A running writer of a
  -- DIFFERENT strategy must not turn this strategy's restore into 'superseded'.
  -- RED-UNDER: in the migration's restore, replace `WHERE cj.strategy_id = p_strategy_id` with
  --            `WHERE true`. Any running compute anywhere then blocks every restore, and a failed
  --            refresh keeps hop 1's overwrite for as long as the fleet has a compute running.
  -- RED-UNDER-M: {"arm":"INFLIGHT-OTHER-STRATEGY","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"WHERE cj.strategy_id = p_strategy_id","replace":"WHERE true","occurrences":1}]}
  v_cj := gen_random_uuid();
  v_strat_i := pg_temp.rs_prepared(v_cj);
  v_strat_o := pg_temp.rs_strat();
  PERFORM pg_temp.rs_job(v_strat_o, 'compute_analytics_from_csv', 'running', gen_random_uuid());
  v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
  IF v_ans IS DISTINCT FROM 'restored' OR NOT pg_temp.rs_put_back(v_strat_i) THEN
    RAISE EXCEPTION 'TEST FAILED (INFLIGHT-OTHER-STRATEGY): a running compute of another strategy made the restore answer % (expected restored with the captured figures back)', v_ans;
  END IF;

  -- ===== ARM INFLIGHT-STATUS - the two terminal statuses are not in flight ======================
  -- A failed_final or done writer job of this strategy will not write again. (The hop-2 job itself
  -- is failed_final when the worker calls the restore, and it must not block its own restore.)
  -- The non-terminal statuses all block: arms SUPERSEDED-INFLIGHT-WRITER and
  -- SUPERSEDED-QUEUED-WRITER. Distinct kinds keep the one in-flight per (strategy, kind) unique
  -- index of the real table satisfied on the local stack.
  -- RED-UNDER: in the migration's restore, replace `AND cj.status IN ('pending', 'running',
  --            'done_pending_children', 'failed_retry')` with `AND true`. The failed hop-2 job then
  --            matches itself and every restore answers 'superseded', so a refresh that failed
  --            keeps hop 1's overwrite forever.
  -- RED-UNDER-M: {"arm":"INFLIGHT-STATUS","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"AND cj.status IN ('pending', 'running', 'done_pending_children', 'failed_retry')","replace":"AND true","occurrences":1}]}
  v_cj := gen_random_uuid();
  v_strat_i := pg_temp.rs_prepared(v_cj);
  PERFORM pg_temp.rs_job(v_strat_i, 'compute_analytics_from_csv', 'failed_final', gen_random_uuid());
  PERFORM pg_temp.rs_job(v_strat_i, 'derive_broker_dailies', 'done', gen_random_uuid());
  v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
  IF v_ans IS DISTINCT FROM 'restored' OR NOT pg_temp.rs_put_back(v_strat_i) THEN
    RAISE EXCEPTION 'TEST FAILED (INFLIGHT-STATUS): failed_final and done writer jobs made the restore answer % (expected restored with the captured figures back)', v_ans;
  END IF;

  -- ===== ARM INFLIGHT-KIND - a running job that writes neither series nor headline does not block ==
  -- sync_trades and reconcile_strategy are not callers of persist_basis_series or
  -- upsert_strategy_analytics_series_batch. (sync_trades does upsert the data_quality_flags
  -- column's phase-2 keys, but not the series and not computed_at, so it cannot put a headline
  -- over the wrong series; blocking on it would stall the restore on every periodic sync.)
  -- RED-UNDER: in the migration's restore, replace `AND cj.kind IN ('compute_analytics_from_csv',
  --            'derive_broker_dailies', 'stitch_composite')` with `AND true`. Any running job of the
  --            strategy then blocks the restore, including the routine sync.
  -- RED-UNDER-M: {"arm":"INFLIGHT-KIND","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"AND cj.kind IN ('compute_analytics_from_csv', 'derive_broker_dailies', 'stitch_composite')","replace":"AND true","occurrences":1}]}
  v_cj := gen_random_uuid();
  v_strat_i := pg_temp.rs_prepared(v_cj);
  PERFORM pg_temp.rs_job(v_strat_i, 'sync_trades', 'running', gen_random_uuid());
  PERFORM pg_temp.rs_job(v_strat_i, 'reconcile_strategy', 'running', gen_random_uuid());
  v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
  IF v_ans IS DISTINCT FROM 'restored' OR NOT pg_temp.rs_put_back(v_strat_i) THEN
    RAISE EXCEPTION 'TEST FAILED (INFLIGHT-KIND): a running sync_trades and reconcile_strategy made the restore answer % (expected restored with the captured figures back)', v_ans;
  END IF;

  -- ===== ARM INFLIGHT-CHAIN-EXCLUDED - the chain's own hop-1 job does not block its restore =====
  -- The snapshot's chain id is the hop-1 job id. That job can still hold an in-flight status
  -- (running, or done_pending_children, the status of a job parked until its own parent jobs
  -- are done) when hop 2 fails, and its writes are exactly what the restore undoes, so it must
  -- not count as a competing writer.
  -- RED-UNDER: in the migration's restore, delete the `AND cj.id <> p_chain_job_id` conjunct. The
  --            chain's own hop-1 job (running or done_pending_children) then matches, every
  --            protected refresh whose hop 1 is not yet marked done answers 'superseded', and
  --            the restore never runs for the very chain it exists for.
  -- RED-UNDER-M: {"arm":"INFLIGHT-CHAIN-EXCLUDED","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"\n       AND cj.id <> p_chain_job_id","replace":"","occurrences":1}]}
  v_cj := gen_random_uuid();
  v_strat_i := pg_temp.rs_prepared(v_cj);
  PERFORM pg_temp.rs_job(v_strat_i, 'derive_broker_dailies', 'done_pending_children', v_cj);
  v_ans := public.restore_refresh_snapshot(v_strat_i, v_cj);
  IF v_ans IS DISTINCT FROM 'restored' OR NOT pg_temp.rs_put_back(v_strat_i) THEN
    RAISE EXCEPTION 'TEST FAILED (INFLIGHT-CHAIN-EXCLUDED): the chain''s own done_pending_children hop-1 job made the restore answer % (expected restored with the captured figures back)', v_ans;
  END IF;

  -- ===== ARM LOCK-BEFORE-WRITE - the live headline is locked and judged before any write ===
  -- Round-2 review (time-of-check race). A single session cannot interleave a second writer, so
  -- this arm pins the structure instead: in the comment-stripped body of restore_refresh_snapshot
  -- the FOR UPDATE read of the live strategy_analytics row exists and precedes the superseded
  -- answer, which precedes the strategy_analytics UPDATE and the series DELETE. A compute landing
  -- between a plain check and the writes is the race; the row lock closes it by making the compute
  -- wait for the restore transaction. The behaviour of the answer itself is arms SUPERSEDED and
  -- SUPERSEDED-NEW-ROW.
  -- RED-UNDER: in the migration's restore, drop the `FOR UPDATE` from the strategy_analytics
  --            read. The answers do not change in a single session, so every behavioural arm stays
  --            green, but the compare is a plain read again and a compute can land between it and
  --            the writes; this arm is the first failure.
  -- RED-UNDER-M: {"arm":"LOCK-BEFORE-WRITE","apply":[{"kind":"edit","file":"supabase/migrations/20261209150000_refresh_snapshot.sql","find":"   WHERE sa.strategy_id = p_strategy_id\n     FOR UPDATE;","replace":"   WHERE sa.strategy_id = p_strategy_id;","occurrences":1}]}
  v_oid := to_regprocedure('public.restore_refresh_snapshot(uuid,uuid)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-BEFORE-WRITE): public.restore_refresh_snapshot(uuid, uuid) does not exist - this gate has nothing to test and must not skip';
  END IF;
  v_code := regexp_replace(regexp_replace(pg_get_functiondef(v_oid), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g');
  v_lock_pos := pg_temp.rs_pos(v_code, 'FROM\s+public\.strategy_analytics\s+sa\s+WHERE\s+sa\.strategy_id\s*=\s*p_strategy_id\s+FOR\s+UPDATE');
  v_ret_pos  := pg_temp.rs_pos(v_code, 'RETURN\s+''superseded''');
  v_upd_pos  := pg_temp.rs_pos(v_code, 'UPDATE\s+public\.strategy_analytics\s+SET');
  v_del_pos  := pg_temp.rs_pos(v_code, 'DELETE\s+FROM\s+public\.strategy_analytics_series');
  IF v_lock_pos < 0 THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-BEFORE-WRITE): restore_refresh_snapshot has no single FOR UPDATE read of the live strategy_analytics row, so the superseded compare is a plain read that a compute can race';
  END IF;
  IF v_ret_pos < 0 OR v_upd_pos < 0 OR v_del_pos < 0 THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-BEFORE-WRITE): the restore body no longer has exactly one superseded answer, one strategy_analytics UPDATE and one series DELETE to order (positions %, %, %)', v_ret_pos, v_upd_pos, v_del_pos;
  END IF;
  IF NOT (v_lock_pos < v_ret_pos AND v_ret_pos < v_upd_pos AND v_ret_pos < v_del_pos) THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-BEFORE-WRITE): the order in the restore body is not lock (%) then superseded answer (%) then strategy_analytics UPDATE (%) and series DELETE (%)', v_lock_pos, v_ret_pos, v_upd_pos, v_del_pos;
  END IF;

  -- ===== ARM ACL-CAPTURE - capture is a hardened service-role-only definer ===============
  -- Absence is an EXCEPTION, never a skip: merging supabase/migrations/** applies to
  -- PRODUCTION with no human stop.
  -- RED-UNDER: on the live database, after the migration (and its own catalogue verify) has
  --            applied, GRANT EXECUTE on capture_refresh_snapshot(uuid, uuid) TO authenticated:
  --            a SECURITY DEFINER writer of the snapshot table becomes callable through
  --            PostgREST by any signed-in user. A post-apply `sql` step, because an edit widening
  --            the GRANT would trip the migration's own verify block during the apply and the
  --            gate would never run.
  -- RED-UNDER-M: {"arm":"ACL-CAPTURE","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.capture_refresh_snapshot(uuid, uuid) TO authenticated"}]}
  v_oid := to_regprocedure('public.capture_refresh_snapshot(uuid,uuid)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-CAPTURE): public.capture_refresh_snapshot(uuid, uuid) does not exist - this gate has nothing to test and must not skip';
  END IF;
  SELECT p.prosecdef, p.proconfig INTO v_secdef, v_cfg FROM pg_proc p WHERE p.oid = v_oid;
  IF v_secdef IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-CAPTURE): capture_refresh_snapshot is not SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(COALESCE(v_cfg, ARRAY[]::text[])) c
                  WHERE regexp_replace(c, '\s', '', 'g') = 'search_path=public,pg_catalog') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-CAPTURE): capture_refresh_snapshot does not pin search_path to public, pg_catalog';
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-CAPTURE): service_role lacks EXECUTE on capture_refresh_snapshot';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-CAPTURE): anon can EXECUTE capture_refresh_snapshot';
  END IF;
  IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-CAPTURE): authenticated can EXECUTE capture_refresh_snapshot';
  END IF;
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-CAPTURE): PUBLIC still holds EXECUTE on capture_refresh_snapshot';
  END IF;

  -- ===== ARM ACL-RESTORE - restore is a hardened service-role-only definer ================
  -- RED-UNDER: as ACL-CAPTURE, for restore_refresh_snapshot(uuid, uuid): the writer of
  --            strategy_analytics and the series table becomes callable by any signed-in user.
  --            A post-apply `sql` step, for the same reason.
  -- RED-UNDER-M: {"arm":"ACL-RESTORE","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.restore_refresh_snapshot(uuid, uuid) TO authenticated"}]}
  v_oid := to_regprocedure('public.restore_refresh_snapshot(uuid,uuid)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-RESTORE): public.restore_refresh_snapshot(uuid, uuid) does not exist - this gate has nothing to test and must not skip';
  END IF;
  SELECT p.prosecdef, p.proconfig INTO v_secdef, v_cfg FROM pg_proc p WHERE p.oid = v_oid;
  IF v_secdef IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-RESTORE): restore_refresh_snapshot is not SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(COALESCE(v_cfg, ARRAY[]::text[])) c
                  WHERE regexp_replace(c, '\s', '', 'g') = 'search_path=public,pg_catalog') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-RESTORE): restore_refresh_snapshot does not pin search_path to public, pg_catalog';
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-RESTORE): service_role lacks EXECUTE on restore_refresh_snapshot';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-RESTORE): anon can EXECUTE restore_refresh_snapshot';
  END IF;
  IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-RESTORE): authenticated can EXECUTE restore_refresh_snapshot';
  END IF;
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-RESTORE): PUBLIC still holds EXECUTE on restore_refresh_snapshot';
  END IF;

  -- ===== ARM TABLE - the snapshot table is RLS-enabled, deny-all and service-role-read-only ==
  -- RLS is ENABLEd and deliberately not FORCEd: the SECURITY DEFINER writers run as the owner,
  -- and FORCE would subject them to the deny-all policy and fail every protected refresh.
  -- RED-UNDER: on the live database, after the migration has applied, GRANT SELECT on
  --            strategy_refresh_snapshots TO authenticated. The deny-all policy still hides every
  --            row, but the grant layer is the only control over the RLS-exempt verbs and an
  --            unreviewed client grant on a table of private strategies' figures is exactly what
  --            the REVOKE ALL exists to prevent. A post-apply `sql` step, as for the ACL arms.
  -- RED-UNDER-M: {"arm":"TABLE","apply":[{"kind":"sql","stmt":"GRANT SELECT ON TABLE public.strategy_refresh_snapshots TO authenticated"}]}
  v_rel := to_regclass('public.strategy_refresh_snapshots');
  IF v_rel IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): public.strategy_refresh_snapshots does not exist - this gate has nothing to test and must not skip';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = v_rel) THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): row level security is not enabled on strategy_refresh_snapshots';
  END IF;
  IF (SELECT c.relforcerowsecurity FROM pg_class c WHERE c.oid = v_rel) THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): row level security is FORCED on strategy_refresh_snapshots, which subjects the SECURITY DEFINER writers to the deny-all policy and fails every protected refresh';
  END IF;
  SELECT count(*) INTO v_n FROM pg_policy WHERE polrelid = v_rel;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): % policies exist on strategy_refresh_snapshots (expected exactly the one deny-all policy)', v_n;
  END IF;
  SELECT polname, polcmd::text AS polcmd, pg_get_expr(polqual, polrelid) AS q,
         pg_get_expr(polwithcheck, polrelid) AS w INTO v_pol
    FROM pg_policy WHERE polrelid = v_rel;
  IF v_pol.polname IS DISTINCT FROM 'strategy_refresh_snapshots_deny_all'
     OR v_pol.polcmd IS DISTINCT FROM '*'
     OR v_pol.q IS DISTINCT FROM 'false'
     OR v_pol.w IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): the policy on strategy_refresh_snapshots is %, not strategy_refresh_snapshots_deny_all FOR ALL USING (false) WITH CHECK (false)', to_jsonb(v_pol);
  END IF;
  SELECT string_agg(COALESCE(r.rolname, 'PUBLIC') || ':' || acl.privilege_type,
                    ',' ORDER BY COALESCE(r.rolname, 'PUBLIC') || ':' || acl.privilege_type)
    INTO v_privs
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
    LEFT JOIN pg_roles r ON r.oid = acl.grantee
   WHERE c.oid = v_rel
     AND (acl.grantee = 0 OR r.rolname IN ('anon', 'authenticated'));
  IF v_privs IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): PUBLIC, anon or authenticated hold table-level privileges "%" on strategy_refresh_snapshots, expected NONE', v_privs;
  END IF;
  IF NOT has_table_privilege('service_role', v_rel, 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): service_role lacks SELECT on strategy_refresh_snapshots (operators read it through that grant)';
  END IF;
  IF has_table_privilege('service_role', v_rel, 'INSERT')
     OR has_table_privilege('service_role', v_rel, 'UPDATE')
     OR has_table_privilege('service_role', v_rel, 'DELETE') THEN
    RAISE EXCEPTION 'TEST FAILED (TABLE): service_role holds INSERT, UPDATE or DELETE on strategy_refresh_snapshots; the only writers are the SECURITY DEFINER functions';
  END IF;

  RAISE NOTICE 'ALL 20 ARMS EXECUTED (RESTORE-ABSENT, RESTORE-PRESENT, RESTORE-COLUMNS, RESTORE-COMPUTED-AT, RESTORE-SCOPE, NEW-CHAIN, RETRY-KEEPS, NO-SNAPSHOT, SUPERSEDED, SUPERSEDED-NEW-ROW, SUPERSEDED-INFLIGHT-WRITER, SUPERSEDED-QUEUED-WRITER, INFLIGHT-OTHER-STRATEGY, INFLIGHT-STATUS, INFLIGHT-KIND, INFLIGHT-CHAIN-EXCLUDED, LOCK-BEFORE-WRITE, ACL-CAPTURE, ACL-RESTORE, TABLE): a restore puts the four columns and the three series kinds back to their capture-time state, a capture is kept for the same chain and replaced for a new one, a restore the chain does not own writes nothing, a restore after a newer success or after a headline first appeared writes nothing, a restore while another series- or headline-writing compute job is in flight or queued (any non-terminal status) for the strategy writes nothing while a job of another strategy, a finished job, a kind that writes neither or the chain''s own hop-1 job does not block it, that decision is a locked read made before any write, and the functions and the snapshot table are locked down to service_role.';
END $$;

ROLLBACK;
