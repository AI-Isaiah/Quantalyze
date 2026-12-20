-- Test for migration 20261220120000_read_strategy_dollar_figures.sql: the one gated batch read of a
-- strategy's four dollar-valued figures. Phase 297 DOLLARREAD, plan 02 (requirement DOLLAR-01).
--
-- WHY THIS FILE EXISTS. A signed-in user who is neither the strategy's owner nor an approved
-- allocator must not read the strategy's dollar figures (194 D-22, 194 D-12). A column grant cannot
-- tell two `authenticated` users apart, so the figures travel through one SECURITY DEFINER read,
-- public.read_strategy_dollar_figures(uuid[]), which answers a row per ADMITTED id and no row
-- otherwise. The migration's own self-check proves the posture once, at apply time. This gate
-- re-reads the posture AND the behaviour on every run, so a later migration that widens the
-- predicate, drops the owner or allocator arm, hands EXECUTE to anon or PUBLIC, or turns the
-- function into a differing answer for an unknown id goes RED here instead of shipping.
--
-- THE LOCKED CONTRACT (plan 01). public.read_strategy_dollar_figures(p_strategy_ids uuid[]),
-- to_regprocedure('public.read_strategy_dollar_figures(uuid[])'), result
-- TABLE(strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb),
-- one row per admitted id and no row otherwise.
--
-- THE RULE UNDER TEST. Admitted: the strategy's owner (any status), or an approved allocator for a
-- PUBLISHED strategy. Approved allocator = role allocator or both and (is_admin, or allocator
-- verified for role allocator, or both statuses verified for role both). There is NO organisation
-- arm: measured on PROD 2026-12-20 there are no organisations, no members and no strategy carrying
-- an organisation id (CONTEXT overrides RESEARCH Pattern 1). An admin whose role is manager is NOT
-- admitted (194 D-12). The PARITY arm (plan 03) pins the rule against a literal 54-row table that
-- plan 10 runs the TypeScript predicate against.
--
-- THE ARMS, in the order they are listed AND executed. The order is LOAD-BEARING: the mutation
-- runner reads the arm that raised FIRST, so each arm's twin must make its own arm the first to
-- raise.
--   FN-ONE, FN-SECDEF, FN-STABLE, FN-PATH, FN-SHAPE   catalogue: one overload, SECURITY DEFINER,
--             STABLE, the pinned search_path, and the five-column allow-list as the result shape.
--   ACL-PUBLIC, ACL-ANON, ACL-AUTH, ACL-SVC           EXECUTE: PUBLIC and anon hold none,
--             authenticated and service_role hold it. These run BEFORE any call: every behavioural
--             arm calls the function as `authenticated`, and a twin that removes that EXECUTE must be
--             named by ACL-AUTH before a call is made.
--   SEED      the seeded rows really hold non-null figures. Every later "no row" arm would pass on an
--             empty seed, so this arm is what gives their silence its meaning.
--   OWN-PUB, OWN-DRAFT   the owner reads all four figures of its own published and draft strategy.
--   NO-ANALYTICS   an owner strategy with NO strategy_analytics row still answers: one row, the aum set
--             and the three blobs null (the function's LEFT JOIN, not a plain JOIN).
--   ALLOC-PUB, ALLOC-DRAFT, BOTH-PUB, ADMIN-ALLOC   an approved allocator, a both account with both
--             statuses verified and an admin with role allocator read a published strategy; the
--             allocator gets nothing for another owner's unpublished strategy (draft, private, pending_review,
--             archived: every non-published status the strategies CHECK allows).
--   NO-VIEWER, NEG-MANAGER, NEG-UNAPPROVED, NEG-BOTH-HALF, NEG-ADMIN-MANAGER   the other side of the
--             rule: no signed-in caller, a verified manager who is not the owner, an unapproved
--             allocator, a both account with one status unverified and an admin with role manager
--             each get no row.
--   SAME-EMPTY, BATCH    an unknown id and a visible-but-unauthorised id get the same empty answer
--             without a raise, and one call over a mixed array returns exactly the admitted ids.
--   PARITY    the function is run as a persona for each of the 54 role / status / is_admin combinations
--             and compared with the literal table between `-- PARITY-TABLE BEGIN` and `-- PARITY-TABLE END`.
--
-- ⛔ THE SUPAUTILS RULE. No arm calls the function under SET ROLE as a role that may not EXECUTE
-- it: `authenticated` holds EXECUTE, and every refusal of anon, PUBLIC and a revoked grant is read
-- by CATALOGUE (has_function_privilege, aclexplode), never by a refused call. That call shape kills
-- the backend on older Supabase images (see the local-stack image pin). No GRANT <role> TO
-- CURRENT_USER appears anywhere.
--
-- ⛔ NO SKIP-WHEN-UNAPPLIED BRANCH. If the migration is absent, to_regprocedure answers NULL and
-- FN-ONE fails by name. A gate that skipped when its migration was missing would pass on exactly the
-- database it exists to catch.
--
-- Personas. One auth user and profile per persona, the profile row made by ON CONFLICT DO UPDATE
-- (the local stack's signup trigger may already have created it), then a SEPARATE UPDATE of
-- allocator_status, manager_status and is_admin as the connecting superuser BEFORE any role switch:
-- the client roles are locked out of those columns (fixture 28, migration 20260529150000). Emails
-- sit on the reserved test domain, ids come from gen_random_uuid(), and everything runs inside the
-- BEGIN ... ROLLBACK frame. TEST is shared: every assertion is about this file's own seeded ids,
-- never a global count.
--
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL `DO $$ ... $$` with RAISE EXCEPTION on failure
-- and RAISE NOTICE on pass. No psql backslash meta-commands. Under `psql -v ON_ERROR_STOP=1` a failed
-- assertion exits non-zero. Lint R1: an exception handler only records state; every assertion is read
-- after RESET ROLE.
--
-- Usage:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_read_strategy_dollar_figures.sql
--
-- Lanes. This file runs on BOTH lanes: the pg-lane under `sql-mutation` (with the setup list below)
-- and the local Supabase stack (the committed dump plus the replay of the migration). The seeding
-- uses only columns both lanes carry.
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each prose RED-UNDER below carries an adjacent RED-UNDER-M object that
-- scripts/mutation-runner executes (schema in scripts/mutation-runner/GRAMMAR.md). The setup list is
-- what the lane applies before this gate, in order: 01 core fixture, 02 sanitize tables, 03
-- compute-jobs fixture (strategy_analytics), 07 Supabase default privileges (LOAD-BEARING for the
-- anon arm: without it the lane carries no default EXECUTE grant to anon, and an anon arm could not
-- fail), 12 profiles.is_admin, 28 the privileged profile columns (allocator_status, manager_status),
-- 10 the strategies RLS baseline, 45 the analytics grants, 48 the four dollar-valued columns, and the
-- migration LAST. Catalogue and ACL twins are post-apply `sql` steps (an `edit` of the migration would
-- trip its own verify block during the apply and the gate would never run); behaviour twins are
-- `edit` steps on the function body, because the verify block asserts no body text.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql","scripts/pg-lane/fixtures/48-fixture-anon-dollar-columns.sql","supabase/migrations/20261220120000_read_strategy_dollar_figures.sql"]}

BEGIN;

-- Seeds one auth user and its profile with the given role, statuses and admin flag. The profile row
-- is written ON CONFLICT (an auth.users insert may already create it); the status and admin columns
-- are then set in a separate UPDATE as the connecting superuser role, before any SET LOCAL ROLE.
-- pg_temp functions live and die with this transaction and raise no arm.
CREATE FUNCTION pg_temp.rsd_user(p_tag text, p_role text, p_alloc text, p_mgr text, p_admin boolean)
RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000',
          'test-dollarread-' || p_tag || '-' || v_id || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email, role)
  VALUES (v_id, 'dollarread ' || p_tag, 'test-dollarread-' || p_tag || '-' || v_id || '@quantalyze.test', p_role)
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, display_name = EXCLUDED.display_name;
  UPDATE public.profiles
     SET allocator_status = p_alloc, manager_status = p_mgr, is_admin = p_admin
   WHERE id = v_id;
  RETURN v_id;
