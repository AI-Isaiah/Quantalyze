-- Migration: an erasure also covers the sign-in identity and the personal text on shared rows.
-- Phase 305 ACCESSLOCK.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- sanitize_user is re-based on 20261222230000, its latest body. This changes the 2026-04 matrix in
-- 20260417110538, which kept contact_requests whole: the row stays, the subject's text goes.
--
-- REMOVED: their recorded outcomes; stored answers to their scenario commits; their portfolio
--          positions; the alerts of their portfolios; the derived figures of their portfolios;
--          documents they uploaded or that belong to their portfolios; an invite sent to their
--          address; a contact form sent with their address; the sign-in identity, which holds the
--          address; a one-time token, which names the address; an unfinished sign-in, which can
--          hold provider tokens; a second factor, which can hold a phone number.
-- BLANKED: the subject's text on their own intro requests; the founder's note about them on a
--          match decision; the notes on their allocation events; the exchange's own record behind
--          a funding fee; the fill details in their reconciliation reports; the error text of
--          their jobs; the error text of their verifications; a credential copy stored on their
--          verifications; their address or name in the log of an email sent to someone else; a
--          pending address or phone change.
-- KEPT, with the reason. Every table in the 2026-12-23 baseline was read.
--   audit_log, audit_log_cold      append-only evidence, 7 years (ADR-0024). It names the user by id. The IP address and
--                                  browser of a request are removed from the user's entries. A review note stays, and so does
--                                  the address in a refused admin request written before 2026-12-30.
--   auth.users, profiles           the rows carry the foreign keys; every personal column is blanked.
--   data_deletion_requests         the record that the erasure was asked for and done; no code writes its notes.
--   contact_requests to the subject's strategies   the other person's words, and ours to them.
--   match_decisions, bridge_outcome_dismissals, weight_snapshots, allocation_events
--                                  ids, dates, numbers and a holding's venue and symbol once the text is gone.
--   strategies, strategy_shares, strategy_analytics*, strategy_refresh_snapshots, csv_daily_returns, trades, positions,
--   position_snapshots, funding_fees, reconciliation_reports, strategy_verifications
--                                  the track record under '[deleted strategy]', which other allocators' matches
--                                  rest on. Its error sentences are ours and name nobody.
--   compute_jobs, compute_job_dedup_events   ids and status; pruned after 30 or 90 days.
--   organizations                  the creator link is cleared; the name stays, also for a sole member.
--   notification_dispatches        every other row; pruned after 180 days.
--   auth.audit_log_entries         Supabase Auth's own log; it held no row when measured.
-- FILES live in storage, which SQL cannot delete from. The approve route removes the data exports. Nothing
-- in the code writes to the bucket for portfolio documents.
-- ALREADY ERASED ACCOUNTS. PROD held 1 on 2026-12-23: a throwaway test account of ours, erased that day through the
-- product by the earlier body. Of what this file adds, only its sign-in identity was left. The migration does not touch
-- it. Calling the function on it once more removes the identity, because every statement runs on every call. A repeat call
-- cannot find rows by an address that the first call already blanked; none were left for this account.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP in the self-check: only the catalogue is read, so the
-- schema-only shared TEST database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261224058000-rollback.sql (manual, off the apply path).
--
-- The live body is replaced on purpose; it is the one 20261222230000 left.
-- prod-body-ack: cf623d1abb1ad86d8774d01c149200e529ffadd01a6c5d677bcad6eaeaceee28

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.sanitize_user(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_already_sanitized BOOLEAN;
  v_target_email      TEXT;
  v_target_name       TEXT;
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

  -- Phase 305: the ban this function sets says that an account was erased. A name does not: a signup can carry any.
  SELECT (u.banned_until IS NOT DISTINCT FROM '9999-12-31 00:00:00+00'::timestamptz) INTO v_already_sanitized
  FROM profiles p LEFT JOIN auth.users u ON u.id = p.id WHERE p.id = p_user_id;

  IF v_already_sanitized IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Phase 305: personal text, raw payloads and the sign-in identity. On every call, because an access token outlives the
  -- erasure by up to an hour and could write some of it again; a second call then removes it. A row another person or a
  -- published track record depends on stays and loses its text; a row that is only about the subject goes. The migration
  -- header lists what is kept.
  -- The manager is the counterparty, so the row stays with its strategy, status and dates.
  UPDATE contact_requests SET
    message            = NULL,
    admin_note         = NULL,
    founder_notes      = NULL,
    allocation_amount  = NULL,
    partner_tag        = NULL,
    mandate_context    = NULL,
    portfolio_snapshot = NULL
  WHERE allocator_id = p_user_id;
  -- Their own record of what they did with a suggestion.
  DELETE FROM bridge_outcomes WHERE allocator_id = p_user_id;
  UPDATE match_decisions SET founder_note = NULL
   WHERE allocator_id = p_user_id AND founder_note IS NOT NULL;
  DELETE FROM scenario_commit_idempotency WHERE allocator_id = p_user_id;
  -- Deleted, so the daily sync has no portfolio left to compute figures for.
  DELETE FROM portfolio_strategies WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);
  UPDATE allocation_events SET notes = NULL
   WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id) AND notes IS NOT NULL;
  DELETE FROM portfolio_alerts WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);
  DELETE FROM portfolio_analytics WHERE portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);
  DELETE FROM relationship_documents
   WHERE uploaded_by = p_user_id OR portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id);
  UPDATE funding_fees SET raw_data = NULL
   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND raw_data IS NOT NULL;
  UPDATE reconciliation_reports SET discrepancies = '[]'::jsonb
   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND discrepancies <> '[]'::jsonb;
  UPDATE compute_jobs SET last_error = NULL
   WHERE last_error IS NOT NULL
     AND (allocator_id = p_user_id
          OR strategy_id  IN (SELECT id FROM strategies WHERE user_id = p_user_id)
          OR portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id));
  UPDATE strategy_verifications SET errors = NULL
   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND errors IS NOT NULL;
  -- Also cleared when a strategy stops using a key; this reaches a copy whose strategy no key feeds any more.
  UPDATE strategy_verifications SET encrypted_credentials = NULL
   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id) AND encrypted_credentials IS NOT NULL;
  -- Supabase Auth does not need these for a banned account, and while the identity stays the address cannot be
  -- registered again. The auth.users row stays for the foreign keys.
  DELETE FROM auth.identities WHERE user_id = p_user_id;
  DELETE FROM auth.one_time_tokens WHERE user_id = p_user_id;
  DELETE FROM auth.flow_state WHERE user_id = p_user_id;
  DELETE FROM auth.mfa_factors WHERE user_id = p_user_id;
  UPDATE auth.users SET email_change = '', phone_change = ''
   WHERE id = p_user_id AND (email_change <> '' OR phone_change <> '');
  -- The log entry stays; only the IP address and the browser of the request go.
  -- Details that are not an object hold neither, and removing a key from a bare value raises.
  UPDATE audit_log SET metadata = metadata - 'ip' - 'user_agent'
   WHERE user_id = p_user_id AND jsonb_typeof(metadata) = 'object' AND metadata ?| ARRAY['ip', 'user_agent'];
  UPDATE audit_log_cold SET metadata = metadata - 'ip' - 'user_agent'
   WHERE user_id = p_user_id AND jsonb_typeof(metadata) = 'object' AND metadata ?| ARRAY['ip', 'user_agent'];

  -- Everything below runs on a repeat call too, for the same reason; only the audit entry at the end is written once.
  SELECT email, display_name INTO v_target_email, v_target_name FROM profiles WHERE id = p_user_id;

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
  WHERE id = p_user_id;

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
  WHERE user_id = p_user_id;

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
    DELETE FROM verification_requests_legacy WHERE LOWER(email) = LOWER(v_target_email);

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

    -- Phase 305: rows kept under the address, or that name the subject in someone else's email log.
    DELETE FROM organization_invites WHERE LOWER(email) = LOWER(v_target_email);
    DELETE FROM for_quants_leads WHERE LOWER(email) = LOWER(v_target_email);
    -- The address matches as a whole cc value, alone or in a list. A name matches only in the two emails whose subject carries one. A
    -- founder alert names nobody, and its subject and metadata drive its re-send.
    UPDATE notification_dispatches SET subject = NULL, metadata = NULL, error = NULL
     WHERE notification_type <> 'founder_alert'
       AND (position('"' || LOWER(v_target_email) || '"' IN LOWER((metadata->'cc')::text)) > 0
            OR (notification_type IN ('allocator_admin_intro', 'manager_admin_intro')
                AND (starts_with(subject, 'Introduction: ' || v_target_name || ' — ')
                     OR starts_with(subject, 'Allocator introduction: ' || v_target_name || ' → '))));
  END IF;

  UPDATE portfolios SET
    name        = '[deleted portfolio]',
    description = NULL
  WHERE user_id = p_user_id;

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

  IF v_already_sanitized THEN
    RETURN FALSE;
  END IF;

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

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
BEGIN
  IF has_function_privilege('authenticated', 'public.sanitize_user(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.sanitize_user(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.sanitize_user(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261224058000 failed: sanitize_user must be callable by service_role only';
  END IF;
END
$verify$;

COMMIT;
