import type { BenchmarkPricesOpt, ComputeResult, CorrelationRow, DailyReturn, FactsheetPayload, FactsheetCommon, BasisSeriesBundle, ComparatorBlock, RollWindowPick, TrustTierKind, IngestSource } from "./types";
import type { ReconstructedRange } from "./trade-fetch-provenance";
import { pairedLeg, alignCoveredReturns, COMPARATOR_CALENDARS } from "./align";
import type { CoveredAlignment } from "./align";
import { compute, cumEq, metricsBasisSeries, worstDrawdowns } from "./compute";
import { overlayBasisScalars, overlayStoredFigureDefs } from "./basis-metrics";
import type { StoredFigureDefs } from "./basis-metrics";
import { coveredDays, figureRecord, firstUnreadableDate, gateRollingWindow, isReadableDay } from "@/lib/figure-gate";
import { captureToSentry } from "@/lib/sentry-capture";
import type { FigureRecord } from "@/lib/figure-gate";
import { rollingVol, rollingSharpe, rollingSortino, rollingCalendarStats, pickRollingWindow, ROLL_WINDOW_90D, ROLL_WINDOW_30D, ROLL_WINDOW_1Y_DAYS } from "./rolling";
import { buildComparatorBlock, noneComparatorBlock, unavailableComparatorBlock } from "./comparator-block";
import { MIN_PAIRED_OBSERVATIONS } from "./joint";
import {
  BTC_DAILY,
  SPX_DAILY,
  ETH_DAILY,
  GLD_DAILY,
  IEF_DAILY,
} from "./benchmarks";
import { computeStyleDrift } from "./style-drift";
import { annualizationPeriods } from "@/lib/closed-sets";
import { foldWeekends, riskClock } from "@/lib/weekend-market";
import type { WeekendMarket } from "@/lib/weekend-market";
import { CVAR_MIN_OBS } from "@/lib/figure-conventions";
import { pearson } from "@/lib/return-stats";
import { BENCHMARK_ROLLING_WINDOW_DAYS } from "@/lib/min-history";
import { streakLengths, streakHistogram } from "./streak";
import { calmarByYear } from "./calmar-by-year";
import { bootstrapCI } from "./bootstrap";
import { monthlyReturnsMatrix, dailyReturnsByYear } from "./period-buckets";
import { computeEventSignatures } from "./event-signatures";
import { computeStressWindows } from "./stress-windows";
import { quantileSummary } from "./quantiles";

/**
 * Classify a strategy's ingest source from its raw `strategy_analytics.daily_returns`
 * column value. The CSV ingester writes `daily_returns` (an array — possibly empty — or a
 * legacy object dict); the analytics-service (live API) path leaves it null/undefined and
 * writes `returns_series` instead.
 *
 * CRITICAL (FINDING-1): an EMPTY array means the CSV ingester ran but produced zero rows —
 * that is STILL a CSV strategy. Only null/undefined classifies as "api". Mis-classifying a
 * CSV strategy as "api" would unlock the api-only event-study signatures the
 * no-invented-data contract forbids for CSV.
 *
 * SINGLE SOURCE OF TRUTH (B6): both the factsheet page (`factsheet/[id]/v2/page.tsx`) and the
 * discovery detail page derive `ingestSource` through THIS function — the derivation turns
 * raw `unknown` DB data into the discriminant BEFORE the typed FactsheetPayload exists, so it
 * is the one no-invented-data gate the discriminated union can't backstop at compile time.
 * `audit-c20.test.ts` (RED-TEAM-H1) tests this exact function, so a branch flip fails the
 * test instead of silently diverging across the two surfaces.
 */
export function deriveIngestSource(dailyRaw: unknown): IngestSource {
  if (Array.isArray(dailyRaw)) return "csv"; // any array, empty or not = CSV path touched this strategy
  if (typeof dailyRaw === "object" && dailyRaw !== null) return "csv"; // object dict = CSV attempted
  return "api"; // null/undefined = only the analytics-service path wrote a series
}

/**
 * Phase 169.5 BENCHCOMPARE (SC3, D-09, D-54) — the BTC comparator's prices; the
 * type lives in `./types` (the payload carries it, D-21) and is re-exported here
 * for the build opt's callers. As a build opt, ABSENT (the allocator path until
 * Phase 169.4) means the bundled BTC fixture, bounded by
 * {@link fixtureBenchmarkPrices}.
 */
export type { BenchmarkPricesOpt };

/**
 * Phase 90 (D3/D6) — optional build opts, first added for composites and since
 * shared by the single-key arm (Phases 102/103/133, and 169). Additive + defaulted-undefined so
 * every existing 2-arg call site is byte-identical (GUARD-02). The field types
 * are anchored to {@link FactsheetCommon} so the payload contract and the opts
 * contract can't drift.
 */
export type BuildFactsheetOpts = {
  /**
   * "arithmetic" swaps the three curve fields; default geometric. Set by the
   * composite reader, and since Phase 169 review round 1 (SFH H-2) by the
   * single-key owner for a `simple` returns_denominator_config.
   */
  cumulativeMethod?: "geometric" | "arithmetic";
  /**
   * Phase 164.6.6.2 (D-08, D-09) — the native unit of the strategy's returns,
   * already parsed by `parseReturnsUnit`. Emitted only when set (see the spread
   * in the payload), so a USD build carries no key.
   */
  returnsUnit?: FactsheetCommon["returnsUnit"];
  /**
   * Phase 169.1 (D-30) — the strategy's day basis; "active" runs vol, Sharpe
   * and Sortino over the non-zero days (the engine's `stat_returns`). Default
   * calendar. Set by the composite reader's conventions resolver.
   */
  dayBasis?: "calendar" | "active";
  /**
   * The stored MT5 weekend marker (`weekend-market.ts`), from the strategy's
   * `data_quality_flags`. Null or absent changes nothing.
   */
  weekendMarket?: WeekendMarket | null;
  segmentBoundaries?: FactsheetCommon["segmentBoundaries"];
  missingSegments?: FactsheetCommon["missingSegments"];
  chartGaps?: FactsheetCommon["chartGaps"];
  metricsByBasis?: FactsheetCommon["metricsByBasis"];
  dataQuality?: FactsheetCommon["dataQuality"];
  mtmGate?: FactsheetCommon["mtmGate"];
  /** Phase 133 (SMTM-01) — the smoothed sibling of {@link mtmGate}. */
  smoothedGate?: FactsheetCommon["smoothedGate"];
  /**
   * Phase 252 G252-MTM-PROMOTION — the basis the stored headline is measured on, set by the composite
   * read path only for a promoted row. Copied into the payload present-only.
   */
  headlineBasis?: FactsheetCommon["headlineBasis"];
  /**
   * Phase 103 (MTM-04) — the persisted MTM daily series (read from the
   * `mtm_daily_returns` `strategy_analytics_series` row via
   * `composite-read-path.ts readMtmSeries`). When present with ≥2 valid rows,
   * `buildFactsheetPayload` emits `payload.seriesByBasis.mark_to_market` derived
   * by the SAME `deriveSeriesBundle` as cash (own axis + own mask from
   * `gapSpans`). Threaded ONLY when the scalar MTM gate is `available` (the F-4
   * DONE + hasBasisHeadline gate), so a non-options / gated strategy passes
   * `undefined` and the cash payload stays byte-identical (SC-4). `gapSpans` is
   * the Python-derived coverage mask — reused, never re-derived client-side.
   */
  mtmSeries?: {
    dailyReturns: DailyReturn[];
    gapSpans: Array<{ start: string; end: string }>;
  };
  /**
   * Phase 133 (SMTM-01) — the smoothed sibling of {@link mtmSeries} (read from the
   * `smoothed_mtm_daily_returns` row via `composite-read-path.ts readSmoothedSeries`).
   * When present with ≥2 valid rows, `buildFactsheetPayload` emits
   * `payload.seriesByBasis.smoothed_mtm` from the SAME `deriveSeriesBundle`. Threaded
   * ONLY when the smoothed gate is `available`, so a gated/non-options strategy passes
   * `undefined` and the payload stays byte-identical (SC-4).
   */
  smoothedSeries?: {
    dailyReturns: DailyReturn[];
    gapSpans: Array<{ start: string; end: string }>;
  };
  /** Phase 169.5 (SC3, D-09) — BTC from the database; see {@link BenchmarkPricesOpt}. */
  benchmarkPrices?: BenchmarkPricesOpt;
  /**
   * Phase 194 (D-01) - the stored figures the single-key and composite read
   * paths hand over beside the cash headline: the marker-gated overlay of 6 Month,
   * 3 Month, VaR 95% and CVaR 95%. Set only when the stored cash headline was admitted.
   */
  storedFigureDefs?: StoredFigureDefs;
  /**
   * Phase 194 (D-15, review CR-01) - the stored observation count behind
   * `payload.figureRecord`. A fact about the record, so it is set on every build
   * (native, composite, USD view), never only when a cash headline was admitted.
   */
  recordObservations?: number | null;
  /**
   * 194.2 (D-02) - the record's FIRST return date when the series is derived from the stored
   * `returns_series` curve: the stored first point's date, verbatim, the date every list,
   * percentile and SQL reader takes as `returns_series->0->>date`. Before G3-1 (a) (Phase 155.2
   * plan 15) the curve inversion never emitted day 0, so `dates[0]` was the SECOND curve date and
   * this option corrected it. The row reader now emits day 0, so for a stored curve below
   * `STORED_CURVE_MAX_POINTS` `dates[0]` IS this date and the option agrees with it; it stays
   * because it is still the one reading shared with those readers (and differs from `dates[0]` for
   * a curve at the writer cap, whose day 0 is not read). Set by the server builder; absent for a
   * CSV-derived series, whose first return IS `dates[0]`. It moves only the record
   * (`payload.figureRecord`), never the equity or metric series, and is a fact about the record
   * like `recordObservations`, so the USD view carries it too.
   */
  recordSeriesStart?: string | null;
  /**
   * 205 D-01: the NATIVE build's record verdict, for the USD view. The record is a fact about the
   * record, not its unit, so the USD build OR's the native `figureRecord.unreadable` into its own
   * record and never re-scans a second date list (194.2 R2's source-dates axis scanned the
   * absent-days-kept native series and withheld the USD view on a date the native build never
   * judged). Set only by `buildUsdView`.
   */
  inheritedUnreadable?: boolean;
  /**
   * 194 R6 WR-01: report an unreadable record to Sentry. Set only by the server builder
   * (fetch-and-build-payload); a client re-derive (AllocationDashboardV2's useMemo) builds the
   * same payload on every mount and must not report.
   */
  reportUnreadable?: boolean;
};

