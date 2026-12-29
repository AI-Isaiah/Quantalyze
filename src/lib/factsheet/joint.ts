import type { ComparatorBlock, JointMetrics } from "./types";
import { mean } from "@/lib/portfolio-math-utils";
import { SD_DDOF } from "@/lib/figure-conventions";
import { beta as betaOf, dispersion, pearson, sharpe } from "@/lib/return-stats";
import { formatDay } from "@/lib/utils";

/**
 * 169.4 review SFH MEDIUM-4: the fewest PAIRED strategy/benchmark
 * observations the joint statistics (alpha, beta, correlation, IR, ...) are
 * shown on. Below it an annualized alpha is noise dressed as a figure: a
 * 3-day book pairs 2 or 3 intervals and reads e.g. "+812% annualized". The
 * factsheet comparator block (`buildComparatorBlock`, so the allocator
 * Overview and every factsheet) and the Allocations alpha/beta widget both
 * gate on THIS constant, so under D-69 the two surfaces show one number or
 * neither does. 10 is the minimum the widget carried before 169.4.
 */
export const MIN_PAIRED_OBSERVATIONS = 10;

/**
 * The days a factsheet joint covers: the full history ("record"), a selected zoom window
 * ("range"), or a Dated row's headline span ("span", Phase 308).
 */
export type JointScope = "record" | "range" | "span";

/** The scope of `block`'s joint. Only a Dated row's own block carries `summarySince`. */
export function jointScope(block: Pick<ComparatorBlock, "summarySince">, selected: boolean): JointScope {
  if (selected) return "range";
  return block.summarySince !== undefined ? "span" : "record";
}

/**
 * Phase 308: the period and the number of sessions behind a session-based joint, printed under it
 * by the KPI strip, §IV and the greeks table. Null for a comparator that trades every day.
 */
export function jointSessionsNote(block: Pick<ComparatorBlock, "shortName" | "jointSessions">): string | null {
  const s = block.jointSessions;
  return s ? `${block.shortName} compared over ${s.count} trading sessions, ${formatDay(s.from)} – ${formatDay(s.through)}.` : null;
}

/**
 * 169.4 review round 2 (SFH-R2 MEDIUM-2): the ONE sentence naming why the
 * joint statistics are withheld below `MIN_PAIRED_OBSERVATIONS`. The
 * Allocations alpha/beta widget ("this allocation") and the factsheet KPI strip and
 * §IV ("this record") both print it, so one screen gives one cause.
 *
 * Phase 169.1 (D-85): inside a selected zoom range the strip and §IV print the
 * WINDOW's paired count, so they pass "range", which reads "the selected range
 * has <paired>." The record noun there would put the slice's count beside "this
 * record", which has many more paired days.
 *
 * Phase 308: a Dated row's joint covers the span its headline covers, so the count is that
 * span's and the caller passes "span" (see {@link JointScope}).
 *
 * Phase 170.6 (D-08, founder 2026-10-13): `comparatorThrough` is the comparator's last
 * price day (an ISO date) when its prices end BEFORE the strategy's window does; the
 * sentence then ends " {comparator} prices end {Mon D, YYYY}." so a reader sees why so few
 * days pair. Null or omitted (full coverage, or a caller with no comparator end date:
 * the Allocations book, the strategy page's BTC reason) leaves the sentence unchanged.
 */
export function pairedFloorReason(
  comparator: string,
  paired: number,
  noun: "allocation" | JointScope,
  floor: number = MIN_PAIRED_OBSERVATIONS,
  comparatorThrough: string | null = null,
): string {
  const subject = noun === "range" ? "the selected range" : noun === "span" ? "the measured span" : `this ${noun}`;
  const base = `Alpha and beta need at least ${floor} days paired with ${comparator}; ${subject} has ${paired}.`;
  return comparatorThrough == null ? base : `${base} ${comparator} prices end ${formatDay(comparatorThrough)}.`;
}

/**
 * Phase 164.6.6.3.3 (D-04, B13): the flat-leg gate, shared by every caller that
 * shows the FACTSHEET's joint figures (`buildComparatorBlock`, and the v2 strategy
 * page's `computeV2Joint`), so both print one number. A strategy leg with no
 * dispersion on the paired slice has no beta, alpha, information ratio or capture
 * to report. `beta()` answers 0 for the allocation math, and everything built on
 * that 0 (alpha equal to the leg's own annualised mean, an IR number, captures of
 * 0) is a figure the data cannot support, so those five read NaN here. The gate is
 * applied AFTER `jointMetrics` and NOT inside it: the Allocations alpha/beta widget
 * also calls `jointMetrics` (T16 pins its beta at +0). The shared residue floor
 * (`dispersion`), never a raw `sd === 0`, so a compounding constant yield answers
 * as an all-zero leg does. Tracking error, corr, r2 and treynor are left as
 * `jointMetrics` gave them. `joint` null (below the paired floor) is never flat.
 */
