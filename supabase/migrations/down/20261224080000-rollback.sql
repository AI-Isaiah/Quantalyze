-- Rollback for 20261224080000_intro_requests_written_by_the_server.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the INSERT grants and the
-- policy (the text of 20261110150000) that were in force before the migration.

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT INSERT (allocator_id, strategy_id, message, source, replacement_for, mandate_context,
              portfolio_snapshot, snapshot_status)
  ON TABLE public.contact_requests TO authenticated;
GRANT INSERT ON TABLE public.contact_requests TO anon;

CREATE POLICY contact_requests_insert ON public.contact_requests FOR INSERT WITH CHECK (
  allocator_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('allocator', 'both')
      AND (p.is_admin
           OR (p.role = 'allocator' AND p.allocator_status = 'verified')
           OR (p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified')))
  AND EXISTS (
    SELECT 1 FROM public.investor_attestations a
    WHERE a.user_id = auth.uid() AND a.attested_at IS NOT NULL));

COMMIT;
