-- Rollback for 20261224056800_upload_keeps_its_label.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path.

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER guard_upload_label_trigger ON public.strategy_verifications;
DROP FUNCTION public.guard_upload_label();
COMMIT;
