import type { ComparatorBlock, ComparatorSummary, ComputeResult } from "./types";
import { pairedLeg, type CoveredAlignment } from "./align";
import { compute, cumEq } from "./compute";
import { gateFlatLeg, jointMetrics, MIN_PAIRED_OBSERVATIONS } from "./joint";
import { rollingVol, rollingSharpe, rollingSortino, rollingBeta, rollingCalendarStats } from "./rolling";
import { gateAnnualized, ONE_YEAR_DAYS, coveredDays } from "@/lib/figure-gate";
import type { FigureRecord } from "@/lib/figure-gate";
import { pearson } from "@/lib/return-stats";

/**
 * Build one comparator block from aligned strategy + benchmark return series.
 * Ports `_comparator_block()` from the mockup generator. Carries every
 * per-comparator series the chart engine reads on picker swap.
 *
 * Series added per slice as charts come online:
 *   - cumulative      → CumulativeChart base bench line
 *   - cumVsBench      → CumVsBenchChart (strategy ÷ comparator, rebased to 1.0)
 *   - dailyReturns    → DailyReturnsChart overlay
 *   - rollingVol      → RollingVolChart overlay
 *
 * Phase 169.5 (SC3, D-09, D-54, D-58, D-59, D-64): `bench` is the coverage-aware
 * alignment from `alignCoveredReturns` (a plain array is read as its own
 * coverage: a null is uncovered, every non-null index paired). The comparator's
 * own summary is computed over the covered indices only, on the comparator's
 * basis `benchPeriodsPerYear` (the caller passes the smaller of the strategy's
 * and the comparator's basis; it is not recomputed here). `jointMetrics` stays
 * on the strategy's `periodsPerYear` over the PAIRED indices (166.4 D-A), and with a
 * `spanBench` over that span's own paired days (Phase 308). A
 * window (MTD, YTD, 3M, 6M, 1Y) is null, never +0.00%, when the comparator is past
 * its coverage: a date on its own calendar lies after `through` (review WR-01).
 *
 * Phase 169.5 plan 02 (SC3, D-09, D-21, D-59 as amended, D-60 fix, D-64): the
 * CHART per-day arrays are null wherever the helper's return is null, so no chart
 * draws a flat comparator line over dates it has no prices for:
 *   - `cumulative` / `volMatched` compound the covered returns only and are null
 *     at an uncovered index (the level resumes from its last value after a gap);
 *     `cumVsBench` is null where `cumulative` is;
 *   - `rollingVol` / `rollingSharpe` / `rollingSortino` are, at an index at or past
 *     the warm-up whose own return is non-null, the `rolling.ts` statistic over the
 *     NON-NULL returns of the same strategy-date window, on `benchPeriodsPerYear`;
 *     null when the index is uncovered or the window holds fewer than 2 points;
 *   - `rollingBeta` (a joint series, no annualization basis) is, at a PAIRED index
 *     at or past the warm-up, `rolling.ts` `rollingBeta` over the window's PAIRED
 *     indices only, both legs compacted over the same indices; null when the index
 *     is unpaired or the window holds fewer than 2 paired points. On a dense, fully
 *     paired series the compaction is a no-op.
 *
 * Phase 283 VROB-03 (CONTEXT clarification 2026-12-09): the block splits the comparator's
 * outputs into PER-DAY statistics and LEVEL figures. Per-day statistics (the summary's
 * `ann_vol`, `sharpe`, `sortino`, `win_rate`, `profit_factor` and `summarySince`'s, the
 * rolling volatility / Sharpe / Sortino, the 1y rolling series, the vol-match scale) are built
 * from the values `aligned.oneDay` flags, so a move bridged across a missing stored close is
 * never counted as one day. Level figures (`cumulative`, `cumVsBench`, `volMatched`, and the
 * summary's cumulative return, CAGR, Calmar, drawdowns and windows) compound every covered
 * value, so they stay on the close level. For a Monday-to-Friday comparator the two sets are
 * the same values (`alignCoveredReturns` flags every non-null value), so its block is built
 * from the same inputs as before.
 *
 * Phase 169.5 plan 04 (SC3, D-09, D-21, D-64): `dailyReturns` is the helper's
 * SERIES as it stands, null wherever it has no return (never 0), so the EoY table,
 * the EoY bars and the histogram overlay never count an uncovered day as a 0%
 * comparator day. It is the series, not the pairing: day one is the comparator's
 * own return dated the first strategy date (null when there is none), and an
 * interval unpaired only because a benchmark date is missing inside it keeps its
 * series value. Phase 283 VROB-03: it is now the ONE-DAY series, null as well at an index
 * whose move bridges a missing stored close, because its readers (the histogram overlay,
 * the Daily Returns bars) are per-day. The year figures read `cumulative` through
 * {@link yearlyFromCumulative}, a level.
 */
