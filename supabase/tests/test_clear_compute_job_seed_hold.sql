-- Test: public.clear_compute_job_seed_hold(uuid, uuid, bigint).
-- Phase 273 SYNCFAULTS, plan 01 (TODO-02, the clear half). Guards migration
-- 20261210120000_clear_compute_job_seed_hold.sql.
--
-- Founder rulings 2026-12-10 (AskUserQuestion, recorded in 273-CONTEXT.md), verbatim
-- choices:
--   "Durable hand-off (Recommended)" - a seed-hold mark clears only once a later run
--     records its bound. Nothing holds the daily writers.
--   "Every status (Recommended)" - take the earliest mark on any `sync_trades` job row of
--     the strategy, whatever its status, and clear it through `clear_compute_job_seed_hold`
--     once a run has recorded its bound.
-- This migration is the clear side: one claim-token-fenced, single-statement RPC that
-- removes the key `seed_hold_ms` from every `sync_trades` row of the CALLER's strategy whose
-- mark sits at or above the floor the caller just recorded, or is malformed, and keeps every
-- other metadata key.
--
-- WHAT THIS FILE DOES NOT PROVE. Concurrency. One session cannot interleave two
-- statements, so arm 13 pins the single-statement shape (a read-then-write body is the
-- racy shape Phase 191 REFUSALRACE removed) and the lock order is argued in the migration
-- header, not measured here.
--
-- Arms (LISTED and EXECUTED in this order; the order is LOAD-BEARING because each
-- twin's FIRST `TEST FAILED (N)` must name its own arm, so an arm can only depend on
-- arms listed before it):
--   1  catalogue: the function exists with (uuid, uuid, bigint), returns integer, is
--      SECURITY DEFINER and pins search_path to public, pg_catalog; service_role holds
--      EXECUTE; anon, authenticated and PUBLIC hold none.
--   2  clears at or above the floor, every status: a running caller, a done row, a
--      failed_final row and a failed_retry row of one strategy are all cleared (4 rows),
--      with one mark above the int4 range and one exactly at the floor.
--   3  keeps a mark below the floor: the row is unchanged (ctid and metadata).
--   4  keeps every other metadata key on a cleared row.
--   5  stale token: another uuid returns 0 and changes nothing.
--   6  NULL token: a NULLed caller token with a NULL parameter, and a held token with a
--      NULL parameter, each return 0 and change nothing.
--   7  non-running or wrong-kind caller: done, pending, failed_retry, failed_final and a
--      running row of another kind, each with a matching token, return 0 and change nothing.
--   8  strategy isolation: another strategy's marks are untouched.
--   9  kind isolation: a row of another kind carrying the key is untouched.
--   10 malformed marks (string, boolean, JSON null, array, object, negative, fractional)
--      are cleared in one call with no cast error.
--   11 metadata that is not an object (SQL NULL, JSON null, an array holding the string
--      seed_hold_ms, a scalar string equal to it, a number) is untouched and raises nothing.
--   12 input guard: a NULL and a negative p_recorded_ms each raise SQLSTATE 22023 and
--      change nothing; 0 is accepted.
--   13 single-statement shape: exactly one UPDATE of compute_jobs, no PERFORM, no
--      SELECT ... INTO.
--   14 unknown id: a random uuid returns 0, and so does a real token paired with an id the
--      token does not belong to.
--   15 lock wait bound: the function carries lock_timeout=3s as a function attribute
--      (proconfig), so its id-ordered wait-never-skip lock pass is bounded for every caller.
--
-- Every identity carries a digit. Every `TEST FAILED (N)` raise sits DIRECTLY in the DO
-- body (the mutation runner reads an identity only from a single-frame
-- `inline_code_block` raise); the pg_temp helpers return values and never raise an
-- identity. There is deliberately NO completion sentinel notice at the end of this
-- file: a sentinel moves the SENTINEL_FLOOR census in the CI workflow, which this phase
-- must not edit. Per-arm NOTICE lines are fine.
--
-- Inside this file's single transaction `now()` is frozen, so `updated_at` cannot show
-- that a write happened. "Unchanged" is asserted with the row's `ctid` plus its
-- metadata before and after: any UPDATE writes a new tuple version and moves `ctid`.
--
-- Seeding. One auth user, profile and strategy per `pg_temp.cs_strat()`; one in-flight
-- (pending or running) `sync_trades` row per strategy is all the in-flight unique index
-- allows, so every extra row of a strategy is done, failed_final or failed_retry. Every
-- scenario draws its own claim token, so no two callers share one. Marks are seeded as raw
-- metadata. Wrong-kind rows use `pg_temp.cs_other_kind()`: `poll_positions` when the
-- live coherence CHECK admits it for a strategy-scoped row (the PROD catalogue, where
-- Phase 224 removed `compute_analytics`), else `compute_analytics`, the only other
-- strategy kind the pg-lane's minimal apply list admits. Emails end in @invalid.local. The file creates no table. The whole file is
-- BEGIN ... ROLLBACK.
--
-- Lanes. It runs on the pg-lane (the mutation runner's lane, with the setup list below)
-- and on the local-stack lane CI's `sql-tests` runs (the committed dump plus the D-F
-- replay of the migration). pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL DO block,
-- RAISE EXCEPTION on failure, no psql meta-commands.
--
-- Usage:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_clear_compute_job_seed_hold.sql
--
-- RED-UNDER ANNOTATIONS. Each arm carries a prose `RED-UNDER:` and a machine-readable
-- `RED-UNDER-M:` twin the mutation runner applies on a throwaway pg-lane cluster to PROVE
-- the arm reds on its own, then restores GREEN. Schema: scripts/mutation-runner/GRAMMAR.md.
-- The migration's own verify block pins the ACL during the apply, so arm 1's twin is a
-- post-apply `sql` GRANT (an `edit` widening the GRANT would abort the apply and the gate
-- would never run); every other twin edits the one migration. `claim_token` is added by
-- 20260515114555, not by the migration under test, so that migration is in the apply list.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","supabase/migrations/20260515114555_compute_jobs_claim_token_fencing.sql","supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql"]}

