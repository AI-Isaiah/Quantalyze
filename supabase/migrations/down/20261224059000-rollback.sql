-- ============================================================================
-- ROLLBACK for 20261224059000_drop_bybit_funding_rows_stored_as_fills.sql
-- ============================================================================
-- Manual, off the auto-apply path. One transaction: a failed INSERT must not be followed by the UPDATE
-- that removes the only copies.
--
-- Puts every removed row back, column for column, from the copy the migration saved in
-- public.funding_fees.raw_data under 'stored_as_fill', then removes the copies. A row that has been
-- stored again since keeps its current version. A strategy whose owner was erased is skipped: its
-- rows do not come back, and a copy still there is removed. The finite far-future ban marks an
-- erased user, as in drop_erased_allocator_write; a display name can be typed by anyone.
--
-- The readers of `trades` skip the restored rows; a worker older than the release that added this
-- would count each as a trade of the whole position size.
--
-- sanitize_user is not touched: the migration only reads it.

BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.trades
SELECT (jsonb_populate_record(NULL::public.trades, f.raw_data -> 'stored_as_fill')).*
  FROM public.funding_fees AS f
 WHERE f.exchange = 'bybit'
   AND f.raw_data ? 'stored_as_fill'
   AND NOT EXISTS (
     SELECT 1
       FROM public.strategies AS s
       JOIN auth.users AS u ON u.id = s.user_id
      WHERE s.id = f.strategy_id
        AND u.banned_until = '9999-12-31 00:00:00+00'::timestamptz)
ON CONFLICT DO NOTHING;

UPDATE public.funding_fees
   SET raw_data = raw_data - 'stored_as_fill'
 WHERE exchange = 'bybit'
   AND raw_data ? 'stored_as_fill';

COMMIT;
