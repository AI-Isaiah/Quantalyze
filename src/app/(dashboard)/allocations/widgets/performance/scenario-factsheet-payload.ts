/**
 * Scenario → FactsheetPayload adapter — the single source of truth for the
 * full-resolution returns axis that lets the composer's hypothetical scenario
 * blend render through the SAME factsheet `TimeSeriesChart` + `MasterBrush`
 * engine (Phase 38, PARITY-01). The factsheet is the truth: a scenario blend is
 * "just another strategy," so we synthesize a minimal, VALID `FactsheetPayload`
 * (the `csv` arm) rather than fork or reimplement the chart engine. Synthesizing
 * keeps every factsheet file byte-identical — their tests cannot break.
 *
 * SINGLE-AXIS BY CONSTRUCTION (WR-01 fix). A valid `FactsheetPayload` has ONE
 * date axis: `dates[i] ↔ strategyReturns[i] ↔ strategyEquity[i] ↔
 * strategyDrawdowns[i] ↔ every rolling/panel array`. We therefore build the
 * WHOLE payload — chart line AND metric/panel body — off the engine's
 * full-resolution `portfolio_daily_returns` (daily RETURN form), exactly the
 * way the real `build-payload.ts` does (parity-by-construction). This mirrors
 * `build-payload.ts`: `dates = returnDates`, `strategyEquity = cumEq(rets)`,
 * `strategyDrawdowns = drawdowns(cumEq(rets))`, `strategyReturns = rets`.
 *
 * The earlier two-axis design (D-2 "Option a") sourced the chart LINE from the
 * composer's `equity_curve` wealth series — but `equity_curve` is downsampled
 * every 5 business days + 5-decimal-rounded (scenario.ts:435-447), length ≈ n/5,
 * while `portfolio_daily_returns` is full-resolution, length n. That made
 * `dates.length ≈ n/5` but `strategyReturns.length === n`: the returns/rolling
 * panels desynced ~5x against the shared `dates` axis (WR-01). D-2's premise that
 * `dates === datesR` was FALSE. A complete payload can have only ONE axis, and it
 * must be the full-res returns axis so the returns panels are honest. The line is
 * now `cumEq(rets)` — the same curve `equity_curve` downsamples, just full-res and
 * unrounded.
 *
 * Pure TS, zero dependencies, no fetch / DOM / time. Consumes the engine's
 * `portfolio_daily_returns` plus an optional benchmark, and emits the shape the
 * two charts ACTUALLY read:
 *   - dates            : the returns date axis (the canonical x-model; index =
 *                        position in `dates` for `TimeSeriesChart`,
 *                        `MasterBrush`, and the `setXRange` clamp).
 *   - strategyEquity   : cumEq(rets) — full-res cumulative wealth (base 1.0),
 *                        index-aligned over `dates`. The accent strategy line AND
 *                        the MasterBrush sparkline.
 *   - strategyDrawdowns: drawdowns(cumEq(rets)) — the underwater config's series
 *                        (shared factsheet helpers; identical peak-anchoring).
 *   - comparators.btc.cumulative : benchmark index-aligned over `dates`
 *                        (missing day → null, dropped by TimeSeriesChart's path
 *                        builder), and `cumVsBench`, the ratio of the two curves;
 *                        every other comparator field is null.
 *   - activeComparator : "btc" when a benchmark is present, else "none".
 *
 * Convention pins (LOCKED — see scenario-factsheet-payload.test.ts):
 *   - ONE canonical `dates[]` axis = the returns dates; the benchmark is
 *     projected onto it via a date→value Map (mirrors EquityChart.tsx:593-595).
 *   - Color/width is NEVER inlined here: this module emits a pure data payload;
 *     the mounted FactsheetBody (chart-configs.ts `resolveSeries`) owns the
 *     scenario→accent / benchmark→muted contract. No `stroke`/`color:` here.
 *   - ONE degenerate gate governs everything: when `portfolioDaily` is degenerate
 *     (empty / ANY non-finite return / < 2 dated points) the WHOLE payload is
 *     safe-empty (dates [], equity [], drawdowns [], all panels empty, comparator
 *     null) and NEVER throws — no NaN/Inf reaches the chart arrays. Its scalar
 *     statistics are NaN (D7), which every renderer formats as "—".
 *   - The `csv` arm is correct by construction: a hypothetical scenario
 *     physically cannot carry peer-rank / portfolio panels (no-invented-data).
 *
 * PHASE 213 DECISION (d), SC-4 — the pending hold (`basisPending`).
 * While any blend leg's asset-class probe is open, `periodsPerYear` is the INTERIM
 * basis (the nullish => 365 rule), and a number computed on it would flip when the
 * leg settles (traditional => 252). `basisPending: true` replaces ONLY the
 * basis-dependent slots below, after the normal computation, with a form the real
 * `FactsheetBody` renders SILENTLY (a dash, or nothing), never an empty or
 * unavailable reason. Default false: the build is deep-equal to today's, so every
 * other caller (the src/app/factsheet/[id]/v2 fixtures included) is unaffected.
 *
 * SLOT MAP (measured by reading `compute.ts`, `rolling.ts`, `bootstrap.ts` and the
 * renderers, and by diffing a 252 build against a 365 build of the same series):
 *
 *   field                              pending form                      prints a caption?
 *   strategyMetrics.ann_vol/sharpe/    NaN                               no: every renderer
 *     sortino                                                              formats NaN as "—" (D7)
 *   strategyMetrics.cagr, .calmar      NaN only when the 365 and 252     no (same NaN dash).
 *                                      gate verdicts of this record      Invariant under the
 *                                      differ, else untouched            default conventions;
 *                                                                        see CAGR RULE below
 *   figureRecord                       omitted: the gate's "null" state  no: "figures show, no
 *                                      (MetricsColumn / BatchDPanels)     note"
 *   strategyRolling{Vol,Sharpe,        []                                no: nothing is drawn
 *     Sortino} (row window)
 *   strategyRolling{Vol,Sharpe,        null (with rollingWindow1y null)  no: the 1y panel and the
 *     Sortino}1y                                                          window choice are not mounted
 *   rollingWindow.annualization        omitted (window and label kept)   no: absent verdict is
 *                                                                        "figures as carried, no
 *                                                                        note"; emptyBlendRollingWindow()
 *                                                                        withheld/record WOULD print a
 *                                                                        cause, so it is not used
 *   bootstrapCI.sharpe / .sortino      NaN point and interval, empty     no: BootHist reads "—"
 *                                      histogram, n_valid omitted         with no note. n_valid 0 or
 *                                                                        emptyBootstrapCI() (n 0) WOULD
 *                                                                        print "no resample has a
 *                                                                        Sharpe" / "drawn from 0
 *                                                                        observations", so neither is used
 *   bootstrapCI.max_dd, n_resamples,   untouched (basis-invariant)       n/a
 *     block_len, n
 *   scenarioPeer, scenarioOwnBookDelta omitted: both panels print a            no: absent carve-out is the
 *     (carve-outs, not metrics)         "sample/{N} basis" caption, and with   existing "silently absent"
 *                                       no figureRecord that N reads the       path (the panels return
 *                                       interim 365 (BatchDPanels)             null); they reappear on settle
 *   everything else (equity, drawdowns, returns, heatmaps, streaks, quantiles,
 *   rollingBetaWindow, calmarByYear, the other scalar metrics)            untouched
 *
 * CAGR RULE (UI-SPEC 4.3, founder review item 6): `compute()` moves CAGR and Calmar
 * with `periodsPerYear` only under arithmetic conventions, which this builder never
 * passes, so they are basis-invariant here. The rail would still show or withhold
 * them by the gate's verdict, and that verdict reads the record at the basis. So
 * they are held only when the gate verdict for this blend record at 365 differs
 * from the one at 252 (a record the two clocks disagree on, e.g. 70 days: 252
 * clears on observations, 365 needs a 90-day span). This preview is the only
 * composer surface that paints a blend CAGR, so the rule lives here alone.
 *
 * ZOOMED RANGE (CR-01): the held payload still carries the interim `periodsPerYear`
 * (omitting it would print the window's "needs an annualization basis" reason, which
 * is worse), and `windowView` re-derives over any zoomed range on it. So the payload
 * also carries `basisPending: true`, and `windowView` blanks the same annualized-risk
 * slots (Ann. vol, Sharpe, Sortino, bootstrap Sharpe and Sortino) over the slice,
 * whatever gesture set the range: a persisted range, the period control or the brush.
 */
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import { compute, worstDrawdowns } from "@/lib/factsheet/compute";
import {
  rollingVol,
  rollingSharpe,
  rollingSortino,
  rollingCalendarStats,
  pickRollingWindow,
  ROLL_WINDOW_90D,
  ROLL_WINDOW_30D,
  ROLL_WINDOW_1Y_DAYS,
} from "@/lib/factsheet/rolling";
import { CVAR_MIN_OBS } from "@/lib/figure-conventions";
import { foldWeekends } from "@/lib/weekend-market";
import { coveredDays, figureRecord, firstUnreadableDate, gateAnnualized, gateRollingWindow } from "@/lib/figure-gate";
import type { FigureRecord } from "@/lib/figure-gate";
import { streakLengths, streakHistogram } from "@/lib/factsheet/streak";
import { calmarByYear } from "@/lib/factsheet/calmar-by-year";
import { bootstrapCI } from "@/lib/factsheet/bootstrap";
import { monthlyReturnsMatrix, dailyReturnsByYear } from "@/lib/factsheet/period-buckets";
import { computeStressWindows } from "@/lib/factsheet/stress-windows";
import { quantileSummary } from "@/lib/factsheet/quantiles";
import type {
  ComparatorBlock,
  ComputeSummary,
  FactsheetCsvPayload,
  OwnBookDeltaPayload,
  PeerPercentilePayload,
  RollWindowPick,
  ScenarioMandatePayload,
} from "@/lib/factsheet/types";

