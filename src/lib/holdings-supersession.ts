/**
 * Phase 292 plan 04 (EXPO-04): which keys' holdings rows count in a DOLLAR
 * total. The one shared supersession helper.
 *
 * `supersedeHoldings` does two things, in this order, and the order is
 * load-bearing:
 *
 *   1. PARTITION by liveness. A row whose key is present in the key list and is
 *      not live (`!isLiveKey`: `is_active` false, `sync_status` "revoked", or
 *      `disconnected_at` set) is a departed row. It goes to `departed` and takes
 *      no further part.
 *   2. APPLY `oneKeyPerAccountDay` to the live rows only.
 *
 * Reversed, a departed key that wins an account-day tie (it wrote later than its
 * live sibling on the same account) would be crowned winner and drop the live
 * key's rows with it, and the live key would show an empty book. Partition first
 * means a departed key never competes.
 *
 * ONE departed predicate: `isLiveKey`, the same one the derive's
 * `eligible_key_predicate` uses (Rule 7). `keyNeedsAttention` is the key chip's
 * and the toggle's predicate and is NOT this one: a key whose sign-in is failing
 * (`sync_status` "sign_in_failed" or any other untrusted status) is still live,
 * and its rows stay in every total.
 *
 * A key ABSENT from the key list is not departed. Its rows stay counted, and
 * they still reach `accountOf`, so `strictAccountOf`'s `HoldingsIdentityError`
 * (Phase 235 HOLD-01) keeps failing loud. Nothing vanishes silently.
 *
 * Nobody else calls `oneKeyPerAccountDay` for a dollar total: the dashboard's
 * holdings derive and the over-time series builders go through this helper. The
 * Scenario fingerprint is the one deliberate exception and is never narrowed by
 * either step (`commit_scenario_batch`'s `contributing` CTE recomputes it over
 * every key).
 *
 * Pure: no I/O.
 */
import { isLiveKey } from "./departed-history";
import { oneKeyPerAccountDay } from "./holdings-account-day";

/**
 * A key as this helper reads it. All three liveness fields are REQUIRED:
 * `isLiveKey` reads an absent field as live, so a mistyped select that dropped
 * one would silently keep every departed key live.
 */
export interface SupersessionKey {
  id: string;
  is_active: boolean;
  sync_status: string | null;
  disconnected_at: string | null;
}

export function supersedeHoldings<
  T extends {
    api_key_id: string;
    asof: string;
    updated_at: string;
    holding_type: string;
  },
>(
  rows: readonly T[],
  keys: ReadonlyArray<SupersessionKey>,
  accountOf: (keyId: string) => string,
): { counted: T[]; departed: T[] } {
  const departedKeyIds = new Set(
    keys.filter((k) => !isLiveKey(k)).map((k) => k.id),
  );
  const live: T[] = [];
  const departed: T[] = [];
  for (const r of rows) {
    (departedKeyIds.has(r.api_key_id) ? departed : live).push(r);
  }
  return { counted: oneKeyPerAccountDay(live, accountOf), departed };
}
