-- ============================================================================
-- sanitize_user erases the subject's derived allocator book (Phase 303 ERASEBOOK, 294 D-02-2)
-- ============================================================================
--
-- THE DEFECT. sanitize_user (GDPR Art. 17) left every allocator_equity_derived row of the subject in place: the
-- equity curve, the per-key flows and anchors, and every other row family of that table. Its only foreign key is
-- auth.users ON DELETE CASCADE, and sanitize_user anonymizes the auth.users row and never deletes it. Since a key
-- delete became a tombstone that keeps its history (20261221120000), the curve outlived a key delete AND the erasure.
--
-- The subject's saved scenarios had the same gap (scenarios and scenario_shares reference profiles, which is kept too),
-- and it was live: get_shared_scenario gates on revoked_at only, so a share link kept serving an erased user's draft.
--
-- THE CHANGE.
--   1. sanitize_user deletes the subject's derived rows, of every kind, after the holdings delete.
--   2. sanitize_user deletes the subject's scenarios; their share links go through the scenario foreign key.
--   3. The already-erased early return deletes scenarios and derived rows, so a repeat call removes what got in late.
--   4. One trigger function on allocator_equity_derived and scenarios drops an insert for an erased user (a compose or
--      derive that was queued or running during the erasure, or a save with an access token that has not expired).
-- The per-key derivatives (csv_daily_returns, api_key_nav_marks, api_key_flow_prices, mt5_server_clock_readings)
-- already go with the api_keys delete, and allocator_holdings is already deleted explicitly.
--
-- NOT CHANGED. A disconnect, delete or reconnect outside an erasure keeps the history (P-10). No policy and no table
-- grant moves. Neither table has a delete trigger, so the quantalyze.sanitize_in_progress signal, still set at the top
-- of the function, has nothing to exempt there.
--
-- The body is the newest definition, 20261221120000 STEP 16 (no later migration redefines it), extracted
-- mechanically: `diff` against it prints 0 removed lines. Signature, SECURITY DEFINER and search_path are as shipped;
-- CREATE OR REPLACE keeps the COMMENT and the ACL, and the ACL pair is restated.
--
-- Per-table matrix row (the export-coverage hook reads it beside the live DELETE):
-- allocator_equity_derived | PURGE | The derived equity curve and per-key flows ARE the subject's financial data.
-- scenarios | PURGE | The subject's own saved drafts, which name their holdings.
-- scenario_shares | CASCADE | From scenarios: every share link of the subject stops resolving.
--
-- No check reads a row: the self-verify is catalogue only, so a schema-only database applies this file as PROD does.
-- No explicit transaction statements (Supabase wraps each migration).
--
-- VAC-04 ACKNOWLEDGEMENT. This migration changes ONE existing function body. The pragma is the `live` column of
--   git show origin/main:supabase/schema/functions/sanitize_user.sql > <scratch>
--   node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/sanitize_user.sql <scratch>
-- derived LOCALLY from the committed snapshot. It is EARNED only if VAC-04 on the PR reports the SAME hash for PROD;
-- if it reports another, fold the difference in and re-derive, never edit the pragma to match a log.
--
-- prod-body-ack: 1f53e3841150cafde89d65715185ca6043fa54d757107a1e2e06dad0258beff0
--
-- Rollback: supabase/migrations/down/20261222230000-rollback.sql (manual, never auto-applied).
-- ============================================================================