export function buildComparatorBlock(
  label: string,
  short: string,
  bench: CoveredAlignment | ReadonlyArray<number | null>,
  stratReturns: number[],
  stratEquity: number[],
  dates: string[],
  stratAnnVol: number,
  rollWindowDays: number,
  rollBetaWindowDays: number,
  // #597 — the strategy's annualization basis (252 traditional / 365 crypto).
  // Applied to the joint (alpha/TE/info-ratio/treynor): joint metrics describe
  // the strategy (166.4 D-A). Default 252 keeps existing callers byte-identical.
  periodsPerYear = 252,
  // Phase 169.5 D-59 (as amended 2026-09-27): the comparator's own summary basis.
  benchPeriodsPerYear = periodsPerYear,
  // Phase 164.6.6.3.3 plan 10 (B19), Phase 308: the comparator aligned on the LAST
  // `spanBench.returns.length` dates, the span the strategy's headline figures cover (from a
  // Dated row's `headlineCoversFrom`). `summarySince` and the joint figures read it. It is its
  // own alignment, not a slice of `bench`: the days before the span have no row, so in `bench`
  // the span's first day carries the comparator's move over the whole gap. Null adds nothing.
  spanBench: CoveredAlignment | null = null,
  // 194 D-11 / D-15 (2026-11-07, plan 21): the strategy's TOTAL (full-history) record. Never a
  // record built from a selected range. Absent or null is the `null` state: the joint is kept.
  figureRecord?: FigureRecord | null,
  // 194 D-14 (2026-11-07, plan 21): the calendar days of the strategy bundle's 1y window
  // (`rollingWindow1y.calendarDays`). Set, the block ALSO carries the comparator's own
  // 365-day series beside its row series; absent, the three 1y keys are absent.
  rollCalendarDays?: number,
  // Phase 283 (UPKP-02): the FIXED window, in strategy-calendar days, of the rolling correlation
  // with this comparator. Set, the block ALSO carries `rollingCorr` (the series) and
  // `rollingCorrPaired` (the count of paired indices in the alignment); absent, both keys are
  // absent, so every existing call and hand-built block is unchanged. Only the BTC call sets it.
  // Deliberately NOT `rollBetaWindowDays`: that one is the caller's `pickRollingWindow` choice
  // (90 or a 30-day fallback), and a fallback would draw a 30-day line under a 90-day title.
  rollCorrWindowDays?: number,
): ComparatorBlock {
  const aligned = toAlignment(bench, dates);
  const benchReturns = aligned.returns;

  const coveredReturns: number[] = [];
  const coveredDates: string[] = [];
  for (let i = 0; i < benchReturns.length; i++) {
    const r = benchReturns[i];
    if (r != null) {
      coveredReturns.push(r);
      coveredDates.push(dates[i]);
    }
  }
  // 194 D-16 (round 2 WR-01): the span the comparator's own summary covers, carried only when
  // under one year so the rail can give the benchmark column the muted under-1y note.
  // Phase 283 VROB-03: the values the benchmark's OWN per-day statistics may take (one-day
  // moves), as parallel arrays and as a full-axis series, null at every other index.
  const oneDayReturns: number[] = [];
  const oneDayDates: string[] = [];
  const oneDaySeries: Array<number | null> = new Array(benchReturns.length).fill(null);
  for (let i = 0; i < benchReturns.length; i++) {
    const r = benchReturns[i];
    if (r != null && aligned.oneDay[i]) {
      oneDayReturns.push(r);
      oneDayDates.push(dates[i]);
      oneDaySeries[i] = r;
    }
  }
  const coveredSpan =
    coveredDates.length >= 2 ? coveredDays(coveredDates[0], coveredDates[coveredDates.length - 1]) : null;
  const coveredShortSpanDays = coveredSpan != null && coveredSpan < ONE_YEAR_DAYS ? coveredSpan : null;
  // 194 D-17 (review R4 WR-02): a covered span that is not a number means a covered date is
  // present but not a date. The benchmark's annualized cells then dash (NaN), never show with
  // the under-1y note silently dropped.
  const coveredSpanUnreadable = coveredSpan != null && !Number.isFinite(coveredSpan);
  // `levelSummary` compounds every covered value (level figures); `daySummary` is over the
  // one-day values only (per-day statistics). `compute` throws on an empty input.
  const levelSummary =
    coveredReturns.length > 0 ? compute(coveredReturns, coveredDates, 0, benchPeriodsPerYear) : null;
  if (levelSummary && aligned.gapCloses) levelSummary.longest_dd = longestDdThroughGaps(coveredReturns, coveredDates, aligned.gapCloses);
  const daySummary =
    oneDayReturns.length > 0 ? compute(oneDayReturns, oneDayDates, 0, benchPeriodsPerYear) : null;
  // Phase 169.5 review WR-01: past coverage on the comparator's OWN calendar
  // (`isPastCoverage` in align.ts, the rule the picker caption also calls), never a
  // raw-date compare: a weekday comparator's Friday close covers a weekend last date.
  const pastThrough = aligned.coveredToEnd !== true;
  // 194 D-16 (founder 2026-11-07, review WR-01), superseding Phase 170.6 D-07's 90-day overlap
  // gate: the five annualized figures are NEVER withheld here for the length of the overlap or
  // of a zoomed slice. D-15's TOTAL-record gate (`gateAnnualized`, read by the rail) is the only
  // withhold, and a window under one year carries its one muted note. Applied to `summary` and
  // `summarySince` alike; the vol-match scale reads the un-gated per-day `ann_vol`.
  // Phase 283 VROB-03: the five per-day fields (`ann_vol`, `sharpe`, `sortino`, `win_rate`,
  // `profit_factor`) come from `day`, the one-day summary (NaN when `day` is null: an
  // uncomputable figure reads as a dash, never an invented value); every other field comes
  // from `b`, the level summary over every covered value.
  const summaryOf = (b: ComputeResult, day: ComputeResult | null): ComparatorSummary => ({
    cum_ret: b.cum_ret,
    cagr: coveredSpanUnreadable ? NaN : b.cagr,
    ann_vol: coveredSpanUnreadable || day == null ? NaN : day.ann_vol,
    sharpe: coveredSpanUnreadable || day == null ? NaN : day.sharpe,
    sortino: coveredSpanUnreadable || day == null ? NaN : day.sortino,
    calmar: coveredSpanUnreadable ? NaN : b.calmar,
    max_dd: b.max_dd,
    longest_dd: b.longest_dd,
    mtd: pastThrough ? null : b.mtd,
    ytd: pastThrough ? null : b.ytd,
    p3m: pastThrough ? null : b.p3m,
    p6m: pastThrough ? null : b.p6m,
    p1y: pastThrough ? null : b.p1y,
    win_rate: day == null ? NaN : day.win_rate,
    profit_factor: day == null ? NaN : day.profit_factor,
  });
  // B19, Phase 308: the headline span's own block, built on the span's own dates and alignment
  // exactly as a selected range from its first day is. Its summary is `summarySince` and its
  // joint, floor, flat-leg and overlap verdicts are this block's; the charts below stay on the
  // whole record.
  const spanFrom = spanBench != null ? dates.length - spanBench.returns.length : 0;
  const span =
    spanBench != null
      ? buildComparatorBlock(
          label, short, spanBench, stratReturns.slice(spanFrom), stratEquity.slice(spanFrom), dates.slice(spanFrom),
          stratAnnVol, rollWindowDays, rollBetaWindowDays, periodsPerYear, benchPeriodsPerYear, null, figureRecord,
        )
      : null;

  const pairedIdx: number[] = [];
  for (let i = 0; i < aligned.paired.length; i++) if (aligned.paired[i]) pairedIdx.push(i);
  // 169.4 review SFH MEDIUM-4: no joint below the shared paired-observation
  // floor (the alpha/beta widget gates on the same constant, D-69). Round 2
  // (SFH-R2 MEDIUM-2): the block says so in `jointWithheld`, so the KPI strip
  // and §IV render "—" with the widget's reason instead of dropping silently.
  const belowFloor = pairedIdx.length < MIN_PAIRED_OBSERVATIONS;
  const jointWithheld = belowFloor ? { paired: pairedIdx.length, floor: MIN_PAIRED_OBSERVATIONS } : null;
  const pairedStrat = pairedLeg(stratReturns, aligned.obsFrom, pairedIdx);
  const rawJoint =
    !belowFloor
      ? jointMetrics(pairedStrat, pairedIdx.map(i => benchReturns[i] as number), 0, aligned.obsFrom ? benchPeriodsPerYear : periodsPerYear)
      : null;
  // Phase 164.6.6.3.3 (D-04, B13): a flat strategy leg reads NaN ("—") for beta, alpha,
  // information ratio and captures, and the block carries `flatLeg`. The gate is the
  // shared `gateFlatLeg` (see joint.ts), the one `computeV2Joint` also calls.
  const { joint: flatGated, flatLeg } = gateFlatLeg(rawJoint, pairedStrat);
  // 194 D-11 as superseded by D-15 (2026-11-07, plan 21): alpha, information ratio, tracking
  // error and Treynor are annualized, so they are withheld, as NaN (the `gateFlatLeg` idiom,
  // every reader prints a dash), ONLY when the strategy's TOTAL record is under D-15's
  // minimum. The overlap (first to last PAIRED date) only qualifies the figure: under a year
  // it is `short` and the values stay. A selected range never withholds: `windowView` and the
  // leverage arm re-derive this block with the view's own total record. Beta, correlation,
  // R-squared and the captures are not annualized and are never touched here (A-194-D11-03).
  let joint = flatGated;
  let jointAnnualization: ComparatorBlock["jointAnnualization"];
  // 194 D-17 (review R4 WR-02): an overlap whose span is not a number (a paired date that is
  // not a date) is withheld with its own `unreadable` marker, unless the record itself is
  // under the minimum (then its own reason stands).
  if (flatGated != null && pairedIdx.length >= 2) {
    const overlapSpan = coveredDays(dates[pairedIdx[0]], dates[pairedIdx[pairedIdx.length - 1]]);
    const unreadableOverlap = !Number.isFinite(overlapSpan);
    const state = figureRecord != null ? gateAnnualized(figureRecord, overlapSpan) : "null";
    if (state === "withheld" || unreadableOverlap) {
      joint = { ...flatGated, alpha: NaN, info_ratio: NaN, tracking_error: NaN, treynor: NaN };
      jointAnnualization =
        state === "withheld"
          ? { state, days: unreadableOverlap ? 0 : overlapSpan }
          : { state: "withheld", days: 0, unreadable: true };
    } else if (state === "short") {
      jointAnnualization = { state, days: overlapSpan };
    }
  }

  // Phase 308: what a session-based joint rests on, for the note under it.
  const jointSessions =
    joint != null && aligned.obsFrom
      ? { count: pairedIdx.length, from: dates[pairedIdx[0]], through: dates[pairedIdx[pairedIdx.length - 1]] }
      : undefined;

  const coveredEquity = cumEq(coveredReturns);
  const cumulative = scatterCovered(benchReturns, coveredEquity);
  const cumVsBench = stratEquity.map((s, i) => {
    const b = cumulative[i];
    if (b == null) return null;
    return b !== 0 ? s / b : 1;
  });
  // Vol-match: scale bench returns so its annualized vol equals strategy's,
  // then compound. Lets users compare both curves on a single chart fairly.
  // D-59: the scale inherits the comparator basis through daySummary.ann_vol (VROB-03: the
  // one-day annualized vol, never one that counts a bridged move as a day)
  // (a switched input, no new ratio: D-36, the compute-once gate holds).
  // 169.1 review-fix D: a strategy vol that is not finite (an active-day basis
  // bundle with fewer than two non-zero days, MD-03) has nothing to match. The
  // series and the label are then null, as in the unavailable block: no "× NaN"
  // legend, no curve scaled by an invented factor.
  // 169.1 review-fix E (SFH-R2 MEDIUM-1): the same rule on the comparator side.
  // A missing summary, or a comparator vol that is not finite and > 0 (fewer
  // than two covered returns, or a flat comparator), has nothing to match
  // either. There is no `× 1.00` fallback: that factor was never measured.
  const benchVol = daySummary?.ann_vol;
  // 194 R5 SFH-M2: an unreadable covered span dashes the benchmark's vol (NaN above), but the
  // scale reads the UN-gated `daySummary.ann_vol`, so it would still draw a vol-matched curve
  // and a "BTC × 0.83" label from a figure the column shows as withheld. No curve, no label.
  const vmAvailable =
    !coveredSpanUnreadable &&
    Number.isFinite(stratAnnVol) && benchVol != null && Number.isFinite(benchVol) && benchVol > 0;
  const vmScale = vmAvailable ? stratAnnVol / (benchVol as number) : NaN;
  const volMatched = vmAvailable
    ? scatterCovered(benchReturns, cumEq(coveredReturns.map(r => r * vmScale)))
    : null;
  // 194 D-14 (2026-11-07, plan 21): ADDITIVE. When the strategy bundle carries a 1y window the
  // comparator ALSO gets its own 365-calendar-day volatility, Sharpe and Sortino, over the same
  // covered returns and dates `rollingOverCovered` reads and on the comparator's own basis, so
  // the benchmark line drawn against the strategy's 1y line is the same window. The row series
  // below are untouched in every case, and rolling beta stays as is (A-194-D11-04). Without
  // `rollCalendarDays` the three keys are absent: the basis merge replaces `comparators` whole,
  // so a cash comparator's 1y series can never survive onto a basis view.
  let rolling1y: Pick<ComparatorBlock, "rollingVol1y" | "rollingSharpe1y" | "rollingSortino1y"> | undefined;
  if (rollCalendarDays != null) {
    // Phase 283 VROB-03: per-day statistics, so over the one-day values, on `oneDaySeries`.
    const cal = rollingCalendarStats(oneDayReturns, oneDayDates, rollCalendarDays, benchPeriodsPerYear, aligned.gapCloses);
    rolling1y = {
      rollingVol1y: scatterCovered(oneDaySeries, cal.vol),
      rollingSharpe1y: scatterCovered(oneDaySeries, cal.sharpe),
      rollingSortino1y: scatterCovered(oneDaySeries, cal.sortino),
    };
  }
  const jointSource: Pick<ComparatorBlock, "joint" | "jointWithheld" | "jointAnnualization" | "jointSessions" | "flatLeg"> =
    span ?? { joint, jointWithheld, jointAnnualization, jointSessions, ...(flatLeg ? { flatLeg: true as const } : {}) };
  return {
    name: label,
    shortName: short,
    summary: levelSummary ? summaryOf(levelSummary, daySummary) : null,
    ...(span ? { summarySince: span.summary } : {}),
    joint: jointSource.joint,
    jointWithheld: jointSource.jointWithheld,
    ...(jointSource.jointAnnualization ? { jointAnnualization: jointSource.jointAnnualization } : {}),
    ...(jointSource.jointSessions ? { jointSessions: jointSource.jointSessions } : {}),
    ...(coveredShortSpanDays != null ? { coveredShortSpanDays } : {}),
    // 194.2 D-05: the covered span's two ends, for the rail's selected-range note.
    ...(coveredDates.length > 0
      ? { coveredFrom: coveredDates[0], coveredThrough: coveredDates[coveredDates.length - 1] }
      : {}),
    ...(coveredSpanUnreadable ? { coveredSpanUnreadable: true as const } : {}),
    ...(jointSource.flatLeg ? { flatLeg: true as const } : {}),
    cumulative,
    cumVsBench,
    dailyReturns: oneDaySeries,
    rollingVol: rollingOverCovered(oneDaySeries, rollWindowDays, w => rollingVol(w, w.length, benchPeriodsPerYear)),
    rollingSharpe: rollingOverCovered(oneDaySeries, rollWindowDays, w => rollingSharpe(w, w.length, benchPeriodsPerYear)),
    rollingSortino: rollingOverCovered(oneDaySeries, rollWindowDays, w => rollingSortino(w, w.length, benchPeriodsPerYear)),
    ...rolling1y,
    volMatched,
    volMatchedLabel: vmAvailable ? `${short} × ${vmScale.toFixed(2)}` : null,
    rollingBeta: rollingBetaOverPaired(stratReturns, aligned, rollBetaWindowDays),
    ...(rollCorrWindowDays != null
      ? {
          rollingCorr: rollingCorrOverPaired(stratReturns, aligned, rollCorrWindowDays),
          rollingCorrPaired: pairedIdx.length,
        }
      : {}),
    through: aligned.through,
  };
}

