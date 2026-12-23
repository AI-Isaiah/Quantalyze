-- The internal columns that supabase/migrations/20261224090000_internal_columns_and_unused_rules.sql
-- takes from the client roles, and the policies it drops (Phase 305 ACCESSLOCK). Apply it before the
-- column revokes of strategies and strategy_analytics, so that both roles start with a grant on each
-- column, as on PROD. Types only: no constraint or default is reproduced.
ALTER TABLE public.strategies
  ADD COLUMN IF NOT EXISTS review_note TEXT,
  ADD COLUMN IF NOT EXISTS wizard_session_id UUID,
  ADD COLUMN IF NOT EXISTS public_contact_email TEXT,
  ADD COLUMN IF NOT EXISTS tenant_id UUID,
  ADD COLUMN IF NOT EXISTS partner_tag TEXT,
  ADD COLUMN IF NOT EXISTS fingerprint JSONB;
ALTER TABLE public.strategy_analytics
  ADD COLUMN IF NOT EXISTS computation_error TEXT,
  ADD COLUMN IF NOT EXISTS computation_error_job_id UUID,
  ADD COLUMN IF NOT EXISTS computation_error_source TEXT,
  ADD COLUMN IF NOT EXISTS computation_warned BOOLEAN,
  ADD COLUMN IF NOT EXISTS computing_started_at TIMESTAMPTZ;

CREATE POLICY org_invites_update ON public.organization_invites FOR UPDATE USING (invited_by = auth.uid());
CREATE POLICY verification_requests_legacy_public_token_select ON public.verification_requests_legacy FOR SELECT USING (true);
