-- Migration: no client uploads a file to storage.
-- Phase 305 ACCESSLOCK.
--
-- The bucket portfolio-documents was made for a page that is gone (Phase 195): no screen, route or job reads or
-- writes it, and it holds no file. Its upload policy was still there. It was the only policy that let a client write
-- to storage. The other bucket, gdpr-exports, is written by the server.
-- The bucket and its read and delete policies stay: they reach nothing.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
-- IF EXISTS because the baseline dump carries schema public only, so a database restored from it may lack the policy.
-- The behaviour is proved by the arm STORAGE-WRITE of supabase/tests/test_direct_database_access.sql.
--
-- Rollback: supabase/migrations/down/20261224076000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS portfolio_docs_owner_upload ON storage.objects;

COMMIT;