/**
 * Phase 283 VROB-03: the comparator's calendar-year returns, read from its `cumulative`
 * level. For each calendar year (`date.slice(0, 4)`), the last finite `cumulative` value in
 * that year divided by the last finite value before that year (1 when there is none), minus
 * one; a year holding no finite value is absent. It equals compounding every covered series
 * value of the year, so the EoY figures read the close level across a missing stored day
 * (CONTEXT: level figures keep building from closes), where compounding the one-day
 * `dailyReturns` would drop the bridged move.
 */
export function yearlyFromCumulative(
  cumulative: ReadonlyArray<number | null>,
  dates: readonly string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  let lastBefore = 1;
  let year: string | null = null;
  let yearBase = 1;
  let yearLast: number | null = null;
  const close = () => {
    if (year !== null && yearLast !== null) out[year] = yearLast / yearBase - 1;
  };
  const n = Math.min(cumulative.length, dates.length);
  for (let i = 0; i < n; i++) {
    const c = cumulative[i];
    if (c == null || !Number.isFinite(c)) continue;
    const y = dates[i].slice(0, 4);
    if (y !== year) {
      close();
      year = y;
      yearBase = lastBefore;
      yearLast = null;
    }
    yearLast = c;
    lastBefore = c;
  }
  close();
  return out;
}

