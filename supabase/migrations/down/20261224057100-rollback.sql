-- Rollback for 20261224057100_intro_request_columns.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the column grants that
-- 20261224056900_intro_request_reads.sql left in force: every column but admin_note, both roles.

BEGIN;
SET LOCAL lock_timeout = '5s';
REVOKE SELECT ON TABLE public.contact_requests FROM anon, authenticated;
GRANT SELECT (id, allocator_id, strategy_id, message, status, created_at, responded_at, founder_notes,
              allocation_amount, tenant_id, partner_tag, mandate_context, portfolio_snapshot, source,
              replacement_for, snapshot_status)
  ON TABLE public.contact_requests TO anon, authenticated;
COMMIT;
