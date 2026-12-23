-- ============================================================================
-- ROLLBACK for 20261224056200_blocked_draft_does_not_stop_the_sweep.sql
-- Phase 294 KEYREMOVAL (KEY-02).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs this
-- file unless a person does, after the marker query below has named the database.
--
-- WHAT IT UNDOES. It puts back public.cleanup_abandoned_wizard_drafts() as 20261224055000
-- shipped it, byte for byte, with its comment and its ACL, and drops the two indexes. No data changes.
--
-- WHAT ROLLING BACK COSTS. One draft that another row refuses to let go stops the whole
-- nightly cleanup again, for everyone, and so does one owner with so much to delete that the
-- call passes its statement timeout.
--
-- THE MIGRATION LEDGER ROW IS LEFT IN PLACE. To re-apply the migration, delete the row for
-- version 20261224056200 in the same change that re-applies it.
--
-- Before running, name the database:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
-- ============================================================================

BEGIN;

DROP INDEX public.strategies_api_key_idx;
DROP INDEX public.strategy_keys_api_key_idx;

DROP FUNCTION public.cleanup_abandoned_wizard_drafts();

CREATE OR REPLACE FUNCTION public.cleanup_abandoned_wizard_drafts()
  RETURNS TABLE(deleted_drafts int, swept_keys int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
  SET lock_timeout = '3s'
AS $$
DECLARE v_candidate_keys uuid[];
  v_key uuid;
BEGIN
  -- 0. Lock the abandoned drafts first. A save that holds one is waited for, and steps 1 and 2, new statements with a
  --    fresh snapshot, then see what it wrote.
  PERFORM 1 FROM strategies s WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL AND s.draft_edited_at < now() - interval '30 days' ORDER BY s.id FOR UPDATE;

  -- 1. Capture composite member key ids BEFORE the CASCADE removes strategy_keys. In both steps a key is a candidate only
  --    when it is NOT OLDER than the draft: a key that was connected before the draft is the owner's account, not a
  --    leftover of the draft. A key created with its draft has the same created_at (one transaction), so it still is one.
  --    This may name a key of a draft that step 2 keeps; step 3 then finds it in use.
  SELECT array_agg(DISTINCT sk.api_key_id)
    INTO v_candidate_keys
    FROM strategy_keys sk
    JOIN strategies s ON s.id = sk.strategy_id
    JOIN api_keys k ON k.id = sk.api_key_id AND k.created_at >= s.created_at
   WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL
     AND s.draft_edited_at < now() - interval '30 days';

  -- 2. Atomic single DELETE of the drafts; RETURNING adds single-key api_key_ids. A draft is abandoned when nothing in it
  --    changed for 30 days: not the row (draft_edited_at, NULL for a strategy that was ever submitted), not its key windows
  --    (set_wizard_composite_members writes new strategy_keys rows on every save), and, for a composite draft, no new key
  --    of its owner (add_wizard_composite_key leaves no other trace).
  WITH doomed AS (
    DELETE FROM strategies s
     WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL
       AND s.draft_edited_at < now() - interval '30 days'
       AND NOT EXISTS (SELECT 1 FROM strategy_keys m WHERE m.strategy_id = s.id AND m.created_at >= now() - interval '30 days')
       AND (s.api_key_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM api_keys n WHERE n.user_id = s.user_id AND n.created_at >= now() - interval '30 days'))
     RETURNING s.id, s.api_key_id, s.created_at
  )
  SELECT count(*)::int,
         COALESCE(v_candidate_keys, '{}') || COALESCE(array_remove(array_agg(k.id), NULL), '{}')
    INTO deleted_drafts, v_candidate_keys
    FROM doomed d
    LEFT JOIN api_keys k ON k.id = d.api_key_id AND k.created_at >= d.created_at;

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

REVOKE ALL ON FUNCTION public.cleanup_abandoned_wizard_drafts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_abandoned_wizard_drafts() TO service_role;

COMMENT ON FUNCTION public.cleanup_abandoned_wizard_drafts() IS
  'Nightly, service_role only: deletes wizard drafts that were never submitted and that nobody changed for 30 days '
  '(strategies.draft_edited_at, the key windows and, for a composite draft, a newly connected key), and removes the keys '
  'that came with them in the same transaction. A key is kept when it is older than the draft, feeds another strategy or '
  'has holdings. A removed key with a book history is tombstoned, one without is deleted; swept_keys counts both.';

COMMIT;
