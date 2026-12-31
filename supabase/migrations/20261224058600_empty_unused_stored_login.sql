-- Migration: a finished check from April 2026 keeps its date and result, and no longer its login.
-- Phase 305 ACCESSLOCK.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
--
-- That kind of check no longer exists, so its stored login has no use. The two fields may not be NULL
-- and become ''. The statement changes nothing unless exactly one row matches, so it does nothing on the
-- schema-only TEST database.
--
-- Rollback: supabase/migrations/down/20261224058600-rollback.sql says why there is none.

BEGIN;
SET LOCAL lock_timeout = '5s';

WITH done AS (
  SELECT id, count(*) OVER () AS n
    FROM public.verification_requests_legacy
   WHERE exchange = 'okx' AND status = 'complete'
     AND created_at >= '2026-04-29 00:00:00+00' AND created_at < '2026-04-30 00:00:00+00'
     AND api_key_encrypted <> '' AND dek_encrypted <> ''
)
UPDATE public.verification_requests_legacy v
   SET api_key_encrypted = '', dek_encrypted = ''
  FROM done
 WHERE v.id = done.id AND done.n = 1;

COMMIT;
