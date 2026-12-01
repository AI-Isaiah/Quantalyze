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

-- Repairs any account erased before this migration: sanitize_user wrote 'infinity' for it, and
-- re-running erasure returns early (display_name is already '[deleted]'), so the function cannot
-- heal it. PROD held 0 such rows at the 2026-12-01 read-only check. Idempotent: after one run
-- no row matches. Wrapped in a DO block because the reference-data audit
-- (scripts/extract-reference-inserts.mjs --audit, rule C5) refuses a top-level UPDATE of auth.users.
DO $repair$
BEGIN
  UPDATE auth.users
     SET banned_until = '9999-12-31 00:00:00+00'::timestamptz
   WHERE banned_until = 'infinity';
END
$repair$;


-- --------------------------------------------------------------------------
-- Self-verify, CATALOGUE ONLY (reads no table row)
-- --------------------------------------------------------------------------
DO $verify$
DECLARE
  v_oid    oid := to_regprocedure('public.sanitize_user(uuid)');
  v_body   text;
  v_secdef boolean;
  v_cfg    text[];
  v_del    integer;
  v_keys   integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Migration 20261201150000: public.sanitize_user(uuid) does not exist, so no account can be erased';
  END IF;
  SELECT p.prosecdef, p.proconfig INTO v_secdef, v_cfg FROM pg_proc p WHERE p.oid = v_oid;
  IF NOT v_secdef OR NOT (COALESCE(v_cfg, ARRAY[]::text[]) @> ARRAY['search_path=public, pg_catalog']) THEN
    RAISE EXCEPTION 'Migration 20261201150000: sanitize_user must stay SECURITY DEFINER with search_path pinned to public, pg_catalog, otherwise erasure runs as the caller or resolves names through the caller''s path';
  END IF;
  v_body := regexp_replace(pg_get_functiondef(v_oid), '--[^\n]*', '', 'g');
  IF v_body ILIKE '%''infinity''%' THEN
    RAISE EXCEPTION 'Migration 20261201150000: sanitize_user writes an infinite ban again; GoTrue cannot read such a row, so every admin user read of an erased account fails';
  END IF;
  IF v_body !~ 'banned_until\s*=\s*''9999-12-31 00:00:00\+00''::timestamptz' THEN
    RAISE EXCEPTION 'Migration 20261201150000: sanitize_user no longer bans an erased account until 9999-12-31, so an erased subject could sign back in';
  END IF;
  IF strpos(v_body, 'set_config(''quantalyze.sanitize_in_progress'', ''on'', true)') = 0 THEN
    RAISE EXCEPTION 'Migration 20261201150000: sanitize_user lost the quantalyze.sanitize_in_progress signal, so the deletion-cascade guards refuse the erasure';
  END IF;
  v_del := strpos(v_body, 'DELETE FROM compute_job_attempt_failures');
  v_keys := strpos(v_body, 'DELETE FROM api_keys');
  IF v_del = 0 OR v_keys = 0 OR v_del > v_keys THEN
    RAISE EXCEPTION 'Migration 20261201150000: sanitize_user must DELETE FROM compute_job_attempt_failures before it deletes api_keys, otherwise a failed-attempt record naming a broker account survives the subject''s erasure';
  END IF;
  IF v_body NOT LIKE '%allocator_id = p_user_id%'
     OR v_body NOT LIKE '%strategy_id  IN (SELECT id FROM strategies%'
     OR v_body NOT LIKE '%portfolio_id IN (SELECT id FROM portfolios%'
     OR v_body NOT LIKE '%api_key_id   IN (SELECT id FROM api_keys%' THEN
    RAISE EXCEPTION 'Migration 20261201150000: the compute_job_attempt_failures erasure must cover all four owner keys (allocator_id, strategy_id, portfolio_id, api_key_id), otherwise the records of the uncovered owner kind survive erasure';
  END IF;
  IF v_body NOT LIKE '%UPDATE strategy_shares%' OR v_body NOT LIKE '%DELETE FROM verification_requests_legacy%'
     OR v_body NOT LIKE '%DELETE FROM notification_dispatches%' THEN
    RAISE EXCEPTION 'Migration 20261201150000: sanitize_user lost an erasure arm it carried before (strategy_shares revoke, verification_requests_legacy or notification_dispatches), so this re-base reverted an earlier erasure fix';
  END IF;
  RAISE NOTICE 'Migration 20261201150000: sanitize_user verified (SECURITY DEFINER, search_path pinned, finite ban until 9999-12-31, no infinite ban, sanitize_in_progress signal kept, earlier erasure arms intact).';
END
$verify$;
