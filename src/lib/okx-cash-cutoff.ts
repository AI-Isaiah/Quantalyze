/**
 * Phase 268 DEBT-01 (founder ruling 2026-12-07, "Withhold"): the last `asof` day
 * whose OKX spot cash rows are treated as pre-fix. Before the MARKSOURCE poll fix
 * #1141 (merged 2026-10-28T09:00Z) a stored OKX USDT `eq` counted open profit
 * (`upl`) a second time (`eq = cashBal + upl`), and the stored payload carries no
 * `cashBal` to correct it from, so the row cannot be repaired, only not trusted.
 *
 * The scheduled poll writes `asof D` early on D (measured 2026-12-07 on PROD: the
 * 2026-10-28 rows were written at about 04:09Z, the 2026-10-29 rows at about
 * 04:04Z), so the WHOLE fix day is taken as pre-fix (4 stored rows are dated
 * that day). The cutoff ASSUMES the Railway deploy of #1141 landed before the
 * next poll (about 2026-10-29T04:00Z); the deploy instant was not measured.
 *
 * The stored rows are kept exactly as they are: this constant only changes what
 * the allocation series presents (no PROD write). It stops mattering once the
 * 730-day read window passes 2028-10-27, after which it can be deleted.
 *
 * Its own module, not `portfolio-exposure.ts`: that file imports the server
 * Supabase client, and the Allocation-over-time widget (a client component) must
 * print this day while importing `portfolio-exposure` as TYPE-ONLY (the trust
 * boundary pinned by `HoldingsTabPanel.exposure.test.tsx`). `portfolio-exposure`
 * re-exports it, so the series reader and the widget read one value.
 */
export const OKX_CASH_DOUBLE_COUNT_LAST_DAY = "2026-10-28";
