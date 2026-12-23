-- Test: who reads a profile, and which strategies a signed-in caller can reference
-- (Phase 305 ACCESSLOCK, PR-2).
-- Guards migration 20261223030000_profiles_and_strategy_references.sql.
--
-- WHY THIS FILE EXISTS. The app reads one other person's profile with the signed-in client: a
-- manager's intro list shows who asked. Everything else is the caller's own row. And a signed-in
-- caller references only a strategy they may see. This gate re-reads both rules on every run.
--
-- THE FOURTEEN ARMS, in the order they run (the mutation runner reads the arm that raised FIRST):
--   PR-ANON-ROW, PR-ANON-COL   a visitor reads no profile row, and holds SELECT only on the five
--                    columns that policies on other tables read as the caller.
--   PR-STRANGER      a signed-in user reads no unrelated person's profile.
--   PR-SELF          a signed-in user reads their own.
--   PR-REQUESTER     a manager reads the profile of a person who requested an introduction.
--   PR-NOT-BACK      that person does not read the manager's.
--   PR-INTRO-INSERT  an approved allocator still creates an intro request: the insert policy reads
--                    profiles, so a profiles policy that read contact_requests would recurse.
--   REF-OUTCOME      an outcome on a strategy that is neither published nor the caller's is refused.
--   REF-PUBLISHED, REF-INTRODUCED, REF-OWN   published, introduced and own strategies are accepted.
--   REF-REPOINT      an existing outcome cannot be pointed at a refused strategy.
--   REF-PORTFOLIO    the same rule holds for a portfolio position.
--   REF-SERVER       a session with no signed-in user (server code) is not limited.
--
-- pgTAP is NOT installed (CLAUDE.md): plain PL/pgSQL with RAISE. One transaction, ending in ROLLBACK,
-- so nothing is left behind.
--
-- Usage: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_profiles_and_strategy_references.sql
--
-- Twin schema: scripts/mutation-runner/GRAMMAR.md.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql","scripts/pg-lane/fixtures/23-fixture-contact-requests.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","scripts/pg-lane/fixtures/43-fixture-intro-authz-stand-ins.sql","supabase/migrations/20260405061912_rls_policies.sql","supabase/migrations/20260512182319_profiles_rls_hardening.sql","supabase/migrations/20261110150000_intro_path_authz_hardening.sql","scripts/pg-lane/fixtures/52-fixture-portfolio-grants.sql","scripts/pg-lane/fixtures/40-fixture-match-decisions-bridge-outcomes.sql","supabase/migrations/20261223030000_profiles_and_strategy_references.sql"]}

BEGIN;

CREATE FUNCTION pg_temp.pr_user(p_role text, p_alloc text) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000', 'test-profileref-' || v_id || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email, role)
  VALUES (v_id, 'profileref', 'test-profileref-' || v_id || '@quantalyze.test', p_role)
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, display_name = EXCLUDED.display_name;
  UPDATE public.profiles SET allocator_status = p_alloc WHERE id = v_id;
  INSERT INTO public.investor_attestations (user_id, version) VALUES (v_id, 'profileref-test');
  RETURN v_id;
END
$f$;

CREATE FUNCTION pg_temp.pr_strategy(p_owner uuid, p_status text) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.strategies (user_id, name, status, strategy_types, subtypes, markets, supported_exchanges)
  VALUES (p_owner, 'profileref strategy', p_status, '{}', '{}', '{}', ARRAY['binance'])
  RETURNING id INTO v_id;
  RETURN v_id;
END
$f$;

-- How many profile rows of p_id the caller reads.
CREATE FUNCTION pg_temp.pr_reads(p_role text, p_sub uuid, p_id uuid) RETURNS integer
LANGUAGE plpgsql AS $f$
DECLARE
  v_n integer;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_sub IS NULL THEN '' ELSE json_build_object('sub', p_sub::text, 'role', p_role)::text END, true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  SELECT count(*) INTO v_n FROM public.profiles WHERE id = p_id;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_n;
END
$f$;

