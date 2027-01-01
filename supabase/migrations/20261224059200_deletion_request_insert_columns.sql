-- Migration: a signed-in user files a deletion request for their own account, one open request at a time.
-- Phase 308 TRUEPANELS.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
--
-- What changes
-- ------------
-- 1. On public.data_deletion_requests, authenticated may INSERT the column user_id and no other; anon may
--    INSERT nothing. The id, the date and the state come from the column defaults and from the approve
--    and reject routes (service role). The policy deletion_self_insert stays: user_id = auth.uid().
-- 2. An account has at most one open request (neither completed nor rejected). The index looks at
--    requests from 2026-12-31 on, so older rows, duplicates included, neither block this file nor change.
--    requested_at is the column default for a signed-in user, so the date cannot be chosen to avoid it.
--
-- Callers, measured 2026-12-31 over src, analytics-service, scripts and the function snapshots:
-- /api/account/deletion-request inserts user_id alone; approve and reject UPDATE with the service role;
-- clear_erased_log_details UPDATEs as its owner. SELECT, UPDATE and DELETE grants do not change here.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP: only the catalogue is read, so the schema-only shared TEST
-- database behaves exactly like PROD. Before the merge this must find nothing, or the index is refused:
--   SELECT count(*) FROM (SELECT user_id FROM public.data_deletion_requests
--     WHERE completed_at IS NULL AND rejected_at IS NULL AND requested_at >= '2026-12-31 00:00:00+00'
--       AND user_id IS NOT NULL GROUP BY user_id HAVING count(*) > 1) d;
--
-- Rollback: supabase/migrations/down/20261224059200-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- A table-level REVOKE also removes column grants, so the one column is granted after it.
REVOKE INSERT ON TABLE public.data_deletion_requests FROM anon, authenticated;
GRANT INSERT (user_id) ON TABLE public.data_deletion_requests TO authenticated;

CREATE UNIQUE INDEX data_deletion_requests_one_open ON public.data_deletion_requests (user_id)
  WHERE completed_at IS NULL AND rejected_at IS NULL AND requested_at >= '2026-12-31 00:00:00+00'::timestamptz;

DO $verify$
DECLARE
  v_columns text;
BEGIN
  -- Proof: the privilege functions count PUBLIC grants and role inheritance. A REVOKE that matches
  -- nothing is only a warning, so the result is checked and aborts the apply.
  SELECT string_agg(attname, ', ' ORDER BY attnum) INTO v_columns
    FROM pg_attribute
   WHERE attrelid = 'public.data_deletion_requests'::regclass AND attnum > 0 AND NOT attisdropped
     AND has_column_privilege('authenticated', attrelid, attnum, 'INSERT');
  IF v_columns IS DISTINCT FROM 'user_id' OR has_any_column_privilege('anon', 'public.data_deletion_requests', 'INSERT') THEN
    RAISE EXCEPTION 'migration 20261224059200 failed: authenticated may INSERT (%), expected user_id alone, and anon nothing', v_columns;
  END IF;
  IF NOT has_table_privilege('service_role', 'public.data_deletion_requests', 'INSERT, UPDATE')
     OR NOT has_table_privilege('authenticated', 'public.data_deletion_requests', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261224059200 failed: a role lost a privilege the app uses on public.data_deletion_requests';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.data_deletion_requests'::regclass)
     OR NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.data_deletion_requests'::regclass
                       AND polname = 'deletion_self_insert' AND polcmd = 'a') THEN
    RAISE EXCEPTION 'migration 20261224059200 failed: row security or the policy deletion_self_insert is missing';
  END IF;
END
$verify$;

COMMIT;
