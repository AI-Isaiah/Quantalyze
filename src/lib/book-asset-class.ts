import {
  annualizationPeriods,
  assetClassForExchange,
  blendPeriodsPerYear,
} from "@/lib/closed-sets";
import type { WeekendMarket } from "@/lib/weekend-market";

/**
 * Phase 293 plan 02 (PERF-02): the one rule that turns a book's LEG ROSTER into
 * the book's risk clock. Pure: ids and an id-to-exchange map in, a class out.
 *
 * The house convention (#597 blend rule, 84-CONTEXT): a book with ANY crypto leg
 * is calendar-daily and annualizes risk on 365; a pure-MT5 book (every leg a
 * weekday venue) annualizes on 252. Each leg's class is the shipped venue rule
 * (`assetClassForExchange`); the blend and the periods come from the shipped
 * `blendPeriodsPerYear` / `annualizationPeriods`, so this file holds no 365 or
 * 252 literal and no second venue ternary (the `closed-sets.ts` header rule).
 *
 * Unknown reads as crypto, never as the flattering 252:
 *   - an absent, null or empty roster is "crypto" (`blendPeriodsPerYear([])` is
 *     the traditional count by design, RANK-06, so the empty case is answered
 *     here BEFORE the blend is called);
 *   - an id with no exchange entry, or an unsupported exchange string, maps to a
 *     null class, which the blend reads as crypto. An unknown leg is never
 *     dropped, so a stale or foreign id cannot flip a book onto the 252 clock.
 *
 * A BTC-denominated MT5 account keeps the venue rule (traditional, 252) whatever
 * its native unit [FOUNDER QUESTION, default taken, recorded in 293-CONTEXT]:
 * the function receives only ids and the exchange map, so a native unit cannot
 * reach it.
 *
 * Seam for Phase 299 (CSV legs): a CSV leg would join through
 * `strategies.asset_class`, unknown reads as crypto. No code for it here.
 */
export function bookAssetClass(
  legKeyIds: readonly string[] | null | undefined,
  exchangeById: Readonly<Record<string, string | null | undefined>>,
): "crypto" | "traditional" {
  if (!legKeyIds || legKeyIds.length === 0) return "crypto";
  const legs = legKeyIds.map((id) => {
    const exchange = exchangeById[id];
    return {
      asset_class: assetClassForExchange(
        typeof exchange === "string" ? exchange : null,
      ),
    };
  });
  return blendPeriodsPerYear(legs) === annualizationPeriods("traditional")
    ? "traditional"
    : "crypto";
}

/**
 * The weekend marker of a book whose class is "traditional" (`weekend-market.ts`), from its legs'
 * stored markers: a leg on a weekend market puts the book on 365, then a leg that may be, and
 * otherwise one "closed" leg makes it count weekend returns on the next weekday (the blend's own
 * rule, `blendPeriodsPerYear` and `blendFoldsWeekends`). Null, today's figure, when no leg has one.
 * It stays beside the class and never changes it, so the book's minimum record does not move.
 */
export function bookWeekendMarket(
  legKeyIds: readonly string[],
  markerById: Readonly<Record<string, WeekendMarket>>,
): WeekendMarket | null {
  const markers = new Set(legKeyIds.map((id) => markerById[id]));
  return (["open", "unknown", "closed"] as const).find((m) => markers.has(m)) ?? null;
}
