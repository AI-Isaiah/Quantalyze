import type { DailyPoint } from "@/lib/scenario";
import { compute } from "@/lib/factsheet/compute";
import { trailingYearStart } from "./book-glance";

/**
 * 311 D-02: the two figures of the Scenario strip whose LABEL names a period.
 * They used to be filled from the whole-period return and drawdown, so "YTD TWR"
 * printed a 13-month return. Null means the figure cannot be computed, and the strip
 * prints a dash for it, never another figure.
 */
export interface CalendarFigures {
  /** Return since 1 January of the series' last year; null when the series starts later. */
  ytd_twr: number | null;
  /** Max drawdown over the 365 days up to the series' last day (non-positive). */
  max_drawdown_12m: number | null;
}

/**
 * Both come from the factsheet's own `compute()`, so this strip, the factsheet and the
 * Overview glance share one year-to-date rule (`recordCoversWindow`, 169 D-11) and one
 * trailing year (`trailingYearStart`). Windows anchor to the series' last day, never to
 * the clock.
 */
export function calendarFigures(daily: readonly DailyPoint[]): CalendarFigures {
  if (daily.length < 2 || !daily.every((d) => Number.isFinite(d.value))) {
    return { ytd_twr: null, max_drawdown_12m: null };
  }
  const dates = daily.map((d) => d.date);
  const returns = daily.map((d) => d.value);
  const start = trailingYearStart(dates, dates[dates.length - 1]);
  return {
    ytd_twr: compute(returns, dates).ytd,
    max_drawdown_12m:
      start === null ? null : compute(returns.slice(start), dates.slice(start)).max_dd,
  };
}
