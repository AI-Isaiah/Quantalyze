-- ============================================================================
-- ROLLBACK for 20261222010000_draft_sweep_keeps_key_with_holdings.sql
-- Phase 294 KEYREMOVAL (KEY-02).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs this
-- file unless a person does, after the marker query below has named the database.
--
-- WHAT IT UNDOES. It puts back the body of public.delete_api_key_if_unreferenced(uuid) that
-- 20261221120000 STEP 14 shipped, byte for byte, with its comment and ACL.
--
-- WHAT ROLLING BACK COSTS. The function no longer looks at allocator_holdings, so a key with
-- holdings is no longer kept when a draft on it is discarded.
--
-- THE MIGRATION LEDGER ROW IS LEFT IN PLACE. To re-apply the migration, delete the row for
-- version 20261222010000 in the same change that re-applies it.
--
-- Before running, name the database:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.delete_api_key_if_unreferenced(
  p_api_key_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '3s'
AS $$
DECLARE
  v_deleted integer := 0;
  v_locked  uuid;
  v_linked  boolean;
BEGIN
  SELECT id INTO v_locked
    FROM public.api_keys
   WHERE id = p_api_key_id
     AND deleted_at IS NULL
     -- Dual-mode owner gate (M-0347): the caller owns the key, OR the caller is
     -- a trusted non-end-user service context. auth.uid() IS NULL identifies a
     -- no-`sub` JWT (service_role, whether its claims are populated or bare).
     -- The `auth.role() IS DISTINCT FROM 'anon'` clause is defense-in-depth
     -- (rls-auditor MED-8): even if a future migration regressed EXECUTE to
     -- anon, an anon caller (role='anon', auth.uid() NULL) still could NOT reach
     -- the cross-user arm. It is TRUE for both claimed ('service_role') and bare
     -- (NULL role) service callers, so the cleanup-wizard-drafts cron is
     -- unaffected. The primary gate remains the REVOKE FROM anon below.
     AND (
       user_id = auth.uid()
       OR (auth.uid() IS NULL AND auth.role() IS DISTINCT FROM 'anon')
     )
     FOR UPDATE;
  IF v_locked IS NULL THEN
    RETURN 0;
  END IF;

  -- SWEEP-LINKED: a key a strategy reads (single link or composite member) is left alone.
  v_linked := public._api_key_feeds_strategy(p_api_key_id);
  IF v_linked THEN
    RETURN 0;
  END IF;

  -- SWEEP-HISTORY-BRANCH (single key): a key with history is tombstoned, never erased.
  IF public._api_key_has_history(p_api_key_id) THEN
    IF public._tombstone_api_key(p_api_key_id) THEN
      RETURN 1;
    END IF;
    RETURN 0;
  END IF;

  DELETE FROM public.api_keys
   WHERE id = p_api_key_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

COMMENT ON FUNCTION public.delete_api_key_if_unreferenced(uuid) IS
  'Atomic orphan-key revoke (audit M-0347), re-based by Phase 294 KEYREMOVAL (KEY-02, CONTEXT [C8, OQ-4]). For the key it is allowed to touch, a live key the caller owns (or any live key for a service caller, auth.uid() NULL and role not anon), that feeds no strategy (strategies.api_key_id or any strategy_keys row): a key with history (key-mode csv_daily_returns, api_key_nav_marks, or an allocator_equity_derived key_inputs row) is TOMBSTONED, a key without is hard-deleted. A tombstone is left alone. Returns the number of keys whose credentials were removed, deleted or tombstoned: 1 or 0. Enqueues no compose.';


REVOKE ALL ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  TO authenticated, service_role;

COMMIT;
