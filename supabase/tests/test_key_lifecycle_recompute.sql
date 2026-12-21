-- Test for migration 20261221120000_key_lifecycle_tombstone.sql: a disconnect recomputes the book
-- in its own transaction. Phase 294 KEYREMOVAL, PR1, plan 01 (requirement KEY-01).
--
-- WHY THIS FILE EXISTS. Disconnecting a key on Profile -> Exchanges changes which keys count in the
-- allocator's book, and until this migration nothing recomputed the book before the nightly run. The
-- recompute is enqueued INSIDE the lifecycle RPC, in the same transaction as the change, through one
-- private helper (public._enqueue_lifecycle_recompute) that folds into an in-flight compose, reuses a
-- sole failed_retry row and NEVER refuses a lifecycle action because a compose is running. No trigger
-- on public.api_keys enqueues, because the analytics worker also writes api_keys. This gate re-reads
-- the posture AND the behaviour on every run: a later migration that re-adds a refusal, drops the
-- enqueue, hands the helper to an API role, or mints a second disconnect overload goes RED here.
--
-- THE LOCKED CONTRACT (plan 01). public.disconnect_allocator_api_key(p_api_key_id uuid,
-- p_history_inclusion text DEFAULT NULL) RETURNS boolean, SECURITY DEFINER, search_path public,
-- pg_temp; PUBLIC and anon hold no EXECUTE, authenticated and service_role do (as shipped).
-- public._enqueue_lifecycle_recompute(p_kind text, p_target uuid) RETURNS uuid, SECURITY DEFINER,
-- search_path public, pg_catalog; PUBLIC, anon, authenticated and service_role hold no EXECUTE.
-- Error names: LIFECYCLE_RECOMPUTE_RACED SQLSTATE 40001 (a queue race lost twice), HISTORY_INCLUSION_INVALID
-- 22023, ownership 42501.
--
-- THE ARMS, in the order they are listed AND executed. The order is LOAD-BEARING: the mutation runner
-- reads the arm that raised FIRST, so each arm's twin must make its own arm the first to raise.
--   FN-ONE-DISCONNECT   exactly one disconnect overload and the two-argument form resolves.
--   FN-ARGS-DISCONNECT, FN-SECDEF-DISCONNECT, FN-PATH-DISCONNECT   catalogue: the argument list and the
--                       result, SECURITY DEFINER, the pinned search_path.
--   ACL-DISCONNECT-PUBLIC, -ANON, -AUTH, -SVC   EXECUTE on disconnect: PUBLIC and anon hold none,
--                       authenticated and service_role hold it (as shipped).
--   ACL-HELPER-PUBLIC, -ANON, -AUTH, -SVC   EXECUTE on the private helper: nobody holds it.
--   FN-PATH-HELPER      the helper is SECURITY DEFINER with the pinned search_path.
--   KR-FRESH            a disconnect enqueues exactly one in-flight compose for the caller in its own
--                       transaction, called with the shipped UI's call shape (the key id only).
--   KR-NO-TRIGGER       no trigger on public.api_keys enqueues, and a direct UPDATE of sync_status,
--                       is_active or disconnected_at adds no compute_jobs row.
--   KR-FOLD-PENDING, KR-FOLD-RUNNING   a pending or running compose is folded into: no refusal, one
--                       in-flight row.
--   KR-RETRY-REUSE, KR-RETRY-BESIDE-PENDING   a sole failed_retry compose is promoted to pending (same
--                       id, attempts unchanged, claim columns NULL); beside a pending row it is left alone.
--   KR-TENANT           another allocator's failed_retry compose is untouched.
--   KR-RACE-ONCE, KR-RACE-TWICE   a queue race is retried once; a second loss raises 40001
--                       LIFECYCLE_RECOMPUTE_RACED and the whole disconnect rolls back.
--   FN-LOCK-HELPER     (SFH-01) a comment-stripped source pin: the helper keeps its waiting FOR UPDATE on the target's pending and failed_retry
--                       rows in both branches.
--   KR-RACE-INFLIGHT-ALLOC, KR-RACE-OTHER-UNIQUE   (SFH-01) a flip that loses to an in-flight twin (a test-local BEFORE UPDATE trigger) falls
--                       through to the enqueue (the allocator in-flight index), and a unique violation that is NOT the in-flight index is re-raised.
--   KR-INCLUDE-ARG, KR-INCLUDE-BOGUS   the optional history choice: include stored with the departure, NULL
--                       leaves the stored value, anything else raises 22023 with nothing written.
--   KR-IDEMPOTENT       a second disconnect returns false, changes nothing and enqueues nothing.
--   KR-OWNER            a caller who does not own the key (or no caller) gets 42501 and no job.
--   KR-RECONNECT        (plan 04) a reconnect stamps reconnected_at and enqueues exactly one in-flight
--                       derive_broker_dailies for the key, created in the same transaction, and no compose.
--   FN-STATUS-SHAPE, FN-STATUS-SECDEF, FN-STATUS-STABLE, FN-STATUS-PATH   (plan 04) catalogue of
--                       public.get_allocator_recompute_state(): five columns, definer, STABLE, pinned path.
--   ACL-STATUS-PUBLIC, -ANON, -AUTH   EXECUTE on the status read: PUBLIC and anon none, authenticated holds it.
--   KR-STATUS-OWNER, KR-STATUS-COLUMNS, KR-STATUS-NEWEST   the read answers its caller only, with no error text,
--                       metadata or job id, and only the current job of each target: in flight first (KR-STATUS-INFLIGHT), else the one last written (updated_at).
--   KR-RECONNECT-FOLD   a reconnect promotes a sole failed_retry key derive in place and reuses a pending one.
--   KR-STATUS-UPDATED   (WR-03) a reused job's updated_at moves while its created_at stays; it reconnects, so it runs after KR-RECONNECT-FOLD.
--   KR-STATUS-FINISHED  (R2-02) with nothing in flight, a reused job that has just ended is returned ahead of a newer terminal job queued after it
--                       (the fallback orders by updated_at, not created_at); it reconnects, so it runs after KR-STATUS-UPDATED.
--   KR-RACE-INFLIGHT-KEY   (SFH-01) the same fall-through for a key's derive (the api_key in-flight index). It runs LAST because it calls the
--                       reconnect: earlier, its failure would pre-empt the twins of KR-RECONNECT and KR-RECONNECT-FOLD.
--
-- WHY THE KR ARMS ARE IN THIS ORDER (each twin must make ITS arm the first failure):
--   * KR-NO-TRIGGER sits right after KR-FRESH: its twin (an AFTER UPDATE trigger that enqueues) would
--     otherwise be pre-empted by KR-RETRY-REUSE, whose failed_retry row then meets a pending twin.
--     KR-FRESH is unaffected by that twin: the trigger's row is the one the helper's dedup hands back.
--   * KR-RETRY-REUSE runs before KR-RETRY-BESIDE-PENDING and KR-TENANT, whose twins also edit the reuse
--     lookup.
--   * KR-RETRY-BESIDE-PENDING needs a LAYERED twin (two edits): the helper's NOT EXISTS narrowing keeps the
--     flip from colliding with a pending row, and the unique_violation handler turns a collision into a
--     fall-through to the enqueue, so dropping the narrowing alone changes no outcome. Dropping BOTH makes
--     the raw 23505 reach the caller, which is the failure the two layers exist to prevent.
--   * KR-INCLUDE-ARG and KR-INCLUDE-BOGUS run before KR-IDEMPOTENT, so a twin of the history choice is
--     named by them and not by the idempotency arm that also passes a choice.
--
-- WHY THE CATALOGUE ARMS COME BEFORE KR-FRESH. The FN-ARGS-DISCONNECT twin replaces the function with
-- one that enqueues nothing, which would turn KR-FRESH red first if KR-FRESH ran earlier. Every other
-- catalogue twin changes nothing the session owner (who runs every call here) can observe, so none of
-- them is pre-empted either way.
--
-- ⛔ THE SUPAUTILS RULE. No arm switches role (CLAUDE.md interim operating rule: a role switch followed
-- by a call to a function the role may not EXECUTE kills the backend on older Supabase images). Callers
-- are impersonated the way test_api_keys_account_identity.sql does it: request.jwt.claims carries sub +
-- role and the SECURITY DEFINER RPCs read auth.uid(). The private helper is called only as the session
-- owner and its denial is read by CATALOGUE (has_function_privilege), never by a refused call.
--
-- ⛔ NO SKIP-WHEN-UNAPPLIED BRANCH. If the migration is absent, to_regprocedure answers NULL and
-- FN-ONE-DISCONNECT fails by name. A gate that skipped when its migration was missing would pass on
-- exactly the database it exists to catch.
--
-- REASONED, NOT MEASURED: every claim about TWO backends (a worker claiming a pending row between the
-- helper's lock and the commit; the lock wait itself). This corpus runs one session, so those windows
-- are not exercised; each arm proves one branch of the handler in a single session.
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
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_key_lifecycle_recompute.sql
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each prose RED-UNDER below carries an adjacent RED-UNDER-M object that
-- scripts/mutation-runner executes (schema in scripts/mutation-runner/GRAMMAR.md). The setup list is what
-- the lane applies before this gate, in order; it starts from test_api_keys_account_identity.sql's and
-- carries this migration LAST. Catalogue and ACL twins are post-apply `sql` steps (an `edit` of the
-- migration would trip its own verify block during the apply and the gate would never run); behaviour
-- twins are `edit` steps on the function bodies, because the verify block asserts no body text.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/05-fixture-wizard-composite.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/36-fixture-compute-jobs-claim-token.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260420213754_allocator_equity_snapshots.sql","supabase/migrations/20260422101911_api_keys_disconnected_at.sql","supabase/migrations/20260527102050_replace_allocator_equity_snapshots.sql","supabase/migrations/20260529160000_allocator_equity_pre_terminus_flag.sql","supabase/migrations/20260602183000_b5b_api_key_delete_atomicity.sql","supabase/migrations/20260602190000_f6_wizard_session_idempotency.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260710180000_wizard_composite.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","supabase/migrations/20260811210000_api_keys_attested_venue.sql","supabase/migrations/20260812083206_api_keys_venue_account_id.sql","supabase/migrations/20260922120000_api_keys_sync_status_sign_in_failed.sql","supabase/migrations/20260925120000_api_keys_account_identity.sql","supabase/migrations/20260927180000_working_holder_rule_d18.sql","supabase/migrations/20261123180000_api_keys_venue_server.sql","supabase/migrations/20261126140500_api_keys_venue_server_index.sql","supabase/migrations/20261221120000_key_lifecycle_tombstone.sql"]}

BEGIN;

-- Seeds one auth user and its profile. Emails sit on the reserved test domain. pg_temp functions live
-- and die with this transaction and raise no arm.
CREATE FUNCTION pg_temp.kr_user() RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000',
          'test-keylifecycle-' || v_id || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email)
  VALUES (v_id, 'key lifecycle ' || v_id, 'test-keylifecycle-' || v_id || '@quantalyze.test')
  ON CONFLICT (id) DO NOTHING;
  RETURN v_id;
END
$f$;

-- One LIVE api key for the given owner (connected, active, no venue identity).
CREATE FUNCTION pg_temp.kr_key(p_owner uuid, p_label text) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted, is_active, disconnected_at)
  VALUES (v_id, p_owner, 'okx', 'key lifecycle ' || p_label, 'enc', true, NULL);
  RETURN v_id;
END
$f$;

