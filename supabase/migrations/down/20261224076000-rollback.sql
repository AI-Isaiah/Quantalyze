-- Rollback for 20261224076000_no_client_upload_to_storage.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the wider access that was in force before.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE POLICY portfolio_docs_owner_upload ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'portfolio-documents'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

COMMIT;