/**
 * Phase 169.5 (D-54, D-09) — the five comparators aligned on one date axis through
 * the ONE coverage-aware helper. BTC comes from `benchmarkPrices` (null when it is
 * the unavailable marker); the four others from their fixtures. A fixture has no
 * `dropped` list. BTC is an ARGUMENT here, never read from the bundled fixture, so
 * the server build and the browser re-derive align it from the same closes.
 */
function alignComparators(
  dates: string[],
  benchmarkPrices: BenchmarkPricesOpt,
  tinyBaseDays?: readonly string[],
  gaps?: FactsheetCommon["missingSegments"],
): {
  btc: CoveredAlignment | null;
  spx: CoveredAlignment;
  eth: CoveredAlignment;
  gld: CoveredAlignment;
  ief: CoveredAlignment;
} {
  const btc =
    "unavailable" in benchmarkPrices
      ? null
      : alignCoveredReturns(benchmarkPrices.prices, benchmarkPrices.dropped, dates, COMPARATOR_CALENDARS.btc, tinyBaseDays, gaps);
  return {
    btc,
    spx: alignCoveredReturns(SPX_DAILY, [], dates, COMPARATOR_CALENDARS.spx, tinyBaseDays, gaps),
    eth: alignCoveredReturns(ETH_DAILY, [], dates, COMPARATOR_CALENDARS.eth, tinyBaseDays, gaps),
    gld: alignCoveredReturns(GLD_DAILY, [], dates, COMPARATOR_CALENDARS.gld, tinyBaseDays, gaps),
    ief: alignCoveredReturns(IEF_DAILY, [], dates, COMPARATOR_CALENDARS.ief, tinyBaseDays, gaps),
  };
}

