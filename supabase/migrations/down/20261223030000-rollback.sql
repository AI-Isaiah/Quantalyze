-- Rollback for 20261223030000_profiles_and_strategy_references.sql (Phase 305 ACCESSLOCK, PR-2).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the wider access that was in
-- force before.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER bridge_outcomes_guard_strategy_reference ON public.bridge_outcomes;
DROP TRIGGER trg_portfolio_strategies_strategy_reference ON public.portfolio_strategies;
DROP FUNCTION public.guard_strategy_reference();

DROP POLICY profiles_read_own_or_intro_requester ON public.profiles;
CREATE POLICY profiles_read_public ON public.profiles FOR SELECT USING ((id = auth.uid()) OR true);
DROP FUNCTION public.is_intro_requester_of_caller(uuid);
GRANT SELECT (id, display_name, company, description, website, avatar_url, role, manager_status,
              allocator_status, created_at, is_admin, preferences_updated_at, tenant_id, partner_tag)
  ON TABLE public.profiles TO anon;

COMMIT;