END
$f$;

-- One strategy owned by the given user, with a strategy_analytics row whose three blobs are non-null
-- (the dual-lane seed: strategy_analytics.strategy_id is unique on both lanes, and a signup-side
-- trigger may already have made the row, so the write is an upsert).
CREATE FUNCTION pg_temp.rsd_strategy(p_owner uuid, p_status text, p_aum numeric) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.strategies (user_id, name, status, aum)
  VALUES (p_owner, 'dollarread strategy ' || p_status, p_status, p_aum)
  RETURNING id INTO v_id;
  INSERT INTO public.strategy_analytics (strategy_id, trade_metrics, volume_metrics, exposure_metrics)
  VALUES (v_id, '{"seed": "trade"}'::jsonb, '{"seed": "volume"}'::jsonb, '{"seed": "exposure"}'::jsonb)
  ON CONFLICT (strategy_id) DO UPDATE
    SET trade_metrics = EXCLUDED.trade_metrics,
        volume_metrics = EXCLUDED.volume_metrics,
        exposure_metrics = EXCLUDED.exposure_metrics;
  RETURN v_id;
END
$f$;

-- One call of the function as `authenticated` with the given viewer. p_sub is the caller's id for the
-- JWT claims (NULL clears them: a session with no signed-in viewer). The handler only assigns state,
-- SQLSTATE and message text (lint rule R1): the answer is read after the block, once the role and the
-- claims are reset. Returns {rows: [<one object per returned row>], sqlstate, msg}; rows is [] on a
-- raise. It raises no arm, so the caller's DO block holds every TEST FAILED raise directly.
CREATE FUNCTION pg_temp.rsd_read(p_sub uuid, p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_rows     jsonb := '[]'::jsonb;
  v_sqlstate text;
  v_msg      text;
BEGIN
  IF p_sub IS NULL THEN
    PERFORM set_config('request.jwt.claims', NULL, true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.strategy_id), '[]'::jsonb) INTO v_rows
      FROM public.read_strategy_dollar_figures(p_ids) r;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', NULL, true);
  RETURN jsonb_build_object('rows', COALESCE(v_rows, '[]'::jsonb), 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- How many rows an answer holds for one strategy id.
CREATE FUNCTION pg_temp.rsd_count(p_res jsonb, p_id uuid) RETURNS integer
LANGUAGE sql IMMUTABLE AS $f$
  SELECT count(*)::integer FROM jsonb_array_elements(p_res -> 'rows') e WHERE e ->> 'strategy_id' = p_id::text
$f$;

-- True when the answer holds exactly one row for the id and that row carries all four SEEDED figures.
CREATE FUNCTION pg_temp.rsd_full(p_res jsonb, p_id uuid, p_aum numeric) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $f$
  SELECT pg_temp.rsd_count(p_res, p_id) = 1
     AND (SELECT (e ->> 'aum')::numeric IS NOT DISTINCT FROM p_aum
                 AND e -> 'trade_metrics' = '{"seed": "trade"}'::jsonb
                 AND e -> 'volume_metrics' = '{"seed": "volume"}'::jsonb
                 AND e -> 'exposure_metrics' = '{"seed": "exposure"}'::jsonb
           FROM jsonb_array_elements(p_res -> 'rows') e WHERE e ->> 'strategy_id' = p_id::text)
$f$;

DO $$
DECLARE
  c_aum_pub      constant numeric := 1250000.5;
  c_aum_draft    constant numeric := 480000.25;
  c_aum_extra    constant numeric := 99000.75;
  v_oid          oid;
  v_n_fn         integer;
  v_secdef       boolean;
  v_volatility   "char";
  v_config       text[];
  v_result       text;
  v_identity     text;
  u_owner        uuid;
  u_alloc        uuid;
  u_both         uuid;
  u_admin_alloc  uuid;
  u_manager      uuid;
  u_unapproved   uuid;
  u_both_half    uuid;
  u_admin_mgr    uuid;
  v_res2         jsonb;
  s_pub          uuid;
  s_draft        uuid;
  s_extra        uuid;
  s_priv         uuid;
  s_pend         uuid;
  s_arch         uuid;
  s_noan         uuid;
  v_seeded       integer;
  v_unpub        integer;
  v_res          jsonb;
  u_par_owner    uuid;
  s_par          uuid;
  u_par          uuid;
  r_par          record;
  v_par_n        integer := 0;
  v_par_bad      text[] := ARRAY[]::text[];
  v_par_got      integer;
BEGIN
  -- ===== ARM FN-ONE - exactly one public.read_strategy_dollar_figures, and it resolves ===========
  -- to_regprocedure, not a ::regprocedure cast: a database without the function must fail this arm
  -- by name, never abort the file on a raw undefined_function error.
  -- RED-UNDER: on the live database, after the migration (and its own catalogue verification) has
  --            applied, CREATE a second overload `public.read_strategy_dollar_figures(uuid[], boolean)`
  --            as a trivial SQL function. A post-apply `sql` step, because an edit of the migration
  --            would trip the migration's own verification block during the apply. A second overload
  --            is a second, ungated read path by the same name.
  -- RED-UNDER-M: {"arm":"FN-ONE","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.read_strategy_dollar_figures(p_a uuid[], p_b boolean) RETURNS integer LANGUAGE sql AS $f$ SELECT 1 $f$"}]}
  v_oid := to_regprocedure('public.read_strategy_dollar_figures(uuid[])');
  SELECT count(*) INTO v_n_fn
    FROM pg_proc p
   WHERE p.proname = 'read_strategy_dollar_figures'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_oid IS NULL OR v_n_fn <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (FN-ONE): expected exactly one public.read_strategy_dollar_figures that resolves as (uuid[]), found % (resolves: %). A missing function leaves every signed-in reader without its dollar figures, and a second overload is a second read path that this gate does not cover.', v_n_fn, v_oid IS NOT NULL;
  END IF;

  SELECT p.prosecdef, p.provolatile, p.proconfig, pg_get_function_result(p.oid), pg_get_function_identity_arguments(p.oid)
    INTO v_secdef, v_volatility, v_config, v_result, v_identity
    FROM pg_proc p
   WHERE p.oid = v_oid;

  -- ===== ARM FN-SECDEF - the function runs as its owner ==========================================
  -- RED-UNDER: ALTER FUNCTION public.read_strategy_dollar_figures(uuid[]) SECURITY INVOKER on the
  --            live database (a post-apply `sql` step: the migration's own catalogue self-verify
  --            aborts the apply on a missing SECURITY DEFINER, so an edit would score NO-IDENTITY).
  --            The function would then read the strategy tables as the caller, the grant would be
  --            the only control and the gated read would answer nothing for the users it admits.
  -- RED-UNDER-M: {"arm":"FN-SECDEF","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.read_strategy_dollar_figures(uuid[]) SECURITY INVOKER"}]}
  IF NOT COALESCE(v_secdef, false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-SECDEF): public.read_strategy_dollar_figures is not SECURITY DEFINER. Run as its caller it would read the strategy tables under the caller''s own grants, so the gate that admits the owner and the approved allocator would no longer be the thing deciding who reads a dollar figure.';
  END IF;

  -- ===== ARM FN-STABLE - the function is STABLE ==================================================
  -- RED-UNDER: ALTER FUNCTION public.read_strategy_dollar_figures(uuid[]) VOLATILE on the live
  --            database (a `sql` step, for the same reason as FN-SECDEF).
  -- RED-UNDER-M: {"arm":"FN-STABLE","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.read_strategy_dollar_figures(uuid[]) VOLATILE"}]}
  IF v_volatility IS DISTINCT FROM 's' THEN
    RAISE EXCEPTION 'TEST FAILED (FN-STABLE): public.read_strategy_dollar_figures has volatility %, expected STABLE (s). It reads and never writes, and the batch readers rely on that.', v_volatility;
  END IF;

  -- ===== ARM FN-PATH - the SECURITY DEFINER search_path is pinned ================================
  -- A SECURITY DEFINER body with a mutable search_path is the pg_temp / function-planting
  -- privilege-escalation pattern.
  -- RED-UNDER: ALTER FUNCTION public.read_strategy_dollar_figures(uuid[]) RESET search_path on the
  --            live database (a `sql` step, for the same reason as FN-SECDEF).
  -- RED-UNDER-M: {"arm":"FN-PATH","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.read_strategy_dollar_figures(uuid[]) RESET search_path"}]}
  IF NOT COALESCE('search_path=public, pg_temp' = ANY (v_config), false) THEN
    RAISE EXCEPTION 'TEST FAILED (FN-PATH): public.read_strategy_dollar_figures is missing SET search_path = public, pg_temp (config=%). A SECURITY DEFINER body with a mutable search_path can be hijacked by an object a caller plants in a schema it controls.', v_config;
  END IF;

  -- ===== ARM FN-SHAPE - the column allow-list and the argument list ==============================
  -- RETURNS TABLE is the allow-list: the ONLY columns that can leave the function are
  -- (strategy_id, aum, trade_metrics, volume_metrics, exposure_metrics).
  -- RED-UNDER: rename one OUT column in the migration's RETURNS TABLE (`aum` becomes `aum_total`).
  --            LAYERED (GRAMMAR Shape 3): the migration's own catalogue self-verify pins the same
  --            result string and would abort the apply, so its expected string is re-baselined in
  --            the same mutation; that is what makes the arm reachable, not a way around the
  --            self-verify.
  -- RED-UNDER-M: {"arm":"FN-SHAPE","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"RETURNS TABLE (strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)","replace":"RETURNS TABLE (strategy_id uuid, aum_total numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"'TABLE(strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)'","replace":"'TABLE(strategy_id uuid, aum_total numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)'","occurrences":1}]}
  IF v_result IS DISTINCT FROM 'TABLE(strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)'
     OR v_identity IS DISTINCT FROM 'p_strategy_ids uuid[]' THEN
    RAISE EXCEPTION 'TEST FAILED (FN-SHAPE): public.read_strategy_dollar_figures has result "%" and arguments "%", expected the five-column allow-list and one uuid[] argument. A widened result shape is how a column that was never meant to leave the function leaves it.', v_result, v_identity;
  END IF;

  -- ===== ARM ACL-PUBLIC - PUBLIC holds no EXECUTE ================================================
  -- RED-UNDER: on the live database GRANT EXECUTE on the function TO PUBLIC. A post-apply `sql` step,
  --            because an edit widening the grant would trip the migration's own verification block
  --            during the apply. Placed first of the ACL arms: a grant to PUBLIC is inherited by anon
  --            and authenticated, so it must be named here and not by the next two arms.
  -- RED-UNDER-M: {"arm":"ACL-PUBLIC","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.read_strategy_dollar_figures(uuid[]) TO PUBLIC"}]}
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-PUBLIC): PUBLIC holds EXECUTE on public.read_strategy_dollar_figures. A grant to PUBLIC reaches every role, anonymous visitors included, so a signed-out caller could probe the gated read.';
  END IF;

  -- ===== ARM ACL-ANON - anon holds no EXECUTE (read by catalogue, never by a refused call) =======
  -- RED-UNDER: on the live database GRANT EXECUTE on the function TO anon. ACL-PUBLIC stays green,
  --            because the grant names the role and not PUBLIC.
  -- RED-UNDER-M: {"arm":"ACL-ANON","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.read_strategy_dollar_figures(uuid[]) TO anon"}]}
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-ANON): anon holds EXECUTE on public.read_strategy_dollar_figures. Supabase default privileges grant EXECUTE on every new function to anon directly, so revoking PUBLIC alone is not enough; the gated read is for signed-in callers only.';
  END IF;

  -- ===== ARM ACL-AUTH - authenticated holds EXECUTE ==============================================
  -- RED-UNDER: on the live database REVOKE EXECUTE on the function FROM authenticated. Every signed-in
  --            owner and allocator would lose their figures. This arm runs before any call is made, so
  --            no arm ever calls the function as a role that was refused it.
  -- RED-UNDER-M: {"arm":"ACL-AUTH","apply":[{"kind":"sql","stmt":"REVOKE EXECUTE ON FUNCTION public.read_strategy_dollar_figures(uuid[]) FROM authenticated"}]}
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-AUTH): authenticated lacks EXECUTE on public.read_strategy_dollar_figures. Every signed-in owner and allocator reads their dollar figures through it.';
  END IF;

  -- ===== ARM ACL-SVC - service_role holds EXECUTE ================================================
  -- NOTE: the grant is a LOCKED decision (CONTEXT), pinned here so it cannot drift. A service_role caller
  --       has no auth.uid(), so the function ALWAYS answers it an empty set, by design; service-role
  --       readers keep reading the tables directly and never read the figures through this function.
  -- RED-UNDER: on the live database REVOKE EXECUTE on the function FROM service_role: the pinned
  --            service_role grant (always an empty answer, by design) is then gone.
  -- RED-UNDER-M: {"arm":"ACL-SVC","apply":[{"kind":"sql","stmt":"REVOKE EXECUTE ON FUNCTION public.read_strategy_dollar_figures(uuid[]) FROM service_role"}]}
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (ACL-SVC): service_role lacks EXECUTE on public.read_strategy_dollar_figures. The grant is pinned by decision: a service_role caller has no auth.uid(), so it always receives an empty set by design (service-role readers keep reading the tables directly), but the grant itself must not drift.';
  END IF;

  -- ----- SEED (connecting superuser role: bypasses RLS) -------------------------------------------
  u_owner  := pg_temp.rsd_user('owner', 'manager', 'newbie', 'verified', false);
  s_pub    := pg_temp.rsd_strategy(u_owner, 'published', c_aum_pub);
  s_draft  := pg_temp.rsd_strategy(u_owner, 'draft', c_aum_draft);
  s_extra  := pg_temp.rsd_strategy(u_owner, 'published', c_aum_extra);
  s_priv   := pg_temp.rsd_strategy(u_owner, 'private', c_aum_draft);
  s_pend   := pg_temp.rsd_strategy(u_owner, 'pending_review', c_aum_draft);
  s_arch   := pg_temp.rsd_strategy(u_owner, 'archived', c_aum_draft);

  -- ===== ARM SEED - the seeded rows really hold four non-null figures ============================
  -- The seeded-row check keeps every later "no row" arm honest: an empty answer must never be able to
  -- pass for a refusal on a seed that holds nothing.
  -- RED-UNDER: seed the published row with a NULL aum instead of its figure. The twin edits THIS gate
  --            file (GRAMMAR allows `"file":"supabase/tests/<gate>.sql"`); its needle spells the
  --            apostrophes as JSON escapes so the needle occurs once, in the seed call only.
  -- RED-UNDER-M: {"arm":"SEED","apply":[{"kind":"edit","file":"supabase/tests/test_read_strategy_dollar_figures.sql","find":"\u0027published\u0027, c_aum_pub)","replace":"\u0027published\u0027, NULL)","occurrences":1}]}
  SELECT count(*) INTO v_seeded
    FROM public.strategies s
    JOIN public.strategy_analytics a ON a.strategy_id = s.id
   WHERE s.id IN (s_pub, s_draft, s_extra, s_priv, s_pend, s_arch)
     AND s.aum IS NOT NULL
     AND a.trade_metrics IS NOT NULL
     AND a.volume_metrics IS NOT NULL
     AND a.exposure_metrics IS NOT NULL;
  IF v_seeded <> 6 THEN
    RAISE EXCEPTION 'TEST FAILED (SEED): % of the 6 seeded strategies read back with all four figures non-null, expected 6. An empty answer from the function would prove nothing on a seed that holds nothing.', v_seeded;
  END IF;

  -- ===== ARM OWN-PUB - the owner reads all four figures of its own published strategy ============
  -- RED-UNDER: remove the owner arm from the function body (`s.user_id = auth.uid()` becomes `false`).
  --            The owner, whose profile role is manager, is then admitted by no allocator branch
  --            either, so it gets no row for its own strategy. An `edit` of the body: the migration's
  --            verify block asserts no body text, so the apply still passes.
  -- RED-UNDER-M: {"arm":"OWN-PUB","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"s.user_id = auth.uid()","replace":"false","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_owner, ARRAY[s_pub]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR NOT pg_temp.rsd_full(v_res, s_pub, c_aum_pub) THEN
    RAISE EXCEPTION 'TEST FAILED (OWN-PUB): the owner of a published strategy got % row(s) for it (SQLSTATE %, message %), expected exactly one row carrying all four seeded figures. The owner page loses its dollar figures.',
      pg_temp.rsd_count(v_res, s_pub), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ----- SEED, the rest of the personas (connecting superuser role) -------------------------------
  u_alloc       := pg_temp.rsd_user('alloc',      'allocator', 'verified', 'newbie',   false);
  u_both        := pg_temp.rsd_user('both',       'both',      'verified', 'verified', false);
  u_admin_alloc := pg_temp.rsd_user('adminalloc', 'allocator', 'newbie',   'newbie',   true);
  u_manager     := pg_temp.rsd_user('manager',    'manager',   'newbie',   'verified', false);
  u_unapproved  := pg_temp.rsd_user('unapproved', 'allocator', 'pending',  'newbie',   false);
  u_both_half   := pg_temp.rsd_user('bothhalf',   'both',      'verified', 'pending',  false);
  u_admin_mgr   := pg_temp.rsd_user('adminmgr',   'manager',   'newbie',   'newbie',   true);

  -- ===== ARM OWN-DRAFT - the owner reads all four figures of its own DRAFT strategy ==============
  -- RED-UNDER: limit the owner arm to published strategies (`s.user_id = auth.uid()` becomes
  --            `(s.user_id = auth.uid() AND s.status = 'published')`). OWN-PUB stays green, because
  --            its strategy is published, so this arm is the first to raise: the owner of a draft
  --            then gets no row for it (the owner is a manager, so no allocator branch admits it).
  -- RED-UNDER-M: {"arm":"OWN-DRAFT","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"s.user_id = auth.uid()","replace":"(s.user_id = auth.uid() AND s.status = 'published')","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_owner, ARRAY[s_draft]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR NOT pg_temp.rsd_full(v_res, s_draft, c_aum_draft) THEN
    RAISE EXCEPTION 'TEST FAILED (OWN-DRAFT): the owner of a draft strategy got % row(s) for it (SQLSTATE %, message %), expected exactly one row carrying all four seeded figures. The owner reads its own figures in any status, and a draft is the status a manager works in before publishing.',
      pg_temp.rsd_count(v_res, s_draft), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM NO-ANALYTICS - an owner strategy with NO analytics row still answers its aum =======
  -- The seeded strategies all carry a strategy_analytics row, so without this arm a regression of the
  -- function's LEFT JOIN to a plain JOIN would silently drop an owner's aum for a strategy whose
  -- analytics have not been computed yet. The row is seeded without analytics (and any row a
  -- signup-side trigger made is deleted, as the connecting superuser role).
  -- RED-UNDER: turn the LEFT JOIN of strategy_analytics into a plain JOIN
  --            (`LEFT JOIN public.strategy_analytics a` becomes `JOIN public.strategy_analytics a`).
  --            OWN-PUB and OWN-DRAFT stay green, because their strategies carry an analytics row,
  --            so this arm is the first to raise: the owner of a strategy with no analytics row then
  --            gets no row at all and loses its aum.
  -- RED-UNDER-M: {"arm":"NO-ANALYTICS","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"LEFT JOIN public.strategy_analytics a","replace":"JOIN public.strategy_analytics a","occurrences":1}]}
  INSERT INTO public.strategies (user_id, name, status, aum)
  VALUES (u_owner, 'dollarread strategy no analytics', 'published', c_aum_extra)
  RETURNING id INTO s_noan;
  DELETE FROM public.strategy_analytics WHERE strategy_id = s_noan;
  v_res := pg_temp.rsd_read(u_owner, ARRAY[s_noan]);
  IF v_res ->> 'sqlstate' IS NOT NULL
     OR pg_temp.rsd_count(v_res, s_noan) <> 1
     OR NOT COALESCE((SELECT (e ->> 'aum')::numeric IS NOT DISTINCT FROM c_aum_extra
                             AND e -> 'trade_metrics' = 'null'::jsonb
                             AND e -> 'volume_metrics' = 'null'::jsonb
                             AND e -> 'exposure_metrics' = 'null'::jsonb
                        FROM jsonb_array_elements(v_res -> 'rows') e WHERE e ->> 'strategy_id' = s_noan::text), false) THEN
    RAISE EXCEPTION 'TEST FAILED (NO-ANALYTICS): the owner of a strategy with no analytics row got % row(s) for it (SQLSTATE %, message %), expected exactly one row with the aum set and the three blobs null. A plain JOIN would drop the owner''s aum until its analytics are computed.',
      pg_temp.rsd_count(v_res, s_noan), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM ALLOC-PUB - an approved allocator reads all four figures of a published strategy ====
  -- RED-UNDER: make the allocator branch unreachable (`p.role = 'allocator' AND p.allocator_status =
  --            'verified'` gets an allocator status no row carries). The verified allocator is then
  --            admitted by no branch and gets no row. OWN-PUB and OWN-DRAFT stay green: the owner arm
  --            is untouched.
  -- RED-UNDER-M: {"arm":"ALLOC-PUB","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"p.role = 'allocator' AND p.allocator_status = 'verified'","replace":"p.role = 'allocator' AND p.allocator_status = 'verified_never'","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_alloc, ARRAY[s_pub]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR NOT pg_temp.rsd_full(v_res, s_pub, c_aum_pub) THEN
    RAISE EXCEPTION 'TEST FAILED (ALLOC-PUB): an approved allocator got % row(s) for another owner''s published strategy (SQLSTATE %, message %), expected exactly one row carrying all four seeded figures. The allocator surfaces lose their dollar figures.',
      pg_temp.rsd_count(v_res, s_pub), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM ALLOC-DRAFT - an approved allocator gets NO row for another owner's unpublished strategy
  -- The owner persona holds one strategy in EACH non-published status the strategies CHECK allows
  -- (draft, private, pending_review, archived); the allocator reads all four ids in one call.
  -- RED-UNDER: widen the allocator branch from published-only to every status but draft
  --            (`s.status = 'published'` becomes `s.status <> 'draft'`). ALLOC-PUB stays green and the
  --            draft stays refused, so this arm is the first to raise ONLY through the private,
  --            pending_review and archived rows: the allocator then reads another owner's unpublished
  --            figures. A twin that opened the draft alone would not name this arm's other three rows.
  -- RED-UNDER-M: {"arm":"ALLOC-DRAFT","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"s.status = 'published'","replace":"s.status <> 'draft'","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_alloc, ARRAY[s_draft, s_priv, s_pend, s_arch]);
  -- Counted over the four requested ids, not the whole answer: BATCH's twin loses the array scope and is
  -- named by BATCH, so a row for some OTHER (published) id must not trip this arm first.
  v_unpub := pg_temp.rsd_count(v_res, s_draft) + pg_temp.rsd_count(v_res, s_priv)
           + pg_temp.rsd_count(v_res, s_pend) + pg_temp.rsd_count(v_res, s_arch);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_unpub <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (ALLOC-DRAFT): an approved allocator got % row(s) for another owner''s draft, private, pending_review and archived strategies (SQLSTATE %, message %), expected none. An unpublished strategy''s dollar figures are the owner''s alone, in every non-published status.',
      v_unpub, COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM BOTH-PUB - a both account with both statuses verified reads a published strategy ====
  -- RED-UNDER: make the both branch unreachable (`p.role = 'both'` becomes `p.role = 'both_never'`
  --            inside the both branch). The both account is then admitted by no branch. ALLOC-PUB
  --            stays green: the allocator branch is untouched.
  -- RED-UNDER-M: {"arm":"BOTH-PUB","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'","replace":"p.role = 'both_never' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_both, ARRAY[s_pub]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR NOT pg_temp.rsd_full(v_res, s_pub, c_aum_pub) THEN
    RAISE EXCEPTION 'TEST FAILED (BOTH-PUB): a both account with both statuses verified got % row(s) for a published strategy (SQLSTATE %, message %), expected exactly one row carrying all four seeded figures. A both account is approved when allocator and manager are both verified.',
      pg_temp.rsd_count(v_res, s_pub), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM ADMIN-ALLOC - an admin with role allocator reads a published strategy ===============
  -- RED-UNDER: remove the admin disjunct from the approval chain (`p.is_admin` becomes `false`). The
  --            admin, whose statuses are both newbie, is then admitted by no branch. BOTH-PUB stays
  --            green: its account is approved by status, not by the admin flag.
  -- RED-UNDER-M: {"arm":"ADMIN-ALLOC","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"p.is_admin","replace":"false","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_admin_alloc, ARRAY[s_pub]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR NOT pg_temp.rsd_full(v_res, s_pub, c_aum_pub) THEN
    RAISE EXCEPTION 'TEST FAILED (ADMIN-ALLOC): an admin with the allocator role got % row(s) for a published strategy (SQLSTATE %, message %), expected exactly one row carrying all four seeded figures. An admin is approved whatever the two statuses read.',
      pg_temp.rsd_count(v_res, s_pub), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM NO-VIEWER - a call with no signed-in viewer gets no row =============================
  -- RED-UNDER: turn the viewer guard into an admitting disjunct: `AND auth.uid() IS NOT NULL AND (`
  --            becomes `AND (auth.uid() IS NULL OR`, so a null auth.uid() admits every id. ⚠️ The
  --            guard removed ALONE cannot bite, because both arms compare against a null uid
  --            (`s.user_id = NULL`, `p.id = NULL`) and admit nothing; only turning the null case into
  --            an admitting disjunct makes the arm reachable. Every earlier arm uses a real viewer, so
  --            this arm is the first to raise.
  -- RED-UNDER-M: {"arm":"NO-VIEWER","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"AND auth.uid() IS NOT NULL\n     AND (","replace":"AND (auth.uid() IS NULL OR","occurrences":1}]}
  v_res := pg_temp.rsd_read(NULL::uuid, ARRAY[s_pub, s_draft]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (NO-VIEWER): a call with no signed-in viewer got % row(s) (SQLSTATE %, message %), expected none. The function answers a signed-in owner or an approved allocator only.',
      jsonb_array_length(v_res -> 'rows'), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM NEG-MANAGER - a verified manager who does not own the strategy gets no row ==========
  -- RED-UNDER: admit a verified manager to the allocator branch: `p.role IN ('allocator', 'both')`
  --            gains 'manager' and the approval chain gains a verified-manager branch. LAYERED (the
  --            two edits only mean something together). The manager, who owns none of the seeded
  --            strategies, then reads the published rows. Every earlier arm uses an allocator-side or
  --            owner viewer, so this arm is the first to raise.
  -- RED-UNDER-M: {"arm":"NEG-MANAGER","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"p.role IN ('allocator', 'both')","replace":"p.role IN ('allocator', 'both', 'manager')","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"AND p.manager_status = 'verified'))","replace":"AND p.manager_status = 'verified') OR (p.role = 'manager' AND p.manager_status = 'verified'))","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_manager, ARRAY[s_pub, s_draft, s_extra]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (NEG-MANAGER): a verified manager who is neither owner nor approved allocator got % row(s) (SQLSTATE %, message %), expected none. A signed-in user who is neither owner nor approved allocator received a dollar figure.',
      jsonb_array_length(v_res -> 'rows'), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM NEG-UNAPPROVED - an allocator whose allocator status is pending gets no row =========
  -- RED-UNDER: drop the allocator-status condition of the allocator branch (`p.role = 'allocator' AND
  --            p.allocator_status = 'verified'` becomes `p.role = 'allocator'`). The pending
  --            allocator is then admitted. ALLOC-PUB stays green: a verified allocator is still
  --            admitted.
  -- RED-UNDER-M: {"arm":"NEG-UNAPPROVED","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"p.role = 'allocator' AND p.allocator_status = 'verified'","replace":"p.role = 'allocator'","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_unapproved, ARRAY[s_pub, s_draft, s_extra]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (NEG-UNAPPROVED): an allocator who is not approved got % row(s) (SQLSTATE %, message %), expected none. A signed-in user who is neither owner nor approved allocator received a dollar figure.',
      jsonb_array_length(v_res -> 'rows'), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM NEG-BOTH-HALF - a both account with one status unverified gets no row ===============
  -- RED-UNDER: drop the manager half of the both branch (`AND p.allocator_status = 'verified' AND
  --            p.manager_status = 'verified'` becomes `AND p.allocator_status = 'verified'`). The
  --            both account with a pending manager status is then admitted. BOTH-PUB stays green: the
  --            fully verified account is still admitted.
  -- RED-UNDER-M: {"arm":"NEG-BOTH-HALF","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"AND p.allocator_status = 'verified' AND p.manager_status = 'verified'","replace":"AND p.allocator_status = 'verified'","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_both_half, ARRAY[s_pub, s_draft, s_extra]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (NEG-BOTH-HALF): a both account with one status unverified got % row(s) (SQLSTATE %, message %), expected none. A both account is approved only when allocator and manager are both verified.',
      jsonb_array_length(v_res -> 'rows'), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM NEG-ADMIN-MANAGER - an admin whose role is manager gets no row (194 D-12) ===========
  -- RED-UNDER: drop the role conjunct from the allocator branch (`AND p.role IN ('allocator',
  --            'both')` becomes `AND true`), leaving the approval chain as it is. The admin whose
  --            role is manager is then admitted through the admin flag. Every earlier negative arm
  --            uses a non-admin, so none of them changes.
  -- RED-UNDER-M: {"arm":"NEG-ADMIN-MANAGER","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"AND p.role IN ('allocator', 'both')","replace":"AND true","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_admin_mgr, ARRAY[s_pub, s_draft, s_extra]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (NEG-ADMIN-MANAGER): an admin whose role is manager got % row(s) (SQLSTATE %, message %), expected none (194 D-12). An admin who is neither the owner nor an allocator gets no dollar figure.',
      jsonb_array_length(v_res -> 'rows'), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM SAME-EMPTY - an unknown id and a visible-but-unauthorised id answer the same ========
  -- The verified manager reads a PUBLISHED id it may not see, then a fresh random id that exists
  -- nowhere. Both must answer zero rows and neither may raise, so the function leaks neither
  -- existence nor authorisation. The handler in pg_temp.rsd_read records state only (lint R1); this
  -- arm reads the recorded state after RESET ROLE.
  -- RED-UNDER: add an unconditional published disjunct to the outer predicate (`s.user_id =
  --            auth.uid()` becomes `s.status = 'published' OR s.user_id = auth.uid()`), so any
  --            signed-in caller reads any published strategy. NEG-MANAGER, NEG-UNAPPROVED,
  --            NEG-BOTH-HALF and NEG-ADMIN-MANAGER read the same published rows and would each raise
  --            first, so they are NEUTERED (GRAMMAR Shape 2): with them silenced this arm is the one
  --            that names the visible-id answer.
  -- RED-UNDER-M: {"arm":"SAME-EMPTY","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"s.user_id = auth.uid()","replace":"s.status = 'published' OR s.user_id = auth.uid()","occurrences":1}],"neuter":[{"arm":"NEG-MANAGER"},{"arm":"NEG-UNAPPROVED"},{"arm":"NEG-BOTH-HALF"},{"arm":"NEG-ADMIN-MANAGER"}]}
  v_res  := pg_temp.rsd_read(u_manager, ARRAY[s_pub]);
  v_res2 := pg_temp.rsd_read(u_manager, ARRAY[gen_random_uuid()]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR v_res2 ->> 'sqlstate' IS NOT NULL
     OR jsonb_array_length(v_res -> 'rows') <> 0 OR jsonb_array_length(v_res2 -> 'rows') <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (SAME-EMPTY): a visible-but-unauthorised id answered % row(s) (SQLSTATE %) and an unknown id answered % row(s) (SQLSTATE %), expected zero rows and no raise for both. A differing answer is an existence oracle.',
      jsonb_array_length(v_res -> 'rows'), COALESCE(v_res ->> 'sqlstate', 'none'),
      jsonb_array_length(v_res2 -> 'rows'), COALESCE(v_res2 ->> 'sqlstate', 'none');
  END IF;

  -- ===== ARM BATCH - one call over a mixed array returns exactly the admitted ids ================
  -- The approved allocator reads {another owner's published, that owner's draft, a fresh uuid, the
  -- published id repeated}. Exactly one row comes back, for the published id: the draft and the
  -- unknown id are absent and the repeat does not duplicate. The seed also holds a SECOND published
  -- strategy that is NOT in the array, so a function that stopped scoping to the array would return
  -- it as an extra row.
  -- RED-UNDER: remove the array scoping from the WHERE clause (`WHERE s.id = ANY (p_strategy_ids)`
  --            becomes `WHERE true`). The earlier arms assert on their own target id and so stay
  --            green; the allocator then also gets the second published strategy it never asked for.
  -- RED-UNDER-M: {"arm":"BATCH","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"WHERE s.id = ANY (p_strategy_ids)","replace":"WHERE true","occurrences":1}]}
  v_res := pg_temp.rsd_read(u_alloc, ARRAY[s_pub, s_draft, gen_random_uuid(), s_pub]);
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 1 OR NOT pg_temp.rsd_full(v_res, s_pub, c_aum_pub) THEN
    RAISE EXCEPTION 'TEST FAILED (BATCH): one call over {published, its draft, an unknown id, the published id again} returned % row(s) (SQLSTATE %, message %), expected exactly one, for the published id. The batch read must return the admitted ids of the array and nothing else.',
      jsonb_array_length(v_res -> 'rows'), COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM PARITY - the function answers all 54 profile combinations as the literal table says ====
  -- ONE RULE, TWO LANGUAGES (CONTEXT section Mechanism). The SQL predicate above and canViewAum /
  -- isProfileApproved in the app are the same rule written twice. The table between the two marker
  -- lines is a literal oracle, never computed from either predicate: every role (3) x allocator status
  -- (3) x manager status (3) x is_admin (2) combination, with whether an approved-allocator persona is
  -- ADMITTED to a published strategy owned by somebody else. Plan 10 (PR-2) reads this same block and
  -- runs canViewAum against it, so a change to the SQL rule, the TS rule or the table alone goes RED.
  -- The owner short-circuit is NOT part of the table: the strategy below has a separate owner.
  -- LINE FORMAT, parsed by plan 10 (do not vary it): between a line that is exactly
  -- `-- PARITY-TABLE BEGIN` and a line that is exactly `-- PARITY-TABLE END`, each data line is
  --   ('<role>', '<allocator_status>', '<manager_status>', <is_admin>, <admitted>)
  -- with a trailing comma on every line but the last. No other line sits between the markers.
  -- The loop-count raise below keeps an empty or truncated table from passing.
  -- RED-UNDER: drop the allocator half of the both branch (`p.role = 'both' AND
  --            p.allocator_status = 'verified' AND p.manager_status = 'verified'` loses its allocator
  --            condition). A both account with allocator status newbie and manager status verified is
  --            then admitted, and no earlier arm observes that combination (NEG-BOTH-HALF reads allocator
  --            verified with manager pending, BOTH-PUB reads both verified), so PARITY is the first
  --            arm to raise, naming the row.
  -- RED-UNDER-M: {"arm":"PARITY","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'","replace":"p.role = 'both' AND p.manager_status = 'verified'","occurrences":1}]}
  u_par_owner := pg_temp.rsd_user('parowner', 'manager', 'newbie', 'verified', false);
  s_par       := pg_temp.rsd_strategy(u_par_owner, 'published', c_aum_extra);
  FOR r_par IN
    SELECT t.prole, t.palloc, t.pmgr, t.padmin, t.padmitted
      FROM (VALUES
-- PARITY-TABLE BEGIN
('manager', 'newbie', 'newbie', false, false),
('manager', 'newbie', 'newbie', true, false),
('manager', 'newbie', 'pending', false, false),
('manager', 'newbie', 'pending', true, false),
('manager', 'newbie', 'verified', false, false),
('manager', 'newbie', 'verified', true, false),
('manager', 'pending', 'newbie', false, false),
('manager', 'pending', 'newbie', true, false),
('manager', 'pending', 'pending', false, false),
('manager', 'pending', 'pending', true, false),
('manager', 'pending', 'verified', false, false),
('manager', 'pending', 'verified', true, false),
('manager', 'verified', 'newbie', false, false),
('manager', 'verified', 'newbie', true, false),
('manager', 'verified', 'pending', false, false),
('manager', 'verified', 'pending', true, false),
('manager', 'verified', 'verified', false, false),
('manager', 'verified', 'verified', true, false),
('allocator', 'newbie', 'newbie', false, false),
('allocator', 'newbie', 'newbie', true, true),
('allocator', 'newbie', 'pending', false, false),
('allocator', 'newbie', 'pending', true, true),
('allocator', 'newbie', 'verified', false, false),
('allocator', 'newbie', 'verified', true, true),
('allocator', 'pending', 'newbie', false, false),
('allocator', 'pending', 'newbie', true, true),
('allocator', 'pending', 'pending', false, false),
('allocator', 'pending', 'pending', true, true),
('allocator', 'pending', 'verified', false, false),
('allocator', 'pending', 'verified', true, true),
('allocator', 'verified', 'newbie', false, true),
('allocator', 'verified', 'newbie', true, true),
('allocator', 'verified', 'pending', false, true),
('allocator', 'verified', 'pending', true, true),
('allocator', 'verified', 'verified', false, true),
('allocator', 'verified', 'verified', true, true),
('both', 'newbie', 'newbie', false, false),
('both', 'newbie', 'newbie', true, true),
('both', 'newbie', 'pending', false, false),
('both', 'newbie', 'pending', true, true),
('both', 'newbie', 'verified', false, false),
('both', 'newbie', 'verified', true, true),
('both', 'pending', 'newbie', false, false),
('both', 'pending', 'newbie', true, true),
('both', 'pending', 'pending', false, false),
('both', 'pending', 'pending', true, true),
('both', 'pending', 'verified', false, false),
('both', 'pending', 'verified', true, true),
('both', 'verified', 'newbie', false, false),
('both', 'verified', 'newbie', true, true),
('both', 'verified', 'pending', false, false),
('both', 'verified', 'pending', true, true),
('both', 'verified', 'verified', false, true),
('both', 'verified', 'verified', true, true)
-- PARITY-TABLE END
      ) AS t(prole, palloc, pmgr, padmin, padmitted)
  LOOP
    v_par_n := v_par_n + 1;
    u_par := pg_temp.rsd_user('par' || v_par_n, r_par.prole, r_par.palloc, r_par.pmgr, r_par.padmin);
    v_res := pg_temp.rsd_read(u_par, ARRAY[s_par]);
    v_par_got := pg_temp.rsd_count(v_res, s_par);
    IF v_res ->> 'sqlstate' IS NOT NULL OR v_par_got IS DISTINCT FROM (CASE WHEN r_par.padmitted THEN 1 ELSE 0 END) THEN
      v_par_bad := v_par_bad || format('(%s, %s, %s, is_admin=%s): table says admitted=%s, function answered %s row(s) (SQLSTATE %s)',
        r_par.prole, r_par.palloc, r_par.pmgr, r_par.padmin, r_par.padmitted, v_par_got, COALESCE(v_res ->> 'sqlstate', 'none'));
    END IF;
  END LOOP;
  IF v_par_n <> 54 THEN
    RAISE EXCEPTION 'TEST FAILED (PARITY): the loop visited % profile combination(s), expected exactly 54. An empty or truncated table would pass vacuously.', v_par_n;
  END IF;
  IF cardinality(v_par_bad) > 0 THEN
    RAISE EXCEPTION 'TEST FAILED (PARITY): % of 54 profile combinations got an answer that differs from the literal table, so the SQL rule and the table (and so canViewAum) have drifted: %', cardinality(v_par_bad), array_to_string(v_par_bad, '; ');
  END IF;

  RAISE NOTICE 'ALL 25 ARMS EXECUTED (FN-ONE, FN-SECDEF, FN-STABLE, FN-PATH, FN-SHAPE, ACL-PUBLIC, ACL-ANON, ACL-AUTH, ACL-SVC, SEED, OWN-PUB, OWN-DRAFT, NO-ANALYTICS, ALLOC-PUB, ALLOC-DRAFT, BOTH-PUB, ADMIN-ALLOC, NO-VIEWER, NEG-MANAGER, NEG-UNAPPROVED, NEG-BOTH-HALF, NEG-ADMIN-MANAGER, SAME-EMPTY, BATCH, PARITY): the function is one SECURITY DEFINER STABLE function with a pinned search_path and the five-column allow-list (FN-ONE to FN-SHAPE), PUBLIC and anon hold no EXECUTE while authenticated and service_role do (ACL-PUBLIC to ACL-SVC), the seeded rows hold four non-null figures (SEED), the owner reads its own published and draft strategy (OWN-PUB, OWN-DRAFT), an owner strategy with no analytics row still answers its aum with three null blobs (NO-ANALYTICS), an approved allocator, a verified both account and an admin with the allocator role read a published strategy and the allocator gets no row for a draft, private, pending_review or archived strategy (ALLOC-PUB, ALLOC-DRAFT, BOTH-PUB, ADMIN-ALLOC), no signed-in viewer, a verified manager, an unapproved allocator, a half-approved both account and an admin with the manager role get no row (NO-VIEWER, NEG-MANAGER, NEG-UNAPPROVED, NEG-BOTH-HALF, NEG-ADMIN-MANAGER), an unknown id and an unauthorised id answer the same empty way (SAME-EMPTY), one batch call returns exactly the admitted ids (BATCH), and all 54 role, status and admin combinations are answered exactly as the literal parity table says (PARITY).';
END $$;

ROLLBACK;