export function gateFlatLeg<J extends JointMetrics | null>(
  joint: J,
  pairedStrat: number[],
): { joint: J; flatLeg: boolean } {
  const flatLeg = joint != null && dispersion(pairedStrat, 0).sd === 0;
  return {
    joint:
      joint != null && flatLeg
        ? ({ ...joint, beta: NaN, alpha: NaN, info_ratio: NaN, up_capture: NaN, down_capture: NaN } as J)
        : joint,
    flatLeg,
  };
}

/**
 * Phase 164.6.6.3.3 (D-04, UI-SPEC section 2.2): the ONE sentence naming why a flat
 * strategy leg's alpha, beta, information ratio and capture read "—" on the
 * factsheet. The KPI strip and §IV both print it, selected by the block's
 * `flatLeg` marker. The same noun switch `pairedFloorReason` makes.
 */
export function flatLegReason(scope: JointScope): string {
  const subject = scope === "range" ? "the selected range's" : scope === "span" ? "the measured span's" : "this record's";
  return `Alpha, beta, information ratio and capture need daily returns that vary; ${subject} do not.`;
}

/**
 * Port of `joint_metrics()` from `/tmp/gen_factsheet_v3.py`. Computes
 * strategy-vs-benchmark joint statistics on daily-return series of equal
 * length. Up/down capture is the ratio of cumulative strategy return to
 * cumulative benchmark return on the days the benchmark was positive
 * (resp. negative).
 */
export function jointMetrics(rets: number[], bench: number[], rf = 0, periodsPerYear = 252): JointMetrics {
  const n = rets.length;
  if (n === 0 || bench.length !== n) {
    throw new Error("jointMetrics(): inputs must be non-empty arrays of equal length");
  }

  const m = mean(rets);
  const mb = mean(bench);

  // Beta, correlation, tracking error and information ratio are computed by
  // `@/lib/return-stats` (Phase 166.2 D-17), not by a local formula. A leg whose
  // only dispersion is float residue (a compounding constant yield) therefore
  // answers exactly as an all-zero leg does (D-07). A ratio that does not exist
  // is NaN, which `num()` / `pct()` render as "—" (founder decision D7,
  // 2026-09-26), matching DistributionPanels' "—" for the same pair. Before D7
  // this function answered 0 and the same page read "Correlation 0.00" in one
  // panel and "—" in the next. Alpha and Treynor are built on beta, so an
  // undefined beta makes both NaN, which is the honest answer.
  const beta = betaOf(rets, bench) ?? NaN;
  const alpha = (m - beta * mb) * periodsPerYear;
  const corr = pearson(rets, bench) ?? NaN;
  const r2 = Number.isFinite(corr) ? corr * corr : NaN;

  // Tracking error and information ratio are the dispersion and the Sharpe of
  // the ACTIVE series (strategy minus benchmark), sample sd (F-5).
  const active = rets.map((r, i) => r - bench[i]);
  const trackingError = dispersion(active, SD_DDOF).sd * Math.sqrt(periodsPerYear);
  const infoRatio = sharpe(active, { periodsPerYear, ddof: SD_DDOF }) ?? NaN;
  const treynor =
    Number.isFinite(beta) && beta !== 0 ? ((m - rf / periodsPerYear) * periodsPerYear) / beta : NaN;

  let upBenchSum = 0;
  let upStratSum = 0;
  let downBenchSum = 0;
  let downStratSum = 0;
  for (let i = 0; i < n; i++) {
    if (bench[i] > 0) {
      upBenchSum += bench[i];
      upStratSum += rets[i];
    } else if (bench[i] < 0) {
      downBenchSum += bench[i];
      downStratSum += rets[i];
    }
  }
  // A capture ratio divides by the benchmark's own move on its up (down) days.
  // It does not exist when the benchmark has no such days, or when the benchmark
  // has no dispersion at all: every day of a compounding constant yield is an
  // "up day" whose tiny real sum made up_capture read -0.01 to -4.47 where an
  // all-zero benchmark read 0 (SFH-M3). Both are NaN, "—" (D7).
  const benchDisperses = dispersion(bench, 0).sd !== 0;
  const upCapture = benchDisperses && upBenchSum !== 0 ? upStratSum / upBenchSum : NaN;
  const downCapture = benchDisperses && downBenchSum !== 0 ? downStratSum / downBenchSum : NaN;

  return {
    alpha,
    beta,
    corr,
    r2,
    info_ratio: infoRatio,
    treynor,
    tracking_error: trackingError,
    up_capture: upCapture,
    down_capture: downCapture,
  };
}
