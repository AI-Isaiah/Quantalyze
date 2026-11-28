-- ============================================================================
-- ROLLBACK for 20261128210000_deadleftovers_drop.sql
-- Phase 224 DEADLEFTOVERS, PR-2 (DEAD-01, DEAD-02, DEAD-04).
-- ============================================================================
-- Manual, off the auto-apply path. Run it as ONE transaction, so it either happens
-- whole or not at all (this file carries no transaction statements, like a migration):
--
--   psql --single-transaction -v ON_ERROR_STOP=1 -f <this file>
--
-- against the database the marker query in CLAUDE.md names. Run that query FIRST:
--
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
--
-- current_database() is `postgres` on BOTH projects and proves nothing; if the marker is
-- NULL, re-set it before running anything here. What this file undoes:
--   1. Re-creates public.get_admin_compute_jobs(integer, integer, text, text, text) from
--      its last snapshot (supabase/schema/functions/ as of v0.133.123.0), with its ACL
--      (authenticated and service_role, not PUBLIC) and its comment.
--   2. Re-creates public.backfill_api_keys_history_reconstructed_at() from its last snapshot
--      (20261014120000), service_role only, with its comment.
--   3. Re-creates public.allocator_trade_reads and public.allocator_trade_read_windows
--      EMPTY, exactly as 20261031120000 declares them: columns, every CHECK, primary keys,
--      foreign keys to api_keys with ON DELETE CASCADE, row level security enabled and
--      forced, no policy, the service_role-only grants and the comments.
--   4. Re-adds public.api_keys.history_reconstructed_at (timestamptz NULL) and
--      public.api_keys.history_reconstruct_attempts (integer NOT NULL DEFAULT 0), the CHECK
--      api_keys_history_reconstruct_attempts_nonneg, the column-level SELECT grant to
--      authenticated and the column comments, as 20261014120000 declares them.
--   5. Restores compute_jobs_kind_check and compute_jobs_kind_target_coherence exactly as
--      20261026120000 declares them, WITH the retired compute_analytics kind.
--   6. Restores the 20261124120400 body of public.first_hop_enqueue_sweep() (Phase 224 INT-01
--      undone): its named-state sentence ends with the OLD support pointer again. The
--      REVOKE is re-issued; signature, SECURITY DEFINER, search_path, owner, owner-only
--      EXECUTE and the Phase 227 COMMENT are the same in both versions.
---- ⚠️ NO REGISTRY ROW IS RESTORED, because the forward migration deleted none: the
-- compute_analytics row of compute_job_kinds stayed (founder ruling 2026-11-28, "Block it,
-- delete later"), so this file only re-opens the two CHECKs.
--
-- ⚠️ NO ROW IS RESTORED ANYWHERE. The five PROD values the marker columns held are NOT
-- recoverable from this file (the columns are re-added empty, so every key reads "owes its
-- reconstruct" again, which no live code acts on after Phase 224 PR-1). The two trade-read
-- tables held 0 rows on PROD and TEST at the census (224-PR2-CENSUS.md, Q6) and come back
-- empty.
--
-- ⚠️ THE INT-01 UPDATE IS NOT REVERSED. The forward migration rewrote every
-- strategy_analytics row whose computation_error equalled the old sweep sentence to the
-- contact-form sentence (the census found 0 such rows on TEST and PROD on 2026-11-28, Q8).
-- Rows it rewrote keep the contact-form sentence. After this rollback, NEW named states
-- write the old sentence again, which names a channel that does not exist, so run it only
-- if that is the intended state.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still records
-- version 20261128210000 as applied while the schema no longer carries it, and
-- `supabase db push` will not re-apply the migration. To re-apply it, delete that
-- ledger row in the same change (or mark it reverted with
-- `supabase migration repair --status reverted 20261128210000` against the intended
-- database, after the marker query above names that database).
--
-- The DO block before the change is a catalogue-only PRECONDITION: it refuses, before
-- anything changes, on a database that does not carry the forward state. The DO block
-- after the change is catalogue-only too and aborts the whole rollback if anything is not
-- back. Neither reads a row.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ───────────── precondition — CATALOGUE ONLY, reads no row
DO $precondition$
DECLARE
  v_kind_check text;
  v_sw_body    text;
BEGIN
  IF to_regprocedure('public.get_admin_compute_jobs(integer,integer,text,text,text)') IS NOT NULL
     OR to_regprocedure('public.backfill_api_keys_history_reconstructed_at()') IS NOT NULL
     OR to_regclass('public.allocator_trade_reads') IS NOT NULL
     OR to_regclass('public.allocator_trade_read_windows') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback 20261128210000 refused: a dropped object already exists, so this database does not carry 20261128210000. Nothing was changed. Run the marker query in CLAUDE.md to see which database this is.';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns c
              WHERE c.table_schema = 'public' AND c.table_name = 'api_keys'
                AND c.column_name IN ('history_reconstructed_at', 'history_reconstruct_attempts')) THEN
    RAISE EXCEPTION 'Rollback 20261128210000 refused: an api_keys marker column already exists, so this database does not carry 20261128210000. Nothing was changed.';
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_kind_check
    FROM pg_constraint
   WHERE conrelid = 'public.compute_jobs'::regclass AND conname = 'compute_jobs_kind_check';
  IF v_kind_check IS NULL OR position('''compute_analytics''' IN v_kind_check) > 0 THEN
    RAISE EXCEPTION 'Rollback 20261128210000 refused: compute_jobs_kind_check already admits compute_analytics, so this database does not carry 20261128210000. Nothing was changed.';
  END IF;
  SELECT regexp_replace(p.prosrc, '--[^\n]*', '', 'g') INTO v_sw_body
    FROM pg_proc p WHERE p.oid = to_regprocedure('public.first_hop_enqueue_sweep()');
  IF v_sw_body IS NULL OR v_sw_body ILIKE '%contact support%' THEN
    RAISE EXCEPTION 'Rollback 20261128210000 refused: public.first_hop_enqueue_sweep() is missing or already carries the old support pointer, so this database does not carry the forward state of 20261128210000. Nothing was changed.';
  END IF;
END
$precondition$;

-- ───────────── 1. public.get_admin_compute_jobs, as its last snapshot carried it.
CREATE OR REPLACE FUNCTION get_admin_compute_jobs(
  p_limit  INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0,
  p_status TEXT    DEFAULT NULL,
  p_kind   TEXT    DEFAULT NULL,
  p_exchange TEXT  DEFAULT NULL
)
RETURNS TABLE(
  id               UUID,
  strategy_id      UUID,
  portfolio_id     UUID,
  kind             TEXT,
  status           TEXT,
  attempts         INTEGER,
  max_attempts     INTEGER,
  next_attempt_at  TIMESTAMPTZ,
  claimed_at       TIMESTAMPTZ,
  claimed_by       TEXT,
  last_error       TEXT,
  error_kind       TEXT,
  idempotency_key  TEXT,
  exchange         TEXT,
  trade_count      INTEGER,
  created_at       TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ,
  metadata         JSONB,
  strategy_name    TEXT,
  portfolio_name   TEXT,
  user_email       TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
STABLE
AS $$
DECLARE
  v_is_admin BOOLEAN;
  v_effective_limit INTEGER;
  v_effective_offset INTEGER;
BEGIN
  -- Admin gate: EXISTS check on profiles.is_admin, matches migration 011
  -- pattern verbatim.
  SELECT COALESCE(
    (SELECT is_admin FROM profiles WHERE id = auth.uid() LIMIT 1),
    false
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RETURN;
  END IF;

  -- Clamp limit + offset to safe ranges.
  v_effective_limit := GREATEST(1, LEAST(COALESCE(p_limit, 50), 500));
  v_effective_offset := GREATEST(0, COALESCE(p_offset, 0));

  RETURN QUERY
  SELECT
    v.id, v.strategy_id, v.portfolio_id, v.kind, v.status,
    v.attempts, v.max_attempts, v.next_attempt_at,
    v.claimed_at, v.claimed_by,
    v.last_error, v.error_kind, v.idempotency_key,
    v.exchange, v.trade_count, v.created_at, v.updated_at, v.metadata,
    v.strategy_name, v.portfolio_name, v.user_email
  FROM compute_jobs_admin v
  WHERE (p_status IS NULL OR v.status = p_status)
    AND (p_kind IS NULL OR v.kind = p_kind)
    AND (p_exchange IS NULL OR v.exchange = p_exchange)
  ORDER BY v.created_at DESC
  LIMIT v_effective_limit
  OFFSET v_effective_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text) IS
  'Admin-gated read over compute_jobs_admin. Gates on profiles.is_admin. Returns un-redacted last_error for debugging. Non-admin callers get an empty result set. See migration 033.';

-- ───────────── 2. The marker columns, their CHECK and grant, then the backfill function.
-- The columns come back FIRST: the backfill is a SQL-language function, whose body is
-- validated at CREATE time and reads history_reconstructed_at.
ALTER TABLE public.api_keys
  ADD COLUMN history_reconstructed_at timestamptz NULL,
  ADD COLUMN history_reconstruct_attempts integer NOT NULL DEFAULT 0;

ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_history_reconstruct_attempts_nonneg
  CHECK (history_reconstruct_attempts >= 0);

GRANT SELECT (history_reconstructed_at, history_reconstruct_attempts)
  ON public.api_keys TO authenticated;

CREATE OR REPLACE FUNCTION public.backfill_api_keys_history_reconstructed_at()
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $fn$
  WITH newest_outcome AS (
    SELECT DISTINCT ON (a.entity_id)
           a.entity_id,
           a.action,
           a.created_at
      FROM public.audit_log a
      JOIN public.api_keys ak ON ak.id = a.entity_id
     WHERE a.entity_type = 'api_key'
       -- FORGEABLE-EVIDENCE GUARD. public.log_audit_event(...) is SECURITY
       -- DEFINER, granted to `authenticated`, and takes any action, entity_type
       -- and entity_id from the caller (user_id = auth.uid()), so a signed-in
       -- user can write an outcome-shaped row about ANY key id. The worker writes
       -- through log_audit_event_service with user_id = the key's owner. Requiring
       -- the two to match closes the CROSS-TENANT forgery. A user forging a row
       -- about their OWN key is refused at the source from 20261014120100 (D-18):
       -- log_audit_event denies the worker-only actions to every caller that is
       -- not service_role. A row written before D-18 applied is not cleaned; the
       -- days_written predicate below narrows it.
       AND a.user_id = ak.user_id
       AND a.action IN (
             'allocator.equity.reconstruct_complete',
             'allocator.equity.reconstruct_partial_unsupported',
             'allocator.equity.reconstruct_no_data',
             'allocator.equity.reconstruct_unexpected_noop')
       AND a.created_at IS NOT NULL
       -- WR-02. A GENUINE outcome row carries `days_written`: every one of the four
       -- actions is emitted from the single audit_metadata dict at the end of
       -- run_reconstruct_allocator_history (equity_reconstruction.py), which always
       -- includes it, and only the short-circuit echo (excluded below) lacks it.
       -- A row a user forged about their OWN key through public.log_audit_event
       -- before D-18 (20261014120100) shipped carries whatever metadata the caller
       -- sent, `{}` in the common case. Requiring the key does not make a forgery
       -- impossible, only no longer free. MEASURED on PROD 2026-10-13 (read-only,
       -- counts only): every outcome row dated after the WR-01 bound below carries
       -- it (22 of 22); the 3 rows that lack it all predate the bound.
       AND a.metadata ? 'days_written'
       -- WR-01. Migrations 20260424012820 and 20260424031238 deleted every
       -- allocator_equity_snapshots row and every `done` reconstruct job (to un-mark
       -- every key) but left audit_log alone, which keeps its rows 2 years. An
       -- outcome older than the LATER heal describes a series that heal deleted, so
       -- it is no evidence that the key has history now. The ledger stores no
       -- applied-at (supabase_migrations.schema_migrations: version, statements,
       -- name, created_by, idempotency_key, rollback; commit timestamps are not
       -- tracked), so the bound is the later migration's own version timestamp, read
       -- as UTC. MEASURED on PROD 2026-10-13 (read-only): the first post-heal
       -- reconstruct_started is 11 s after that timestamp and no outcome row exists
       -- between the previous heal's last one and it, so any bound inside that
       -- window sorts every PROD row identically.
       AND a.created_at >= TIMESTAMPTZ '2026-04-24 03:12:38+00'
       -- IS NOT DISTINCT FROM, not `=`: a real crawl completion carries no
       -- `reason`, so `->>` is NULL, and `NULL = 'x'` would make the NOT NULL and
       -- drop every ordinary reconstruct_complete row from the evidence.
       AND NOT (a.action = 'allocator.equity.reconstruct_complete'
                AND a.metadata ->> 'reason' IS NOT DISTINCT FROM 'already_reconstructed_for_api_key')
       -- SFH-2. Two rows the worker writes are TRANSIENT FAILURES, not outcomes, and
       -- like the echo above they are dropped BEFORE the newest event is picked:
       -- a reconstruct_no_data whose sole-key purge was refused because the snapshot
       -- lookup failed (snapshot_lookup_failed), and a reconstruct_complete written
       -- while the sibling lookup failed so the purge was skipped fail-safe
       -- (sibling_check_failed). Neither says the key's history was rebuilt; the
       -- next run of the worker may. IS NOT DISTINCT FROM for the same reason as
       -- above: a row without the key must stay IN the evidence.
       AND NOT (a.action = 'allocator.equity.reconstruct_no_data'
                AND a.metadata ->> 'snapshot_lookup_failed' IS NOT DISTINCT FROM 'true')
       AND NOT (a.action = 'allocator.equity.reconstruct_complete'
                AND a.metadata ->> 'sibling_check_failed' IS NOT DISTINCT FROM 'true')
     ORDER BY a.entity_id, a.created_at DESC
  ),
  done_job AS (
    SELECT cj.api_key_id,
           max(cj.updated_at) AS done_at
      FROM public.compute_jobs cj
     WHERE cj.kind = 'reconstruct_allocator_history'
       AND cj.status = 'done'
       AND cj.api_key_id IS NOT NULL
     GROUP BY cj.api_key_id
  ),
  evidence AS (
    SELECT k.id,
           CASE
             WHEN o.entity_id IS NOT NULL THEN
               CASE
                 WHEN o.action <> 'allocator.equity.reconstruct_unexpected_noop'
                   THEN o.created_at
               END
             ELSE d.done_at
           END AS marker_at
      FROM public.api_keys k
      LEFT JOIN newest_outcome o ON o.entity_id = k.id
      LEFT JOIN done_job d ON d.api_key_id = k.id
  ),
  marked AS (
    UPDATE public.api_keys k
       SET history_reconstructed_at = e.marker_at
      FROM evidence e
     WHERE k.id = e.id
       AND e.marker_at IS NOT NULL
       AND k.history_reconstructed_at IS NULL
    RETURNING k.id
  )
  SELECT count(*)::integer FROM marked;
$fn$;

REVOKE ALL ON FUNCTION public.backfill_api_keys_history_reconstructed_at()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_api_keys_history_reconstructed_at()
  TO service_role;

COMMENT ON FUNCTION public.backfill_api_keys_history_reconstructed_at() IS
  'Phase 167.1.2.1. Seeds api_keys.history_reconstructed_at for keys whose marker is NULL and returns the number of keys it marked. Evidence order: D-12, the key''s newest retained allocator.equity.reconstruct_* OUTCOME audit event, success marks the key with that event''s created_at; D-15, a newest event of reconstruct_unexpected_noop leaves the key owed even when a done job is retained; a reconstruct_complete echo with metadata reason already_reconstructed_for_api_key is not an outcome event, and neither is a reconstruct_no_data with snapshot_lookup_failed = true or a reconstruct_complete with sibling_check_failed = true (transient failures, SFH-2); an audit row older than 2026-04-24 03:12:38+00, the later heal migration that deleted the snapshots and done jobs it described, is not evidence (WR-01), and neither is one whose metadata lacks days_written, which every genuine worker outcome row carries (WR-02); D-05, only a key with no outcome event at all falls back to the newest updated_at of its done reconstruct_allocator_history jobs. Never overwrites a set marker. SECURITY INVOKER; service_role only.';

-- ───────────── 3. The two trade-read tables, EMPTY, as 20261031120000 declares them.
-- --------------------------------------------------------------------------
-- STEP 1 - the state table: one row per api key.
-- --------------------------------------------------------------------------
CREATE TABLE public.allocator_trade_reads (
  api_key_id      UUID        PRIMARY KEY REFERENCES public.api_keys(id) ON DELETE CASCADE,
  venue           TEXT        NOT NULL,
  grid_origin_ms  BIGINT      NOT NULL,
  read_version    SMALLINT    NOT NULL,
  claims          INTEGER     NOT NULL DEFAULT 0,
  stalled_claims  INTEGER     NOT NULL DEFAULT 0,
  last_job_id     UUID,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL,
  CONSTRAINT allocator_trade_reads_venue_chk
    CHECK (venue IN ('bybit')),
  CONSTRAINT allocator_trade_reads_counts_chk
    CHECK (claims >= 0 AND stalled_claims >= 0),
  CONSTRAINT allocator_trade_reads_version_chk
    CHECK (read_version > 0)
);

-- --------------------------------------------------------------------------
-- STEP 2 - the windows table: the compact trades of each COMPLETE 7-day window as
-- numbered chunks. The array rule is a CASE so the length is only taken of an array
-- (jsonb_array_length raises on any other JSON type, and a CHECK must answer false,
-- not raise a different error).
-- --------------------------------------------------------------------------
CREATE TABLE public.allocator_trade_read_windows (
  api_key_id      UUID        NOT NULL REFERENCES public.api_keys(id) ON DELETE CASCADE,
  window_start_ms BIGINT      NOT NULL,
  chunk_index     INTEGER     NOT NULL,
  chunk_count     INTEGER     NOT NULL,
  window_end_ms   BIGINT      NOT NULL,
  read_version    SMALLINT    NOT NULL,
  n_trades        INTEGER     NOT NULL,
  trades          JSONB       NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (api_key_id, window_start_ms, chunk_index),
  CONSTRAINT allocator_trade_read_windows_span_chk
    CHECK (window_end_ms > window_start_ms),
  CONSTRAINT allocator_trade_read_windows_count_chk
    CHECK (n_trades BETWEEN 0 AND 5000),
  CONSTRAINT allocator_trade_read_windows_chunk_chk
    CHECK (chunk_count >= 1 AND chunk_index >= 0 AND chunk_index < chunk_count),
  CONSTRAINT allocator_trade_read_windows_array_chk
    CHECK (CASE WHEN jsonb_typeof(trades) = 'array' THEN jsonb_array_length(trades) = n_trades ELSE false END),
  CONSTRAINT allocator_trade_read_windows_version_chk
    CHECK (read_version > 0)
);

COMMENT ON TABLE public.allocator_trade_reads IS
  'Phase 171 READCEILING (D-02, TR-1..TR-7). One STATE row per API key for a resumable trade read: the grid origin, the read version, how many claims have run and how many of them stalled, the last job id (an opaque marker, no foreign key, so a new job can start with a fresh stalled-claims count while reusing the stored windows) and an expiry. SERVICE-ROLE ONLY by design: row level security is enabled and forced with no policy, anon and authenticated hold no privilege, service_role holds SELECT, INSERT, UPDATE and DELETE. Rows expire after 7 days (expires_at, written by the worker) and are purged by the worker at claim start, on a successful rebuild and by an hourly sweep; no database-scheduled job. Erased with the key and with the account through ON DELETE CASCADE.';

COMMENT ON TABLE public.allocator_trade_read_windows IS
  'Phase 171 READCEILING (D-02, TR-1..TR-7). The compact trades of each COMPLETE 7-day window of a resumable trade read, as numbered chunks of at most 5,000 trades (primary key api_key_id, window_start_ms, chunk_index; chunk_count says how many chunks the window has, so a half-written window is detectable). Each chunk carries its own expiry and the read version that wrote it; a stored window is reused only by the same read version. SERVICE-ROLE ONLY by design: row level security is enabled and forced with no policy, anon and authenticated hold no privilege, service_role holds SELECT, INSERT, UPDATE and DELETE. Erased with the key and with the account through ON DELETE CASCADE.';

COMMENT ON COLUMN public.allocator_trade_reads.api_key_id IS
  'The API key whose trade history is being read. ON DELETE CASCADE from api_keys (and from auth.users through profiles) IS the erasure path: do NOT add a delete-guard trigger. If one is ever added it MUST exempt current_setting(''quantalyze.sanitize_in_progress'', true) = ''on'' or it aborts account deletion.';

COMMENT ON COLUMN public.allocator_trade_reads.last_job_id IS
  'The compute job that last claimed this read. Opaque marker, deliberately NO foreign key: a job row may be purged while the stored windows are still wanted, and a different id here is what lets a new job start with a fresh stalled-claims count (TR-6).';

COMMENT ON COLUMN public.allocator_trade_read_windows.api_key_id IS
  'The API key the window was read for. ON DELETE CASCADE from api_keys (and from auth.users through profiles) IS the erasure path: do NOT add a delete-guard trigger. If one is ever added it MUST exempt current_setting(''quantalyze.sanitize_in_progress'', true) = ''on'' or it aborts account deletion.';

COMMENT ON COLUMN public.allocator_trade_read_windows.trades IS
  'A JSON array of positional arrays [timestamp_ms, symbol, side, amount, price, cost, fee_cost] in read order, exactly n_trades of them (allocator_trade_read_windows_array_chk). The positional order is part of read_version: changing it requires a new version, never a silent reinterpretation of stored rows.';

-- --------------------------------------------------------------------------
-- STEP 3 - row level security. Enabled and forced on both tables, and NO policy,
-- ON PURPOSE: no role but service_role (which bypasses RLS by attribute) may touch
-- these rows, so the empty policy set is the statement, and the grants in STEP 4
-- are the control.
-- --------------------------------------------------------------------------
ALTER TABLE public.allocator_trade_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocator_trade_reads FORCE ROW LEVEL SECURITY;
ALTER TABLE public.allocator_trade_read_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocator_trade_read_windows FORCE ROW LEVEL SECURITY;

-- --------------------------------------------------------------------------
-- STEP 4 - grants. REVOKE everything first so the result does not depend on the
-- project's default privileges, then grant exactly what the worker needs, in one
-- statement.
-- --------------------------------------------------------------------------
REVOKE ALL ON TABLE public.allocator_trade_reads, public.allocator_trade_read_windows FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.allocator_trade_reads, public.allocator_trade_read_windows TO service_role;

-- ───────────── 4. The marker columns' comments (the columns, the CHECK and the grant came back in section 2).
COMMENT ON COLUMN public.api_keys.history_reconstructed_at IS
  'Phase 167.1.2.1 D-04. When this key''s equity-history reconstruct was '
  'recorded as done. NULL means the key still OWES its reconstruct. Written '
  'only by the analytics worker and the daily fan-out under service_role; no '
  'client INSERT or UPDATE path exists. Seeded by '
  'backfill_api_keys_history_reconstructed_at() from audit_log outcome events '
  '(D-12) and retained done jobs (D-05); a reconstruct_unexpected_noop outcome '
  'leaves it NULL (D-15). READABLE BY authenticated (column GRANT), scoped by '
  'the owner RLS on api_keys. anon has NO grant.';

COMMENT ON COLUMN public.api_keys.history_reconstruct_attempts IS
  'Phase 167.1.2.1 D-04. How many times the daily fan-out has enqueued a '
  'reconstruct for this key. Incremented only by the fan-out SQL, in the same '
  'transaction as the enqueue (D-17), and capped at 5 by PR 2 (D-09). Not reset '
  'on reconnect (D-16). Written only under service_role; no client INSERT or '
  'UPDATE path exists. READABLE BY authenticated (column GRANT), scoped by the '
  'owner RLS on api_keys. anon has NO grant.';


-- ───────────── 5. Both compute_jobs CHECKs, WITH the retired kind, as 20261026120000 declares them.
-- ───────────────────────────── 1(b). compute_jobs_kind_check
-- 20260717233529's 16-kind array VERBATIM with 'okx_archive_rebuild' appended
-- (17 kinds; a strict superset, so no admitted in-flight row can fail the swap).
ALTER TABLE compute_jobs DROP CONSTRAINT IF EXISTS compute_jobs_kind_check;
ALTER TABLE compute_jobs ADD CONSTRAINT compute_jobs_kind_check CHECK (
  kind = ANY (ARRAY[
    'sync_trades'::text,
    'compute_analytics'::text,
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
    'okx_archive_rebuild'::text            -- 2026-10-26: OKX quarterly-archive rebuild (api_key-scoped, hours-long wait)
  ])
);

COMMENT ON CONSTRAINT compute_jobs_kind_check ON compute_jobs IS
  'Simple list-form kind admission check. 2026-10-26: extended with okx_archive_rebuild (Phase 167.1.2.2.2.1 OKXHISTORY, the OKX quarterly bills-history-archive rebuild; api_key-scoped). Re-based on 20260717233529.';

-- ───────────────────────────── 1(c). compute_jobs_kind_target_coherence
-- 20260717233529's FULL definition VERBATIM (every existing arm byte-for-byte; the
-- strategy arm unchanged so src/__tests__/status-bridge-side-kinds-drift.test.ts,
-- which reads the NEWEST declaration of this CHECK, still parses it) plus ONE new
-- api_key arm for okx_archive_rebuild.
ALTER TABLE compute_jobs DROP CONSTRAINT IF EXISTS compute_jobs_kind_target_coherence;
ALTER TABLE compute_jobs ADD CONSTRAINT compute_jobs_kind_target_coherence CHECK (
  ((kind = 'compute_portfolio') AND (portfolio_id IS NOT NULL) AND (strategy_id IS NULL) AND (allocator_id IS NULL))
  OR ((kind = 'rescore_allocator') AND (allocator_id IS NOT NULL) AND (strategy_id IS NULL) AND (portfolio_id IS NULL))
  OR ((kind = ANY (ARRAY['sync_trades', 'compute_analytics', 'poll_positions', 'sync_funding', 'reconcile_strategy', 'compute_intro_snapshot', 'compute_analytics_from_csv', 'derive_broker_dailies', 'stitch_composite'])) AND (strategy_id IS NOT NULL) AND (portfolio_id IS NULL) AND (allocator_id IS NULL))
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
  'Kind<->target-type coherence. 2026-10-26: okx_archive_rebuild added as an api_key-scoped arm (api_key_id NOT NULL, every other target NULL), so the archive wait never flips a published strategy to computing. Preserves the derive_broker_dailies api_key arm and the derive_allocator_equity allocator arm from 20260717233529 - copying an older def would silently drop them.';


-- ───────────── 6. public.first_hop_enqueue_sweep(): the 20261124120400 body, byte for byte (the OLD sentence).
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
    'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists.';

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

-- ───────────── 7. Verify: CATALOGUE ONLY, reads no row.
DO $verify$
DECLARE
  v_oid        oid;
  v_n          integer;
  v_kind_check text;
  v_coherence  text;
  v_sw_oid     oid := to_regprocedure('public.first_hop_enqueue_sweep()');
  v_sw_body    text;
  v_sw_cfg     text[];
  v_sw_owner   text;
  v_sw_grantees text;
BEGIN
  v_oid := to_regprocedure('public.get_admin_compute_jobs(integer,integer,text,text,text)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: public.get_admin_compute_jobs was not re-created';
  END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: get_admin_compute_jobs EXECUTE is not authenticated and service_role only';
  END IF;

  v_oid := to_regprocedure('public.backfill_api_keys_history_reconstructed_at()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: public.backfill_api_keys_history_reconstructed_at was not re-created';
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: the backfill EXECUTE is not service_role only';
  END IF;

  IF to_regclass('public.allocator_trade_reads') IS NULL OR to_regclass('public.allocator_trade_read_windows') IS NULL THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: a trade-read table was not re-created';
  END IF;
  SELECT count(*) INTO v_n FROM pg_class
   WHERE oid IN ('public.allocator_trade_reads'::regclass, 'public.allocator_trade_read_windows'::regclass)
     AND relrowsecurity AND relforcerowsecurity;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: row level security is not enabled and forced on both trade-read tables';
  END IF;

  SELECT count(*) INTO v_n
    FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = 'api_keys'
     AND c.column_name IN ('history_reconstructed_at', 'history_reconstruct_attempts');
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: an api_keys marker column was not re-added';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.api_keys'::regclass AND conname = 'api_keys_history_reconstruct_attempts_nonneg') THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: the CHECK api_keys_history_reconstruct_attempts_nonneg was not re-added';
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_kind_check
    FROM pg_constraint
   WHERE conrelid = 'public.compute_jobs'::regclass AND conname = 'compute_jobs_kind_check';
  SELECT pg_get_constraintdef(oid) INTO v_coherence
    FROM pg_constraint
   WHERE conrelid = 'public.compute_jobs'::regclass AND conname = 'compute_jobs_kind_target_coherence';
  IF v_kind_check IS NULL OR position('''compute_analytics''' IN v_kind_check) = 0
     OR v_coherence IS NULL OR position('''compute_analytics''' IN v_coherence) = 0 THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: a compute_jobs CHECK does not admit compute_analytics again';
  END IF;

  -- 20261124120400's sweep is back: the old tail, SECURITY DEFINER, search_path, owner-only EXECUTE.
  IF v_sw_oid IS NULL THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: public.first_hop_enqueue_sweep() is missing';
  END IF;
  SELECT regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), p.proconfig INTO v_sw_body, v_sw_cfg
    FROM pg_proc p WHERE p.oid = v_sw_oid;
  IF position('Retry the sync, or contact support if this persists.' IN v_sw_body) = 0
     OR position('use the contact form' IN v_sw_body) > 0 THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: the sweep does not carry the 20261124120400 sentence tail again';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_sw_oid)
     OR NOT EXISTS (SELECT 1 FROM unnest(COALESCE(v_sw_cfg, ARRAY[]::text[])) c
                     WHERE regexp_replace(c, '\s', '', 'g') = 'search_path=public,pg_catalog') THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: the sweep is not SECURITY DEFINER with search_path public, pg_catalog';
  END IF;
  SELECT pg_get_userbyid(p.proowner),
         (SELECT string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, ','
                            ORDER BY CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END)
            FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.privilege_type = 'EXECUTE')
    INTO v_sw_owner, v_sw_grantees
    FROM pg_proc p WHERE p.oid = v_sw_oid;
  IF v_sw_grantees IS DISTINCT FROM v_sw_owner THEN
    RAISE EXCEPTION 'Rollback 20261128210000 failed: EXECUTE on the sweep is not held by the owner alone';
  END IF;

  RAISE NOTICE 'Rollback 20261128210000: the two functions, the two empty trade-read tables, the two api_keys marker columns with their CHECK and grant, and both compute_jobs CHECKs with the retired kind, and the 20261124120400 sweep body are back.';
END
$verify$;
