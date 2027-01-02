import {
  recordCoversWindow,
  SIX_MONTH_WINDOW_DAYS,
  THREE_MONTH_WINDOW_DAYS,
} from "@/lib/factsheet/compute";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import type { CustomRange, Period } from "../widgets/performance/EquityChart";

const DAY_MS = 86_400_000;

const daysBefore = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

const finiteOrNull = (v: number | null): number | null => (v !== null && Number.isFinite(v) ? v : null);

/**
 * Phase 293 (PERF-01). The return the Overview's equity curve prints for a period, from the
 * same payload as the glance and the factsheet. Deposits and withdrawals are not in it: the
 * payload's series is the composed daily returns, while the curve itself is the account's
 * level. The named periods are the payload's own windows, so the digits are the factsheet's.
 * 1M and a custom range (both end days included) have no window there and are compounded
 * here. Null when the record does not cover the period.
 *
 * Its own file, not `book-glance.ts`: the public scenario page loads the chart too, and
 * `book-glance.ts` brings the factsheet's view code with it.
 */
export function bookPeriodReturn(
  payload: FactsheetPayload | null | undefined,
  period: Period,
  customRange: CustomRange | null,
): number | null {
  if (!payload || payload.dates.length === 0) return null;
  const { dates, strategyReturns, strategyMetrics: m } = payload;
  const lastDay = dates[dates.length - 1];
  const over = (from: string, to: string): number | null => {
    const days = strategyReturns.filter((_, i) => dates[i] >= from && dates[i] <= to);
    return days.length === 0 ? null : finiteOrNull(days.reduce((c, r) => c * (1 + r), 1) - 1);
  };
  switch (period) {
    case "3M":
      return finiteOrNull(m.p3m);
    case "6M":
      return finiteOrNull(m.p6m);
    case "YTD":
      return finiteOrNull(m.ytd);
    case "1Y":
      return finiteOrNull(m.p1y);
    case "ALL":
      return finiteOrNull(m.cum_ret);
    case "1M":
      return recordCoversWindow(dates, 30)
        ? over(daysBefore(lastDay, 29), lastDay)
        : null;
    case "CUSTOM":
      // The curve starts a day before its first return, so the picker's first day is covered.
      return customRange && recordCoversWindow(dates, new Date(`${customRange.start}T00:00:00Z`))
        ? over(customRange.start, customRange.end)
        : null;
  }
}

/** How many days each of these periods holds, its last day included. */
const PERIOD_DAYS = { "1M": 30, "3M": THREE_MONTH_WINDOW_DAYS, "6M": SIX_MONTH_WINDOW_DAYS, "1Y": 365 };

/**
 * The curve that goes with `bookPeriodReturn`: the compounded daily returns of the period. It
 * starts at 1 on the last day before the period's first return, so its end IS the period's
 * return. A record that starts inside the period starts the curve. Empty without a payload,
 * and for a custom range with no day of the record in it.
 */
export function bookPeriodCurve(
  payload: FactsheetPayload | null | undefined,
  period: Period,
  customRange: CustomRange | null,
): DailyPoint[] {
  if (!payload || payload.dates.length === 0) return [];
  const { dates, strategyReturns } = payload;
  let from = dates[0];
  let to = dates[dates.length - 1];
  if (period === "YTD") from = `${to.slice(0, 4)}-01-01`;
  else if (period === "CUSTOM") {
    from = customRange?.start ?? from;
    to = customRange?.end ?? to;
  } else if (period !== "ALL") from = daysBefore(to, PERIOD_DAYS[period] - 1);

  const first = dates.findIndex((d) => d >= from && d <= to);
  if (first < 0) return [];
  let value = 1;
  const points = [{ date: dates[first - 1] ?? daysBefore(dates[first], 1), value }];
  for (let i = first; i < dates.length && dates[i] <= to; i++) {
    value *= 1 + strategyReturns[i];
    points.push({ date: dates[i], value });
  }
  return points;
}