function isoMinusOneDay(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/**
 * Phase 169.5 (SC3, D-09, D-64(4) Amendment A, RESEARCH Pitfall 2) — the
 * bundled BTC fixture bounded as the route bounds its read: `[earliest date on any
 * axis minus one day, latest date on any axis]`, min / max over every entry, with an
 * empty `dropped` list and `through` its last carried close. The day before the
 * earliest date carries the prior close day one's return is taken from (D-64).
 * No close in the bound is the unavailable marker. Used only when a build is
 * handed no `benchmarkPrices` opt, so the payload still carries the exact closes
 * its BTC comparator was computed from.
 */
export function fixtureBenchmarkPrices(axes: ReadonlyArray<readonly DailyReturn[]>): BenchmarkPricesOpt {
  let min: string | null = null;
  let max: string | null = null;
  for (const axis of axes) {
    for (const r of axis) {
      // 194.2 WR-01: readable days only; `isoMinusOneDay` throws on an unparseable minimum.
      if (!isReadableDay(r.date)) continue;
      if (min === null || r.date < min) min = r.date;
      if (max === null || r.date > max) max = r.date;
    }
  }
  if (min === null || max === null) return { unavailable: true };
  const from = isoMinusOneDay(min);
  const to = max;
  const prices = BTC_DAILY.filter(p => p.date >= from && p.date <= to);
  if (prices.length === 0) return { unavailable: true };
  return { prices, through: prices[prices.length - 1].date, dropped: [] };
}

/** The unavailable alignment: every return null, nothing paired. */
function unavailableAlignment(n: number): CoveredAlignment {
  return {
    returns: new Array(n).fill(null),
    paired: new Array(n).fill(false),
    oneDay: new Array(n).fill(false),
    through: null,
    coveredToEnd: false,
  };
}

/**
 * Derive FS-01 segment boundaries + FS-02 missing segments from a persisted
 * `data_quality_flags` object (Phase 86). Pure + defensive: tolerates absent /
 * malformed `per_key` / `gap_spans` by returning empty arrays (A1 — optional
 * fields degrade gracefully).
 *
 * - segmentBoundaries: one per `per_key[]` with `seq > 1` (seq 1 = inception,
 *   NOT a seam per UI-SPEC §2); `date` = that key's `first_day`, label = seq.
 * - missingSegments: one per `gap_spans[]`, `kind:"gap"`, `days` computed
 *   INCLUSIVE both ends (UTC date diff + 1). `gap_spans` are inclusive both
 *   ends (stitch_composite), CONTRAST the half-open `[start,end)` member-window
 *   convention in windowOverlap.ts — normalized here at the ONE assembly seam.
 */
export function deriveSegmentMarkers(dqf: {
  per_key?: Array<{ seq?: unknown; first_day?: unknown }> | unknown;
  gap_spans?: Array<{ start?: unknown; end?: unknown }> | unknown;
} | null | undefined): {
  segmentBoundaries: NonNullable<FactsheetCommon["segmentBoundaries"]>;
  missingSegments: NonNullable<FactsheetCommon["missingSegments"]>;
} {
  // F6 (IN-06): a present-but-non-array `per_key`/`gap_spans` is a malformed
  // persist (Phase-86 always writes arrays). Silently coercing it to [] would
  // under-report the segment/gap count with no signal — warn so the bad shape is
  // observable rather than degrading to 0 markers invisibly.
  if (dqf?.per_key != null && !Array.isArray(dqf.per_key)) {
    console.warn("[factsheet] deriveSegmentMarkers — per_key present but not an array; treating as empty", {
      type: typeof dqf.per_key,
    });
  }
  if (dqf?.gap_spans != null && !Array.isArray(dqf.gap_spans)) {
    console.warn("[factsheet] deriveSegmentMarkers — gap_spans present but not an array; treating as empty", {
      type: typeof dqf.gap_spans,
    });
  }
  const perKey = Array.isArray(dqf?.per_key) ? (dqf!.per_key as Array<{ seq?: unknown; first_day?: unknown }>) : [];
  const gapSpans = Array.isArray(dqf?.gap_spans) ? (dqf!.gap_spans as Array<{ start?: unknown; end?: unknown }>) : [];

  const segmentBoundaries = perKey
    .filter(k => k && typeof k.seq === "number" && k.seq > 1 && typeof k.first_day === "string")
    .map(k => ({ date: k.first_day as string, seq: k.seq as number, label: String(k.seq) }));

  const missingSegments = gapSpans
    .filter(g => g && typeof g.start === "string" && typeof g.end === "string")
    .map(g => ({
      start: g.start as string,
      end: g.end as string,
      kind: "gap" as const,
      days: inclusiveDayCount(g.start as string, g.end as string),
    }));

  return { segmentBoundaries, missingSegments };
}

/**
 * UTC calendar days between two YYYY-MM-DD dates, INCLUSIVE both ends.
 *
 * Exported (Phase 167.1.2.2.2 TRADESYNC plan 11) so the header's named-gap line
 * (`UnrecoveredGapLines`) and the chart seam's `{days}d - no data` label are one
 * arithmetic: the two can never disagree for one span.
 */
export function inclusiveDayCount(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.round((e - s) / 86_400_000) + 1;
}

/**
 * Sort ascending by date, drop malformed rows (non-string date / non-finite
 * value), and dedupe by date (keeping the first occurrence). The ONE normalize
 * both the cash series and the Phase-103 MTM series pass through, so they share
 * the exact same sanitize (no second implementation to drift).
 *
 * Module-private since Phase 196 plan 14: its one outside caller, `v2-joint.ts`
 * (Phase 170.5 D-07), was deleted with the v2 shell.
 */
function normalizeDailyReturns(rows: DailyReturn[]): DailyReturn[] {
  const sorted = [...rows]
    .filter(d => d && typeof d.date === "string" && Number.isFinite(d.value))
    .sort((a, b) => a.date.localeCompare(b.date));
  const dedup: DailyReturn[] = [];
  let lastDate: string | null = null;
  for (const d of sorted) {
    if (d.date === lastDate) continue;
    dedup.push(d);
    lastDate = d.date;
  }
  return dedup;
}

/**
 * Phase 167.2.1 (D-04) — the fewest distinct dated observations a factsheet
 * builds from. The ONE constant behind the builder's point-count gate, the
 * buildability probe in `fetch-and-build-payload.ts`, and the owner-facing
 * "fewer than 2 days of returns" copy that cites it.
 */
export const MIN_FACTSHEET_SERIES_POINTS = 2;

declare const buildableSeriesBrand: unique symbol;

/**
 * 167.2.1-REVIEW WR-04 — a daily-return series {@link hasBuildableSeries} has
 * vouched for. The brand has no runtime form; the ONLY way to obtain the type
 * is to pass that predicate, so a value of this type is a series the builder's
 * two null exits cannot refuse.
 */
export type BuildableSeries = DailyReturn[] & { readonly [buildableSeriesBrand]: true };

/**
 * Phase 167.2.1 (D-04) — can this daily-return series build a factsheet? True
 * when {@link normalizeDailyReturns} (sort, drop malformed rows, dedupe by date)
 * leaves at least {@link MIN_FACTSHEET_SERIES_POINTS} rows. `buildFactsheetPayload`
 * calls THIS predicate at its point-count gate, and the buildability probe calls
 * it too, so the two cannot answer differently for the same series.
 *
 * 167.2.1-REVIEW WR-04: a type guard, so a series that passed it is a
 * {@link BuildableSeries}, and `buildFactsheetPayload` called with one is typed
 * to return a payload, never null.
 */
export function hasBuildableSeries(rows: DailyReturn[]): rows is BuildableSeries {
  return normalizeDailyReturns(rows).length >= MIN_FACTSHEET_SERIES_POINTS;
}

/**
 * Phase 103 (MTM-04) — the ONE per-basis series derivation. Both the cash series
 * and the persisted MTM series flow through THIS function, so every dailies-
 * derivable panel (chart tracks + rolling + worst-10 + comparators + heatmaps +
 * quantiles / streaks / calmarByYear / bootstrapCI / styleDrift / stressWindows +
 * correlations / correlationMatrix) is a pure function of the basis-selected daily
 * series — ONE derivation, never a parallel implementation (the SC-4 snapshot pins
 * that this factoring is byte-neutral for cash).
 *
 * The function derives its OWN dates + benchmark alignments (btc/eth/spx/gld/ief on
 * the bundle dates) so cash and MTM each get a COHERENT per-basis axis (Pitfall-1: an
 * MTM axis under cash-dated comparator arrays misaligns after a divergent gap).
 *
 * `comparatorAnnVol`: cash passes the OVERLAID `strategyMetrics.ann_vol` (so the
 * comparator volMatched stays byte-identical to the persisted cash overlay); MTM
 * omits it so the comparator uses the bundle's own computed vol (honest MTM).
 *
 * Phase 103 (MTM-04, correction): correlations + correlationMatrix are derived
 * HERE per basis too. They are NOT external — a correlation is
 * corr(strategy_returns, asset_returns): the benchmark legs are fixed INPUT series,
 * but the STRATEGY leg is the basis-selected dailies, so cash→MTM moves ρ. Nothing
 * bypasses the backbone; the ONLY thing that stays cash top-level is the api-only
 * event-study signatures (basis-invariant by construction).
 */
export function deriveSeriesBundle(
  clipped: DailyReturn[],
  args: {
    periodsPerYear: number;
    isArithmetic: boolean;
    /** Phase 169.1 (D-30): the day basis; absent is calendar. */
    dayBasis?: "calendar" | "active";
    /** The record's market is closed at weekends: see {@link foldedRiskBundle}. */
    foldWeekends?: boolean;
    markets: string[];
    strategyName: string;
    comparatorAnnVol?: number;
    missingSegments?: FactsheetCommon["missingSegments"];
    /**
     * Phase 309: a composite, whose `missingSegments` are days between two keys and enter the
     * figures (`ComputeConventions.missingSegments`). A single key's spans are its own guard or
     * unpriced days: chart markers only, as in the engine (`gaps_between_keys`).
     */
    composite?: boolean;
    /**
     * Phase 169.5 (SC3, D-09) — the BTC prices this bundle aligns BTC from (the
     * payload's own `benchmarkPrices`), or the unavailable marker. Required: the
     * bundle never falls back to the bundled fixture on its own.
     */
    benchmarkPrices: BenchmarkPricesOpt;
    /**
     * Phase 164.6.6.3.3 plan 10 (B19): the first date of the span a Dated row's headline
     * figures cover. Passed ONLY by the cash bundle of `buildFromBuildableSeries`; each
     * comparator block then also carries `summarySince`, and its joint figures cover that
     * span (Phase 308). The MTM and smoothed bundles
     * and `rederiveArgs` (leverage, selected range) never set it: their strategy
     * figures are whole-record, so their comparator figures are too.
     */
    headlineCoversFrom?: string;
    /**
     * Phase 308: the days the tiny-base rule left out (`dataQuality.tinyBaseDays`), for the
     * pairing rule of `alignCoveredReturns`. Every bundle and every re-derive passes them.
     */
    tinyBaseDays?: readonly string[];
    /** Phase 308: `dataQuality.marksCoveredFrom`. Read only beside `headlineCoversFrom`. */
    marksCoveredFrom?: string;
    /**
     * 194 D-15 (2026-11-07): the strategy's TOTAL record, the same object at every call
     * site (the payload's `figureRecord`; `view.figureRecord` in the browser re-derives).
     * Never a record built from this bundle's own returns, a selected slice or levered
     * returns: the rolling verdict (D-11, as superseded by D-15) gates on the record the
     * figure belongs to, never on the series it is drawn from. `null` is the unknown
     * state: `rollingWindow` then carries no `annualization`. Required, so a new call
     * site cannot forget it.
     */
    figureRecord: FigureRecord | null;
    /**
     * Phase 236 FIG-03 (review CR-01): set by the callers whose `clipped` IS a whole record (the
     * mark-to-market and smoothed bundles, the leverage what-if). Its `cvar95` is then NaN below
     * CVAR_MIN_OBS observations, the same total-record floor `overlaid` carries. Absent for a
     * selected window, which always shows CVaR.
     */
    totalRecordSeries?: true;
  },
): BasisSeriesBundle {
  if (args.foldWeekends) return foldedRiskBundle(clipped, args);
  const { periodsPerYear, isArithmetic, dayBasis, markets, strategyName } = args;
  const keyGaps = args.composite ? args.missingSegments : undefined;
  const dates = clipped.map(d => d.date);
  const stratRet = clipped.map(d => d.value);

  // Series shorter than ROLL_WINDOW_6MO + 5 falls back to 30d (pickRollingWindow);
  // rolling β has its own 90d → 30d ladder. Both windows ride along on the bundle.
  const rollWindow = pickRollingWindow(stratRet.length);
  const rollBetaWindow = pickRollingWindow(stratRet.length, [
    { window: ROLL_WINDOW_90D, label: "90d" },
    { window: ROLL_WINDOW_30D, label: "30d" },
  ]);

  // Phase 169.1 (D-28, D-30): the conventions go INTO compute(), and the curves
  // are compute()'s own `eq` / `dd`: arithmetic (composite) vs geometric, all
  // THREE curve fields and every metric move together, from one place.
  const fullMetrics = compute(stratRet, dates, 0, periodsPerYear, {
    cumulativeMethod: isArithmetic ? "arithmetic" : "geometric",
    dayBasis,
    missingSegments: keyGaps,
  });
  const stratEquity = fullMetrics.eq;
  const stratDd = fullMetrics.dd;

  // Phase 169.1 (D-33, D-39): the rolling statistics run over the days the
  // engine runs them over. `compute_all_metrics` computes its rolling Sharpe on
  // `_rolling_basis` (`stat_returns` under the active basis, else `returns`) and
  // its rolling volatility and Sortino on `returns`, the stored rows, under EVERY
  // day basis. `metricsBasisSeries` is the one helper that chooses the Sharpe's
  // series (the same one compute() just used): the non-zero days under active, and
  // `stratRet` itself with identity positions otherwise. Each Sharpe is mapped back
  // through `positions` (null on an excluded day), so every array stays index-aligned
  // with `dates` and plan 169.1-02's window restriction and `rollingStats`' "Now" hold
  // unchanged. The window stays picked on `stratRet.length`; a basis series shorter
  // than it is all null (D-33).
  const basis = metricsBasisSeries(stratRet, { dayBasis });
  const onBasis = (rolled: Array<number | null>) => basis.positions.map((pos) => (pos === null ? null : rolled[pos]));

  // Benchmark alignments on THIS bundle's own date axis (169.5 D-54: one
  // coverage-aware helper for all five; BTC from the database when the route
  // passed it).
  const al = alignComparators(dates, args.benchmarkPrices, args.tinyBaseDays, keyGaps);
  const btcAl = al.btc ?? unavailableAlignment(dates.length);
  // Phase 308: a Dated row's headline span, aligned on its own dates, so its first day pairs
  // with that day's own benchmark move (the engine's reading), never the move over the guard
  // days before it, which have no row.
  // Once marks cover absent days, the span's first return may be a mark over several of them. The
  // span is then aligned from the day before the marks cover, as the engine does, so its first
  // interval has its real length; a tiny-base day left out in between ends the interval before it, so
  // the span is aligned from the last of those instead. When a later guard day hides which days are
  // covered (more than one is absent and the marks began before the gap), that one pair is left out.
  const from = args.headlineCoversFrom;
  const covered = args.marksCoveredFrom;
  const spanStart = from != null ? dates.findIndex((d) => d >= from) : -1;
  const first = dates[spanStart];
  const before = dates[spanStart - 1];
  const leftOut = (args.tinyBaseDays ?? []).filter((d) => d < first).at(-1) ?? "";
  const anchor =
    covered != null && before < covered && covered < first
      ? [leftOut >= covered ? leftOut : isoMinusOneDay(covered)]
      : [];
  const spanAl =
    from != null
      ? alignComparators([...anchor, ...dates.filter((d) => d >= from)], args.benchmarkPrices, args.tinyBaseDays, keyGaps)
      : null;
  for (const a of spanAl ? Object.values(spanAl) : []) {
    if (!a) continue;
    for (const days of [a.returns, a.paired, a.oneDay]) days.splice(0, anchor.length);
    if (a.obsFrom) a.obsFrom = a.obsFrom.slice(anchor.length).map((i) => Math.max(i - anchor.length, 0));
    if (covered != null && covered <= before && Date.parse(first) - Date.parse(before) > 2 * 86_400_000) {
      // The one observation that holds the span's first return.
      const k = a.obsFrom ? a.obsFrom.findIndex((i, at) => a.paired[at] && i === 0) : 0;
      if (k >= 0) a.paired[k] = false;
    }
  }

  // Phase 103 (MTM-04, correction) — correlations + the pairwise matrix are
  // derived HERE, per basis, NOT top-level cash. A correlation is
  // corr(strategy_returns, asset_returns): the benchmark legs are fixed INPUT
  // series, but the STRATEGY leg is the basis-selected dailies, so cash→MTM moves
  // ρ. Nothing bypasses the backbone. Pearson is a standard stat (no valuation
  // math). Under MTM the asset legs realign onto the MTM axis (Pitfall-1: same
  // axis as the strategy leg), so every cell compares like-for-like windows.
  //
  // Phase 169.5 (SC3, D-54, D-58 amendment): every cell is computed over the
  // intervals paired for BOTH legs; the strategy leg counts as paired everywhere.
  const stratAl: CoveredAlignment = {
    returns: stratRet,
    paired: stratRet.map(() => true),
    // VROB-03: the strategy's own returns; `pairedCorr` does not read it, the type requires it.
    oneDay: stratRet.map(() => true),
    through: null,
    coveredToEnd: false,
  };
  const correlations: CorrelationRow[] = [
    { name: "BTC", ...pairedCorr(stratAl, btcAl), through: btcAl.through },
    { name: "ETH", ...pairedCorr(stratAl, al.eth), through: al.eth.through },
    { name: "S&P 500", ...pairedCorr(stratAl, al.spx), through: al.spx.through, sessions: true },
    { name: "Gold", ...pairedCorr(stratAl, al.gld), through: al.gld.through, sessions: true },
    { name: "US 10Y (IEF)", ...pairedCorr(stratAl, al.ief), through: al.ief.through, sessions: true },
  ];
  // Full pairwise matrix — strategy short-name on the diagonal head so the matrix
  // reads as a self-similarity heatmap with one corner for the strategy.
  const matrixSeries: Array<{ name: string; al: CoveredAlignment }> = [
    { name: strategyName.length > 13 ? strategyName.slice(0, 12) + "…" : strategyName, al: stratAl },
    { name: "BTC", al: btcAl },
    { name: "ETH", al: al.eth },
    { name: "SPX", al: al.spx },
    { name: "Gold", al: al.gld },
    { name: "IEF", al: al.ief },
  ];
  const correlationLabels = matrixSeries.map(s => s.name);
  const correlationMatrix: number[][] = matrixSeries.map((a, i) =>
    matrixSeries.map((b, j) => (i === j ? 1 : pairedCorr(a.al, b.al).rho)),
  );

  // Cash overrides with the persisted-overlay ann_vol; MTM uses its own.
  const annVol = args.comparatorAnnVol ?? fullMetrics.ann_vol;

  const { wins, losses } = streakLengths(stratRet);
  const MAX_LEN = 14;

  // Phase 103 (MTM-04 follow-through, Finding A): the full scalar summary for THIS
  // basis's series. eq/dd are compute()'s own above (arithmetic vs geometric),
  // so strip them to match the top-level ComputeSummary shape. The extended
  // distribution scalars (skew/kurt/VaR/CVaR/omega/…) read off this via view.
  const { eq: _bundleEq, dd: _bundleDd, ...bundleMetrics } = fullMetrics;

  // 194 D-11 / D-15 (2026-11-07): the rolling verdict rides the window it describes,
  // computed once here beside the pick. The record is the TOTAL one handed in, so the
  // rolling charts, the rail and every other page share one rule. Null record: absent.
  const rollingPick: RollWindowPick = args.figureRecord
    ? {
        ...rollWindow,
        annualization: gateRollingWindow(args.figureRecord, dates, { rows: rollWindow.window }, rollWindow.enough),
      }
    : rollWindow;

  // 194 D-14 (2026-11-07): the 365-calendar-day window, ADDED beside the row window and
  // never in its place. Computed from the first date whose span reaches 365 days; under
  // 365 days all four keys are `null` (never omitted, never undefined): the basis merge
  // spreads a bundle over the cash payload, and `null` survives the JSON payload cache.
  const spans1y = dates.length >= 2 && coveredDays(dates[0], dates[dates.length - 1]) >= ROLL_WINDOW_1Y_DAYS;
  let rolling1y: {
    window: RollWindowPick | null;
    vol: Array<number | null> | null;
    sharpe: Array<number | null> | null;
    sortino: Array<number | null> | null;
  } = { window: null, vol: null, sharpe: null, sortino: null };
  if (spans1y) {
    // The Sharpe rolls over the basis series' own dates (the kept days under active), the
    // other two over every row. Same split as the row windows.
    const basisDates = dates.filter((_, i) => basis.positions[i] !== null);
    const calBasis = rollingCalendarStats(basis.returns, basisDates, ROLL_WINDOW_1Y_DAYS, periodsPerYear, keyGaps);
    const calAll = rollingCalendarStats(stratRet, dates, ROLL_WINDOW_1Y_DAYS, periodsPerYear, keyGaps);
    const first = dates.findIndex((d) => coveredDays(dates[0], d) >= ROLL_WINDOW_1Y_DAYS);
    // 309: a long gap between two keys can leave no window with enough returns; none is offered then.
    if (!keyGaps || calAll.vol.some((v) => v !== null)) rolling1y = {
      window: {
        window: first + 1,
        label: "1y",
        enough: true,
        calendarDays: ROLL_WINDOW_1Y_DAYS,
        ...(args.figureRecord
          ? { annualization: gateRollingWindow(args.figureRecord, dates, { calendarDays: ROLL_WINDOW_1Y_DAYS }, true) }
          : {}),
      },
      vol: calAll.vol,
      sharpe: onBasis(calBasis.sharpe),
      sortino: calAll.sortino,
    };
  }

  return {
    dates,
    strategyReturns: stratRet,
    strategyEquity: stratEquity,
    strategyDrawdowns: stratDd,
    strategyRollingVol: rollingVol(stratRet, rollWindow.window, periodsPerYear),
    strategyRollingSharpe: onBasis(rollingSharpe(basis.returns, rollWindow.window, periodsPerYear)),
    strategyRollingSortino: rollingSortino(stratRet, rollWindow.window, periodsPerYear),
    rollingWindow: rollingPick,
    rollingWindow1y: rolling1y.window,
    strategyRollingVol1y: rolling1y.vol,
    strategyRollingSharpe1y: rolling1y.sharpe,
    strategyRollingSortino1y: rolling1y.sortino,
    rollingBetaWindow: rollBetaWindow,
    strategyWorst10: worstDrawdowns(stratDd, 10),
    // Phase 169.5 D-59 (as amended 2026-09-27, Alternative A): each comparator's own
    // summary annualizes on the SMALLER of the strategy's and the comparator's basis
    // (vol / Sharpe / Sortino ride the observation clock, #597: a 7-day strategy sees
    // a weekday comparator ~252 times a year, a weekday strategy sees 7-day BTC ~252
    // times a year); the joint metrics keep the strategy's basis (166.4 D-A).
    comparators: {
      btc: al.btc === null ? unavailableComparatorBlock("BTC-USD", "BTC") : buildComparatorBlock("BTC-USD", "BTC", al.btc, stratRet, stratEquity, dates, annVol, rollWindow.window, rollBetaWindow.window, periodsPerYear, Math.min(periodsPerYear, annualizationPeriods("crypto")), spanAl?.btc, args.figureRecord, rolling1y.window?.calendarDays, BENCHMARK_ROLLING_WINDOW_DAYS),
      spx: buildComparatorBlock("S&P 500", "SPX", al.spx, stratRet, stratEquity, dates, annVol, rollWindow.window, rollBetaWindow.window, periodsPerYear, Math.min(periodsPerYear, annualizationPeriods("traditional")), spanAl?.spx, args.figureRecord, rolling1y.window?.calendarDays),
      none: noneComparatorBlock,
    },
    // Phase 169.1 (D-31): the heatmap and Calmar by Year follow the method too,
    // so an arithmetic year's cells, its YTD, its Calmar row and `yearly` agree.
    monthlyReturns: monthlyReturnsMatrix(stratRet, dates, isArithmetic ? "arithmetic" : "geometric"),
    dailyHeatmap: dailyReturnsByYear(stratRet, dates),
    missingSegments: args.missingSegments,
    quantiles: quantileSummary(stratRet),
    streaks: {
      winsByLength: streakHistogram(wins, MAX_LEN),
      lossesByLength: streakHistogram(losses, MAX_LEN),
      totalWins: wins.length,
      totalLosses: losses.length,
      longestWin: wins.length > 0 ? Math.max(...wins) : 0,
      longestLoss: losses.length > 0 ? Math.max(...losses) : 0,
      maxLen: MAX_LEN,
    },
    calmarByYear: calmarByYear(stratRet, dates, isArithmetic ? "arithmetic" : "geometric"),
    // Phase 169.1 (D-34, D-27): the resample is drawn from the series the
    // headline's risk statistics run over (the one `basis` result above: the
    // non-zero days under active, `stratRet` otherwise) and scored under the headline's method, so
    // the point Sharpe, Sortino and Max DD equal the headline beside them. `n` is
    // that series' length, the count the panel says the resamples are drawn from.
    bootstrapCI: bootstrapCI(basis.returns, 2000, 5, 42, periodsPerYear, isArithmetic ? "arithmetic" : "geometric"),
    // ponytail: only a marked MT5 record passes its 365 clock. A crypto record's halves still read
    // 252 (a defect older than the marker); pass `periodsPerYear` for every record to fix both.
    styleDrift: computeStyleDrift(
      stratRet,
      dates,
      args.figureRecord?.crypto === false ? periodsPerYear : undefined,
    ),
    // CR-01 (SC3): stress windows take BTC null-honest — a window with an uncovered
    // BTC day gets null bench fields, never a compounded 0% day. Not under D-65.
    // Phase 169.1 (D-34): the strategy leg follows the headline's method.
    // 194.2 WR-01: `computeStressWindows` throws on a non-ISO first date (it guards code bugs, so the
    // throw stays). A series whose first date is unreadable gets its own empty-series answer (no
    // windows) instead; the record's unreadable gate (`firstUnreadableDate`) withholds and reports it.
    // 194.2 R2: that answer is a distinct withheld form, not the empty-series result, which would
    // count every catalogued window as outside the observation period.
    // 205 D-02: the record's verdict is the user-facing predicate (the cash, MTM and smoothed bundles
    // all pass `totalRecord`; the browser leverage re-derive passes `view.figureRecord`), because the
    // withheld line is a claim about the record. The `dates[0]` half stays only so `computeStressWindows`,
    // which throws on a non-ISO first date to flag code bugs, is never called with one when the record
    // is unknown (`null`).
    stressWindows:
      args.figureRecord?.unreadable === true || (dates.length > 0 && !isReadableDay(dates[0]))
        ? { windows: [], benchName: "BTC", totalCatalogued: 0, droppedOutOfRange: 0, droppedPartial: 0, unreadable: true }
        : computeStressWindows(dates, stratRet, btcAl.returns, "BTC", markets, isArithmetic ? "arithmetic" : "geometric"),
    strategyMetrics: args.totalRecordSeries && stratRet.length < CVAR_MIN_OBS ? { ...bundleMetrics, cvar95: NaN } : bundleMetrics,
    correlations,
    correlationMatrix: { labels: correlationLabels, matrix: correlationMatrix },
  };
}

/**
 * The bundle of a record on a market closed at weekends (`weekend-market.ts`). Every
 * annualized-risk and benchmark-relative figure is the one the weekday-only record gives (a
 * weekend return counted on the next weekday), so volatility, alpha, beta, information ratio
 * and the correlations stand on the same days. Every level, return, drawdown and distribution
 * figure is the calendar record's. Weekend dates stay on the axis; a risk series holds the last
 * weekday's window there, so "Now" on a Sunday is Friday's window.
 */
// ponytail: builds the bundle twice; split the risk half out if the rebuild ever gets slow.
function foldedRiskBundle(
  clipped: DailyReturn[],
  args: Parameters<typeof deriveSeriesBundle>[1],
): BasisSeriesBundle {
  const plain = { ...args, foldWeekends: undefined };
  // Each side of a chain break folds on its own, as the engine does.
  const from = args.headlineCoversFrom;
  const folded =
    from == null
      ? foldWeekends(clipped)
      : [...foldWeekends(clipped.filter((d) => d.date < from)), ...foldWeekends(clipped.filter((d) => d.date >= from))];
  const full = deriveSeriesBundle(clipped, plain);
  // Too few weekdays for any risk figure: the bundle of an empty record would throw.
  if (folded.length < 2) {
    const none = { ann_vol: NaN, sharpe: NaN, sortino: NaN };
    return { ...full, strategyMetrics: { ...full.strategyMetrics, ...none } };
  }
  const risk = deriveSeriesBundle(folded, plain);
  let last = -1;
  const at = full.dates.map((d) => (folded[last + 1]?.date === d ? ++last : last));
  const onAxis = (xs: Array<number | null>) => at.map((i) => (i < 0 ? null : xs[i]));
  const onAxisOrNull = (xs: Array<number | null> | null | undefined) => (xs == null ? null : onAxis(xs));
  const riskScalars = <T extends { ann_vol: number; sharpe: number; sortino: number }>(whole: T, r: T): T => ({
    ...whole,
    ann_vol: r.ann_vol,
    sharpe: r.sharpe,
    sortino: r.sortino,
  });
  const block = (whole: ComparatorBlock, r: ComparatorBlock): ComparatorBlock => {
    const { jointAnnualization: _a, jointSessions: _s, flatLeg: _f, ...levels } = whole;
    return {
      ...levels,
      summary: whole.summary && r.summary ? riskScalars(whole.summary, r.summary) : whole.summary,
      ...(whole.summarySince && r.summarySince
        ? { summarySince: riskScalars(whole.summarySince, r.summarySince) }
        : {}),
      joint: r.joint,
      ...(r.jointWithheld !== undefined ? { jointWithheld: r.jointWithheld } : {}),
      ...(r.jointAnnualization ? { jointAnnualization: r.jointAnnualization } : {}),
      ...(r.jointSessions ? { jointSessions: r.jointSessions } : {}),
      ...(r.flatLeg ? { flatLeg: r.flatLeg } : {}),
      rollingVol: onAxisOrNull(r.rollingVol),
      rollingSharpe: onAxisOrNull(r.rollingSharpe),
      rollingSortino: onAxisOrNull(r.rollingSortino),
      ...(r.rollingVol1y ? { rollingVol1y: onAxis(r.rollingVol1y) } : {}),
      ...(r.rollingSharpe1y ? { rollingSharpe1y: onAxis(r.rollingSharpe1y) } : {}),
      ...(r.rollingSortino1y ? { rollingSortino1y: onAxis(r.rollingSortino1y) } : {}),
      volMatched: onAxisOrNull(r.volMatched),
      volMatchedLabel: r.volMatchedLabel,
      rollingBeta: onAxisOrNull(r.rollingBeta),
      ...(r.rollingCorr ? { rollingCorr: onAxis(r.rollingCorr), rollingCorrPaired: r.rollingCorrPaired } : {}),
    };
  };
  const w1y = risk.rollingWindow1y;
  return {
    ...full,
    strategyMetrics: riskScalars(full.strategyMetrics, risk.strategyMetrics),
    strategyRollingVol: onAxis(risk.strategyRollingVol),
    strategyRollingSharpe: onAxis(risk.strategyRollingSharpe),
    strategyRollingSortino: onAxis(risk.strategyRollingSortino),
    rollingWindow: risk.rollingWindow,
    // `window` is an index into the axis plus one (see `RollWindowPick`), so it moves with it.
    rollingWindow1y: w1y ? { ...w1y, window: full.dates.indexOf(folded[w1y.window - 1].date) + 1 } : w1y,
    strategyRollingVol1y: onAxisOrNull(risk.strategyRollingVol1y),
    strategyRollingSharpe1y: onAxisOrNull(risk.strategyRollingSharpe1y),
    strategyRollingSortino1y: onAxisOrNull(risk.strategyRollingSortino1y),
    rollingBetaWindow: risk.rollingBetaWindow,
    comparators: {
      btc: block(full.comparators.btc, risk.comparators.btc),
      spx: block(full.comparators.spx, risk.comparators.spx),
      none: full.comparators.none,
    },
    bootstrapCI: { ...risk.bootstrapCI, max_dd: full.bootstrapCI.max_dd },
    styleDrift:
      full.styleDrift && risk.styleDrift
        ? {
            ...full.styleDrift,
            h1: riskScalars(full.styleDrift.h1, risk.styleDrift.h1),
            h2: riskScalars(full.styleDrift.h2, risk.styleDrift.h2),
          }
        : full.styleDrift,
    correlations: risk.correlations,
    correlationMatrix: risk.correlationMatrix,
  };
}

/** The strategy identity and metadata `buildFactsheetPayload` renders. */
type FactsheetStrategyInput = {
    id: string;
    name: string;
    types: string[];
    markets: string[];
    computedAt: string;
    /** Phase 190 (D-02): true only while the row is recomputing over a stored
     *  success result. Optional like `tradesFetchedAt` (the non-strategy callers
     *  and test literals do not carry it); an absent value reads false. */
    analyticsUpdating?: boolean;
    /** Phase 167.1.2.2.2 (D-06/D-07): last successful trade fetch. Optional like
     *  `ingestSource?` / `assetClass?` (about 60 test literals and the non-strategy
     *  callers do not carry it); the pass-through defaults an absent value to
     *  `null`, which renders no claim. */
    tradesFetchedAt?: string | null;
    /** The strategy's api-key exchange (F3), never `supported_exchanges`. */
    tradeFetchVenue?: string | null;
    /** D-02: named unrecovered gaps, already validated by `readUnrecoveredGaps`. */
    unrecoveredGaps?: { from: string; to: string }[];
    /** D-16/D-17: the stored gap record was malformed; see `FactsheetPayload.unrecoveredGapsUnavailable`. */
    unrecoveredGapsUnavailable?: boolean;
    /** D-05: rebuilt-from-archive spans, already validated by `parseReconstructedRanges`. */
    reconstructedRanges?: ReconstructedRange[];
    /** F5 / IN-01: the stored record was malformed; see `FactsheetPayload.reconstructedRangesUnavailable`. */
    reconstructedRangesUnavailable?: boolean;
    trustTier: TrustTierKind | null;
    /** Origin of the daily-return series — "api" (live-ingested) or "csv"
     *  (user-uploaded). Defaults to "csv" when absent so existing callers
     *  that don't know the source are conservative. (NEW-C20-01) */
    ingestSource?: IngestSource;
    /** #597 — the strategy's asset class ('crypto' | 'traditional'), driving
     *  the annualization basis of every SINGLE-STRATEGY KPI on this factsheet
     *  (headline / rolling / bootstrap CI / comparator joint): √365 crypto,
     *  √252 traditional. Additive + optional; absent → 252 (byte-identical to
     *  the pre-#597 hardcode). */
    assetClass?: string | null;
    description?: string | null;
    subtypes?: string[];
    supportedExchanges?: string[];
    /** Phase 170.2 (SC-4, D-09) — `strategies.source`. Only `"csv"` reaches the payload. */
    source?: string | null;
    leverageRange?: string | null;
    aum?: number | null;
    maxCapacity?: number | null;
    avgDailyTurnover?: number | null;
    startDate?: string | null;
    benchmark?: string | null;
};

/**
 * Build the full FactsheetPayload from a strategy's daily-return rows.
 *
 * Behavior:
 *   1. Sort + dedupe the strategy series by date.
 *   2. Clip to the benchmark coverage window (so BTC/SPX always have data).
 *   3. Compute strategy headline metrics.
 *   4. Build a comparator block for each of BTC / SPX (and the "none" stub).
 *
 * 167.2.1-REVIEW WR-04 — NO NULL AFTER THE GATES, BY CONSTRUCTION. This
 * function holds exactly two null exits, the empty-series gate and the
 * `hasBuildableSeries` gate, and then hands a {@link BuildableSeries} to
 * `buildFromBuildableSeries`, whose declared return type is `FactsheetPayload`:
 * a new `return null` in the build body does not compile. Called with a
 * `BuildableSeries` (the overload below) this function is typed non-null, which
 * is what lets `fetchAndBuildPayload` answer a payload for every resolve that
 * succeeds. `fetch-and-build-payload.test.ts` pins that no third null exit is
 * added here (NO-NULL-AFTER-RESOLVE, source half).
 */
export function buildFactsheetPayload(
  strategy: FactsheetStrategyInput,
  dailyReturns: BuildableSeries,
  opts?: BuildFactsheetOpts,
): FactsheetPayload;
export function buildFactsheetPayload(
  strategy: FactsheetStrategyInput,
  dailyReturns: DailyReturn[],
  opts?: BuildFactsheetOpts,
): FactsheetPayload | null;
export function buildFactsheetPayload(
  strategy: FactsheetStrategyInput,
  dailyReturns: DailyReturn[],
  opts?: BuildFactsheetOpts,
): FactsheetPayload | null {
  if (!dailyReturns.length) return null;

  // The strategy series is the source of truth. A comparator is measured
  // only over the days it has real prices for (169 D-09, 169.5 D-54): an
  // uncovered or unpaired interval is null in its summary and joint metrics,
  // never a fabricated 0% day, and a window past its `through` is null. The
  // strategy panel set still renders when the strategy lies outside a
  // comparator's prices. Drop only when the raw series itself doesn't have 2
  // distinct dated observations.
  // D-04 (Phase 167.2.1): the gate is the shared predicate, so it normalizes a
  // second time; O(n log n) on a few thousand rows, accepted for one gate.
  if (!hasBuildableSeries(dailyReturns)) {
    const dedup = normalizeDailyReturns(dailyReturns);
    console.warn(
      "[buildFactsheetPayload] strategy series has fewer than 2 unique dated observations — returning null",
      {
        strategyId: strategy.id,
        rawCount: dailyReturns.length,
        sortedDedupCount: dedup.length,
        sample: dedup[0] ?? null,
      },
    );
    return null;
  }
  return buildFromBuildableSeries(strategy, dailyReturns, opts);
}

/** The seven trailing-window fields of `ComputeResult` (D-01 "window returns"). */
type WindowFields = Pick<ComputeResult, "mtd" | "ytd" | "p3m" | "p6m" | "p1y" | "p3y" | "p5y">;

/**
 * Phase 164.6.6.3.3 plan 08: the trailing windows of a Dated row, computed by the
 * engine's own `compute()` over the slice from `headlineCoversFrom` (the first
 * index whose date is on or after it), with the build's own conventions. Only the
 * windows are copied; every other field of `metrics` is returned untouched. With
 * no date (a clean row) or a date at the first observation, `metrics` is returned
 * as is. A date past the last observation covers nothing, so every window is null
 * rather than a whole-record figure under a suffix label.
 *
 * Review round 1 (WR-01, D-01, D-03): a WITHHELD row (`headlineWithheld`) has no
 * measured span, and its whole-record windows compound across the break that
 * caused the withhold, so all seven read null ("—") there too. The benchmark cells
 * beside them already read "—" (`headlineBenchSource`), so the strategy and the
 * benchmark columns follow one rule: the seven stored headline scalars and the
 * seven trailing windows are withheld together.
 *
 * Phase 252: the options-book cause (`options_cash_wallet`) withholds the windows for the same
 * reason, since they compound the same cash-wallet series. It needs no chain break, so the gate
 * reads `headlineWithheld` alone (only `applyHeadlineBasis` sets it).
 */
function withSuffixWindows<T extends WindowFields>(
  metrics: T,
  a: {
    dates: string[];
    stratRet: number[];
    periodsPerYear: number;
    isArithmetic: boolean;
    dayBasis: "calendar" | "active" | undefined;
    headlineCoversFrom: string | null | undefined;
    headlineWithheld?: boolean;
  },
): T {
  const noWindows = { mtd: null, ytd: null, p3m: null, p6m: null, p1y: null, p3y: null, p5y: null };
  if (a.headlineWithheld === true) return { ...metrics, ...noWindows };
  const from = a.headlineCoversFrom;
  if (typeof from !== "string") return metrics;
  const idx = a.dates.findIndex((d) => d >= from);
  if (idx === 0) return metrics;
  if (idx < 0) return { ...metrics, ...noWindows };
  const s = compute(a.stratRet.slice(idx), a.dates.slice(idx), 0, a.periodsPerYear, {
    cumulativeMethod: a.isArithmetic ? "arithmetic" : "geometric",
    dayBasis: a.dayBasis,
  });
  return { ...metrics, mtd: s.mtd, ytd: s.ytd, p3m: s.p3m, p6m: s.p6m, p1y: s.p1y, p3y: s.p3y, p5y: s.p5y };
}

/**
 * The build body of `buildFactsheetPayload`, past its two gates. Its return
 * type is `FactsheetPayload` on purpose (167.2.1-REVIEW WR-04): it has no null
 * exit, and the compiler refuses one.
 */
function buildFromBuildableSeries(
  strategy: FactsheetStrategyInput,
  dailyReturns: BuildableSeries,
  opts?: BuildFactsheetOpts,
): FactsheetPayload {
  const clipped = normalizeDailyReturns(dailyReturns);

  const dates = clipped.map(d => d.date);
  const stratRet = clipped.map(d => d.value);

  // #597 — annualization basis for this strategy's KPIs (√365 crypto / √252
  // traditional). One value threaded into every single-strategy KPI surface
  // below so the whole factsheet renders on ONE coherent basis.
  // An MT5 record's stored weekend marker decides the clock and the risk days instead.
  const assetPeriods = annualizationPeriods(strategy.assetClass);
  // computedMetrics feeds the cash-scalar overlay (strategyMetrics — top-level
  // cash-only; the KpiStrip's persisted-scalar path owns MTM there, Phase 102).
  // eq/dd are re-derived per basis inside deriveSeriesBundle, not carried here.
  //
  // Phase 90 (D3) — arithmetic vs geometric curve basis; threaded into
  // deriveSeriesBundle so all THREE curve fields move together per basis.
  // Arithmetic for a composite's "simple" method and, since Phase 169 review
  // round 1 (SFH H-2), a single-key `simple` returns_denominator_config.
  // Phase 169.1 (D-28, D-30): the same conventions reach compute() here and in
  // every bundle, with the day basis.
  const isArithmetic = opts?.cumulativeMethod === "arithmetic";
  const dayBasis = opts?.dayBasis;
  const composite = opts?.dataQuality?.composite === true;
  const clock = riskClock(
    assetPeriods,
    isArithmetic || dayBasis === "active" || composite ? null : opts?.weekendMarket,
  );
  const periodsPerYear = clock.periodsPerYear;
  const foldRisk = clock.foldWeekends ? { foldWeekends: true } : {};
  const keyGaps = composite ? opts?.missingSegments : undefined;
  const { eq: _eq, dd: _dd, ...computedMetrics } = compute(stratRet, dates, 0, periodsPerYear, {
    cumulativeMethod: isArithmetic ? "arithmetic" : "geometric",
    dayBasis,
    ...foldRisk,
    missingSegments: keyGaps,
  });

  // Phase 90 (D3) — cash-scalar overlay. The KpiStrip's seven headline scalars
  // read the PERSISTED `cash_settlement` basis so they agree with discovery /
  // ranking / acceptance, whatever cumulative method was persisted (geometric
  // mainline OR the Zavara "simple"/arithmetic override — Round-2 C-1). Round-2
  // H-1: the overlay is STRICT — a degenerate persisted scalar (`calmar:null` on
  // a zero-drawdown book) renders "—", not the client-geometric value it would
  // silently inherit. Since Phase 169 (D-10, SC4) the object is present on a
  // composite AND on a rankable single-key row (built from its persisted
  // top-level scalars by `readSingleKeyBasisOpts`); only where it is absent is
  // this a no-op (overlayBasisScalars returns base unchanged).
  const overlaidFigures = overlayStoredFigureDefs(
    overlayBasisScalars(computedMetrics, opts?.metricsByBasis?.cash_settlement),
    opts?.storedFigureDefs,
  );
  // Phase 236 FIG-03 (F-6, CONTEXT Q2 "Total record only", founder 2026-11-25): CVaR is null on a
  // TOTAL record with fewer than CVAR_MIN_OBS observations, and `overlaid` is where the whole-record
  // figures are final, whether CVaR came from the stored row or the computed fallback. Both the
  // strategy factsheet and the allocator-portfolio payload build through here. The count is every
  // finite observation of the whole record (`stratRet`), the count Python floors on
  // (`len(returns.dropna())` in `_historical_var_cvar`). It is NOT the stored `record_observations`,
  // which on a chain-broken row counts only the post-break headline suffix (review CR-02).
  // compute() and historicalVarCvar deliberately carry NO floor (they cannot tell a total record
  // from a window), and nothing is applied to a narrowed-range computation: a zoomed window always
  // shows CVaR. VaR is not floored.
  const overlaid =
    stratRet.length < CVAR_MIN_OBS ? { ...overlaidFigures, cvar95: NaN } : overlaidFigures;
  // Phase 164.6.6.3.3 (D-01 "window returns", D-12): on a Dated row every stored
  // headline scalar covers the post-break suffix from `headlineCoversFrom`, so the
  // trailing windows are recomputed on that same suffix. Left on the whole record
  // they would sit beside suffix figures on a different basis. Only the seven
  // window fields move; the engine's coverage rule (D-11) is unchanged, so a
  // suffix too short for a window reads null ("—"), never the whole-record value.
  // A clean row keeps its whole-record windows. A Withheld row (WR-01) has no valid
  // date and nulls all seven, as its seven stored scalars and its benchmark cells.
  const suffixStart =
    opts?.dataQuality?.twrChainBroken === true && typeof opts.dataQuality.headlineCoversFrom === "string"
      ? opts.dataQuality.headlineCoversFrom
      : undefined;
  const strategyMetrics = withSuffixWindows(overlaid, {
    dates,
    stratRet,
    periodsPerYear,
    isArithmetic,
    dayBasis,
    headlineCoversFrom: suffixStart,
    headlineWithheld: opts?.dataQuality?.headlineWithheld === true,
  });

  // Phase 169.5 (SC3, D-09, D-21): the ONE BTC input of this build. The route's
  // opt is carried verbatim (already bounded over every axis and trimmed); with no
  // opt, the bundled fixture bounded over the same axes. It feeds every alignment
  // below AND rides on the payload, so the browser re-derive uses the same closes.
  const benchmarkPrices: BenchmarkPricesOpt =
    opts?.benchmarkPrices ??
    fixtureBenchmarkPrices([
      clipped,
      opts?.mtmSeries?.dailyReturns ?? [],
      opts?.smoothedSeries?.dailyReturns ?? [],
    ]);
  const apiAl = alignComparators(dates, benchmarkPrices);
  // Phase 169.4 (D-65, D-70(1)): the event signatures read BTC with its nulls kept
  // (the unavailable alignment when BTC is unavailable), so a missing BTC day is a
  // skipped event or a dropped trace, never a 0% day.
  const btcAligned = (apiAl.btc ?? unavailableAlignment(dates.length)).returns;

  // Default to "csv" (conservative) when the caller doesn't specify — avoids
  // exposing non-derivable panels for strategies whose source isn't explicitly
  // known. The event signatures are computed + attached ONLY on the "api" arm below.
  // (NEW-C20-01)
  const ingestSource: IngestSource = strategy.ingestSource ?? "csv";

  // Phase 194 (D-15) - the ONE record every factsheet reader gates on. The
  // observation count is the STORED one or null, never this payload's own return
  // count (A-194-D15-02): every other page withholds a pre-recompute non-crypto
  // record of 60 to 89 days, so the factsheet must too. Built before the bundles so
  // all three of them (and, in the browser, every re-derive) gate on this one object.
  // 194.2 (D-02): a curve-derived series starts its record at the stored curve's first point.
  const recordStart = opts?.recordSeriesStart ?? dates[0];
  const endsRecord = figureRecord({
    seriesStart: recordStart,
    seriesEnd: dates[dates.length - 1],
    headlineSince: suffixStart,
    observations: opts?.recordObservations,
    // The minimum record length is the asset class's on every page, never the weekend marker's.
    periodsPerYear: assetPeriods,
  });
  // 194 R5 WR-03 (D-17): readability is judged over EVERY series date, not only the two ends.
  // A present but malformed interior date makes any zoom window that starts on it NaN, which the
  // gate reads as unknown and shows. Marking the total record unreadable withholds every annualised
  // figure under the one reason. 194.2 (194-MALFORMED-DATES-ABSENT, R6 WR-02): the scan covers the
  // cash, mark-to-market and smoothed axes, because every bundle gates on this one record and a
  // malformed date on the MTM or smoothed axis would otherwise still show annualised figures.
  // The MTM and smoothed axes are normalised here, once, and the bundle arms below reuse them; an
  // absent axis, or one under two points (no bundle is built from it), contributes no dates. A
  // readable record is byte-identical to `endsRecord`.
  const mtmClipped = opts?.mtmSeries ? normalizeDailyReturns(opts.mtmSeries.dailyReturns) : [];
  const smoothedClipped = opts?.smoothedSeries ? normalizeDailyReturns(opts.smoothedSeries.dailyReturns) : [];
  const mtmDates = mtmClipped.length >= 2 ? mtmClipped.map((d) => d.date) : [];
  const smoothedDates = smoothedClipped.length >= 2 ? smoothedClipped.map((d) => d.date) : [];
  // 194.2 (D-02): the record's own first date is judged too, as a fourth axis (last, so the
  // cash / mark-to-market / smoothed axis numbers keep their meaning). The inversion drops that
  // date from `dates`, so a malformed first curve point would otherwise go unnamed in the report.
  const firstBad = firstUnreadableDate(
    dates,
    mtmDates,
    smoothedDates,
    opts?.recordSeriesStart ? [opts.recordSeriesStart] : [],
  );
  // 205 D-01: the USD view's verdict is the native build's, OR'd in, never a second scan.
  const totalRecord: FigureRecord =
    firstBad || opts?.inheritedUnreadable ? { ...endsRecord, unreadable: true } : endsRecord;
  // 194 R5 SFH-M3: nothing else tells anyone an unreadable record is withholding its figures.
  // Reported here, once per build, never from a render-time gate.
  // 205 D-01: the report follows the build's OWN scan (`firstBad`, or an unreadable `headlineSince`
  // through `endsRecord`), not `totalRecord`, so an inherited verdict is reported once, by the
  // native build, and the USD build sends no second event for it. `recordSeriesStart` is the native
  // record's first date copied verbatim, so a bad one is the inherited verdict too (205 WR-01).
  if ((firstBad || endsRecord.unreadable) && opts?.reportUnreadable && !opts?.inheritedUnreadable) {
    const firstBadAxis = firstBad ? (["cash", "mark_to_market", "smoothed_mtm", "record_start"] as const)[firstBad.axis] : null;
    captureToSentry(new Error("factsheet figure record unreadable: a series date is not a date"), {
      tags: { op: "buildFactsheetPayload", reason: "figure-record-unreadable" },
      level: "error",
      extra: {
        strategyId: strategy.id,
        seriesStart: recordStart,
        seriesEnd: dates[dates.length - 1],
        headlineSince: suffixStart ?? null,
        firstBadAxis,
        firstBadDateIndex: firstBad ? firstBad.index : null,
        firstBadDate: firstBad ? firstBad.date : null,
      },
    });
  }

  // Phase 103 (MTM-04) — the cash series bundle. The comparator's volMatched rides
  // the OVERLAID strategyMetrics.ann_vol so it stays byte-identical to the persisted
  // cash overlay (SC-4). missingSegments stays the composite cash gap-spans opt.
  // correlations/correlationMatrix now come FROM this bundle (per-basis, MTM-04
  // correction) — the cash bundle reproduces the exact top-level values byte-for-byte.
  const cashBundle = deriveSeriesBundle(clipped, {
    periodsPerYear,
    isArithmetic,
    composite,
    dayBasis,
    ...foldRisk,
    markets: strategy.markets,
    strategyName: strategy.name,
    comparatorAnnVol: strategyMetrics.ann_vol,
    missingSegments: opts?.missingSegments,
    benchmarkPrices,
    // B19: a Dated row's comparators also carry the summary over the same suffix.
    headlineCoversFrom: suffixStart,
    tinyBaseDays: opts?.dataQuality?.tinyBaseDays,
    marksCoveredFrom: opts?.dataQuality?.marksCoveredFrom,
    figureRecord: totalRecord,
  });

  // Phase 103 (MTM-04) — the MTM per-basis bundle, derived by the SAME function
  // from the persisted MTM series under the SAME conventions (the persisted MTM
  // scalars were computed under one cumulative_method per strategy). Own axis (MTM
  // gaps ≠ cash gaps) + own mask from the PERSISTED Python-derived gap_spans (never
  // a client re-derivation). Additive-only: absent → the cash payload is
  // byte-identical (SC-4). segmentBoundaries (composite key handoffs) are
  // basis-invariant and stay top-level; the client view-merge inherits them.
  let seriesByBasis: FactsheetCommon["seriesByBasis"];
  if (opts?.mtmSeries) {
    if (mtmClipped.length >= 2) {
      seriesByBasis = {
        mark_to_market: deriveSeriesBundle(mtmClipped, {
          periodsPerYear,
          isArithmetic,
          composite,
          dayBasis,
          ...foldRisk,
          markets: strategy.markets,
          strategyName: strategy.name,
          // comparatorAnnVol omitted → the MTM comparator uses the MTM series'
          // own computed vol (honest MTM; no persisted cash overlay applies).
          missingSegments: deriveSegmentMarkers({ gap_spans: opts.mtmSeries.gapSpans }).missingSegments,
          benchmarkPrices,
          tinyBaseDays: opts.dataQuality?.tinyBaseDays,
          figureRecord: totalRecord,
          totalRecordSeries: true,
        }),
      };
    }
  }
  // Phase 133 (SMTM-01) — the smoothed sibling of the MTM bundle above, derived by
  // the SAME function with its OWN axis + own Python-derived coverage mask. Additive:
  // absent → seriesByBasis stays whatever the MTM arm produced (or undefined), so the
  // cash/MTM payload is byte-identical (SC-4). Spreads over any existing MTM bundle so
  // a payload can legitimately carry both mark_to_market and smoothed_mtm.
  if (opts?.smoothedSeries) {
    if (smoothedClipped.length >= 2) {
      seriesByBasis = {
        ...seriesByBasis,
        smoothed_mtm: deriveSeriesBundle(smoothedClipped, {
          periodsPerYear,
          isArithmetic,
          composite,
          dayBasis,
          ...foldRisk,
          markets: strategy.markets,
          strategyName: strategy.name,
          // comparatorAnnVol omitted → the smoothed comparator vol-matches the
          // smoothed series' own computed vol (honest; no persisted cash overlay).
          missingSegments: deriveSegmentMarkers({ gap_spans: opts.smoothedSeries.gapSpans }).missingSegments,
          benchmarkPrices,
          tinyBaseDays: opts.dataQuality?.tinyBaseDays,
          figureRecord: totalRecord,
          totalRecordSeries: true,
        }),
      };
    }
  }

  // Fields shared by both ingest arms. The discriminated FactsheetPayload (B6)
  // appends the api-only event signatures onto this for "api" strategies. The
  // series-derived fields (INCLUDING correlations/correlationMatrix — MTM-04
  // correction: the strategy leg follows the basis) come from `cashBundle`, the ONE
  // derivation cash + MTM share; only strategyMetrics stays top-level cash (the
  // KpiStrip's persisted-scalar overlay owns MTM there, Phase 102). Key ORDER is
  // preserved verbatim so cash stays byte-identical.
  const common: FactsheetCommon = {
    strategyId: strategy.id,
    strategyName: strategy.name,
    strategyTypes: strategy.types,
    markets: strategy.markets,
    computedAt: strategy.computedAt,
    analyticsUpdating: strategy.analyticsUpdating ?? false,
    tradesFetchedAt: strategy.tradesFetchedAt ?? null,
    tradeFetchVenue: strategy.tradeFetchVenue ?? null,
    unrecoveredGaps: strategy.unrecoveredGaps ?? [],
    // Present only when true, so every payload with a readable record keeps its
    // exact serialised shape (the SC-4 whole-payload byte pins).
    ...(strategy.unrecoveredGapsUnavailable ? { unrecoveredGapsUnavailable: true } : {}),
    reconstructedRanges: strategy.reconstructedRanges ?? [],
    // Same rule for the reconstructed-ranges flag.
    ...(strategy.reconstructedRangesUnavailable ? { reconstructedRangesUnavailable: true } : {}),
    trustTier: strategy.trustTier,
    description: strategy.description ?? null,
    subtypes: strategy.subtypes ?? [],
    supportedExchanges: strategy.supportedExchanges ?? [],
    leverageRange: strategy.leverageRange ?? null,
    aum: strategy.aum ?? null,
    maxCapacity: strategy.maxCapacity ?? null,
    avgDailyTurnover: strategy.avgDailyTurnover ?? null,
    startDate: strategy.startDate ?? null,
    benchmark: strategy.benchmark ?? null,
    dates: cashBundle.dates,
    strategyReturns: cashBundle.strategyReturns,
    strategyEquity: cashBundle.strategyEquity,
    strategyRollingVol: cashBundle.strategyRollingVol,
    strategyRollingSharpe: cashBundle.strategyRollingSharpe,
    strategyRollingSortino: cashBundle.strategyRollingSortino,
    rollingWindow: cashBundle.rollingWindow,
    // 194 D-14: the 1y window and series ride the payload beside the row window; `null`
    // under 365 days, so a basis view cannot inherit another basis's 1y window.
    rollingWindow1y: cashBundle.rollingWindow1y,
    strategyRollingVol1y: cashBundle.strategyRollingVol1y,
    strategyRollingSharpe1y: cashBundle.strategyRollingSharpe1y,
    strategyRollingSortino1y: cashBundle.strategyRollingSortino1y,
    rollingBetaWindow: cashBundle.rollingBetaWindow,
    strategyDrawdowns: cashBundle.strategyDrawdowns,
    strategyWorst10: cashBundle.strategyWorst10,
    strategyMetrics,
    // Phase 164.6.6.2 (D-10, UI-SPEC A7): a BTC strategy measured against BTC is a flat
    // line, so a unit pins the comparator away from BTC. "none", never silently SPX.
    activeComparator: opts?.returnsUnit ? "none" : "btc",
    comparators: cashBundle.comparators,
    styleDrift: cashBundle.styleDrift,
    streaks: cashBundle.streaks,
    calmarByYear: cashBundle.calmarByYear,
    bootstrapCI: cashBundle.bootstrapCI,
    monthlyReturns: cashBundle.monthlyReturns,
    dailyHeatmap: cashBundle.dailyHeatmap,
    correlations: cashBundle.correlations,
    correlationMatrix: cashBundle.correlationMatrix,
    stressWindows: cashBundle.stressWindows,
    quantiles: cashBundle.quantiles,
    // Phase 90 — composite marker/basis fields. Optional-absent when opts
    // omitted (undefined values are dropped from the serialized RSC blob), so
    // single-key payloads stay byte-identical.
    segmentBoundaries: opts?.segmentBoundaries,
    missingSegments: opts?.missingSegments,
    chartGaps: opts?.chartGaps,
    metricsByBasis: opts?.metricsByBasis,
    mtmGate: opts?.mtmGate,
    // Phase 133 (SMTM-01) — additive smoothed gate passthrough (undefined dropped
    // from the serialized blob when no smoothed story, so cash/MTM stays identical).
    smoothedGate: opts?.smoothedGate,
    // Phase 252 G252-MTM-PROMOTION — by spread, so an unpromoted payload has no key at all.
    ...(opts?.headlineBasis ? { headlineBasis: opts.headlineBasis } : {}),
    dataQuality: opts?.dataQuality,
    // Phase 169.1 (D-27 as amended, D-30, D-83 (b)) — the strategy's conventions,
    // for the browser re-derive arms. Emitted ONLY when non-default, by spread so
    // the key is absent (not undefined) otherwise: the read path returns a method
    // for EVERY composite ("geometric" included) and defaults the day basis to
    // "calendar", so an unconditional emit would add two keys to every geometric
    // composite payload.
    ...(opts?.cumulativeMethod === "arithmetic" ? { cumulativeMethod: "arithmetic" as const } : {}),
    // Phase 164.6.6.2 (D-08, D-09) — by spread, so a USD payload has no `returnsUnit`
    // key at all (not `undefined`) and its snapshot and cache entry are unchanged.
    ...(opts?.returnsUnit ? { returnsUnit: opts.returnsUnit } : {}),
    // Phase 170.2 (SC-4, D-09) — by spread, so a non-CSV payload has no `source`
    // key at all (not `undefined`) and its snapshot is byte-identical. The marker
    // is the STORED `strategies.source`, not `ingestSource`: that is derived from
    // `daily_returns`, which is NULL on every PROD strategy and so reads "api".
    ...(strategy.source === "csv" ? { source: "csv" as const } : {}),
    ...(opts?.dayBasis === "active" ? { dayBasis: "active" as const } : {}),
    // Phase 90.5 (LEV-01/D2) — emit the #597 annualization basis so the client
    // leverage recompute annualizes on the SAME basis the server did. Additive-
    // optional: single-key payloads carry a number here, stale caches lack it.
    periodsPerYear,
    // By spread, so a payload without the fold has no key and stays byte-identical.
    ...foldRisk,
    // Phase 103 (MTM-04) — additive per-basis bundle; undefined (dropped from the
    // serialized blob) when no persisted MTM series feeds the build (SC-4).
    seriesByBasis,
    // Phase 169.5 (SC3, D-09, D-21) — the BTC series every comparator above was
    // computed from; the browser re-derive reads it instead of the fixture.
    benchmarkPrices,
    // Phase 194 (D-15) - the record built above, before the bundles.
    figureRecord: totalRecord,
  };

  // No-invented-data contract (NEW-C20-01, RED-TEAM-M2/M3, B6): the event
  // signatures are NOT derivable from a bare daily-return series, so they are
  // computed + attached ONLY on the "api" arm. For csv strategies they are
  // absent from the returned object entirely — never serialized into the RSC
  // blob — so the discriminated union makes a csv consumer physically unable to
  // read them, and zero-population csv signatures never add payload weight.
  // Phase 210 (D-10): the api arm carries no seeded peer cohort and no canned
  // allocator blends; those were invented figures, not the strategy's own data.
  if (ingestSource === "api") {
    return {
      ...common,
      ingestSource: "api",
      eventSignatures: computeEventSignatures(stratRet, btcAligned, cashBundle.strategyEquity),
      // BTC's own equity carries its level flat across a BTC null. That level is
      // never read: computeEventSignatures drops every trace whose window reads a
      // BTC null (D-70(1)), and a kept trace's ratios multiply only non-null
      // returns, so no figure reads a missing BTC day as 0%.
      benchEventSignatures: computeEventSignatures(btcAligned, btcAligned, cumEq(btcAligned.map(r => r ?? 0))),
    };
  }

  return { ...common, ingestSource: "csv" };
}

/**
 * Phase 169.5 (D-54, D-58 amendment) — the correlation of two aligned legs over
 * the indices paired for BOTH, and how many those are. Phase 308: rho is NaN below
 * `MIN_PAIRED_OBSERVATIONS`, the floor alpha and beta already have. When a leg is per trading
 * session (`obsFrom`), the daily leg is compounded over the same session, so an observation needs
 * every day of it paired; two session legs need the same session.
 */
function pairedCorr(a: CoveredAlignment, b: CoveredAlignment): { rho: number; paired: number } {
  const obsFrom = a.obsFrom ?? b.obsFrom;
  const idx: number[] = [];
  for (let k = 0; k < a.returns.length; k++) {
    if (!a.paired[k] || !b.paired[k] || a.returns[k] == null || b.returns[k] == null) continue;
    if (obsFrom) {
      const covers = (al: CoveredAlignment) =>
        al.obsFrom ? al.obsFrom[k] === obsFrom[k] : al.paired.slice(obsFrom[k], k).every(Boolean);
      if (!covers(a) || !covers(b)) continue;
    }
    idx.push(k);
  }
  const xs = pairedLeg(a.returns, a.obsFrom ? undefined : obsFrom, idx);
  const ys = pairedLeg(b.returns, b.obsFrom ? undefined : obsFrom, idx);
  const rho = xs.length < MIN_PAIRED_OBSERVATIONS ? NaN : pearsonCorr(xs, ys);
  return { rho, paired: xs.length };
}

function pearsonCorr(a: number[], b: number[]): number {
  // The correlation is computed by `@/lib/return-stats` (Phase 166.2 D-17). An
  // undefined correlation (fewer than 2 points, or a leg whose only dispersion
  // is float residue) reads NaN, as an all-zero leg always has here (D-07).
  return pearson(a, b) ?? NaN;
}

