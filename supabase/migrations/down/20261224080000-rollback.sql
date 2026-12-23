-- Rollback for 20261224080000_intro_requests_written_by_the_server.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the INSERT grants that were
-- in force before the migration. The row policy was never changed.

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT INSERT (allocator_id, strategy_id, message, source, replacement_for, mandate_context,
              portfolio_snapshot, snapshot_status)
  ON TABLE public.contact_requests TO authenticated;
GRANT INSERT ON TABLE public.contact_requests TO anon;

COMMIT;
