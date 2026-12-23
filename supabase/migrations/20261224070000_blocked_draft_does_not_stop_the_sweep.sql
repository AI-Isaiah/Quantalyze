-- 20261224070000_blocked_draft_does_not_stop_the_sweep.sql
-- ============================================================================
-- Phase 294 KEYREMOVAL (KEY-02), follow-up to 20261224055000.
--
-- THE DEFECT. The nightly cleanup_abandoned_wizard_drafts() deleted all abandoned drafts in ONE statement. A row that names a
-- strategy through a foreign key without ON DELETE refuses that delete with 23503, and the refusal ended the whole run:
-- nobody's draft was deleted and nobody's stored credentials were removed, every night, until the row was gone. Any signed-in
-- user can write such a row about their own old draft: allocation_events.strategy_id has no ON DELETE action, and its insert
-- policy checks only the portfolio. match_decisions.original_strategy_id and verification_requests_legacy.matched_strategy_id
-- refuse in the same way.
--
-- THE FIX. Step 2 deletes the drafts one by one, each on its own savepoint. A refused draft is kept, with its key and with the
-- row that names it, and is returned in the new column blocked_drafts, so the cron route can report it. It is caught by the
-- error class (23xxx) and not by a list of tables, so a constraint added later, or a row written during the run, cannot stop
-- the run either.
--   One user could stop the run in a second way: with so many old drafts that the call passes the 8 s statement timeout it has
-- through the API, and then all of it rolls back. So a run takes at most 50 drafts of one owner; the rest go the next nights.
-- The limit is per owner, because a common one would be used up by the drafts of the one who has many. It bounds the number
-- of drafts, not the rows under one draft: measured on the lane, a draft with 100,000 key windows takes 0.4 s to delete.
--
-- RE-BASED on the newest definition across all migrations, 20261224055000. Steps 0, 1 and 3 and the conditions of step 2 are
-- unchanged apart from the limit. The new column changes the return type, which CREATE OR REPLACE refuses, so the function is dropped and created
-- again in this transaction, and its comment and ACL (service_role only) are restated. Nothing in the database calls it.
-- The deployed route reads the columns by name and ignores a new one, so either deploy order works.
--
-- No table, row, policy or grant on a table changes, and nothing here reads data at apply time. No figure moves (P-12).
-- Transaction style: NO explicit transaction statements (Supabase wraps each migration).
--
-- VAC-04 ACKNOWLEDGEMENT, the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies <new snapshot> <live snapshot>
-- for cleanup_abandoned_wizard_drafts. `live` is PROD once 20261224055000 has applied there, which must come first.
-- prod-body-ack: 257f683709ac6990620ac5359a32aa982dd32345ae5262ba46e539505520d890
-- ============================================================================

SET LOCAL lock_timeout = '3s';

DROP FUNCTION public.cleanup_abandoned_wizard_drafts();

CREATE FUNCTION public.cleanup_abandoned_wizard_drafts()
  RETURNS TABLE(deleted_drafts int, swept_keys int, blocked_drafts uuid[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
  SET lock_timeout = '3s'
AS $$
DECLARE v_candidate_keys uuid[];
  v_key uuid;
  v_draft record;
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

  -- 2. Delete the drafts one by one, each on its own savepoint, and add their single keys. A draft is abandoned when nothing
  --    in it changed for 30 days: not the row (draft_edited_at, NULL for a strategy that was ever submitted), not its key
  --    windows (set_wizard_composite_members writes new strategy_keys rows on every save), and, for a composite draft, no
  --    new key of its owner (add_wizard_composite_key leaves no other trace).
  --    A row that still names the draft through a foreign key without ON DELETE refuses the delete. That draft is kept and
  --    named in blocked_drafts, and the others go on. Step 3 finds its key in use. An error of another class ends the run.
  --    At most 50 drafts of one owner go in one run, so their number cannot push the call past its timeout for all.
  deleted_drafts := 0;
  blocked_drafts := '{}';
  FOR v_draft IN
    SELECT c.id, c.api_key_id, c.created_at FROM (
    SELECT s.id, s.api_key_id, s.created_at, row_number() OVER (PARTITION BY s.user_id ORDER BY s.id) AS nth_of_owner
      FROM strategies s
     WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL
       AND s.draft_edited_at < now() - interval '30 days'
       AND NOT EXISTS (SELECT 1 FROM strategy_keys m WHERE m.strategy_id = s.id AND m.created_at >= now() - interval '30 days')
       AND (s.api_key_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM api_keys n WHERE n.user_id = s.user_id AND n.created_at >= now() - interval '30 days'))
    ) c
     WHERE c.nth_of_owner <= 50
     ORDER BY c.id
  LOOP
    BEGIN
      DELETE FROM strategies WHERE id = v_draft.id;
      deleted_drafts := deleted_drafts + 1;
      v_candidate_keys := COALESCE(v_candidate_keys, '{}') || ARRAY(
        SELECT k.id FROM api_keys k WHERE k.id = v_draft.api_key_id AND k.created_at >= v_draft.created_at);
    EXCEPTION WHEN integrity_constraint_violation THEN
      blocked_drafts := blocked_drafts || v_draft.id;
    END;
  END LOOP;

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
  'has holdings. A removed key with a book history is tombstoned, one without is deleted; swept_keys counts both. '
  'blocked_drafts names the drafts that another row refused to let go; they are kept and tried again the next night. '
  'One run takes at most 50 drafts of one owner.';
