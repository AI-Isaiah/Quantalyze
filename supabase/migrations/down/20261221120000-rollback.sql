-- ============================================================================
-- ROLLBACK for 20261221120000_key_lifecycle_tombstone.sql
-- Phase 294 KEYREMOVAL, PR1 (plan 07, requirements KEY-01, KEY-02, KEY-03).
-- ============================================================================
-- Manual, off the auto-apply path: CI does not apply rollbacks, and nothing runs this
-- file unless a person does, after the marker query below has named the database.
--
-- WHAT IT UNDOES. Every object of the migration, in the reverse of the order it made them:
--   * DROPS the private helpers public._enqueue_lifecycle_recompute(text, uuid),
--     public._tombstone_api_key(uuid, text), public._api_key_feeds_strategy(uuid) and
--     public._api_key_has_history(uuid), and the status read public.get_allocator_recompute_state().
--   * DROPS the two-argument disconnect_allocator_api_key(uuid, text) and the three-argument
--     delete_allocator_api_key(uuid, boolean, text), and CREATES the shipped one-argument and
--     two-argument functions back (bodies from 20260422101911 and 20261104120000, ACL pair
--     re-issued, the disconnect COMMENT restored). Exactly one overload of each may exist.
--   * CREATE OR REPLACEs the shipped bodies of reconnect_allocator_api_key (20261126140500),
--     check_strategy_api_key_ownership (20260410225610), enforce_strategy_keys_owner_coherence
--     (20260710120000), delete_api_key_if_unreferenced (20260602183000),
--     cleanup_abandoned_wizard_drafts (20260713120000) and sanitize_user (20261201150000),
--     each with its shipped COMMENT, and re-issues the shipped ACLs.
--   * GRANTs DELETE on public.api_keys to authenticated AND anon again, in one statement (the
--     table-level grants the migration revoked; the ACL 20260810120000 deliberately left alone).
--   * REVOKEs the column grants SELECT (deleted_at) and SELECT (reconnected_at), DROPs the three
--     CHECK constraints, restores NOT NULL on api_keys.api_key_encrypted, and DROPs the columns
--     api_keys.deleted_at and api_keys.reconnected_at.
--
-- anon IS RE-GRANTED TOO, FOR A BYTE-FAITHFUL ROLLBACK. The shipped table had DELETE for anon
-- through the inherited ALL grant. The owner policy api_keys_owner matches on auth.uid(), which is
-- NULL for anon, so the privilege never deleted a row; it is restored anyway so the rolled-back
-- ACL equals the shipped one (CONTEXT C7) rather than a narrower one nobody chose.
--
-- ⛔ WHAT ROLLING BACK COSTS. Read this before running it.
--   * A CREDENTIAL WIPE IS NOT UNDONE BY ANY ROLLBACK. A tombstone's five credential columns are
--     NULL; nothing here, and nothing anywhere, can restore them. The owner must re-enter a key.
--   * A tombstone cannot exist under the old NOT NULL on api_key_encrypted and the old delete
--     removed the row outright. So this file REFUSES, by name (ROLLBACK_REFUSED_TOMBSTONES_EXIST,
--     SQLSTATE 55000), when any api_keys row has deleted_at set, and changes nothing. Removing the
--     tombstones is a data decision a rollback must not take silently; make it first, on purpose.
--   * The recompute enqueue on disconnect, delete and reconnect stops, and the owner-scoped status
--     read is gone: Profile -> Exchanges loses its pending note.
--   * The strategy-link refusal stops: a delete once again hard-removes a key no strategy points at,
--     and the draft sweeps hard-delete as before. A key with history is erased by them again.
--   * sanitize_user returns to its shipped body, which raises 23503 for a user whose key has an
--     allocator_holdings row (deferred item D-02-1).
--
-- ⛔ ORDER. Roll back PR3's UI and PR2's readers FIRST. The two column grants and the two columns
-- must OUTLIVE the code that selects them: a user-scoped api_keys SELECT that names deleted_at or
-- reconnected_at against a database without them answers PostgREST 42501 / 42703 on every call
-- (the same reason as 20261125132334). Then apply this file. The other direction is the order PR1,
-- PR2, PR3 merged in.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. This file does not touch
-- supabase_migrations.schema_migrations, so after it runs the ledger still records version
-- 20261221120000 as applied while its objects are gone, and `supabase db push` will NOT re-apply the
-- migration. To re-apply it, delete that ledger row in the same change that re-applies it (or mark it
-- reverted with `supabase migration repair --status reverted 20261221120000` against the intended
-- database).
--
-- ⛔ WHICH DATABASE? Run the marker query FIRST, every time, before this file or any `--linked`
-- command. This checkout's Supabase CLI is linked to PRODUCTION, and `current_database()` is
-- `postgres` on both projects and proves nothing:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
-- A NULL answer means the marker was lost: re-set it, do not proceed on a guess.
--
-- The bodies below are the origin/main snapshots (supabase/schema/functions/*.sql before this phase),
-- which are the shipped CREATE statements byte for byte. The closing DO block raises unless the
-- shipped shapes and ACLs are back. The whole file is one transaction, so a failed check changes
-- nothing.

BEGIN;

SET LOCAL lock_timeout = '5s';
-- Two shipped bodies create their function unqualified; resolve those against public.
SET LOCAL search_path = public, pg_catalog;

-- --------------------------------------------------------------------------
-- 0. The guard: a tombstone cannot be rolled back over.
-- --------------------------------------------------------------------------
DO $guard$
DECLARE
  v_n bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'api_keys'
                    AND column_name = 'deleted_at') THEN
    RAISE EXCEPTION 'rollback 20261221120000: public.api_keys.deleted_at does not exist, so the migration is not applied here or this rollback already ran'
      USING ERRCODE = '55000';
  END IF;
  SELECT count(*) INTO v_n FROM public.api_keys WHERE deleted_at IS NOT NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_REFUSED_TOMBSTONES_EXIST: % api_keys row(s) carry deleted_at. Their credentials are already wiped and cannot be restored; the shipped NOT NULL on api_key_encrypted cannot hold them. Nothing was changed.', v_n
      USING ERRCODE = '55000';
  END IF;
END
$guard$;

-- --------------------------------------------------------------------------
-- 1. The six re-based bodies that sit above the private helpers, restored first so nothing
--    left behind calls a helper this file is about to drop.
-- --------------------------------------------------------------------------
-- reconnect_allocator_api_key, source migration 20261126140500_api_keys_venue_server_index.sql
-- --------------------------------------------------------------------------
-- STEP 2 - reconnect_allocator_api_key, re-based on 20260925120000, + the wildcard.
-- --------------------------------------------------------------------------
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
        sync_status     = 'idle',
        history_inclusion = NULL
    WHERE id = p_api_key_id
      AND user_id = v_uid
      AND disconnected_at IS NOT NULL;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.reconnect_allocator_api_key(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconnect_allocator_api_key(uuid)
  TO authenticated;
COMMENT ON FUNCTION public.reconnect_allocator_api_key IS
  'Migration 075: reverse of disconnect_allocator_api_key. Clears disconnected_at + resets sync_error and sync_status=idle so the next cron tick picks the key up fresh. Returns false if the key was not disconnected. Phase 167.1.2: refuses with SQLSTATE 23505 and message KEY_VENUE_ALREADY_CONNECTED, leaving the key disconnected, when a LIVE key of the same user, exchange and venue_account_id exists; a race that reaches api_keys_user_exchange_venue_account_uniq raises the same SQLSTATE (null-null and equal-server pairs only; the index admits a null server beside a set one, so a race on that pair is not caught there). Phase 225: a live sibling on a DIFFERENT server no longer blocks it; a sibling whose server or this key''s server is NULL (not captured yet) is a wildcard and still blocks it. A successful reconnect also resets history_inclusion to NULL, so an include/exclude choice made for a past departure never applies to a later one.';

-- check_strategy_api_key_ownership, source migration 20260410225610_sec005_follow_ups.sql
-- --------------------------------------------------------------------------
-- STEP 3: hardened trigger function. Replaces the migration 028 version.
--
-- Changes vs migration 028:
--   - Short-circuit on no-op api_key_id updates (IS NOT DISTINCT FROM OLD).
--   - Schema-qualified `public.api_keys` so search_path manipulation cannot
--     redirect the EXISTS lookup.
--   - Hardened search_path to `pg_catalog, public`.
--   - `FOR SHARE` lock on the EXISTS row, blocking concurrent DELETE races.
-- --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION check_strategy_api_key_ownership()
RETURNS TRIGGER AS $$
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
  IF NOT EXISTS (
    SELECT 1
    FROM public.api_keys
    WHERE id = NEW.api_key_id
      AND user_id = NEW.user_id
    FOR SHARE
  ) THEN
    RAISE EXCEPTION
      'api_key_id % does not belong to user % (cross-tenant linkage blocked by migration 028/029)',
      NEW.api_key_id, NEW.user_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION public.check_strategy_api_key_ownership() FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION check_strategy_api_key_ownership() IS
  'Enforces api_keys.user_id = strategies.user_id on strategies INSERT/UPDATE. Hardened in migration 029 (short-circuit, FOR SHARE, schema-qualified).';

-- enforce_strategy_keys_owner_coherence, source migration 20260710120000_strategy_keys.sql
-- 3. Owner-coherence trigger (parity with enforce_csv_daily_returns_owner_coherence).
--    A user cannot attach ANOTHER tenant's api key: the denormalized owner_id MUST
--    equal api_keys.user_id, and the strategy owner MUST equal the api_key owner.
--    Fires for service-role writers too (BYPASSRLS skips RLS, NOT triggers).
CREATE OR REPLACE FUNCTION public.enforce_strategy_keys_owner_coherence()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key_owner      UUID;
  v_strategy_owner UUID;
BEGIN
  SELECT user_id INTO v_key_owner      FROM api_keys   WHERE id = NEW.api_key_id;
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
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.enforce_strategy_keys_owner_coherence() FROM PUBLIC, anon, authenticated;
-- The shipped function carried no comment; the migration added one.
COMMENT ON FUNCTION public.enforce_strategy_keys_owner_coherence() IS NULL;

-- delete_api_key_if_unreferenced, source migration 20260602183000_b5b_api_key_delete_atomicity.sql
-- ==========================================================================
-- 2. delete_api_key_if_unreferenced — atomic orphan-key revoke (M-0347)
-- ==========================================================================
-- Single-statement check+delete shared by the user-driven draft DELETE route
-- (authenticated) and the service-role cleanup-wizard-drafts cron. Dual-mode
-- owner gate:
--   * authenticated caller  → auth.uid() is the user id → may delete only
--     their OWN unreferenced key (user_id = auth.uid()).
--   * service caller        → auth.uid() IS NULL AND role <> 'anon' → the cron
--     orphan sweep may delete ANY unreferenced key. An authenticated request
--     always carries a JWT `sub` (auth.uid() non-null), so it can only ever hit
--     the owner arm; anon is REVOKEd AND blocked at the gate (role='anon') as
--     defense-in-depth against a future grant regression.
-- The NOT EXISTS makes the reference check + delete atomic so a concurrent
-- wizard re-attaching the key cannot have its strategy's key revoked.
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
BEGIN
  DELETE FROM public.api_keys
   WHERE id = p_api_key_id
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
     AND NOT EXISTS (
       SELECT 1 FROM public.strategies WHERE api_key_id = p_api_key_id
     );
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_api_key_if_unreferenced(uuid)
  TO authenticated, service_role;
COMMENT ON FUNCTION public.delete_api_key_if_unreferenced(uuid) IS
  'Atomic orphan-key revoke (audit M-0347): DELETE the api_key IFF no strategy references it, in one statement (no count-then-delete TOCTOU). Dual-mode owner gate — authenticated deletes only its own key (user_id=auth.uid()); a service caller (auth.uid() NULL, role<>anon) sweeps any unreferenced key for the cleanup-wizard-drafts cron. anon is REVOKEd and also blocked at the gate (defense-in-depth).';

-- cleanup_abandoned_wizard_drafts, source migration 20260713120000_cleanup_abandoned_wizard_drafts.sql
-- ==========================================================================
-- 1. cleanup_abandoned_wizard_drafts — atomic 7d draft DELETE (CLEAN-01) +
--    scoped candidate-set api_keys sweep (CLEAN-02), ONE transaction, member
--    keys captured BEFORE the strategy_keys CASCADE.
-- ==========================================================================
CREATE OR REPLACE FUNCTION public.cleanup_abandoned_wizard_drafts()
  RETURNS TABLE(deleted_drafts int, swept_keys int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
  SET lock_timeout = '3s'
AS $$
DECLARE v_candidate_keys uuid[];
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
  WITH swept AS (
    DELETE FROM api_keys k
     WHERE k.id = ANY(v_candidate_keys)
       AND NOT EXISTS (SELECT 1 FROM strategies        s  WHERE s.api_key_id  = k.id)
       AND NOT EXISTS (SELECT 1 FROM strategy_keys     sk WHERE sk.api_key_id = k.id)
       AND NOT EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = k.id)
     RETURNING 1
  )
  SELECT count(*)::int INTO swept_keys FROM swept;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION public.cleanup_abandoned_wizard_drafts()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_abandoned_wizard_drafts()
  TO service_role;
COMMENT ON FUNCTION public.cleanup_abandoned_wizard_drafts() IS
  'CLEAN-01 + CLEAN-02: atomically DELETE abandoned wizard drafts (source=wizard, '
  'status=draft, review_note IS NULL, created_at < now() - 7 days — LOCKED 7d policy '
  'reconciling the 24h ROADMAP text with Phase-94 resumability, 96-VALIDATION decision 1) '
  'and sweep their now-orphaned api_keys in ONE transaction. Member keys are captured '
  'BEFORE the strategy_keys CASCADE; the sweep spares any key still referenced by '
  'strategies.api_key_id, strategy_keys, or allocator_holdings (the last avoids a 23503 '
  'RESTRICT abort). Never sets the sanitize GUC; never reuses the composite-blind '
  'single-axis orphan-revoke RPC. service_role only (cron).';

-- sanitize_user, source migration 20261201150000_sanitize_user_finite_ban.sql
-- Migration: sanitize_user bans an erased account until a FINITE instant, not 'infinity'.
-- Phase 249 (TESTLANES), LANE-01, 2026-12-01.
--
-- THE DEFECT. sanitize_user (GDPR Art. 17) wrote auth.users.banned_until = 'infinity'.
-- GoTrue reads banned_until into a Go time value and cannot read an infinite timestamp. For an
-- erased user the admin get-user read and GET /user fail, and the admin user listing fails for
-- EVERY caller once one such row exists. Measured on the local-stack lane on 2026-12-01: a
-- finite far-future value on the same row was read normally. PROD held no such row at the
-- read-only check of 2026-12-01, but the window between that read and this apply, and every
-- other database, are unguarded, and re-running erasure for an already erased account returns
-- early, so the function cannot heal such a row. One idempotent UPDATE below, outside the
-- function body, repairs any that exist; on a database with none it touches no row.
--
-- THE RULING (CONTEXT "LANE-01 sanitize_user P916", relayed by the main session 2026-12-01,
-- verbatim): "Take option C. This is a root-cause product fix, which is house policy, so it
-- needs no founder escalation."
--
-- Body identical to 20261124120700_sanitize_user_attempt_failures.sql (the latest full
-- definition; no later migration redefines the function, re-grepped on this tree) EXCEPT the
-- banned_until value in the UPDATE auth.users statement, the comment above it, and the reworded
-- comment in the strategy_shares block that described the old value. CREATE OR REPLACE keeps
-- the existing ACL and COMMENT. The quantalyze.sanitize_in_progress line is byte-identical.
--
-- VAC-04 ACKNOWLEDGEMENT. This migration changes ONE existing function body. The pragma below
-- is the `live` column of the row of
--   git show origin/main:supabase/schema/functions/sanitize_user.sql > <scratch>
--   node scripts/sql-body-normalize.mjs --diff-bodies \
--     supabase/schema/functions/sanitize_user.sql <scratch>
-- derived LOCALLY, aiming `live` at the committed snapshot origin/main carries. It is
-- ORIGIN/MAIN'S BODY STANDING IN FOR PROD: the ack is EARNED only if VAC-04 on the PR reports
-- that SAME hash for PROD. If it reports another, fold the difference into this migration and
-- re-derive; never edit a pragma to match a gate log.
--
-- prod-body-ack: 74620c9c3c019ee782ac4c59df81056c13ac670918c4499b11ff494735b199ec
--
-- Rollback: supabase/migrations/down/20261201150000-rollback.sql (manual, never auto-applied).
-- Catalogue-only self-verify at the foot reads no table row.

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
REVOKE ALL ON FUNCTION public.sanitize_user(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sanitize_user(UUID) TO service_role;

-- --------------------------------------------------------------------------
-- 2. The two lifecycle RPCs: DROP the new argument lists, CREATE the shipped ones. Never CREATE OR
--    REPLACE across an argument list (a second overload answers PGRST203).
-- --------------------------------------------------------------------------
DROP FUNCTION public.disconnect_allocator_api_key(uuid, text);
DROP FUNCTION public.delete_allocator_api_key(uuid, boolean, text);

-- disconnect_allocator_api_key, source migration 20260422101911_api_keys_disconnected_at.sql
-- ---------------------------------------------------------------------------
-- STEP 2: disconnect_allocator_api_key RPC (soft-disconnect)
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER + internal ownership check (same pattern as migration
-- 069's delete_allocator_api_key). Idempotent: re-calling on an already
-- disconnected key returns false without raising. Returns true iff the
-- row transitioned from connected → disconnected in this call.

CREATE OR REPLACE FUNCTION public.disconnect_allocator_api_key(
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
  v_uid          UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated'
      USING ERRCODE = '42501';
  END IF;

  SELECT user_id, disconnected_at INTO v_owner, v_already_disc
    FROM api_keys WHERE id = p_api_key_id;

  IF v_owner IS NULL OR v_owner <> v_uid THEN
    RAISE EXCEPTION 'disconnect_allocator_api_key: caller does not own api_key %', p_api_key_id
      USING ERRCODE = '42501';  -- insufficient_privilege
  END IF;

  -- Idempotent: if already disconnected, NO-OP.
  IF v_already_disc IS NOT NULL THEN
    RETURN false;
  END IF;

  UPDATE api_keys
    SET disconnected_at = now()
    WHERE id = p_api_key_id
      AND user_id = v_uid
      AND disconnected_at IS NULL;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.disconnect_allocator_api_key(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disconnect_allocator_api_key(uuid)
  TO authenticated;
COMMENT ON FUNCTION public.disconnect_allocator_api_key IS
  'Migration 075: soft-disconnect an api_keys row. Ownership enforced internally via auth.uid(). Idempotent — returns false if already disconnected. Workers + request_allocator_holdings_sync skip disconnected keys; holdings keep their FK reference.';

-- delete_allocator_api_key, source migration 20261104120000_drop_allocator_equity_snapshots.sql
-- ───────────── 1. Re-base delete_allocator_api_key: Step 4 moves off the snapshot statements.
-- Schema-qualified CREATE: an unqualified CREATE OR REPLACE resolves against the
-- SESSION search_path and can mint a second function with default privileges.
CREATE OR REPLACE FUNCTION public.delete_allocator_api_key(
  p_api_key_id uuid,
  p_cascade_holdings boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '3s'                       -- M-1021: now applies to callers
AS $$
DECLARE
  v_owner              uuid;
  v_holdings_deleted   integer := 0;
BEGIN
  -- H-1186: serialize all per-allocator key-deletion work on one
  -- transaction-scoped advisory lock (auto-released on commit/rollback).
  -- Phase 176 D-02: the equity-replace functions that shared this key are gone, so
  -- the lock now serializes two deletes by the SAME allocator (a delete of the
  -- last key cannot interleave with a delete of its sibling), and that is why it
  -- stays. auth.uid() is the allocator id; follows the same
  -- pg_advisory_xact_lock(hashtext(...)) convention as sync_trades (migration
  -- 20260406065011).
  PERFORM pg_advisory_xact_lock(hashtext('alloc:' || auth.uid()::text));

  -- Step 1: verify caller owns the key (also covers "key does not exist"
  -- — SELECT returns NULL which fails the equality check below).
  SELECT user_id INTO v_owner FROM api_keys WHERE id = p_api_key_id;

  IF v_owner IS NULL OR v_owner <> auth.uid() THEN
    RAISE EXCEPTION 'delete_allocator_api_key: caller does not own api_key %', p_api_key_id
      USING ERRCODE = '42501';
  END IF;

  -- Step 2: cascade-delete holdings if requested. Without this, the
  -- api_keys DELETE below fails on the 23503 FK restrict from
  -- allocator_holdings (migration 066 STEP 1). Client handles that error.
  IF p_cascade_holdings THEN
    DELETE FROM allocator_holdings
    WHERE api_key_id = p_api_key_id
      AND allocator_id = auth.uid();
    GET DIAGNOSTICS v_holdings_deleted = ROW_COUNT;
  END IF;

  -- Step 3: delete the key.
  DELETE FROM api_keys WHERE id = p_api_key_id AND user_id = auth.uid();

  -- Step 4: last-key derived-history cascade (Phase 176 D-09; migration 077 /
  -- M-1020 semantics, re-homed from the dropped legacy table onto the derived
  -- rows). Only when the user explicitly asked for hard delete (cascade=true)
  -- AND no key is left: the allocator's equity_curve row and this key's
  -- key_inputs row go. Multi-key users keep their series.
  --
  -- M-1020: ONE statement, so the NOT EXISTS key-presence check and the DELETE
  -- share one statement snapshot (no count-then-delete TOCTOU window).
  IF p_cascade_holdings THEN
    DELETE FROM allocator_equity_derived d
      WHERE d.allocator_id = auth.uid()
        AND (d.kind = 'equity_curve' OR d.kind = 'key_inputs:' || p_api_key_id::text)
        AND NOT EXISTS (
          SELECT 1 FROM api_keys WHERE user_id = auth.uid()
        );
  END IF;

  RETURN v_holdings_deleted;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_allocator_api_key(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean) TO authenticated, service_role;

-- --------------------------------------------------------------------------
-- 3. The new private helpers and the status read.
-- --------------------------------------------------------------------------
DROP FUNCTION public.get_allocator_recompute_state();
DROP FUNCTION public._api_key_has_history(uuid);
DROP FUNCTION public._api_key_feeds_strategy(uuid);
DROP FUNCTION public._tombstone_api_key(uuid, text);
DROP FUNCTION public._enqueue_lifecycle_recompute(text, uuid);

-- --------------------------------------------------------------------------
-- 4. The table: grants, constraints, NOT NULL, columns.
-- --------------------------------------------------------------------------
GRANT DELETE ON public.api_keys TO authenticated, anon;

REVOKE SELECT (deleted_at) ON public.api_keys FROM authenticated;
REVOKE SELECT (reconnected_at) ON public.api_keys FROM authenticated;

ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_tombstone_has_no_credentials;
ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_tombstone_is_departed;
ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_credential_required_unless_deleted;

-- Safe: the guard above refused when any tombstone exists, and the dropped CHECK was what
-- kept every live row's credential present.
ALTER TABLE public.api_keys ALTER COLUMN api_key_encrypted SET NOT NULL;

ALTER TABLE public.api_keys DROP COLUMN reconnected_at;
ALTER TABLE public.api_keys DROP COLUMN deleted_at;

-- --------------------------------------------------------------------------
-- 5. Catalogue verify: the shipped shapes and ACLs are back.
-- --------------------------------------------------------------------------
DO $verify$
DECLARE
  v_fn text;
  v_n  integer;
BEGIN
  -- Exactly one overload of each re-created RPC, at the shipped argument list.
  IF to_regprocedure('public.disconnect_allocator_api_key(uuid)') IS NULL
     OR to_regprocedure('public.disconnect_allocator_api_key(uuid, text)') IS NOT NULL
     OR (SELECT count(*) FROM pg_proc WHERE proname = 'disconnect_allocator_api_key'
          AND pronamespace = 'public'::regnamespace) <> 1 THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: disconnect_allocator_api_key is not exactly the one-argument shipped function';
  END IF;
  IF to_regprocedure('public.delete_allocator_api_key(uuid, boolean)') IS NULL
     OR to_regprocedure('public.delete_allocator_api_key(uuid, boolean, text)') IS NOT NULL
     OR (SELECT count(*) FROM pg_proc WHERE proname = 'delete_allocator_api_key'
          AND pronamespace = 'public'::regnamespace) <> 1 THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: delete_allocator_api_key is not exactly the two-argument shipped function';
  END IF;

  -- The new functions are gone.
  FOREACH v_fn IN ARRAY ARRAY['_enqueue_lifecycle_recompute', '_tombstone_api_key',
                              '_api_key_feeds_strategy', '_api_key_has_history',
                              'get_allocator_recompute_state'] LOOP
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = v_fn AND pronamespace = 'public'::regnamespace) THEN
      RAISE EXCEPTION 'rollback 20261221120000 failed: public.% still exists', v_fn;
    END IF;
  END LOOP;

  -- The re-created RPCs: anon holds no EXECUTE, authenticated does, as shipped.
  IF has_function_privilege('anon', 'public.disconnect_allocator_api_key(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.disconnect_allocator_api_key(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.delete_allocator_api_key(uuid, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.delete_allocator_api_key(uuid, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.delete_allocator_api_key(uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.reconnect_allocator_api_key(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.reconnect_allocator_api_key(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.delete_api_key_if_unreferenced(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.delete_api_key_if_unreferenced(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.delete_api_key_if_unreferenced(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: an RPC ACL is not the shipped one (anon must hold none)';
  END IF;
  -- Service-only and trigger functions: no API role.
  IF has_function_privilege('anon', 'public.cleanup_abandoned_wizard_drafts()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.cleanup_abandoned_wizard_drafts()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.cleanup_abandoned_wizard_drafts()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.sanitize_user(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.sanitize_user(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.sanitize_user(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.check_strategy_api_key_ownership()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_strategy_api_key_ownership()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.enforce_strategy_keys_owner_coherence()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.enforce_strategy_keys_owner_coherence()', 'EXECUTE') THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: a service-only or trigger function ACL is not the shipped one';
  END IF;

  -- The shipped bodies are back: the re-based ones no longer name the new helpers or columns.
  SELECT count(*) INTO v_n FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace
     AND proname IN ('reconnect_allocator_api_key', 'disconnect_allocator_api_key',
                     'delete_allocator_api_key', 'delete_api_key_if_unreferenced',
                     'cleanup_abandoned_wizard_drafts', 'check_strategy_api_key_ownership',
                     'enforce_strategy_keys_owner_coherence')
     AND (prosrc LIKE '%_tombstone_api_key%' OR prosrc LIKE '%_api_key_feeds_strategy%'
          OR prosrc LIKE '%_api_key_has_history%' OR prosrc LIKE '%_enqueue_lifecycle_recompute%'
          OR prosrc LIKE '%reconnected_at%' OR prosrc LIKE '%deleted_at%');
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: % restored function(s) still name a Phase 294 helper or column', v_n;
  END IF;

  -- The table: columns gone, constraints gone, NOT NULL back, DELETE back for authenticated only.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'api_keys'
                AND column_name IN ('deleted_at', 'reconnected_at')) THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: deleted_at or reconnected_at still exists on public.api_keys';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conrelid = 'public.api_keys'::regclass
                AND conname IN ('api_keys_credential_required_unless_deleted',
                                'api_keys_tombstone_is_departed',
                                'api_keys_tombstone_has_no_credentials')) THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: a tombstone CHECK constraint survives';
  END IF;
  IF NOT (SELECT a.attnotnull FROM pg_attribute a
           WHERE a.attrelid = 'public.api_keys'::regclass AND a.attname = 'api_key_encrypted') THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: api_keys.api_key_encrypted is not NOT NULL again';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.api_keys', 'DELETE') THEN
    RAISE EXCEPTION 'rollback 20261221120000 failed: authenticated does not hold DELETE on public.api_keys';
  END IF;

  RAISE NOTICE 'rollback 20261221120000: the shipped function shapes, ACLs and api_keys columns are back.';
END
$verify$;

COMMIT;
