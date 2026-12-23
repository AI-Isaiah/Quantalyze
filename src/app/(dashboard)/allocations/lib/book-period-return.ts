import { recordCoversWindow } from "@/lib/factsheet/compute";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import type { CustomRange, Period } from "../widgets/performance/EquityChart";

const DAY_MS = 86_400_000;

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
        ? over(new Date(Date.parse(`${lastDay}T00:00:00Z`) - 29 * DAY_MS).toISOString().slice(0, 10), lastDay)
        : null;
    case "CUSTOM":
      // The curve starts a day before its first return, so the picker's first day is covered.
      return customRange && recordCoversWindow(dates, new Date(`${customRange.start}T00:00:00Z`))
        ? over(customRange.start, customRange.end)
        : null;
  }
}