/** Default x-model legend label for the scenario blend (the strategy line). */
const SCENARIO_NAME = "Scenario";
/** Stable scenario-scoped synthetic id (Plan 02 reads this for the storage key). */
const DEFAULT_SCENARIO_ID = "scenario";

export interface ScenarioFactsheetPayloadArgs {
  /**
   * The engine's `portfolio_daily_returns` — daily RETURN form (decimal, e.g.
   * 0.012), the input `compute()` consumes. The SINGLE source for the entire
   * payload (WR-01): the `dates` axis, the chart line (`strategyEquity =
   * cumEq(rets)`, `strategyDrawdowns = drawdowns(cumEq(rets))`), the full scalar
   * metric set, AND every panel array — all index-aligned on this one axis
   * (parity-by-construction with `build-payload.ts`). Empty/absent → safe-empty
   * payload (the engine already pre-collapses to [] below n<10).
   */
  portfolioDaily?: DailyPoint[];
  /** Optional benchmark overlay (cumulative wealth form), date-keyed. */
  benchmark?: DailyPoint[] | null;
  /** Scenario-scoped synthetic strategy id (storage-key scoping). */
  strategyId?: string;
  /**
   * Phase 42 (PEER-01, ADR-0025) — the blend's peer rank vs the REAL verified
   * universe, on the cohort's sample/252 basis. Additive + optional: every
   * existing call site omits it, so the returned csv payload stays
   * byte-identical (the key is OMITTED, not set to undefined, when absent —
   * see the conditional spread in the return below). The carve-out NEVER flips
   * `ingestSource` — the three genuinely-synthetic api panels stay absent.
   */
  scenarioPeer?: PeerPercentilePayload;
  /**
   * Phase 42 (PEER-04, ADR-0025) — per-constituent mandate chips for the blend.
   * Additive + optional: every existing call site omits it, so the returned csv
   * payload stays byte-identical (the key is OMITTED, not set to undefined).
   * Blend-only — never flips `ingestSource`.
   */
  scenarioMandate?: ScenarioMandatePayload;
  /**
   * Phase 42 (PEER-05, ADR-0025) — the blend-vs-live-book signed delta on the
   * sample/252 basis. Additive + optional + silently absent without a live book.
   */
  scenarioOwnBookDelta?: OwnBookDeltaPayload;
  /**
   * Phase 84 (#597 part 2) — the blend annualization basis from
   * `blendPeriodsPerYear` (√365 if any constituent leg is crypto, else √252).
   * Additive + optional: 252 default keeps every existing call site
   * byte-identical (the whole payload deep-equals the pre-#597 output). Threaded
   * to compute() + the three rolling panels + bootstrapCI — mirroring
   * build-payload.ts's single-strategy threading. RISK metrics ride
   * √periodsPerYear; compute()'s CAGR rides the calendar clock and is invariant.
   */
  periodsPerYear?: number;
  /** What the blend's record length is judged on (`blendRecordPeriods`); omitted, `periodsPerYear`. */
  recordPeriodsPerYear?: number;
  /**
   * The engine's `folds_weekends`: the annualized-risk figures count a weekend return on the next
   * weekday, as the engine's own do. Omitted or false, the payload deep-equals today's.
   */
  foldsWeekends?: boolean;
  /**
   * Phase 213 decision (d), SC-4: true while any blend leg's asset-class probe is
   * open, so `periodsPerYear` is the interim basis. Holds every basis-dependent
   * slot silently (see the slot map in the module docblock). Optional, default
   * false: the payload then deep-equals today's for the same input.
   */
  basisPending?: boolean;
}

