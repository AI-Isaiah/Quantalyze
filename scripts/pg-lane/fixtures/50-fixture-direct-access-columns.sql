-- Referenced by supabase/tests/test_direct_database_access.sql's `RED-UNDER-SETUP` list.
-- Apply AFTER 13-fixture-csv-finalize-fold.sql, which creates the stand-in table, and BEFORE
-- 20260510172738_strategy_verifications_state_machine.sql, whose backfill reads these columns.
--
-- The real create-table migration (20260501055202) is not applied instead because it also
-- installs finalize_csv_strategy, a definer function a later migration dropped, and that gate
-- lists every definer function a client role can call.
ALTER TABLE public.strategy_verifications
  ADD COLUMN IF NOT EXISTS metrics_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS errors           JSONB,
  ADD COLUMN IF NOT EXISTS correlation_id   UUID,
  ADD COLUMN IF NOT EXISTS created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at       TIMESTAMPTZ NOT NULL DEFAULT now();

-- The stand-in contact_requests in 10-fixture-strategies-rls-baseline.sql carries only its two
-- foreign keys. These are the other columns of the real table, so that the gate compares the whole
-- column list.
ALTER TABLE public.contact_requests
  ADD COLUMN IF NOT EXISTS id      UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS message TEXT,
  ADD COLUMN IF NOT EXISTS admin_note    TEXT,
  ADD COLUMN IF NOT EXISTS founder_notes TEXT,
  ADD COLUMN IF NOT EXISTS status  TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS responded_at      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS allocation_amount NUMERIC,
  ADD COLUMN IF NOT EXISTS tenant_id         UUID,
  ADD COLUMN IF NOT EXISTS partner_tag       TEXT,
  ADD COLUMN IF NOT EXISTS source  TEXT NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS replacement_for    UUID,
  ADD COLUMN IF NOT EXISTS mandate_context    JSONB,
  ADD COLUMN IF NOT EXISTS portfolio_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS snapshot_status    TEXT NOT NULL DEFAULT 'ready';
