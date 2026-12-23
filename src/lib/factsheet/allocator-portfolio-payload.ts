import type { DailyPoint } from "@/lib/portfolio-math-utils";
import type { BenchmarkPricesOpt, FactsheetPayload } from "./types";
import { buildFactsheetPayload } from "./build-payload";
import { NEVER_COMPUTED_STAMP } from "./never-computed-stamp";
import { equityCurveToDailyReturns } from "./resolve-series";
import { parseMarksStart } from "@/lib/nav-marks-start";
import { isOptionsCashBasis } from "@/lib/options-cash-basis-flag";
import { readTinyBaseDays } from "@/lib/tiny-base-flag";
import { captureToSentry } from "@/lib/sentry-capture";

// Phase 147 / SC2 — ONE series-resolution mechanism. Both functions moved verbatim to the
// leaf `./resolve-series` (which does NOT import ./build-payload) so the OG route and the
// public share page can resolve a series without pulling build-payload's transitive graph;
// re-exported here so existing importers keep their specifier at zero diff.
export { equityCurveToDailyReturns, resolveDailyReturnSeries } from "./resolve-series";

/**
 * Phase 169.4 plan 02 (SC2, D-69). The asset class the allocator portfolio's
 * factsheet is built on, and so the annualization basis of the Overview's alpha
 * vs BTC. Exported so the Allocations alpha/beta widget measures on the SAME
 * basis and the two cannot drift. See the `assetClass` note in the build below.
 */
export const ALLOCATOR_PORTFOLIO_ASSET_CLASS = "crypto" as const;

export interface AllocatorPortfolioMetadata {
  allocatorId: string;
  portfolioName?: string | null;
  computedAt?: string | null;
  markets?: string[];
  startDate?: string | null;
  aum?: number | null;
  /**
   * Phase 167.1.2 / D-06. Persisted flow-neutral returns (`{ date, value }`).
   * When present, these ARE the factsheet's return series. Absent (other
   * callers) still derives ratios from the $-curve.
   */
  dailyReturns?: DailyPoint[];
  /**
   * Phase 169.4 plan 02 (SC3, D-09, D-69). The dashboard payload's database BTC
   * closes (`MyAllocationDashboardPayload.btcBenchmarkPrices`, read through the
   * factsheet's own `readFactsheetBenchmark`), passed on as the `benchmarkPrices`
   * build opt so the Overview's BTC comparator is the same fed, dated series
   * every factsheet uses. `{ unavailable: true }` renders the unavailable
   * comparator, never the fixture. `null` / `undefined` (rebuilding, or a
   * payload built without the field) passes no opt: today's fixture path.
   */
  btcBenchmarkPrices?: BenchmarkPricesOpt | null;
  /**
   * Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08. The dashboard payload's
   * `marksStart`: the first day recorded equity begins for the keys the drawn
   * curve includes (`MyAllocationDashboardPayload.marksStart`). Passed on so the
   * embedded portfolio factsheet's cumulative chart follows the same rule as the
   * Equity curve widget above it; it lands on `payload.marksSince`. Typed
   * `unknown` and parsed by the one reader (`parseMarksStart`) here, so a
   * malformed value reads as no start and can never reach a chart. Absent or
   * `null` is no start.
   */
  marksStart?: unknown;
  /**
   * The dashboard payload's `marksTrailingSince`: the first day AFTER the last
   * recorded mark among the drawn keys, when marks have stopped updating. Lands
   * on `payload.marksTrailingSince`; parsed by the same reader as `marksStart`.
   */
  marksTrailingSince?: unknown;
  /**
   * Phase 185 (DERIBITFLOWTIME) D-04, SC-3. The dashboard payload's
   * `optionsCashBasis`: a key the drawn curve includes values its Deribit options
   * at cash. Lands on `payload.dataQuality.optionsCashBasis`, which raises the
   * interim caveat. Typed `unknown` and parsed by `isOptionsCashBasis`, so only
   * the boolean `true` raises it.
   */
  optionsCashBasis?: unknown;
  /**
   * Phase 188 (TINYBASE) D-02, D-06. The dashboard payload's `tinyBaseDays`: the days a
   * key the drawn curve includes was left out because its account was nearly empty.
   * Lands on `payload.dataQuality.tinyBaseDays`, which the factsheet's muted note names
   * and counts. ISO days, never an amount. Typed `unknown` and parsed by
   * `readTinyBaseDays`, so only a non-empty list of real days lands; one bad element
   * voids the whole list (a false disclosure is worse than a missing one).
   */
  tinyBaseDays?: unknown;
}

/**
 * Build a portfolio-level FactsheetPayload from the allocator's blended
 * equity curve. Returns null when the input series is too short for any
 * meaningful metric (the factsheet builder's own length threshold).
 *
 * This is the bridge that lets the existing factsheet v2 panel components
 * render against a portfolio aggregate without duplicating their math. The
 * blended `equityDailyPoints` is already the server's source of truth
 * (the allocator's derived equity curve, `allocator_equity_derived` kind
 * `equity_curve`), so this converter just reshapes it; it does NOT
 * re-aggregate from per-strategy series.
 */