/**
 * The scalar metrics of a blend with no usable observations. The composer's
 * FactsheetBody renders these in its KPI strip and MetricsColumn, so a statistic
 * over zero observations is NaN, never 0 (founder decision D7, "Show —
 * everywhere"): every renderer formats NaN, and the JSON `null` it becomes, as
 * "—", matching the composer's own KpiStrip for the same blend. Only the counts
 * and spans stay 0 (`n`, `years`, `longest_dd`): zero observations, zero years
 * observed and zero drawdown days are measured facts, not statistics.
 */
function emptyComputeSummary(): ComputeSummary {
  return {
    n: 0,
    start: "",
    end: "",
    years: 0,
    cum_ret: NaN,
    cagr: NaN,
    ann_vol: NaN,
    sharpe: NaN,
    sortino: NaN,
    calmar: NaN,
    max_dd: NaN,
    longest_dd: 0,
    skew: NaN,
    kurt: NaN,
    mtd: NaN,
    ytd: NaN,
    p3m: NaN,
    // Phase 169 review round 1 (IN-03 / SFH L-1): a zero-observation blend is
    // shorter than every record-length window, so D-57 omits all four rows.
    // null, not NaN: NaN passes the renderer's `!= null` gate and drew
    // "6 Month —" / "1 Year —" beside hidden 3 Year / 5 Year rows. MTD, YTD and
    // 3M stay NaN (em-dash rows): YTD is a calendar window (D-11) and MTD / 3M
    // rows are always shown.
    p6m: null,
    p1y: null,
    p3y: null,
    p5y: null,
    best_day: NaN,
    worst_day: NaN,
    best_week: NaN,
    worst_week: NaN,
    best_month: NaN,
    worst_month: NaN,
    best_quarter: NaN,
    worst_quarter: NaN,
    best_year: NaN,
    worst_year: NaN,
    win_rate: NaN,
    avg_win: NaN,
    avg_loss: NaN,
    profit_factor: NaN,
    var95: NaN,
    cvar95: NaN,
    recovery_factor: null,
    pain_index: NaN,
    ulcer_index: NaN,
    tail_ratio: null,
    omega_ratio: null,
    common_sense_ratio: null,
    yearly: {},
  };
}

/** An inert comparator block — every series field null. The benchmark (when
 *  present) is injected into `comparators.btc.cumulative` by the builder. */
function inertComparatorBlock(name: string, shortName: string): ComparatorBlock {
  return {
    name,
    shortName,
    summary: null,
    joint: null,
    cumulative: null,
    cumVsBench: null,
    dailyReturns: null,
    rollingVol: null,
    rollingSharpe: null,
    rollingSortino: null,
    volMatched: null,
    volMatchedLabel: null,
    rollingBeta: null,
  };
}