/**
 * Phase 169.5-02 (SC3, D-09) — place the per-covered-index values `perCovered`
 * (one per non-null entry of `returns`, in order) back on the full axis, null at
 * every uncovered index.
 */
function scatterCovered(
  returns: ReadonlyArray<number | null>,
  perCovered: ReadonlyArray<number | null>,
): Array<number | null> {
  let j = 0;
  return returns.map(r => (r == null ? null : perCovered[j++]));
}

/**
 * Phase 169.5-02 (D-59 as amended) — a comparator rolling statistic over each
 * window's NON-NULL returns only: at an index at or past the warm-up whose own
 * return is non-null, `stat` (a `rolling.ts` helper called with the compacted
 * slice's length as its window) over the non-null returns in the same
 * strategy-date window, taking its last value; null when the index is uncovered or
 * the window holds fewer than 2 points. A closed-market null never enters a window
 * as a 0% day.
 */
function rollingOverCovered(
  returns: ReadonlyArray<number | null>,
  window: number,
  stat: (w: number[]) => Array<number | null>,
): Array<number | null> {
  const out: Array<number | null> = new Array(returns.length).fill(null);
  for (let i = window - 1; i < returns.length; i++) {
    if (returns[i] == null) continue;
    const w: number[] = [];
    for (let k = i - window + 1; k <= i; k++) {
      const r = returns[k];
      if (r != null) w.push(r);
    }
    if (w.length < 2) continue;
    out[i] = stat(w)[w.length - 1];
  }
  return out;
}