BEGIN;

-- Seeds one auth user, profile and strategy and returns the strategy id. pg_temp
-- functions live and die with this transaction and carry no arm.
CREATE FUNCTION pg_temp.cs_strat() RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_user  uuid := gen_random_uuid();
  v_strat uuid;
BEGIN
  INSERT INTO auth.users (id, email)
    VALUES (v_user, 'cs-' || v_user || '@invalid.local');
  INSERT INTO public.profiles (id, display_name)
    VALUES (v_user, 'cs') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.strategies (user_id, name)
    VALUES (v_user, 'cs-strat') RETURNING id INTO v_strat;
  RETURN v_strat;
END
$f$;

-- Seeds one compute_jobs row of the given strategy, kind, status, claim token and
-- metadata (SQL NULL stays NULL; 'null'::jsonb is a JSON null). Returns the job id.
CREATE FUNCTION pg_temp.cs_job(p_strat uuid, p_kind text, p_status text, p_token uuid, p_meta jsonb) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_job uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.compute_jobs (id, kind, strategy_id, status, claim_token, metadata)
    VALUES (v_job, p_kind, p_strat, p_status, p_token, p_meta);
  RETURN v_job;
END
$f$;

-- A strategy-scoped kind other than sync_trades that THIS database's constraints admit,
-- read from the catalogue so the gate holds on both lanes. The PROD catalogue's
-- compute_jobs_kind_target_coherence names 'poll_positions' in its strategy arm and no
-- longer admits the retired 'compute_analytics' (Phase 224); the pg-lane's minimal apply
-- list admits only sync_trades and compute_analytics there. No handler, no probe write.
CREATE FUNCTION pg_temp.cs_other_kind() RETURNS text
LANGUAGE sql AS $f$
  SELECT CASE WHEN EXISTS (
           SELECT 1 FROM pg_constraint c
            WHERE c.conrelid = 'public.compute_jobs'::regclass
              AND c.conname = 'compute_jobs_kind_target_coherence'
              AND pg_get_constraintdef(c.oid) LIKE '%''poll_positions''::text%')
         THEN 'poll_positions' ELSE 'compute_analytics' END
$f$;

-- The metadata of one job.
CREATE FUNCTION pg_temp.cs_meta(p_job uuid) RETURNS jsonb
LANGUAGE sql AS $f$
  SELECT metadata FROM public.compute_jobs WHERE id = p_job
$f$;

-- The physical tuple id of one job. Any UPDATE writes a new tuple version, so an
-- unchanged ctid plus unchanged metadata proves a statement wrote nothing.
CREATE FUNCTION pg_temp.cs_ctid(p_job uuid) RETURNS text
LANGUAGE sql AS $f$
  SELECT ctid::text FROM public.compute_jobs WHERE id = p_job
$f$;

-- Every row of one strategy as one text: id, ctid and metadata, ordered by id. Equal
-- before and after means nothing in the strategy was written.
CREATE FUNCTION pg_temp.cs_snap(p_strat uuid) RETURNS text
LANGUAGE sql AS $f$
  SELECT COALESCE(string_agg(id::text || '|' || ctid::text || '|' || COALESCE(metadata::text, '<SQL NULL>'),
                             E'\n' ORDER BY id), '')
    FROM public.compute_jobs WHERE strategy_id = p_strat
$f$;

