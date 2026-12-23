-- 20261223050000_cron_sweep_locks_key_first.sql
-- ============================================================================
-- Phase 294 KEYREMOVAL (KEY-02), follow-up to 20261221120000.
--
-- THE DEFECT. cleanup_abandoned_wizard_drafts hard-deleted a history-free key in ONE statement (its step 3). The
-- NOT EXISTS link and holdings probes ran on the statement's snapshot, and the row lock came after them. When the
-- owner linked that key to another strategy in an open transaction, the DELETE waited for it, and once the link had
-- committed the key was deleted anyway: a wait on a row that was only share-locked re-checks nothing. The strategy
-- lost its key (ON DELETE SET NULL) or its member (CASCADE), and the credentials cannot be recovered. MEASURED with
-- two sessions on the pg-lane: supabase/tests/test_key_link_race.sql, arm KR7.
--
-- WHAT IT DOES. Steps 3 and 4 become one loop over the candidate keys: lock the row, then check it, then tombstone it
-- (with a book history) or delete it (without). That is what step 4 already did for a key with a history.
--
-- RE-BASED on the newest definition across all migrations, 20261221120000 STEP 15. Steps 1 and 2 are byte-identical.
-- Signature, SECURITY DEFINER, search_path, lock_timeout, comment and ACL are as shipped: CREATE OR REPLACE keeps the
-- comment and the ACL, so neither is restated here.
--
-- LOCK ORDER: strategies first, then api_keys. The sweep deletes the abandoned drafts first and locks their
-- keys second, in key id order. A single link (UPDATE strategies SET api_key_id) holds its strategy row before its
-- trigger share-locks the key: the same order. The draft discard is two transactions (the strategy, then the key), so
-- it never holds one while it waits for the other. A member write (strategy_keys) share-locks the key and then takes
-- the foreign key's lock on its strategy, which meets the sweep only when the owner edits an abandoned draft at the
-- moment the sweep deletes that draft. That case is as old as the sweep and this file does not change it: PostgreSQL
-- ends one of the two transactions.
--
-- A KEY THAT IS NOT SWEPT. A key left alone because it feeds a strategy or carries holdings is in use, and it becomes a
-- candidate again if that strategy is itself an abandoned draft one day. When a row lock is not granted within
-- lock_timeout (3s) the whole call fails and rolls back, the draft deletes included, so the next daily run finds the
-- same drafts and keys again.
--
-- No table, policy, grant or row changes, and nothing here reads data at apply time, so a schema-only database applies
-- this file as cleanly as PROD. No figure moves (P-12).
-- Transaction style: NO explicit transaction statements (Supabase wraps each migration).
--
-- VAC-04 ACKNOWLEDGEMENT, the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies <new snapshot> <origin/main snapshot>
-- for cleanup_abandoned_wizard_drafts. It is origin/main's body standing in for PROD, and is earned only if VAC-04 on
-- the PR reports the same hash.
-- prod-body-ack: 0ee9b26035a95e1f737c986e2dba75030a6277a5807adbf886c6f056454d0dbe
-- ============================================================================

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

  -- 3. Sweep the candidate keys one by one: LOCK the row, THEN check it, then remove it. A link (strategies.api_key_id
  --    or a strategy_keys row) and a holdings row each take a share lock on the key row, so one still in flight makes
  --    this lock wait, and the checks below, new statements with a fresh snapshot, see it once it has committed. A key
  --    that feeds a strategy or carries holdings is left alone. A key with a book history is tombstoned, never erased
  --    (Phase 294, KEY-02); one without is hard-deleted. A tombstone is not a candidate.
  swept_keys := 0;
  FOR v_key IN
    SELECT k.id
      FROM api_keys k
     WHERE k.id = ANY(v_candidate_keys)
       AND k.deleted_at IS NULL
     ORDER BY k.id
       FOR UPDATE OF k
  LOOP
    IF public._api_key_feeds_strategy(v_key)
       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_key) THEN
      CONTINUE;
    END IF;
    IF public._api_key_has_history(v_key) THEN
      PERFORM public._tombstone_api_key(v_key);
    ELSE
      DELETE FROM api_keys WHERE id = v_key;
    END IF;
    swept_keys := swept_keys + 1;
  END LOOP;
  RETURN NEXT;
END $$;
