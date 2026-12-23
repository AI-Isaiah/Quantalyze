-- Referenced by supabase/tests/test_profiles_and_strategy_references.sql's `RED-UNDER-SETUP` list.
-- Apply AFTER 01-fixture-core.sql and 10-fixture-strategies-rls-baseline.sql, which create the two
-- tables without the write grants the real schema gives signed-in users. Without them the
-- portfolio arms would be refused by the grant layer and never reach the trigger under test.
-- 06-fixture-portfolio-strategies.sql is not used: it also creates the owner policies that the
-- real 20260405061912_rls_policies.sql creates in that gate.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portfolios, public.portfolio_strategies TO authenticated;