/** Rolling configs are not mounted in the composer; `enough:false` is the
 *  "Not enough data" default the cumulative/underwater configs never read. */
function notEnoughWindow(): RollWindowPick {
  return { window: 0, label: "", enough: false };
}

/**
 * 194 D-11 / D-15 (2026-11-07): the empty blend's rolling window. There is no record to
 * gate and no window to draw, so the verdict is withheld with cause `record` (days 0),
 * the same shape every builder gives a window it cannot draw.
 */
function emptyBlendRollingWindow(): RollWindowPick {
  return { ...notEnoughWindow(), annualization: { state: "withheld", days: 0, cause: "record" } };
}

/** Safe-empty streaks block — the degenerate-path default (no win/loss runs). */
function emptyStreaks(): FactsheetCsvPayload["streaks"] {
  return {
    winsByLength: [],
    lossesByLength: [],
    totalWins: 0,
    totalLosses: 0,
    longestWin: 0,
    longestLoss: 0,
    maxLen: 0,
  };
}

/**
 * Safe-empty bootstrap-CI block: no resamples, so every point and CI bound is
 * NaN ("—" under D7, never "0.00"), over empty histograms.
 */
function emptyBootstrapCI(): FactsheetCsvPayload["bootstrapCI"] {
  return {
    sharpe: { point: NaN, lo: NaN, hi: NaN, hist: { lo: 0, hi: 0, bins: [] } },
    sortino: { point: NaN, lo: NaN, hi: NaN, hist: { lo: 0, hi: 0, bins: [] } },
    max_dd: { point: NaN, lo: NaN, hi: NaN, hist: { lo: 0, hi: 0, bins: [] } },
    n_resamples: 0,
    block_len: 0,
    // Phase 103 (MTM-04, Finding #6): degenerate-path default — zero
    // observations backing the (empty) resample block.
    n: 0,
  };
}

/** Safe-empty stress-window block — no windows, empty benchName. */
function emptyStressWindows(): FactsheetCsvPayload["stressWindows"] {
  return {
    windows: [],
    benchName: "",
    totalCatalogued: 0,
    droppedOutOfRange: 0,
    droppedPartial: 0,
  };
}

/**
 * Safe-empty quantile summary — every percentile NaN, rendered "—", never 0 (mirrors
 * `emptyBootstrapCI`). A zero here would draw a quantile box from eight invented
 * values (Phase 164.6.6.3.3 D-10).
 */
function emptyQuantiles(): FactsheetCsvPayload["quantiles"] {
  return { p05: NaN, p25: NaN, p50: NaN, p75: NaN, p95: NaN, min: NaN, max: NaN, mean: NaN };
}

/**
 * The ENTIRE returns-derived payload body, synthesized from the blend's
 * `portfolio_daily_returns` (daily RETURN form) on ONE full-resolution axis
 * (WR-01) via the population-convention `compute.ts`/`rolling.ts` helper family —
 * mirroring `build-payload.ts`'s csv-arm assembly field-for-field (PAYLOAD-01/02/
 * 03/04). This covers BOTH the chart line (`dates`, `strategyEquity = cumEq(rets)`,
 * `strategyDrawdowns = drawdowns(cumEq(rets))`) AND the full scalar metric set +
 * every panel array — all index-aligned on the single returns axis so
 * `dates[i] ↔ strategyReturns[i] ↔ strategyEquity[i] ↔ …` holds by construction.
 *
 * Returns the safe-empty defaults when `portfolioDaily` is degenerate (empty /
 * any non-finite return / < 2 dated points) WITHOUT calling `compute()` (which
 * throws on empty). No NaN/Inf reaches a chart array, and no fabricated zero is
 * presented as a real metric (PAYLOAD-05): a statistic over no observations is
 * NaN, rendered "—" (D7). `strategyMetrics.n` flows from `rets.length` (the true
 * overlapping-observation count), driving the unchanged n<252 caveat.
 */
type ReturnsBody = {
  dates: FactsheetCsvPayload["dates"];
  strategyEquity: FactsheetCsvPayload["strategyEquity"];
  strategyDrawdowns: FactsheetCsvPayload["strategyDrawdowns"];
  strategyReturns: FactsheetCsvPayload["strategyReturns"];
  strategyRollingVol: FactsheetCsvPayload["strategyRollingVol"];
  strategyRollingSharpe: FactsheetCsvPayload["strategyRollingSharpe"];
  strategyRollingSortino: FactsheetCsvPayload["strategyRollingSortino"];
  rollingWindow: FactsheetCsvPayload["rollingWindow"];
  /** 194 D-14: the 365-calendar-day window beside `rollingWindow`; the four keys are `null` under 365 days. */
  rollingWindow1y: RollWindowPick | null;
  strategyRollingVol1y: Array<number | null> | null;
  strategyRollingSharpe1y: Array<number | null> | null;
  strategyRollingSortino1y: Array<number | null> | null;
  rollingBetaWindow: FactsheetCsvPayload["rollingBetaWindow"];
  /** 194 D-15: the blend's TOTAL record (its overlap count); `null` for the empty blend. */
  figureRecord: FigureRecord | null;
  strategyWorst10: FactsheetCsvPayload["strategyWorst10"];
  strategyMetrics: ComputeSummary;
  streaks: FactsheetCsvPayload["streaks"];
  calmarByYear: FactsheetCsvPayload["calmarByYear"];
  bootstrapCI: FactsheetCsvPayload["bootstrapCI"];
  monthlyReturns: FactsheetCsvPayload["monthlyReturns"];
  dailyHeatmap: FactsheetCsvPayload["dailyHeatmap"];
  stressWindows: FactsheetCsvPayload["stressWindows"];
  quantiles: FactsheetCsvPayload["quantiles"];
};

