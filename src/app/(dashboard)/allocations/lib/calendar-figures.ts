import type { DailyPoint } from "@/lib/scenario";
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

/** Two records of one period may differ by a weekend, a holiday or a night's derive. */
const SAME_DAY_SLACK_MS = 4 * 86_400_000;

/**
 * The book's two figures over the SAME period as the scenario's, for the "vs current
 * allocation" deltas: up to the scenario's last day, and for the drawdown from the first
 * day of the scenario's trailing year (or of its record, when that is shorter). A book
 * whose record does not reach either end has no figure to subtract.
 */
export function calendarFiguresAlongside(
  book: readonly DailyPoint[],
  scenario: readonly DailyPoint[],
): CalendarFigures {
  const none: CalendarFigures = { ytd_twr: null, max_drawdown_12m: null };
  const lastDay = scenario.at(-1)?.date;
  if (lastDay === undefined) return none;
  const upTo = book.filter((d) => d.date <= lastDay);
  const near = (from: string, to: string) =>
    Date.parse(to) - Date.parse(from) <= SAME_DAY_SLACK_MS;
  const bookLast = upTo.at(-1)?.date;
  if (
    bookLast === undefined ||
    !near(bookLast, lastDay) ||
    bookLast.slice(0, 4) !== lastDay.slice(0, 4)
  ) {
    return none;
  }
  const dates = scenario.map((d) => d.date);
  const firstDay = dates[trailingYearStart(dates, lastDay) ?? 0];
  return {
    ytd_twr: calendarFigures(upTo).ytd_twr,
    max_drawdown_12m: near(firstDay, upTo[0].date)
      ? calendarFigures(upTo.filter((d) => d.date >= firstDay)).max_drawdown_12m
      : null,
  };
}
