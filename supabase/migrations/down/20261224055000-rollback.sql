-- ============================================================================
-- ROLLBACK for 20261224055000_draft_sweep_spares_submitted_and_older_key.sql
-- Phase 294 KEYREMOVAL (KEY-02).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs this
-- file unless a person does, after the marker query below has named the database.
--
-- WHAT IT UNDOES. It puts back the body of public.cleanup_abandoned_wizard_drafts() that
-- 20261224052000 shipped, byte for byte. It restores the old comment too; the ACL
-- never changed. It also drops the trigger, its function and strategies.draft_edited_at, whose stamps are lost.
--
-- WHAT ROLLING BACK COSTS. The nightly sweep can again take a strategy that was submitted
-- before and became a draft again, any draft 7 days after it was created, and a key that was
-- connected before the abandoned draft that used it. None of them can be recovered.
--
-- THE MIGRATION LEDGER ROW IS LEFT IN PLACE. To re-apply the migration, delete the row for
-- version 20261224055000 in the same change that re-applies it.
--
-- Before running, name the database:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.cleanup_abandoned_wizard_drafts()
  RETURNS TABLE(deleted_drafts int, swept_keys int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
  SET lock_timeout = '3s'
AS $$
DECLARE v_candidate_keys uuid[];
  v_key uuid;
BEGIN
  -- 1. Capture composite member key ids BEFORE the CASCADE removes strategy_keys.
  SELECT array_agg(DISTINCT sk.api_key_id)
    INTO v_candidate_keys
    FROM strategy_keys sk
    JOIN strategies s ON s.id = sk.strategy_id
   WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL
     AND s.created_at < now() - interval '7 days';

  -- 2. Atomic single DELETE of the drafts; RETURNING adds single-key api_key_ids.
  WITH doomed AS (
    DELETE FROM strategies
     WHERE source='wizard' AND status='draft' AND review_note IS NULL
       AND created_at < now() - interval '7 days'
     RETURNING id, api_key_id
  )
  SELECT count(*)::int,
         COALESCE(v_candidate_keys, '{}') || COALESCE(array_remove(array_agg(api_key_id), NULL), '{}')
    INTO deleted_drafts, v_candidate_keys
    FROM doomed;

  -- 3. Sweep the candidate keys one by one, in id order: skip a key that is in use, LOCK the row of any other, check it
  --    AGAIN, then remove it. A link (strategies.api_key_id or a strategy_keys row) and a holdings row each take a share
  --    lock on the key row, so one still in flight makes the lock wait, and the second check, a new statement with a fresh
  --    snapshot, sees it once it has committed. The first check only keeps the sweep from locking a key it would keep. A
  --    key with a book history is tombstoned, never erased (Phase 294, KEY-02); one without is hard-deleted. A tombstone
  --    is left as it is. Each key is locked by its own statement: a FOR UPDATE cursor over all of them silently drops a
  --    row that an earlier delete in this loop changed (account_shared_with_api_key_id is ON DELETE SET NULL).
  swept_keys := 0;
  FOR v_key IN
    SELECT DISTINCT c FROM unnest(v_candidate_keys) AS c ORDER BY c
  LOOP
    CONTINUE WHEN public._api_key_feeds_strategy(v_key)
       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key);
    PERFORM 1 FROM api_keys k WHERE k.id = v_key AND k.deleted_at IS NULL FOR UPDATE OF k;
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN public._api_key_feeds_strategy(v_key)
       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key);
    IF public._api_key_has_history(v_key) THEN
      PERFORM public._tombstone_api_key(v_key);
    ELSE
      DELETE FROM api_keys WHERE id = v_key;
    END IF;
    swept_keys := swept_keys + 1;
  END LOOP;
  RETURN NEXT;
END $$;

COMMENT ON FUNCTION public.cleanup_abandoned_wizard_drafts() IS
  'CLEAN-01 + CLEAN-02, re-based by Phase 294 KEYREMOVAL (KEY-02, CONTEXT [C8, OQ-4]): atomically DELETE abandoned wizard drafts (source=wizard, status=draft, review_note IS NULL, created_at < now() - 7 days, LOCKED 7d policy) and sweep their now-orphaned api_keys in ONE transaction. Member keys are captured BEFORE the strategy_keys CASCADE; the sweep spares any key still referenced by strategies.api_key_id, strategy_keys, or allocator_holdings. A swept key with NO history is hard-deleted; a swept key WITH a history (key-mode csv_daily_returns, api_key_nav_marks, or an allocator_equity_derived key_inputs row) is TOMBSTONED, never erased. swept_keys counts both (credentials removed either way). Enqueues no compose. Never sets the sanitize signal; never reuses the single-axis orphan-revoke RPC. service_role only (cron).';

DROP TRIGGER stamp_strategy_draft_edit_trigger ON public.strategies;
DROP FUNCTION public.stamp_strategy_draft_edit();
ALTER TABLE public.strategies DROP COLUMN draft_edited_at;

COMMIT;
