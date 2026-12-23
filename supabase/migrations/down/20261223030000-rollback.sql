-- ============================================================================
-- ROLLBACK for 20261223030000_drop_bybit_funding_rows_stored_as_fills.sql
-- ============================================================================
-- FORWARD-ONLY. Manual, off the auto-apply path; there is deliberately no DDL or DML here.
--
-- The migration deleted rows; it changed no table, function or policy. SQL cannot bring the rows
-- back. They come back only if the strategy's fills are read from Bybit again by an analytics
-- service older than Phase 308 (a newer one leaves execType 'Funding' out).
--
-- They should not come back: each one is a funding settlement stored as a trade of the whole
-- position size, and every one of them makes the open positions and trade statistics wrong.

SELECT 1;
