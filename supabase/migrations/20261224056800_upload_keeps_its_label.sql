-- Migration: a strategy that began as an uploaded file keeps its upload label
-- Phase 305 ACCESSLOCK.
--
-- The public label is the newest strategy_verifications row (get_published_trust_signals). From now on the
-- table itself refuses an "api_verified" row for a strategy that has a "csv_uploaded" row, for every writer.
-- To use an API key, the owner submits a new strategy. Existing rows stay.
--
-- 22023: finalize-wizard shows it as "this draft is not in a finalizable state", with no retry.
--
-- Rollback: supabase/migrations/down/20261224056800-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.guard_upload_label()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.strategy_verifications v
     WHERE v.strategy_id = NEW.strategy_id AND v.trust_tier = 'csv_uploaded') THEN
    RAISE EXCEPTION 'this strategy uses an uploaded file; submit a new strategy to use an API key'
      USING ERRCODE = 'invalid_parameter_value', HINT = 'strategy_uses_uploaded_file';
  END IF;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION public.guard_upload_label() IS
  'Refuses an api_verified row for a strategy that has a csv_uploaded row. Phase 305.';
REVOKE ALL ON FUNCTION public.guard_upload_label() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_upload_label_trigger
  BEFORE INSERT OR UPDATE OF trust_tier ON public.strategy_verifications
  FOR EACH ROW WHEN (NEW.trust_tier = 'api_verified')
  EXECUTE FUNCTION public.guard_upload_label();

COMMIT;
