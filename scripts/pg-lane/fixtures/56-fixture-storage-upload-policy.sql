-- Referenced by the `RED-UNDER-SETUP` list of supabase/tests/test_direct_database_access.sql.
-- A stand-in for Supabase's storage.objects with the upload policy that 20260407075303 created, so that
-- 20261224076000 has something to drop. The path condition is left out: the gate asks whether the policy is there.
CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE IF NOT EXISTS storage.objects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT, name TEXT);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY portfolio_docs_owner_upload ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'portfolio-documents' AND auth.uid() IS NOT NULL);
