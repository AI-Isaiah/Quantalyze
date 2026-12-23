-- 20261224235900_do_not_merge_sc5_regressed_delete.sql
-- DO NOT MERGE. Phase 294 SC-5 proof: three deliberate faults, so that CI's private live-DB lane shows
-- src/__tests__/delete-allocator-api-key-rpc.test.ts RED. The pull request is closed after that one run.
--   1. delete_allocator_api_key reads the key without its owner check
--   2. delete_allocator_api_key no longer refuses a key that a strategy uses
--   3. _tombstone_api_key deletes the key's holdings

CREATE resolves no table.
CREATE OR REPLACE FUNCTION public._tombstone_api_key(
  p_api_key_id        uuid,
  p_history_inclusion text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_n integer;
BEGIN
  -- TOMBSTONE-UPDATE: the departure, the credential wipe and the optional history choice are
  -- ONE statement, so a row is never half a tombstone.
  UPDATE public.api_keys
     SET deleted_at           = now(),
         disconnected_at      = COALESCE(disconnected_at, now()),
         is_active            = false,
         api_key_encrypted    = NULL,
         api_secret_encrypted = NULL,
         passphrase_encrypted = NULL,
         dek_encrypted        = NULL,
         nonce                = NULL,
         history_inclusion    = COALESCE(p_history_inclusion, history_inclusion)
   WHERE id = p_api_key_id
     AND deleted_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  DELETE FROM public.allocator_holdings WHERE api_key_id = p_api_key_id;
  RETURN v_n = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_allocator_api_key(
  p_api_key_id        uuid,
  p_cascade_holdings  boolean DEFAULT false,
  p_history_inclusion text    DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '3s'
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_owner      uuid;
  v_deleted_at timestamptz;
BEGIN
  -- Serialises this allocator's key deletions on one transaction-scoped advisory lock, the
  -- shipped convention (migration 20260406065011, sync_trades).
  PERFORM pg_advisory_xact_lock(hashtext('alloc:' || auth.uid()::text));

  -- DELETE-LOCK: read the caller's own row and LOCK it. The wait is deliberate, never SKIP
  -- LOCKED: the strategy-link check that follows (KEY-03) must see a link committed before
  -- this lock was granted. A NULL caller (no sub claim) finds no row and gets the same
  -- ownership 42501 as a stranger; the enqueue below needs the caller's id as its target.
  SELECT user_id, deleted_at INTO v_owner, v_deleted_at
    FROM public.api_keys
   WHERE id = p_api_key_id
     FOR UPDATE;

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'delete_allocator_api_key: caller does not own api_key %', p_api_key_id
      USING ERRCODE = '42501';
  END IF;

  -- DELETE-INCLUDE-CHECK: an optional history choice is validated before any write. It is
  -- stored by the tombstone's own UPDATE, so the choice and the delete commit together.
  IF p_history_inclusion IS NOT NULL
     AND p_history_inclusion NOT IN ('include', 'exclude') THEN
    RAISE EXCEPTION 'HISTORY_INCLUSION_INVALID'
      USING ERRCODE = '22023',
            DETAIL  = 'p_history_inclusion must be ''include'', ''exclude'' or NULL (leave the default rule).';
  END IF;

  -- DELETE-ALREADY-TOMBSTONE: idempotent. A key that is already a tombstone is left exactly
  -- as it is: no second credential write, deleted_at keeps its first value, nothing enqueued.
  IF v_deleted_at IS NOT NULL THEN
    RETURN 0;
  END IF;

  -- DELETE-LINK-REFUSAL: KEY-03 (FQ-10), for EVERY caller role. A key that feeds a strategy
  -- (a strategies.api_key_id link or any strategy_keys row, whatever the strategy's status;
  -- the one predicate is STEP 6) is not deleted: its credentials are still the strategy's
  -- source. The refusal sits AFTER the row lock above, so a link transaction that committed
  -- first is seen by this statement's fresh READ COMMITTED snapshot, and one that is still
  -- open holds FOR SHARE and made the lock wait. The message is a CONSTANT with no DETAIL and
  -- no HINT: a composite's strategy name may belong to another tenant (UI-SPEC S8.3 R9,
  -- ADR-0020), so the UI names the strategy from its own feeds read. 23503 is the code the
  -- shipped dialog already answers by re-running its checks. Disconnect has no such refusal.
  IF FALSE THEN
    RAISE EXCEPTION 'KEY_LINKED_TO_STRATEGY'
      USING ERRCODE = '23503';
  END IF;

  PERFORM public._tombstone_api_key(p_api_key_id, p_history_inclusion);

  -- DELETE-ENQUEUE: the recompute commits with the delete, in this transaction, targeting the
  -- caller's own uid and never a parameter.
  PERFORM public._enqueue_lifecycle_recompute('derive_allocator_equity', v_uid);

  -- DELETE-RETURN: always 0. The shipped value counted deleted holdings rows, and a delete
  -- now removes none.
  RETURN 0;
END;
$$;
