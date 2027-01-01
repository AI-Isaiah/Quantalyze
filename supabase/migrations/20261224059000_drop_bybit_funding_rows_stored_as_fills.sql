-- Phase 308: remove the Bybit funding settlements that were stored as trades, keeping a full copy.
--
-- Why. Bybit's execution list also returns funding settlements (execType 'Funding'). Such a row
-- carries the whole position size as its execQty, and the fills reader stored it as a trade, so the
-- FIFO matcher added the position again at every settlement and nothing ever closed. Since the
-- release before this one the reader leaves these rows out (_fetch_raw_trades_bybit in
-- analytics-service/services/exchange.py) and the readers of `trades` skip the stored ones.
--
-- Order. Merge this only after that release is live and no worker of an older one is running: an
-- older worker would store such rows again, or one whose settlement does not exist yet, and then the
-- migration refuses.
--
-- Nothing is lost. The same settlement is already stored where it belongs, in public.funding_fees:
-- same strategy, symbol, time, amount and currency. The whole trades row is copied into that row's
-- raw_data under 'stored_as_fill' first, and only a copied row is deleted. The rollback file puts the
-- rows back from the copy. Both tables are readable by the owning manager only, and the funding sync
-- never overwrites a stored row.
--
-- All or nothing. When one of these rows has no settlement of its own, or two, the numbers found,
-- copied and removed differ, and the migration refuses and changes nothing.
--
-- Erasure. The copy is personal data. sanitize_user sets funding_fees.raw_data to NULL since
-- 20261224058000; the first block refuses on a database whose sanitize_user does not. It reads the
-- function's text, never rows. The gate test_sanitize_user_personal_text.sql proves the erasure (arms
-- E-FUNDING and E-FILL).
--
-- Scope is by shape only, never by id. Only 'Funding' is removed: a Delivery closes a position, and
-- no other type was measured. The one trigger on `trades` fires on INSERT only (20261224058900), and
-- no foreign key points at the table. Re-running does nothing, and on an empty table it is a no-op.
--
-- No figure on a factsheet changes. The trade counts in the admin review and the wizard do: they
-- count stored rows.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  -- IS NOT TRUE, so a missing function (NULL) refuses as well. Comments are stripped first.
  IF (regexp_replace(
        regexp_replace(pg_get_functiondef(to_regprocedure('public.sanitize_user(uuid)')), '/\*.*?\*/', '', 'g'),
        '--[^\n]*', '', 'g')
      ~* '\mUPDATE\s+(public\.)?funding_fees\s+SET\s+raw_data\s*=\s*NULL\s+WHERE\s+strategy_id\s+IN\s*\(\s*SELECT\s+id\s+FROM\s+(public\.)?strategies\s+WHERE\s+user_id\s*=\s*p_user_id\s*\)\s*(AND\s+raw_data\s+IS\s+NOT\s+NULL\s*)?;'
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Migration 20261224059000: public.sanitize_user does not clear funding_fees.raw_data, so an erasure would keep the saved copies. Apply 20261224058000 first.';
  END IF;
END
$guard$;

DO $move$
DECLARE
  v_found   bigint;
  v_copied  bigint;
  v_removed bigint;
BEGIN
  CREATE TEMP TABLE bybit_funding_fills ON COMMIT DROP AS
    SELECT t.id
      FROM public.trades AS t
     WHERE t.exchange = 'bybit'
       AND t.is_fill
       AND t.raw_data ->> 'execType' = 'Funding';
  GET DIAGNOSTICS v_found = ROW_COUNT;

  UPDATE public.funding_fees AS f
     SET raw_data = f.raw_data || jsonb_build_object('stored_as_fill', to_jsonb(t))
    FROM public.trades AS t
    JOIN bybit_funding_fills AS b ON b.id = t.id
   WHERE f.strategy_id = t.strategy_id
     AND f.exchange = t.exchange
     AND f.symbol = t.symbol
     AND f."timestamp" = t."timestamp"
     AND f.amount = -t.fee
     AND f.currency = t.fee_currency
     -- An erasure committing while this waits for its row lock has set this to NULL: no copy then.
     AND f.raw_data IS NOT NULL;
  GET DIAGNOSTICS v_copied = ROW_COUNT;

  DELETE FROM public.trades AS t
   USING bybit_funding_fills AS b, public.funding_fees AS f
   WHERE t.id = b.id
     AND f.strategy_id = t.strategy_id
     AND f.raw_data -> 'stored_as_fill' = to_jsonb(t);
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  IF v_copied <> v_found OR v_removed <> v_found THEN
    RAISE EXCEPTION 'Migration 20261224059000: % Bybit funding rows are stored as trades, % were copied and % removed. The three must be equal; nothing was changed.', v_found, v_copied, v_removed;
  END IF;
END
$move$;

COMMIT;