/** The blend's TOTAL record as the gate would see it at a given basis (decision (d), CAGR rule). */
function basisRecord(datesR: string[], observations: number, periodsPerYear: number): FigureRecord {
  return figureRecord({
    seriesStart: datesR[0],
    seriesEnd: datesR[datesR.length - 1],
    observations,
    periodsPerYear,
  });
}

function buildReturnsBody(
  portfolioDaily: DailyPoint[],
  periodsPerYear: number,
  basisPending = false,
  recordPeriodsPerYear = periodsPerYear,
  /** The blend's own record, when `portfolioDaily` is its folded risk series. */
  totalRecord?: FigureRecord | null,
): ReturnsBody {
  const rets = portfolioDaily.map((p) => p.value);
  const datesR = portfolioDaily.map((p) => p.date);

  // Returns-degenerate gate — evaluated BEFORE any compute() call (compute()
  // throws on empty). Empty / any non-finite return / a single dated point all
  // collapse to the safe-empty body (PAYLOAD-05). The frozen engine already
  // pre-collapses to [] below n<10, so realistically this sees [] or n>=10.
  const degenerate =
    portfolioDaily.length === 0 ||
    rets.some((v) => !Number.isFinite(v)) ||
    datesR.length < 2;

  if (degenerate) {
    return {
      dates: [],
      strategyEquity: [],
      strategyDrawdowns: [],
      strategyReturns: [],
      strategyRollingVol: [],
      strategyRollingSharpe: [],
      strategyRollingSortino: [],
      rollingWindow: emptyBlendRollingWindow(),
      rollingWindow1y: null,
      strategyRollingVol1y: null,
      strategyRollingSharpe1y: null,
      strategyRollingSortino1y: null,
      rollingBetaWindow: notEnoughWindow(),
      figureRecord: null,
      strategyWorst10: [],
      strategyMetrics: emptyComputeSummary(),
      streaks: emptyStreaks(),
      calmarByYear: [],
      bootstrapCI: emptyBootstrapCI(),
      monthlyReturns: [],
      dailyHeatmap: [],
      stressWindows: emptyStressWindows(),
      quantiles: emptyQuantiles(),
    };
  }

  // Populated path — mirror build-payload.ts:123-231 (csv arm), population
  // convention (periodsPerYear vol/Sharpe — 252 default / 365 crypto blend per
  // #597 part 2 — and whole-day over 365 calendar CAGR). compute() sets n = rets.length →
  // PAYLOAD-04 automatic. The chart LINE is now full-res too (WR-01): the equity
  // line is `cumEq(rets)` — the same curve `equity_curve` downsamples, just
  // full-res/unrounded — and the underwater line is `drawdowns(cumEq(rets))`.
  const rollWindow = pickRollingWindow(rets.length);
  const rollBetaWindow = pickRollingWindow(rets.length, [
    { window: ROLL_WINDOW_90D, label: "90d" },
    { window: ROLL_WINDOW_30D, label: "30d" },
  ]);
  // The chart line is full-res (WR-01): `strategyEquity = cumEq(rets)` (the same
  // curve `equity_curve` downsamples, just full-res/unrounded), and the
  // underwater line = `drawdowns(cumEq(rets))`. compute() already builds exactly
  // those (`eq = cumEq(rets)`, `dd = drawdowns(eq)`, compute.ts:21-22), so we
  // reuse its `eq`/`dd` directly (no redundant second pass) — strategyDrawdowns
  // and the Worst-10 table (also off `dd`) are the SAME series by construction.
  const { eq, dd, ...computed } = compute(rets, datesR, 0, periodsPerYear);
  // Phase 236 FIG-03 (A6, CONTEXT Q2, review CR-04): the blend's CVaR is null below CVAR_MIN_OBS on
  // its whole common series, which is this payload's total record. compute() carries no floor. A
  // zoomed window never reaches here: `windowView` re-derives it through `deriveSeriesBundle`.
  const strategyMetrics = rets.length < CVAR_MIN_OBS ? { ...computed, cvar95: NaN } : computed;

  // 194 D-15 (2026-11-07): the blend's TOTAL record, built once from the dates the rolling
  // series run over, their count (the blend's overlap, not a stored count) and the
  // `periodsPerYear` this builder receives (the composer's `blendPeriodsPerYear` of the
  // legs: a blend with one crypto leg is crypto; never re-derived here).
  const endsRecord = figureRecord({
    seriesStart: datesR[0],
    seriesEnd: datesR[datesR.length - 1],
    observations: rets.length,
    periodsPerYear: recordPeriodsPerYear,
  });
  // 194.2 (194-SCENARIO-INTERIOR-DATES): the blend's dates are judged on EVERY date, the check the
  // factsheet builder's cash axis uses, not only the two ends. A malformed interior date makes a
  // zoom window that starts on it NaN, which the gate reads as unknown and shows. No Sentry report
  // here: this runs in the browser re-derive on every mount (194 R6 WR-01).
  const record: FigureRecord =
    totalRecord ?? (firstUnreadableDate(datesR) ? { ...endsRecord, unreadable: true } : endsRecord);
  // D-11 / D-15: the verdict rides the window it describes, beside the same pick.
  const rollingPick: RollWindowPick = {
    ...rollWindow,
    annualization: gateRollingWindow(record, datesR, { rows: rollWindow.window }, rollWindow.enough),
  };
  // D-14 (additive): from 365 calendar days the 1y window is ALSO carried, beside the row
  // window and never in its place; under 365 days the four keys are `null`, so every
  // payload has one shape (the factsheet builder's rule, and the parity guard's).
  let rolling1y: {
    window: RollWindowPick | null;
    vol: Array<number | null> | null;
    sharpe: Array<number | null> | null;
    sortino: Array<number | null> | null;
  } = { window: null, vol: null, sharpe: null, sortino: null };
  if (coveredDays(datesR[0], datesR[datesR.length - 1]) >= ROLL_WINDOW_1Y_DAYS) {
    const cal = rollingCalendarStats(rets, datesR, ROLL_WINDOW_1Y_DAYS, periodsPerYear);
    const first = datesR.findIndex((d) => coveredDays(datesR[0], d) >= ROLL_WINDOW_1Y_DAYS);
    rolling1y = {
      window: {
        window: first + 1,
        label: "1y",
        enough: true,
        calendarDays: ROLL_WINDOW_1Y_DAYS,
        annualization: gateRollingWindow(record, datesR, { calendarDays: ROLL_WINDOW_1Y_DAYS }, true),
      },
      vol: cal.vol,
      sharpe: cal.sharpe,
      sortino: cal.sortino,
    };
  }
  const { wins, losses } = streakLengths(rets);
  const MAX_LEN = 14;

  // Phase 213 decision (d): while a leg's probe is open the interim basis is live, so
  // the basis-dependent slots take the silent forms in the module docblock's slot map.
  // `held` is false on every default call, which leaves each field exactly as built.
  const held = basisPending;
  const bootstrap = bootstrapCI(rets, 2000, 5, 42, periodsPerYear);
  const emptyRatioCI = { point: NaN, lo: NaN, hi: NaN, hist: { lo: 0, hi: 0, bins: [] as number[] } };
  const clearsAtBothBases =
    gateAnnualized(basisRecord(datesR, rets.length, 365)) === gateAnnualized(basisRecord(datesR, rets.length, 252));
  const heldMetrics: ComputeSummary = {
    ...strategyMetrics,
    ann_vol: NaN,
    sharpe: NaN,
    sortino: NaN,
    ...(clearsAtBothBases ? {} : { cagr: NaN, calmar: NaN }),
  };
  const { annualization: _verdict, ...pickWithoutVerdict } = rollingPick;

  return {
    dates: datesR,
    strategyEquity: eq,
    strategyDrawdowns: dd,
    strategyReturns: rets,
    strategyRollingVol: held ? [] : rollingVol(rets, rollWindow.window, periodsPerYear),
    strategyRollingSharpe: held ? [] : rollingSharpe(rets, rollWindow.window, periodsPerYear),
    strategyRollingSortino: held ? [] : rollingSortino(rets, rollWindow.window, periodsPerYear),
    rollingWindow: held ? pickWithoutVerdict : rollingPick,
    rollingWindow1y: held ? null : rolling1y.window,
    strategyRollingVol1y: held ? null : rolling1y.vol,
    strategyRollingSharpe1y: held ? null : rolling1y.sharpe,
    strategyRollingSortino1y: held ? null : rolling1y.sortino,
    rollingBetaWindow: rollBetaWindow,
    // Held: no record, the gate's "null" state (figures show, no note).
    figureRecord: held ? null : record,
    strategyWorst10: worstDrawdowns(dd, 10),
    strategyMetrics: held ? heldMetrics : strategyMetrics,
    streaks: {
      winsByLength: streakHistogram(wins, MAX_LEN),
      lossesByLength: streakHistogram(losses, MAX_LEN),
      totalWins: wins.length,
      totalLosses: losses.length,
      longestWin: wins.length > 0 ? Math.max(...wins) : 0,
      longestLoss: losses.length > 0 ? Math.max(...losses) : 0,
      maxLen: MAX_LEN,
    },
    calmarByYear: calmarByYear(rets, datesR),
    // periodsPerYear at build-payload.ts:237's positional slot; the 2000/5/42
    // resample/block/seed defaults are unchanged (byte-identical at 252).
    bootstrapCI: held
      ? { ...bootstrap, sharpe: { ...emptyRatioCI, hist: { ...emptyRatioCI.hist } }, sortino: { ...emptyRatioCI, hist: { ...emptyRatioCI.hist } } }
      : bootstrap,
    monthlyReturns: monthlyReturnsMatrix(rets, datesR),
    dailyHeatmap: dailyReturnsByYear(rets, datesR),
    // D-4 / Pitfall 5: the blend has no separate benchmark daily series, so pass
    // the strat's own returns as benchRet + an empty benchName (honest — the
    // window's bench column mirrors the strategy). markets=[] → full catalogue.
    // 205 WR-02: follows the blend's own record verdict, as `deriveSeriesBundle` does. `record` is
    // judged on EVERY date (a non-ISO first date included), so it also keeps `computeStressWindows`
    // from throwing on one.
    stressWindows: record.unreadable
      ? { windows: [], benchName: "", totalCatalogued: 0, droppedOutOfRange: 0, droppedPartial: 0, unreadable: true }
      : computeStressWindows(datesR, rets, rets, "", []),
    quantiles: quantileSummary(rets),
  };
}

