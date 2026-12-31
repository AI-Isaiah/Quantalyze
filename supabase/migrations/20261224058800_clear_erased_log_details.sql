-- Phase 305 ACCESSLOCK: the activity log keeps the entries of an erased account without its personal details
-- (founder decision 2026-12-30). The approve route calls this function after sanitize_user.
--
-- REMOVED from the details, in audit_log and audit_log_cold; no entry is deleted and nothing else in it changes:
--   the person's own entries        strategy names, the names they gave their investments, their address,
--                                  the IP address and browser of a request.
--   entries about their strategies  the review note, whoever wrote it.
--   entries about their erasure requests   the reason for a refusal, whoever wrote it.
-- Also cleared: the same reason in the request row itself (data_deletion_requests.rejection_reason).
--   The founder's answer named the log; this column was derived from it the same day.
-- KEPT: an entry of the person about somebody else's strategy or request, as an admin writes them, keeps its note.
--   The shortened error texts of failed syncs stay: measured on 2026-12-30 by pattern, none of 703 names a person or an account.
--   An old note about a strategy that was deleted before the erasure stays: nothing trustworthy ties that id to the person.
--   Since the same change the review route logs only the length of a note, so no new one gets there.
--
-- A function of its own, so that sanitize_user is not replaced again. It answers only for an account that sanitize_user
-- has erased, and it is safe to repeat.
--
-- Rollback: supabase/migrations/down/20261224058800-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.clear_erased_log_details(p_user_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users
                  WHERE id = p_user_id AND banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN
    RAISE EXCEPTION 'clear_erased_log_details: the account is not erased' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  -- Live log first, then the archive: an entry that the nightly job moves in between is found in the archive.
  -- Removing a key from details that are not an object raises, so those are left out.
  UPDATE audit_log SET metadata = metadata - ARRAY['name', 'alias', 'email', 'admin_email', 'matched_user_email', 'ip', 'user_agent']
   WHERE user_id = p_user_id AND jsonb_typeof(metadata) = 'object'
     AND metadata ?| ARRAY['name', 'alias', 'email', 'admin_email', 'matched_user_email', 'ip', 'user_agent'];
  UPDATE audit_log SET metadata = metadata - 'review_note'
   WHERE entity_type = 'strategy' AND entity_id IN (SELECT id FROM strategies WHERE user_id = p_user_id)
     AND jsonb_typeof(metadata) = 'object' AND metadata ? 'review_note';
  UPDATE audit_log SET metadata = metadata - 'reason'
   WHERE entity_type = 'data_deletion_request' AND entity_id IN (SELECT id FROM data_deletion_requests WHERE user_id = p_user_id)
     AND jsonb_typeof(metadata) = 'object' AND metadata ? 'reason';

  UPDATE audit_log_cold SET metadata = metadata - ARRAY['name', 'alias', 'email', 'admin_email', 'matched_user_email', 'ip', 'user_agent']
   WHERE user_id = p_user_id AND jsonb_typeof(metadata) = 'object'
     AND metadata ?| ARRAY['name', 'alias', 'email', 'admin_email', 'matched_user_email', 'ip', 'user_agent'];
  UPDATE audit_log_cold SET metadata = metadata - 'review_note'
   WHERE entity_type = 'strategy' AND entity_id IN (SELECT id FROM strategies WHERE user_id = p_user_id)
     AND jsonb_typeof(metadata) = 'object' AND metadata ? 'review_note';
  UPDATE audit_log_cold SET metadata = metadata - 'reason'
   WHERE entity_type = 'data_deletion_request' AND entity_id IN (SELECT id FROM data_deletion_requests WHERE user_id = p_user_id)
     AND jsonb_typeof(metadata) = 'object' AND metadata ? 'reason';

  -- The request row holds the same reason; the row, its dates and its state stay.
  UPDATE data_deletion_requests SET rejection_reason = NULL
   WHERE user_id = p_user_id AND rejection_reason IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_erased_log_details(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_erased_log_details(UUID) TO service_role;

COMMENT ON FUNCTION public.clear_erased_log_details(UUID) IS
  'Removes the personal details of an erased account from audit_log, audit_log_cold and their erasure requests; the entries stay. service_role only. Phase 305, migration 20261224058800.';

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
BEGIN
  IF has_function_privilege('authenticated', 'public.clear_erased_log_details(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.clear_erased_log_details(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.clear_erased_log_details(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261224058800 failed: clear_erased_log_details must be callable by service_role only';
  END IF;
END
$verify$;

COMMIT;
