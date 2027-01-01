-- Referenced by supabase/tests/test_trades_erased_owner.sql's `RED-UNDER-SETUP` list.
-- The trades columns and the unique index of a stored fill that fixture 02 does not carry. Names and
-- types follow supabase/schema/baseline.sql. Apply after 02. Nothing here carries an arm.
ALTER TABLE public.trades
  ADD COLUMN IF NOT EXISTS exchange TEXT, ADD COLUMN IF NOT EXISTS symbol TEXT, ADD COLUMN IF NOT EXISTS side TEXT,
  ADD COLUMN IF NOT EXISTS price NUMERIC, ADD COLUMN IF NOT EXISTS quantity NUMERIC,
  ADD COLUMN IF NOT EXISTS "timestamp" TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS is_fill BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS trades_dedup_fill ON public.trades (strategy_id, exchange, exchange_fill_id);