/**
 * Phase 169.5-02 (D-60 fix, D-64) — rolling beta over PAIRED intervals only: at a
 * paired index at or past the warm-up, `rolling.ts` `rollingBeta` over the
 * window's paired indices (strategy and comparator compacted over the SAME
 * indices), taking its last value; null when the index is unpaired or the window
 * holds fewer than 2 paired points. A closed-market day, an unpaired
 * Friday-to-Monday interval and an interval spanning a missing benchmark date
 * (166.4 review WR-01) never enter a beta window.
 */
function rollingBetaOverPaired(
  stratReturns: readonly number[],
  aligned: CoveredAlignment,
  window: number,
): Array<number | null> {
  const n = Math.min(stratReturns.length, aligned.returns.length);
  const out: Array<number | null> = new Array(n).fill(null);
  for (let i = window - 1; i < n; i++) {
    if (!aligned.paired[i] || aligned.returns[i] == null) continue;
    const idx: number[] = [];
    const wb: number[] = [];
    for (let k = i - window + 1; k <= i; k++) {
      const b = aligned.returns[k];
      if (aligned.paired[k] && b != null) {
        idx.push(k);
        wb.push(b);
      }
    }
    const ws = pairedLeg(stratReturns, aligned.obsFrom, idx);
    if (ws.length < 2) continue;
    out[i] = rollingBeta(ws, wb, ws.length)[ws.length - 1];
  }
  return out;
}

