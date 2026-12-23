-- 20261224055000_draft_sweep_spares_submitted_and_older_key.sql
-- ============================================================================
-- Phase 294 KEYREMOVAL (KEY-02), follow-up to 20261224052000.
--
-- THREE DEFECTS of the nightly cleanup_abandoned_wizard_drafts().
--   1. It took a strategy that had been submitted or published. "Restore to Draft" on an archived strategy wrote status
--      'draft' and cleared the review note, and source stays 'wizard', so the strategy matched like an abandoned draft.
--   2. It took a draft 7 days after it was CREATED. The product promises 30 days (/strategies, /security and the wizard),
--      and a draft edited yesterday went too.
--   3. It took a key that was connected before the draft ("Finish setup" on a stored key): tombstoned with its credentials
--      wiped, or erased when it had no history. Only a key with holdings was spared.
--
-- WHAT IT DOES.
--   strategies.draft_edited_at, kept by a trigger: when the owner last changed the draft, and NULL for good once the
--   strategy has left status 'draft'. No existing column says either: strategies has only created_at, and nothing durable
--   is written when an MT5 or a composite strategy is submitted. The sweep takes a draft only when that stamp is more than
--   30 days old and its key windows are too, and, for a composite draft, when its owner connected no key in that time
--   (add_wizard_composite_key writes nothing on an existing draft). NULL never matches.
--   The sweep first LOCKS the drafts in a statement of its own. set_wizard_composite_members only share-locks the draft it
--   saves, and a DELETE that has waited on a share lock re-checks nothing, so it took a draft whose windows had just been
--   saved, and its keys with it.
--   A key older than the draft is never a sweep candidate. create_wizard_strategy inserts the key and the draft in ONE
--   transaction, so both carry the same created_at, and add_wizard_composite_key creates the draft before or with the key.
--   So an older key is a reused one. One exception, in the safe direction: two overlapping add_wizard_composite_key calls
--   of one session can stamp a key a few milliseconds before the draft (now() is the transaction start), and that key is
--   then kept. The discard route has the same key rule in the same change (src/app/api/strategies/draft/[id]/route.ts).
--
-- EXISTING DRAFTS keep NULL, so the sweep never takes them. Nothing is backfilled: PROD had no draft on 2026-12-23, and
-- for an older one nobody can say whether it was ever submitted.
--
-- WHAT IS NOT AN EDIT. The worker's fingerprint write, a write that changes nothing, and text typed into the wizard, which
-- stays in the browser until it is submitted.
--
-- RE-BASED on the newest definition across all migrations, 20261224052000. Step 3 (the per-key loop, its locks and its lock
-- order) is byte-identical. Signature, SECURITY DEFINER, search_path, lock_timeout and ACL are as shipped (CREATE OR REPLACE
-- keeps the ACL). The comment is restated because it named the 7 days.
--
-- THE COLUMN has no SELECT grant for anon or authenticated (they hold column grants on strategies), and no reader. A client
-- write to it is overwritten by the trigger. Adding a nullable column without a default rewrites no row.
--
-- No policy, grant or existing row changes, and nothing here reads data at apply time, so a schema-only database applies
-- this file as cleanly as PROD. No figure moves (P-12).
-- Transaction style: NO explicit transaction statements (Supabase wraps each migration).
--
-- VAC-04 ACKNOWLEDGEMENT, the `live` column of
--   node scripts/sql-body-normalize.mjs --diff-bodies <new snapshot> <live snapshot>
-- for cleanup_abandoned_wizard_drafts. `live` is PROD once 20261224052000 has applied there, which must come first.
-- prod-body-ack: fd00b6e6f053a5e77711231cb7bb76c23f42aceb8caad3abf3d25b354173eeb0
-- ============================================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.strategies ADD COLUMN draft_edited_at timestamptz;

COMMENT ON COLUMN public.strategies.draft_edited_at IS
  'When the owner last changed this strategy while it was a draft that had never been submitted. NULL for good once it has '
  'left status draft. Written only by stamp_strategy_draft_edit(); read by cleanup_abandoned_wizard_drafts(), which never '
  'takes a NULL.';

-- SECURITY INVOKER on purpose: it only sets a column of the row being written.
CREATE FUNCTION public.stamp_strategy_draft_edit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.draft_edited_at := CASE WHEN NEW.status = 'draft' THEN now() END;
  ELSIF NEW.status <> 'draft' OR OLD.status <> 'draft' OR OLD.draft_edited_at IS NULL THEN
    -- Submitted now or before. The NULL is kept, so a strategy that becomes a draft again stays out of the sweep.
    NEW.draft_edited_at := NULL;
  ELSIF to_jsonb(NEW) - ARRAY['draft_edited_at', 'fingerprint']
        IS DISTINCT FROM to_jsonb(OLD) - ARRAY['draft_edited_at', 'fingerprint'] THEN
    NEW.draft_edited_at := now();
  ELSE
    NEW.draft_edited_at := OLD.draft_edited_at;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.stamp_strategy_draft_edit() FROM PUBLIC;

CREATE TRIGGER stamp_strategy_draft_edit_trigger
  BEFORE INSERT OR UPDATE ON public.strategies
  FOR EACH ROW EXECUTE FUNCTION public.stamp_strategy_draft_edit();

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

COMMENT ON FUNCTION public.cleanup_abandoned_wizard_drafts() IS
  'Nightly, service_role only: deletes wizard drafts that were never submitted and that nobody changed for 30 days '
  '(strategies.draft_edited_at, the key windows and, for a composite draft, a newly connected key), and removes the keys '
  'that came with them in the same transaction. A key is kept when it is older than the draft, feeds another strategy or '
  'has holdings. A removed key with a book history is tombstoned, one without is deleted; swept_keys counts both.';
