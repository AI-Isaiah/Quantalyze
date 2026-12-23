-- Rollback for 20261224090000_internal_columns_and_unused_rules.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the grants and the two
-- policies that were in force before the migration (text from supabase/schema/baseline.sql).

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT SELECT (review_note, wizard_session_id, public_contact_email, tenant_id, partner_tag, fingerprint)
  ON TABLE public.strategies TO anon, authenticated;
GRANT SELECT (computation_error, computation_error_job_id, computation_error_source, computation_warned, computing_started_at)
  ON TABLE public.strategy_analytics TO anon, authenticated;

GRANT UPDATE ON TABLE public.organization_invites TO anon, authenticated;
CREATE POLICY org_invites_update ON public.organization_invites FOR UPDATE
  USING (email = (SELECT profiles.email FROM public.profiles WHERE profiles.id = auth.uid()));

GRANT INSERT, UPDATE, DELETE ON TABLE public.verification_requests_legacy TO anon;
CREATE POLICY verification_requests_legacy_public_token_select ON public.verification_requests_legacy FOR SELECT
  USING (public_token IS NOT NULL AND expires_at > now() AND created_at > now() - '90 days'::interval);

COMMIT;