export function buildAllocatorPortfolioFactsheetPayload(
  equityDailyPoints: DailyPoint[],
  meta: AllocatorPortfolioMetadata,
): FactsheetPayload | null {
  // D-06: a supplied series is used as-is, including when it is too short to
  // build a payload. Do not fall through to $-level ratios in that case.
  const dailyReturns =
    meta.dailyReturns !== undefined
      ? meta.dailyReturns
      : equityCurveToDailyReturns(equityDailyPoints);
  if (dailyReturns.length < 2) return null;

  // Use a stable synthetic strategyId so the FactsheetProvider's
  // localStorage persistence keys per allocator rather than colliding
  // across users on a shared device.
  const strategyId = `portfolio:${meta.allocatorId}`;
  const portfolioName = meta.portfolioName?.trim() || "My allocation";

  const payload = buildFactsheetPayload(
    {
      id: strategyId,
      name: portfolioName,
      types: ["allocator_portfolio"],
      markets: meta.markets ?? [],
      // Never the time of this page view: with no compute date the page leaves the line out.
      computedAt: meta.computedAt ?? NEVER_COMPUTED_STAMP,
      // Phase 167.1.2.2.2: a blend of several books has no single trade fetch
      // and no single-venue gap record. Stated, not defaulted: absence is null.
      tradesFetchedAt: null,
      tradeFetchVenue: null,
      unrecoveredGaps: [],
      reconstructedRanges: [],
      trustTier: null,
      // FINDING-6 (b06-silentfailure): allocator portfolios are always derived
      // from live API equity curves — not CSV uploads. Explicitly pass "api" so
      // the event signatures stay unlocked for allocator dashboard factsheets
      // under the no-invented-data gate. Without this, the conservative default
      // ("csv") silently hides them.
      ingestSource: "api",
      // FINDING-6 style (#597 part 2, BLEND-02): allocator portfolio blends are
      // derived from live API equity curves — every supported venue is crypto
      // today, so under the blend rule (84-CONTEXT.md, any-crypto-leg → 365) the
      // portfolio series is calendar-daily → the risk metrics (ann_vol / sharpe /
      // sortino) annualize on √365. CAGR stays on the calendar clock (invariant).
      // A future non-crypto venue must derive this from the book's key roster
      // (blendPeriodsPerYear over the constituent keys) instead of a literal.
      assetClass: ALLOCATOR_PORTFOLIO_ASSET_CLASS,
      description: null,
      subtypes: [],
      supportedExchanges: [],
      leverageRange: null,
      aum: meta.aum ?? null,
      maxCapacity: null,
      avgDailyTurnover: null,
      startDate: meta.startDate ?? null,
      benchmark: null,
    },
    dailyReturns,
    meta.btcBenchmarkPrices != null ? { benchmarkPrices: meta.btcBenchmarkPrices } : undefined,
  );
  // D-08: by spread and only when a start is named, so a book with no marks
  // keeps the payload it had before this field.
  const marksSince = parseMarksStart(meta.marksStart);
  const marksTrailingSince = parseMarksStart(meta.marksTrailingSince);
  // 185 D-04: the interim options caveat, by spread and only when true, so a book
  // without it keeps the payload (and its absent `dataQuality`) it had before.
  const optionsCashBasis = isOptionsCashBasis(meta.optionsCashBasis);
  // 188 D-02, D-06: the near-empty-account days the note names, by spread and only when a
  // non-empty valid list, so a book without them keeps the payload it had before.
  const tinyBaseDays = readTinyBaseDays(meta.tinyBaseDays);
  const hasTinyBaseDays = tinyBaseDays.length > 0;
  if (
    !hasTinyBaseDays &&
    meta.tinyBaseDays != null &&
    !(Array.isArray(meta.tinyBaseDays) && meta.tinyBaseDays.length === 0)
  ) {
    // 188 round 1 (MEDIUM-5): the dashboard already validated this list, so a rejection here is a
    // wiring fault, not stored data. Report it instead of printing no note. No value.
    console.warn("[factsheet] buildAllocatorPortfolioFactsheetPayload — tinyBaseDays rejected; the note names no day");
    captureToSentry(new Error("factsheet: allocator portfolio tinyBaseDays rejected"), {
      tags: { stage: "factsheet-tiny-base-days", reason: "tiny_base_days_malformed" },
      level: "warning",
    });
  }
  if (payload === null || (!marksSince && !marksTrailingSince && !optionsCashBasis && !hasTinyBaseDays)) {
    return payload;
  }
  return {
    ...payload,
    ...(marksSince ? { marksSince } : {}),
    ...(marksTrailingSince ? { marksTrailingSince } : {}),
    ...(optionsCashBasis || hasTinyBaseDays
      ? {
          dataQuality: {
            ...(payload.dataQuality ?? { composite: false }),
            ...(optionsCashBasis ? { optionsCashBasis: true } : {}),
            ...(hasTinyBaseDays ? { tinyBaseDays } : {}),
          },
        }
      : {}),
  };
}
