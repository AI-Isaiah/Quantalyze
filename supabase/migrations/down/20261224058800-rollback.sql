-- Rollback for 20261224058800_clear_erased_log_details.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. Details that were already removed do not come back.
-- Take the call out of the approve route first, or an approval stays open with an error.
BEGIN;
DROP FUNCTION IF EXISTS public.clear_erased_log_details(UUID);
COMMIT;
