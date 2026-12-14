-- Phase 285.1 ANONGRANTS, PR-B plan 06: the pg-lane's strategies and strategy_analytics
-- carry the four dollar-valued columns the anon revoke migration names.
--
-- WHY THIS FIXTURE EXISTS. The pg-lane's tables are fixture-sized stand-ins: strategies
-- (10-fixture-strategies-rls-baseline.sql) has no aum column, and strategy_analytics
-- (03-fixture-compute-jobs.sql) has no trade_metrics, volume_metrics or exposure_metrics.
-- Migration 20261211120000_anon_dollar_columns_revoke.sql names all four, and its first
-- precondition refuses to run unless they exist, so the lane needs them.
--
-- ORDER IS LOAD-BEARING. A gate must apply this fixture BEFORE 20261022120000 and
-- 20261127220000. Those two migrations derive anon's column SELECT list from pg_attribute
-- at apply time, so a column that exists by then is granted to anon by them, and the revoke
-- migration then has something real to remove. Apply the fixture AFTER them and the new
-- columns carry no anon grant at all, which makes "RED without the migration" vacuous: the
-- gate's refusal arms would be green with the migration absent (RESEARCH Pitfall 3).
--
-- No grant lines on purpose: whatever anon, authenticated and service_role hold on these
-- columns must come from the grant migrations and the lane's default privileges, exactly as
-- on PROD, never from this file.
--
-- Idempotent and harmless to every other gate: it adds nullable columns and nothing reads a
-- column it does not name.
ALTER TABLE public.strategies ADD COLUMN IF NOT EXISTS aum NUMERIC;
ALTER TABLE public.strategy_analytics
  ADD COLUMN IF NOT EXISTS trade_metrics JSONB,
  ADD COLUMN IF NOT EXISTS volume_metrics JSONB,
  ADD COLUMN IF NOT EXISTS exposure_metrics JSONB;
