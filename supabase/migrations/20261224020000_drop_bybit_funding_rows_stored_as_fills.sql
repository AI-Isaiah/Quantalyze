-- Phase 308: remove the Bybit funding settlements that were stored as trades, keeping a full copy.
--
-- Why. Bybit's execution list also returns funding settlements (execType 'Funding'). Such a row
-- carries the whole position size as its execQty, and the fills reader stored it as a trade, so the
-- FIFO matcher added the position again at every settlement and nothing ever closed. Measured on
-- PROD 2026-12-23 (read only): 2,563 rows on two strategies (cf3f3c1c 1,432, fc1b4014 1,131). The
-- reader leaves these rows out from the same release on (_fetch_raw_trades_bybit in
-- analytics-service/services/exchange.py).
--
-- Nothing is lost. The same settlement is already stored where it belongs, in public.funding_fees.
-- On PROD all 2,563 rows have exactly one such row: same strategy, symbol, time, amount and
-- currency. The whole trades row is saved into that row's raw_data under 'stored_as_fill', and only
-- a row saved by this statement is deleted. A row without its settlement stays. The rollback file
-- puts the rows back from the copy. Both tables are readable by the owning manager only, and the
-- funding sync never overwrites a stored row.
--
-- Erasing a user. sanitize_user clears the order and fill ids on trades, but until
-- 20261224050000 (PR #1602) it does not touch funding_fees, so the copy would survive an erasure.
-- That migration clears funding_fees.raw_data. Approve no erasure between the two.
--
-- Scope is by shape only, never by id. Only 'Funding' is removed: a Delivery closes a position, and
-- no other type was measured. `trades` has no trigger and no foreign key points at it. Re-running
-- does nothing, and on an empty table it is a no-op.
--
-- The positions and trade statistics built from these rows are rebuilt by each strategy's next
-- nightly compute.

WITH saved AS (
  UPDATE public.funding_fees AS f
     SET raw_data = coalesce(f.raw_data, '{}'::jsonb)
                    || jsonb_build_object('stored_as_fill', to_jsonb(t))
    FROM public.trades AS t
   WHERE t.exchange = 'bybit'
     AND t.is_fill
     AND t.raw_data ->> 'execType' = 'Funding'
     AND f.strategy_id = t.strategy_id
     AND f.exchange = t.exchange
     AND f.symbol = t.symbol
     AND f."timestamp" = t."timestamp"
     AND f.amount = -t.fee
     AND f.currency = t.fee_currency
  RETURNING t.id
)
DELETE FROM public.trades AS t
 USING saved
 WHERE t.id = saved.id;
