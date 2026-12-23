-- Migration: an account that waits for approval creates no strategy and no share link.
-- Phase 305 ACCESSLOCK.
--
-- The dashboard, the onboarding page and every route that creates a strategy already require an approved
-- account (src/lib/approval.ts). The database asked only for ownership. Nothing before approval needs a
-- strategy: a new account lands on /pending-approval, and /onboarding sends it there too.
--
-- require_approved_caller() reads the same rule as isProfileApproved(): an admin, a verified allocator, a
-- verified manager, or, for the role `both`, both. A session with no signed-in user (the service role, the nightly
-- jobs, the partner import) is not limited.
--   strategies       on INSERT, which also covers finalize_csv_strategy_with_returns.
--   strategy_shares  on INSERT and when a revoked link is switched on again, which covers create_strategy_share
--                    and a direct write. Revoking a link stays open to every owner.
-- Existing strategies and links are not touched.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
-- ⛔ DELIBERATELY NO DATA-READING STEP. No row is changed. The behaviour is proved by
-- supabase/tests/test_strategy_owner_limits.sql.
--
-- Rollback: supabase/migrations/down/20261224056020-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.require_approved_caller()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_caller UUID := auth.uid();
BEGIN
  IF v_caller IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = v_caller
          AND (p.is_admin
               OR (p.role = 'allocator' AND p.allocator_status = 'verified')
               OR (p.role = 'manager' AND p.manager_status = 'verified')
               OR (p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'))) THEN
    RAISE EXCEPTION 'this account is waiting for approval'
      USING ERRCODE = 'insufficient_privilege', HINT = 'account_not_approved';
  END IF;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION public.require_approved_caller() IS
  'A signed-in caller needs an approved account, by the rule of isProfileApproved(). On INSERT of strategies, and when a strategy share is created or switched on again. Phase 305.';
REVOKE ALL ON FUNCTION public.require_approved_caller() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER strategies_require_approved_caller
  BEFORE INSERT ON public.strategies
  FOR EACH ROW EXECUTE FUNCTION public.require_approved_caller();
CREATE TRIGGER strategy_shares_require_approved_caller
  BEFORE INSERT OR UPDATE OF revoked_at ON public.strategy_shares
  FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE FUNCTION public.require_approved_caller();

COMMIT;
