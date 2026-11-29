-- Phase 259 OKXARCHIVEFILLS plan 10: correct the quantity of legacy OKX ETH-USDT-SWAP fills.
--
-- Why. OKX reports a SWAP fill size in CONTRACTS. The live normaliser has stored base-unit
-- quantity (contracts x ctVal) since NEW-C13-01, marking each such row with
-- raw_data._ingest_ctval. Fills stored before that carry no marker and hold the raw contract
-- count. For ETH-USDT-SWAP (ctVal 0.1 ETH) that is ten times the real ETH quantity. Measured on
-- PROD 2026-11-29: 300 such rows, fee/notional 32 ppm against the 360 ppm of converted rows
-- (fee and price were always right; only quantity was not). The bills archive's legacy gate
-- refused them on quantity, field by field, and stopped the archive backfill.
--
-- Second class. Two converted rows hold float residue from a float multiply the normaliser no
-- longer does (it multiplies in Decimal now), e.g. 1.3490000000000002 for 1.349. They are
-- rounded to 8 places, which is their exact Decimal value.
--
-- `cost` is quantity x price on every stored OKX ETH-USDT-SWAP fill (measured on PROD
-- 2026-11-29: 3652 of 3652 rows within 1e-6 relative), so it was ten times too big on the
-- same 300 rows and is scaled with quantity.
--
-- Scope is by shape only, never by id. Each UPDATE selects exactly the rows its class
-- describes, and re-running it changes nothing. The first UPDATE adds the marker it filters
-- on. The second matches only rows that still carry residue. Fee, price, timestamp and ids
-- are untouched (the residue rows' cost is left alone: the residue is below 1e-15). Not covered: OKX SPOT rows (no contract value). Another SWAP instrument would
-- need its own ctVal, and none was measured unconverted.

UPDATE public.trades
   SET quantity = quantity * 0.1,
       cost = cost * 0.1,
       raw_data = raw_data || jsonb_build_object('_ingest_ctval', 0.1, '_qty_corrected_by', '259-10')
 WHERE exchange = 'okx'
   AND is_fill
   AND symbol = 'ETHUSDTSWAP'
   AND raw_data ->> 'instType' = 'SWAP'
   AND NOT (raw_data ? '_ingest_ctval');

UPDATE public.trades
   SET quantity = round(quantity, 8)
 WHERE exchange = 'okx'
   AND is_fill
   AND raw_data ? '_ingest_ctval'
   AND quantity <> round(quantity, 8);
