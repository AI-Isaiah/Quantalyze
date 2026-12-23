-- Referenced by supabase/tests/test_key_lifecycle_tombstone.sql's `RED-UNDER-SETUP` list.
-- Apply AFTER 13-fixture-csv-finalize-fold.sql, which creates the stand-in strategy_verifications,
-- and BEFORE 20261223040000_clear_stored_credential_copies.sql. The column's real migration
-- (20260510172738) also needs columns that stand-in does not carry.
ALTER TABLE public.strategy_verifications
  ADD COLUMN IF NOT EXISTS encrypted_credentials JSONB;
