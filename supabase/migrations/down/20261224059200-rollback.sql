-- Rollback for 20261224059200_deletion_request_insert_columns.sql (Phase 308 TRUEPANELS).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the INSERT grants that were in
-- force before the migration (supabase/schema/baseline.sql) and drops the index. No row changes.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS public.data_deletion_requests_one_open;
REVOKE INSERT (user_id) ON TABLE public.data_deletion_requests FROM authenticated;
GRANT INSERT ON TABLE public.data_deletion_requests TO anon, authenticated;

COMMIT;