/**
 * `body` with its annualized-risk slots taken from the weekday-only series (`foldWeekends`): the
 * scalars, the rolling series and the ratio bootstraps. Every level, return, drawdown and
 * distribution slot stays the blend's own. The axis keeps its weekend dates, where a rolling
 * series holds the last weekday's window (the factsheet builder's rule, `foldedRiskBundle`).
 */
function withFoldedRisk(
  body: ReturnsBody,
  portfolioDaily: DailyPoint[],
  periodsPerYear: number,
  basisPending: boolean,
): ReturnsBody {
  const folded = foldWeekends(portfolioDaily);
  const risk = buildReturnsBody(folded, periodsPerYear, basisPending, undefined, body.figureRecord);
  let last = -1;
  const at = body.dates.map((d) => (folded[last + 1]?.date === d ? ++last : last));
  const onAxis = (xs: Array<number | null>) => (xs.length === 0 ? xs : at.map((i) => xs[i] ?? null));
  const onAxisOrNull = (xs: Array<number | null> | null) => (xs === null ? null : onAxis(xs));
  const w1y = risk.rollingWindow1y;
  return {
    ...body,
    strategyMetrics: {
      ...body.strategyMetrics,
      ann_vol: risk.strategyMetrics.ann_vol,
      sharpe: risk.strategyMetrics.sharpe,
      sortino: risk.strategyMetrics.sortino,
    },
    strategyRollingVol: onAxis(risk.strategyRollingVol),
    strategyRollingSharpe: onAxis(risk.strategyRollingSharpe),
    strategyRollingSortino: onAxis(risk.strategyRollingSortino),
    rollingWindow: risk.rollingWindow,
    // `window` is an index into the axis plus one, so it moves with the axis.
    rollingWindow1y: w1y && { ...w1y, window: body.dates.indexOf(folded[w1y.window - 1].date) + 1 },
    strategyRollingVol1y: onAxisOrNull(risk.strategyRollingVol1y),
    strategyRollingSharpe1y: onAxisOrNull(risk.strategyRollingSharpe1y),
    strategyRollingSortino1y: onAxisOrNull(risk.strategyRollingSortino1y),
    rollingBetaWindow: risk.rollingBetaWindow,
    bootstrapCI: { ...risk.bootstrapCI, max_dd: body.bootstrapCI.max_dd },
  };
}

