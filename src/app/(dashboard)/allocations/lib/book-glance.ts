import { windowView } from "@/app/factsheet/[id]/v2/basis-context";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import {
  gateAnnualized,
  gatedValue,
  type FigureRecord,
  type FigureState,
} from "@/lib/figure-gate";

/**
 * Phase 293 plan 02 (PERF-01, 288 section S4 "One series"): the glance's three
 * figures read off the ONE `FactsheetPayload` the Overview factsheet renders, so
 * the glance and the factsheet cannot print different numbers for one book.
 * Pure: no React, no clock, no I/O. The payload is the only input.
 *
 *   - `ytd`: the payload's own `strategyMetrics.ytd`, read as-is. It is already
 *     null for a series that does not cover its year's first session (C11,
 *     169 D-11), so the glance never prints a part-year as a year.
 *   - `sharpe`: the payload's own `strategyMetrics.sharpe` under the 194 D-15
 *     gate (`gateAnnualized` over `payload.figureRecord`). A payload with no
 *     record is unknown, and an ungated Sharpe is never returned.
 *   - `maxDd12m`: the drawdown of the TRAILING year only, through the shipped
 *     `windowView` over the same payload (never a second computation over the
 *     same returns, CONTEXT "One series" bullet 1).
 *
 * The windows anchor to the series' last return day, never the clock
 * [ASSUMPTION, founder to confirm, CONTEXT "One series" bullet 2]: the trailing
 * year is the days strictly after the last day minus 365 UTC days, the rule
 * `compute.ts` uses for `p1y`.
 *
 * Cost: `windowView` re-runs the series derive over the slice, so the caller
 * memoises this once per payload (RESEARCH Pitfall 5, A3), and that `useMemo`
 * sits ABOVE the dashboard's `no_eligible_key` early return (rules of hooks).
 */

export interface BookGlanceFigures {
  /** The payload's YTD return, or null (series does not cover the year's first session, or non-finite). */
  ytd: number | null;
  /** The Sharpe AFTER the 194 D-15 gate: null when withheld, absent or non-finite. */
  sharpe: number | null;
  sharpeState: FigureState;
  sharpeRecord: FigureRecord | null;
  /** Max drawdown over the trailing 365 days of the series, in `strategyMetrics.max_dd`'s sign convention; null under 2 returns. */
  maxDd12m: number | null;
  /** True when the record is no longer than those 365 days, so the figure covers all of it. */
  maxDdWholeRecord: boolean;
  /** The return of `seriesEndDay` alone. */
  lastDay: number | null;
  /** The first return day of the payload's series, or null when there is none. */
  seriesStartDay: string | null;
  /** The last return day of the payload's series, or null when there is none. */
  seriesEndDay: string | null;
}

const DAY_MS = 86_400_000;

function finiteOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** The first index whose day is strictly after `lastDay` minus 365 UTC days, or null when `lastDay` is not a date. */
export function trailingYearStart(dates: readonly string[], lastDay: string): number | null {
  const lastMs = Date.parse(`${lastDay}T00:00:00Z`);
  if (!Number.isFinite(lastMs)) return null;
  const cutoff = new Date(lastMs - 365 * DAY_MS).toISOString().slice(0, 10);
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] > cutoff) return i;
  }
  return null;
}

/**
 * The book's glance figures. A null payload (no series) gives every figure null
 * and `sharpeState` "null".
 */
export function bookGlanceFigures(
  payload: FactsheetPayload | null | undefined,
): BookGlanceFigures {
  if (!payload) {
    return {
      ytd: null,
      sharpe: null,
      sharpeState: "null",
      sharpeRecord: null,
      maxDd12m: null,
      maxDdWholeRecord: false,
      lastDay: null,
      seriesStartDay: null,
      seriesEndDay: null,
    };
  }
  const dates = payload.dates;
  const last = dates.length - 1;
  const seriesEndDay = last >= 0 ? dates[last] : null;

  const sharpeRecord = payload.figureRecord ?? null;
  const sharpeState: FigureState = sharpeRecord
    ? gateAnnualized(sharpeRecord)
    : "null";
  const sharpe = sharpeRecord
    ? gatedValue(payload.strategyMetrics.sharpe, sharpeState)
    : null;

  let maxDd12m: number | null = null;
  let maxDdWholeRecord = false;
  if (seriesEndDay !== null) {
    const start = trailingYearStart(dates, seriesEndDay);
    if (start !== null) {
      maxDdWholeRecord = start === 0;
      const view = windowView(payload, start, last);
      maxDd12m = view.withheld ? null : finiteOrNull(view.strategyMetrics.max_dd);
    }
  }

  return {
    ytd: finiteOrNull(payload.strategyMetrics.ytd),
    sharpe,
    sharpeState,
    sharpeRecord,
    maxDd12m,
    maxDdWholeRecord,
    lastDay: last >= 0 ? finiteOrNull(payload.strategyReturns[last]) : null,
    seriesStartDay: dates[0] ?? null,
    seriesEndDay,
  };
}