/**
 * Phase 283 (UPKP-02) — rolling Pearson correlation over PAIRED intervals only, the
 * `rollingBetaOverPaired` loop with two differences: the statistic is `pearson`, and an
 * index is null when its window holds fewer than `MIN_PAIRED_OBSERVATIONS` paired pairs.
 *
 * That floor is the one the joint's correlation cell already applies, so a single rule
 * governs every correlation figure on the sheet. It is the per-window rule the panel's
 * draw decision (plan 283-10) relies on: a window of 2 to 9 paired days would otherwise
 * print a figure that is near plus or minus 1 by arithmetic, not by relationship.
 * `pearson` returns null for a flat leg and that null stays null, never 0.
 * A bridged benchmark day is unpaired, so it never enters a window.
 */
function rollingCorrOverPaired(
  stratReturns: readonly number[],
  aligned: CoveredAlignment,
  window: number,
): Array<number | null> {
  const n = Math.min(stratReturns.length, aligned.returns.length);
  const out: Array<number | null> = new Array(n).fill(null);
  for (let i = window - 1; i < n; i++) {
    if (!aligned.paired[i] || aligned.returns[i] == null) continue;
    const idx: number[] = [];
    const wb: number[] = [];
    for (let k = i - window + 1; k <= i; k++) {
      const b = aligned.returns[k];
      if (aligned.paired[k] && b != null) {
        idx.push(k);
        wb.push(b);
      }
    }
    const ws = pairedLeg(stratReturns, aligned.obsFrom, idx);
    if (ws.length < MIN_PAIRED_OBSERVATIONS) continue;
    out[i] = pearson(ws, wb);
  }
  return out;
}

