-- Referenced by supabase/tests/test_key_lifecycle_tombstone.sql's `RED-UNDER-SETUP` list.
-- The real table, as in supabase/schema/baseline.sql. What matters is its foreign key to strategies: it has no ON DELETE
-- action, so a row here refuses the delete of the strategy it names. Apply after 01-fixture-core.sql and
-- 02-fixture-sanitize-tables.sql, which create strategies and portfolios (without the id that the real one has).
ALTER TABLE public.portfolios ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE TABLE public.allocation_events (
  id           uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  portfolio_id uuid NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  strategy_id  uuid NOT NULL REFERENCES public.strategies(id),
  event_type   text NOT NULL CHECK (event_type IN ('deposit', 'withdrawal')),
  amount       numeric NOT NULL CHECK (amount > 0),
  event_date   timestamptz NOT NULL,
  notes        text,
  source       text NOT NULL DEFAULT 'manual' CHECK (source IN ('auto', 'manual')),
  created_at   timestamptz DEFAULT now()
);
