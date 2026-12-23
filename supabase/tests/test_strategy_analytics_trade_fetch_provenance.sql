-- Test: strategy_analytics.trades_fetched_at and strategy_analytics.series_provenance
-- (Phase 167.1.2.2.2 TRADESYNC, plan 02). Guards migration
-- 20261010130000_strategy_analytics_trade_fetch_provenance.sql.
--
-- Background
-- ----------
-- trades_fetched_at is the instant of the last successful trade fetch (single
-- writer: the cron tick), and series_provenance is the range-level record of
-- carried-forward points and named unrecovered gaps. Both are read by public
-- projections, so this gate pins the SHAPE of the carriers and the properties a
-- reader depends on, and nothing about row contents: workers legitimately
-- populate values after deploy, so any assertion on data would be a time bomb.
--
-- Arms (LISTED and EXECUTED in this order; the order is LOAD-BEARING because
-- arms 4 and 5 share the one stand-in row that the 4-SETUP block seeds, arms 7
-- to 8b share the row that 7-SETUP seeds, and arms 9 and 9b share the three rows
-- that 9-SETUP seeds):
--   0  both columns exist; absence is an EXCEPTION, never a skip.
--   1  trades_fetched_at is exactly `timestamp with time zone`.
--   1b series_provenance is exactly `jsonb`. (Phase 248 SQLGATES2: arms 1, 2 and 3
--      were each one composite check over both columns, with a twin for the
--      trades_fetched_at half only. Each now raises per column, and 1b, 2b and 3b
--      carry the series_provenance twins.)
--   2  trades_fetched_at is NULLABLE. NULL is the honest value for every existing
--      row, and a NOT NULL is a 23502 timebomb against every writer that upserts
--      the row without the column.
--   2b series_provenance is NULLABLE, for the same reason.
--   3  trades_fetched_at has no DEFAULT. A default would stamp a fetch instant on
--      rows nobody observed.
--   3b series_provenance has no DEFAULT. A default would stamp a provenance claim
--      on rows nobody observed.
--   4  the CHECK rejects a JSON array and a JSON string, and admits an object and
--      NULL. The reader validates the arrays; the database enforces object-ness.
--   4b the CHECK's DEFINITION (pg_get_constraintdef) is exactly the object-or-NULL
--      predicate. Arm 4 probes only an array and a string, so a predicate widened
--      to also admit a number passes arm 4 and fails here.
--   5  trigger non-interference: a single-column UPDATE of trades_fetched_at
--      leaves every OTHER column of the row equal. The cron stamps this column
--      on every tick, so a BEFORE UPDATE trigger that reacted to it (for example
--      by rewriting computation_status) would corrupt strategy state daily.
--   6  anon can SELECT both columns, so the public projections can read them.
--   7  an authenticated NON-OWNER reads 0 rows of an unpublished strategy's
--      analytics row, behind 7-OWN (the owner reads its own: without it a policy
--      that hides the row from everyone would pass 7 and 7b).
--   7b anon reads 0 rows of the same row.
--   8  an authenticated OWNER's UPDATE of trades_fetched_at changes nothing (0 rows
--      or 42501). The columns are written by the service role only.
--   8b the same for series_provenance.
--   9  trigger non-interference on a COMPUTING row, which arm 5 (a complete row)
--      does not cover: the every-tick stamp moves no column but computing_started_at.
--   9b the real stamp trigger's states: computing_started_at is repair-stamped on a
--      computing row that has none, kept on a computing row that has one, and
--      cleared on a row that is not computing.
--
-- ⚠️ WHAT ARM 5 MEASURES, per lane. On the pg-lane (scripts/pg-lane) the table
-- is the 03-fixture stand-in, which carries NO trigger: there arm 5 measures the
-- stand-in, and its twin installs the trigger the arm must catch. The two REAL
-- BEFORE UPDATE triggers on the table (strategy_analytics_drop_stale_error_provenance_trigger
-- and strategy_analytics_stamp_computing_started_trigger, supabase/schema/baseline.sql)
-- are exercised by the SAME arm when `sql-tests` runs this file on the
-- local-stack lane, which loads the baseline. The stand-in proves the arm can
-- fail; the baseline proves the real triggers stay quiet.
-- Phase 248 SQLGATES2 (SQLG-03 item 5): the pg-lane setup chain below now applies the
-- real strategy_analytics_stamp_computing_started_trigger (migration
-- 20260803120000, via the reaper gate's chain), so arms 9 and 9b measure that trigger
-- on the pg-lane itself and no longer only on the local-stack lane.
--
-- ⚠️ WHAT ARM 6 MEASURES. has_column_privilege also reads TABLE-level grants, so
-- its twin revokes at table level. The grants come from fixture 07 (Supabase's
-- default privileges) on the pg-lane and from the bootstrap on the baseline.
--
-- ANTI-GREEN-SKIP CONTRACT. Absence of either column is an EXCEPTION. A gate
-- that green-skips when the object under test is absent is not evidence, and
-- merging supabase/migrations/** applies to PRODUCTION, so nothing in the merge
-- path would make a missing column appear. Do not add a presence skip.
--
-- Every identity carries a digit (`4-SETUP`, never a bare letter). The runner's
-- `sectionOfIdentity` collapses a trailing `-SUFFIX` into its parent only when a
-- digit precedes it, so `4-SETUP` and `5-WROTE` are sub-arms covered by their
-- parent's twin. They are vacuity guards ("the fixture reached the state this
-- arm is about"), not claims about the migration.
--
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL DO block, RAISE EXCEPTION on
-- failure. No psql meta-commands. The whole test rolls back.
--
-- ⭐ RED-UNDER ANNOTATIONS. Each assertion below carries a prose `RED-UNDER:`
-- and a machine-readable `RED-UNDER-M:` twin the mutation runner applies on a
-- throwaway pg-lane cluster to PROVE the arm reds on its own, then restores
-- GREEN. Schema: scripts/mutation-runner/GRAMMAR.md.
-- ⚠️ Six twins (1, 1b, 2, 2b, 3, 3b) are LAYERED: the migration re-asserts type,
-- nullability and default-absence in its own apply-time DO block, so mutating
-- the shape aborts the APPLY before this gate can speak. The extra step removes
-- only the matching verify term. That duplication is the point of the file: a
-- migration DO block runs once, this runs on every CI build.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","supabase/migrations/20260405061912_rls_policies.sql","scripts/pg-lane/fixtures/27-fixture-strategy-analytics-computation-error.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","scripts/pg-lane/fixtures/29-fixture-compute-jobs-priority.sql","supabase/migrations/20260412094454_sync_strategy_analytics_status.sql","supabase/migrations/20260505115047_mark_compute_job_atomic_status_bridge.sql","supabase/migrations/20260510175507_process_key_long_compute_job_kinds_repair.sql","supabase/migrations/20260515114555_compute_jobs_claim_token_fencing.sql","supabase/migrations/20260516104201_compute_jobs_audit_2026_05_07_residual.sql","supabase/migrations/20260522111858_compute_analytics_from_csv_kind.sql","supabase/migrations/20260528183100_mark_compute_job_strict_claim_token.sql","supabase/migrations/20260529180000_fix_mark_compute_job_failed_error_kind_column.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","supabase/migrations/20260707120000_sync_status_preserve_warnings.sql","supabase/migrations/20260708120000_sync_status_failed_final_bounce.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710130000_stitch_composite_kind.sql","supabase/migrations/20260710150000_sync_status_supersede_failed_per_kind.sql","supabase/migrations/20260802120000_strategy_analytics_stuck_computing_reaper.sql","supabase/migrations/20260803120000_strategy_analytics_stamp_trigger_null_stamp_clock_start.sql","supabase/migrations/20260803130000_reaper_limit_bound_materialized_cte.sql","supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql"]}

BEGIN;

DO $$
DECLARE
  v_type_t   TEXT;
  v_type_s   TEXT;
  v_null_t   TEXT;
  v_null_s   TEXT;
  v_def_t    TEXT;
  v_def_s    TEXT;
  v_user     UUID := gen_random_uuid();
  v_sid      UUID;
  v_raised   BOOLEAN;
  v_cname    TEXT;
  v_msg      TEXT;
  v_before   JSONB;
  v_after    JSONB;
  v_diff     TEXT;
  v_stamped  TIMESTAMPTZ;
  v_condef   TEXT;
  v_other    UUID := gen_random_uuid();
  v_sid7     UUID;
  v_n        BIGINT;
  v_state    TEXT;
  v_seed_t   TIMESTAMPTZ;
  v_seed_s   JSONB := '{"unrecovered_gaps":[]}'::jsonb;
  v_seen_t   TIMESTAMPTZ;
  v_seen_s   JSONB;
  v_sid9a    UUID;
  v_sid9b    UUID;
  v_sid9c    UUID;
  v_stamp9b  TIMESTAMPTZ;
  v_stamp9c  TIMESTAMPTZ;
  v_started  TIMESTAMPTZ;
  v_before9  JSONB;
  v_after9   JSONB;
  v_bad      TEXT;
BEGIN
  -- ===== ARM 0 — both columns exist. ABSENCE IS A FAILURE, NOT A SKIP ======
  SELECT data_type, is_nullable, column_default
    INTO v_type_t, v_null_t, v_def_t
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'strategy_analytics'
     AND column_name = 'trades_fetched_at';
  SELECT data_type, is_nullable, column_default
    INTO v_type_s, v_null_s, v_def_s
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'strategy_analytics'
     AND column_name = 'series_provenance';

  -- RED-UNDER: drop trades_fetched_at on the live lane AFTER the apply list has
  --            run, so the gate meets a database on which the column migration
  --            is not in force. ⚠️ A `sql` step and NOT an `edit` that renames
  --            the column: the migration's own verify block asserts presence and
  --            would RAISE, aborting the apply, so no arm could be the FIRST
  --            failure and the runner would score a defect, not a bite.
  -- RED-UNDER-M: {"arm":"0","apply":[{"kind":"sql","stmt":"ALTER TABLE public.strategy_analytics DROP COLUMN trades_fetched_at"}]}
  IF v_type_t IS NULL OR v_type_s IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (0): strategy_analytics is missing trades_fetched_at and/or series_provenance (found: trades_fetched_at=%, series_provenance=%). The column migration 20261010130000 is not in force on this database; apply it and re-run (expect this once on the PR that introduces it, because this repo applies migrations on MERGE and not on PR). ⛔ Do NOT turn this into a RAISE NOTICE skip.', COALESCE(v_type_t, 'ABSENT'), COALESCE(v_type_s, 'ABSENT');
  END IF;

  -- ===== ARM 1 — types ======================================================
  -- RED-UNDER: narrow trades_fetched_at to `timestamp` (no zone) in the ADD
  --            COLUMN of 20261010130000. Every instant the cron stamps is then
  --            read back as a wall-clock value in the SESSION zone, and the
  --            freshness line the public pages render shifts by the offset.
  --            LAYERED: the migration reads the type back too, because
  --            `ADD COLUMN IF NOT EXISTS` no-ops on a pre-existing column of any
  --            type, so the second step removes that term only.
  -- RED-UNDER-M: {"arm":"1","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamptz NULL,","replace":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamp NULL,","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"AND ((c.column_name = 'trades_fetched_at' AND c.data_type <> 'timestamp with time zone')","replace":"AND ((c.column_name = 'trades_fetched_at' AND FALSE)","occurrences":1}]}
  IF v_type_t <> 'timestamp with time zone' THEN
    RAISE EXCEPTION 'TEST FAILED (1): trades_fetched_at must be timestamp with time zone, got %', v_type_t;
  END IF;

  -- ===== ARM 1b — series_provenance type ====================================
  -- RED-UNDER: narrow series_provenance to `json` in the ADD COLUMN of
  --            20261010130000. The CHECK's jsonb_typeof(json) does not exist, so
  --            the twin re-points the migration's CHECK to json_typeof as well,
  --            or the apply would abort before the gate could speak. The reader
  --            and every jsonb operator the public projections use then fail on
  --            a column that is not jsonb.
  --            LAYERED: the migration reads the type back too, so the third step
  --            removes that term only.
  -- RED-UNDER-M: {"arm":"1b","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS series_provenance jsonb NULL;","replace":"ADD COLUMN IF NOT EXISTS series_provenance json NULL;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"jsonb_typeof(series_provenance) = 'object');","replace":"json_typeof(series_provenance) = 'object');","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"OR (c.column_name = 'series_provenance' AND c.data_type <> 'jsonb'))","replace":"OR (c.column_name = 'series_provenance' AND FALSE))","occurrences":1}]}
  IF v_type_s <> 'jsonb' THEN
    RAISE EXCEPTION 'TEST FAILED (1b): series_provenance must be jsonb, got %', v_type_s;
  END IF;

  -- ===== ARM 2 — nullable ===================================================
  -- RED-UNDER: add `NOT NULL` to trades_fetched_at in 20261010130000 (with no
  --            default, so arm 3 stays green and this arm is the only one that
  --            moves). Every existing writer that upserts strategy_analytics
  --            without the column then fails 23502 on a live money path, and
  --            NULL is the honest value for a strategy that was never fetched.
  --            LAYERED: the migration asserts nullability too.
  -- RED-UNDER-M: {"arm":"2","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamptz NULL,","replace":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamptz NOT NULL,","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"AND c.is_nullable <> 'YES';","replace":"AND FALSE;","occurrences":1}]}
  IF v_null_t <> 'YES' THEN
    RAISE EXCEPTION 'TEST FAILED (2): trades_fetched_at must be NULLABLE, got is_nullable=%. A NOT NULL is a 23502 timebomb against every writer that upserts strategy_analytics without the column, and NULL is the honest value for a strategy never fetched', v_null_t;
  END IF;

  -- ===== ARM 2b — series_provenance nullable ================================
  -- RED-UNDER: add `NOT NULL` to series_provenance in 20261010130000 (no default,
  --            so arm 3b stays green and this arm is the only one that moves).
  --            Every writer that upserts strategy_analytics without the column
  --            then fails 23502, and NULL is the normal state of a strategy with
  --            no range record.
  --            LAYERED: the migration asserts nullability too.
  -- RED-UNDER-M: {"arm":"2b","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS series_provenance jsonb NULL;","replace":"ADD COLUMN IF NOT EXISTS series_provenance jsonb NOT NULL;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"AND c.is_nullable <> 'YES';","replace":"AND FALSE;","occurrences":1}]}
  IF v_null_s <> 'YES' THEN
    RAISE EXCEPTION 'TEST FAILED (2b): series_provenance must be NULLABLE, got is_nullable=%. A NOT NULL is a 23502 timebomb against every writer that upserts strategy_analytics without the column, and NULL is the normal state of a strategy with no range record', v_null_s;
  END IF;

  -- ===== ARM 3 — no default =================================================
  -- RED-UNDER: give trades_fetched_at a `DEFAULT now()` in 20261010130000. Every
  --            row created afterwards would claim a trade fetch that never
  --            happened, which is worse than a wrong value: it reads as a
  --            deliberate, fresh one. The column stays nullable and timestamptz,
  --            so arms 1 and 2 are untouched.
  --            LAYERED: the migration asserts default-absence too.
  -- RED-UNDER-M: {"arm":"3","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamptz NULL,","replace":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamptz NULL DEFAULT now(),","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"AND c.column_default IS NOT NULL;","replace":"AND FALSE;","occurrences":1}]}
  IF v_def_t IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (3): trades_fetched_at may not carry a DEFAULT, got %. A default stamps a fetch instant on rows nobody observed', v_def_t;
  END IF;

  -- ===== ARM 3b — series_provenance has no default ==========================
  -- RED-UNDER: give series_provenance a `DEFAULT '{}'::jsonb` in 20261010130000.
  --            Every row created afterwards would carry an empty provenance
  --            record that reads as a deliberate claim of "no gaps". The column
  --            stays nullable and jsonb, so arms 1b and 2b are untouched.
  --            LAYERED: the migration asserts default-absence too.
  -- RED-UNDER-M: {"arm":"3b","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS series_provenance jsonb NULL;","replace":"ADD COLUMN IF NOT EXISTS series_provenance jsonb NULL DEFAULT '{}'::jsonb;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"AND c.column_default IS NOT NULL;","replace":"AND FALSE;","occurrences":1}]}
  IF v_def_s IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (3b): series_provenance may not carry a DEFAULT, got %. A default stamps a provenance claim on rows nobody observed', v_def_s;
  END IF;

  -- ----- 4-SETUP: one strategy_analytics row, through the FK chain ----------
  -- strategy_analytics.strategy_id -> strategies.id -> profiles.id -> auth.users.id
  -- on the baseline; the pg-lane stand-in carries the chain too, so the same
  -- inserts run on both. Only computation_status is set beyond the key.
  INSERT INTO auth.users (id, email)
    VALUES (v_user, 'sa-tfp-arms-' || v_user || '@invalid.local');
  INSERT INTO public.profiles (id, display_name)
    VALUES (v_user, 'sa-tfp-arms') ON CONFLICT (id) DO NOTHING;
  -- Approved, because an account that waits for approval creates no strategy and no share (20261224056020).
  UPDATE profiles SET manager_status = 'verified', allocator_status = 'verified' WHERE id = v_user;
  INSERT INTO public.strategies (user_id, name)
    VALUES (v_user, 'sa-tfp-arm-4') RETURNING id INTO v_sid;
  INSERT INTO public.strategy_analytics (strategy_id, computation_status)
    VALUES (v_sid, 'complete');
  IF NOT EXISTS (SELECT 1 FROM public.strategy_analytics WHERE strategy_id = v_sid) THEN
    RAISE EXCEPTION 'TEST FAILED (4-SETUP): the stand-in strategy_analytics row was not created, so arms 4 and 5 below would be asking about a row that does not exist.';
  END IF;

  -- ===== ARM 4 — series_provenance must be a JSON object or NULL ============
  -- RED-UNDER: weaken the CHECK in 20261010130000 to `CHECK (true)` (the name
  --            stays, so the verify block's by-name presence term does not
  --            move). A runbook typo then stores a JSON array or string, and the
  --            reader (plan 10), which expects an object with named arrays, would
  --            read a malformed value that the database had vouched for.
  -- RED-UNDER-M: {"arm":"4","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"CHECK (series_provenance IS NULL OR jsonb_typeof(series_provenance) = 'object');","replace":"CHECK (true);","occurrences":1}]}
  -- (a) a JSON array is refused, by the named constraint.
  v_raised := false; v_cname := NULL;
  BEGIN
    UPDATE public.strategy_analytics SET series_provenance = '[]'::jsonb WHERE strategy_id = v_sid;
  EXCEPTION WHEN check_violation THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_cname = CONSTRAINT_NAME;
  END;
  IF NOT v_raised OR v_cname IS DISTINCT FROM 'strategy_analytics_series_provenance_is_object' THEN
    RAISE EXCEPTION 'TEST FAILED (4): a JSON array was not refused by strategy_analytics_series_provenance_is_object (raised=%, constraint=%)', v_raised, COALESCE(v_cname, 'none');
  END IF;
  -- (b) a JSON string is refused, by the named constraint.
  v_raised := false; v_cname := NULL;
  BEGIN
    UPDATE public.strategy_analytics SET series_provenance = '"x"'::jsonb WHERE strategy_id = v_sid;
  EXCEPTION WHEN check_violation THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_cname = CONSTRAINT_NAME;
  END;
  IF NOT v_raised OR v_cname IS DISTINCT FROM 'strategy_analytics_series_provenance_is_object' THEN
    RAISE EXCEPTION 'TEST FAILED (4): a JSON string was not refused by strategy_analytics_series_provenance_is_object (raised=%, constraint=%)', v_raised, COALESCE(v_cname, 'none');
  END IF;
  -- (c) an object and NULL are admitted. Anything else would make the CHECK a
  --     refusal of the documented shape rather than a guard against a malformed one.
  v_msg := NULL;
  BEGIN
    UPDATE public.strategy_analytics SET series_provenance = '{}'::jsonb WHERE strategy_id = v_sid;
    UPDATE public.strategy_analytics
       SET series_provenance = '{"unrecovered_gaps":[{"from":"2026-01-01","to":"2026-01-03","recorded_at":"2026-10-10T00:00:00Z"}]}'::jsonb
     WHERE strategy_id = v_sid;
    UPDATE public.strategy_analytics SET series_provenance = NULL WHERE strategy_id = v_sid;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_msg IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (4): an object or NULL was refused (%), so the CHECK rejects the documented shape', v_msg;
  END IF;

  -- ===== ARM 4b — the CHECK's definition is exactly object-or-NULL ==========
  -- Arm 4 refuses an array and a string and admits an object and NULL. A CHECK widened
  -- to also admit a number (or a boolean) passes all of that, so this arm reads the
  -- constraint's own definition. The expected text is PostgreSQL's deparse of the
  -- migration's predicate.
  SELECT pg_get_constraintdef(c.oid) INTO v_condef
    FROM pg_constraint c
   WHERE c.conrelid = 'public.strategy_analytics'::regclass
     AND c.conname = 'strategy_analytics_series_provenance_is_object';
  -- RED-UNDER: widen the CHECK in 20261010130000 to also admit a JSON number —
  --            `jsonb_typeof(series_provenance) IN ('object', 'number')`. Arm 4
  --            probes only an array and a string, so it stays green.
  -- RED-UNDER-M: {"arm":"4b","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"jsonb_typeof(series_provenance) = 'object');","replace":"jsonb_typeof(series_provenance) IN ('object', 'number'));","occurrences":1}]}
  IF v_condef IS DISTINCT FROM $def$CHECK (((series_provenance IS NULL) OR (jsonb_typeof(series_provenance) = 'object'::text)))$def$ THEN
    RAISE EXCEPTION 'TEST FAILED (4b): strategy_analytics_series_provenance_is_object is defined as %, expected the object-or-NULL predicate. A wider predicate vouches for a value the reader cannot parse', COALESCE(v_condef, 'ABSENT');
  END IF;

  -- ===== ARM 5 — a trades_fetched_at-only UPDATE moves no other column ======
  -- RED-UNDER: install a BEFORE UPDATE trigger on strategy_analytics that
  --            rewrites computation_status whenever trades_fetched_at changes.
  --            Expressed as two live `sql` steps rather than an edit because the
  --            drift being modelled is a LATER migration adding such a trigger;
  --            20261010130000 carries none to remove. The cron stamps this
  --            column on every tick, so such a trigger would move strategy state
  --            on every tick.
  -- RED-UNDER-M: {"arm":"5","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.zz_twin_tfp_react() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.trades_fetched_at IS DISTINCT FROM OLD.trades_fetched_at THEN NEW.computation_status := 'twin-moved'; END IF; RETURN NEW; END $f$"},{"kind":"sql","stmt":"CREATE TRIGGER zz_twin_tfp_react_trigger BEFORE UPDATE ON public.strategy_analytics FOR EACH ROW EXECUTE FUNCTION public.zz_twin_tfp_react()"}]}
  SELECT to_jsonb(sa) - 'trades_fetched_at' INTO v_before
    FROM public.strategy_analytics sa WHERE sa.strategy_id = v_sid;
  UPDATE public.strategy_analytics SET trades_fetched_at = now() WHERE strategy_id = v_sid;
  SELECT to_jsonb(sa) - 'trades_fetched_at', sa.trades_fetched_at INTO v_after, v_stamped
    FROM public.strategy_analytics sa WHERE sa.strategy_id = v_sid;
  IF v_stamped IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (5-WROTE): the single-column UPDATE left trades_fetched_at NULL, so arm 5 would compare two rows that were never written.';
  END IF;
  IF v_before IS DISTINCT FROM v_after THEN
    SELECT string_agg(k, ', ') INTO v_diff
      FROM jsonb_object_keys(v_before) AS k
     WHERE v_before -> k IS DISTINCT FROM v_after -> k;
    RAISE EXCEPTION 'TEST FAILED (5): an UPDATE of trades_fetched_at alone changed other column(s): %. A BEFORE UPDATE trigger reacts to the cron stamp and would move strategy state on every tick', v_diff;
  END IF;

  -- ===== ARM 6 — anon can read both columns =================================
  -- RED-UNDER: REVOKE SELECT on strategy_analytics from anon (table level,
  --            because has_column_privilege also reads table-level grants). The
  --            public projections then read the freshness and provenance columns
  --            as anon and every one answers a permission error instead of the
  --            row.
  -- RED-UNDER-M: {"arm":"6","apply":[{"kind":"sql","stmt":"REVOKE SELECT ON public.strategy_analytics FROM anon"}]}
  IF NOT has_column_privilege('anon', 'public.strategy_analytics', 'trades_fetched_at', 'SELECT')
     OR NOT has_column_privilege('anon', 'public.strategy_analytics', 'series_provenance', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (6): anon cannot SELECT trades_fetched_at and/or series_provenance, so the public projections cannot read them (trades_fetched_at=%, series_provenance=%)',
      has_column_privilege('anon', 'public.strategy_analytics', 'trades_fetched_at', 'SELECT'),
      has_column_privilege('anon', 'public.strategy_analytics', 'series_provenance', 'SELECT');
  END IF;

  -- ----- 7-SETUP: an UNPUBLISHED strategy whose analytics row carries both values ---
  -- INSERT only (the baseline carries BEFORE UPDATE triggers on strategies). The name
  -- is what a scratch-lane neuter keys on when this guard is proven.
  INSERT INTO public.strategies (user_id, name, status)
    VALUES (v_user, 'sa-tfp-arm-7', 'draft') RETURNING id INTO v_sid7;
  v_seed_t := date_trunc('second', now() - interval '2 hours');
  INSERT INTO public.strategy_analytics (strategy_id, computation_status, trades_fetched_at, series_provenance)
    VALUES (v_sid7, 'complete', v_seed_t, v_seed_s);
  IF NOT EXISTS (SELECT 1 FROM public.strategy_analytics
                  WHERE strategy_id = v_sid7 AND trades_fetched_at = v_seed_t AND series_provenance = v_seed_s) THEN
    RAISE EXCEPTION 'TEST FAILED (7-SETUP): the unpublished strategy_analytics row did not read back with both seeded values, so arms 7 to 8b below would be asking about a row that carries nothing to protect.';
  END IF;

  -- ===== ARM 7-OWN — positive control: the OWNER reads its own values =========
  -- Without this, a policy that hides the row from EVERYONE would pass arms 7 and 7b.
  -- No handler: a raw error fails raw.
  v_n := NULL; v_seen_t := NULL; v_seen_s := NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.strategy_analytics
   WHERE strategy_id = v_sid7 AND (trades_fetched_at IS NOT NULL OR series_provenance IS NOT NULL);
  SELECT trades_fetched_at, series_provenance INTO v_seen_t, v_seen_s
    FROM public.strategy_analytics WHERE strategy_id = v_sid7;
  RESET ROLE;
  IF v_n IS DISTINCT FROM 1 OR v_seen_t IS DISTINCT FROM v_seed_t OR v_seen_s IS DISTINCT FROM v_seed_s THEN
    RAISE EXCEPTION 'TEST FAILED (7-OWN): the owner read % row(s) of its own strategy_analytics row (trades_fetched_at=%, series_provenance=%), expected 1 row carrying both seeded values. Arms 7 and 7b would otherwise pass over a policy that hides the row from everyone, owner included.', v_n, COALESCE(v_seen_t::text, 'NULL'), COALESCE(v_seen_s::text, 'NULL');
  END IF;

  -- ===== ARM 7 — an authenticated NON-OWNER reads nothing =====================
  -- ⛔ The handler records the SQLSTATE and nothing else (lint R1), narrowed to
  -- insufficient_privilege: a 42501 is an equally valid denial, any other error is a
  -- raw failure of the probe.
  -- RED-UNDER: add a permissive SELECT policy for authenticated that admits every
  --            row — the shape of an `analytics_read` loosened to any signed-in
  --            user. A visitor with an account then reads another tenant's
  --            unpublished fetch instant and provenance record.
  -- RED-UNDER-M: {"arm":"7","apply":[{"kind":"sql","stmt":"CREATE POLICY zz_twin_tfp_read_leak ON public.strategy_analytics FOR SELECT TO authenticated USING (true)"}]}
  v_n := NULL; v_state := NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    SELECT count(*) INTO v_n FROM public.strategy_analytics
     WHERE strategy_id = v_sid7 AND (trades_fetched_at IS NOT NULL OR series_provenance IS NOT NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := SQLSTATE;
  END;
  RESET ROLE;
  IF v_state IS NULL AND v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (7): an authenticated non-owner read % row(s) of an unpublished strategy''s trades_fetched_at / series_provenance, expected 0. analytics_read admits a published strategy or the owner and nobody else.', v_n;
  END IF;

  -- ===== ARM 7b — anon reads nothing ==========================================
  -- RED-UNDER: the same leak for anon — a permissive SELECT policy `TO anon USING
  --            (true)`. Arm 7 stays green under it, because its probe runs as
  --            authenticated.
  -- RED-UNDER-M: {"arm":"7b","apply":[{"kind":"sql","stmt":"CREATE POLICY zz_twin_tfp_anon_read_leak ON public.strategy_analytics FOR SELECT TO anon USING (true)"}]}
  v_n := NULL; v_state := NULL;
  PERFORM set_config('request.jwt.claims', NULL, true);
  SET LOCAL ROLE anon;
  BEGIN
    SELECT count(*) INTO v_n FROM public.strategy_analytics
     WHERE strategy_id = v_sid7 AND (trades_fetched_at IS NOT NULL OR series_provenance IS NOT NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := SQLSTATE;
  END;
  RESET ROLE;
  IF v_state IS NULL AND v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (7b): anon read % row(s) of an unpublished strategy''s trades_fetched_at / series_provenance, expected 0. A visitor holding the publishable key sees published strategies only.', v_n;
  END IF;

  -- ===== ARM 8 — an authenticated OWNER cannot write trades_fetched_at ========
  -- The baseline grants authenticated table-level UPDATE, so the policy alone denies,
  -- by filtering the UPDATE to 0 rows. 0 rows and 42501 are equally valid denials; the
  -- re-read after RESET ROLE is the proof that nothing changed.
  -- RED-UNDER: add a permissive UPDATE policy for authenticated that admits every
  --            row — `analytics_update_deny` (USING false) is then outvoted, and
  --            an owner rewrites the cron's single-writer freshness instant.
  -- RED-UNDER-M: {"arm":"8","apply":[{"kind":"sql","stmt":"CREATE POLICY zz_twin_tfp_write_leak ON public.strategy_analytics FOR UPDATE TO authenticated USING (true)"}]}
  v_n := NULL; v_state := NULL; v_seen_t := NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.strategy_analytics SET trades_fetched_at = v_seed_t + interval '1 hour' WHERE strategy_id = v_sid7;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := SQLSTATE;
  END;
  RESET ROLE;
  SELECT trades_fetched_at INTO v_seen_t FROM public.strategy_analytics WHERE strategy_id = v_sid7;
  IF v_state IS NULL AND (v_n IS DISTINCT FROM 0 OR v_seen_t IS DISTINCT FROM v_seed_t) THEN
    RAISE EXCEPTION 'TEST FAILED (8): an authenticated owner UPDATE of trades_fetched_at touched % row(s) and left %, expected 0 rows and the seeded %. The column is written by the service role only.', v_n, COALESCE(v_seen_t::text, 'NULL'), v_seed_t;
  END IF;

  -- ===== ARM 8b — an authenticated OWNER cannot write series_provenance =======
  -- RED-UNDER: the same write-leak policy. One policy defeats BOTH writes and arm 8
  --            would fire first, so this arm is observed with arm 8 neutered
  --            (GRAMMAR Shape 2).
  -- RED-UNDER-M: {"arm":"8b","apply":[{"kind":"sql","stmt":"CREATE POLICY zz_twin_tfp_write_leak ON public.strategy_analytics FOR UPDATE TO authenticated USING (true)"}],"neuter":[{"arm":"8"}]}
  v_n := NULL; v_state := NULL; v_seen_s := NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.strategy_analytics SET series_provenance = '{"twin":1}'::jsonb WHERE strategy_id = v_sid7;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := SQLSTATE;
  END;
  RESET ROLE;
  SELECT series_provenance INTO v_seen_s FROM public.strategy_analytics WHERE strategy_id = v_sid7;
  IF v_state IS NULL AND (v_n IS DISTINCT FROM 0 OR v_seen_s IS DISTINCT FROM v_seed_s) THEN
    RAISE EXCEPTION 'TEST FAILED (8b): an authenticated owner UPDATE of series_provenance touched % row(s) and left %, expected 0 rows and the seeded %. The column is written by the go-live runbook and the service role only.', v_n, COALESCE(v_seen_s::text, 'NULL'), v_seed_s;
  END IF;

  -- ----- 9-SETUP: three rows in three computing states, seeded by INSERT ---------
  -- (a) computing, no stamp; (b) computing, stamped an hour ago; (c) complete, with a
  -- stale stamp. The strategy names are what the scratch-lane neuters key on.
  v_stamp9b := date_trunc('second', now() - interval '1 hour');
  v_stamp9c := date_trunc('second', now() - interval '1 day');
  INSERT INTO public.strategies (user_id, name) VALUES (v_user, 'sa-tfp-arm-9a') RETURNING id INTO v_sid9a;
  INSERT INTO public.strategies (user_id, name) VALUES (v_user, 'sa-tfp-arm-9b') RETURNING id INTO v_sid9b;
  INSERT INTO public.strategies (user_id, name) VALUES (v_user, 'sa-tfp-arm-9c') RETURNING id INTO v_sid9c;
  INSERT INTO public.strategy_analytics (strategy_id, computation_status, computing_started_at)
    VALUES (v_sid9a, 'computing', NULL);
  INSERT INTO public.strategy_analytics (strategy_id, computation_status, computing_started_at)
    VALUES (v_sid9b, 'computing', v_stamp9b);
  INSERT INTO public.strategy_analytics (strategy_id, computation_status, computing_started_at)
    VALUES (v_sid9c, 'complete', v_stamp9c);
  SELECT count(*) INTO v_n FROM public.strategy_analytics
   WHERE (strategy_id = v_sid9a AND computation_status = 'computing' AND computing_started_at IS NULL)
      OR (strategy_id = v_sid9b AND computation_status = 'computing' AND computing_started_at = v_stamp9b)
      OR (strategy_id = v_sid9c AND computation_status = 'complete'  AND computing_started_at = v_stamp9c);
  IF v_n IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'TEST FAILED (9-SETUP): % of the 3 seeded strategy_analytics rows read back as seeded (computing without a stamp, computing with one, complete with a stale one), so arms 9 and 9b would be asking about states that were never reached.', v_n;
  END IF;

  -- ===== ARM 9 — the every-tick stamp on a COMPUTING row moves nothing else ====
  -- Arm 5 proves this for a complete row. The cron accepts the stamp on every row
  -- state, and a trigger that reacts only to a computing row (analytics_runner's
  -- row) would corrupt a live run. computing_started_at is excluded: the real stamp
  -- trigger owns it and arm 9b measures it.
  -- RED-UNDER: install a BEFORE UPDATE trigger that rewrites computation_status to
  --            `complete` when a computing row's trades_fetched_at changes. Arm 5's
  --            row is complete, so arm 5 stays green.
  -- RED-UNDER-M: {"arm":"9","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.zz_twin_tfp_react_computing() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF OLD.computation_status = 'computing' AND NEW.trades_fetched_at IS DISTINCT FROM OLD.trades_fetched_at THEN NEW.computation_status := 'complete'; END IF; RETURN NEW; END $f$"},{"kind":"sql","stmt":"CREATE TRIGGER zz_twin_tfp_react_computing BEFORE UPDATE ON public.strategy_analytics FOR EACH ROW EXECUTE FUNCTION public.zz_twin_tfp_react_computing()"}]}
  SELECT to_jsonb(sa) - 'trades_fetched_at' - 'computing_started_at' INTO v_before9
    FROM public.strategy_analytics sa WHERE sa.strategy_id = v_sid9b;
  UPDATE public.strategy_analytics SET trades_fetched_at = now() WHERE strategy_id = v_sid9b;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  SELECT to_jsonb(sa) - 'trades_fetched_at' - 'computing_started_at' INTO v_after9
    FROM public.strategy_analytics sa WHERE sa.strategy_id = v_sid9b;
  IF v_n IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (9-WROTE): the trades_fetched_at UPDATE of the computing row touched % row(s), expected 1, so arm 9 would compare two rows that were never written.', v_n;
  END IF;
  IF v_before9 IS DISTINCT FROM v_after9 THEN
    SELECT string_agg(k, ', ') INTO v_diff
      FROM jsonb_object_keys(v_before9) AS k
     WHERE v_before9 -> k IS DISTINCT FROM v_after9 -> k;
    RAISE EXCEPTION 'TEST FAILED (9): an UPDATE of trades_fetched_at alone on a COMPUTING row changed other column(s): %. A BEFORE UPDATE trigger reacts to the cron stamp and would move a live analytics run on every tick', v_diff;
  END IF;

  -- ===== ARM 9b — the real stamp trigger's three states ========================
  -- Row (b) was updated by arm 9 above and must have KEPT its stamp. Rows (a) and (c)
  -- are updated here: (a) computing without a stamp is repair-stamped, (c) not
  -- computing is cleared. Each failed state is named in one message.
  -- RED-UNDER: drop strategy_analytics_stamp_computing_started_trigger on the live
  --            lane — no row state is then coerced, and a computing row that lost
  --            its stamp stays unstamped for the reaper to find. Arm 9 excludes
  --            computing_started_at, so it stays green.
  -- RED-UNDER-M: {"arm":"9b","apply":[{"kind":"sql","stmt":"DROP TRIGGER strategy_analytics_stamp_computing_started_trigger ON public.strategy_analytics"}]}
  -- One UPDATE per row, each bound to a single seeded id, so analytics-service/tests/
  -- test_sql_gate_scoped_updates.py (D-05) accepts both: it takes `= <identifier>`, not `IN (...)`.
  v_bad := NULL;
  UPDATE public.strategy_analytics SET trades_fetched_at = now() WHERE strategy_id = v_sid9a;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n IS DISTINCT FROM 1 THEN
    v_bad := concat_ws('; ', v_bad, 'the UPDATE of row (a) touched ' || COALESCE(v_n::text, 'NULL') || ' row(s), expected 1');
  END IF;
  UPDATE public.strategy_analytics SET trades_fetched_at = now() WHERE strategy_id = v_sid9c;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n IS DISTINCT FROM 1 THEN
    v_bad := concat_ws('; ', v_bad, 'the UPDATE of row (c) touched ' || COALESCE(v_n::text, 'NULL') || ' row(s), expected 1');
  END IF;
  SELECT computing_started_at INTO v_started FROM public.strategy_analytics WHERE strategy_id = v_sid9a;
  IF v_started IS NULL THEN
    v_bad := concat_ws('; ', v_bad, 'a computing row without a stamp was not repair-stamped');
  END IF;
  SELECT computing_started_at INTO v_started FROM public.strategy_analytics WHERE strategy_id = v_sid9b;
  IF v_started IS DISTINCT FROM v_stamp9b THEN
    v_bad := concat_ws('; ', v_bad, 'a computing row with a stamp did not keep it (now ' || COALESCE(v_started::text, 'NULL') || ', seeded ' || v_stamp9b::text || ')');
  END IF;
  SELECT computing_started_at INTO v_started FROM public.strategy_analytics WHERE strategy_id = v_sid9c;
  IF v_started IS NOT NULL THEN
    v_bad := concat_ws('; ', v_bad, 'a row that is not computing kept a stale stamp (' || v_started::text || ')');
  END IF;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (9b): the stamp trigger moved a state wrongly: %. strategy_analytics_stamp_computing_started_trigger must repair-stamp a computing row with no stamp, keep an existing stamp, and clear it on a row that is not computing', v_bad;
  END IF;
END $$;

ROLLBACK;
