-- 20261222010000_draft_sweep_keeps_key_with_holdings.sql
-- ============================================================================
-- Phase 294 KEYREMOVAL (KEY-02), follow-up to 20261221120000.
--
-- WHAT IT DOES. A key with holdings is kept when a wizard draft on it is discarded:
-- delete_api_key_if_unreferenced returns 0 for a key that has an allocator_holdings row,
-- with the clause its sibling cleanup_abandoned_wizard_drafts already has.
--
-- RE-BASED on the newest definition across all migrations, 20261221120000 STEP 14. The only
-- change to the body is the SWEEP-HOLDINGS block, after the row lock and the strategy-link
-- check and before either removal branch. Signature, SECURITY DEFINER, search_path,
-- lock_timeout, owner gate, return type and ACL are as shipped.
--
-- WHY AFTER THE LOCK. An insert of a holdings row takes the foreign key's share lock on the
-- key row, so it either commits before this function's FOR UPDATE is granted, and the clause
-- (a new statement, a fresh snapshot) sees it, or it waits. REASONED, NOT MEASURED (two
-- backends; the gate corpus runs one session).
--
-- OTHER CALLERS OF THE PRIVATE WRITER _tombstone_api_key, read for the same clause:
-- cleanup_abandoned_wizard_drafts has it, in its cursor and again after the row lock;
-- delete_allocator_api_key is the owner's own confirmed delete, which keeps the holdings and
-- must not refuse on them (P-10).
--
-- No table, policy, grant or row changes, and nothing here reads data at apply time, so a
-- schema-only database applies this file as cleanly as PROD. No figure moves (P-12).
--
-- Transaction style: NO explicit transaction statements (Supabase wraps each migration).
--
-- VAC-04 ACKNOWLEDGEMENT, the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies <new snapshot> <origin/main snapshot>
-- for delete_api_key_if_unreferenced. It is origin/main's body standing in for PROD, and is
-- earned only if VAC-04 on the PR reports the same hash.
--
-- prod-body-ack: bd722bc3a45accf3e52983076fd9e2b56a8096009277c38d04d09a60d965ee72
-- ============================================================================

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

  -- SWEEP-HOLDINGS: a key that carries holdings is a connected account, not a leftover of the draft, so it is left
  -- alone. The same clause cleanup_abandoned_wizard_drafts has.
  IF EXISTS (SELECT 1 FROM public.allocator_holdings h WHERE h.api_key_id = p_api_key_id) THEN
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
  'Atomic orphan-key revoke (audit M-0347), re-based by Phase 294 KEYREMOVAL (KEY-02, CONTEXT [C8, OQ-4]). For the key it is allowed to touch, a live key the caller owns (or any live key for a service caller, auth.uid() NULL and role not anon), that feeds no strategy (strategies.api_key_id or any strategy_keys row) and carries no allocator_holdings row: a key with history (key-mode csv_daily_returns, api_key_nav_marks, or an allocator_equity_derived key_inputs row) is TOMBSTONED, a key without is hard-deleted. A tombstone, and a key with holdings, is left alone. Returns the number of keys whose credentials were removed, deleted or tombstoned: 1 or 0. Enqueues no compose.';


-- The ACL pair as shipped (CREATE OR REPLACE keeps it, so this restates and does not change it).
REVOKE ALL ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  TO authenticated, service_role;