-- Runs one statement as a signed-in user, or as the connecting role when p_sub is NULL. Returns 'ok',
-- or SQLSTATE and hint. The handler only assigns; it raises no arm.
CREATE FUNCTION pg_temp.pr_try(p_sub uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_res  text := 'ok';
  v_hint text;
BEGIN
  IF p_sub IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
  END IF;
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    v_res := SQLSTATE || ':' || v_hint;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_res;
END
$f$;

DO $$
DECLARE
  u_manager   uuid;
  u_requester uuid;
  u_stranger  uuid;
  s_published uuid;
  s_other_pub uuid;
  s_draft     uuid;
  s_intro     uuid;
  s_own       uuid;
  p_folio     uuid := gen_random_uuid();
  c_outcome CONSTANT text := 'INSERT INTO public.bridge_outcomes (allocator_id, strategy_id, kind, rejection_reason) VALUES (%L, %L, ''rejected'', ''other'')';
  v_bad       text;
  v_res       text;
BEGIN
  u_manager   := pg_temp.pr_user('manager', 'newbie');
  u_requester := pg_temp.pr_user('allocator', 'verified');
  u_stranger  := pg_temp.pr_user('allocator', 'verified');
  s_published := pg_temp.pr_strategy(u_manager, 'published');
  s_other_pub := pg_temp.pr_strategy(u_manager, 'published');
  s_draft     := pg_temp.pr_strategy(u_manager, 'draft');
  s_intro     := pg_temp.pr_strategy(u_manager, 'draft');
  s_own       := pg_temp.pr_strategy(u_requester, 'draft');
  INSERT INTO public.contact_requests (allocator_id, strategy_id) VALUES (u_requester, s_published);
  INSERT INTO public.match_decisions (allocator_id, strategy_id, decision, decided_by, kind)
  VALUES (u_requester, s_intro, 'sent_as_intro', u_manager, 'voluntary_add');
  INSERT INTO public.portfolios (id, user_id, name) VALUES (p_folio, u_requester, 'profileref');

  -- ===== ARM PR-ANON-ROW - a visitor reads no profile row =====
  -- RED-UNDER: add a read policy that admits every row.
  -- RED-UNDER-M: {"arm":"PR-ANON-ROW","apply":[{"kind":"sql","stmt":"CREATE POLICY profiles_twin_all ON public.profiles FOR SELECT USING (true)"}]}
  IF pg_temp.pr_reads('anon', NULL, u_manager) <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (PR-ANON-ROW): a visitor reads a profile row, expected none';
  END IF;

  -- ===== ARM PR-ANON-COL - a visitor holds SELECT on the five policy columns only =====
  -- RED-UNDER: GRANT SELECT on display_name TO anon.
  -- RED-UNDER-M: {"arm":"PR-ANON-COL","apply":[{"kind":"sql","stmt":"GRANT SELECT (display_name) ON public.profiles TO anon"}]}
  SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO v_bad
    FROM pg_attribute a
   WHERE a.attrelid = 'public.profiles'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND a.attname NOT IN ('id', 'role', 'is_admin', 'allocator_status', 'manager_status')
     AND has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (PR-ANON-COL): anon holds SELECT on more of public.profiles than policies need: %', v_bad;
  END IF;

  -- ===== ARM PR-STRANGER - a signed-in user reads no unrelated profile =====
  -- RED-UNDER: add a read policy for signed-in users that admits every row.
  -- RED-UNDER-M: {"arm":"PR-STRANGER","apply":[{"kind":"sql","stmt":"CREATE POLICY profiles_twin_signed_in ON public.profiles FOR SELECT TO authenticated USING (true)"}]}
  IF pg_temp.pr_reads('authenticated', u_stranger, u_manager) <> 0
     OR pg_temp.pr_reads('authenticated', u_stranger, u_requester) <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (PR-STRANGER): a signed-in user reads the profile of a person they have no intro request with';
  END IF;

  -- ===== ARM PR-SELF - a signed-in user reads their own profile =====
  -- WHY: every page load resolves the role from this row.
  -- RED-UNDER: drop the own-row half of the policy.
  -- RED-UNDER-M: {"arm":"PR-SELF","apply":[{"kind":"sql","stmt":"ALTER POLICY profiles_read_own_or_intro_requester ON public.profiles USING (public.is_intro_requester_of_caller(id))"}]}
  IF pg_temp.pr_reads('authenticated', u_stranger, u_stranger) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (PR-SELF): a signed-in user cannot read their own profile';
  END IF;

  -- ===== ARM PR-REQUESTER - a manager reads who requested an introduction =====
  -- RED-UNDER: drop the requester half of the policy: the intro list shows no name.
  -- RED-UNDER-M: {"arm":"PR-REQUESTER","apply":[{"kind":"sql","stmt":"ALTER POLICY profiles_read_own_or_intro_requester ON public.profiles USING (id = auth.uid())"}]}
  IF pg_temp.pr_reads('authenticated', u_manager, u_requester) <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (PR-REQUESTER): a manager cannot read the profile of a person who requested an introduction to their strategy';
  END IF;

  -- ===== ARM PR-NOT-BACK - the requester does not read the manager's profile =====
  -- WHY: a manager's identity follows the strategy's disclosure tier, which the app applies.
  -- RED-UNDER: make the helper answer in both directions.
  -- RED-UNDER-M: {"arm":"PR-NOT-BACK","apply":[{"kind":"sql","stmt":"CREATE OR REPLACE FUNCTION public.is_intro_requester_of_caller(p_profile_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $f$ SELECT EXISTS (SELECT 1 FROM public.contact_requests cr JOIN public.strategies s ON s.id = cr.strategy_id WHERE (cr.allocator_id = p_profile_id AND s.user_id = auth.uid()) OR (cr.allocator_id = auth.uid() AND s.user_id = p_profile_id)) $f$"}]}
  IF pg_temp.pr_reads('authenticated', u_requester, u_manager) <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (PR-NOT-BACK): an allocator reads the manager''s profile row after requesting an introduction';
  END IF;

  -- ===== ARM PR-INTRO-INSERT - an approved allocator still creates an intro request =====
  -- RED-UNDER: put the contact_requests read into the policy itself instead of the helper.
  -- RED-UNDER-M: {"arm":"PR-INTRO-INSERT","apply":[{"kind":"sql","stmt":"ALTER POLICY profiles_read_own_or_intro_requester ON public.profiles USING (id = auth.uid() OR EXISTS (SELECT 1 FROM public.contact_requests cr JOIN public.strategies s ON s.id = cr.strategy_id WHERE cr.allocator_id = profiles.id AND s.user_id = auth.uid()))"}]}
  -- The client roles hold no INSERT since 20261224080000. The grant is rolled back with this file;
  -- it lets the insert reach the two policies whose recursion this arm rules out.
  GRANT INSERT ON TABLE public.contact_requests TO authenticated;
  v_res := pg_temp.pr_try(u_requester, format('INSERT INTO public.contact_requests (allocator_id, strategy_id) VALUES (%L, %L)', u_requester, s_other_pub));
  IF v_res <> 'ok' THEN
    RAISE EXCEPTION 'TEST FAILED (PR-INTRO-INSERT): an approved, attested allocator could not create an intro request (%)', v_res;
  END IF;

  -- ===== ARM REF-OUTCOME - an outcome on a strategy the caller may not see is refused =====
  -- RED-UNDER: drop the trigger on bridge_outcomes.
  -- RED-UNDER-M: {"arm":"REF-OUTCOME","apply":[{"kind":"sql","stmt":"DROP TRIGGER bridge_outcomes_guard_strategy_reference ON public.bridge_outcomes"}]}
  v_res := pg_temp.pr_try(u_requester, format(c_outcome, u_requester, s_draft));
  IF v_res <> '42501:strategy_not_available' THEN
    RAISE EXCEPTION 'TEST FAILED (REF-OUTCOME): an outcome on a strategy that is neither published nor the caller''s answered %, expected 42501:strategy_not_available', v_res;
  END IF;

  -- ===== ARM REF-PUBLISHED - an outcome on a published strategy is accepted =====
  -- RED-UNDER: drop the published half of the guard.
  -- RED-UNDER-M: {"arm":"REF-PUBLISHED","apply":[{"kind":"edit","file":"supabase/migrations/20261223030000_profiles_and_strategy_references.sql","find":"(s.status = 'published' OR s.user_id = v_caller)","replace":"(s.user_id = v_caller)","occurrences":1}]}
  v_res := pg_temp.pr_try(u_requester, format(c_outcome, u_requester, s_published));
  IF v_res <> 'ok' THEN
    RAISE EXCEPTION 'TEST FAILED (REF-PUBLISHED): an outcome on a published strategy was refused (%)', v_res;
  END IF;

  -- ===== ARM REF-INTRODUCED - an outcome on a strategy the founder introduced is accepted =====
  -- WHY: /api/bridge/outcome requires that introduction, and the strategy may be unpublished by then.
  -- RED-UNDER: make the guard look for another decision.
  -- RED-UNDER-M: {"arm":"REF-INTRODUCED","apply":[{"kind":"edit","file":"supabase/migrations/20261223030000_profiles_and_strategy_references.sql","find":"d.decision = 'sent_as_intro'","replace":"d.decision = 'thumbs_up'","occurrences":1}]}
  v_res := pg_temp.pr_try(u_requester, format(c_outcome, u_requester, s_intro));
  IF v_res <> 'ok' THEN
    RAISE EXCEPTION 'TEST FAILED (REF-INTRODUCED): an outcome on a strategy the founder introduced was refused (%)', v_res;
  END IF;

  -- ===== ARM REF-OWN - the caller's own unpublished strategy is accepted =====
  -- RED-UNDER: drop the own half of the guard.
  -- RED-UNDER-M: {"arm":"REF-OWN","apply":[{"kind":"edit","file":"supabase/migrations/20261223030000_profiles_and_strategy_references.sql","find":"(s.status = 'published' OR s.user_id = v_caller)","replace":"(s.status = 'published')","occurrences":1}]}
  v_res := pg_temp.pr_try(u_requester, format(c_outcome, u_requester, s_own));
  IF v_res <> 'ok' THEN
    RAISE EXCEPTION 'TEST FAILED (REF-OWN): an outcome on the caller''s own strategy was refused (%)', v_res;
  END IF;

  -- ===== ARM REF-REPOINT - an existing outcome cannot be pointed at a refused strategy =====
  -- RED-UNDER: recreate the trigger for INSERT only.
  -- RED-UNDER-M: {"arm":"REF-REPOINT","apply":[{"kind":"sql","stmt":"DROP TRIGGER bridge_outcomes_guard_strategy_reference ON public.bridge_outcomes"},{"kind":"sql","stmt":"CREATE TRIGGER bridge_outcomes_guard_strategy_reference BEFORE INSERT ON public.bridge_outcomes FOR EACH ROW EXECUTE FUNCTION public.guard_strategy_reference()"}]}
  v_res := pg_temp.pr_try(u_requester, format('UPDATE public.bridge_outcomes SET strategy_id = %L WHERE allocator_id = %L AND strategy_id = %L', s_draft, u_requester, s_published));
  IF v_res <> '42501:strategy_not_available' THEN
    RAISE EXCEPTION 'TEST FAILED (REF-REPOINT): pointing an outcome at a strategy that is neither published nor the caller''s answered %, expected 42501:strategy_not_available', v_res;
  END IF;

  -- ===== ARM REF-PORTFOLIO - a portfolio position follows the same rule =====
  -- RED-UNDER: drop the trigger on portfolio_strategies.
  -- RED-UNDER-M: {"arm":"REF-PORTFOLIO","apply":[{"kind":"sql","stmt":"DROP TRIGGER trg_portfolio_strategies_strategy_reference ON public.portfolio_strategies"}]}
  v_res := pg_temp.pr_try(u_requester, format('INSERT INTO public.portfolio_strategies (portfolio_id, strategy_id) VALUES (%L, %L)', p_folio, s_draft));
  IF v_res <> '42501:strategy_not_available' THEN
    RAISE EXCEPTION 'TEST FAILED (REF-PORTFOLIO): a position on a strategy that is neither published nor the caller''s answered %, expected 42501:strategy_not_available', v_res;
  END IF;

  -- ===== ARM REF-SERVER - server code is not limited =====
  -- RED-UNDER: drop the no-signed-in-user exit of the guard.
  -- RED-UNDER-M: {"arm":"REF-SERVER","apply":[{"kind":"edit","file":"supabase/migrations/20261223030000_profiles_and_strategy_references.sql","find":"IF v_caller IS NULL OR NEW.strategy_id IS NULL THEN","replace":"IF NEW.strategy_id IS NULL THEN","occurrences":1}]}
  v_res := pg_temp.pr_try(NULL, format('INSERT INTO public.portfolio_strategies (portfolio_id, strategy_id) VALUES (%L, %L)', p_folio, s_draft));
  IF v_res <> 'ok' THEN
    RAISE EXCEPTION 'TEST FAILED (REF-SERVER): a session with no signed-in user could not add a position (%)', v_res;
  END IF;

  RAISE NOTICE 'ALL 14 ARMS EXECUTED (PR-ANON-ROW, PR-ANON-COL, PR-STRANGER, PR-SELF, PR-REQUESTER, PR-NOT-BACK, PR-INTRO-INSERT, REF-OUTCOME, REF-PUBLISHED, REF-INTRODUCED, REF-OWN, REF-REPOINT, REF-PORTFOLIO, REF-SERVER)';
END $$;

ROLLBACK;
