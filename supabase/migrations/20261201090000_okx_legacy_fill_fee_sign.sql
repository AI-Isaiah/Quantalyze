-- Phase 259 OKXARCHIVEFILLS plan 10 (part 2): restore OKX's own fee on legacy bill-sourced fills.
--
-- Why. OKX reports a charged fee as a NEGATIVE number, and every stored OKX fill the live
-- normaliser wrote keeps that sign (measured on PROD 2026-12-01: 3485 of 3485 negative). The
-- 200 legacy fills that came from the bills read (raw_data carries billId and OKX's own fee)
-- store the fee NEGATED. Each stored fee is exactly minus raw_data.fee, and all 200 are positive.
-- 44 of the same fills are also stored under a sibling strategy with the normal sign, and each pair
-- agrees exactly up to sign. The bills archive's legacy gate refused all 200 on fee and stopped
-- the archive backfill. Founder decision 2026-12-01: correct the 200 fees.
--
-- Scope is by shape only, never by id. The predicate selects only rows whose stored fee is the
-- exact negation of OKX's raw fee. After the update stored = raw, so re-running changes nothing.
-- Quantity, cost, price, timestamp and ids are untouched.

UPDATE public.trades
   SET fee = (raw_data ->> 'fee')::numeric
 WHERE exchange = 'okx'
   AND is_fill
   AND raw_data ? 'billId'
   AND fee <> 0
   -- The CASE keeps the cast behind the shape test: AND operands have no guaranteed order.
   AND fee = -(CASE WHEN raw_data ->> 'fee' ~ '^-?[0-9]+(\.[0-9]+)?$'
                    THEN (raw_data ->> 'fee')::numeric END);
