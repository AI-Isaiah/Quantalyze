-- ============================================================================
-- Migration 20261221120000: the key-lifecycle recompute (Phase 294 KEYREMOVAL, PR1,
-- plan 01, requirement KEY-01). This plan's part: disconnecting a key enqueues the
-- allocator compose in the same transaction, through one private helper that folds into
-- an in-flight compose and never refuses a lifecycle action.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- Why this migration exists
-- -------------------------
-- KEY-01: disconnecting, deleting or reconnecting a key on Profile -> Exchanges changes
-- which keys count in the allocator's book, but nothing recomputed the book until the
-- nightly run. The recompute is enqueued INSIDE the lifecycle RPCs, in the same
-- transaction as the change, and never by a trigger on public.api_keys: the analytics
-- worker also writes api_keys (sync_status, last_sync_at, sync_error), so a trigger would
-- enqueue a compose for every poll tick and for the compose's own writes.
--
-- What this file will hold when PR1 is complete (one line per plan; plans 02 to 07
-- append their STEP sections above the single verify block at the end)
-- -------------------------------------------------------------------------
--   plan 01  public._enqueue_lifecycle_recompute (the private helper) and
--            public.disconnect_allocator_api_key(uuid, text) (THIS plan, below)
--   plan 02  api_keys.deleted_at, the tombstone CHECKs, public._tombstone_api_key and
--            public.delete_allocator_api_key(uuid, boolean, text)
--   plan 03  public._api_key_feeds_strategy, the strategy-link refusal and the two link
--            trigger functions, REVOKE DELETE on api_keys
--   plan 04  api_keys.reconnected_at, reconnect_allocator_api_key refusing a tombstone,
--            public.get_allocator_recompute_state
--   plan 05  public._api_key_has_history and the two draft-sweep deletes routed through
--            the tombstone
--   plans 06 and 07  the remaining checks of the verify block and the rollback file
--
-- What this plan does
-- -------------------
-- STEP 1. CREATE public._enqueue_lifecycle_recompute(p_kind text, p_target uuid) RETURNS
--   uuid, a private SECURITY DEFINER helper no API role can call. It locks the target's
--   claimable compute_jobs rows of that kind with a waiting FOR UPDATE, REUSES a sole
--   failed_retry row (back to pending, due now, claim columns NULL, attempts untouched)
--   instead of queuing a pending twin beside it, and otherwise calls enqueue_compute_job,
--   whose dedup folds the request into a pending, running or done_pending_children row.
--   A queue race it cannot resolve (serialization_failure) is retried once; a second
--   failure raises LIFECYCLE_RECOMPUTE_RACED (SQLSTATE 40001) and the calling RPC rolls
--   back with it, so the action and its recompute commit together or not at all.
--   It NEVER refuses because a compose is pending or running. Unlike
--   set_departed_key_history_inclusion (20260927180000), from which the lock and the
--   failed_retry reuse are copied, it carries none of that function's 55006 refusals.
-- STEP 2. DROP the one-argument and CREATE the two-argument
--   public.disconnect_allocator_api_key(p_api_key_id uuid, p_history_inclusion text DEFAULT
--   NULL) RETURNS boolean, re-based on the only shipped body (20260422101911). New: the
--   optional history choice (NULL leaves history_inclusion untouched, include / exclude is
--   stored by the SAME UPDATE that departs the key, anything else raises
--   HISTORY_INCLUSION_INVALID 22023 before any write), and the enqueue of the caller's
--   derive_allocator_equity after the UPDATE. DROP then CREATE, never CREATE OR REPLACE:
--   a defaulted trailing parameter added by the replace form mints a SECOND overload and
--   every call is then ambiguous (42725; PostgREST answers PGRST203). The first parameter
--   keeps its name, so the shipped UI's call shape (p_api_key_id only) still resolves.
--   The ACL pair is re-issued because the DROP destroyed it.
-- STEP 3. A self-verify that reads the catalogue only.
--
-- What is deliberately NOT changed
-- --------------------------------
--   * set_departed_key_history_inclusion keeps its contract, 55006 refusals included
--     (open TODO [164.9.3.2.1-OQ1-DEPARTED-KEY-55006-DEFEATS-RETRY] concerns that function
--     only and is not closed here).
--   * enforce_api_keys_account_share_same_owner is not touched.
--   * No backfill, and no row is read: nothing here moves any figure.
--   * P-12 (155.2 freeze): no valuation, conversion or annualisation rule moves. An owner's
--     own disconnect now enqueues the compose the nightly run would otherwise do.
--
-- REASONED, NOT MEASURED: every claim about TWO backends (a worker claiming a pending row
-- between the helper's lock and the commit; a second transaction inserting an in-flight row
-- under the reuse's flip; the lock wait itself). The SQL gate corpus runs one session, so
-- those windows are not exercised. The single-session gate
-- (supabase/tests/test_key_lifecycle_recompute.sql) proves each arm of the handler: the
-- fold, the reuse, the retry and the named raise (a test-local trigger stands in for the
-- second backend).
--
-- A compose that is already RUNNING is not locked by the helper: the dedup hands its row
-- back and the change waits for the worker's marker re-read (app-backend PR). The window
-- left, a change committing between that re-read and the worker's save, is accepted and
-- recorded (CONTEXT [C1, OQ-1]), never closed by refusing.
--
-- No data-reading step: the self-verify below is catalogue only, so a schema-only database
-- applies this file as cleanly as PROD.
--
-- Transaction style: NO explicit transaction statements (migration-reviewer invariant 14;
-- Supabase wraps each migration). SET LOCAL lock_timeout applies to that wrap.
--
-- VAC-04 ACKNOWLEDGEMENT. This migration changes eight existing function bodies: the two
-- dropped-and-recreated lifecycle RPCs (disconnect and delete, new argument lists), reconnect,
-- the two strategy-link triggers, the two draft sweeps and sanitize_user. Each pragma below is
-- the `live` column of that function's row of
--   git show origin/main:supabase/schema/functions/<function>.sql > <scratch>
--   node scripts/sql-body-normalize.mjs --diff-bodies \
--     supabase/schema/functions/<function>.sql <scratch>
-- derived LOCALLY, aiming `live` at the committed snapshot origin/main carries. It is
-- ORIGIN/MAIN'S BODY STANDING IN FOR PROD: each ack is EARNED only if VAC-04 on the PR reports
-- that SAME hash for PROD. If it reports another, fold the difference into this migration and
-- re-derive; never edit a pragma to match a gate log. In this order:
--   reconnect_allocator_api_key, check_strategy_api_key_ownership,
--   enforce_strategy_keys_owner_coherence, delete_api_key_if_unreferenced,
--   cleanup_abandoned_wizard_drafts, sanitize_user, disconnect_allocator_api_key,
--   delete_allocator_api_key.
--
-- prod-body-ack: f2e69a2d7d582c25af13b2fe97fc333b999610bb9f5ef7b6dacc4408ee693340
-- prod-body-ack: 273d57147f6ce728b57e0c89a8595b1185b36e344d592d66b0b25e9a485c3858
-- prod-body-ack: eaf212f179b5d01ae1b048c453b76d70631b08be4c968988502329f080969dae
-- prod-body-ack: 474d80fd5c553b4e2484232deef9c8484d41b9b0316211665e96eae6787a897d
-- prod-body-ack: 53888e9d49853ca0f4cc2438a19e464d6c57a48f72a853e19653538f3b718631
-- prod-body-ack: 404f0f4c8d5c6f7f82a355f6d283695bc8345ce2375087e33d8bb7bce935ba9e
-- prod-body-ack: 2887372ab0c2c958bbc99b36cad97198a465c60804d4281daa932d4102fdb4af
-- prod-body-ack: c6780b8ed5e9b508760ad735024e146cb97537a2215d689b3c50cb4d50dc0ecc
--
-- Rollback: supabase/migrations/down/20261221120000-rollback.sql (manual, never auto-applied;
-- written by plan 07 of this phase).
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ==========================================================================
-- STEP 1: the private enqueue helper
-- ==========================================================================
-- LANGUAGE plpgsql, so CREATE resolves no table and a gate lane that carries this file
-- without compute_jobs still applies it. It is called only by the SECURITY DEFINER
-- lifecycle RPCs, which run as the table owner, so it takes no API-role grant: a browser
-- that could call it could enqueue a compose for any target.
CREATE FUNCTION public._enqueue_lifecycle_recompute(p_kind text, p_target uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_by_allocator boolean;
  v_flip         uuid;
  v_job          uuid;
  v_con          text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('derive_allocator_equity', 'derive_broker_dailies')
     OR p_target IS NULL THEN
    RAISE EXCEPTION '_enqueue_lifecycle_recompute: unsupported kind or missing target'
      USING ERRCODE = '22023';
  END IF;
  v_by_allocator := (p_kind = 'derive_allocator_equity');

  -- Lock every CLAIMABLE row of the target's compose, with a waiting FOR UPDATE (never
  -- SKIP LOCKED). Both claim functions take their candidates with status IN ('pending',
  -- 'failed_retry') through FOR UPDATE SKIP LOCKED, so a row locked here cannot be claimed
  -- before this transaction commits. A running row is not locked: it has been claimed
  -- already, and the lifecycle change is never refused because of it. PERFORM, not SELECT
  -- INTO: a failed_retry row lies outside the in-flight unique index and can coexist with
  -- a pending one, and a SELECT INTO would lock only the first.
  IF v_by_allocator THEN
    PERFORM 1
       FROM public.compute_jobs
      WHERE allocator_id = p_target
        AND kind = p_kind
        AND status IN ('pending', 'failed_retry')
        FOR UPDATE;
  ELSE
    PERFORM 1
       FROM public.compute_jobs
      WHERE api_key_id = p_target
        AND kind = p_kind
        AND status IN ('pending', 'failed_retry')
        FOR UPDATE;
  END IF;

  -- A SOLE failed_retry row is REUSED, never given a pending twin. The enqueue's dedup and
  -- the in-flight unique index both ignore failed_retry, so an enqueue beside it inserts a
  -- second, pending row; MEASURED on the pg-lane 2026-09-26 (see 20260927180000), a due
  -- failed_retry row beside a pending one makes every claim entry point raise 23505.
  -- The row goes back to pending, due now, with the claim state of the failed attempt
  -- cleared (claim_token NULL is the fence invalidation reset_stalled_compute_jobs writes).
  -- attempts is left alone, so a lifecycle change grants no retry budget. The NOT EXISTS
  -- narrowing is needed: beside a pending, running or done_pending_children row the flip
  -- would collide with the in-flight index, and without the flip the enqueue's dedup hands
  -- that in-flight row back, which is the right outcome. The flip's WHERE repeats
  -- status = 'failed_retry', so a row a claimer took first is left alone.
  IF v_by_allocator THEN
    SELECT cj.id INTO v_flip
      FROM public.compute_jobs cj
     WHERE cj.allocator_id = p_target
       AND cj.kind = p_kind
       AND cj.status = 'failed_retry'
       AND NOT EXISTS (
             SELECT 1
               FROM public.compute_jobs o
              WHERE o.allocator_id = p_target
                AND o.kind = p_kind
                AND o.status IN ('pending', 'running', 'done_pending_children'))
     ORDER BY cj.next_attempt_at, cj.id
     LIMIT 1;
  ELSE
    SELECT cj.id INTO v_flip
      FROM public.compute_jobs cj
     WHERE cj.api_key_id = p_target
       AND cj.kind = p_kind
       AND cj.status = 'failed_retry'
       AND NOT EXISTS (
             SELECT 1
               FROM public.compute_jobs o
              WHERE o.api_key_id = p_target
                AND o.kind = p_kind
                AND o.status IN ('pending', 'running', 'done_pending_children'))
     ORDER BY cj.next_attempt_at, cj.id
     LIMIT 1;
  END IF;

  IF v_flip IS NOT NULL THEN
    BEGIN
      UPDATE public.compute_jobs
         SET status = 'pending',
             next_attempt_at = now(),
             claimed_at = NULL,
             claimed_by = NULL,
             claim_token = NULL
       WHERE id = v_flip
         AND status = 'failed_retry'
      RETURNING id INTO v_job;
    EXCEPTION WHEN unique_violation THEN
      -- An in-flight row another transaction inserted after the lookup above, which the target's
      -- in-flight unique index caught. Not an error and never a refusal: fall through, the enqueue's
      -- dedup hands it back. Any OTHER unique violation (another index, a trigger's) is not this race
      -- and is re-raised, so it can never be swallowed into a committed action with no recompute.
      GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
      IF v_con IS DISTINCT FROM 'compute_jobs_one_inflight_per_kind_allocator'
         AND v_con IS DISTINCT FROM 'compute_jobs_one_inflight_per_kind_api_key' THEN
        RAISE;
      END IF;
      v_job := NULL;
    END;
    IF v_job IS NOT NULL THEN
      RETURN v_job;
    END IF;
  END IF;

  -- The enqueue. NO p_metadata: metadata would write a dedup-event row for every folded
  -- request. enqueue_compute_job's allocator branch requires p_allocator_id = auth.uid()
  -- unless the caller is service_role; the calling RPC passes the caller's own uid, which
  -- satisfies it. The api_key branch has no ownership check, so the calling RPC's own
  -- check must come first.
  -- _enqueue_compute_job_internal raises serialization_failure (40001) when it loses the
  -- insert race and the winning row has already left the in-flight statuses. That is
  -- retried once; a second loss is named and rolls the whole calling action back.
  FOR v_attempt IN 1..2 LOOP
    BEGIN
      IF v_by_allocator THEN
        v_job := public.enqueue_compute_job(
          p_strategy_id  := NULL,
          p_kind         := p_kind,
          p_allocator_id := p_target
        );
      ELSE
        v_job := public.enqueue_compute_job(
          p_strategy_id := NULL,
          p_kind        := p_kind,
          p_api_key_id  := p_target
        );
      END IF;
      EXIT;
    EXCEPTION WHEN serialization_failure THEN
      IF v_attempt = 2 THEN
        RAISE EXCEPTION 'LIFECYCLE_RECOMPUTE_RACED'
          USING ERRCODE = '40001',
                DETAIL  = 'The recompute queue changed twice while this change was being saved; nothing was changed. Retry.';
      END IF;
    END;
  END LOOP;

  RETURN v_job;
END;
$$;

-- A new function inherits default EXECUTE for anon, authenticated and service_role from
-- pg_default_acl. Only definer functions call the helper (they run as the owner), so no
-- role is re-granted.
REVOKE ALL ON FUNCTION public._enqueue_lifecycle_recompute(text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public._enqueue_lifecycle_recompute(text, uuid) IS
  'Phase 294 KEYREMOVAL (KEY-01): the private enqueue helper of the key-lifecycle RPCs. Enqueues derive_allocator_equity (target = the allocator) or derive_broker_dailies (target = the api key) in the caller''s transaction. It NEVER refuses because a compose is pending or running: the enqueue dedup folds into an in-flight row, a sole failed_retry row is promoted to pending (same id, attempts unchanged, claim columns NULL), and a queue race it cannot resolve is retried once, then raises LIFECYCLE_RECOMPUTE_RACED (40001) so the calling action rolls back with it. No API role holds EXECUTE: a caller that could reach it could enqueue for any target.';

-- ==========================================================================
-- STEP 2: disconnect_allocator_api_key(uuid, text)
-- ==========================================================================
-- Bare DROP with the exact argument type, no IF EXISTS and no CASCADE: IF EXISTS would turn
-- a signature mismatch into a vacuous pass on a database this file is applied to twice.
DROP FUNCTION public.disconnect_allocator_api_key(uuid);

CREATE FUNCTION public.disconnect_allocator_api_key(
  p_api_key_id       uuid,
  p_history_inclusion text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner        uuid;
  v_already_disc timestamptz;
  v_uid          uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated'
      USING ERRCODE = '42501';
  END IF;

  SELECT user_id, disconnected_at INTO v_owner, v_already_disc
    FROM public.api_keys WHERE id = p_api_key_id;

  IF v_owner IS NULL OR v_owner <> v_uid THEN
    RAISE EXCEPTION 'disconnect_allocator_api_key: caller does not own api_key %', p_api_key_id
      USING ERRCODE = '42501';  -- insufficient_privilege
  END IF;

  -- NULL leaves the stored choice alone; the two values are stored by the UPDATE below, so
  -- the choice and the departure commit together. Anything else is refused before any write.
  IF p_history_inclusion IS NOT NULL AND p_history_inclusion NOT IN ('include', 'exclude') THEN
    RAISE EXCEPTION 'HISTORY_INCLUSION_INVALID'
      USING ERRCODE = '22023',
            DETAIL  = 'p_history_inclusion must be ''include'', ''exclude'' or NULL (leave the default rule).';
  END IF;

  -- Idempotent: if already disconnected, NO-OP. Nothing is enqueued.
  IF v_already_disc IS NOT NULL THEN
    RETURN false;
  END IF;

  -- DISCONNECT-UPDATE: the departure and the history choice are one statement.
  UPDATE public.api_keys
    SET disconnected_at = now(),
        history_inclusion = COALESCE(p_history_inclusion, history_inclusion)
    WHERE id = p_api_key_id
      AND user_id = v_uid
      AND disconnected_at IS NULL;

  -- DISCONNECT-ENQUEUE: the recompute commits with the departure, in this transaction,
  -- targeting the caller's own uid and never a parameter.
  PERFORM public._enqueue_lifecycle_recompute('derive_allocator_equity', v_uid);

  RETURN true;
END;
$$;

-- The ACL pair, re-issued because the DROP destroyed it (pg_default_acl re-grants anon and
-- authenticated on every new function). service_role keeps the default-ACL EXECUTE it has
-- held since 20260422101911.
REVOKE ALL ON FUNCTION public.disconnect_allocator_api_key(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disconnect_allocator_api_key(uuid, text)
  TO authenticated;

COMMENT ON FUNCTION public.disconnect_allocator_api_key(uuid, text) IS
  'Migration 075, re-created by Phase 294 KEYREMOVAL (KEY-01): soft-disconnect an api_keys row and enqueue the caller''s derive_allocator_equity in the same transaction, so the book recomputes at once instead of at the nightly run. Ownership enforced internally via auth.uid(). Idempotent: returns false, changes nothing and enqueues nothing for an already-departed key. The optional p_history_inclusion (NULL, include or exclude; anything else raises HISTORY_INCLUSION_INVALID 22023) is stored by the same UPDATE that departs the key. Never refused because a compose is running: it folds into the in-flight job. A queue race the enqueue cannot resolve raises LIFECYCLE_RECOMPUTE_RACED (40001) and the disconnect rolls back with it. EXACTLY ONE OVERLOAD OF THIS FUNCTION MAY EXIST: PostgREST resolves rpc() by named parameters and answers PGRST203 if a second candidate appears. Add parameters by DROP + CREATE WITH RE-ISSUED GRANTS (pg_default_acl re-grants anon on DROP), never by CREATE OR REPLACE.';

-- ==========================================================================
-- STEP 3 (plan 02, KEY-02): the tombstone schema
-- ==========================================================================
-- A delete no longer removes the api_keys row. It wipes the five credential columns, stamps
-- deleted_at and keeps the row and everything that hangs off it (P-10: a delete removes the
-- credentials and keeps the key's history). Account erasure stays a TRUE delete: the
-- auth.users cascade and sanitize_user remove the tombstone and its history with the rest of
-- the user's rows, and no CHECK below stands in their way.
--
-- Order matters. The column is added first, then the NOT NULL is relaxed, then the CHECKs go
-- on, so no statement sees a half-built shape. Every CHECK is a plain ADD CONSTRAINT, no
-- NOT VALID: every existing row has deleted_at NULL and a credential, so all three hold for
-- it, and DDL is not a data-reading guard (RESEARCH Q9).
--   api_keys_credential_required_unless_deleted  a LIVE row carries api_key_encrypted
--   api_keys_tombstone_is_departed               a tombstone is also disconnected and inactive,
--                                                so no writer can revive one by hand and every
--                                                reader that filters disconnected_at IS NULL
--                                                already skips it
--   api_keys_tombstone_has_no_credentials        a tombstone holds none of the five secret
--                                                columns, so no writer can re-credential one
-- kek_version is metadata, not a secret, and stays. venue_account_id and venue_server are
-- plaintext identity by founder ruling and stay: the departed-history rule needs them.
ALTER TABLE public.api_keys ADD COLUMN deleted_at timestamptz;

ALTER TABLE public.api_keys ALTER COLUMN api_key_encrypted DROP NOT NULL;

ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_credential_required_unless_deleted
  CHECK (api_key_encrypted IS NOT NULL OR deleted_at IS NOT NULL);

ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_tombstone_is_departed
  CHECK (deleted_at IS NULL OR (disconnected_at IS NOT NULL AND is_active = false));

ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_tombstone_has_no_credentials
  CHECK (deleted_at IS NULL OR (api_key_encrypted IS NULL
                                AND api_secret_encrypted IS NULL
                                AND passphrase_encrypted IS NULL
                                AND dek_encrypted IS NULL
                                AND nonce IS NULL));

COMMENT ON COLUMN public.api_keys.deleted_at IS
  'Phase 294 KEYREMOVAL (KEY-02, P-10). Set when the owner deletes the key: the row is a TOMBSTONE. Its five credential columns (api_key_encrypted, api_secret_encrypted, passphrase_encrypted, dek_encrypted, nonce) are NULL, it is also disconnected and inactive, and its identity columns, its history and its allocator holdings are kept. Readers that filter disconnected_at IS NULL need no change, because a tombstone is also departed. NULL for every live and every merely disconnected key. Written only by public._tombstone_api_key; account erasure (sanitize_user, the auth.users cascade) still deletes the row.';

-- ⛔⛔ DEPLOY ORDER. THIS PR CARRIES THE GRANT AND NOTHING THAT READS IT. The app code that adds
-- deleted_at to the user-scoped api_keys column list ships in the app-backend PR and merges
-- ONLY AFTER PROD HAS APPLIED THIS MIGRATION. A column list ahead of the GRANT makes every
-- user-scoped api_keys SELECT answer PostgREST 42501 "permission denied for column"
-- (the same sentence, and the same reason, as 20261125132334). authenticated only, SELECT
-- only: no browser role writes the column, and anon is granted nothing.
GRANT SELECT (deleted_at) ON public.api_keys TO authenticated;

-- ==========================================================================
-- STEP 4 (plan 02): public._tombstone_api_key, the one writer of a tombstone
-- ==========================================================================
-- Private: no API role can call it. It reads no auth.uid(), checks no owner and enqueues
-- nothing, because both of its callers do that themselves (the delete RPC below, and plan
-- 05's draft sweep, which runs with no caller identity). One UPDATE, guarded by
-- deleted_at IS NULL so a second call changes nothing. It leaves sync_status alone (a
-- tombstone's last status is evidence) and account_shared_with_api_key_id alone.
-- LANGUAGE plpgsql, so CREATE resolves no table.
CREATE FUNCTION public._tombstone_api_key(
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
  RETURN v_n = 1;
END;
$$;

REVOKE ALL ON FUNCTION public._tombstone_api_key(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public._tombstone_api_key(uuid, text) IS
  'Phase 294 KEYREMOVAL (KEY-02, P-10): turns a live or disconnected api_keys row into a tombstone in one UPDATE. Stamps deleted_at, disconnects and deactivates the row (disconnected_at keeps an earlier value), sets all five credential columns to NULL (api_key_encrypted, api_secret_encrypted, passphrase_encrypted, dek_encrypted, nonce) and stores the optional history choice. Keeps the row, its identity columns, kek_version, sync_status and all history. Returns whether a row changed: false for a row that is already a tombstone. Reads no auth.uid(), checks no owner and enqueues nothing: its callers do. No API role holds EXECUTE.';

-- ==========================================================================
-- STEP 5 (plan 02): delete_allocator_api_key(uuid, boolean, text) becomes the tombstone
-- ==========================================================================
-- Re-based on the newest definition, 20261104120000. KEPT from it: the advisory lock on the
-- allocator, SET lock_timeout, the pinned search_path, the ownership 42501 and its message,
-- the ACL pair. NOT COPIED from it: the holdings cascade and the last-key wipe of the
-- derived series (its steps 2 to 4), which contradict P-10. The first two parameters keep
-- their names, types and order, so the shipped UI's named-argument call still resolves;
-- p_cascade_holdings is accepted and ignored. DROP then CREATE, never CREATE OR REPLACE: a
-- defaulted trailing parameter added by the replace form mints a SECOND overload and every
-- call is then ambiguous (42725; PostgREST answers PGRST203). The bare DROP names the exact
-- types and carries no existence-tolerant or dependent-dropping modifier.
DROP FUNCTION public.delete_allocator_api_key(uuid, boolean);

CREATE FUNCTION public.delete_allocator_api_key(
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
     AND user_id = v_uid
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
  IF public._api_key_feeds_strategy(p_api_key_id) THEN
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

-- The ACL pair, re-issued because the DROP destroyed it (pg_default_acl re-grants anon on
-- every new function). service_role is granted explicitly, as 20261104120000 did.
REVOKE ALL ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) IS
  'Migration 069, re-created by Phase 294 KEYREMOVAL (KEY-02, P-10): the owner''s delete of a key is a TOMBSTONE. The api_keys row stays with its five credential columns NULL and deleted_at set, its identity columns and all its history stay (key-mode daily returns, nav marks, flow prices, clock readings, allocator holdings, the allocator''s derived series), and the caller''s derive_allocator_equity is enqueued in the same transaction. It removes no row and wipes no derived series, including when the key was the last one. p_cascade_holdings is accepted and ignored so the shipped UI''s call still resolves. The optional p_history_inclusion (NULL, include or exclude; anything else raises HISTORY_INCLUSION_INVALID 22023) is stored by the same UPDATE. Returns 0. Idempotent: a key that is already a tombstone changes nothing and enqueues nothing. Ownership comes from auth.uid(); a caller who does not own the key, or no caller, gets 42501. Never refused because a compose is running. EXACTLY ONE OVERLOAD OF THIS FUNCTION MAY EXIST: PostgREST resolves rpc() by named parameters and answers PGRST203 if a second candidate appears. Add parameters by DROP + CREATE WITH RE-ISSUED GRANTS, never by CREATE OR REPLACE.';

-- ==========================================================================
-- STEP 6 (plan 03, KEY-03): public._api_key_feeds_strategy, the ONE link predicate
-- ==========================================================================
-- Does this key feed a strategy? True when a public.strategies row has api_key_id = the key
-- (a single-key link) OR a public.strategy_keys row has api_key_id = the key (a composite
-- membership), WHATEVER the strategy's status (draft, pending_review, published, archived,
-- private). It is the SQL twin of GET /api/keys/feeds (src/app/api/keys/feeds/route.ts and
-- src/lib/key-feeds.ts compositeFeedFromRow): that route lists every strategy_keys row of an
-- owned key with no status filter, redacted rows included, and every owned single link at
-- any status. supabase/tests/test_key_lifecycle_tombstone.sql holds the expected answers in
-- its PARITY-TABLE, and a TS test pins the route to the same table, so the two readers cannot
-- drift apart unseen. The tenant gate the route adds (user_id = the caller) is not repeated
-- here: check_strategy_api_key_ownership and enforce_strategy_keys_owner_coherence already
-- keep every link on the key owner's own strategies.
-- Private: no API role can call it (it answers whether a stranger's key feeds anything). Its
-- only callers are definer functions, which run as the owner. LANGUAGE plpgsql, so CREATE
-- resolves no table and a gate lane that carries this file without strategies still applies it.
CREATE FUNCTION public._api_key_feeds_strategy(p_api_key_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.strategies s WHERE s.api_key_id = p_api_key_id)
      OR EXISTS (SELECT 1 FROM public.strategy_keys sk WHERE sk.api_key_id = p_api_key_id);
END;
$$;

REVOKE ALL ON FUNCTION public._api_key_feeds_strategy(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public._api_key_feeds_strategy(uuid) IS
  'Phase 294 KEYREMOVAL (KEY-03): does this api key feed a strategy? True for a strategies.api_key_id link or any strategy_keys row, whatever the strategy''s status. The SQL twin of GET /api/keys/feeds (src/app/api/keys/feeds/route.ts); the PARITY-TABLE in supabase/tests/test_key_lifecycle_tombstone.sql and a TS test pin the two to the same answers. Called by delete_allocator_api_key to refuse the delete of a linked key (KEY_LINKED_TO_STRATEGY, 23503). Private: no API role holds EXECUTE.';

-- ==========================================================================
-- STEP 7 (plan 03, KEY-03): check_strategy_api_key_ownership() refuses a tombstone
-- ==========================================================================
-- Re-based on the newest definition, 20260410225610 (no later migration redefines it). KEPT: the
-- NULL api_key_id exit, the no-op UPDATE short-circuit, SECURITY DEFINER, the pinned search_path,
-- the FOR SHARE lock, the ownership predicate and its 42501 message, byte for byte. NEW: the
-- locking read returns deleted_at, and a tombstone raises KEY_DELETED (55000). The trigger
-- check_strategy_api_key_ownership_trigger (BEFORE INSERT OR UPDATE OF api_key_id ON strategies)
-- is not touched.
CREATE OR REPLACE FUNCTION public.check_strategy_api_key_ownership()
RETURNS TRIGGER AS $$
DECLARE
  v_key_deleted_at timestamptz;
BEGIN
  -- Skip the check when the strategy has no linked key (draft + CSV paths).
  IF NEW.api_key_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Short-circuit when an UPDATE doesn't actually change api_key_id. Saves
  -- a round-trip to api_keys on every form round-trip write, and prevents
  -- pointless trigger fires on bulk updates that touch other columns.
  IF TG_OP = 'UPDATE'
    AND NEW.api_key_id IS NOT DISTINCT FROM OLD.api_key_id
    AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
  THEN
    RETURN NEW;
  END IF;

  -- Assert the linked key belongs to the same user as the strategy.
  -- SECURITY DEFINER bypasses RLS so the EXISTS sees the raw ownership
  -- truth. Schema-qualified `public.api_keys` + restricted search_path
  -- prevent any session-level manipulation from redirecting the lookup.
  -- `FOR SHARE` locks the api_keys row for the duration of the transaction
  -- so a concurrent DELETE cannot race between check and commit.
  --
  -- Phase 294 (KEY-03): the same locking read, now also returning deleted_at. A SELECT ... FOR
  -- SHARE that waited on a concurrent tombstone UPDATE re-checks its WHERE against the UPDATED row
  -- version and returns that version, so a delete that committed first is seen here (PostgreSQL
  -- docs, transaction isolation, READ COMMITTED), and one still in flight blocks behind this lock.
  -- Not found keeps the cross-tenant raise and its message byte-identical.
  SELECT k.deleted_at
    INTO v_key_deleted_at
    FROM public.api_keys k
   WHERE k.id = NEW.api_key_id
     AND k.user_id = NEW.user_id
     FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION
      'api_key_id % does not belong to user % (cross-tenant linkage blocked by migration 028/029)',
      NEW.api_key_id, NEW.user_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- LINK-TOMBSTONE-STRATEGIES: a tombstone holds no credentials, so no strategy may point at one.
  -- A constant message: it echoes no key id, owner id or strategy name (ADR-0020).
  IF v_key_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'KEY_DELETED'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public;

COMMENT ON FUNCTION public.check_strategy_api_key_ownership() IS
  'Enforces api_keys.user_id = strategies.user_id on strategies INSERT/UPDATE. Hardened in migration 029 (short-circuit, FOR SHARE, schema-qualified). Phase 294 KEYREMOVAL (KEY-03): the locking read also returns deleted_at and a tombstone raises KEY_DELETED (55000), so no strategy links a key with no credentials.';

-- Re-issued exactly as 20260410225610 issued it (CREATE OR REPLACE keeps the ACL; this makes it explicit).
REVOKE ALL ON FUNCTION public.check_strategy_api_key_ownership() FROM PUBLIC, anon, authenticated;

-- ==========================================================================
-- STEP 8 (plan 03, KEY-03): enforce_strategy_keys_owner_coherence() refuses a tombstone
-- ==========================================================================
-- Re-based on the newest definition, 20260710120000 (no later migration redefines it). KEPT byte
-- for byte: the strategy read, the two NULL checks, the three owner/coherence blocks with their
-- messages (test_strategy_keys_rls.sql pins the '%must match%' and '%cross-tenant%' arms), SECURITY
-- DEFINER, the pinned search_path, the ADR-0020 least-disclosure comment. NEW: the key read is a
-- FOR SHARE locking read that also returns deleted_at, and after the owner checks a tombstone raises
-- KEY_DELETED (55000) when the row is inserted or its api_key_id changes.
CREATE OR REPLACE FUNCTION public.enforce_strategy_keys_owner_coherence()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key_owner      UUID;
  v_strategy_owner UUID;
  v_key_deleted    TIMESTAMPTZ;
BEGIN
  -- Phase 294 (KEY-03): the key read is a LOCKING read (FOR SHARE) that also returns deleted_at.
  -- A plain read could pass on the pre-tombstone version of the row, and the foreign key's own
  -- FOR KEY SHARE does not conflict with the tombstone UPDATE, so without this lock a delete and a
  -- link racing could leave a member row on a key with no credentials.
  SELECT user_id, deleted_at INTO v_key_owner, v_key_deleted FROM api_keys WHERE id = NEW.api_key_id FOR SHARE;
  SELECT user_id INTO v_strategy_owner FROM strategies WHERE id = NEW.strategy_id;
  IF v_key_owner IS NULL THEN
    RAISE EXCEPTION
      'strategy_keys.api_key_id (%) does not reference an existing api_keys row',
      NEW.api_key_id;
  END IF;
  IF v_strategy_owner IS NULL THEN
    RAISE EXCEPTION
      'strategy_keys.strategy_id (%) does not reference an existing strategies row',
      NEW.strategy_id;
  END IF;
  -- Least-disclosure (ADR-0020): this fn is SECURITY DEFINER and reads api_keys /
  -- strategies past their owner-only RLS, so it MUST NOT echo the resolved owner
  -- ids (v_key_owner / v_strategy_owner) into the client-facing error — that would
  -- turn a failed INSERT into a per-tenant ownership-disclosure + existence oracle.
  -- Only caller-supplied NEW.* values may appear; keep the '%must match%' and
  -- '%cross-tenant%' arms distinct (pinned by test_strategy_keys_rls.sql).
  IF NEW.owner_id IS DISTINCT FROM v_key_owner THEN
    RAISE EXCEPTION
      'strategy_keys.owner_id (%) must match the owner of api_key_id %',
      NEW.owner_id, NEW.api_key_id;
  END IF;
  IF v_strategy_owner IS DISTINCT FROM v_key_owner THEN
    RAISE EXCEPTION
      'strategy_keys: strategy owner must match api_key owner — cross-tenant attach blocked';
  END IF;
  -- LINK-TOMBSTONE-SK: Phase 294 (KEY-03). Linking a tombstone is refused; an UPDATE that leaves
  -- api_key_id alone is NOT newly refused (a member row of a key that was tombstoned behind the
  -- RPC's back can still be edited). The three owner checks above run first, so their messages
  -- still win. A constant message: ADR-0020, no id, no owner.
  IF (TG_OP = 'INSERT' OR NEW.api_key_id IS DISTINCT FROM OLD.api_key_id)
     AND v_key_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'KEY_DELETED'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.enforce_strategy_keys_owner_coherence() IS
  'Owner coherence of public.strategy_keys (the denormalized owner_id equals the key owner, the strategy owner equals the key owner), fires for service-role writers too. Phase 294 KEYREMOVAL (KEY-03): the key read is a FOR SHARE locking read, and a tombstone is refused with KEY_DELETED (55000) when a member row is inserted or its api_key_id changes.';

-- Re-issued exactly as 20260710120000 issued it.
REVOKE ALL ON FUNCTION public.enforce_strategy_keys_owner_coherence() FROM PUBLIC, anon, authenticated;

-- ==========================================================================
-- STEP 9 (plan 03, KEY-02 / KEY-03, CONTEXT [C7, OQ-3]): no API role deletes an api_keys row directly
-- ==========================================================================
-- ROOT CAUSE this closes: api_keys_owner is a FOR ALL policy and the inherited table grant gave anon
-- and authenticated DELETE, so a signed-in owner could `DELETE /rest/v1/api_keys?id=eq.<id>` and skip
-- both the tombstone (the row and every history row that cascades from it would be erased) and the
-- KEY-03 refusal of a strategy-linked key. The delete is now delete_allocator_api_key's alone.
-- MEASURED CONSUMERS (re-measured at planning time, assumption A5): no browser code deletes api_keys.
-- The two compensating deletes (src/app/api/strategies/create-with-key/route.ts and
-- src/app/api/keys/validate-and-encrypt/route.ts) and every e2e seed helper use the service client,
-- ApiKeyManager.tsx deletes nothing, and every function that deletes api_keys is SECURITY DEFINER and
-- runs as the table owner. service_role keeps DELETE (account erasure and the draft sweeps).
-- This touches DELETE ONLY: authenticated keeps its column-level SELECTs, and nothing here grants a
-- table-level SELECT (that would expose the ciphertext columns).
REVOKE DELETE ON public.api_keys FROM authenticated, anon;

-- ==========================================================================
-- STEP 10 (plan 04, KEY-01): api_keys.reconnected_at, the time of the last reconnect
-- ==========================================================================
-- A reconnect clears disconnected_at, so nothing on the row says WHEN the key came back. The pending
-- note on Profile -> Exchanges needs that moment to tell a recompute that has not caught up (the key's
-- derive job is older than the change) from one that has. The reconnect RPC (STEP 11) stamps it with the
-- transaction's now(). A job the reconnect INSERTS has created_at equal to it, but the helper folds into an
-- in-flight job and reuses a failed_retry one, and both keep their old created_at, so created_at cannot say
-- whether a job carries the change. The status read (STEP 12) returns updated_at for that: every state
-- transition moves it, and a reused or folded job's next transition comes after this commit.
-- Nullable, no default, no backfill: a key never reconnected keeps NULL, and no row is read here.
ALTER TABLE public.api_keys ADD COLUMN reconnected_at timestamptz;

COMMENT ON COLUMN public.api_keys.reconnected_at IS
  'Phase 294 KEYREMOVAL (KEY-01). The transaction time of the key''s LAST reconnect (reconnect_allocator_api_key stamps it with now(), the created_at of the derive_broker_dailies job it enqueues WHEN that job is a fresh insert; a job the reconnect folded into or reused keeps its older created_at, so compare a job''s updated_at, not its created_at, with this column). A key keeps only its latest change: a later reconnect overwrites it, and a disconnect or a delete does not clear it. NULL for a key that was never reconnected. Read only by the pending note, through get_allocator_recompute_state; written only by the reconnect RPC.';

-- ⛔⛔ DEPLOY ORDER. THIS PR CARRIES THE GRANT AND NOTHING THAT READS IT. Any app code that adds
-- reconnected_at to the user-scoped api_keys column list ships in the app-backend PR and merges ONLY
-- AFTER PROD HAS APPLIED THIS MIGRATION. A column list ahead of the GRANT makes every user-scoped
-- api_keys SELECT answer PostgREST 42501 "permission denied for column" (the same sentence, and the same
-- reason, as deleted_at above and 20261125132334). authenticated only, SELECT only: no browser role
-- writes the column, and anon is granted nothing.
GRANT SELECT (reconnected_at) ON public.api_keys TO authenticated;

-- ==========================================================================
-- STEP 11 (plan 04, KEY-01 / KEY-02): reconnect_allocator_api_key stamps reconnected_at, refuses a
-- tombstone and enqueues the key's derive
-- ==========================================================================
-- Re-based on the newest definition, 20261126140500 (re-grepped across every migration at HEAD: no later
-- file redefines it). The shipped body is copied BYTE FOR BYTE and only lines are ADDED, so the nine
-- RECON twins of test_api_keys_account_identity.sql, which edit that body, keep their find strings and
-- stay unique here. ADDED: the v_deleted_at declaration; the tombstone refusal right after the ownership
-- check; the reconnected_at line in the UPDATE's SET list (placed ahead of sync_status so the two-line
-- adjacency of sync_status and history_inclusion that RECON-hist edits is untouched); the key-derive enqueue
-- after the UPDATE.
-- ENQUEUE: the key's derive_broker_dailies, never the compose. The key-mode derive's epilogue enqueues the
-- allocator compose itself on success, on the short exit, on a named refusal and on the outer timeout, so
-- a compose enqueued here would run first and count the reconnected key as live on stale inputs.
-- The ownership check above the enqueue is the ONLY one: the api-key branch of enqueue_compute_job checks
-- no owner.
-- ⛔ CREATE OR REPLACE on the unchanged signature keeps ONE overload; the ACL pair of 20261126140500 is
-- re-issued anyway, because this repo re-asserts an ACL whenever it re-creates a function.
CREATE OR REPLACE FUNCTION public.reconnect_allocator_api_key(
  p_api_key_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner        UUID;
  v_already_disc TIMESTAMPTZ;
  v_exchange     TEXT;
  v_venue_acct   TEXT;
  v_venue_server TEXT;
  v_deleted_at   TIMESTAMPTZ;
  v_uid          UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated'
      USING ERRCODE = '42501';
  END IF;

  SELECT user_id, disconnected_at, exchange, venue_account_id, venue_server
    INTO v_owner, v_already_disc, v_exchange, v_venue_acct, v_venue_server
    FROM api_keys WHERE id = p_api_key_id;

  IF v_owner IS NULL OR v_owner <> v_uid THEN
    RAISE EXCEPTION 'reconnect_allocator_api_key: caller does not own api_key %', p_api_key_id
      USING ERRCODE = '42501';  -- insufficient_privilege
  END IF;

  -- RECONNECT-TOMBSTONE (Phase 294, KEY-02): a deleted key holds no credentials and is never revived.
  -- SQLSTATE 55000, not 23505: the shipped UI reads 23505 as "already connected". A constant message that
  -- names no id. Raised before any write and before the refusal below, so nothing changes and nothing is
  -- enqueued. A delete that commits between this read and the UPDATE below is stopped by
  -- api_keys_tombstone_is_departed, which refuses the UPDATE that would clear disconnected_at.
  SELECT deleted_at INTO v_deleted_at FROM api_keys WHERE id = p_api_key_id;
  IF v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'KEY_DELETED'
      USING ERRCODE = '55000';
  END IF;

  -- Idempotent: not disconnected → NO-OP.
  IF v_already_disc IS NULL THEN
    RETURN false;
  END IF;

  -- Phase 167.1.2 Pitfall 5: a LIVE sibling already holds this account. Refuse
  -- by name before the UPDATE reaches api_keys_user_exchange_venue_account_uniq.
  -- A concurrent race past this check still hits the index and raises the SAME
  -- SQLSTATE, so one client mapping covers both, for the null-null and equal-server
  -- pairs only. A concurrent race on a null-vs-set pair is NOT caught by the index.
  -- PROD on 2026-11-26 held 0 MT5 keys with no server (live or disconnected), and the
  -- connect writers refuse an MT5 key with no server (PR-2b-2, founder ruling CONTEXT
  -- Q6), so that pair cannot arise from current writers.
  -- Phase 225 / CONN-03: "the same account" now means the same login AND, when both
  -- keys carry a server, the same server. A key whose server is not captured yet
  -- (NULL) reads as a wildcard and still counts as the same account.
  IF v_venue_acct IS NOT NULL AND EXISTS (
    SELECT 1
      FROM api_keys s
     WHERE s.user_id = v_uid
       AND s.exchange = v_exchange
       AND s.venue_account_id = v_venue_acct
       AND s.disconnected_at IS NULL
       AND s.id <> p_api_key_id
       AND (s.venue_server IS NULL OR v_venue_server IS NULL OR s.venue_server = v_venue_server)
  ) THEN
    RAISE EXCEPTION 'KEY_VENUE_ALREADY_CONNECTED'
      USING ERRCODE = 'unique_violation',
            DETAIL  = 'Another connected key of this user already reads the same exchange account.';
  END IF;

  UPDATE api_keys
    SET disconnected_at = NULL,
        sync_error      = NULL,
        reconnected_at  = now(),
        sync_status     = 'idle',
        history_inclusion = NULL
    WHERE id = p_api_key_id
      AND user_id = v_uid
      AND disconnected_at IS NOT NULL;

  -- RECONNECT-ENQUEUE (Phase 294, KEY-01): the key's own derive commits with the reconnect, in this
  -- transaction. A fresh insert has created_at equal to reconnected_at above; a fold or a reuse keeps the old
  -- created_at, and get_allocator_recompute_state reports updated_at for that. The target is the key this call just
  -- reconnected and the ownership check above has passed. No compose is enqueued here: the key-mode
  -- derive's epilogue enqueues it.
  PERFORM public._enqueue_lifecycle_recompute('derive_broker_dailies', p_api_key_id);

  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.reconnect_allocator_api_key IS
  'Migration 075: reverse of disconnect_allocator_api_key. Clears disconnected_at + resets sync_error and sync_status=idle so the next cron tick picks the key up fresh. Returns false if the key was not disconnected. Phase 167.1.2: refuses with SQLSTATE 23505 and message KEY_VENUE_ALREADY_CONNECTED, leaving the key disconnected, when a LIVE key of the same user, exchange and venue_account_id exists; a race that reaches api_keys_user_exchange_venue_account_uniq raises the same SQLSTATE (null-null and equal-server pairs only; the index admits a null server beside a set one, so a race on that pair is not caught there). Phase 225: a live sibling on a DIFFERENT server no longer blocks it; a sibling whose server or this key''s server is NULL (not captured yet) is a wildcard and still blocks it. A successful reconnect also resets history_inclusion to NULL, so an include/exclude choice made for a past departure never applies to a later one. Phase 294 KEYREMOVAL: a reconnect stamps api_keys.reconnected_at with the transaction time and enqueues the key''s derive_broker_dailies in the same transaction (its epilogue enqueues the allocator compose; none is enqueued here); a deleted key (tombstone) is refused with SQLSTATE 55000 KEY_DELETED, which changes and enqueues nothing.';

-- The ACL pair of 20261126140500, re-issued verbatim.
REVOKE ALL ON FUNCTION public.reconnect_allocator_api_key(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconnect_allocator_api_key(uuid)
  TO authenticated;

-- ==========================================================================
-- STEP 12 (plan 04, KEY-01): public.get_allocator_recompute_state(), the owner-scoped status read
-- ==========================================================================
-- The pending note on Profile -> Exchanges needs to know whether the caller's recompute has caught up with
-- a change. compute_jobs is deny-all to the browser, so this definer function is the only window onto it.
-- It answers for the SIGNED-IN CALLER ONLY, from auth.uid(), never from a parameter:
--   (a) the caller's current derive_allocator_equity job (allocator_id = the caller), api_key_id NULL;
--   (b) for each api_keys row of the caller whose reconnected_at is set, that key's current
--       derive_broker_dailies job.
-- "Current" is the IN-FLIGHT job (pending, running or done_pending_children: at most one per target, the unique
-- index), else the job LAST WRITTEN (updated_at). A lifecycle change folds into the in-flight row and reuses a sole
-- failed_retry row, and both keep their old created_at, so a newest-by-created_at read could return an older
-- terminal row beside the in-flight one that carries the change, and, once that reused row ends, a newer terminal
-- row that was queued after it but last written before it (PR1 review round 2, R2-02).
-- FIVE COLUMNS ONLY, kind, api_key_id, status, created_at and updated_at. created_at is when the job was
-- first queued and updated_at is its last write (a state transition, or a heartbeat or metadata write on an
-- in-flight job: the worker's two metadata writers, mark_compute_job_kept_figures and retract_ledger_refresh_marker,
-- are called on the job being run and on a deduped in-flight job, never on a terminal row in practice; the database
-- does not forbid it, so this is not held): a job that carries a change is recognised by
-- updated_at, never by created_at (see STEP 10). No last_error, no metadata, no attempts and no job id: error
-- text can carry exchange and infrastructure detail, and the note needs none of it.
-- Shape of get_user_compute_jobs (STABLE, SECURITY DEFINER, no sub claim answers nothing), without that
-- function's strategy and portfolio joins: neither target type is a strategy or a portfolio here.
-- ⚠️ Without a sub claim the read answers an EMPTY SET WITHOUT AN ERROR (the same contract as
-- get_user_compute_jobs; see src/lib/compute-jobs-read.ts), so a caller must hold a signed-in session.
-- LANGUAGE plpgsql, so CREATE resolves no table.
CREATE FUNCTION public.get_allocator_recompute_state()
RETURNS TABLE(kind text, api_key_id uuid, status text, created_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  (SELECT cj.kind, cj.api_key_id, cj.status, cj.created_at, cj.updated_at
     FROM public.compute_jobs cj
    WHERE cj.allocator_id = v_uid
      AND cj.kind = 'derive_allocator_equity'
    ORDER BY (cj.status IN ('pending', 'running', 'done_pending_children')) DESC, cj.updated_at DESC, cj.id DESC
    LIMIT 1)
  UNION ALL
  (SELECT j.kind, j.api_key_id, j.status, j.created_at, j.updated_at
     FROM public.api_keys k
    CROSS JOIN LATERAL (
            SELECT kj.kind, kj.api_key_id, kj.status, kj.created_at, kj.updated_at
              FROM public.compute_jobs kj
             WHERE kj.api_key_id = k.id
               AND kj.kind = 'derive_broker_dailies'
             ORDER BY (kj.status IN ('pending', 'running', 'done_pending_children')) DESC, kj.updated_at DESC, kj.id DESC
             LIMIT 1) j
    WHERE k.user_id = v_uid
      AND k.reconnected_at IS NOT NULL);
END;
$$;

-- A new function inherits default EXECUTE for anon from pg_default_acl: revoke it. authenticated is the
-- only API role that calls the read, from a signed-in session.
REVOKE ALL ON FUNCTION public.get_allocator_recompute_state()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_allocator_recompute_state()
  TO authenticated;

COMMENT ON FUNCTION public.get_allocator_recompute_state() IS
  'Phase 294 KEYREMOVAL (KEY-01): the owner-scoped status read behind the pending note. Returns, for the SIGNED-IN CALLER ONLY (auth.uid(), never a parameter), the caller''s current derive_allocator_equity job and the current derive_broker_dailies job of each of the caller''s keys with reconnected_at set, as (kind, api_key_id, status, created_at, updated_at); api_key_id is NULL on the compose row. Current means the in-flight job (pending, running or done_pending_children) when there is one, else the one last written (updated_at). created_at is when the job was first queued, updated_at its last write (a state transition, or a heartbeat or metadata write on an in-flight job): a lifecycle change folds into an in-flight job and reuses a failed_retry one without moving created_at, so a job carries a change when its updated_at is at or after the change''s time (reconnected_at, or the action''s commit), never by created_at. No last_error, no metadata, no job id. WITHOUT A SUB CLAIM IT RETURNS AN EMPTY SET AND NO ERROR, so a caller must hold a signed-in session. STABLE SECURITY DEFINER, search_path public, pg_catalog; PUBLIC and anon hold no EXECUTE, authenticated does.';

-- ==========================================================================
-- STEP 13 (plan 05, KEY-02, CONTEXT [C8, OQ-4]): public._api_key_has_history, one answer to "does this key
-- carry a book history?"
-- ==========================================================================
-- True when the key has a key-mode csv_daily_returns row (the XOR check on that table makes api_key_id set
-- mean the per-key axis), an api_key_nav_marks row, or an allocator_equity_derived row whose kind is
-- key_inputs:<this key's id>. The two draft sweeps below read it: a key WITH history is tombstoned, a key
-- WITHOUT is still hard-deleted. Deliberately NOT history: allocator_holdings (ON DELETE RESTRICT, so a key
-- with holdings is never swept at all, as shipped), key_permission_audit and compute_jobs (bookkeeping, not a
-- book). Private: no API role can call it (it answers whether a stranger's key carries a record). STABLE.
-- LANGUAGE plpgsql, so CREATE resolves no table.
CREATE FUNCTION public._api_key_has_history(p_api_key_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.csv_daily_returns r WHERE r.api_key_id = p_api_key_id)
      OR EXISTS (SELECT 1 FROM public.api_key_nav_marks m WHERE m.api_key_id = p_api_key_id)
      OR EXISTS (SELECT 1 FROM public.allocator_equity_derived d WHERE d.kind = 'key_inputs:' || p_api_key_id::text);
END;
$$;

REVOKE ALL ON FUNCTION public._api_key_has_history(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public._api_key_has_history(uuid) IS
  'Phase 294 KEYREMOVAL (KEY-02, CONTEXT [C8, OQ-4]): does this api key carry a book history? True for a key-mode csv_daily_returns row, an api_key_nav_marks row, or an allocator_equity_derived row of kind key_inputs:<key id>. Read by the two draft sweeps (delete_api_key_if_unreferenced and cleanup_abandoned_wizard_drafts): a key with history is tombstoned, a key without is hard-deleted. allocator_holdings is not history here (its foreign key is RESTRICT, so such a key is never swept). STABLE, private: no API role holds EXECUTE.';

-- ==========================================================================
-- STEP 14 (plan 05, KEY-02, CONTEXT [C8, OQ-4]): delete_api_key_if_unreferenced tombstones a key with history
-- ==========================================================================
-- Re-based on its only definition, 20260602183000 (M-0347). The route that calls it (the wizard-draft delete,
-- with the signed-in user's client) and the owner gate are unchanged: signature, SECURITY DEFINER, search_path
-- public, pg_temp, lock_timeout 3s and the ACL are all as shipped.
-- WHAT CHANGED. (1) The strategies-only NOT EXISTS is now the one link predicate, so a key that is a
-- strategy_keys member of a composite is left alone too (CONTEXT [C8]). (2) A key with history is TOMBSTONED
-- through the private writer instead of deleted, so a draft sweep never erases a book history; a key with no
-- history is still hard-deleted. (3) A tombstone is not touched: it is already departed, and only account
-- erasure removes it.
-- The shipped body was ONE statement so a concurrent wizard re-attaching the key could not have its strategy's
-- key revoked. The owner gate now sits in a SELECT ... FOR UPDATE on the key row: a concurrent attach takes the
-- foreign key's share lock on that row, so it either commits first (the link predicate below sees it) or waits
-- and then meets the tombstone refusal of the link triggers. REASONED, NOT MEASURED (two backends).
-- Returns the number of keys whose credentials were removed (deleted OR tombstoned): 1, or 0 when the key is
-- not the caller's, is linked to a strategy, or is already a tombstone. The route reads only whether that
-- number is above zero.
-- The sweep enqueues NO compose: the cron has no caller identity, KEY-01's contract is the three user lifecycle
-- RPCs, and the 00:40 UTC recompute reads the departure (phase-agent decision, reversible by a later migration).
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
  'Atomic orphan-key revoke (audit M-0347), re-based by Phase 294 KEYREMOVAL (KEY-02, CONTEXT [C8, OQ-4]). For the key it is allowed to touch, a live key the caller owns (or any live key for a service caller, auth.uid() NULL and role not anon), that feeds no strategy (strategies.api_key_id or any strategy_keys row): a key with history (key-mode csv_daily_returns, api_key_nav_marks, or an allocator_equity_derived key_inputs row) is TOMBSTONED, a key without is hard-deleted. A tombstone is left alone. Returns the number of keys whose credentials were removed, deleted or tombstoned: 1 or 0. Enqueues no compose.';

-- The ACL pair of 20260602183000, re-issued (CREATE OR REPLACE keeps it, so this restates and does not change it).
REVOKE ALL ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  TO authenticated, service_role;

-- ==========================================================================
-- STEP 15 (plan 05, KEY-02, CONTEXT [C8, OQ-4]): cleanup_abandoned_wizard_drafts tombstones a key with history
-- ==========================================================================
-- Re-based on its only definition, 20260713120000 (CLEAN-01 + CLEAN-02): steps 1 and 2 and the three NOT EXISTS
-- clauses of step 3 are byte-identical; signature, attributes (SECURITY DEFINER, search_path public,
-- pg_catalog, lock_timeout 3s) and ACL are as shipped. ADDED: (a) step 3's hard delete also excludes keys that
-- carry a history; (b) a new step 4 tombstones, through the private writer, every candidate that passes the same
-- three clauses AND carries a history. swept_keys counts both (credentials removed either way). The sweep still
-- sets no sanitize signal and reuses no other sweep function (test_cleanup_orphaned_api_keys_sweep.sql reads this
-- body's source for both, so neither name may appear in it, comments included). It enqueues no compose: the cron
-- has no caller identity and the 00:40 UTC recompute reads the departure.
-- The tombstone step locks each candidate FOR UPDATE. An attach that arrives AFTER the lock (it takes the foreign
-- key's share lock) waits and then meets the tombstone refusal of the link triggers. An attach that already held
-- its share lock BEFORE the cursor reached the row has linked the key by the time the lock is granted, and the
-- cursor's own probes ran on the older snapshot, so the loop re-reads the link and the holdings in a NEW
-- statement (a fresh snapshot, taken after the lock) before it tombstones. The attach-after-lock order is REASONED, NOT
-- MEASURED: one session cannot interleave two backends. The attach-before-lock order IS reproduced in one session, by
-- KD-SWEEP-CRON-RECHECK-LINK: a test-local trigger links the second candidate when the first is tombstoned, which the
-- cursor's snapshot cannot see, so only the strategy-link re-check spares it (its twin removes that call alone; the
-- holdings half of the re-check is pinned by the holdings reader census). KD-SWEEP-CRON-SPARE-* hold the step-4
-- probes, each with a layered twin that removes the cursor clause and the matching re-check together, and
-- KD-SWEEP-CRON-NOHIST-* hold step 3's three probes on keys without a history.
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

-- Cron-called destructive mutator: NOT callable by end users. service_role only. The ACL of 20260713120000,
-- re-issued.
REVOKE ALL ON FUNCTION public.cleanup_abandoned_wizard_drafts()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_abandoned_wizard_drafts()
  TO service_role;

COMMENT ON FUNCTION public.cleanup_abandoned_wizard_drafts() IS
  'CLEAN-01 + CLEAN-02, re-based by Phase 294 KEYREMOVAL (KEY-02, CONTEXT [C8, OQ-4]): atomically DELETE abandoned wizard drafts (source=wizard, status=draft, review_note IS NULL, created_at < now() - 7 days, LOCKED 7d policy) and sweep their now-orphaned api_keys in ONE transaction. Member keys are captured BEFORE the strategy_keys CASCADE; the sweep spares any key still referenced by strategies.api_key_id, strategy_keys, or allocator_holdings. A swept key with NO history is hard-deleted; a swept key WITH a history (key-mode csv_daily_returns, api_key_nav_marks, or an allocator_equity_derived key_inputs row) is TOMBSTONED, never erased. swept_keys counts both (credentials removed either way). Enqueues no compose. Never sets the sanitize signal; never reuses the single-axis orphan-revoke RPC. service_role only (cron).';

-- ==========================================================================
-- STEP 16 (plan 05, orchestrator amendment D-02-1, KEY-02): sanitize_user erases the subject's holdings before
-- their keys
-- ==========================================================================
-- THE DEFECT (measured 2026-12-20 on the pg-lane and the local stack, before any tombstone was involved).
-- sanitize_user (GDPR Art. 17) deletes the subject's api_keys, and allocator_holdings.api_key_id is a foreign
-- key ON DELETE RESTRICT. A user whose key has a holdings row therefore made the function raise 23503 and
-- nothing was erased. Before this phase a user who deleted a key with the holdings box ticked left no holdings
-- behind; a delete is now a tombstone that KEEPS the holdings (P-10), so the failure reaches every such user.
-- THE FIX is at its root, in the erasure function and not in the tombstone: one statement, added immediately
-- before the api_keys delete, removes the subject's holdings, which the holdings table keys on the allocator id.
-- Account erasure stays a TRUE delete (CONTEXT: "Account deletion and the quantalyze.sanitize_in_progress
-- path stay a TRUE delete").
-- The body is the newest definition, 20261201150000 (no later migration redefines it), copied unchanged except
-- for that statement and its comment. Signature, SECURITY DEFINER, search_path public, pg_catalog and the ACL
-- (service_role only) are as shipped; the sanitize signal is set at the top of the function exactly as before.
-- NOT CHANGED, and a founder call: allocator_equity_derived rows of a sanitised user are still kept (they
-- cascade from auth.users only). That is pre-existing (deferred-items D-02-2); a tombstone keeps them by design
-- (P-10), so after this phase they also outlive a key delete.
-- VAC-04 note for the ship step: this re-basing changes an existing function body, so supabase/schema/functions
-- needs its snapshot regenerated and the migration needs a prod-body-ack for it (plan 07's inventory names the
-- other re-based functions; this one is added by the amendment).
CREATE OR REPLACE FUNCTION public.sanitize_user(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_already_sanitized BOOLEAN;
  v_target_email      TEXT;
  v_orphan_count      INTEGER := 0;
  v_orphan_org_id     UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'sanitize_user: p_user_id is required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- audit-2026-05-07 H-0900 (preserved): advisory lock so concurrent admin
  -- clicks serialize on the same user.
  PERFORM pg_advisory_xact_lock(hashtext('sanitize_user:' || p_user_id::text));

  -- mig 120 P911 (preserved): signal the sentinel-rejection triggers.
  PERFORM set_config('quantalyze.sanitize_in_progress', 'on', true);

  SELECT (display_name = '[deleted]') INTO v_already_sanitized
  FROM profiles WHERE id = p_user_id;

  IF v_already_sanitized IS NULL THEN
    RETURN FALSE;
  END IF;

  IF v_already_sanitized THEN
    RETURN FALSE;
  END IF;

  SELECT email INTO v_target_email FROM profiles WHERE id = p_user_id;

  -- audit-2026-05-07 H-0908 + H-0909 (preserved): sole-admin organization
  -- detection with audit emission.
  BEGIN
    FOR v_orphan_org_id IN
      SELECT om1.organization_id
        FROM organization_members om1
       WHERE om1.user_id = p_user_id
         AND om1.role IN ('owner', 'admin')
         AND NOT EXISTS (
           SELECT 1 FROM organization_members om2
            WHERE om2.organization_id = om1.organization_id
              AND om2.user_id <> p_user_id
              AND om2.role IN ('owner', 'admin')
         )
    LOOP
      PERFORM public.log_audit_event_service(
        p_user_id,
        'organization.orphaned_by_sanitize',
        'organization',
        v_orphan_org_id,
        jsonb_build_object(
          'reason',           'sole_admin_sanitized',
          'organization_id',  v_orphan_org_id,
          'sanitized_user_id', p_user_id
        )
      );
      v_orphan_count := v_orphan_count + 1;
    END LOOP;
  EXCEPTION
    WHEN unique_violation
      OR check_violation
      OR string_data_right_truncation
      OR numeric_value_out_of_range
      OR insufficient_privilege THEN
      RAISE NOTICE 'audit-2026-05-07 H-0908/H-0909: orphan-organization audit emission failed for user % (sqlstate=%, msg=%); sanitize continues',
        p_user_id, SQLSTATE, SQLERRM;
  END;

  UPDATE profiles SET
    display_name  = '[deleted]',
    company       = NULL,
    description   = NULL,
    email         = NULL,
    telegram      = NULL,
    website       = NULL,
    linkedin      = NULL,
    avatar_url    = NULL,
    bio           = NULL,
    years_trading = NULL,
    aum_range     = NULL,
    partner_tag   = NULL
  WHERE id = p_user_id
    AND display_name IS DISTINCT FROM '[deleted]';

  -- GDPR-ERASE (Phase 227 JOBLEDGER review): compute_job_attempt_failures keeps error_text
  -- that can name a broker account. Its owner FKs cascade only when the OWNER ROW IS DELETED,
  -- and this function deletes api_keys but only ANONYMIZES strategies, portfolios and
  -- auth.users, so the strategy_id, portfolio_id and allocator_id cascades never fire here.
  -- Delete the subject's records explicitly, for all four owner keys, before the api_keys
  -- delete below (whose cascade would take the api_key_id rows anyway). The ledger holds no
  -- counter anything depends on, so unlike strategy_shares a DELETE is the right erasure.
  DELETE FROM compute_job_attempt_failures
   WHERE allocator_id = p_user_id
      OR strategy_id  IN (SELECT id FROM strategies WHERE user_id = p_user_id)
      OR portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id)
      OR api_key_id   IN (SELECT id FROM api_keys   WHERE user_id = p_user_id);

  -- Phase 294 (D-02-1): the subject's holdings go BEFORE their keys. The holdings foreign key on api_key_id is ON
  -- DELETE RESTRICT, and since a key delete became a tombstone that KEEPS the holdings, a user who deleted keys
  -- can still own holdings here. Without this statement the api_keys delete below raised 23503 and nothing was erased.
  DELETE FROM allocator_holdings WHERE allocator_id = p_user_id;

  DELETE FROM api_keys WHERE user_id = p_user_id;

  UPDATE strategies SET
    name                 = '[deleted strategy]',
    description          = NULL,
    codename             = NULL,
    public_contact_email = NULL,
    partner_tag          = NULL,
    review_note          = NULL
  WHERE user_id = p_user_id
    AND name IS DISTINCT FROM '[deleted strategy]';

  UPDATE trades SET
    raw_data          = NULL,
    exchange_order_id = NULL,
    exchange_fill_id  = NULL
  WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id)
    AND (raw_data IS NOT NULL OR exchange_order_id IS NOT NULL OR exchange_fill_id IS NOT NULL);

  -- Phase 164 / B1 (2026-08-27) — kill every share link the subject minted.
  -- `strategy_shares` (migration 20260827120000) holds a `generation` counter
  -- from which an anonymous capability URL to an UNPUBLISHED factsheet is
  -- derived in Node. The anonymize above does NOT empty the factsheet, and
  -- neither FK cascade fires here because this function deletes neither
  -- `profiles` nor `auth.users` — so without this statement every link the
  -- subject ever handed out keeps working forever after their Art. 17 erasure,
  -- and the far-future `banned_until` below means they can never log back in
  -- to revoke it themselves.
  --
  -- Bumping `generation` is what actually kills the links: the token is
  -- HMAC(secret, strategy_id || generation), so +1 invalidates every url ever
  -- copied, at once. Stamping `revoked_at` alone would be COSMETIC.
  --
  -- REVOKE, NEVER DELETE. A delete discards the counter; the next mint for that
  -- strategy would restart at generation 1 and RESURRECT every token minted at
  -- generation 1, including ones already revoked. The row holds no PII, so
  -- retaining it costs the subject nothing.
  UPDATE strategy_shares
     SET revoked_at = now(),
         generation = generation + 1
   WHERE created_by = p_user_id
     AND revoked_at IS NULL;

  IF v_target_email IS NOT NULL THEN
    -- ⛔ verification_requests_legacy IS THE TABLE. `verification_requests` is a
    -- VIEW (relkind 'v', 13 cols) that 20260620120000_verification_requests_view_shim_apply.sql
    -- repointed this DELETE away from — MANDATORY, because erasure aimed at the
    -- view hits its INSTEAD OF trigger instead of the rows. That shim was a
    -- SURGICAL in-place patch, so it matches no grep for this function and the
    -- repo held no copy of it; re-basing on the newest FULL body in the repo
    -- (20260517013100) therefore silently REVERTED it. See DRIFT-02 in root
    -- TODOS.md. Corrected 2026-08-27 against PROD's live pg_get_functiondef
    -- (md5 2f4ccf13db95b93464e028e5bce1e0f4) — the diff proved this identifier
    -- was the ONLY substantive drift in the whole 193-line body.
    DELETE FROM verification_requests_legacy WHERE email = v_target_email;

    -- audit-2026-05-07 M-0796 + PR #182 retro audit (Task #57): purge
    -- notification_dispatches rows keyed to the target user's email. The
    -- retention cron's 180d wall is too slow for GDPR Art. 17 — explicit
    -- erasure must remove recipient PII immediately. Filter by
    -- recipient_email (the only PII surface on notification_dispatches)
    -- instead of user_id (the table has no user_id column per mig
    -- 20260409002118). v_target_email is captured before the profiles
    -- UPDATE that nulls profiles.email.
    --
    -- Retro fix: case-insensitive LOWER(...) match. Per RFC 5321 email
    -- domain is always case-insensitive, and the local-part is case-
    -- insensitive in mainstream MTAs. A case-sensitive match could miss
    -- rows where profiles.email and notification_dispatches.recipient_email
    -- differ only in casing — silently breaching the GDPR Art. 17
    -- invariant this DELETE upholds.
    DELETE FROM notification_dispatches
     WHERE LOWER(recipient_email) = LOWER(v_target_email);
  END IF;

  UPDATE portfolios SET
    name        = '[deleted portfolio]',
    description = NULL
  WHERE user_id = p_user_id
    AND name IS DISTINCT FROM '[deleted portfolio]';

  DELETE FROM allocator_preferences WHERE user_id = p_user_id;
  DELETE FROM user_favorites        WHERE user_id = p_user_id;
  DELETE FROM user_notes            WHERE user_id = p_user_id;
  DELETE FROM investor_attestations WHERE user_id = p_user_id;
  DELETE FROM user_app_roles        WHERE user_id = p_user_id;
  DELETE FROM organization_members  WHERE user_id = p_user_id;

  DELETE FROM match_batches WHERE allocator_id = p_user_id;
  DELETE FROM organization_invites WHERE invited_by = p_user_id;

  UPDATE organizations
    SET created_by = NULL
    WHERE created_by = p_user_id
      AND created_by IS NOT NULL;

  DELETE FROM auth.refresh_tokens WHERE user_id::text = p_user_id::text;
  DELETE FROM auth.sessions       WHERE user_id = p_user_id;

  UPDATE auth.users SET
    email               = NULL,
    encrypted_password  = NULL,
    raw_user_meta_data  = '{}'::jsonb,
    raw_app_meta_data   = '{}'::jsonb,
    -- A FINITE far-future ban, never 'infinity' (Phase 249 TESTLANES, 2026-12-01).
    -- GoTrue cannot read 'infinity' into a Go time value, so the erased user's admin
    -- reads fail and the admin user listing fails for everyone. This value was measured
    -- readable by GoTrue on the local-stack lane on 2026-12-01.
    banned_until        = '9999-12-31 00:00:00+00'::timestamptz,
    email_confirmed_at  = NULL,
    phone               = NULL,
    phone_confirmed_at  = NULL
  WHERE id = p_user_id;

  -- audit-2026-05-07 H-0899 + H-0905 (preserved): emit the audit-of-the-sanitize.
  BEGIN
    PERFORM public.log_audit_event_service(
      p_user_id,
      'gdpr.sanitize_user',
      'profile',
      p_user_id,
      jsonb_build_object(
        'orphaned_organizations', v_orphan_count,
        'sanitize_path',          'sanitize_user_rpc',
        'completed_at',           now()
      )
    );
  EXCEPTION
    WHEN unique_violation
      OR check_violation
      OR string_data_right_truncation
      OR numeric_value_out_of_range
      OR insufficient_privilege THEN
      RAISE NOTICE 'audit-2026-05-07 H-0899/H-0905: sanitize audit emission failed for user % (sqlstate=%, msg=%); sanitize succeeded',
        p_user_id, SQLSTATE, SQLERRM;
  END;

  RETURN TRUE;
END;
$$;

-- The ACL of 20260417110538 and its successors, re-issued (CREATE OR REPLACE keeps it, and creates the function
-- with default grants where a gate lane carries none, so it is restated).
REVOKE ALL ON FUNCTION public.sanitize_user(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sanitize_user(UUID) TO service_role;

-- ==========================================================================
-- STEP 3: self-verify, CATALOGUE ONLY (no table is read)
-- ==========================================================================
-- Asserted: exactly one disconnect_allocator_api_key that resolves as (uuid, text), SECURITY
-- DEFINER with the pinned search_path, anon without and authenticated with EXECUTE, PUBLIC
-- without; the helper exists once and none of PUBLIC, anon, authenticated, service_role holds
-- EXECUTE on it. Deliberately NOT asserted: any function BODY text. The SQL gate's twins edit
-- that text, and a verify that asserted it would abort the apply of a mutated copy before
-- the gate could go RED on the behaviour.
DO $verify$
DECLARE
  v_n      integer;
  v_fn_oid oid;
  v_h_oid  oid;
BEGIN
  SELECT count(*) INTO v_n
    FROM pg_proc p
   WHERE p.proname = 'disconnect_allocator_api_key'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public.disconnect_allocator_api_key, found %', v_n;
  END IF;

  v_fn_oid := to_regprocedure('public.disconnect_allocator_api_key(uuid, text)');
  IF v_fn_oid IS NULL THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: public.disconnect_allocator_api_key(uuid, text) missing';
  END IF;

  IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: disconnect_allocator_api_key is not SECURITY DEFINER';
  END IF;

  IF NOT COALESCE((SELECT 'search_path=public, pg_temp' = ANY (p.proconfig)
                     FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: disconnect_allocator_api_key is missing SET search_path = public, pg_temp';
  END IF;

  IF has_function_privilege('anon', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: anon still holds EXECUTE on disconnect_allocator_api_key';
  END IF;
  IF NOT has_function_privilege('authenticated', v_fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: authenticated lacks EXECUTE on disconnect_allocator_api_key';
  END IF;
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_fn_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC still holds EXECUTE on disconnect_allocator_api_key';
  END IF;

  SELECT count(*) INTO v_n
    FROM pg_proc p
   WHERE p.proname = '_enqueue_lifecycle_recompute'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public._enqueue_lifecycle_recompute, found %', v_n;
  END IF;

  v_h_oid := to_regprocedure('public._enqueue_lifecycle_recompute(text, uuid)');
  IF v_h_oid IS NULL THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: public._enqueue_lifecycle_recompute(text, uuid) missing';
  END IF;

  IF has_function_privilege('anon', v_h_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_h_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_h_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: an API role still holds EXECUTE on the private helper _enqueue_lifecycle_recompute';
  END IF;
  IF EXISTS (SELECT 1
               FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_h_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC still holds EXECUTE on the private helper _enqueue_lifecycle_recompute';
  END IF;

  -- Plan 02 (KEY-02): the tombstone schema, the private writer and the re-created delete.
  -- Catalogue only, in a nested block so plan 01's declarations are left as they are.
  DECLARE
    v_del_oid oid;
    v_tb_oid  oid;
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = 'public.api_keys'::regclass
                      AND a.attname = 'deleted_at' AND NOT a.attisdropped) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.api_keys.deleted_at is missing';
    END IF;
    IF COALESCE((SELECT a.attnotnull FROM pg_attribute a
                  WHERE a.attrelid = 'public.api_keys'::regclass
                    AND a.attname = 'api_key_encrypted' AND NOT a.attisdropped), true) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: api_keys.api_key_encrypted is still NOT NULL, so a tombstone cannot clear it';
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_constraint c
     WHERE c.conrelid = 'public.api_keys'::regclass
       AND c.contype = 'c'
       AND c.conname IN ('api_keys_credential_required_unless_deleted',
                         'api_keys_tombstone_is_departed',
                         'api_keys_tombstone_has_no_credentials');
    IF v_n <> 3 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected the three tombstone CHECK constraints on public.api_keys, found %', v_n;
    END IF;
    IF NOT has_column_privilege('authenticated', 'public.api_keys', 'deleted_at', 'SELECT') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: authenticated lacks SELECT on api_keys.deleted_at';
    END IF;
    IF has_column_privilege('anon', 'public.api_keys', 'deleted_at', 'SELECT') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: anon holds SELECT on api_keys.deleted_at';
    END IF;

    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = 'delete_allocator_api_key'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public.delete_allocator_api_key, found %', v_n;
    END IF;
    v_del_oid := to_regprocedure('public.delete_allocator_api_key(uuid, boolean, text)');
    IF v_del_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.delete_allocator_api_key(uuid, boolean, text) missing';
    END IF;
    IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_del_oid), false) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: delete_allocator_api_key is not SECURITY DEFINER';
    END IF;
    IF has_function_privilege('anon', v_del_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: anon holds EXECUTE on delete_allocator_api_key';
    END IF;
    IF NOT has_function_privilege('authenticated', v_del_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_del_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: authenticated or service_role lacks EXECUTE on delete_allocator_api_key';
    END IF;
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_del_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC holds EXECUTE on delete_allocator_api_key';
    END IF;

    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = '_tombstone_api_key'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public._tombstone_api_key, found %', v_n;
    END IF;
    v_tb_oid := to_regprocedure('public._tombstone_api_key(uuid, text)');
    IF v_tb_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public._tombstone_api_key(uuid, text) missing';
    END IF;
    IF has_function_privilege('anon', v_tb_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_tb_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_tb_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: an API role still holds EXECUTE on the private writer _tombstone_api_key';
    END IF;
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_tb_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC still holds EXECUTE on the private writer _tombstone_api_key';
    END IF;
  END;

  -- Plan 03 (KEY-03): the link predicate. Catalogue only, in a nested block of its own.
  DECLARE
    v_ft_oid oid;
  BEGIN
    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = '_api_key_feeds_strategy'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public._api_key_feeds_strategy, found %', v_n;
    END IF;
    v_ft_oid := to_regprocedure('public._api_key_feeds_strategy(uuid)');
    IF v_ft_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public._api_key_feeds_strategy(uuid) missing';
    END IF;
    IF has_function_privilege('anon', v_ft_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_ft_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_ft_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: an API role still holds EXECUTE on the private predicate _api_key_feeds_strategy';
    END IF;
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_ft_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC still holds EXECUTE on the private predicate _api_key_feeds_strategy';
    END IF;
  END;

  -- Plan 03 (KEY-03): the two re-based link-trigger functions keep their definer posture and stay
  -- closed to the browser roles. Catalogue only: no body text is asserted.
  DECLARE
    v_t1_oid oid;
    v_t2_oid oid;
  BEGIN
    v_t1_oid := to_regprocedure('public.check_strategy_api_key_ownership()');
    v_t2_oid := to_regprocedure('public.enforce_strategy_keys_owner_coherence()');
    IF v_t1_oid IS NULL OR v_t2_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: check_strategy_api_key_ownership() or enforce_strategy_keys_owner_coherence() missing';
    END IF;
    IF NOT COALESCE((SELECT bool_and(p.prosecdef) FROM pg_proc p WHERE p.oid IN (v_t1_oid, v_t2_oid)), false) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: a link-trigger function is no longer SECURITY DEFINER';
    END IF;
    IF has_function_privilege('anon', v_t1_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_t1_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_t2_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_t2_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: anon or authenticated holds EXECUTE on a link-trigger function';
    END IF;
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid IN (v_t1_oid, v_t2_oid) AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC holds EXECUTE on a link-trigger function';
    END IF;
  END;

  -- Plan 03 (KEY-02 / KEY-03): the REVOKE took. "A silent no-op REVOKE shipped twice before"
  -- (20260810120000), so the effect is read back from the ACL, not assumed from the statement.
  IF has_table_privilege('authenticated', 'public.api_keys', 'DELETE')
     OR has_table_privilege('anon', 'public.api_keys', 'DELETE') THEN
    RAISE EXCEPTION 'migration 20261221120000 failed: authenticated or anon still holds DELETE on public.api_keys after the REVOKE';
  END IF;
  -- Deliberately NOT asserted here: that authenticated keeps its column-level SELECTs and holds no table-level
  -- SELECT. This migration touches DELETE only; those grants come from the baseline (a bare pg-lane has none of
  -- them), and plan 03's local-stack check reads them where they exist (has_table_privilege SELECT false, has_column_privilege on api_keys.id true and on api_key_encrypted false).

  -- Plan 04 (KEY-01 / KEY-02): reconnected_at and its grant, and the re-based reconnect. Catalogue only,
  -- in a nested block of its own. No body text is asserted (the RECON twins edit the reconnect body).
  -- The column probe is a COLUMN-level one: authenticated holds no table-level SELECT on api_keys.
  DECLARE
    v_rc_oid oid;
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = 'public.api_keys'::regclass
                      AND a.attname = 'reconnected_at' AND NOT a.attisdropped) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.api_keys.reconnected_at is missing';
    END IF;
    IF NOT has_column_privilege('authenticated', 'public.api_keys', 'reconnected_at', 'SELECT') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: authenticated lacks SELECT on api_keys.reconnected_at';
    END IF;
    IF has_column_privilege('anon', 'public.api_keys', 'reconnected_at', 'SELECT') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: anon holds SELECT on api_keys.reconnected_at';
    END IF;

    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = 'reconnect_allocator_api_key'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public.reconnect_allocator_api_key, found %', v_n;
    END IF;
    v_rc_oid := to_regprocedure('public.reconnect_allocator_api_key(uuid)');
    IF v_rc_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.reconnect_allocator_api_key(uuid) missing';
    END IF;
    IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_rc_oid), false) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: reconnect_allocator_api_key is not SECURITY DEFINER';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc p, unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
                    WHERE p.oid = v_rc_oid AND cfg LIKE 'search_path=%') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: reconnect_allocator_api_key has no pinned search_path';
    END IF;
    IF NOT has_function_privilege('authenticated', v_rc_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_rc_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: reconnect_allocator_api_key ACL is wrong (authenticated must hold EXECUTE, anon must not)';
    END IF;
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_rc_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC holds EXECUTE on reconnect_allocator_api_key';
    END IF;
  END;

  -- Plan 04 (KEY-01): the owner-scoped status read. Catalogue only, in a nested block of its own: exactly one
  -- overload, the five-column result, SECURITY DEFINER, STABLE, the pinned search_path, and the ACL
  -- (PUBLIC and anon none, authenticated holds it). No body text is asserted.
  DECLARE
    v_st_oid oid;
  BEGIN
    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = 'get_allocator_recompute_state'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public.get_allocator_recompute_state, found %', v_n;
    END IF;
    v_st_oid := to_regprocedure('public.get_allocator_recompute_state()');
    IF v_st_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.get_allocator_recompute_state() missing';
    END IF;
    IF pg_get_function_result(v_st_oid) IS DISTINCT FROM 'TABLE(kind text, api_key_id uuid, status text, created_at timestamp with time zone, updated_at timestamp with time zone)' THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: get_allocator_recompute_state returns %, expected the five columns kind, api_key_id, status, created_at, updated_at and nothing else', pg_get_function_result(v_st_oid);
    END IF;
    IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_st_oid), false) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: get_allocator_recompute_state is not SECURITY DEFINER';
    END IF;
    IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = v_st_oid) IS DISTINCT FROM 's' THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: get_allocator_recompute_state is not STABLE';
    END IF;
    IF NOT COALESCE((SELECT 'search_path=public, pg_catalog' = ANY (p.proconfig)
                       FROM pg_proc p WHERE p.oid = v_st_oid), false) THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: get_allocator_recompute_state is missing SET search_path = public, pg_catalog';
    END IF;
    IF has_function_privilege('anon', v_st_oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_st_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: get_allocator_recompute_state ACL is wrong (authenticated must hold EXECUTE, anon must not)';
    END IF;
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_st_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC holds EXECUTE on get_allocator_recompute_state';
    END IF;
  END;

  -- Plan 05 (KEY-02): the history predicate and the two re-based draft sweeps. Catalogue only, in a nested
  -- block of its own. No body text is asserted (the sweep twins edit those bodies).
  DECLARE
    v_hh_oid oid;
    v_sw_oid oid;
    v_cr_oid oid;
  BEGIN
    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = '_api_key_has_history'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public._api_key_has_history, found %', v_n;
    END IF;
    v_hh_oid := to_regprocedure('public._api_key_has_history(uuid)');
    IF v_hh_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public._api_key_has_history(uuid) missing';
    END IF;
    IF has_function_privilege('anon', v_hh_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_hh_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_hh_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: an API role still holds EXECUTE on the private predicate _api_key_has_history';
    END IF;
    IF EXISTS (SELECT 1
                 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_hh_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: PUBLIC holds EXECUTE on _api_key_has_history';
    END IF;

    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = 'delete_api_key_if_unreferenced'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public.delete_api_key_if_unreferenced, found %', v_n;
    END IF;
    v_sw_oid := to_regprocedure('public.delete_api_key_if_unreferenced(uuid)');
    IF v_sw_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.delete_api_key_if_unreferenced(uuid) missing';
    END IF;
    IF NOT has_function_privilege('authenticated', v_sw_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_sw_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_sw_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: delete_api_key_if_unreferenced ACL is wrong (authenticated and service_role must hold EXECUTE, anon must not)';
    END IF;

    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = 'cleanup_abandoned_wizard_drafts'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public.cleanup_abandoned_wizard_drafts, found %', v_n;
    END IF;
    v_cr_oid := to_regprocedure('public.cleanup_abandoned_wizard_drafts()');
    IF v_cr_oid IS NULL THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.cleanup_abandoned_wizard_drafts() missing';
    END IF;
    IF NOT has_function_privilege('service_role', v_cr_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_cr_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_cr_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: cleanup_abandoned_wizard_drafts ACL is wrong (service_role only)';
    END IF;
  END;

  -- Plan 05 amendment (D-02-1): sanitize_user is re-based with one added statement. Catalogue only: exactly one
  -- function of that name, its shipped argument list, and the shipped ACL (service_role only). No body text is
  -- asserted (the KD-SANITIZE-HOLDINGS twin edits that text).
  DECLARE
    v_su_oid oid;
  BEGIN
    SELECT count(*) INTO v_n
      FROM pg_proc p
     WHERE p.proname = 'sanitize_user'
       AND p.pronamespace = 'public'::regnamespace;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: expected exactly one public.sanitize_user, found %', v_n;
    END IF;
    v_su_oid := to_regprocedure('public.sanitize_user(uuid)');
    IF v_su_oid IS NULL OR pg_get_function_identity_arguments(v_su_oid) IS DISTINCT FROM 'p_user_id uuid' THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: public.sanitize_user does not resolve as (p_user_id uuid)';
    END IF;
    IF NOT has_function_privilege('service_role', v_su_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_su_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_su_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'migration 20261221120000 failed: sanitize_user ACL is wrong (service_role only)';
    END IF;
  END;

  RAISE NOTICE 'migration 20261221120000: disconnect_allocator_api_key(uuid, text) is the one overload, SECURITY DEFINER with a pinned search_path, EXECUTE for authenticated only among anon and authenticated; _enqueue_lifecycle_recompute is closed to every API role (catalogue verified).';
END
$verify$;

-- ==========================================================================
-- END OF MIGRATION 20261221120000
-- ==========================================================================