-- One call of disconnect_allocator_api_key as the given caller (p_sub NULL: no signed-in caller). With
-- p_one_arg the call uses the shipped UI's shape, the key id only. The handler only records the return,
-- SQLSTATE and message (lint R1); the answer is read after the block, once the claims are reset. It
-- raises no arm.
CREATE FUNCTION pg_temp.kr_disconnect(p_sub uuid, p_key uuid, p_incl text, p_one_arg boolean) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_ret      boolean;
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
    IF p_one_arg THEN
      v_ret := public.disconnect_allocator_api_key(p_key);
    ELSE
      v_ret := public.disconnect_allocator_api_key(p_key, p_incl);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('ret', v_ret, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- How many derive_allocator_equity rows of this allocator are IN FLIGHT (pending, running or
-- done_pending_children: the statuses the enqueue dedup and the unique index cover).
CREATE FUNCTION pg_temp.kr_inflight(p_alloc uuid) RETURNS integer
LANGUAGE sql AS $f$
  SELECT count(*)::integer FROM public.compute_jobs
   WHERE allocator_id = p_alloc AND kind = 'derive_allocator_equity'
     AND status IN ('pending', 'running', 'done_pending_children')
$f$;

-- One compose row for an allocator, seeded straight into compute_jobs as the session owner.
CREATE FUNCTION pg_temp.kr_job(p_alloc uuid, p_status text, p_attempts integer, p_next timestamptz) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  IF p_status IN ('running', 'failed_retry') THEN
    INSERT INTO public.compute_jobs (allocator_id, kind, status, attempts, next_attempt_at,
                                     claimed_at, claimed_by, claim_token)
    VALUES (p_alloc, 'derive_allocator_equity', p_status, p_attempts, p_next,
            now() - interval '1 hour', 'key-lifecycle-test', gen_random_uuid())
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.compute_jobs (allocator_id, kind, status, attempts, next_attempt_at)
    VALUES (p_alloc, 'derive_allocator_equity', p_status, p_attempts, p_next)
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END
$f$;

-- Every non-terminal compose row of an allocator: the three in-flight statuses plus failed_retry.
CREATE FUNCTION pg_temp.kr_nonterminal(p_alloc uuid) RETURNS integer
LANGUAGE sql AS $f$
  SELECT count(*)::integer FROM public.compute_jobs
   WHERE allocator_id = p_alloc AND kind = 'derive_allocator_equity'
     AND status IN ('pending', 'running', 'done_pending_children', 'failed_retry')
$f$;

-- One call of reconnect_allocator_api_key as the given caller (p_sub NULL: no signed-in caller). The handler
-- only records the return, SQLSTATE and message (lint R1); it raises no arm.
CREATE FUNCTION pg_temp.kr_reconnect(p_sub uuid, p_key uuid) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_ret      boolean;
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
    v_ret := public.reconnect_allocator_api_key(p_key);
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('ret', v_ret, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- How many derive_broker_dailies rows of this KEY are in flight (pending, running or done_pending_children).
CREATE FUNCTION pg_temp.kr_key_inflight(p_key uuid) RETURNS integer
LANGUAGE sql AS $f$
  SELECT count(*)::integer FROM public.compute_jobs
   WHERE api_key_id = p_key AND kind = 'derive_broker_dailies'
     AND status IN ('pending', 'running', 'done_pending_children')
$f$;

-- The status read as the given caller: its rows as one jsonb array ordered by kind (p_sub NULL: a session
-- whose claims carry NO sub). The handler only records SQLSTATE and message (lint R1); it raises no arm.
CREATE FUNCTION pg_temp.kr_state(p_sub uuid) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_rows     jsonb;
  v_sqlstate text;
  v_msg      text;
BEGIN
  IF p_sub IS NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  END IF;
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.kind), '[]'::jsonb)
      INTO v_rows
      FROM public.get_allocator_recompute_state() r;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN jsonb_build_object('rows', v_rows, 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- One compose row for an allocator with an explicit created_at (this file runs in ONE transaction, so every
-- default created_at is the same instant and "newest" would be undecidable). updated_at is seeded EQUAL to it
-- (a row last touched when it was created); only an UPDATE inside an arm moves it, so an arm can tell a state
-- transition from a seed.
CREATE FUNCTION pg_temp.kr_job_at(p_alloc uuid, p_status text, p_created timestamptz) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.compute_jobs (allocator_id, kind, status, created_at, updated_at)
  VALUES (p_alloc, 'derive_allocator_equity', p_status, p_created, p_created)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$f$;

-- One derive_broker_dailies row for a KEY (api_key_id set, allocator_id NULL), with an explicit created_at.
-- A failed_retry or running row carries the claim columns the helper's reuse resets. updated_at is seeded equal to
-- created_at, like kr_job_at.
CREATE FUNCTION pg_temp.kr_keyjob(p_key uuid, p_status text, p_attempts integer, p_next timestamptz, p_created timestamptz) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  IF p_status IN ('running', 'failed_retry') THEN
    INSERT INTO public.compute_jobs (api_key_id, kind, status, attempts, next_attempt_at, created_at, updated_at,
                                     claimed_at, claimed_by, claim_token)
    VALUES (p_key, 'derive_broker_dailies', p_status, p_attempts, p_next, p_created, p_created,
            now() - interval '1 hour', 'key-lifecycle-test', gen_random_uuid())
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.compute_jobs (api_key_id, kind, status, attempts, next_attempt_at, created_at, updated_at)
    VALUES (p_key, 'derive_broker_dailies', p_status, p_attempts, p_next, p_created, p_created)
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END
$f$;

DO $$
DECLARE
  v_oid       oid;
  v_h_oid     oid;
  v_n_fn      integer;
  v_secdef    boolean;
  v_config    text[];
  v_result    text;
  v_identity  text;
  u_fresh     uuid;
  k_fresh     uuid;
  v_res       jsonb;
  v_res2      jsonb;
  v_inflight  integer;
  v_disc      timestamptz;
  v_created   timestamptz;
  u_a         uuid;
  u_b         uuid;
  k_a         uuid;
  k_b         uuid;
  k_c         uuid;
  j_1         uuid;
  j_2         uuid;
  j_b         uuid;
  v_n         integer;
  v_n2        integer;
  v_trg       integer;
  v_jobs      integer;
  v_str       text;
  v_str2      text;
  v_ts        timestamptz;
  v_ts2       timestamptz;
  v_last      bigint;
  v_called    boolean;
  v_att       integer;
  v_ok        boolean;
  v_rec       timestamptz;
  j_3         uuid;
  v_st_oid    oid;
  v_rows      jsonb;
  v_rows2     jsonb;
  k_d         uuid;
BEGIN
  -- ===== ARM FN-ONE-DISCONNECT - exactly one disconnect_allocator_api_key, and it resolves as (uuid, text)
  -- to_regprocedure, not a ::regprocedure cast: a database without the migration must fail this arm by
  -- name, never abort the file on a raw undefined_function error.
  -- RED-UNDER: on the live database, after the migration (and its own catalogue verification) has
  --            applied, CREATE the old one-argument overload `public.disconnect_allocator_api_key(uuid)`
  --            as a trivial SQL function. A post-apply `sql` step, because an edit of the migration
  --            would trip the migration's own verification block during the apply. A second overload
  --            makes every call by the shipped UI ambiguous (42725; PostgREST answers PGRST203).
  -- RED-UNDER-M: {"arm":"FN-ONE-DISCONNECT","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.disconnect_allocator_api_key(p_api_key_id uuid) RETURNS boolean LANGUAGE sql AS $f$ SELECT false $f$"}]}
  v_oid := to_regprocedure('public.disconnect_allocator_api_key(uuid, text)');
  SELECT count(*) INTO v_n_fn
    FROM pg_proc p
   WHERE p.proname = 'disconnect_allocator_api_key'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_oid IS NULL OR v_n_fn <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (FN-ONE-DISCONNECT): expected exactly one public.disconnect_allocator_api_key that resolves as (uuid, text), found % (resolves: %). A missing function leaves every disconnect failing, and a second overload makes every call by the shipped UI ambiguous.', v_n_fn, v_oid IS NOT NULL;
  END IF;

  v_h_oid := to_regprocedure('public._enqueue_lifecycle_recompute(text, uuid)');

  SELECT p.prosecdef, p.proconfig, pg_get_function_result(p.oid), pg_get_function_identity_arguments(p.oid)
    INTO v_secdef, v_config, v_result, v_identity
    FROM pg_proc p
   WHERE p.oid = v_oid;

  -- ===== ARM FN-ARGS-DISCONNECT - the argument list and the result =================================
  -- The first parameter keeps its name (the shipped UI calls by p_api_key_id) and the optional history
  -- choice is the second.
  -- RED-UNDER: on the live database drop the two-argument function and create one whose first parameter
  --            has another name and which enqueues nothing (two post-apply `sql` steps: an edit of the
  --            migration would trip its own verify block during the apply). A call by the shipped UI's
  --            named parameter would then answer 42883.
  -- RED-UNDER-M: {"arm":"FN-ARGS-DISCONNECT","apply":[{"kind":"sql","stmt":"DROP FUNCTION public.disconnect_allocator_api_key(uuid, text)"},{"kind":"sql","stmt":"CREATE FUNCTION public.disconnect_allocator_api_key(p_key_id uuid, p_history_inclusion text DEFAULT NULL) RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$"}]}
  IF v_identity IS DISTINCT FROM 'p_api_key_id uuid, p_history_inclusion text'
     OR v_result IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'TEST FAILED (FN-ARGS-DISCONNECT): public.disconnect_allocator_api_key has arguments "%" and result "%", expected "p_api_key_id uuid, p_history_inclusion text" and boolean. The shipped UI calls by the name p_api_key_id, so a renamed first parameter breaks every disconnect.', v_identity, v_result;
  END IF;

  -- ===== ARM FN-SECDEF-DISCONNECT - the function runs as its owner ================================
  -- RED-UNDER: ALTER FUNCTION public.disconnect_allocator_api_key(uuid, text) SECURITY INVOKER on the
  --            live database (a post-apply `sql` step: the migration's own catalogue self-verify aborts
  --            the apply on a missing SECURITY DEFINER). The RPC would then update api_keys and enqueue
  --            under the caller's own grants, which the browser roles do not hold.
  -- RED-UNDER-M: {"arm":"FN-SECDEF-DISCONNECT","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.disconnect_allocator_api_key(uuid, text) SECURITY INVOKER"}]}
  IF NOT COALESCE(v_secdef, false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-SECDEF-DISCONNECT): public.disconnect_allocator_api_key is not SECURITY DEFINER. Run as its caller it would write api_keys and enqueue a compose under the caller''s own grants, which the browser roles do not hold, so every disconnect from the page would fail.';
  END IF;

  -- ===== ARM FN-PATH-DISCONNECT - the SECURITY DEFINER search_path is pinned =======================
  -- A SECURITY DEFINER body with a mutable search_path is the pg_temp / function-planting
  -- privilege-escalation pattern.
  -- RED-UNDER: ALTER FUNCTION public.disconnect_allocator_api_key(uuid, text) RESET search_path on the
  --            live database (a `sql` step, for the same reason as FN-SECDEF-DISCONNECT).
  -- RED-UNDER-M: {"arm":"FN-PATH-DISCONNECT","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.disconnect_allocator_api_key(uuid, text) RESET search_path"}]}
  IF NOT COALESCE('search_path=public, pg_temp' = ANY (v_config), false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-PATH-DISCONNECT): public.disconnect_allocator_api_key is missing SET search_path = public, pg_temp (config=%). A SECURITY DEFINER body with a mutable search_path can be hijacked by an object a caller plants in a schema it controls.', v_config;
  END IF;

  -- ===== ARM ACL-DISCONNECT-PUBLIC - PUBLIC holds no EXECUTE on disconnect ========================
  -- RED-UNDER: on the live database GRANT EXECUTE on the function TO PUBLIC. A post-apply `sql` step,
  --            because an edit widening the grant would trip the migration's own verification block.
  --            Placed first of the four: a grant to PUBLIC is inherited by anon and authenticated.
  -- RED-UNDER-M: {"arm":"ACL-DISCONNECT-PUBLIC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.disconnect_allocator_api_key(uuid, text) TO PUBLIC"}]}
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DISCONNECT-PUBLIC): PUBLIC holds EXECUTE on public.disconnect_allocator_api_key. A grant to PUBLIC reaches every role, anonymous visitors included.';
  END IF;

  -- ===== ARM ACL-DISCONNECT-ANON - anon holds no EXECUTE (read by catalogue, never by a refused call)
  -- RED-UNDER: on the live database GRANT EXECUTE on the function TO anon. ACL-DISCONNECT-PUBLIC stays
  --            green, because the grant names the role and not PUBLIC.
  -- RED-UNDER-M: {"arm":"ACL-DISCONNECT-ANON","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.disconnect_allocator_api_key(uuid, text) TO anon"}]}
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DISCONNECT-ANON): anon holds EXECUTE on public.disconnect_allocator_api_key. Supabase default privileges grant EXECUTE on every new function to anon directly, so the DROP + CREATE must re-issue the revoke.';
  END IF;

  -- ===== ARM ACL-DISCONNECT-AUTH - authenticated holds EXECUTE ====================================
  -- RED-UNDER: on the live database REVOKE EXECUTE on the function FROM authenticated. Every signed-in
  --            owner would lose the Disconnect button's RPC.
  -- RED-UNDER-M: {"arm":"ACL-DISCONNECT-AUTH","apply":[{"kind":"sql","stmt":"REVOKE EXECUTE ON FUNCTION public.disconnect_allocator_api_key(uuid, text) FROM authenticated"}]}
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DISCONNECT-AUTH): authenticated lacks EXECUTE on public.disconnect_allocator_api_key. Every signed-in owner disconnects a key through it.';
  END IF;

  -- ===== ARM ACL-DISCONNECT-SVC - service_role holds EXECUTE (as shipped) =========================
  -- RED-UNDER: on the live database REVOKE EXECUTE on the function FROM service_role: the default-ACL
  --            grant the shipped function carried is then gone.
  -- RED-UNDER-M: {"arm":"ACL-DISCONNECT-SVC","apply":[{"kind":"sql","stmt":"REVOKE EXECUTE ON FUNCTION public.disconnect_allocator_api_key(uuid, text) FROM service_role"}]}
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-DISCONNECT-SVC): service_role lacks EXECUTE on public.disconnect_allocator_api_key, which the shipped function carried through the default ACL.';
  END IF;

  -- ===== ARM ACL-HELPER-PUBLIC - PUBLIC holds no EXECUTE on the private helper ====================
  -- The helper enqueues for ANY target it is handed. A role that could reach it could enqueue a compose
  -- for another allocator, so no API role may. Read by catalogue, never by a refused call.
  -- RED-UNDER: on the live database GRANT EXECUTE on the helper TO PUBLIC (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm":"ACL-HELPER-PUBLIC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._enqueue_lifecycle_recompute(text, uuid) TO PUBLIC"}]}
  IF v_h_oid IS NULL OR EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_h_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HELPER-PUBLIC): public._enqueue_lifecycle_recompute is missing or PUBLIC holds EXECUTE on it (resolves: %). A caller that could reach the helper could enqueue a compose for any target.', v_h_oid IS NOT NULL;
  END IF;

  -- ===== ARM ACL-HELPER-ANON ======================================================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the helper TO anon.
  -- RED-UNDER-M: {"arm":"ACL-HELPER-ANON","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._enqueue_lifecycle_recompute(text, uuid) TO anon"}]}
  IF has_function_privilege('anon', v_h_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HELPER-ANON): anon holds EXECUTE on public._enqueue_lifecycle_recompute. A new function inherits default EXECUTE for anon from pg_default_acl; the migration must revoke it.';
  END IF;

  -- ===== ARM ACL-HELPER-AUTH ======================================================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the helper TO authenticated. A signed-in browser
  --            could then enqueue a compose for any target through PostgREST.
  -- RED-UNDER-M: {"arm":"ACL-HELPER-AUTH","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._enqueue_lifecycle_recompute(text, uuid) TO authenticated"}]}
  IF has_function_privilege('authenticated', v_h_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HELPER-AUTH): authenticated holds EXECUTE on public._enqueue_lifecycle_recompute. A signed-in browser could enqueue a compose for any target.';
  END IF;

  -- ===== ARM ACL-HELPER-SVC =======================================================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the helper TO service_role.
  -- RED-UNDER-M: {"arm":"ACL-HELPER-SVC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._enqueue_lifecycle_recompute(text, uuid) TO service_role"}]}
  IF has_function_privilege('service_role', v_h_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-HELPER-SVC): service_role holds EXECUTE on public._enqueue_lifecycle_recompute. Only the definer lifecycle RPCs call it, and they run as the owner.';
  END IF;

  -- ===== ARM FN-PATH-HELPER - the helper is SECURITY DEFINER with the pinned search_path ==========
  -- RED-UNDER: ALTER FUNCTION public._enqueue_lifecycle_recompute(text, uuid) RESET search_path on the
  --            live database (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm":"FN-PATH-HELPER","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public._enqueue_lifecycle_recompute(text, uuid) RESET search_path"}]}
  SELECT p.prosecdef, p.proconfig INTO v_secdef, v_config FROM pg_proc p WHERE p.oid = v_h_oid;
  IF NOT COALESCE(v_secdef, false)
     OR NOT COALESCE('search_path=public, pg_catalog' = ANY (v_config), false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-PATH-HELPER): public._enqueue_lifecycle_recompute is not SECURITY DEFINER with SET search_path = public, pg_catalog (definer=%, config=%). A definer body with a mutable search_path can be hijacked by an object a caller plants in a schema it controls.', v_secdef, v_config;
  END IF;

  -- ===== ARM FN-LOCK-HELPER - the helper locks every claimable row of the target before it flips or enqueues =====
  -- (PR1 review SFH-01.) The lock is what makes the helper's flip safe against a worker: both claim functions take
  -- their candidates FOR UPDATE SKIP LOCKED, so a pending or failed_retry row this transaction holds cannot be claimed
  -- before it commits. Nothing in one session can observe that, so this is a SOURCE pin: the helper's body, with block
  -- and line comments stripped and whitespace collapsed, still carries the waiting FOR UPDATE on the target's
  -- pending and failed_retry rows, in both branches (an allocator target and a key target). The comment strip matters:
  -- the body's own prose says FOR UPDATE.
  -- RED-UNDER: remove the FOR UPDATE from both lock statements of the helper in migration 20261221120000. A worker
  --            could then claim a row the helper is about to flip, and the flip and the claim collide.
  -- RED-UNDER-M: {"arm": "FN-LOCK-HELPER", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "      WHERE allocator_id = p_target\n        AND kind = p_kind\n        AND status IN ('pending', 'failed_retry')\n        FOR UPDATE;", "replace": "      WHERE allocator_id = p_target\n        AND kind = p_kind\n        AND status IN ('pending', 'failed_retry');", "occurrences": 1}, {"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "      WHERE api_key_id = p_target\n        AND kind = p_kind\n        AND status IN ('pending', 'failed_retry')\n        FOR UPDATE;", "replace": "      WHERE api_key_id = p_target\n        AND kind = p_kind\n        AND status IN ('pending', 'failed_retry');", "occurrences": 1}]}
  v_str := (SELECT p.prosrc FROM pg_proc p WHERE p.oid = v_h_oid);
  v_str2 := regexp_replace(regexp_replace(regexp_replace(v_str, '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g'), '\s+', ' ', 'g');
  IF v_str2 NOT LIKE '%WHERE allocator_id = p_target AND kind = p_kind AND status IN (''pending'', ''failed_retry'') FOR UPDATE;%'
     OR v_str2 NOT LIKE '%WHERE api_key_id = p_target AND kind = p_kind AND status IN (''pending'', ''failed_retry'') FOR UPDATE;%' THEN
    RAISE EXCEPTION 'TEST FAILED (FN-LOCK-HELPER): the helper no longer carries a FOR UPDATE on the target''s pending and failed_retry compute_jobs rows in BOTH branches (allocator target, key target). Without it a worker can claim a row the helper is about to flip.';
  END IF;

  -- ===== ARM KR-FRESH - a disconnect enqueues the compose in its own transaction =================
  -- An allocator with one live key and no compute_jobs row disconnects it with the shipped UI's call shape
  -- (the key id only). The RPC returns true and exactly one in-flight derive_allocator_equity row exists
  -- for that allocator, created at the key's disconnected_at (both are the transaction's now()).
  -- RED-UNDER: remove the disconnect body's enqueue (the PERFORM of _enqueue_lifecycle_recompute) in
  --            migration 20261221120000. The key is disconnected and the book is not recomputed until
  --            the nightly run.
  -- RED-UNDER-M: {"arm":"KR-FRESH","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  -- targeting the caller's own uid and never a parameter.\n  PERFORM public._enqueue_lifecycle_recompute('derive_allocator_equity', v_uid);","replace":"  -- targeting the caller's own uid and never a parameter.","occurrences":1}]}
  u_fresh := pg_temp.kr_user();
  k_fresh := pg_temp.kr_key(u_fresh, 'fresh');
  v_res := pg_temp.kr_disconnect(u_fresh, k_fresh, NULL, true);
  v_inflight := pg_temp.kr_inflight(u_fresh);
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_fresh;
  SELECT cj.created_at INTO v_created
    FROM public.compute_jobs cj
   WHERE cj.allocator_id = u_fresh AND cj.kind = 'derive_allocator_equity'
     AND cj.status IN ('pending', 'running', 'done_pending_children')
   LIMIT 1;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true'
     OR v_disc IS NULL OR v_inflight <> 1 OR v_created IS DISTINCT FROM v_disc THEN
    RAISE EXCEPTION 'TEST FAILED (KR-FRESH): a disconnect by the key id alone did not leave exactly one in-flight derive_allocator_equity compose created at the key''s disconnected_at (answer %, disconnected_at %, in-flight rows %, job created_at %). The book would not recompute until the nightly run.', v_res, v_disc, v_inflight, v_created;
  END IF;


  -- ===== ARM KR-NO-TRIGGER - nothing on api_keys enqueues, and a direct UPDATE adds no job =========
  -- The recompute is enqueued inside the lifecycle RPCs and never by a trigger, because the analytics
  -- worker also writes api_keys (sync_status, last_sync_at, sync_error): a trigger would enqueue a compose
  -- on every poll tick and on the compose's own writes. Two readings: the catalogue (no non-internal
  -- trigger on public.api_keys has a function whose source mentions compute_jobs or enqueue) and the
  -- behaviour (a direct UPDATE of sync_status, is_active and disconnected_at by the session owner adds no
  -- compute_jobs row for this file's own allocator or key).
  -- RED-UNDER: on the live database create a function that inserts a derive_allocator_equity job and an
  --            AFTER UPDATE trigger on public.api_keys that calls it (two post-apply `sql` steps).
  -- RED-UNDER-M: {"arm":"KR-NO-TRIGGER","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public._kr_twin_enqueue() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN INSERT INTO public.compute_jobs (allocator_id, kind, status) VALUES (NEW.user_id, 'derive_allocator_equity', 'pending') ON CONFLICT DO NOTHING; RETURN NEW; END $f$"},{"kind":"sql","stmt":"CREATE TRIGGER _kr_twin_enqueue AFTER UPDATE ON public.api_keys FOR EACH ROW EXECUTE FUNCTION public._kr_twin_enqueue()"}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'notrigger');
  SELECT count(*) INTO v_trg
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE t.tgrelid = 'public.api_keys'::regclass
     AND NOT t.tgisinternal
     AND (p.prosrc ILIKE '%compute_jobs%' OR p.prosrc ILIKE '%enqueue%');
  UPDATE public.api_keys SET sync_status = 'error' WHERE id = k_a;
  UPDATE public.api_keys SET is_active = false WHERE id = k_a;
  UPDATE public.api_keys SET disconnected_at = now() WHERE id = k_a;
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id = u_a OR api_key_id = k_a;
  IF v_trg <> 0 OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR-NO-TRIGGER): % trigger(s) on public.api_keys reference compute_jobs or enqueue, and a direct UPDATE of sync_status, is_active and disconnected_at added % compute_jobs row(s) for this file''s own allocator and key, expected 0 and 0. The analytics worker also writes api_keys, so a trigger would enqueue a compose on every poll tick and on the compose''s own writes.', v_trg, v_jobs;
  END IF;

  -- ===== ARM KR-FOLD-PENDING - a pending compose is folded into, never refused ====================
  -- A pending derive_allocator_equity row exists. The disconnect succeeds, the in-flight count stays one
  -- and that row keeps its id: the enqueue's dedup hands it back.
  -- RED-UNDER: replace the helper's enqueue_compute_job call with a direct insert into compute_jobs in
  --            migration 20261221120000. The unique in-flight index then raises 23505 against the pending
  --            row, which the arm records; the disconnect is refused for a compose that was only waiting.
  -- RED-UNDER-M: {"arm":"KR-FOLD-PENDING","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"        v_job := public.enqueue_compute_job(\n          p_strategy_id  := NULL,\n          p_kind         := p_kind,\n          p_allocator_id := p_target\n        );","replace":"        INSERT INTO public.compute_jobs (allocator_id, kind, status)\n        VALUES (p_target, p_kind, 'pending')\n        RETURNING id INTO v_job;","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'foldpending');
  j_1 := pg_temp.kr_job(u_a, 'pending', 0, now());
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  v_n := pg_temp.kr_inflight(u_a);
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true' OR v_disc IS NULL
     OR v_n <> 1 OR v_jobs <> 1
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs WHERE id = j_1 AND status = 'pending') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-FOLD-PENDING): a disconnect beside a PENDING compose was refused or did not fold into it (answer %, disconnected_at %, in-flight rows %, compose rows %, expected 1 and 1: the original pending row %).', v_res, v_disc, v_n, v_jobs, j_1;
  END IF;

  -- ===== ARM KR-FOLD-RUNNING - a running compose is folded into, never refused ====================
  -- The compose is RUNNING (claimed). set_departed_key_history_inclusion refuses here with 55006; a
  -- lifecycle action must not (CONTEXT KEY-01, open TODO 164.9.3.2.1-OQ1): the disconnect succeeds, the
  -- departure is stored and the non-terminal count stays one. The worker's marker re-read (app-backend PR)
  -- is what makes the running compose pick the change up.
  -- RED-UNDER: add the shape set_departed_key_history_inclusion has to the helper in migration
  --            20261221120000: a refusal 55006 when the target's compose is running.
  -- RED-UNDER-M: {"arm":"KR-FOLD-RUNNING","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  -- A SOLE failed_retry row is REUSED, never given a pending twin.","replace":"  IF EXISTS (SELECT 1 FROM public.compute_jobs WHERE allocator_id = p_target AND kind = p_kind AND status = 'running') THEN\n    RAISE EXCEPTION 'HISTORY_RECOMPOSE_IN_PROGRESS' USING ERRCODE = '55006';\n  END IF;\n  -- A SOLE failed_retry row is REUSED, never given a pending twin.","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'foldrunning');
  j_1 := pg_temp.kr_job(u_a, 'running', 1, now());
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  v_n := pg_temp.kr_nonterminal(u_a);
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true' OR v_disc IS NULL
     OR v_n <> 1
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs WHERE id = j_1 AND status = 'running') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-FOLD-RUNNING): a disconnect beside a RUNNING compose was refused or did not fold into it (answer %, disconnected_at %, non-terminal rows %, expected 1: the original running row %). A lifecycle action is never refused because a compose is running.', v_res, v_disc, v_n, j_1;
  END IF;

  -- ===== ARM KR-RETRY-REUSE - a sole failed_retry compose is promoted, not given a pending twin ===
  -- MEASURED on the pg-lane 2026-09-26 (see 20260927180000): a due failed_retry row beside a pending one
  -- makes every claim entry point raise 23505. So the SOLE failed_retry row goes back to pending: same
  -- id, due now, the three claim columns NULL, attempts untouched, and exactly one non-terminal row.
  -- RED-UNDER: make the helper's failed_retry lookup find nothing (AND FALSE) in migration
  --            20261221120000. The enqueue then queues a pending twin beside the failed_retry row.
  -- RED-UNDER-M: {"arm":"KR-RETRY-REUSE","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"     WHERE cj.allocator_id = p_target\n       AND cj.kind = p_kind\n       AND cj.status = 'failed_retry'","replace":"     WHERE cj.allocator_id = p_target\n       AND cj.kind = p_kind\n       AND FALSE","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'retryreuse');
  j_1 := pg_temp.kr_job(u_a, 'failed_retry', 2, now() + interval '10 minutes');
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  v_n := pg_temp.kr_nonterminal(u_a);
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true' OR v_n <> 1
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs
                     WHERE id = j_1 AND status = 'pending' AND next_attempt_at <= now()
                       AND claimed_at IS NULL AND claimed_by IS NULL AND claim_token IS NULL
                       AND attempts = 2) THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RETRY-REUSE): a disconnect beside a SOLE failed_retry compose did not reuse it (answer %, non-terminal rows %, expected exactly 1: the original row %, back to pending and due now with claimed_at, claimed_by and claim_token NULL and attempts still 2).', v_res, v_n, j_1;
  END IF;

  -- ===== ARM KR-RETRY-BESIDE-PENDING - a failed_retry beside a pending row is left alone ==========
  -- The pending row is in charge: the flip would collide with the in-flight unique index, so the
  -- failed_retry row stays exactly as it was and the enqueue's dedup hands the pending row back.
  -- RED-UNDER: LAYERED twin. Drop the helper's NOT EXISTS narrowing AND take away its unique_violation
  --            handler (it catches division_by_zero instead) in migration 20261221120000. The flip then
  --            collides with the pending row and the raw 23505 reaches the caller. Dropping the narrowing
  --            alone changes no outcome, because the handler falls through to the same dedup.
  -- RED-UNDER-M: {"arm":"KR-RETRY-BESIDE-PENDING","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"              WHERE o.allocator_id = p_target\n                AND o.kind = p_kind\n                AND o.status IN ('pending', 'running', 'done_pending_children'))","replace":"              WHERE FALSE)","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"    EXCEPTION WHEN unique_violation THEN\n","replace":"    EXCEPTION WHEN division_by_zero THEN\n","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'retrybeside');
  v_ts := date_trunc('second', now()) + interval '10 minutes';
  j_1 := pg_temp.kr_job(u_a, 'failed_retry', 2, v_ts);
  j_2 := pg_temp.kr_job(u_a, 'pending', 0, now());
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  v_n := pg_temp.kr_nonterminal(u_a);
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true' OR v_jobs <> 2 OR v_n <> 2
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs WHERE id = j_2 AND status = 'pending')
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs
                     WHERE id = j_1 AND status = 'failed_retry' AND next_attempt_at = v_ts
                       AND attempts = 2 AND claimed_by = 'key-lifecycle-test') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RETRY-BESIDE-PENDING): a disconnect beside a failed_retry AND a pending compose touched the failed_retry row or did not leave the pending row in charge (answer %, compose rows %, non-terminal rows %, expected 2 and 2: the pending row % and the untouched failed_retry row %).', v_res, v_jobs, v_n, j_2, j_1;
  END IF;

  -- ===== ARM KR-TENANT - another allocator's failed_retry compose is never touched ================
  -- User B holds a failed_retry compose due before anyone's (next_attempt_at -infinity), so it is the
  -- first row the reuse lookup would take if its allocator filter were gone. A's disconnect must leave it
  -- exactly as it was and queue A's own job.
  -- RED-UNDER: drop the allocator filter from the helper's failed_retry lookup (WHERE TRUE) in migration
  --            20261221120000. A's disconnect then puts B's failed_retry compose back to pending.
  -- RED-UNDER-M: {"arm":"KR-TENANT","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"     WHERE cj.allocator_id = p_target\n       AND cj.kind = p_kind\n       AND cj.status = 'failed_retry'","replace":"     WHERE TRUE\n       AND cj.kind = p_kind\n       AND cj.status = 'failed_retry'","occurrences":1}]}
  u_a := pg_temp.kr_user();
  u_b := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'tenant');
  j_b := pg_temp.kr_job(u_b, 'failed_retry', 1, '-infinity');
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  v_n := pg_temp.kr_inflight(u_a);
  v_n2 := pg_temp.kr_inflight(u_b);
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true' OR v_n <> 1 OR v_n2 <> 0
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs
                     WHERE id = j_b AND allocator_id = u_b AND status = 'failed_retry'
                       AND next_attempt_at = '-infinity') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-TENANT): user A''s disconnect changed user B''s failed_retry compose % or did not queue A''s own (answer %, A''s in-flight rows %, B''s in-flight rows %, expected 1 and 0). The reuse must stay inside the caller''s own allocator.', j_b, v_res, v_n, v_n2;
  END IF;

  -- ===== ARM KR-RACE-ONCE - one lost queue race is retried inside the RPC =========================
  -- The enqueue raises serialization_failure when it loses the insert race and the winner has already left
  -- the in-flight statuses. This file runs one session, so the second transaction is stood in for by a
  -- test-local BEFORE INSERT trigger on compute_jobs that raises once. A sequence counts the shot: a
  -- sequence is not rolled back with the exception block that captures the raise. The trigger is created
  -- here and dropped right after the call, before any assertion. The disconnect must succeed with one job,
  -- and the shot count of two proves the retry really ran.
  -- WHAT THIS DOES NOT SHOW: a real second backend. That window is reasoned; the trigger reproduces the
  -- collision and the handler's answer.
  -- RED-UNDER: narrow the helper's two-pass loop to one pass in migration 20261221120000. The first loss
  --            is then swallowed and the disconnect commits with no recompute queued.
  -- RED-UNDER-M: {"arm":"KR-RACE-ONCE","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  -- retried once; a second loss is named and rolls the whole calling action back.\n  FOR v_attempt IN 1..2 LOOP","replace":"  -- retried once; a second loss is named and rolls the whole calling action back.\n  FOR v_attempt IN 1..1 LOOP","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'raceonce');
  CREATE SEQUENCE public._kr_race_shots;
  CREATE FUNCTION public._kr_race_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
    IF nextval('public._kr_race_shots') > 1 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'key lifecycle test: queue race' USING ERRCODE = 'serialization_failure';
  END $f$;
  CREATE TRIGGER _kr_race_trg BEFORE INSERT ON public.compute_jobs
    FOR EACH ROW EXECUTE FUNCTION public._kr_race_trg();
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  DROP TRIGGER _kr_race_trg ON public.compute_jobs;
  DROP FUNCTION public._kr_race_trg();
  SELECT last_value, is_called INTO v_last, v_called FROM public._kr_race_shots;
  DROP SEQUENCE public._kr_race_shots;
  v_n := pg_temp.kr_inflight(u_a);
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true' OR v_disc IS NULL
     OR v_n <> 1 OR v_last IS DISTINCT FROM 2 OR NOT COALESCE(v_called, false) THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RACE-ONCE): one lost queue race was not retried inside the RPC (answer %, disconnected_at %, in-flight rows %, expected 1; trigger shots %, expected 2: the lost race and its retry).', v_res, v_disc, v_n, v_last;
  END IF;

  -- ===== ARM KR-RACE-TWICE - a second lost race raises 40001 and the whole disconnect rolls back ===
  -- The same trigger raises every time. The RPC retries once, then raises 40001 LIFECYCLE_RECOMPUTE_RACED,
  -- and the disconnect is rolled back with it: the key is still connected and nothing is queued, so the
  -- action and its recompute commit together or not at all.
  -- RED-UNDER: replace the helper's final raise with a RETURN NULL in migration 20261221120000. The
  --            disconnect then commits with no recompute queued and no error.
  -- RED-UNDER-M: {"arm":"KR-RACE-TWICE","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"        RAISE EXCEPTION 'LIFECYCLE_RECOMPUTE_RACED'\n          USING ERRCODE = '40001',\n                DETAIL  = 'The recompute queue changed twice while this change was being saved; nothing was changed. Retry.';","replace":"        RETURN NULL;","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'racetwice');
  CREATE SEQUENCE public._kr_race_shots;
  CREATE FUNCTION public._kr_race_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
    PERFORM nextval('public._kr_race_shots');
    RAISE EXCEPTION 'key lifecycle test: queue race' USING ERRCODE = 'serialization_failure';
  END $f$;
  CREATE TRIGGER _kr_race_trg BEFORE INSERT ON public.compute_jobs
    FOR EACH ROW EXECUTE FUNCTION public._kr_race_trg();
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  DROP TRIGGER _kr_race_trg ON public.compute_jobs;
  DROP FUNCTION public._kr_race_trg();
  SELECT last_value, is_called INTO v_last, v_called FROM public._kr_race_shots;
  DROP SEQUENCE public._kr_race_shots;
  v_n := pg_temp.kr_nonterminal(u_a);
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '40001' OR v_res ->> 'msg' IS DISTINCT FROM 'LIFECYCLE_RECOMPUTE_RACED'
     OR v_disc IS NOT NULL OR v_n <> 0 OR v_last IS DISTINCT FROM 2 OR NOT COALESCE(v_called, false) THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RACE-TWICE): a queue race lost twice did not raise 40001 LIFECYCLE_RECOMPUTE_RACED with the whole disconnect rolled back (answer %, disconnected_at %, expected NULL; compose rows %, expected 0; trigger shots %, expected 2).', v_res, v_disc, v_n, v_last;
  END IF;

  -- ===== ARM KR-RACE-INFLIGHT-ALLOC - a flip that loses to an in-flight twin falls through to the enqueue =====
  -- (PR1 review SFH-01.) The helper flips a sole failed_retry compose back to pending. If another transaction inserted
  -- an in-flight row after the helper looked, the flip hits the allocator in-flight unique index (23505) and the
  -- handler must fall through to the enqueue, so the action still commits WITH a recompute. One session cannot run two
  -- backends, so the second one is a test-local BEFORE UPDATE trigger on compute_jobs that inserts a pending twin the
  -- first time a failed_retry row flips to pending; the sequence counts the shot (a sequence survives the rollback of
  -- the handler's subtransaction). ⚠️ That rollback also takes the twin back, so the fall-through enqueue inserts a
  -- FRESH pending row rather than handing the twin back; what the arm holds is the handler body: the disconnect
  -- succeeds, the original failed_retry row is untouched (the flip rolled back), and exactly one row is in flight and
  -- it is not the original. It does not show the dedup returning a twin another session committed: that window is reasoned.
  -- RED-UNDER: replace the handler's fall-through (v_job := NULL) with a RETURN NULL in migration 20261221120000. The
  --            disconnect then commits with no recompute queued and no error.
  -- RED-UNDER-M: {"arm": "KR-RACE-INFLIGHT-ALLOC", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "      v_job := NULL;\n    END;\n", "replace": "      RETURN NULL;\n    END;\n", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'raceinflightalloc');
  j_1 := pg_temp.kr_job(u_a, 'failed_retry', 2, now() + interval '10 minutes');
  CREATE SEQUENCE public._kr_twin_shots;
  CREATE FUNCTION public._kr_twin_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
    IF OLD.status = 'failed_retry' AND NEW.status = 'pending' AND nextval('public._kr_twin_shots') = 1 THEN
      INSERT INTO public.compute_jobs (allocator_id, api_key_id, kind, status)
      VALUES (OLD.allocator_id, OLD.api_key_id, OLD.kind, 'pending');
    END IF;
    RETURN NEW;
  END $f$;
  CREATE TRIGGER _kr_twin_trg BEFORE UPDATE ON public.compute_jobs
    FOR EACH ROW EXECUTE FUNCTION public._kr_twin_trg();
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  DROP TRIGGER _kr_twin_trg ON public.compute_jobs;
  DROP FUNCTION public._kr_twin_trg();
  SELECT last_value, is_called INTO v_last, v_called FROM public._kr_twin_shots;
  DROP SEQUENCE public._kr_twin_shots;
  v_n := pg_temp.kr_inflight(u_a);
  SELECT count(*) INTO v_n2 FROM public.compute_jobs WHERE allocator_id = u_a;
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true' OR v_disc IS NULL
     OR v_n <> 1 OR v_n2 <> 2 OR v_last IS DISTINCT FROM 1 OR NOT COALESCE(v_called, false)
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs WHERE id = j_1 AND status = 'failed_retry') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RACE-INFLIGHT-ALLOC): a disconnect whose failed_retry flip lost to an in-flight twin did not fall through to the enqueue (answer %, disconnected_at %, expected set; in-flight compose rows %, expected 1; compose rows %, expected 2: the untouched failed_retry row % and one fresh pending row; trigger shots %, expected 1).', v_res, v_disc, v_n, v_n2, j_1, v_last;
  END IF;

  -- ===== ARM KR-RACE-OTHER-UNIQUE - a unique violation that is not the in-flight index is NOT swallowed =====
  -- The handler used to catch ANY unique_violation of the flip. A trigger that raises 23505 naming another constraint
  -- stands in for one (another index, a future trigger). The helper must re-raise it: the disconnect fails with 23505,
  -- the key stays connected and the failed_retry row is untouched, instead of committing the action with no recompute.
  -- RED-UNDER: remove the handler's re-raise in migration 20261221120000 (the narrowing then falls through for every
  --            unique violation). The disconnect then succeeds and queues a recompute it should have refused to hide.
  -- RED-UNDER-M: {"arm": "KR-RACE-OTHER-UNIQUE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "        RAISE;\n      END IF;\n      v_job := NULL;", "replace": "        NULL;\n      END IF;\n      v_job := NULL;", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'raceotherunique');
  j_1 := pg_temp.kr_job(u_a, 'failed_retry', 2, now() + interval '10 minutes');
  CREATE FUNCTION public._kr_uniq_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
    IF OLD.status = 'failed_retry' AND NEW.status = 'pending' THEN
      RAISE EXCEPTION 'key lifecycle test: another unique index'
        USING ERRCODE = 'unique_violation', CONSTRAINT = 'kr_some_other_unique';
    END IF;
    RETURN NEW;
  END $f$;
  CREATE TRIGGER _kr_uniq_trg BEFORE UPDATE ON public.compute_jobs
    FOR EACH ROW EXECUTE FUNCTION public._kr_uniq_trg();
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  DROP TRIGGER _kr_uniq_trg ON public.compute_jobs;
  DROP FUNCTION public._kr_uniq_trg();
  SELECT count(*) INTO v_n2 FROM public.compute_jobs WHERE allocator_id = u_a;
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '23505' OR v_disc IS NOT NULL OR v_n2 <> 1
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs WHERE id = j_1 AND status = 'failed_retry') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RACE-OTHER-UNIQUE): a unique violation naming a constraint other than the in-flight index was swallowed instead of re-raised (answer %, expected SQLSTATE 23505; disconnected_at %, expected NULL; compose rows %, expected 1: the untouched failed_retry row %).', v_res, v_disc, v_n2, j_1;
  END IF;

  -- ===== ARM KR-INCLUDE-ARG - the history choice is stored by the same statement that departs the key
  -- 'include' is stored with the departure; NULL leaves a stored value alone.
  -- RED-UNDER: drop p_history_inclusion from the UPDATE's COALESCE in migration 20261221120000. The
  --            choice made in the removal dialog is then silently discarded.
  -- RED-UNDER-M: {"arm":"KR-INCLUDE-ARG","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  -- DISCONNECT-UPDATE: the departure and the history choice are one statement.\n  UPDATE public.api_keys\n    SET disconnected_at = now(),\n        history_inclusion = COALESCE(p_history_inclusion, history_inclusion)","replace":"  -- DISCONNECT-UPDATE: the departure and the history choice are one statement.\n  UPDATE public.api_keys\n    SET disconnected_at = now(),\n        history_inclusion = history_inclusion","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'include');
  k_b := pg_temp.kr_key(u_a, 'includekeep');
  UPDATE public.api_keys SET history_inclusion = 'exclude' WHERE id = k_b;
  v_res := pg_temp.kr_disconnect(u_a, k_a, 'include', false);
  v_ok := (v_res ->> 'sqlstate') IS NULL AND (v_res ->> 'ret') = 'true';
  SELECT history_inclusion INTO v_str FROM public.api_keys WHERE id = k_a;
  v_res := pg_temp.kr_disconnect(u_a, k_b, NULL, false);
  SELECT history_inclusion INTO v_str2 FROM public.api_keys WHERE id = k_b;
  IF NOT v_ok OR v_str IS DISTINCT FROM 'include' OR v_res ->> 'sqlstate' IS NOT NULL
     OR v_str2 IS DISTINCT FROM 'exclude' THEN
    RAISE EXCEPTION 'TEST FAILED (KR-INCLUDE-ARG): the history choice was not stored with the departure or NULL did not leave it alone (first call ok %, stored % expected include; second call %, stored % expected exclude).', v_ok, v_str, v_res, v_str2;
  END IF;

  -- ===== ARM KR-INCLUDE-BOGUS - any other value raises 22023 before anything is written ===========
  -- RED-UNDER: disable the RPC's value validation (IF FALSE) in migration 20261221120000. The value then
  --            reaches the column's CHECK and the caller sees 23514 instead of the named refusal.
  -- RED-UNDER-M: {"arm":"KR-INCLUDE-BOGUS","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  IF p_history_inclusion IS NOT NULL AND p_history_inclusion NOT IN ('include', 'exclude') THEN","replace":"  IF FALSE THEN","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'bogus');
  v_res := pg_temp.kr_disconnect(u_a, k_a, 'bogus', false);
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  v_n := pg_temp.kr_nonterminal(u_a);
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '22023' OR v_res ->> 'msg' IS DISTINCT FROM 'HISTORY_INCLUSION_INVALID'
     OR v_disc IS NOT NULL OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR-INCLUDE-BOGUS): an invalid p_history_inclusion was not refused with 22023 HISTORY_INCLUSION_INVALID with the key left live and nothing queued (answer %, disconnected_at %, expected NULL; compose rows %, expected 0).', v_res, v_disc, v_n;
  END IF;

  -- ===== ARM KR-IDEMPOTENT - a second disconnect returns false and enqueues nothing ===============
  -- The first call departs the key and queues a compose; that compose is then marked done, so a second
  -- enqueue would be visible as a new in-flight row. The second call carries a different history choice,
  -- which must not be applied either.
  -- RED-UNDER: move the enqueue ahead of the idempotent return in migration 20261221120000. A repeated
  --            disconnect then queues a compose although nothing changed.
  -- RED-UNDER-M: {"arm":"KR-IDEMPOTENT","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  -- Idempotent: if already disconnected, NO-OP. Nothing is enqueued.\n  IF v_already_disc IS NOT NULL THEN\n    RETURN false;","replace":"  IF v_already_disc IS NOT NULL THEN\n    PERFORM public._enqueue_lifecycle_recompute('derive_allocator_equity', v_uid);\n    RETURN false;","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'idempotent');
  v_res := pg_temp.kr_disconnect(u_a, k_a, 'include', false);
  v_ok := (v_res ->> 'sqlstate') IS NULL AND (v_res ->> 'ret') = 'true';
  SELECT disconnected_at, history_inclusion INTO v_ts, v_str FROM public.api_keys WHERE id = k_a;
  UPDATE public.compute_jobs SET status = 'done'
   WHERE allocator_id = u_a AND kind = 'derive_allocator_equity' AND status = 'pending';
  v_res := pg_temp.kr_disconnect(u_a, k_a, 'exclude', false);
  SELECT disconnected_at, history_inclusion INTO v_ts2, v_str2 FROM public.api_keys WHERE id = k_a;
  v_n := pg_temp.kr_inflight(u_a);
  IF NOT v_ok OR v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'false'
     OR v_ts2 IS DISTINCT FROM v_ts OR v_str2 IS DISTINCT FROM v_str OR v_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR-IDEMPOTENT): a second disconnect of an already-departed key did not return false with nothing changed and nothing queued (first call ok %, second answer %, disconnected_at % then %, history % then %, in-flight rows %, expected 0).', v_ok, v_res, v_ts, v_ts2, v_str, v_str2, v_n;
  END IF;

  -- ===== ARM KR-OWNER - only the key's owner may disconnect it ====================================
  -- User B calls on user A's key and gets 42501 with nothing written or queued; a call with no signed-in
  -- caller gets 42501 too.
  -- RED-UNDER: relax the ownership predicate (drop the v_owner <> v_uid leg) in migration
  --            20261221120000. B's call then departs A's key.
  -- RED-UNDER-M: {"arm":"KR-OWNER","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  IF v_owner IS NULL OR v_owner <> v_uid THEN\n    RAISE EXCEPTION 'disconnect_allocator_api_key: caller","replace":"  IF v_owner IS NULL THEN\n    RAISE EXCEPTION 'disconnect_allocator_api_key: caller","occurrences":1}]}
  u_a := pg_temp.kr_user();
  u_b := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'owner');
  v_res := pg_temp.kr_disconnect(u_b, k_a, NULL, false);
  v_res2 := pg_temp.kr_disconnect(NULL, k_a, NULL, false);
  SELECT disconnected_at INTO v_disc FROM public.api_keys WHERE id = k_a;
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id IN (u_a, u_b);
  IF v_res ->> 'sqlstate' IS DISTINCT FROM '42501' OR v_res2 ->> 'sqlstate' IS DISTINCT FROM '42501'
     OR v_disc IS NOT NULL OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR-OWNER): a caller who does not own the key, or no caller, was not refused 42501 with nothing written (other user''s answer %, no-caller answer %, disconnected_at %, expected NULL; compose rows %, expected 0).', v_res, v_res2, v_disc, v_jobs;
  END IF;

  -- ===== ARM KR-RECONNECT - a reconnect stamps its time and enqueues the KEY's derive in its own transaction
  -- Phase 294 plan 04 (KEY-01). A disconnected live-credential key is reconnected. The RPC returns true,
  -- disconnected_at is NULL, reconnected_at is set, and exactly one in-flight derive_broker_dailies row exists
  -- for THIS key (api_key_id set, allocator_id NULL) created at reconnected_at (both are the transaction's
  -- now()). No derive_allocator_equity row is created by the call: the key-mode derive's epilogue enqueues the
  -- compose on every exit, and a compose queued here would run first and count the key as live on stale inputs.
  -- RED-UNDER: remove the reconnect body's enqueue (the PERFORM of _enqueue_lifecycle_recompute) in migration
  --            20261221120000. The key is back and nothing recomputes its history until the nightly run.
  -- RED-UNDER-M: {"arm":"KR-RECONNECT","apply":[{"kind":"edit","file":"supabase/migrations/20261221120000_key_lifecycle_tombstone.sql","find":"  PERFORM public._enqueue_lifecycle_recompute('derive_broker_dailies', p_api_key_id);\n","replace":"","occurrences":1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'reconnect');
  UPDATE public.api_keys SET disconnected_at = now() - interval '1 hour' WHERE id = k_a;
  v_res := pg_temp.kr_reconnect(u_a, k_a);
  SELECT disconnected_at, reconnected_at INTO v_disc, v_rec FROM public.api_keys WHERE id = k_a;
  v_n := pg_temp.kr_key_inflight(k_a);
  SELECT count(*) INTO v_n2 FROM public.compute_jobs WHERE api_key_id = k_a AND allocator_id IS NULL;
  SELECT cj.created_at INTO v_created
    FROM public.compute_jobs cj
   WHERE cj.api_key_id = k_a AND cj.allocator_id IS NULL AND cj.kind = 'derive_broker_dailies'
     AND cj.status IN ('pending', 'running', 'done_pending_children')
   LIMIT 1;
  SELECT count(*) INTO v_jobs FROM public.compute_jobs WHERE allocator_id = u_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true'
     OR v_disc IS NOT NULL OR v_rec IS NULL OR v_n <> 1 OR v_n2 <> 1
     OR v_created IS DISTINCT FROM v_rec OR v_jobs <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RECONNECT): a reconnect did not leave the key connected with reconnected_at set and exactly one in-flight derive_broker_dailies row for it, created at reconnected_at, and no compose (answer %, disconnected_at %, expected NULL; reconnected_at %; in-flight key rows %, expected 1; key rows with no allocator %, expected 1; job created_at %; allocator compose rows %, expected 0).', v_res, v_disc, v_rec, v_n, v_n2, v_created, v_jobs;
  END IF;

  -- ===== ARM FN-STATUS-SHAPE - the status read returns exactly five columns =========================
  -- (kind, api_key_id, status, created_at, updated_at): no last_error, no metadata, no job id. Error text can carry
  -- exchange and infrastructure detail the pending note never needs.
  -- RED-UNDER: LAYERED twin, two edits of migration 20261221120000: add a last_error column to the RETURNS
  --            TABLE AND to the migration's own verify string (the verify block asserts the result shape,
  --            so editing the function alone would abort the apply before the gate ran).
  -- RED-UNDER-M: {"arm": "FN-STATUS-SHAPE", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "RETURNS TABLE(kind text, api_key_id uuid, status text, created_at timestamptz, updated_at timestamptz)", "replace": "RETURNS TABLE(kind text, api_key_id uuid, status text, created_at timestamptz, updated_at timestamptz, last_error text)", "occurrences": 1}, {"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "'TABLE(kind text, api_key_id uuid, status text, created_at timestamp with time zone, updated_at timestamp with time zone)'", "replace": "'TABLE(kind text, api_key_id uuid, status text, created_at timestamp with time zone, updated_at timestamp with time zone, last_error text)'", "occurrences": 1}]}
  v_st_oid := to_regprocedure('public.get_allocator_recompute_state()');
  IF v_st_oid IS NULL OR pg_get_function_result(v_st_oid) IS DISTINCT FROM 'TABLE(kind text, api_key_id uuid, status text, created_at timestamp with time zone, updated_at timestamp with time zone)' THEN
    RAISE EXCEPTION 'TEST FAILED (FN-STATUS-SHAPE): public.get_allocator_recompute_state is missing or returns "%", expected TABLE(kind text, api_key_id uuid, status text, created_at timestamp with time zone, updated_at timestamp with time zone). A sixth column such as last_error would hand a browser the error text of a compute job.', CASE WHEN v_st_oid IS NULL THEN NULL ELSE pg_get_function_result(v_st_oid) END;
  END IF;

  -- ===== ARM FN-STATUS-SECDEF - the read runs as its owner ======================================
  -- compute_jobs is deny-all to the browser roles; run as the caller the read would answer nothing.
  -- RED-UNDER: ALTER FUNCTION public.get_allocator_recompute_state() SECURITY INVOKER on the live database
  --            (a post-apply `sql` step: the migration's verify block asserts SECURITY DEFINER).
  -- RED-UNDER-M: {"arm": "FN-STATUS-SECDEF", "apply": [{"kind": "sql", "stmt": "ALTER FUNCTION public.get_allocator_recompute_state() SECURITY INVOKER"}]}
  SELECT p.prosecdef INTO v_secdef FROM pg_proc p WHERE p.oid = v_st_oid;
  IF NOT COALESCE(v_secdef, false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-STATUS-SECDEF): public.get_allocator_recompute_state is not SECURITY DEFINER. compute_jobs is deny-all to the browser roles, so run as its caller the read would answer an empty set for every owner.';
  END IF;

  -- ===== ARM FN-STATUS-STABLE - the read is STABLE ==============================================
  -- RED-UNDER: ALTER FUNCTION public.get_allocator_recompute_state() VOLATILE on the live database (a `sql`
  --            step, for the same reason as FN-STATUS-SECDEF).
  -- RED-UNDER-M: {"arm": "FN-STATUS-STABLE", "apply": [{"kind": "sql", "stmt": "ALTER FUNCTION public.get_allocator_recompute_state() VOLATILE"}]}
  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = v_st_oid) IS DISTINCT FROM 's' THEN
    RAISE EXCEPTION 'TEST FAILED (FN-STATUS-STABLE): public.get_allocator_recompute_state is not STABLE. It only reads, and a volatile read cannot be inlined or cached within a statement.';
  END IF;

  -- ===== ARM FN-STATUS-PATH - the SECURITY DEFINER search_path is pinned ========================
  -- RED-UNDER: ALTER FUNCTION public.get_allocator_recompute_state() RESET search_path on the live database.
  -- RED-UNDER-M: {"arm": "FN-STATUS-PATH", "apply": [{"kind": "sql", "stmt": "ALTER FUNCTION public.get_allocator_recompute_state() RESET search_path"}]}
  SELECT p.proconfig INTO v_config FROM pg_proc p WHERE p.oid = v_st_oid;
  IF NOT COALESCE('search_path=public, pg_catalog' = ANY (v_config), false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-STATUS-PATH): public.get_allocator_recompute_state is missing SET search_path = public, pg_catalog (config=%). A SECURITY DEFINER body with a mutable search_path can be hijacked by an object a caller plants in a schema it controls.', v_config;
  END IF;

  -- ===== ARM ACL-STATUS-PUBLIC - PUBLIC holds no EXECUTE on the status read ====================
  -- RED-UNDER: GRANT EXECUTE on the read TO PUBLIC on the live database (a post-apply `sql` step).
  -- RED-UNDER-M: {"arm": "ACL-STATUS-PUBLIC", "apply": [{"kind": "sql", "stmt": "GRANT EXECUTE ON FUNCTION public.get_allocator_recompute_state() TO PUBLIC"}]}
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_st_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-STATUS-PUBLIC): PUBLIC holds EXECUTE on public.get_allocator_recompute_state. A grant to PUBLIC reaches every role, anonymous visitors included.';
  END IF;

  -- ===== ARM ACL-STATUS-ANON - anon holds no EXECUTE (read by catalogue, never by a refused call) =====
  -- RED-UNDER: GRANT EXECUTE on the read TO anon on the live database. ACL-STATUS-PUBLIC stays green.
  -- RED-UNDER-M: {"arm": "ACL-STATUS-ANON", "apply": [{"kind": "sql", "stmt": "GRANT EXECUTE ON FUNCTION public.get_allocator_recompute_state() TO anon"}]}
  IF has_function_privilege('anon', v_st_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-STATUS-ANON): anon holds EXECUTE on public.get_allocator_recompute_state. Supabase default privileges grant EXECUTE on every new function to anon directly, so the migration must revoke it.';
  END IF;

  -- ===== ARM ACL-STATUS-AUTH - authenticated holds EXECUTE ======================================
  -- RED-UNDER: REVOKE EXECUTE on the read FROM authenticated on the live database. The pending note would
  --            read nothing for every signed-in owner.
  -- RED-UNDER-M: {"arm": "ACL-STATUS-AUTH", "apply": [{"kind": "sql", "stmt": "REVOKE EXECUTE ON FUNCTION public.get_allocator_recompute_state() FROM authenticated"}]}
  IF NOT has_function_privilege('authenticated', v_st_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-STATUS-AUTH): authenticated lacks EXECUTE on public.get_allocator_recompute_state. Every signed-in owner reads the pending note through it.';
  END IF;

  -- ===== ARM KR-STATUS-OWNER - the read answers its caller and nobody else ======================
  -- Two allocators, each with a compose job and a reconnected key with a derive job; user A also holds a key
  -- that was never reconnected and has a job. Under A's claims the read returns exactly A's two rows (the
  -- compose, and the reconnected key's derive); a session whose claims carry no sub gets an empty set and no
  -- error. B's compose is NEWER than A's, so a read that lost its allocator filter would return B's instead.
  -- RED-UNDER: drop the auth.uid() filter from part (a) of the read in migration 20261221120000.
  -- RED-UNDER-M: {"arm": "KR-STATUS-OWNER", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "    WHERE cj.allocator_id = v_uid\n      AND cj.kind = 'derive_allocator_equity'\n    ORDER BY", "replace": "    WHERE cj.kind = 'derive_allocator_equity'\n    ORDER BY", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  u_b := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'statusowner');
  k_c := pg_temp.kr_key(u_a, 'statusnever');
  k_b := pg_temp.kr_key(u_b, 'statusother');
  UPDATE public.api_keys SET reconnected_at = now() - interval '30 minutes' WHERE id IN (k_a, k_b);
  v_ts := now() - interval '3 hours';
  v_ts2 := now() - interval '2 hours';
  j_1 := pg_temp.kr_job_at(u_a, 'pending', v_ts);
  j_b := pg_temp.kr_job_at(u_b, 'pending', now() - interval '1 hour');
  j_2 := pg_temp.kr_keyjob(k_a, 'running', 1, now(), v_ts2);
  j_3 := pg_temp.kr_keyjob(k_c, 'pending', 0, now(), now() - interval '20 minutes');
  PERFORM pg_temp.kr_keyjob(k_b, 'pending', 0, now(), now() - interval '10 minutes');
  v_res := pg_temp.kr_state(u_a);
  v_res2 := pg_temp.kr_state(NULL);
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR (v_res -> 'rows') IS DISTINCT FROM jsonb_build_array(
          jsonb_build_object('kind', 'derive_allocator_equity', 'api_key_id', NULL::uuid,
                             'status', 'pending', 'created_at', v_ts, 'updated_at', v_ts),
          jsonb_build_object('kind', 'derive_broker_dailies', 'api_key_id', k_a,
                             'status', 'running', 'created_at', v_ts2, 'updated_at', v_ts2))
     OR v_res2 ->> 'sqlstate' IS NOT NULL OR (v_res2 -> 'rows') IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (KR-STATUS-OWNER): the status read did not return exactly the caller''s own compose and the derive of the caller''s reconnected key, or answered a session with no sub claim with something other than an empty set (caller''s answer %, expected the pending compose created % and the running derive of key % created %; no-sub answer %, expected an empty array). Another tenant''s job state must never reach a browser.', v_res, v_ts, k_a, v_ts2, v_res2;
  END IF;

  -- ===== ARM KR-STATUS-COLUMNS - no error text, no metadata, no job id reaches the caller =======
  -- The caller's compose failed with an error text and carries metadata; neither value may appear anywhere
  -- in the answer, and every row carries exactly the five columns.
  -- RED-UNDER: make the status column read COALESCE(cj.last_error, cj.status) in part (a) of the read in
  --            migration 20261221120000: the column count and types stay the same, so FN-STATUS-SHAPE stays
  --            green, and the error text leaks through the status column.
  -- RED-UNDER-M: {"arm": "KR-STATUS-COLUMNS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  (SELECT cj.kind, cj.api_key_id, cj.status, cj.created_at, cj.updated_at\n     FROM public.compute_jobs cj\n    WHERE cj.allocator_id = v_uid", "replace": "  (SELECT cj.kind, cj.api_key_id, COALESCE(cj.last_error, cj.status), cj.created_at, cj.updated_at\n     FROM public.compute_jobs cj\n    WHERE cj.allocator_id = v_uid", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'statuscols');
  UPDATE public.api_keys SET reconnected_at = now() - interval '30 minutes' WHERE id = k_a;
  j_1 := pg_temp.kr_job_at(u_a, 'failed_final', now() - interval '2 hours');
  UPDATE public.compute_jobs
     SET last_error = 'SECRET-ERROR-TEXT-7731', metadata = '{"leak":"SECRET-METADATA-7731"}'::jsonb
   WHERE id = j_1;
  j_2 := pg_temp.kr_keyjob(k_a, 'failed_final', 3, now(), now() - interval '1 hour');
  UPDATE public.compute_jobs SET last_error = 'SECRET-KEY-ERROR-7731' WHERE id = j_2;
  v_res := pg_temp.kr_state(u_a);
  SELECT count(*) INTO v_n
    FROM jsonb_array_elements(v_res -> 'rows') e
   WHERE (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e) k)
         IS DISTINCT FROM ARRAY['api_key_id', 'created_at', 'kind', 'status', 'updated_at'];
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 2 OR v_n <> 0
     OR (v_res::text) LIKE '%SECRET-%' OR (v_res::text) LIKE '%' || j_1::text || '%' OR (v_res::text) LIKE '%' || j_2::text || '%' THEN
    RAISE EXCEPTION 'TEST FAILED (KR-STATUS-COLUMNS): the status read leaked an error text, metadata or a job id, or a row carries more than the five columns (answer %, rows with another column set %, expected 0).', v_res, v_n;
  END IF;

  -- ===== ARM KR-STATUS-NEWEST - with no job in flight, the newest job of each target is returned =====
  -- The compose has two TERMINAL jobs, an older failed_final and a newer done; the reconnected key has an older
  -- failed_final and a newer done derive too. Nothing is in flight, so the read falls back to the job last written
  -- (updated_at, seeded equal to created_at here) and returns the newer of each. (An in-flight job outranks a newer terminal
  -- one: KR-STATUS-INFLIGHT. A reused job that has just ended outranks a newer terminal one: KR-STATUS-FINISHED.)
  -- RED-UNDER: reverse the compose ordering by updated_at in part (a) of the read in migration 20261221120000 (ASC).
  -- RED-UNDER-M: {"arm": "KR-STATUS-NEWEST", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "    ORDER BY (cj.status IN ('pending', 'running', 'done_pending_children')) DESC, cj.updated_at DESC, cj.id DESC\n    LIMIT 1)\n  UNION ALL", "replace": "    ORDER BY (cj.status IN ('pending', 'running', 'done_pending_children')) DESC, cj.updated_at ASC, cj.id ASC\n    LIMIT 1)\n  UNION ALL", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'statusnewest');
  UPDATE public.api_keys SET reconnected_at = now() - interval '30 minutes' WHERE id = k_a;
  v_ts := now() - interval '1 hour';
  v_ts2 := now() - interval '2 hours';
  PERFORM pg_temp.kr_job_at(u_a, 'failed_final', now() - interval '5 hours');
  PERFORM pg_temp.kr_job_at(u_a, 'done', v_ts);
  PERFORM pg_temp.kr_keyjob(k_a, 'failed_final', 3, now(), now() - interval '4 hours');
  PERFORM pg_temp.kr_keyjob(k_a, 'done', 1, now(), v_ts2);
  v_res := pg_temp.kr_state(u_a);
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR (v_res -> 'rows') IS DISTINCT FROM jsonb_build_array(
          jsonb_build_object('kind', 'derive_allocator_equity', 'api_key_id', NULL::uuid,
                             'status', 'done', 'created_at', v_ts, 'updated_at', v_ts),
          jsonb_build_object('kind', 'derive_broker_dailies', 'api_key_id', k_a,
                             'status', 'done', 'created_at', v_ts2, 'updated_at', v_ts2)) THEN
    RAISE EXCEPTION 'TEST FAILED (KR-STATUS-NEWEST): the status read did not return only the newer compose (done, created %) and the newer derive of the reconnected key (done, created %) when nothing is in flight (answer %).', v_ts, v_ts2, v_res;
  END IF;

  -- ===== ARM KR-STATUS-INFLIGHT - a job in flight outranks a newer terminal job of the same target ======
  -- (PR1 review WR-03.) A lifecycle change folds into the in-flight job and reuses a failed_retry one, and both keep
  -- their old created_at, so the job that carries the change can be OLDER than a terminal job the nightly enqueue
  -- inserted beside it. The compose has a pending job created five hours ago and a failed_final created one hour ago;
  -- the reconnected key has a running derive created four hours ago and a failed_final created one hour ago. The read
  -- returns the pending and the running one, never the newer failed row that would hide them.
  -- RED-UNDER: drop the in-flight term from both ORDER BY clauses of the read in migration 20261221120000, which
  --            leaves the newest-by-updated_at rule: the newer failed_final of each target is returned.
  -- RED-UNDER-M: {"arm": "KR-STATUS-INFLIGHT", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "    ORDER BY (cj.status IN ('pending', 'running', 'done_pending_children')) DESC, cj.updated_at DESC, cj.id DESC\n    LIMIT 1)\n  UNION ALL", "replace": "    ORDER BY cj.updated_at DESC, cj.id DESC\n    LIMIT 1)\n  UNION ALL", "occurrences": 1}, {"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "             ORDER BY (kj.status IN ('pending', 'running', 'done_pending_children')) DESC, kj.updated_at DESC, kj.id DESC\n", "replace": "             ORDER BY kj.updated_at DESC, kj.id DESC\n", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'statusinflight');
  UPDATE public.api_keys SET reconnected_at = now() - interval '30 minutes' WHERE id = k_a;
  v_ts := now() - interval '5 hours';
  v_ts2 := now() - interval '4 hours';
  PERFORM pg_temp.kr_job_at(u_a, 'pending', v_ts);
  PERFORM pg_temp.kr_job_at(u_a, 'failed_final', now() - interval '1 hour');
  PERFORM pg_temp.kr_keyjob(k_a, 'running', 1, now(), v_ts2);
  PERFORM pg_temp.kr_keyjob(k_a, 'failed_final', 3, now(), now() - interval '1 hour');
  v_res := pg_temp.kr_state(u_a);
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR (v_res -> 'rows') IS DISTINCT FROM jsonb_build_array(
          jsonb_build_object('kind', 'derive_allocator_equity', 'api_key_id', NULL::uuid,
                             'status', 'pending', 'created_at', v_ts, 'updated_at', v_ts),
          jsonb_build_object('kind', 'derive_broker_dailies', 'api_key_id', k_a,
                             'status', 'running', 'created_at', v_ts2, 'updated_at', v_ts2)) THEN
    RAISE EXCEPTION 'TEST FAILED (KR-STATUS-INFLIGHT): the status read did not return the in-flight compose (pending, created %) and the in-flight derive of the reconnected key (running, created %) ahead of their newer failed jobs (answer %). A newer terminal row must never hide the job that carries the change.', v_ts, v_ts2, v_res;
  END IF;

  -- ===== ARM KR-RECONNECT-FOLD - a reconnect folds into the key's queue like the other RPCs ======
  -- A SOLE failed_retry derive_broker_dailies row for the key is promoted to pending by the reconnect (same
  -- id, attempts untouched, claim columns NULL, no twin row). With a pending row already present the
  -- reconnect reuses it: one non-terminal row, the same id.
  -- RED-UNDER: make the helper's key-scope failed_retry lookup find nothing (AND FALSE) in migration
  --            20261221120000. The reconnect then queues a pending twin beside the failed_retry row.
  -- RED-UNDER-M: {"arm": "KR-RECONNECT-FOLD", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "     WHERE cj.api_key_id = p_target\n       AND cj.kind = p_kind\n       AND cj.status = 'failed_retry'", "replace": "     WHERE cj.api_key_id = p_target\n       AND cj.kind = p_kind\n       AND FALSE", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'foldretry');
  k_b := pg_temp.kr_key(u_a, 'foldpending');
  UPDATE public.api_keys SET disconnected_at = now() - interval '1 hour' WHERE id IN (k_a, k_b);
  j_1 := pg_temp.kr_keyjob(k_a, 'failed_retry', 2, now() + interval '10 minutes', now() - interval '3 hours');
  j_2 := pg_temp.kr_keyjob(k_b, 'pending', 0, now(), now() - interval '1 hour');
  v_res := pg_temp.kr_reconnect(u_a, k_a);
  v_res2 := pg_temp.kr_reconnect(u_a, k_b);
  SELECT count(*) INTO v_n FROM public.compute_jobs
   WHERE api_key_id = k_a AND kind = 'derive_broker_dailies'
     AND status IN ('pending', 'running', 'done_pending_children', 'failed_retry');
  SELECT count(*) INTO v_n2 FROM public.compute_jobs WHERE api_key_id = k_b AND kind = 'derive_broker_dailies';
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true'
     OR v_res2 ->> 'sqlstate' IS NOT NULL OR (v_res2 ->> 'ret') IS DISTINCT FROM 'true'
     OR v_n <> 1 OR v_n2 <> 1
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs
                     WHERE id = j_1 AND status = 'pending' AND next_attempt_at <= now()
                       AND claimed_at IS NULL AND claimed_by IS NULL AND claim_token IS NULL
                       AND attempts = 2)
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs WHERE id = j_2 AND status = 'pending') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RECONNECT-FOLD): a reconnect did not fold into the key''s queue (answers % and %; non-terminal rows beside the sole failed_retry row %, expected exactly 1: the original row %, back to pending and due now with the claim columns NULL and attempts still 2; rows beside the pending row %, expected 1: the original row %).', v_res, v_res2, v_n, j_1, v_n2, j_2;
  END IF;

  -- ===== ARM KR-STATUS-UPDATED - a reused job reports WHEN it was last touched, not only when it was queued ====
  -- (PR1 review WR-03.) A sole failed_retry compose, queued six hours ago and untouched since (the seed sets updated_at
  -- equal to created_at; the touch trigger would overwrite a later UPDATE of it), is reused by a disconnect, and a sole
  -- failed_retry derive of a key, queued four hours ago and untouched since, is reused by that key's reconnect. The helper flips each in place, so created_at stays old, but the touch trigger moves
  -- updated_at to the commit's time. The read returns both rows pending, with the OLD created_at and the NEW
  -- updated_at: that moved column is what lets the pending note tell a job that carries the change from one that
  -- predates it. (The seeds elsewhere in this file set updated_at equal to created_at, so no other arm can see the column.)
  -- It runs AFTER KR-RECONNECT-FOLD because it reconnects a key whose derive is reused: earlier, its failure would pre-empt
  -- that arm's twin.
  -- RED-UNDER: return created_at in the updated_at slot of part (a) of the read in migration 20261221120000. The
  --            compose row then reads as untouched since it was queued.
  -- RED-UNDER-M: {"arm": "KR-STATUS-UPDATED", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "  (SELECT cj.kind, cj.api_key_id, cj.status, cj.created_at, cj.updated_at\n     FROM public.compute_jobs cj\n    WHERE cj.allocator_id = v_uid", "replace": "  (SELECT cj.kind, cj.api_key_id, cj.status, cj.created_at, cj.created_at\n     FROM public.compute_jobs cj\n    WHERE cj.allocator_id = v_uid", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'updatedcompose');
  k_b := pg_temp.kr_key(u_a, 'updatedderive');
  UPDATE public.api_keys SET disconnected_at = now() - interval '1 hour' WHERE id = k_b;
  v_ts := now() - interval '6 hours';
  v_ts2 := now() - interval '4 hours';
  j_1 := pg_temp.kr_job_at(u_a, 'failed_retry', v_ts);
  j_2 := pg_temp.kr_keyjob(k_b, 'failed_retry', 2, now() + interval '10 minutes', v_ts2);
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  v_res2 := pg_temp.kr_reconnect(u_a, k_b);
  v_rows := pg_temp.kr_state(u_a);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL
     OR v_rows ->> 'sqlstate' IS NOT NULL
     OR (v_rows -> 'rows') IS DISTINCT FROM jsonb_build_array(
          jsonb_build_object('kind', 'derive_allocator_equity', 'api_key_id', NULL::uuid,
                             'status', 'pending', 'created_at', v_ts, 'updated_at', now()),
          jsonb_build_object('kind', 'derive_broker_dailies', 'api_key_id', k_b,
                             'status', 'pending', 'created_at', v_ts2, 'updated_at', now())) THEN
    RAISE EXCEPTION 'TEST FAILED (KR-STATUS-UPDATED): the status read did not report the reused compose and the reused key derive as pending with their OLD created_at (% and %) and a NEW updated_at (the commit time %) (disconnect answer %, reconnect answer %, read %). created_at alone cannot say whether a reused job carries the change.', v_ts, v_ts2, now(), v_res, v_res2, v_rows;
  END IF;

  -- ===== ARM KR-STATUS-FINISHED - a reused job that has just ended is not hidden behind a newer terminal job ======
  -- (PR1 review round 2, R2-02.) The compose has an old failed_retry job A (queued five hours ago) and a newer done job B
  -- (queued two hours ago, last written then), and a key's derive has the same pair. The disconnect reuses A and the reconnect
  -- reuses the key's A, so each carries the change with its OLD created_at. Then each ends: both are marked failed_final, which
  -- moves updated_at to the commit's time. Nothing is in flight, so the read falls back to the job last written and must return
  -- A (failed_final, created long ago, updated now), never B, whose updated_at predates the change. A created_at fallback would
  -- return B and hide both the failure and, had A finished done, the completion.
  -- It runs AFTER KR-STATUS-UPDATED and before KR-RACE-INFLIGHT-KEY because it reconnects a key whose derive is reused.
  -- RED-UNDER: order the fallback of both halves of the read by created_at in migration 20261221120000 (the in-flight term
  --            stays): the newer terminal row B of each target is returned.
  -- RED-UNDER-M: {"arm": "KR-STATUS-FINISHED", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "    ORDER BY (cj.status IN ('pending', 'running', 'done_pending_children')) DESC, cj.updated_at DESC, cj.id DESC\n    LIMIT 1)\n  UNION ALL", "replace": "    ORDER BY (cj.status IN ('pending', 'running', 'done_pending_children')) DESC, cj.created_at DESC, cj.id DESC\n    LIMIT 1)\n  UNION ALL", "occurrences": 1}, {"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "             ORDER BY (kj.status IN ('pending', 'running', 'done_pending_children')) DESC, kj.updated_at DESC, kj.id DESC\n", "replace": "             ORDER BY (kj.status IN ('pending', 'running', 'done_pending_children')) DESC, kj.created_at DESC, kj.id DESC\n", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'finishedcompose');
  k_b := pg_temp.kr_key(u_a, 'finishedderive');
  UPDATE public.api_keys SET disconnected_at = now() - interval '1 hour' WHERE id = k_b;
  v_ts := now() - interval '5 hours';
  v_ts2 := now() - interval '4 hours';
  j_1 := pg_temp.kr_job_at(u_a, 'failed_retry', v_ts);
  PERFORM pg_temp.kr_job_at(u_a, 'done', now() - interval '2 hours');
  j_2 := pg_temp.kr_keyjob(k_b, 'failed_retry', 2, now() + interval '10 minutes', v_ts2);
  PERFORM pg_temp.kr_keyjob(k_b, 'done', 1, now(), now() - interval '2 hours');
  v_res := pg_temp.kr_disconnect(u_a, k_a, NULL, false);
  v_res2 := pg_temp.kr_reconnect(u_a, k_b);
  UPDATE public.compute_jobs SET status = 'failed_final' WHERE id IN (j_1, j_2);
  v_rows := pg_temp.kr_state(u_a);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL
     OR v_rows ->> 'sqlstate' IS NOT NULL
     OR (v_rows -> 'rows') IS DISTINCT FROM jsonb_build_array(
          jsonb_build_object('kind', 'derive_allocator_equity', 'api_key_id', NULL::uuid,
                             'status', 'failed_final', 'created_at', v_ts, 'updated_at', now()),
          jsonb_build_object('kind', 'derive_broker_dailies', 'api_key_id', k_b,
                             'status', 'failed_final', 'created_at', v_ts2, 'updated_at', now())) THEN
    RAISE EXCEPTION 'TEST FAILED (KR-STATUS-FINISHED): with nothing in flight the status read did not return the reused compose and the reused key derive as failed_final with their OLD created_at (% and %) and a NEW updated_at (%), ahead of the newer done job queued beside each (disconnect answer %, reconnect answer %, read %). The job that carries the change must not be hidden behind a newer terminal row.', v_ts, v_ts2, now(), v_res, v_res2, v_rows;
  END IF;

  -- ===== ARM KR-RACE-INFLIGHT-KEY - the same fall-through for a key's derive (the api_key in-flight index) =====
  -- A key's sole failed_retry derive_broker_dailies row is flipped by the reconnect. The same trigger plays the twin; the
  -- violation is now on the api_key in-flight unique index, whose name the handler must also recognise. The reconnect
  -- succeeds, the key is back, the original row is untouched and exactly one derive of the key is in flight.
  -- It runs LAST: it calls the reconnect, so any earlier position would make it the first failure of the twins of
  -- KR-RECONNECT and KR-RECONNECT-FOLD (the runner named it ahead of both before it was moved).
  -- RED-UNDER: misspell the api_key index name in the handler's condition in migration 20261221120000. The violation is
  --            then not recognised as the in-flight race, is re-raised, and the reconnect fails with 23505.
  -- RED-UNDER-M: {"arm": "KR-RACE-INFLIGHT-KEY", "apply": [{"kind": "edit", "file": "supabase/migrations/20261221120000_key_lifecycle_tombstone.sql", "find": "AND v_con IS DISTINCT FROM 'compute_jobs_one_inflight_per_kind_api_key' THEN", "replace": "AND v_con IS DISTINCT FROM 'compute_jobs_one_inflight_per_kind_api_key_typo' THEN", "occurrences": 1}]}
  u_a := pg_temp.kr_user();
  k_a := pg_temp.kr_key(u_a, 'raceinflightkey');
  UPDATE public.api_keys SET disconnected_at = now() - interval '1 hour' WHERE id = k_a;
  j_1 := pg_temp.kr_keyjob(k_a, 'failed_retry', 2, now() + interval '10 minutes', now() - interval '3 hours');
  CREATE SEQUENCE public._kr_twin_shots;
  CREATE FUNCTION public._kr_twin_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
    IF OLD.status = 'failed_retry' AND NEW.status = 'pending' AND nextval('public._kr_twin_shots') = 1 THEN
      INSERT INTO public.compute_jobs (allocator_id, api_key_id, kind, status)
      VALUES (OLD.allocator_id, OLD.api_key_id, OLD.kind, 'pending');
    END IF;
    RETURN NEW;
  END $f$;
  CREATE TRIGGER _kr_twin_trg BEFORE UPDATE ON public.compute_jobs
    FOR EACH ROW EXECUTE FUNCTION public._kr_twin_trg();
  v_res := pg_temp.kr_reconnect(u_a, k_a);
  DROP TRIGGER _kr_twin_trg ON public.compute_jobs;
  DROP FUNCTION public._kr_twin_trg();
  SELECT last_value, is_called INTO v_last, v_called FROM public._kr_twin_shots;
  DROP SEQUENCE public._kr_twin_shots;
  v_n := pg_temp.kr_key_inflight(k_a);
  SELECT count(*) INTO v_n2 FROM public.compute_jobs WHERE api_key_id = k_a;
  SELECT disconnected_at, reconnected_at INTO v_disc, v_rec FROM public.api_keys WHERE id = k_a;
  IF v_res ->> 'sqlstate' IS NOT NULL OR (v_res ->> 'ret') IS DISTINCT FROM 'true'
     OR v_disc IS NOT NULL OR v_rec IS NULL
     OR v_n <> 1 OR v_n2 <> 2 OR v_last IS DISTINCT FROM 1 OR NOT COALESCE(v_called, false)
     OR NOT EXISTS (SELECT 1 FROM public.compute_jobs WHERE id = j_1 AND status = 'failed_retry') THEN
    RAISE EXCEPTION 'TEST FAILED (KR-RACE-INFLIGHT-KEY): a reconnect whose failed_retry derive flip lost to an in-flight twin did not fall through to the enqueue (answer %, disconnected_at %, expected NULL; reconnected_at %, expected set; in-flight derive rows %, expected 1; derive rows %, expected 2: the untouched failed_retry row % and one fresh pending row; trigger shots %, expected 1).', v_res, v_disc, v_rec, v_n, v_n2, j_1, v_last;
  END IF;

  RAISE NOTICE 'ALL 45 ARMS EXECUTED (FN-ONE-DISCONNECT, FN-ARGS-DISCONNECT, FN-SECDEF-DISCONNECT, FN-PATH-DISCONNECT, ACL-DISCONNECT-PUBLIC, ACL-DISCONNECT-ANON, ACL-DISCONNECT-AUTH, ACL-DISCONNECT-SVC, ACL-HELPER-PUBLIC, ACL-HELPER-ANON, ACL-HELPER-AUTH, ACL-HELPER-SVC, FN-PATH-HELPER, FN-LOCK-HELPER, KR-FRESH, KR-NO-TRIGGER, KR-FOLD-PENDING, KR-FOLD-RUNNING, KR-RETRY-REUSE, KR-RETRY-BESIDE-PENDING, KR-TENANT, KR-RACE-ONCE, KR-RACE-TWICE, KR-RACE-INFLIGHT-ALLOC, KR-RACE-OTHER-UNIQUE, KR-INCLUDE-ARG, KR-INCLUDE-BOGUS, KR-IDEMPOTENT, KR-OWNER, KR-RECONNECT, FN-STATUS-SHAPE, FN-STATUS-SECDEF, FN-STATUS-STABLE, FN-STATUS-PATH, ACL-STATUS-PUBLIC, ACL-STATUS-ANON, ACL-STATUS-AUTH, KR-STATUS-OWNER, KR-STATUS-COLUMNS, KR-STATUS-NEWEST, KR-STATUS-INFLIGHT, KR-RECONNECT-FOLD, KR-STATUS-UPDATED, KR-STATUS-FINISHED, KR-RACE-INFLIGHT-KEY): disconnect_allocator_api_key is one two-argument SECURITY DEFINER function with the pinned search_path and the shipped argument names (FN-ONE-DISCONNECT to FN-PATH-DISCONNECT), PUBLIC and anon hold no EXECUTE on it while authenticated and service_role do (ACL-DISCONNECT-*), no API role holds EXECUTE on the private helper and it is a definer function with the pinned search_path (ACL-HELPER-*, FN-PATH-HELPER), a disconnect by the key id alone leaves exactly one in-flight compose created in the same transaction (KR-FRESH), no trigger on api_keys enqueues (KR-NO-TRIGGER), a pending or running compose is folded into and never refused (KR-FOLD-PENDING, KR-FOLD-RUNNING), a sole failed_retry compose is promoted in place and left alone beside a pending one or another tenant''s (KR-RETRY-REUSE, KR-RETRY-BESIDE-PENDING, KR-TENANT), one lost queue race is retried and a second raises 40001 with the whole disconnect rolled back (KR-RACE-ONCE, KR-RACE-TWICE), a flip that loses to an in-flight twin falls through to the enqueue while any other unique violation is re-raised (KR-RACE-INFLIGHT-ALLOC, KR-RACE-INFLIGHT-KEY, KR-RACE-OTHER-UNIQUE), the helper keeps its row lock (FN-LOCK-HELPER), the history choice is stored with the departure and an invalid one is refused with nothing written (KR-INCLUDE-ARG, KR-INCLUDE-BOGUS), a repeated disconnect changes and queues nothing (KR-IDEMPOTENT), and only the owner may disconnect (KR-OWNER), and a reconnect stamps reconnected_at and enqueues the key''s own derive_broker_dailies in its own transaction with no compose (KR-RECONNECT), the owner-scoped status read is a five-column STABLE SECURITY DEFINER function closed to PUBLIC and anon that answers its caller only, the in-flight job per target else the newest, with no error text and an updated_at that moves when a job is reused (FN-STATUS-*, ACL-STATUS-*, KR-STATUS-*), and a reconnect folds into the key''s queue (KR-RECONNECT-FOLD).';
END $$;

ROLLBACK;
