-- Rollback for 20261224056900_intro_request_reads.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the table-level grants that
-- were in force before the migration (supabase/schema/baseline.sql).

BEGIN;
SET LOCAL lock_timeout = '5s';
REVOKE SELECT ON TABLE public.contact_requests FROM anon, authenticated;
GRANT SELECT ON TABLE public.contact_requests TO anon, authenticated;
COMMIT;
