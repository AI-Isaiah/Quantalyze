-- Rollback for 20261223010000_tighten_direct_database_access.sql (Phase 305 ACCESSLOCK, PR-1).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the grants and the policy
-- that were in force before the migration, which is the wider access Phase 305 removed.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER POLICY position_snapshots_read ON public.position_snapshots
  TO PUBLIC
  USING (
    EXISTS (
      SELECT 1 FROM public.strategies s
       WHERE s.id = position_snapshots.strategy_id
         AND (s.status = 'published' OR s.user_id = auth.uid())
    )
  );
COMMENT ON POLICY position_snapshots_read ON public.position_snapshots IS
  'Allocators reading published strategies they hold AND managers reading their own. Mirrors 002_rls_policies.sql:35-42 strategy_analytics pattern. See migration 034.';
GRANT SELECT, INSERT, REFERENCES, DELETE, UPDATE ON TABLE public.position_snapshots TO anon;

GRANT EXECUTE ON FUNCTION public.transition_strategy_verification(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.increment_user_session_count(uuid, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stamp_first_bridge_surfaced(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stamp_first_sync_success(uuid) TO anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON FUNCTIONS TO anon, authenticated;

GRANT UPDATE ON TABLE public.contact_requests TO anon, authenticated;
REVOKE INSERT ON TABLE public.contact_requests FROM authenticated;
GRANT INSERT ON TABLE public.contact_requests TO authenticated;

COMMIT;
