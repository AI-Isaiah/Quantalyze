-- ============================================================================
-- ROLLBACK for 20261224020000_drop_bybit_funding_rows_stored_as_fills.sql
-- ============================================================================
-- Manual, off the auto-apply path. Run it as ONE transaction (psql --single-transaction).
--
-- Puts every removed row back, column for column, from the copy the migration saved in
-- public.funding_fees.raw_data under 'stored_as_fill', then removes the copies. A row that has been
-- stored again since keeps its current version. Do not run it between this migration and
-- 20261224050000 if a user was erased in between: it would write that user's order ids back.
--
-- Expected on PROD: 2,563 rows. They make the open positions and trade statistics wrong again,
-- because each is a funding settlement stored as a trade of the whole position size.

INSERT INTO public.trades
SELECT (jsonb_populate_record(NULL::public.trades, f.raw_data -> 'stored_as_fill')).*
  FROM public.funding_fees AS f
 WHERE f.exchange = 'bybit'
   AND f.raw_data ? 'stored_as_fill'
ON CONFLICT DO NOTHING;

UPDATE public.funding_fees
   SET raw_data = raw_data - 'stored_as_fill'
 WHERE exchange = 'bybit'
   AND raw_data ? 'stored_as_fill';
