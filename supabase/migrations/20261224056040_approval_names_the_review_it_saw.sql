-- Migration: an approval applies to the submission the reviewer saw, and to no other.
-- Phase 305 ACCESSLOCK.
--
-- Approving asked only that the strategy is pending review. Its owner may withdraw, edit, delete and submit
-- again at any time, so the content could be newer than the page the reviewer read.
--
-- strategies.review_version is a random value. The trigger below is its only writer: whatever a caller sends
-- is replaced. A new value is drawn when a row is inserted, when a strategy enters review, and when anything
-- in it changes while it is in review. The review page shows a strategy with its value, sends it back, and
-- the approving UPDATE in /api/admin/strategy-review requires it. That route is the only code that publishes
-- a strategy, and guard_strategies_publish_transition refuses it to every client role.
-- Random and not counted, because a row that is deleted and inserted again would start a count anew.
--
-- NOT A CHANGE of the strategy: review_note, and the columns that only jobs and triggers write.
--
-- strategies.figures_inputs_changed_at is the time of the last change of what the figures are computed from: the
-- linked key, the asset class, the return basis. The same trigger writes it. A change does not recompute by itself, so
-- the stored figures can be older than the strategy that is submitted. The route refuses an approval until they were
-- computed after that change. Taking a key off changes no figure and is not counted, because without a key nothing
-- recomputes. The member keys of a composite carry their own created_at, which the route compares too.
-- No role but service_role reads the two columns: they get no column grant.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
-- The volatile default rewrites the table once, under the lock ALTER TABLE takes anyway; strategies is small. It gives
-- every existing row its value, so a strategy that is in review now can be approved after a reload of the page.
-- The behaviour is proved by supabase/tests/test_strategy_owner_limits.sql.
--
-- Rollback: supabase/migrations/down/20261224056040-rollback.sql (manual, off the apply path). Put the app back first.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.strategies ADD COLUMN review_version UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.strategies ADD COLUMN figures_inputs_changed_at TIMESTAMPTZ;
COMMENT ON COLUMN public.strategies.figures_inputs_changed_at IS
  'When the linked key, asset class or return basis last changed. Written by stamp_strategy_review_version() alone; an approval needs figures computed later. Phase 305.';
COMMENT ON COLUMN public.strategies.review_version IS
  'Which content a review saw. Written by stamp_strategy_review_version() alone; required by the approving UPDATE. Phase 305.';

-- SECURITY INVOKER on purpose: it only sets a column of the row being written.
CREATE FUNCTION public.stamp_strategy_review_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  c_not_reviewed CONSTANT text[] := ARRAY[
    'review_version', 'figures_inputs_changed_at', 'review_note', 'fingerprint', 'draft_edited_at'];
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := to_jsonb(OLD);
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (
       NEW.status = 'pending_review'
       AND v_new - c_not_reviewed IS DISTINCT FROM v_old - c_not_reviewed) THEN
    NEW.review_version := OLD.review_version;
  ELSE
    NEW.review_version := gen_random_uuid();
  END IF;
  NEW.figures_inputs_changed_at := CASE
    WHEN TG_OP = 'INSERT' THEN NULL
    WHEN v_new -> 'asset_class' IS DISTINCT FROM v_old -> 'asset_class'
      OR v_new -> 'returns_denominator_config' IS DISTINCT FROM v_old -> 'returns_denominator_config'
      OR (v_new ->> 'api_key_id' IS NOT NULL AND v_new ->> 'api_key_id' IS DISTINCT FROM v_old ->> 'api_key_id')
      THEN clock_timestamp()
    ELSE OLD.figures_inputs_changed_at
  END;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION public.stamp_strategy_review_version() IS
  'Draws strategies.review_version anew on insert, on entering review and on any change while in review, and stamps figures_inputs_changed_at. Phase 305.';
REVOKE ALL ON FUNCTION public.stamp_strategy_review_version() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER stamp_strategy_review_version_trigger
  BEFORE INSERT OR UPDATE ON public.strategies
  FOR EACH ROW EXECUTE FUNCTION public.stamp_strategy_review_version();

COMMIT;