/**
 * Phase 309: the longest drawdown over the covered values and, between them, the benchmark's own
 * closes on a composite's days between two keys. It moved on those days, so a recovery there ends
 * a run (the strategy's own curve is level through them).
 */
function longestDdThroughGaps(returns: number[], dates: string[], gapCloses: NonNullable<CoveredAlignment["gapCloses"]>): number {
  const all: number[] = [];
  const allDates: string[] = [];
  let g = 0;
  returns.forEach((r, i) => {
    let level = 1;
    for (; g < gapCloses.length && gapCloses[g].start < dates[i]; g++) {
      const { start, move } = gapCloses[g];
      if (move === null) continue;
      all.push((1 + move) / level - 1);
      allDates.push(start);
      level = 1 + move;
    }
    all.push((1 + r) / level - 1);
    allDates.push(dates[i]);
  });
  return compute(all, allDates).longest_dd;
}

/** A plain array is its own coverage: null uncovered, non-null covered and paired. */
function toAlignment(
  bench: CoveredAlignment | ReadonlyArray<number | null>,
  dates: string[],
): CoveredAlignment {
  if (!Array.isArray(bench)) return bench as CoveredAlignment;
  const returns = [...(bench as ReadonlyArray<number | null>)];
  let through: string | null = null;
  for (let i = 0; i < returns.length; i++) if (returns[i] != null) through = dates[i] ?? through;
  // A plain array has no calendar: covered to the end exactly when its last entry is.
  const coveredToEnd = returns.length > 0 && returns[returns.length - 1] != null;
  // VROB-03: with no calendar every non-null value counts as one day.
  return { returns, paired: returns.map(r => r != null), oneDay: returns.map(r => r != null), through, coveredToEnd };
}

/** The "no comparator selected" block — all series null, picker still works. */
export const noneComparatorBlock: ComparatorBlock = {
  name: "None",
  shortName: "—",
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

/**
 * Phase 169.5 (SC3, D-09, D-54): the unavailable form of a comparator whose
 * prices could not be read. `noneComparatorBlock`-shaped with its name kept,
 * `summary` null and `through` null; never the bundled fixture.
 */
export function unavailableComparatorBlock(label: string, short: string): ComparatorBlock {
  return { ...noneComparatorBlock, name: label, shortName: short, through: null };
}
