-- 20261224070000_draft_sweeps_keep_older_key.sql
-- ============================================================================
-- Phase 294 KEYREMOVAL (KEY-02), follow-up to 20261224030000.
--
-- THE DEFECT. A draft can sit on a key that was already connected ("Finish setup" on a stored key). When that draft was
-- discarded or abandoned, the sweep took the key with it: tombstoned with its credentials wiped, or erased when it had no
-- history. Only a key with holdings was spared, so an account with returns and no stored position lost its credentials.
--
-- WHAT IT DOES. A key older than the draft is never a sweep candidate. create_wizard_strategy inserts the key and the
-- draft in ONE transaction, so both carry the same created_at, and add_wizard_composite_key creates the draft before or
-- with the key. So an older key is a reused one. One exception, in the safe direction: two overlapping
-- add_wizard_composite_key calls of one session can stamp a key a few milliseconds before the draft (now() is the
-- transaction start), and that key is then kept. The discard route has the same rule in the same change
-- (src/app/api/strategies/draft/[id]/route.ts).
--
-- RE-BASED on the newest definition across all migrations, 20261224030000. Step 3 (the per-key loop, its locks and its lock
-- order) is byte-identical. Signature, SECURITY DEFINER, search_path, lock_timeout, comment and ACL are as shipped: CREATE
-- OR REPLACE keeps the comment and the ACL, so neither is restated here. The two new joins read api_keys and lock nothing.
--
-- WHAT STAYS. The key keeps its credentials and goes on syncing as before the draft. It can be removed on Profile ->
-- Exchanges. A key that came with an earlier draft and outlived it is older than a later draft too, so it is kept.
--
-- No table, policy, grant or row changes, and nothing here reads data at apply time, so a schema-only database applies
-- this file as cleanly as PROD. No figure moves (P-12).
-- Transaction style: NO explicit transaction statements (Supabase wraps each migration).
--
-- VAC-04 ACKNOWLEDGEMENT, the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies <new snapshot> <live snapshot>
-- for cleanup_abandoned_wizard_drafts. `live` is PROD once 20261224030000 has applied there, which must come first.
-- prod-body-ack: fd00b6e6f053a5e77711231cb7bb76c23f42aceb8caad3abf3d25b354173eeb0
-- ============================================================================

CREATE OR REPLACE FUNCTION public.cleanup_abandoned_wizard_drafts()
  RETURNS TABLE(deleted_drafts int, swept_keys int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
  SET lock_timeout = '3s'
AS $$
DECLARE v_candidate_keys uuid[];
  v_key uuid;
BEGIN
  -- 1. Capture composite member key ids BEFORE the CASCADE removes strategy_keys. In both steps a key is a candidate only
  --    when it is NOT OLDER than the draft: a key that was connected before the draft is the owner's account, not a
  --    leftover of the draft. A key created with its draft has the same created_at (one transaction), so it still is one.
  SELECT array_agg(DISTINCT sk.api_key_id)
    INTO v_candidate_keys
    FROM strategy_keys sk
    JOIN strategies s ON s.id = sk.strategy_id
    JOIN api_keys k ON k.id = sk.api_key_id AND k.created_at >= s.created_at
   WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL
     AND s.created_at < now() - interval '7 days';

  -- 2. Atomic single DELETE of the drafts; RETURNING adds single-key api_key_ids.
  WITH doomed AS (
    DELETE FROM strategies
     WHERE source='wizard' AND status='draft' AND review_note IS NULL
       AND created_at < now() - interval '7 days'
     RETURNING id, api_key_id, created_at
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
