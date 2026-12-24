-- Referenced by the `RED-UNDER-SETUP` list of supabase/tests/test_strategy_owner_limits.sql.
-- Apply AFTER 10-fixture-strategies-rls-baseline.sql. The stand-in `strategies` carries none of these
-- columns; the gate changes each one as the owner. Types and defaults are those of the baseline.
ALTER TABLE public.strategies
  ADD COLUMN IF NOT EXISTS asset_class                TEXT NOT NULL DEFAULT 'traditional',
  ADD COLUMN IF NOT EXISTS returns_denominator_config JSONB,
  ADD COLUMN IF NOT EXISTS start_date                 DATE,
  ADD COLUMN IF NOT EXISTS is_example                 BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS disclosure_tier            TEXT NOT NULL DEFAULT 'exploratory',
  ADD COLUMN IF NOT EXISTS benchmark                  TEXT NOT NULL DEFAULT 'BTC',
  ADD COLUMN IF NOT EXISTS avg_daily_turnover         NUMERIC,
  ADD COLUMN IF NOT EXISTS aum                        NUMERIC,
  ADD COLUMN IF NOT EXISTS max_capacity               NUMERIC,
  ADD COLUMN IF NOT EXISTS category_id                UUID,
  ADD COLUMN IF NOT EXISTS leverage_range             TEXT,
  ADD COLUMN IF NOT EXISTS capital_ownership          TEXT,
  ADD COLUMN IF NOT EXISTS fingerprint                JSONB;
-- The account identity the server stores on a key; the owner reads it (20260920120000, 20260925120000, 20261125132334).
ALTER TABLE public.api_keys
  ADD COLUMN IF NOT EXISTS venue_account_id               TEXT,
  ADD COLUMN IF NOT EXISTS venue_server                   TEXT,
  ADD COLUMN IF NOT EXISTS account_shared_with_api_key_id UUID,
  ADD COLUMN IF NOT EXISTS account_share_kind             TEXT;
GRANT SELECT (id, user_id, exchange, venue_account_id, venue_server, account_shared_with_api_key_id) ON public.api_keys TO authenticated;
ALTER TABLE public.discovery_categories ADD COLUMN IF NOT EXISTS slug TEXT UNIQUE;
