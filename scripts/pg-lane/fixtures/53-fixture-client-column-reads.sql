-- Referenced by the `RED-UNDER-SETUP` lists of supabase/tests/test_direct_database_access.sql and
-- supabase/tests/test_strategies_anon_grants.sql.
-- Apply AFTER 10-fixture-strategies-rls-baseline.sql and BEFORE
-- 20261223050000_narrow_client_column_reads.sql: the stand-in tables carry none of these columns,
-- and the stand-in contact_requests holds no client grant that the migration could narrow.
ALTER TABLE public.strategies
  ADD COLUMN IF NOT EXISTS review_note          TEXT,
  ADD COLUMN IF NOT EXISTS wizard_session_id    UUID,
  ADD COLUMN IF NOT EXISTS public_contact_email TEXT,
  ADD COLUMN IF NOT EXISTS tenant_id            UUID,
  ADD COLUMN IF NOT EXISTS partner_tag          TEXT,
  ADD COLUMN IF NOT EXISTS fingerprint          JSONB;
ALTER TABLE public.contact_requests
  ADD COLUMN IF NOT EXISTS id            UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS admin_note    TEXT,
  ADD COLUMN IF NOT EXISTS founder_notes TEXT;
GRANT SELECT ON public.contact_requests TO anon, authenticated;