DO $$
DECLARE
  v_oid    oid;
  v_cfg    text[];
  v_secdef boolean;
  v_rettyp text;
  v_strat  uuid;
  v_strat2 uuid;
  v_tok    uuid;
  v_run    uuid;
  v_done   uuid;
  v_ff     uuid;
  v_fr     uuid;
  v_x      uuid;
  v_job    uuid;
  v_n      integer;
  v_i      integer;
  v_snap0  text;
  v_snap1  text;
  v_ctid0  text;
  v_meta0  jsonb;
  v_m      jsonb;
  v_seed   jsonb;
  v_case   jsonb;
  v_status text;
  v_raised boolean;
  v_state  text;
  v_def    text;
  v_big    bigint := 1778112000000;
BEGIN
  v_seed := jsonb_build_object('source', 'wizard', 'correlation_id', 'corr-cs',
                               'member_progress', jsonb_build_array(jsonb_build_object('seq', 1)),
                               'unified_backbone_at_claim', true);

  -- ===== ARM 1 - the function's signature, ACL and hardening =================
  -- Absence is an EXCEPTION, never a skip: merging supabase/migrations/** applies to
  -- PRODUCTION with no human stop.
  -- RED-UNDER: on the live database, after the migration (and its own catalogue verify)
  --            has applied, GRANT EXECUTE on clear_compute_job_seed_hold(uuid, uuid,
  --            bigint) TO authenticated: a SECURITY DEFINER writer of
  --            compute_jobs.metadata becomes callable through PostgREST by any signed-in
  --            user, who can then strip any strategy's marks (T-273-01). A post-apply
  --            `sql` step, because an edit widening the GRANT would trip the migration's
  --            own verify block during the apply and the gate would never run.
  -- RED-UNDER-M: {"arm":"1","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.clear_compute_job_seed_hold(uuid, uuid, bigint) TO authenticated"}]}
  v_oid := to_regprocedure('public.clear_compute_job_seed_hold(uuid,uuid,bigint)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (1): public.clear_compute_job_seed_hold(uuid, uuid, bigint) does not exist - this gate has nothing to test and must not skip';
  END IF;
  SELECT p.prosecdef, p.proconfig, pg_get_function_result(p.oid)
    INTO v_secdef, v_cfg, v_rettyp FROM pg_proc p WHERE p.oid = v_oid;
  IF v_rettyp IS DISTINCT FROM 'integer' THEN
    RAISE EXCEPTION 'TEST FAILED (1): clear_compute_job_seed_hold returns % (expected integer, the count of rows changed)', v_rettyp;
  END IF;
  IF v_secdef IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED (1): clear_compute_job_seed_hold is not SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(COALESCE(v_cfg, ARRAY[]::text[])) c
                  WHERE regexp_replace(c, '\s', '', 'g') = 'search_path=public,pg_catalog') THEN
    RAISE EXCEPTION 'TEST FAILED (1): clear_compute_job_seed_hold does not pin search_path to public, pg_catalog';
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (1): service_role lacks EXECUTE on clear_compute_job_seed_hold - the worker cannot call it';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (1): anon can EXECUTE clear_compute_job_seed_hold';
  END IF;
  IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (1): authenticated can EXECUTE clear_compute_job_seed_hold';
  END IF;
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (1): PUBLIC still holds EXECUTE on clear_compute_job_seed_hold';
  END IF;
  RAISE NOTICE 'arm 1 OK: integer result, SECURITY DEFINER, pinned search_path, service_role-only EXECUTE.';

  -- ===== ARM 2 - every status, at or above the floor =========================
  -- One strategy: a running caller (mark 2000, exactly the floor), a done row whose mark
  -- sits above the int4 range, a failed_final row (mark 2000) and a failed_retry row
  -- (mark 5000). All four carry the key at or above the floor, so one call clears four.
  -- RED-UNDER: in the UPDATE, replace the join condition `WHERE c.id = tgt.id` with
  --            `WHERE FALSE`. The function still returns and raises nothing, but the
  --            UPDATE matches no row, so no mark is cleared and the count is 0. The ACL
  --            arm is untouched, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"2","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"WHERE c.id = tgt.id","replace":"WHERE FALSE","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run  := pg_temp.cs_job(v_strat, 'sync_trades', 'running',      v_tok, jsonb_build_object('seed_hold_ms', 2000));
  v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done',         NULL,  jsonb_build_object('seed_hold_ms', v_big));
  v_ff   := pg_temp.cs_job(v_strat, 'sync_trades', 'failed_final', NULL,  jsonb_build_object('seed_hold_ms', 2000));
  v_fr   := pg_temp.cs_job(v_strat, 'sync_trades', 'failed_retry', NULL,  jsonb_build_object('seed_hold_ms', 5000));
  v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 2000);
  IF v_n IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION 'TEST FAILED (2): a matching-token clear at floor 2000 returned % (expected 4: running, done, failed_final and failed_retry)', v_n;
  END IF;
  FOREACH v_x IN ARRAY ARRAY[v_run, v_done, v_ff, v_fr] LOOP
    IF pg_temp.cs_meta(v_x) ? 'seed_hold_ms' THEN
      RAISE EXCEPTION 'TEST FAILED (2): row % still carries seed_hold_ms after the clear (metadata %)', v_x, pg_temp.cs_meta(v_x);
    END IF;
  END LOOP;
  RAISE NOTICE 'arm 2 OK: running, done, failed_final and failed_retry marks at or above the floor are all cleared.';

  -- ===== ARM 3 - a mark below the floor is kept ==============================
  -- RED-UNDER: in the CASE's numeric branch, replace the comparison against
  --            p_recorded_ms with `TRUE`. Every numeric mark then clears whatever its
  --            value, including one a durable bound does NOT cover, which is the skipped
  --            span the clear exists to avoid (T-273-03). Arm 2 (every mark is at or
  --            above the floor) cannot see it, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"3","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"THEN (j.metadata ->> 'seed_hold_ms')::numeric >= p_recorded_ms","replace":"THEN TRUE","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run  := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, jsonb_build_object('seed_hold_ms', 2000));
  v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done',    NULL,  jsonb_build_object('seed_hold_ms', 1999));
  v_ctid0 := pg_temp.cs_ctid(v_done);
  v_meta0 := pg_temp.cs_meta(v_done);
  v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 2000);
  IF v_n IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (3): a clear at floor 2000 returned % (expected 1: only the mark at the floor)', v_n;
  END IF;
  IF pg_temp.cs_ctid(v_done) IS DISTINCT FROM v_ctid0 OR pg_temp.cs_meta(v_done) IS DISTINCT FROM v_meta0 THEN
    RAISE EXCEPTION 'TEST FAILED (3): a mark below the floor was cleared or rewritten (metadata now %)', pg_temp.cs_meta(v_done);
  END IF;
  IF pg_temp.cs_meta(v_run) ? 'seed_hold_ms' THEN
    RAISE EXCEPTION 'TEST FAILED (3): a mark exactly at the floor was kept (metadata %)', pg_temp.cs_meta(v_run);
  END IF;
  RAISE NOTICE 'arm 3 OK: a mark below the floor is kept, one exactly at the floor is cleared.';

  -- ===== ARM 4 - every other key survives ====================================
  -- Both cleared rows carry source, correlation_id, member_progress and
  -- unified_backbone_at_claim. Arms 2 and 3 assert only the presence or absence of the
  -- mark, so this is the first arm that compares the rest of the metadata.
  -- RED-UNDER: in the UPDATE, replace the key removal (the metadata column minus
  --            seed_hold_ms) with the empty object. The mark still clears and the count is
  --            right, but every other key is destroyed, which is the lost update from the
  --            other side. Arms 2 and 3 pass, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"4","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"c.metadata - 'seed_hold_ms'","replace":"'{}'::jsonb","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run  := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, v_seed || jsonb_build_object('seed_hold_ms', 2000));
  v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done',    NULL,  v_seed || jsonb_build_object('seed_hold_ms', 2500));
  v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 2000);
  IF v_n IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'TEST FAILED (4): the clear returned % (expected 2)', v_n;
  END IF;
  IF pg_temp.cs_meta(v_run) IS DISTINCT FROM v_seed OR pg_temp.cs_meta(v_done) IS DISTINCT FROM v_seed THEN
    RAISE EXCEPTION 'TEST FAILED (4): the clear changed or dropped a key it does not own (running %, done %)', pg_temp.cs_meta(v_run), pg_temp.cs_meta(v_done);
  END IF;
  RAISE NOTICE 'arm 4 OK: every other metadata key survives the clear.';

  -- ===== ARM 5 - a stale token clears nothing ================================
  -- RED-UNDER: in the caller fence, replace the term `AND m.claim_token IS NOT DISTINCT
  --            FROM p_claim_token` with `AND TRUE`. The claim fence is then gone while
  --            every other guard survives, so a worker holding a STALE token (its job was
  --            reclaimed and handed to a second worker) strips marks of a strategy it no
  --            longer owns (T-273-02). Arms 2 to 4 (a matching token still clears) cannot
  --            see it, which is why this arm is the one identity that can name this
  --            regression.
  -- RED-UNDER-M: {"arm":"5","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"       AND m.claim_token IS NOT DISTINCT FROM p_claim_token","replace":"       AND TRUE","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run  := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, jsonb_build_object('seed_hold_ms', 2000));
  v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done',    NULL,  jsonb_build_object('seed_hold_ms', 3000));
  v_snap0 := pg_temp.cs_snap(v_strat);
  v_n := public.clear_compute_job_seed_hold(v_run, gen_random_uuid(), 0);
  IF v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (5): a stale-token clear returned % (expected 0)', v_n;
  END IF;
  IF pg_temp.cs_snap(v_strat) IS DISTINCT FROM v_snap0 THEN
    RAISE EXCEPTION 'TEST FAILED (5): a stale claim token changed rows of the strategy - fence broken';
  END IF;
  RAISE NOTICE 'arm 5 OK: a stale token is a no-op.';

  -- ===== ARM 6 - a NULLed token never matches ================================
  -- RED-UNDER: delete the caller fence's `AND m.claim_token IS NOT NULL` term. With
  --            `IS NOT DISTINCT FROM`, a NULL parameter then matches a watchdog-reclaimed
  --            row whose token is NULL, so a NULL-passing caller clears marks of a
  --            strategy it does not own. Arm 5's stale token is NON-NULL and still fails
  --            to match, so only a NULL on both sides can see it.
  -- RED-UNDER-M: {"arm":"6","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"\n       AND m.claim_token IS NOT NULL","replace":"","occurrences":1}]}
  -- One loop, so each failure raise appears once: case 1 is a reclaimed row (NULL token)
  -- cleared by a NULL caller, case 2 a claimed row cleared by a NULL caller.
  FOREACH v_i IN ARRAY ARRAY[1, 2] LOOP
    v_strat := pg_temp.cs_strat();
    v_tok := gen_random_uuid();
    v_run  := pg_temp.cs_job(v_strat, 'sync_trades', 'running', CASE WHEN v_i = 1 THEN NULL ELSE v_tok END,
                             jsonb_build_object('seed_hold_ms', 2000));
    v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done', NULL, jsonb_build_object('seed_hold_ms', 3000));
    v_snap0 := pg_temp.cs_snap(v_strat);
    v_n := public.clear_compute_job_seed_hold(v_run, NULL, 0);
    IF v_n IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'TEST FAILED (6): a NULL-token clear returned % on case % (1 = reclaimed row, 2 = claimed row; expected 0)', v_n, v_i;
    END IF;
    IF pg_temp.cs_snap(v_strat) IS DISTINCT FROM v_snap0 THEN
      RAISE EXCEPTION 'TEST FAILED (6): a NULL token changed rows of the strategy on case % (1 = reclaimed row, 2 = claimed row)', v_i;
    END IF;
  END LOOP;
  RAISE NOTICE 'arm 6 OK: a NULL token never matches.';

  -- ===== ARM 7 - only a running sync_trades caller clears ====================
  -- Each case seeds its own strategy: a caller row in the case's status carrying a
  -- matching token and a mark, beside a done sibling holding a mark. The last case is a
  -- RUNNING row of another kind.
  -- RED-UNDER: replace the caller fence's `AND m.status = 'running'` term with `AND TRUE`.
  --            A job that already finished, or one waiting for a retry, then clears marks
  --            when an orphaned worker calls. Arms 2 to 6 use running rows only, so only
  --            a row in another status can see it.
  -- RED-UNDER-M: {"arm":"7","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"AND m.status = 'running'","replace":"AND TRUE","occurrences":1}]}
  FOREACH v_status IN ARRAY ARRAY['done', 'pending', 'failed_retry', 'failed_final', 'running-wrong-kind'] LOOP
    v_strat := pg_temp.cs_strat();
    v_tok := gen_random_uuid();
    IF v_status = 'running-wrong-kind' THEN
      v_run := pg_temp.cs_job(v_strat, pg_temp.cs_other_kind(), 'running', v_tok, jsonb_build_object('seed_hold_ms', 2000));
    ELSE
      v_run := pg_temp.cs_job(v_strat, 'sync_trades', v_status, v_tok, jsonb_build_object('seed_hold_ms', 2000));
    END IF;
    v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done', NULL, jsonb_build_object('seed_hold_ms', 3000));
    v_snap0 := pg_temp.cs_snap(v_strat);
    v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 0);
    IF v_n IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'TEST FAILED (7): a matching-token clear from a % caller returned % (expected 0)', v_status, v_n;
    END IF;
    IF pg_temp.cs_snap(v_strat) IS DISTINCT FROM v_snap0 THEN
      RAISE EXCEPTION 'TEST FAILED (7): a % caller changed rows of its strategy', v_status;
    END IF;
  END LOOP;
  RAISE NOTICE 'arm 7 OK: done, pending, failed_retry, failed_final and wrong-kind callers clear nothing.';

  -- ===== ARM 8 - another strategy's marks are untouched ======================
  -- RED-UNDER: replace the strategy join `JOIN me ON j.strategy_id = me.strategy_id` with
  --            `JOIN me ON TRUE`. Every strategy's sync_trades marks then fall inside the
  --            clear, so one strategy's worker strips another's. Arms 2 to 7 each look at
  --            one strategy, so only a second strategy can see it.
  -- RED-UNDER-M: {"arm":"8","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"JOIN me ON j.strategy_id = me.strategy_id","replace":"JOIN me ON TRUE","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_strat2 := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run  := pg_temp.cs_job(v_strat,  'sync_trades', 'running', v_tok, jsonb_build_object('seed_hold_ms', 2000));
  v_done := pg_temp.cs_job(v_strat,  'sync_trades', 'done',    NULL,  jsonb_build_object('seed_hold_ms', 3000));
  v_job  := pg_temp.cs_job(v_strat2, 'sync_trades', 'done',    NULL,  jsonb_build_object('seed_hold_ms', 9000));
  v_x    := pg_temp.cs_job(v_strat2, 'sync_trades', 'running', gen_random_uuid(), jsonb_build_object('seed_hold_ms', 9500));
  v_snap0 := pg_temp.cs_snap(v_strat2);
  v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 0);
  IF v_n IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'TEST FAILED (8): the clear returned % (expected 2, the caller strategy''s own two rows)', v_n;
  END IF;
  IF pg_temp.cs_snap(v_strat2) IS DISTINCT FROM v_snap0 THEN
    RAISE EXCEPTION 'TEST FAILED (8): the clear changed rows of ANOTHER strategy';
  END IF;
  RAISE NOTICE 'arm 8 OK: another strategy''s marks are untouched.';

  -- ===== ARM 9 - a row of another kind is untouched ==========================
  -- RED-UNDER: replace the target rows' kind term `WHERE j.kind = 'sync_trades'` with
  --            `WHERE TRUE`. A row of another strategy kind (cs_other_kind()) of the same strategy that carries
  --            the key then loses it, though the key is a sync_trades concern. Arms 2 to
  --            8 seed sync_trades rows only, so only a row of another kind can see it.
  -- RED-UNDER-M: {"arm":"9","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"WHERE j.kind = 'sync_trades'","replace":"WHERE TRUE","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run  := pg_temp.cs_job(v_strat, 'sync_trades',       'running', v_tok, '{}'::jsonb);
  v_done := pg_temp.cs_job(v_strat, 'sync_trades',       'done',    NULL,  jsonb_build_object('seed_hold_ms', 5000));
  v_x    := pg_temp.cs_job(v_strat, pg_temp.cs_other_kind(), 'done',    NULL,  jsonb_build_object('seed_hold_ms', 5000));
  v_ctid0 := pg_temp.cs_ctid(v_x);
  v_meta0 := pg_temp.cs_meta(v_x);
  v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 2000);
  IF v_n IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (9): the clear returned % (expected 1, the sync_trades row only)', v_n;
  END IF;
  IF pg_temp.cs_ctid(v_x) IS DISTINCT FROM v_ctid0 OR pg_temp.cs_meta(v_x) IS DISTINCT FROM v_meta0 THEN
    RAISE EXCEPTION 'TEST FAILED (9): a row of another kind was changed (metadata now %)', pg_temp.cs_meta(v_x);
  END IF;
  RAISE NOTICE 'arm 9 OK: a row of another kind carrying the key is untouched.';

  -- ===== ARM 10 - malformed marks clear, with no cast error ==================
  -- Malformed is what the Python reader rejects: only a JSON integer >= 0 is a valid mark.
  -- A control row at 1999 (below the floor) shows the call does not over-clear.
  -- RED-UNDER: change the CASE's `ELSE TRUE` to `ELSE FALSE`. Every mark that is not a
  --            digits-only number is then kept, so a string, boolean, JSON null, array,
  --            object, negative or fractional mark stays on the row and every later run
  --            reads it as unusable forever (T-273-04). Arms 2 to 9 seed valid integer
  --            marks only, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"10","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"ELSE TRUE","replace":"ELSE FALSE","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, '{}'::jsonb);
  v_x   := pg_temp.cs_job(v_strat, 'sync_trades', 'done', NULL, jsonb_build_object('seed_hold_ms', 1999));
  v_snap0 := pg_temp.cs_snap(v_strat);
  v_i := 0;
  FOREACH v_case IN ARRAY ARRAY['"abc"'::jsonb, 'true'::jsonb, 'null'::jsonb, '[1,2]'::jsonb,
                                '{"a":1}'::jsonb, '-5'::jsonb, '1.5'::jsonb] LOOP
    v_i := v_i + 1;
    v_job := pg_temp.cs_job(v_strat, 'sync_trades', 'done', NULL,
                            jsonb_build_object('seed_hold_ms', v_case, 'source', 'wizard'));
  END LOOP;
  v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 2000);
  IF v_n IS DISTINCT FROM v_i THEN
    RAISE EXCEPTION 'TEST FAILED (10): the clear returned % (expected % malformed marks)', v_n, v_i;
  END IF;
  SELECT count(*) INTO v_n FROM public.compute_jobs
   WHERE strategy_id = v_strat AND metadata ? 'seed_hold_ms';
  IF v_n IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (10): % rows still carry seed_hold_ms (expected only the 1999 control)', v_n;
  END IF;
  IF pg_temp.cs_meta(v_x) IS DISTINCT FROM jsonb_build_object('seed_hold_ms', 1999) THEN
    RAISE EXCEPTION 'TEST FAILED (10): the control mark below the floor was changed (now %)', pg_temp.cs_meta(v_x);
  END IF;
  RAISE NOTICE 'arm 10 OK: % malformed marks cleared in one call, the below-floor control kept.', v_i;

  -- ===== ARM 11 - metadata that is not an object is untouched ================
  -- The array holds the STRING seed_hold_ms and one scalar IS that string: the jsonb `?`
  -- operator is true for both, so only the object-type term keeps them out. The call is
  -- wrapped so a raw error from the unguarded shape still ends as this arm's identity.
  -- RED-UNDER: delete the target rows' `AND jsonb_typeof(j.metadata) = 'object'` term.
  --            An array that holds the string, and a scalar equal to it, are then selected
  --            and the key removal either rewrites the array or raises on the scalar, on
  --            exactly the rows the enqueue path can leave behind. Arms 2 to 10 seed
  --            object metadata only, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"11","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"\n       AND jsonb_typeof(j.metadata) = 'object'","replace":"","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, '{}'::jsonb);
  FOREACH v_case IN ARRAY ARRAY[NULL::jsonb, 'null'::jsonb, '["seed_hold_ms"]'::jsonb,
                                '"seed_hold_ms"'::jsonb, '7'::jsonb] LOOP
    v_job := pg_temp.cs_job(v_strat, 'sync_trades', 'done', NULL, v_case);
  END LOOP;
  v_snap0 := pg_temp.cs_snap(v_strat);
  v_raised := false;
  v_state := NULL;
  v_n := NULL;
  BEGIN
    v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 0);
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (11): the clear raised SQLSTATE % on non-object metadata (expected no error)', v_state;
  END IF;
  IF v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (11): the clear returned % (expected 0: no row has an object with the key)', v_n;
  END IF;
  IF pg_temp.cs_snap(v_strat) IS DISTINCT FROM v_snap0 THEN
    RAISE EXCEPTION 'TEST FAILED (11): the clear changed a row whose metadata is not an object';
  END IF;
  RAISE NOTICE 'arm 11 OK: SQL NULL, JSON null, array, scalar string and number metadata are untouched, no error.';

  -- ===== ARM 12 - the input guard ============================================
  -- RED-UNDER: replace the guard's condition (`IF p_recorded_ms IS NULL OR p_recorded_ms
  --            < 0 THEN`) with `IF FALSE THEN`. A NULL then compares against nothing and a
  --            negative value clears every mark, so a worker with a bug upstream strips
  --            marks no bound covers. Arms 2 to 11 pass valid floors only, so only this
  --            arm sees it.
  -- RED-UNDER-M: {"arm":"12","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"IF p_recorded_ms IS NULL OR p_recorded_ms < 0 THEN","replace":"IF FALSE THEN","occurrences":1}]}
  FOREACH v_i IN ARRAY ARRAY[1, 2] LOOP
    v_strat := pg_temp.cs_strat();
    v_tok := gen_random_uuid();
    v_run  := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, jsonb_build_object('seed_hold_ms', 2000));
    v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done',    NULL,  jsonb_build_object('seed_hold_ms', 3000));
    v_snap0 := pg_temp.cs_snap(v_strat);
    v_raised := false;
    v_state := NULL;
    BEGIN
      IF v_i = 1 THEN
        v_n := public.clear_compute_job_seed_hold(v_run, v_tok, NULL);
      ELSE
        v_n := public.clear_compute_job_seed_hold(v_run, v_tok, -1);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_raised := true;
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    END;
    IF NOT v_raised OR v_state IS DISTINCT FROM '22023' THEN
      RAISE EXCEPTION 'TEST FAILED (12): input case % (1 = NULL, 2 = -1) did not raise SQLSTATE 22023 (raised %, state %)', v_i, v_raised, v_state;
    END IF;
    IF pg_temp.cs_snap(v_strat) IS DISTINCT FROM v_snap0 THEN
      RAISE EXCEPTION 'TEST FAILED (12): input case % changed rows before raising', v_i;
    END IF;
  END LOOP;
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, jsonb_build_object('seed_hold_ms', 0));
  v_n := public.clear_compute_job_seed_hold(v_run, v_tok, 0);
  IF v_n IS DISTINCT FROM 1 OR pg_temp.cs_meta(v_run) ? 'seed_hold_ms' THEN
    RAISE EXCEPTION 'TEST FAILED (12): a floor of 0 (the Deribit reach anchor) was not accepted (returned %, metadata %)', v_n, pg_temp.cs_meta(v_run);
  END IF;
  RAISE NOTICE 'arm 12 OK: NULL and negative floors raise 22023 and change nothing; 0 is accepted.';

  -- ===== ARM 13 - one statement, no read of the row first ====================
  -- A body that reads the rows and then writes them back is the racy shape REFUSALRACE
  -- removed; arms 2 to 12 cannot see it (one session). The definition is comment-stripped
  -- first so prose cannot satisfy or defeat the count. The CTE form names compute_jobs
  -- three times, so the count is of the UPDATE phrase, not of the table name, and not of
  -- the bare word: `FOR UPDATE OF j` also contains it.
  -- RED-UNDER: insert `PERFORM 1 FROM public.compute_jobs WHERE id = p_job_id;` before the
  --            statement. The function still passes arms 2 to 12 (one session, same
  --            result), but it now reads a row before it writes, so the definition holds a
  --            PERFORM and this arm is the first failure.
  -- RED-UNDER-M: {"arm":"13","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"  WITH me AS (","replace":"  PERFORM 1 FROM public.compute_jobs WHERE id = p_job_id;\n  WITH me AS (","occurrences":1}]}
  v_def := regexp_replace(pg_get_functiondef(v_oid), '--[^\n]*', '', 'g');
  SELECT count(*) INTO v_n FROM regexp_matches(v_def, 'UPDATE\s+public\.compute_jobs', 'g');
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (13): the comment-stripped definition holds % UPDATE public.compute_jobs statements (expected exactly 1)', v_n;
  END IF;
  IF v_def ~* '\mPERFORM\M' THEN
    RAISE EXCEPTION 'TEST FAILED (13): the definition holds a PERFORM - a read ahead of the write';
  END IF;
  IF v_def ~* 'SELECT[^;]*\mINTO\M' THEN
    RAISE EXCEPTION 'TEST FAILED (13): the definition holds a SELECT ... INTO - a read ahead of the write';
  END IF;
  RAISE NOTICE 'arm 13 OK: the definition is one UPDATE statement and reads nothing first.';

  -- ===== ARM 14 - an unknown id ==============================================
  -- Two calls: a random id with a random token, and a real running caller's TOKEN paired
  -- with an id that is not its row. The second is what the id binding is for.
  -- RED-UNDER: replace the caller fence's `m.id = p_job_id` with `TRUE`. The fence then
  --            matches on kind, status and token alone, so a token paired with any id
  --            clears. No earlier arm pairs a real token with a foreign id, and every
  --            scenario draws its own token, so this arm is the first failure and needs
  --            no neuter.
  -- RED-UNDER-M: {"arm":"14","apply":[{"kind":"edit","file":"supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql","find":"m.id = p_job_id","replace":"TRUE","occurrences":1}]}
  v_strat := pg_temp.cs_strat();
  v_tok := gen_random_uuid();
  v_run  := pg_temp.cs_job(v_strat, 'sync_trades', 'running', v_tok, jsonb_build_object('seed_hold_ms', 2000));
  v_done := pg_temp.cs_job(v_strat, 'sync_trades', 'done',    NULL,  jsonb_build_object('seed_hold_ms', 3000));
  v_snap0 := pg_temp.cs_snap(v_strat);
  v_n := public.clear_compute_job_seed_hold(gen_random_uuid(), gen_random_uuid(), 0);
  IF v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (14): an unknown id with an unknown token returned % (expected 0)', v_n;
  END IF;
  v_n := public.clear_compute_job_seed_hold(gen_random_uuid(), v_tok, 0);
  IF v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (14): a real token paired with an unknown id returned % (expected 0)', v_n;
  END IF;
  IF pg_temp.cs_snap(v_strat) IS DISTINCT FROM v_snap0 THEN
    RAISE EXCEPTION 'TEST FAILED (14): an unknown id changed rows of the strategy';
  END IF;
  RAISE NOTICE 'arm 14 OK: an unknown id returns 0, even with a real token.';

  -- ===== ARM 15 - the lock wait is bounded for every caller ==================
  -- The migration's own `SET LOCAL lock_timeout` is scoped to the migration transaction, so
  -- only a FUNCTION attribute bounds the id-ordered wait of a later call. A wait that
  -- expires raises 55P03 and clears nothing; the caller treats that as a failed clear.
  -- RED-UNDER: on the live database, after the migration (and its own catalogue verify)
  --            has applied, RESET the function's lock_timeout attribute. The function
  --            still passes arms 1 to 14 (one session never waits on a lock), but a
  --            blocked row now holds the caller to its statement_timeout alone. A
  --            post-apply `sql` step, because an edit removing the attribute would trip
  --            the migration's own verify block during the apply and the gate would never
  --            run. Arm 1 does not read lock_timeout, so this arm is the first failure.
  -- RED-UNDER-M: {"arm":"15","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.clear_compute_job_seed_hold(uuid, uuid, bigint) RESET lock_timeout"}]}
  IF NOT EXISTS (SELECT 1 FROM unnest(COALESCE(v_cfg, ARRAY[]::text[])) c
                  WHERE regexp_replace(c, '\s', '', 'g') = 'lock_timeout=3s') THEN
    RAISE EXCEPTION 'TEST FAILED (15): clear_compute_job_seed_hold does not carry lock_timeout=3s as a function attribute (proconfig %)', v_cfg;
  END IF;
  RAISE NOTICE 'arm 15 OK: lock_timeout=3s is pinned as a function attribute.';
END
$$;

ROLLBACK;
