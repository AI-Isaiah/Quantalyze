-- Referenced by supabase/tests/test_deletion_request_insert.sql's `RED-UNDER-SETUP` list.
-- public.data_deletion_requests with the columns, grants and self-service policies of
-- supabase/schema/baseline.sql. Apply after 01-fixture-core.sql. Nothing here carries an arm.
CREATE TABLE IF NOT EXISTS public.data_deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(), completed_at TIMESTAMPTZ, notes TEXT,
  rejected_at TIMESTAMPTZ, rejection_reason TEXT);
ALTER TABLE public.data_deletion_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY deletion_self_insert ON public.data_deletion_requests FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY deletion_self_read ON public.data_deletion_requests FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY deletion_service_role ON public.data_deletion_requests TO service_role USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES ON public.data_deletion_requests TO anon, authenticated;
GRANT ALL ON public.data_deletion_requests TO service_role;