SET LOCAL lock_timeout = '3s';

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
    -- Phase 303 ERASEBOOK: a repeat call also removes a scenario or a derived row that got in after the first erasure.
    DELETE FROM scenarios WHERE allocator_id = p_user_id;
    DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;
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

  -- Phase 303 ERASEBOOK: the subject's saved scenarios go too, and their share links with them (scenario_shares
  -- references scenarios ON DELETE CASCADE). Both tables reference profiles, which this function keeps, so neither was
  -- ever erased, and get_shared_scenario kept serving an erased user's draft to anyone holding the link.
  DELETE FROM scenarios WHERE allocator_id = p_user_id;

  -- Phase 303 ERASEBOOK (294 D-02-2): the subject's derived book goes with them. allocator_equity_derived references
  -- auth.users only, and this function updates that row and never deletes it, so the cascade never fires here. No
  -- filter on kind: every row family carries the subject's data, and a new family needs no migration.
  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;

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
-- The fence: an insert for an erased user is dropped
-- ==========================================================================
-- sanitize_user deletes the subject's keys but cancels no allocator job, and allocator_equity_derived references
-- auth.users, which it keeps. A compose or a derive that is queued or running during the erasure could therefore write
-- the row back (measured on a private lane with two sessions: 1 row left without this trigger, 0 with it).
-- scenarios has the same gap from the other side: an erasure deletes the sessions, but PostgREST accepts an access token
-- until it expires, authenticated holds INSERT, and the policy checks auth.uid() only. So an erased user could still save
-- a scenario and share it.
-- WHO CAN STILL WRITE AFTER AN ERASURE. (1) The worker, with no user involved: closed here. (2) The erased user, with an
-- access token until it expires (an hour by default), on every table whose policy checks auth.uid() only, profiles
-- included. Their own scenarios are closed here, because a scenario can be shared by a public link. The rest is one root
-- cause, a token that outlives the erasure, and is not patched table by table.
-- THE MARKER is the ban sanitize_user writes to auth.users, which no user can edit. The profile name is not usable: an
-- erased user can rename themselves, and a live user can sign up as '[deleted]'.
-- FOR SHARE orders the two. sanitize_user updates the profiles row before it deletes, so a write that got in first
-- makes the erasure wait and is then deleted, and a write that comes later waits and reads the ban.
-- INSERT only: an erasure leaves no row to update, and every worker write is an upsert, which fires BEFORE INSERT
-- first. A trigger on plain UPDATE would lock the row before the profiles row, the reverse of sanitize_user's order, and could deadlock with it.
-- The write is dropped, not refused: a refusal would make the worker retry a job that can never succeed. The scenario
-- save route reads its row back, so it answers that the save failed.
CREATE FUNCTION public.drop_erased_allocator_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  PERFORM 1 FROM profiles WHERE id = NEW.allocator_id FOR SHARE;
  -- A second statement on purpose: it reads a fresh snapshot after the wait above, so it sees a ban just committed.
  IF EXISTS (SELECT 1 FROM auth.users
              WHERE id = NEW.allocator_id AND banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN
    RAISE LOG '%: a write for an erased user was dropped', TG_TABLE_NAME;
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.drop_erased_allocator_write() FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.drop_erased_allocator_write() IS
  'Phase 303 ERASEBOOK: BEFORE INSERT trigger function of allocator_equity_derived and scenarios. Drops (and logs, naming no id) a row whose allocator sanitize_user has erased, so neither a late worker job nor an unexpired access token can write it back. Takes the profiles row FOR SHARE, which orders it against sanitize_user.';

CREATE TRIGGER allocator_equity_derived_drop_erased
  BEFORE INSERT ON public.allocator_equity_derived
  FOR EACH ROW EXECUTE FUNCTION public.drop_erased_allocator_write();

CREATE TRIGGER scenarios_drop_erased
  BEFORE INSERT ON public.scenarios
  FOR EACH ROW EXECUTE FUNCTION public.drop_erased_allocator_write();

-- Self-verify, CATALOGUE ONLY (no table is read, no body text is asserted: the gate's twins edit that text and the
-- mutated copy must still apply).
DO $verify$
DECLARE
  v_n      integer;
  v_oid    oid := to_regprocedure('public.sanitize_user(uuid)');
  v_secdef boolean;
  v_config text[];
BEGIN
  SELECT count(*) INTO v_n
    FROM pg_proc p
   WHERE p.proname = 'sanitize_user'
     AND p.pronamespace = 'public'::regnamespace;
  IF v_n <> 1 OR v_oid IS NULL
     OR pg_get_function_identity_arguments(v_oid) IS DISTINCT FROM 'p_user_id uuid' THEN
    RAISE EXCEPTION 'migration 20261222230000 failed: expected exactly one public.sanitize_user(p_user_id uuid), found %', v_n;
  END IF;
  SELECT p.prosecdef, p.proconfig INTO v_secdef, v_config FROM pg_proc p WHERE p.oid = v_oid;
  IF v_secdef IS NOT TRUE OR v_config IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] THEN
    RAISE EXCEPTION 'migration 20261222230000 failed: sanitize_user must stay SECURITY DEFINER with search_path public, pg_catalog';
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261222230000 failed: sanitize_user ACL is wrong (service_role only)';
  END IF;
  SELECT count(*) INTO v_n
    FROM pg_trigger t
   WHERE (t.tgrelid, t.tgname) IN (
           ('public.allocator_equity_derived'::regclass, 'allocator_equity_derived_drop_erased'),
           ('public.scenarios'::regclass, 'scenarios_drop_erased'))
     AND t.tgenabled = 'O'
     AND t.tgfoid = 'public.drop_erased_allocator_write()'::regprocedure;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'migration 20261222230000 failed: the erased-user trigger is not on both tables (found %)', v_n;
  END IF;
END
$verify$;
