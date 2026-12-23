-- Migration: a stored credential copy goes when its strategy's link to the key goes, or its owner. Phase 305 ACCESSLOCK, PR-2.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- strategy_verifications.encrypted_credentials
-- --------------------------------------------
-- Cleared when a strategy stops using a key, and by sanitize_user. The app deletes a key only once no
-- strategy uses it, so the clear belongs to the moment the link goes: strategies.api_key_id changes, or
-- a strategy_keys row is removed. The foreign keys do both when a key row is deleted. No code reads
-- the column, the analytics service stops writing it in the same release, and no client role can
-- select it any more. sanitize_user is re-based on 20261222230000,
-- its latest body.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP in the self-check: only the catalogue is read, so the
-- schema-only shared TEST database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261223040000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── Cleared with the link ─────────────────────────────────────────────
CREATE FUNCTION public.clear_verification_credentials()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_strategy UUID;
BEGIN
  IF TG_TABLE_NAME = 'strategies' THEN
    v_strategy := OLD.id;
  ELSE
    v_strategy := OLD.strategy_id;
  END IF;
  UPDATE public.strategy_verifications v
     SET encrypted_credentials = NULL
   WHERE v.strategy_id = v_strategy
     AND v.encrypted_credentials IS NOT NULL;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION public.clear_verification_credentials() IS
  'Clears the credential copies on a strategy''s verifications when the strategy stops using a key. On strategies and strategy_keys. Phase 305.';
REVOKE ALL ON FUNCTION public.clear_verification_credentials() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER strategies_clear_verification_credentials
  AFTER UPDATE OF api_key_id ON public.strategies
  FOR EACH ROW WHEN (OLD.api_key_id IS NOT NULL AND NEW.api_key_id IS DISTINCT FROM OLD.api_key_id)
  EXECUTE FUNCTION public.clear_verification_credentials();
CREATE TRIGGER strategy_keys_clear_verification_credentials
  AFTER DELETE ON public.strategy_keys
  FOR EACH ROW EXECUTE FUNCTION public.clear_verification_credentials();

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
    -- Phase 305: and a credential copy a verification stored after the first erasure.
    UPDATE strategy_verifications SET encrypted_credentials = NULL
     WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id)
       AND encrypted_credentials IS NOT NULL;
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

  -- Phase 305: a verification keeps its own wrapped copy of the exchange credentials. The delete above clears the
  -- copies of strategies that still used a key; this clears the rest, such as one whose key was replaced earlier.
  UPDATE strategy_verifications SET encrypted_credentials = NULL
   WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id)
     AND encrypted_credentials IS NOT NULL;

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

DO $grants$
DECLARE
  v_role text;
  v_cols text;
BEGIN
  -- A column REVOKE under a table-level grant does nothing, so the table grant goes and every other
  -- column the role could read comes back. The list is read from the catalogue.
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
      FROM pg_attribute a
     WHERE a.attrelid = 'public.strategy_verifications'::regclass AND a.attnum > 0 AND NOT a.attisdropped
       AND a.attname <> 'encrypted_credentials'
       AND has_column_privilege(v_role, a.attrelid, a.attnum, 'SELECT');
    EXECUTE format('REVOKE SELECT ON TABLE public.strategy_verifications FROM %I', v_role);
    IF v_cols IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON TABLE public.strategy_verifications TO %I', v_cols, v_role);
    END IF;
  END LOOP;
END
$grants$;

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
BEGIN
  IF has_column_privilege('anon', 'public.strategy_verifications', 'encrypted_credentials', 'SELECT')
     OR has_column_privilege('authenticated', 'public.strategy_verifications', 'encrypted_credentials', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261223040000 failed: a client role can still SELECT strategy_verifications.encrypted_credentials';
  END IF;

  IF has_function_privilege('authenticated', 'public.sanitize_user(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.sanitize_user(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261223040000 failed: a client role can EXECUTE sanitize_user';
  END IF;
END
$verify$;

COMMIT;
