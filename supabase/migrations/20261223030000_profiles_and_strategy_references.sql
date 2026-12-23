-- Migration: a profile is read by its owner and by a manager who received that person's intro
-- request, and a strategy is referenced only by a caller who may see it. Phase 305 ACCESSLOCK, PR-2.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- A. public.profiles
-- ------------------
-- SELECT is the caller's own row, plus the row of a person who requested an introduction to one of
-- the caller's strategies (the manager's intro list shows their name and company). anon reads no
-- row, and loses SELECT on every column that no policy reads. It keeps id, role, is_admin,
-- allocator_status and manager_status: policies on other tables read those as the caller, and a
-- missing column grant would turn their answer into an error. With no visible row they read nothing.
-- The other direction is left out on purpose: an allocator is not shown the manager's profile row,
-- because a manager's identity follows the strategy's disclosure tier and is served by the app.
-- Readers, measured 2026-12-23: every other profile read in src is the caller's own row or runs on
-- the admin client.
-- The check is a SECURITY DEFINER helper and not a subquery in the policy: contact_requests_insert
-- reads profiles, so a profiles policy that reads contact_requests recurses (42P17) and would refuse
-- every intro request. The helper answers only about the caller's own strategies.
--
-- B. Referencing a strategy
-- -------------------------
-- A signed-in caller adds a strategy to a portfolio, or records an outcome on it, only if it is
-- published, their own, or one the founder introduced them to (match_decisions 'sent_as_intro',
-- written by the server only). /api/bridge/outcome already requires that introduction, and it
-- outlives a later unpublish. One trigger function on both tables covers a new row and a row later
-- pointed at another strategy. Server code (no signed-in user) is not limited. The portfolio trigger's
-- name sorts after the two own-capital guards on purpose: BEFORE triggers fire in name order, and
-- those guards keep giving their own answer first.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP in the self-check: only the catalogue is read, so the
-- schema-only shared TEST database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261223030000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── A. profiles ──────────────────────────────────────────────────────────────
CREATE FUNCTION public.is_intro_requester_of_caller(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.contact_requests cr
      JOIN public.strategies s ON s.id = cr.strategy_id
     WHERE cr.allocator_id = p_profile_id
       AND s.user_id = auth.uid()
  );
$$;
COMMENT ON FUNCTION public.is_intro_requester_of_caller(uuid) IS
  'True when that person requested an introduction to one of the caller''s own strategies. Used by the profiles read policy (Phase 305).';
REVOKE ALL ON FUNCTION public.is_intro_requester_of_caller(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_intro_requester_of_caller(uuid) TO authenticated, service_role;

DROP POLICY profiles_read_public ON public.profiles;
CREATE POLICY profiles_read_own_or_intro_requester ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR public.is_intro_requester_of_caller(id));
COMMENT ON POLICY profiles_read_own_or_intro_requester ON public.profiles IS
  'A signed-in user reads their own profile, and the profile of a person who requested an introduction to one of their strategies. Phase 305.';

DO $grants$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = 'public.profiles'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND a.attname IN ('id', 'role', 'is_admin', 'allocator_status', 'manager_status')
     AND has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT');
  REVOKE SELECT ON TABLE public.profiles FROM anon;
  IF v_cols IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (%s) ON TABLE public.profiles TO anon', v_cols);
  END IF;
END
$grants$;

-- ── B. referencing a strategy ────────────────────────────────────────────────
CREATE FUNCTION public.guard_strategy_reference()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_caller UUID := auth.uid();
BEGIN
  -- Server code has no signed-in user. An outcome may name a decision instead of a strategy.
  -- The message is the same for a strategy that does not exist.
  IF v_caller IS NULL OR NEW.strategy_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.strategy_id IS NOT DISTINCT FROM OLD.strategy_id THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.strategies s
                  WHERE s.id = NEW.strategy_id
                    AND (s.status = 'published' OR s.user_id = v_caller))
     AND NOT EXISTS (SELECT 1 FROM public.match_decisions d
                      WHERE d.strategy_id = NEW.strategy_id
                        AND d.allocator_id = v_caller
                        AND d.decision = 'sent_as_intro') THEN
    RAISE EXCEPTION 'this strategy is not available to you'
      USING ERRCODE = 'insufficient_privilege', HINT = 'strategy_not_available';
  END IF;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION public.guard_strategy_reference() IS
  'A signed-in caller references only a published strategy, their own, or one the founder introduced them to. On bridge_outcomes and portfolio_strategies. Phase 305.';
REVOKE ALL ON FUNCTION public.guard_strategy_reference() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER bridge_outcomes_guard_strategy_reference
  BEFORE INSERT OR UPDATE OF strategy_id ON public.bridge_outcomes
  FOR EACH ROW EXECUTE FUNCTION public.guard_strategy_reference();
CREATE TRIGGER trg_portfolio_strategies_strategy_reference
  BEFORE INSERT OR UPDATE OF strategy_id ON public.portfolio_strategies
  FOR EACH ROW EXECUTE FUNCTION public.guard_strategy_reference();

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(p.polname, ', ') INTO v_bad
    FROM pg_policy p
   WHERE p.polrelid = 'public.profiles'::regclass AND p.polcmd IN ('r', '*')
     AND p.polname <> 'profiles_read_own_or_intro_requester';
  IF v_bad IS NOT NULL OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.profiles'::regclass) THEN
    RAISE EXCEPTION 'migration 20261223030000 failed: public.profiles has another read policy (%), or row-level security is off', coalesce(v_bad, 'none');
  END IF;

  SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO v_bad
    FROM pg_attribute a
   WHERE a.attrelid = 'public.profiles'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND a.attname NOT IN ('id', 'role', 'is_admin', 'allocator_status', 'manager_status')
     AND has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'migration 20261223030000 failed: anon can still SELECT public.profiles (%)', v_bad;
  END IF;

  IF has_function_privilege('anon', 'public.is_intro_requester_of_caller(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.is_intro_requester_of_caller(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261223030000 failed: is_intro_requester_of_caller must be callable by authenticated and not by anon';
  END IF;
END
$verify$;

COMMIT;
