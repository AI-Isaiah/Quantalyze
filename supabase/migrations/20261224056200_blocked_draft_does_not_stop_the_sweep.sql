-- 20261224056200_blocked_draft_does_not_stop_the_sweep.sql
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
--   One user could stop the run in a second way: with so much to delete that the call passes the 8 s statement timeout it has
-- through the API (authenticator's; service_role has none of its own), and then all of it rolls back. Measured on the lane: a
-- draft with 1.2 million key windows takes 3.8 s to delete, and a signed-in user inserts 50,000 of them in 0.7 s. So:
--   * a run takes at most 50 drafts of one owner. They are chosen once, before anything is locked or joined, so the drafts
--     beyond the 50 cost one read and no more. They are chosen at random: 50 that step 2 keeps, or that cannot be deleted,
--     would otherwise be the same ones every night, and the owner's other drafts would never have a turn;
--   * the first draft of every owner comes before any second one, in random order, so that the same heavy draft does not come
--     first, and use up the time of the others, every night;
--   * a run always tries one draft, and starts no further one once it is 4 s old. It then returns stopped_early;
--   * a single draft that runs into the timeout is rolled back on its own savepoint, named in blocked_drafts and ends the loop.
--     The timer fires once per statement, so step 3 then still removes the keys of the drafts that went. A manual
--     pg_cancel_backend during a draft looks the same: the run ends early and keeps what it did;
--   * the rows of one user, on any draft, no longer make the run slower for all. strategies and strategy_keys had no index on
--     api_key_id, so two are new. An index alone is not enough: when one user owns most rows, the planner expects every
--     lookup to match most of the table and reads all of it. So this function sets enable_seqscan = off, step 1 names the
--     chosen drafts directly, and step 2 reads the drafts with new key windows once and not per draft.
-- NOT bounded: choosing the drafts still reads every abandoned one once, step 1 reads all key windows of the chosen ones, and a
-- timeout there, in the select of step 2 or in step 3 still ends the whole run with an error. Step 3 is not cut short on
-- purpose: a key whose draft is gone is never a candidate again, and its credentials would stay.
--
-- RE-BASED on the newest definition across all migrations, 20261224055000. Step 3 and the conditions that make a draft
-- abandoned are unchanged. The new columns change the return type, which CREATE OR REPLACE refuses, so the function is dropped and created
-- again in this transaction, and its comment and ACL (service_role only) are restated. Nothing in the database calls it.
-- The deployed route reads the columns by name and ignores new ones, so either deploy order works.
--
-- Two indexes are new. No row, policy or grant on a table changes, and nothing here reads data at apply time. No figure moves (P-12).
-- Transaction style: NO explicit transaction statements (Supabase wraps each migration).
--
-- VAC-04 ACKNOWLEDGEMENT, the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies <new snapshot> <live snapshot>
-- for cleanup_abandoned_wizard_drafts. `live` is PROD once 20261224055000 has applied there, which must come first.
-- prod-body-ack: 257f683709ac6990620ac5359a32aa982dd32345ae5262ba46e539505520d890
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- strategies first, the order in which the delete of a draft locks the two tables.
CREATE INDEX strategies_api_key_idx ON public.strategies (api_key_id);
CREATE INDEX strategy_keys_api_key_idx ON public.strategy_keys (api_key_id);

DROP FUNCTION public.cleanup_abandoned_wizard_drafts();

CREATE FUNCTION public.cleanup_abandoned_wizard_drafts()
  RETURNS TABLE(deleted_drafts int, swept_keys int, blocked_drafts uuid[], stopped_early boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
  SET lock_timeout = '3s'
  SET enable_seqscan = off
AS $$
DECLARE v_candidate_keys uuid[];
  v_key uuid;
  v_drafts uuid[];
  v_edited uuid[];
  v_draft record;
  v_started timestamptz := clock_timestamp();
BEGIN
  -- 0. Choose the drafts of this run, at most 50 per owner, at random: the first of every owner, then the second ones, each round in
  --    random order. Then lock them. A save that holds one is waited for, and steps 1 and 2, new statements with a fresh
  --    snapshot, then see what it wrote.
  SELECT array_agg(c.id ORDER BY c.nth_of_owner, random()) INTO v_drafts FROM (
    SELECT s.id, row_number() OVER (PARTITION BY s.user_id ORDER BY random()) AS nth_of_owner FROM strategies s
     WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL AND s.draft_edited_at < now() - interval '30 days'
    ) c
     WHERE c.nth_of_owner <= 50;
  PERFORM 1 FROM strategies s WHERE s.id = ANY(v_drafts) ORDER BY s.id FOR UPDATE;

  -- 1. Capture composite member key ids BEFORE the CASCADE removes strategy_keys. In both steps a key is a candidate only
  --    when it is NOT OLDER than the draft: a key that was connected before the draft is the owner's account, not a
  --    leftover of the draft. A key created with its draft has the same created_at (one transaction), so it still is one.
  --    This may name a key of a draft that step 2 keeps; step 3 then finds it in use.
  SELECT array_agg(DISTINCT sk.api_key_id)
    INTO v_candidate_keys
    FROM strategy_keys sk
    JOIN strategies s ON s.id = sk.strategy_id
    JOIN api_keys k ON k.id = sk.api_key_id AND k.created_at >= s.created_at
   WHERE sk.strategy_id = ANY(v_drafts) AND s.source='wizard' AND s.status='draft' AND s.review_note IS NULL
     AND s.draft_edited_at < now() - interval '30 days';

  -- 2. Delete the drafts one by one, each on its own savepoint, and add their single keys. A draft is abandoned when nothing
  --    in it changed for 30 days: not the row (draft_edited_at, NULL for a strategy that was ever submitted), not its key
  --    windows (set_wizard_composite_members writes new strategy_keys rows on every save), and, for a composite draft, no
  --    new key of its owner (add_wizard_composite_key leaves no other trace).
  --    A row that still names the draft through a foreign key without ON DELETE refuses the delete. That draft is kept and
  --    named in blocked_drafts, and the others go on. Step 3 finds its key in use. An error of another class ends the run.
  --    The call has a statement timeout, and passing it would roll back the drafts of all owners. Hence the 4 seconds, and
  --    query_canceled: a draft that is too heavy to delete is kept and named too.
  --    The drafts with new key windows are read once, into a list. Asked per draft, the same question read all of strategy_keys
  --    for each of them.
  SELECT array_agg(DISTINCT m.strategy_id) INTO v_edited FROM strategy_keys m
   WHERE m.strategy_id = ANY(v_drafts) AND m.created_at >= now() - interval '30 days';
  deleted_drafts := 0;
  blocked_drafts := '{}';
  stopped_early := false;
  FOR v_draft IN
    SELECT s.id, s.api_key_id, s.created_at
      FROM unnest(v_drafts) WITH ORDINALITY AS c(id, turn)
      JOIN strategies s ON s.id = c.id
     WHERE s.source='wizard' AND s.status='draft' AND s.review_note IS NULL
       AND s.draft_edited_at < now() - interval '30 days'
       AND s.id <> ALL(COALESCE(v_edited, '{}'))
       AND (s.api_key_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM api_keys n WHERE n.user_id = s.user_id AND n.created_at >= now() - interval '30 days'))
     ORDER BY c.turn
  LOOP
    IF deleted_drafts + cardinality(blocked_drafts) > 0 AND clock_timestamp() > v_started + interval '4 seconds' THEN
      stopped_early := true;
      EXIT;
    END IF;
    BEGIN
      DELETE FROM strategies WHERE id = v_draft.id;
      v_candidate_keys := COALESCE(v_candidate_keys, '{}') || ARRAY(
        SELECT k.id FROM api_keys k WHERE k.id = v_draft.api_key_id AND k.created_at >= v_draft.created_at);
      deleted_drafts := deleted_drafts + 1;
    EXCEPTION WHEN integrity_constraint_violation THEN
      blocked_drafts := blocked_drafts || v_draft.id;
    WHEN query_canceled THEN
      blocked_drafts := blocked_drafts || v_draft.id;
      stopped_early := true;
      EXIT;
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
  'blocked_drafts names the drafts that another row refused to let go, or that hit the statement timeout; they are kept and '
  'tried again the next night. One run takes at most 50 drafts of one owner and starts no further one after 4 seconds; '
  'stopped_early says that it ran out of time.';
