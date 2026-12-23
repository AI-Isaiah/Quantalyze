-- ROLLBACK for 20261223020000_copy_sparse_twin_days.sql (Phase 308 TRUEPANELS).
--
-- Manual, off the auto-apply path: CI does not apply rollbacks. Name the database first:
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
--
-- It deletes the 64 rows only while they are byte for byte the copied ones; a row that was
-- rewritten since stays. The migration ledger row is left in place.

BEGIN;

WITH ids AS (
  SELECT
    (SELECT id FROM public.strategies WHERE id::text LIKE '13f7b07f-%') AS twin,
    (SELECT id FROM public.strategies WHERE id::text LIKE 'ec722557-%') AS target
)
DELETE FROM public.csv_daily_returns o
 USING ids, public.csv_daily_returns t
 WHERE o.strategy_id = ids.target
   AND t.strategy_id = ids.twin
   AND t.date = o.date
   AND o.date BETWEEN DATE '2026-02-24' AND DATE '2026-05-22'
   AND float8send(o.daily_return) = float8send(t.daily_return);

COMMIT;
