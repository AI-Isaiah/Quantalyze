-- ============================================================================
-- ROLLBACK for 20261224052000_cron_sweep_locks_key_first.sql
-- Phase 294 KEYREMOVAL (KEY-02).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs this
-- file unless a person does, after the marker query below has named the database.
--
-- WHAT IT UNDOES. It puts back the body of public.cleanup_abandoned_wizard_drafts() that
-- 20261221120000 STEP 15 shipped, byte for byte. The comment and the ACL never changed.
--
-- WHAT ROLLING BACK COSTS. The nightly sweep can again delete a history-free key that its
-- owner links to another strategy at the moment the sweep runs. The credentials are lost.
--
-- THE MIGRATION LEDGER ROW IS LEFT IN PLACE. To re-apply the migration, delete the row for
-- version 20261224052000 in the same change that re-applies it.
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
  v_tomb_key uuid;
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

  -- 3. Reference-complete, RESTRICT-safe sweep (published-composite guard never fires:
  --    the NOT EXISTS strategy_keys clause is a strict superset of the guard's
  --    published-only protected set).
  --    Phase 294: a key that carries a book history is NOT hard-deleted here; step 4 tombstones it.
  WITH swept AS (
    DELETE FROM api_keys k
     WHERE k.id = ANY(v_candidate_keys)
       AND NOT EXISTS (SELECT 1 FROM strategies        s  WHERE s.api_key_id  = k.id)
       AND NOT EXISTS (SELECT 1 FROM strategy_keys     sk WHERE sk.api_key_id = k.id)
       AND NOT EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = k.id)
       AND NOT public._api_key_has_history(k.id)
     RETURNING 1
  )
  SELECT count(*)::int INTO swept_keys FROM swept;

  -- 4. Phase 294 (KEY-02, CONTEXT [C8, OQ-4]): the candidates that passed the same three clauses but carry a
  --    history are tombstoned, never erased. The private writer is a no-op on a tombstone, so only keys it
  --    changed are counted.
  FOR v_tomb_key IN
    SELECT k.id
      FROM api_keys k
     WHERE k.id = ANY(v_candidate_keys)
       AND k.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM strategies        s  WHERE s.api_key_id  = k.id)
       AND NOT EXISTS (SELECT 1 FROM strategy_keys     sk WHERE sk.api_key_id = k.id)
       AND NOT EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = k.id)
       AND public._api_key_has_history(k.id)
       FOR UPDATE OF k
  LOOP
    -- Re-probe after the row lock: the cursor's probes ran on the pre-lock snapshot, so a key an attach linked
    -- while the lock waited is spared here, not tombstoned.
    IF public._api_key_feeds_strategy(v_tomb_key)
       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_tomb_key) THEN
      CONTINUE;
    END IF;
    IF public._tombstone_api_key(v_tomb_key) THEN
      swept_keys := swept_keys + 1;
    END IF;
  END LOOP;
  RETURN NEXT;
END $$;

COMMIT;
