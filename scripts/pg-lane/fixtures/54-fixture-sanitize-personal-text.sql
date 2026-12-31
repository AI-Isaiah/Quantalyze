-- Referenced by supabase/tests/test_sanitize_user_personal_text.sql's `RED-UNDER-SETUP` list.
-- Stand-ins for the tables and columns that migration 20261224058000's sanitize_user reaches and the
-- earlier fixtures do not carry. Column names and types follow supabase/schema/baseline.sql, and for
-- schema auth the catalogue read on 2026-12-23. Apply after every other fixture in that list.
-- It proves nothing about the real tables' other constraints: CI's sql-tests runs the gate on those.
DO $$ BEGIN CREATE TYPE auth.one_time_token_type AS ENUM ('confirmation_token','recovery_token'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE auth.code_challenge_method AS ENUM ('s256','plain'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE auth.factor_type AS ENUM ('totp','phone'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE auth.factor_status AS ENUM ('unverified','verified'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS auth.identities (
  provider_id TEXT NOT NULL, user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  identity_data JSONB NOT NULL, provider TEXT NOT NULL, last_sign_in_at TIMESTAMPTZ, created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ, id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE IF NOT EXISTS auth.one_time_tokens (
  id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_type auth.one_time_token_type NOT NULL, token_hash TEXT NOT NULL, relates_to TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auth.flow_state (
  id UUID PRIMARY KEY, user_id UUID, provider_type TEXT NOT NULL, provider_access_token TEXT,
  authentication_method TEXT NOT NULL, auth_code TEXT, code_challenge TEXT,
  code_challenge_method auth.code_challenge_method);
CREATE TABLE IF NOT EXISTS auth.mfa_factors (
  id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, friendly_name TEXT,
  factor_type auth.factor_type NOT NULL, status auth.factor_status NOT NULL, created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL, secret TEXT, phone TEXT);
ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_change VARCHAR(255), ADD COLUMN IF NOT EXISTS phone_change TEXT DEFAULT '';
ALTER TABLE public.verification_requests_legacy
  ADD COLUMN IF NOT EXISTS exchange TEXT, ADD COLUMN IF NOT EXISTS api_key_encrypted TEXT, ADD COLUMN IF NOT EXISTS dek_encrypted TEXT;
ALTER TABLE public.portfolios ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS portfolios_one_real_per_user ON public.portfolios (user_id) WHERE is_test = false;
ALTER TABLE public.user_notes
  ADD COLUMN IF NOT EXISTS content TEXT, ADD COLUMN IF NOT EXISTS scope_kind TEXT, ADD COLUMN IF NOT EXISTS scope_ref TEXT;
ALTER TABLE public.user_favorites ADD COLUMN IF NOT EXISTS strategy_id UUID;
ALTER TABLE public.contact_requests
  ADD COLUMN IF NOT EXISTS message TEXT, ADD COLUMN IF NOT EXISTS admin_note TEXT, ADD COLUMN IF NOT EXISTS founder_notes TEXT,
  ADD COLUMN IF NOT EXISTS allocation_amount NUMERIC, ADD COLUMN IF NOT EXISTS partner_tag TEXT,
  ADD COLUMN IF NOT EXISTS mandate_context JSONB, ADD COLUMN IF NOT EXISTS portfolio_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE public.match_batches
  ADD COLUMN IF NOT EXISTS id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(), ADD COLUMN IF NOT EXISTS mode TEXT,
  ADD COLUMN IF NOT EXISTS engine_version TEXT, ADD COLUMN IF NOT EXISTS weights_version TEXT,
  ADD COLUMN IF NOT EXISTS effective_preferences JSONB, ADD COLUMN IF NOT EXISTS effective_thresholds JSONB,
  ADD COLUMN IF NOT EXISTS source_strategy_count INTEGER;
CREATE TABLE IF NOT EXISTS public.match_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), batch_id UUID NOT NULL REFERENCES public.match_batches(id) ON DELETE CASCADE,
  allocator_id UUID NOT NULL, strategy_id UUID NOT NULL, score NUMERIC NOT NULL, score_breakdown JSONB NOT NULL, rank INTEGER);
ALTER TABLE public.match_decisions
  ADD CONSTRAINT match_decisions_candidate_id_fkey FOREIGN KEY (candidate_id) REFERENCES public.match_candidates(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS public.scenario_commit_idempotency (
  allocator_id UUID NOT NULL, idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL, response JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS public.portfolio_strategies (
  portfolio_id UUID NOT NULL, strategy_id UUID NOT NULL, alias TEXT, founder_notes JSONB DEFAULT '[]'::jsonb);
CREATE TABLE IF NOT EXISTS public.allocation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), portfolio_id UUID NOT NULL, strategy_id UUID NOT NULL,
  event_type TEXT NOT NULL, amount NUMERIC NOT NULL, event_date TIMESTAMPTZ NOT NULL, notes TEXT);
CREATE TABLE IF NOT EXISTS public.portfolio_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), portfolio_id UUID NOT NULL, alert_type TEXT NOT NULL,
  severity TEXT NOT NULL, message TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS public.portfolio_analytics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), portfolio_id UUID NOT NULL, narrative_summary TEXT);
CREATE TABLE IF NOT EXISTS public.relationship_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), portfolio_id UUID, uploaded_by UUID, file_url TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS public.funding_fees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), strategy_id UUID NOT NULL, exchange TEXT NOT NULL, symbol TEXT NOT NULL,
  amount NUMERIC NOT NULL, currency TEXT NOT NULL, "timestamp" TIMESTAMPTZ NOT NULL, match_key TEXT NOT NULL, raw_data JSONB);
CREATE TABLE IF NOT EXISTS public.reconciliation_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), strategy_id UUID NOT NULL, report_date DATE NOT NULL, status TEXT NOT NULL,
  discrepancies JSONB NOT NULL DEFAULT '[]'::jsonb);
CREATE TABLE IF NOT EXISTS public.for_quants_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL, firm TEXT NOT NULL, email TEXT NOT NULL);
ALTER TABLE public.strategy_verifications ADD COLUMN IF NOT EXISTS errors JSONB;
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS name TEXT, ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE public.organization_invites ADD COLUMN IF NOT EXISTS email TEXT, ADD COLUMN IF NOT EXISTS organization_id UUID;
ALTER TABLE public.notification_dispatches
  ADD COLUMN IF NOT EXISTS notification_type TEXT, ADD COLUMN IF NOT EXISTS subject TEXT, ADD COLUMN IF NOT EXISTS status TEXT,
  ADD COLUMN IF NOT EXISTS error TEXT, ADD COLUMN IF NOT EXISTS metadata JSONB;
CREATE TABLE IF NOT EXISTS public.audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID, action TEXT NOT NULL,
  entity_type TEXT NOT NULL, entity_id UUID NOT NULL, metadata JSONB, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS public.audit_log_cold (
  id UUID PRIMARY KEY, user_id UUID NOT NULL, action TEXT NOT NULL,
  entity_type TEXT NOT NULL, entity_id UUID NOT NULL, metadata JSONB, created_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS public.data_deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID, rejected_at TIMESTAMPTZ, rejection_reason TEXT);
