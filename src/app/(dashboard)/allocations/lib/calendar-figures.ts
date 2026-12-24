import {
  buildDateMapCache,
  computeScenario,
  type ComputedMetrics,
  type DailyPoint,
  type ScenarioState,
  type StrategyForBuilder,
} from "@/lib/scenario";
import { blendPeriodsPerYear } from "@/lib/closed-sets";
import { compute, recordCoversWindow } from "@/lib/factsheet/compute";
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
  /** The series' last day: `ytd_twr` covers ITS calendar year, so the label goes by it. */
  last_day?: string;
  /** Max drawdown over the 365 days up to the series' last day (non-positive). */
  max_drawdown_12m: number | null;
  /** Set when the series is shorter than those 365 days: the day the drawdown really starts at. */
  max_drawdown_since?: string;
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
    last_day: dates[dates.length - 1],
    max_drawdown_12m:
      start === null ? null : compute(returns.slice(start), dates.slice(start)).max_dd,
    ...(recordCoversWindow(dates, 365) ? {} : { max_drawdown_since: dates[0] }),
  };
}

/**
 * The current allocation over the scenario's OWN period, for the "vs current allocation"
 * comparisons: the book's keys at their current weights, through the same engine and the same
 * `calendarFigures` as the scenario, so an unchanged scenario differs from it by nothing.
 *
 * Null when a key that carries weight does not cover the period: a blend of the remaining
 * keys would be another allocation. The average correlation also needs the keys without
 * weight, because the engine counts their pairs.
 */
export function currentAllocationOver(
  book: { strategies: StrategyForBuilder[]; state: ScenarioState },
  period: { start: string | null; end: string | null; last_day?: string },
): (ComputedMetrics & CalendarFigures) | null {
  if (book.strategies.length === 0 || period.start === null || period.end === null) return null;
  const metrics = computeScenario(
    book.strategies,
    { ...book.state, window: { start: period.start, end: period.end } },
    buildDateMapCache(book.strategies),
    blendPeriodsPerYear(book.strategies),
  );
  const covering = new Set(metrics.member_ids ?? []);
  if (!book.strategies.every((s) => covering.has(s.id) || !(book.state.weights[s.id] > 0))) {
    return null;
  }
  const calendar = calendarFigures(metrics.portfolio_daily_returns ?? []);
  return {
    ...metrics,
    ...calendar,
    // Weekday and calendar-day records can end on either side of 31 December.
    ytd_twr:
      calendar.last_day?.slice(0, 4) === period.last_day?.slice(0, 4) ? calendar.ytd_twr : null,
    avg_pairwise_correlation:
      covering.size === book.strategies.length ? metrics.avg_pairwise_correlation : null,
  };
}
