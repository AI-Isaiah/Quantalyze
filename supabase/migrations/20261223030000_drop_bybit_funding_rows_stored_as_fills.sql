-- Phase 308: delete the Bybit funding settlements that were stored as trades.
--
-- Why. Bybit's execution list also returns funding settlements (execType 'Funding'). Such a row
-- carries the whole position size as its execQty, and the fills reader stored it as a trade, so the
-- FIFO matcher added the position again at every settlement and nothing ever closed. Measured on
-- PROD 2026-12-22 (read only): 2,563 rows on two strategies (cf3f3c1c 1,432, fc1b4014 1,131), every
-- one exactly on the hour. The reader leaves these rows out from the same release on
-- (_fetch_raw_trades_bybit in analytics-service/services/exchange.py).
--
-- Scope is by shape only, never by id. Only 'Funding' is removed: a Delivery closes a position, and
-- no other type was measured. Funding amounts live in public.funding_fees and are not touched.
-- `trades` has no trigger and no foreign key points at it, so nothing cascades. Re-running it
-- deletes nothing, and on an empty table it is a no-op.
--
-- The positions and trade statistics built from these rows are rebuilt by each strategy's next
-- nightly compute.

DELETE FROM public.trades
 WHERE exchange = 'bybit'
   AND is_fill
   AND raw_data ->> 'execType' = 'Funding';
