-- Migration: what was reviewed stays as it was reviewed.
-- Phase 305 ACCESSLOCK.
--
-- A strategy is reviewed before it is published. The row policy lets its owner update the row in every
-- state, and the review looked at more than the few columns the edit form saves.
--
-- A. public.strategies: while a strategy is published or pending review, its owner changes only the columns
--    listed in guard_reviewed_strategy_columns. Every other column is locked, so a column added later
--    is locked until someone adds it to the list. That covers what the figures are computed from (the linked
--    key, the asset class, the return basis, the start date) and what the strategy is (its name, codename,
--    source, tier, tenant). To change one of them the owner archives the strategy, changes it and submits
--    it for review again.
--    One exception, key renewal: the linked key may be replaced by another key of the SAME exchange account, because
--    credentials expire and most venues renew them as a new key. What counts is the account id our server stored
--    when it checked the key, or its mark that one key shares the other's account. No client role writes api_keys.
--    An unknown account is refused.
--    The category may be changed but not emptied, because an empty one tells the CSV route that the strategy
--    was never classified.
-- B. public.strategy_keys: a composite's member keys are written by set_wizard_composite_members alone,
--    which accepts drafts only and runs with its owner's rights. The client role keeps SELECT.
--
-- NOT LIMITED: the service role, SECURITY DEFINER functions, foreign key actions and the erasure. They do
-- not run as `authenticated`. That is the admin review, key removal and reconnect, the nightly jobs, the wizard's
-- finalize functions and sanitize_user.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
-- ⛔ DELIBERATELY NO DATA-READING STEP. No row is changed. The behaviour is proved by
-- supabase/tests/test_strategy_owner_limits.sql.
--
-- Rollback: supabase/migrations/down/20261224056010-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.guard_reviewed_strategy_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  -- What the owner still edits: the state itself, what the edit form saves, the contact address and the ownership mark.
  -- draft_edited_at belongs to its own trigger.
  v_owner_may text[] := ARRAY[
    'status', 'review_note', 'description', 'category_id', 'strategy_types', 'subtypes', 'markets',
    'supported_exchanges', 'leverage_range', 'aum', 'max_capacity', 'public_contact_email', 'capital_ownership',
    'draft_edited_at'];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  -- Key renewal: another key of the same exchange account, by what the server stored on both keys.
  IF NEW.api_key_id IS DISTINCT FROM OLD.api_key_id AND EXISTS (
    SELECT 1
      FROM public.api_keys o
      JOIN public.api_keys n ON n.user_id = o.user_id AND n.exchange = o.exchange
     WHERE o.id = OLD.api_key_id AND n.id = NEW.api_key_id AND o.user_id = OLD.user_id
       AND (COALESCE(n.account_shared_with_api_key_id, n.id) = COALESCE(o.account_shared_with_api_key_id, o.id)
            -- An MT5 login names an account only together with its broker server.
            OR (n.venue_account_id = o.venue_account_id
                AND (n.exchange <> 'mt5' OR n.venue_server = o.venue_server)))) THEN
    v_owner_may := v_owner_may || 'api_key_id'::text;
  END IF;
  IF OLD.status IN ('published', 'pending_review')
     AND (to_jsonb(NEW) - v_owner_may IS DISTINCT FROM to_jsonb(OLD) - v_owner_may
          -- An empty category means "never classified": the CSV route then writes the asset class for the owner.
          OR (OLD.category_id IS NOT NULL AND NEW.category_id IS NULL)) THEN
    RAISE EXCEPTION 'this strategy is published or in review; archive it to change this'
      USING ERRCODE = 'insufficient_privilege', HINT = 'strategy_reviewed_locked';
  END IF;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION public.guard_reviewed_strategy_columns() IS
  'While a strategy is published or pending review, a client role changes only the columns listed in the function, and the linked key only to another key of the same exchange account. Phase 305.';
REVOKE ALL ON FUNCTION public.guard_reviewed_strategy_columns() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_reviewed_strategy_columns_trigger
  BEFORE UPDATE ON public.strategies
  FOR EACH ROW EXECUTE FUNCTION public.guard_reviewed_strategy_columns();

REVOKE INSERT, UPDATE, DELETE ON TABLE public.strategy_keys FROM anon, authenticated;

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
BEGIN
  IF has_any_column_privilege('authenticated', 'public.strategy_keys', 'INSERT, UPDATE')
     OR has_table_privilege('authenticated', 'public.strategy_keys', 'DELETE')
     OR NOT has_table_privilege('authenticated', 'public.strategy_keys', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.strategy_keys', 'INSERT') THEN
    RAISE EXCEPTION 'migration 20261224056010 failed: strategy_keys must be read-only for authenticated and writable by service_role';
  END IF;
END
$verify$;

COMMIT;
