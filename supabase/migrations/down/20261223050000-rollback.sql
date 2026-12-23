-- Rollback for 20261223050000_narrow_client_column_reads.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the grants that were in force before.

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT SELECT (review_note, wizard_session_id, public_contact_email, tenant_id, partner_tag, fingerprint)
  ON TABLE public.strategies TO anon;
REVOKE SELECT ON TABLE public.contact_requests FROM anon, authenticated;
GRANT SELECT ON TABLE public.contact_requests TO anon, authenticated;

COMMIT;
