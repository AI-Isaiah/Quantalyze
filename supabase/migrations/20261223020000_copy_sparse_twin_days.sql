-- Phase 308 TRUEPANELS: 64 missing days of one OKX strategy, copied from its twin.
--
-- Two strategies read the same OKX account. The twin has a row for every day; the
-- other lacks 64 days between 2026-02-24 and 2026-05-22 on which the account barely
-- moved (at most 0.007%). An absent day reads as a refused day, so the chain of returns
-- breaks there and the strategy's headline starts on 2026-05-23, three months late.
--
-- One statement, all or nothing. It inserts only when
--   - exactly the 64 days measured on PROD on 2026-12-22 are missing, with exactly the
--     twin's values measured then (md5 over each date and the value's bytes), and
--   - the target's own 26 rows in that range are exactly the ones measured.
-- Otherwise, on a database without these strategies, or on a second run, it inserts
-- nothing. It never raises on data (scripts/lint-migration-data-dependence.mjs): TEST
-- holds no rows, and a refusal there would withhold every later PROD apply. The row
-- count is printed; after the PROD apply the runbook query in the PR must read 0 missing.
--
-- No figure is recomputed here. The nightly recompute reads the rows.
DO $repair$
DECLARE
  v_inserted integer;
BEGIN
  WITH ids AS (
    SELECT
      (SELECT id FROM public.strategies WHERE id::text LIKE '13f7b07f-%') AS twin,
      (SELECT id FROM public.strategies WHERE id::text LIKE 'ec722557-%') AS target
  ),
  missing AS (
    SELECT t.date, t.daily_return
      FROM public.csv_daily_returns t, ids
     WHERE t.strategy_id = ids.twin
       AND t.date BETWEEN DATE '2026-02-23' AND DATE '2026-05-23'
       AND NOT EXISTS (
         SELECT 1 FROM public.csv_daily_returns o
          WHERE o.strategy_id = ids.target AND o.date = t.date
       )
  )
  INSERT INTO public.csv_daily_returns (strategy_id, date, daily_return)
  SELECT ids.target, missing.date, missing.daily_return
    FROM missing, ids
   WHERE (
           SELECT md5(string_agg(to_char(m.date, 'YYYY-MM-DD') || ':' || encode(float8send(m.daily_return), 'hex'), ',' ORDER BY m.date))
             FROM missing m
         ) = 'b5c7d06d22c735c01b29bd0026ee1a98'
     AND (
           SELECT md5(string_agg(to_char(o.date, 'YYYY-MM-DD') || ':' || encode(float8send(o.daily_return), 'hex'), ',' ORDER BY o.date))
             FROM public.csv_daily_returns o
            WHERE o.strategy_id = ids.target
              AND o.date BETWEEN DATE '2026-02-23' AND DATE '2026-05-23'
         ) = 'f53f5707be5e4630200c02f04f28bfee';
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RAISE NOTICE 'phase 308: % row(s) inserted (64 on PROD, 0 anywhere else)', v_inserted;
END
$repair$;