/**
 * Build a COMPLETE, valid `FactsheetPayload` (csv arm) from the engine's
 * daily-RETURN series + an optional benchmark — on ONE full-resolution axis.
 *
 * SINGLE-AXIS (WR-01). The whole payload is synthesized from `portfolioDaily`
 * (daily RETURN form) via `buildReturnsBody`: the `dates` axis, the chart LINE
 * (`strategyEquity = cumEq(rets)`, `strategyDrawdowns = drawdowns(cumEq(rets))`),
 * the full scalar metric set, and every panel array — all index-aligned so
 * `dates[i] ↔ strategyReturns[i] ↔ strategyEquity[i] ↔ …` holds by construction
 * (parity with `build-payload.ts`). The blend never hits the Python compute.
 *
 * ONE degenerate gate: a poisoned/empty/sub-2-date RETURNS series collapses the
 * ENTIRE payload to safe-empty (dates [], equity [], drawdowns [], all panels
 * empty, comparator null) BEFORE any compute() call. No NaN/Inf in any chart
 * array; the scalar statistics are NaN ("—" under D7).
 */
export function buildScenarioFactsheetPayload(
  args: ScenarioFactsheetPayloadArgs,
): FactsheetCsvPayload {
  const {
    benchmark,
    portfolioDaily,
    strategyId,
    scenarioPeer,
    scenarioMandate,
    scenarioOwnBookDelta,
    periodsPerYear = 252,
    recordPeriodsPerYear,
    foldsWeekends = false,
    basisPending = false,
  } = args;
  const id = strategyId ?? DEFAULT_SCENARIO_ID;

  // The single returns-derived body — chart line + scalars + panel arrays, all
  // on one full-res axis. Self-guards its returns-degenerate gate before any
  // compute() call (PAYLOAD-01..05, WR-01). Degenerate → every field safe-empty.
  const daily = portfolioDaily ?? [];
  const calendarBody = buildReturnsBody(daily, periodsPerYear, basisPending, recordPeriodsPerYear);
  const body =
    foldsWeekends && calendarBody.dates.length > 0
      ? withFoldedRisk(calendarBody, daily, periodsPerYear, basisPending)
      : calendarBody;
  const { dates, strategyEquity, strategyDrawdowns } = body;
  const degenerate = dates.length === 0;

  // Benchmark → comparators.btc.cumulative, index-aligned over the returns axis
  // `dates`. Missing day → null (dropped by TimeSeriesChart's buildPath /
  // Y-domain scan, both of which `continue` on `v == null`). Mirrors the
  // existing benchmark date→value map at EquityChart.tsx:593-595. `ComparatorBlock.
  // cumulative` is typed `number[] | null` because the factsheet pre-aligns the
  // benchmark to a DENSE series upstream (comparator-block.ts:61); the composer's
  // benchmark is genuinely sparse against the returns axis, so we assign through
  // the runtime-tolerated nullable shape at this one boundary.
  const hasBenchmark = !degenerate && !!benchmark && benchmark.length > 0;
  let benchAligned: (number | null)[] | null = null;
  if (hasBenchmark) {
    const byDate = new Map<string, number>();
    for (const p of benchmark!) {
      if (Number.isFinite(p.value)) byDate.set(p.date, p.value);
    }
    benchAligned = dates.map((d) => byDate.get(d) ?? null);
  }

  const btc = inertComparatorBlock("BTC", "BTC");
  btc.cumulative = benchAligned as ComparatorBlock["cumulative"];
  // Phase 315: strategy ÷ BTC, both from 1.0, null on a day without a close.
  btc.cumVsBench =
    benchAligned?.map((b, i) => (b != null && b !== 0 ? strategyEquity[i] / b : null)) ?? null;

  return {
    ingestSource: "csv",
    // PEER-01 (ADR-0025): conditionally spread scenarioPeer so the key is
    // OMITTED (not undefined) when the arg is absent — every existing call site
    // produces a byte-identical payload, and the type-field invariant holds
    // (scenarioPeer is a csv-only additive field; the three synthetic api
    // panels stay structurally absent).
    // Phase 213 decision (d): while pending both carve-outs below are left off. The peer
    // panel and the own-book panel each print "sample/{N} basis", and with `figureRecord`
    // held back N would read the interim 365 and then flip to 252. An absent carve-out is
    // the panels' existing silent path.
    ...(scenarioPeer && !basisPending ? { scenarioPeer } : {}),
    // PEER-04 / PEER-05 (ADR-0025): same conditional-spread discipline — each key
    // is OMITTED (not undefined) when its arg is absent, so the bare-blend / real
    // factsheet call sites stay byte-identical and the carve-outs are blend-only.
    ...(scenarioMandate ? { scenarioMandate } : {}),
    ...(scenarioOwnBookDelta && !basisPending ? { scenarioOwnBookDelta } : {}),
    // CR-01: tells `windowView` to hold the same slots over a zoomed range. Omitted when false, and on the empty blend (nothing to window).
    ...(basisPending && !degenerate ? { basisPending: true } : {}),
    strategyId: id,
    strategyName: SCENARIO_NAME,
    strategyTypes: [],
    markets: [],
    computedAt: "",
    // Phase 190: a scenario blend is never a re-run of a stored strategy row.
    analyticsUpdating: false,
    // Phase 167.1.2.2.2: a scenario blend has no trade fetch of its own.
    tradesFetchedAt: null,
    tradeFetchVenue: null,
    unrecoveredGaps: [],
    reconstructedRanges: [],
    trustTier: null,
    description: null,
    subtypes: [],
    supportedExchanges: [],
    leverageRange: null,
    aum: null,
    maxCapacity: null,
    avgDailyTurnover: null,
    startDate: null,
    benchmark: null,
    // ── Single full-res returns axis (WR-01): chart line + scalars + panels
    //    all index-aligned on `body.dates` (PAYLOAD-01/02/03/04/05) ──
    dates,
    strategyReturns: body.strategyReturns,
    strategyEquity,
    strategyRollingVol: body.strategyRollingVol,
    strategyRollingSharpe: body.strategyRollingSharpe,
    strategyRollingSortino: body.strategyRollingSortino,
    rollingWindow: body.rollingWindow,
    rollingWindow1y: body.rollingWindow1y,
    strategyRollingVol1y: body.strategyRollingVol1y,
    strategyRollingSharpe1y: body.strategyRollingSharpe1y,
    strategyRollingSortino1y: body.strategyRollingSortino1y,
    rollingBetaWindow: body.rollingBetaWindow,
    strategyDrawdowns,
    strategyWorst10: body.strategyWorst10,
    strategyMetrics: body.strategyMetrics,
    activeComparator: hasBenchmark ? "btc" : "none",
    comparators: {
      btc,
      spx: inertComparatorBlock("S&P 500", "SPX"),
      none: inertComparatorBlock("None", "None"),
    },
    // D-5: style-drift panel DEFERRED to v2 (CONTEXT wins over PAYLOAD-02's
    // mention — Rule 7). Phase 39 holds it null rather than fabricate it.
    styleDrift: null,
    streaks: body.streaks,
    calmarByYear: body.calmarByYear,
    bootstrapCI: body.bootstrapCI,
    monthlyReturns: body.monthlyReturns,
    dailyHeatmap: body.dailyHeatmap,
    // D-6: market correlations stay HONEST-EMPTY — there is no aligned benchmark
    // daily series to correlate against, and the CONSTITUENT-correlation matrix
    // is Phase 41's job. Never fabricate a self-correlation here.
    correlations: [],
    correlationMatrix: { labels: [], matrix: [] },
    stressWindows: body.stressWindows,
    quantiles: body.quantiles,
    // Phase 167.1.2 plan 07 (W2) — the SAME basis every compute() call above
    // used (the resolved arg, 252 by default; not a new default). MetricsColumn
    // hides its observation warning on a payload with no basis, so dropping it
    // here would blank a warning this surface has a basis for.
    periodsPerYear,
    // The browser re-derives (a zoomed window) fold too. Omitted when false.
    ...(foldsWeekends ? { foldWeekends: true } : {}),
    // 194 D-15: the blend's TOTAL record, read by the rail (plan 04), the rolling note
    // (plan 15) and the peer panel (plan 16). Present-only: the empty blend has none.
    ...(body.figureRecord ? { figureRecord: body.figureRecord } : {}),
  };
}
