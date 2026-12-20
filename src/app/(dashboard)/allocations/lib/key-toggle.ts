/**
 * Phase 292 plan 06 (EXPO-04, D-16). The ONE rule for which rows the Holdings
 * tab's "Show holdings from keys needing attention" toggle hides.
 *
 * With the toggle off, a row is hidden when its key needs attention (revoked,
 * sign-in failing, disconnected: `keyNeedsAttention`) or when it belongs to a
 * DEPARTED key (`departed`). A departed key's rows are its last read, carried in
 * the payload's `departedHoldings`; the tables render them while the toggle is
 * on and no total ever reads them.
 *
 * D-16 lockstep: every filter and every hidden-count that follows the toggle
 * calls THIS, so a filter can never hide a row its counter does not count. The
 * tables' filters and counters, the Open Positions body and the panel's flag
 * map all read it. ⛔ Do not re-introduce a bare `keyNeedsAttention` at one of
 * those sites.
 *
 * This decides what is SHOWN, never what is SUMMED: `isLiveKey`
 * (`@/lib/departed-history`) decides what the totals count.
 */
import { keyNeedsAttention } from "@/lib/closed-sets";

export function rowIsHiddenByToggle(row: {
  sync_status: string | null | undefined;
  disconnected_at: string | null | undefined;
  /** True for a row of a departed key (`departedHoldings`). Absent is live. */
  departed?: boolean;
}): boolean {
  return (
    keyNeedsAttention({
      sync_status: row.sync_status,
      disconnected_at: row.disconnected_at,
    }) || row.departed === true
  );
}
