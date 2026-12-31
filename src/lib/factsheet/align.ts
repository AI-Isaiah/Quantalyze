import type { DailyPrice } from "./types";
import { pricesToDailyReturns } from "./benchmark-source";
import { dispersion } from "@/lib/return-stats";

/** One comparator aligned onto a strategy's dates by {@link alignCoveredReturns}. */
export type CoveredAlignment = {
  /** Per strategy date: the benchmark move over the strategy's own interval, or null. */
  returns: Array<number | null>;
  /** Per strategy date: true when the interval is PAIRED (joint metrics, correlations). */
  paired: boolean[];
  /**
   * Phase 308, Monday-to-Friday calendars only (SPX, GLD, IEF): per strategy date, the first
   * strategy index of the observation that ends there. A paired index k is then ONE trading
   * session: `returns[k]` is the benchmark's move since the previous session, and the strategy's
   * side is its returns `obsFrom[k]..k` compounded ({@link pairedLeg}). Absent on a seven-day
   * calendar, where each paired index is the strategy's own interval.
   */
  obsFrom?: number[];
  /**
   * Phase 283 VROB-03 (CONTEXT clarification 2026-12-09 and its scope sentence): per strategy
   * date, true when the value at that index may enter the benchmark's OWN per-day statistics
   * (its daily-return summary, rolling volatility / Sharpe / Sortino, vol-match scale and
   * `dailyReturns`). On a seven-day calendar (BTC, ETH), where a missing day is a missing
   * close, it is true when `returns[k]` is non-null and every move compounded into index k is
   * a one-day move, so a move bridged across a missing stored close is false while its value
   * stays in `returns` (level figures keep building from closes). On a Monday-to-Friday
   * calendar (SPX, GLD, IEF), which carries no holiday list, a gap may be a real
   * one-trading-day move, so it is true for every non-null `returns[k]`: those comparators'
   * own statistics stay as they were. Never true where `returns[k]` is null. Independent of
   * `paired`: the pairing rule is unchanged. Required like `coveredToEnd`, so a hand-built
   * alignment states it.
   */
  oneDay: boolean[];
  /** The benchmark's last close on or before the strategy's last date; null when none. */
  through: string | null;
  /**
   * Phase 169.5 review WR-01: true when no date of the benchmark's OWN calendar lies
   * in (`through`, the strategy's last date], so the benchmark has every close it
   * could have for the strategy's range; false when `through` is null. A weekday
   * benchmark whose last close is the Friday before a weekend last date is covered.
   * Computed by {@link isPastCoverage}, the rule the coverage caption also calls.
   * Required (review WR-02): a hand-built alignment (the unavailable form, the
   * strategy leg of a correlation, both `through: null`) states `false` itself.
   */
  coveredToEnd: boolean;
  /**
   * Phase 309, composites only: the benchmark's own closes on days between two keys, one span per
   * day, with its move since the last strategy date (null when an unusable close lies in the gap).
   * No strategy row holds them, so its longest drawdown reads them here, and its 1y windows ask for
   * as many returns as the strategy's.
   */
  gapCloses?: Array<{ start: string; end: string; move: number | null }>;
};

/**
 * A benchmark's trading calendar: index = weekday (0 = Sunday), true when the
 * benchmark carries a close on that weekday.
 */
export type WeekdayCalendar = readonly boolean[];

/** Every weekday: a 7-day market (BTC, ETH). */
export const CALENDAR_7D: WeekdayCalendar = Object.freeze([true, true, true, true, true, true, true]);
/** Monday to Friday: an exchange-traded market (SPX, GLD, IEF). */
export const CALENDAR_WEEKDAY: WeekdayCalendar = Object.freeze([false, true, true, true, true, true, false]);

/**
 * Each comparator key's own calendar: the one `alignCoveredReturns` pairs on and the
 * coverage caption reads (review WR-01, WR-02), so the two agree by construction.
 */
export const COMPARATOR_CALENDARS = {
  btc: CALENDAR_7D,
  eth: CALENDAR_7D,
  spx: CALENDAR_WEEKDAY,
  gld: CALENDAR_WEEKDAY,
  ief: CALENDAR_WEEKDAY,
} as const satisfies Record<string, WeekdayCalendar>;

const DAY_MS = 86_400_000;

function utcDay(iso: string): number {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
}

/** Days of `gaps` (spans, inclusive both ends) strictly between two dates (Phase 309). */
export function gapDaysBetween(
  gaps: ReadonlyArray<{ start: string; end: string }> | undefined,
  after: string,
  before: string,
): number {
  let days = 0;
  for (const g of gaps ?? []) {
    if (g.end <= after || g.start >= before) continue;
    days += Math.max(0, Math.min(utcDay(g.end), utcDay(before) - 1) - Math.max(utcDay(g.start), utcDay(after) + 1) + 1);
  }
  return days;
}

/** Weekday (0 = Sunday) of a UTC day number; day 0 (1970-01-01) is a Thursday. */
function weekdayOfDay(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

/**
 * Phase 169.5 review WR-01: the ONE "past coverage" rule, shared by
 * `buildComparatorBlock`'s windows (through `coveredToEnd`) and the picker's
 * coverage caption so the two cannot drift. A benchmark is past its coverage when
 * `through` is null, or when a date on the benchmark's OWN `calendar` lies in
 * (`through`, `lastDate`]. A raw-date comparison is wrong for a weekday benchmark
 * against a 7-day strategy ending on a weekend: the Friday close determines every
 * window, and nothing is missing.
 */
export function isPastCoverage(
  through: string | null,
  lastDate: string | undefined,
  calendar: WeekdayCalendar,
): boolean {
  if (through === null) return true;
  if (lastDate === undefined || lastDate <= through) return false;
  const to = utcDay(lastDate);
  for (let day = utcDay(through) + 1; day <= to; day++) {
    if (calendar[weekdayOfDay(day)]) return true;
  }
  return false;
}

/**
 * 194.2 D-05 (194-ZOOM-BENCHMARK-COVERAGE): the START-side mirror of {@link isPastCoverage}.
 * A benchmark starts after a window when a date on the benchmark's OWN `calendar` lies in
 * [`windowStart`, `firstCovered`). A raw-date compare is wrong for the same reason as the end
 * side: a weekday benchmark against a window that opens on a Saturday has its first close the
 * following Monday, and nothing is missing. `firstCovered` is the first strategy date the
 * benchmark has a return for. Null (or an unreadable date) is false here, unlike
 * `isPastCoverage`: with no covered day there is no span to name, so the rail prints no D-05 note.
 * Known limit, shared with the end side: the calendar is Monday to Friday, not an exchange
 * holiday table, so a window opening on a weekday holiday reads one weekday "short".
 */
export function startsAfterCoverage(
  firstCovered: string | null | undefined,
  windowStart: string | undefined,
  calendar: WeekdayCalendar,
): boolean {
  if (typeof firstCovered !== "string" || windowStart === undefined || firstCovered <= windowStart) return false;
  const to = utcDay(firstCovered);
  for (let day = utcDay(windowStart); day < to; day++) {
    if (calendar[weekdayOfDay(day)]) return true;
  }
  return false;
}

/**
 * VROB-03: true when a return point is exactly one day's move ON THE BENCHMARK'S OWN
 * calendar: no date strictly between its previous close (`prevDate`) and its own
 * date falls on a weekday of `calendar`. A bridged missing stored day (BTC with no
 * close on the day between) is false. Never "the previous calendar day": SPX
 * Friday to Monday is one trading day (the weekend is not on its calendar). The
 * walk is {@link isPastCoverage}'s idiom.
 */
function isOneDayMove(point: { date: string; prevDate: string }, calendar: WeekdayCalendar): boolean {
  const to = utcDay(point.date);
  for (let day = utcDay(point.prevDate) + 1; day < to; day++) {
    if (calendar[weekdayOfDay(day)]) return false;
  }
  return true;
}

/** Index of the last element of ascending `xs` that is <= `x`, or -1. */
function lastAtOrBefore(xs: readonly string[], x: string): number {
  let lo = 0;
  let hi = xs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * Phase 169.5 BENCHCOMPARE (D-54, D-58 and its planner amendment, D-64): the ONE
 * coverage-aware, interval-matched alignment of a benchmark onto a strategy's
 * dates. Every comparator (BTC from the database, SPX / ETH / GLD / IEF from
 * their fixtures) goes through it. `dates` are the strategy's dates, ascending.
 *
 * The pairing rule is the Python engine's: Phase 166.4 BENCHALIGN founder decision D-A
 * (with its ratified D-04, D-05 and D-07), as implemented by `_interval_matched_benchmark`
 * in `analytics-service/services/metrics.py`, including its interior-gap review fix
 * (166.4 review WR-01, engine commit d1d1fc077). This helper is its TypeScript
 * application (169.5 D-64, founder ruling 2026-09-27 "Engine's rule; 169.5 follows").
 *
 * Benchmark returns come ONLY from 169.2's one returns rule,
 * `pricesToDailyReturns(prices, dropped)` (a missing close is bridged into one
 * point, a dropped close yields none). A CLOSE at date d exists exactly when
 * `prices` holds a close dated d; a `dropped` date is never a close, and the
 * first close of `prices` IS one: it is 166.4 D-07's base close by construction
 * (the engine reconstructs it from returns as the first return's date minus one
 * day; here it is `prices[0]`). No close is ever synthesised before it.
 *
 * SERIES (the per-day value):
 *   - index 0 is the point dated exactly the first strategy date, the benchmark's
 *     own return for that date (166.4 D-05, D-64). On a SEVEN-DAY calendar only when
 *     that point is a one-day move ({@link isOneDayMove}, VROB-03: a return bridged
 *     across a missing stored day is not one day's return), otherwise null, and
 *     unpaired; on a Monday-to-Friday calendar always (a gap there may be a market
 *     holiday, so the day-one value and pairing stay as at HEAD, review WR-01);
 *   - index k >= 1 is the compounded product of the points dated after strategy
 *     date k-1 and on or before strategy date k, minus one (one point is used
 *     verbatim, as the engine does). When strategy date k-1 has no close, the points
 *     since the last strategy date that has one (or since the first date) are included:
 *     a strategy that skips a trading day and resumes on a weekend would otherwise lose
 *     that day's move from the level (Phase 308). It is null, never 0, when strategy date k
 *     is after `through`, when the benchmark has no close dated strategy date k
 *     (D-58), when the interval holds no point (D-58: an empty product is null),
 *     when no close exists on or before strategy date k-1, or when a `dropped`
 *     date lies after the last close on or before strategy date k-1 and on or
 *     before strategy date k (a corrupt close is never bridged).
 *
 * PAIRING on a Monday-to-Friday calendar (SPX, GLD, IEF; Phase 308, founder 2026-12-24): one
 * observation per trading session. `paired[k]` is true when the series value is non-null and no
 * tiny-base day lies since the previous session; `obsFrom[k]` names the strategy returns the
 * observation compounds, so a weekend's returns belong to the Monday. A session the strategy has
 * no row for joins the next one, and days after the last session wait for the next. Such figures
 * are annualized with 252. The rule below, which drops every interval next to a closed day, left
 * a daily strategy about 200 of the year's 365 days and annualized them as 365.
 *
 * PAIRING on a seven-day calendar (joint metrics and correlations):
 *   - `paired[0]` is true exactly when the index-0 value is non-null (D-64: the
 *     series and the pairing agree at day one, and VROB-03 keeps them agreeing by
 *     nulling a bridged day one rather than leaving a value unpaired);
 *   - `paired[k]`, k >= 1, is true only when the series value is non-null AND the
 *     benchmark has a close dated exactly strategy date k-1 (166.4 D-A and D-04:
 *     both endpoints are closes, whichever leg is sparser) AND the number of
 *     points in (strategy date k-1, strategy date k] equals the number of dates
 *     in that interval falling on a weekday of the benchmark's own calendar
 *     (166.4 review WR-01, d1d1fc077: the engine's `count == expected`). The
 *     calendar is an INPUT, fixed per comparator ({@link COMPARATOR_CALENDARS}). It is
 *     never inferred from `prices` (Phase 169.5 review WR-02 / SFH-M-03): the
 *     route hands in a window trimmed to the strategy's range, and a short window
 *     whose only Saturday is missing would drop Saturday from an inferred
 *     calendar and pair the very Fri-to-Mon interval the engine leaves unpaired
 *     (the engine infers `traded` from the FULL stored series).
 *
 * TINY-BASE DAYS (Phase 308): `tinyBaseDays` are the days the tiny-base rule left out of
 * the strategy series. Such a day has no row, and the next return does NOT span it (it is
 * one day's return), so an interval with one of them strictly between strategy date k-1 and
 * strategy date k is unpaired. A covered day (inside the next return) is never listed, so
 * its interval stays paired. The engine applies the same rule. Only `paired` reads the list.
 *
 * DAYS BETWEEN TWO KEYS (Phase 309): `gaps` are a composite's days no key covers. The next return
 * does not span them either, so such an interval is never paired. It is never `oneDay` either:
 * the benchmark's move over the whole gap is not one day's move. A listed day that has a strategy
 * row is no gap, so the days are counted between adjacent rows.
 *
 * ONE-DAY FLAG (`oneDay`, Phase 283 VROB-03, CONTEXT clarification 2026-12-09): whether a
 * series value may enter the benchmark's OWN per-day statistics. Decided once, here, from
 * the calendar handed in. On a seven-day calendar it is true when every point compounded
 * into the value is a one-day move ({@link isOneDayMove}); a move bridged across a missing
 * stored close is false, yet its value stays in `returns` so the level (cumulative curve,
 * CAGR, drawdown, year returns) is still built from closes. On any other calendar it is
 * true for every non-null value: a Monday-to-Friday calendar has no holiday list, so a gap
 * there may be a market holiday and a real one-trading-day move, and dropping it would be
 * a new wrong number (the bundled SPX series lacks about 31 weekdays, nearly all holidays).
 * It never changes `returns`, `paired`, `through` or `coveredToEnd`.
 *
 * Why the series and the pairing differ (the recorded deviation from reading
 * D-58 as "null after a gap too", and D-64's interior-gap half): nulling an
 * interval that follows or contains a missing close would drop a real move
 * between two real closes from the comparator's cumulative return (for SPX /
 * GLD / IEF against a 7-day strategy, every Friday-to-Monday move), a new wrong
 * number. So the series keeps the move since the last close, and only the
 * 166.4 D-A pairing excludes it. The series value at k >= 1 keeps that move
 * because the series keeps the overlay on level (D-58 amendment); VROB-03 binds
 * the PAIRED, inner-joined figures to the one-day rule.
 *
 * `through` is the last close on or before the strategy's last date.
 * `coveredToEnd` is {@link isPastCoverage}'s negation on the same calendar.
 */
export function alignCoveredReturns(
  prices: readonly DailyPrice[],
  dropped: readonly string[],
  dates: readonly string[],
  calendar: WeekdayCalendar,
  tinyBaseDays: readonly string[] = [],
  gaps?: ReadonlyArray<{ start: string; end: string }>,
): CoveredAlignment {
  const n = dates.length;
  const returns: Array<number | null> = new Array(n).fill(null);
  const paired: boolean[] = new Array(n).fill(false);
  const oneDay: boolean[] = new Array(n).fill(false);
  if (n === 0) return { returns, paired, oneDay, through: null, coveredToEnd: false };
  // VROB-03: only a seven-day calendar can tell a missing close from a market holiday.
  const sevenDay = calendar.every(Boolean);

  const closeDates = prices.map((p) => p.date);
  const closeSet = new Set(closeDates);
  const points = pricesToDailyReturns([...prices], dropped);
  const pointDates = points.map((p) => p.date);

  const lastStrategyDate = dates[n - 1];
  const throughIdx = lastAtOrBefore(closeDates, lastStrategyDate);
  const through = throughIdx >= 0 ? closeDates[throughIdx] : null;

  // Index 0: the benchmark's own return dated the first strategy date.
  const p0 = lastAtOrBefore(pointDates, dates[0]);
  // VROB-03: on a seven-day calendar a bridged move (a missing stored day between its
  // two closes) is not one day's return, so it is neither valued nor paired at day one.
  // A Monday-to-Friday calendar has no holiday list, so a post-holiday day one is a real
  // one-trading-day move and keeps its value and pairing, as at HEAD (review WR-01).
  if (p0 >= 0 && pointDates[p0] === dates[0] && (!sevenDay || isOneDayMove(points[p0], calendar))) {
    returns[0] = points[p0].value;
    paired[0] = true;
    oneDay[0] = true;
  }

  // The last strategy date with a close: every later point is still owed to the series.
  let from = dates[0];
  let sessionIdx = closeSet.has(dates[0]) ? 0 : -1;
  const obsFrom: number[] = new Array(n).fill(0);
  let gapOwed = 0;
  const gapCloses: NonNullable<CoveredAlignment["gapCloses"]> = [];
  for (let k = 1; k < n; k++) {
    const prev = dates[k - 1];
    const cur = dates[k];
    if (through === null || cur > through) continue;
    gapOwed += gapDaysBetween(gaps, prev, cur);
    if (!closeSet.has(cur)) continue;
    const owedFrom = from;
    from = cur;
    const spansGap = gapOwed > 0;
    gapOwed = 0;
    obsFrom[k] = sessionIdx + 1;
    sessionIdx = k;
    if (lastAtOrBefore(closeDates, prev) < 0) continue;
    const baseIdx = Math.max(lastAtOrBefore(closeDates, owedFrom), 0);
    const base = closeDates[baseIdx];
    // A dropped date in (base, cur] means a corrupt close sits inside the move.
    const dIdx = lastAtOrBefore(dropped, cur);
    const corrupt = dIdx >= 0 && dropped[dIdx] > base;
    const lo = lastAtOrBefore(pointDates, owedFrom) + 1;
    const hi = lastAtOrBefore(pointDates, cur);
    for (let i = lo, level = 1; spansGap && i < hi; i++) {
      const day = pointDates[i];
      level *= 1 + points[i].value;
      if (gaps?.some((g) => g.start <= day && day <= g.end)) gapCloses.push({ start: day, end: day, move: corrupt ? null : level - 1 });
    }
    if (corrupt) continue;

    const count = hi - lo + 1;
    if (count <= 0) continue;
    let value: number;
    if (count === 1) {
      value = points[lo].value;
    } else {
      let g = 1;
      for (let i = lo; i <= hi; i++) g *= 1 + points[i].value;
      value = g - 1;
    }
    returns[k] = value;
    let oneDayMove = true;
    if (sevenDay) {
      for (let i = lo; i <= hi; i++) {
        if (!isOneDayMove(points[i], calendar)) {
          oneDayMove = false;
          break;
        }
      }
    }
    oneDay[k] = oneDayMove && !spansGap;

    if (!sevenDay) {
      paired[k] = !spansGap && !tinyBaseDays.some((d) => d > owedFrom && d < cur);
      continue;
    }
    if (!closeSet.has(prev)) continue;
    if (tinyBaseDays.some((d) => d > prev && d < cur)) continue;
    let expected = 0;
    const last = utcDay(cur);
    for (let day = utcDay(prev) + 1; day <= last; day++) if (calendar[weekdayOfDay(day)]) expected++;
    paired[k] = count === expected && !spansGap;
  }

  return {
    returns, paired, oneDay, through,
    coveredToEnd: !isPastCoverage(through, lastStrategyDate, calendar),
    ...(sevenDay ? {} : { obsFrom }),
    ...(gapCloses.length > 0 ? { gapCloses } : {}),
  };
}

/**
 * Phase 308: the daily leg of the paired observations `idx`, each compounded over its own
 * `obsFrom[k]..k` (the value at k itself when `obsFrom` is absent). A leg whose daily returns do
 * not vary stays a constant: a weekend would otherwise give a constant yield a beta.
 */
export function pairedLeg(
  daily: ReadonlyArray<number | null>,
  obsFrom: readonly number[] | undefined,
  idx: readonly number[],
): number[] {
  const at = (i: number) => daily[i] as number;
  if (!obsFrom || dispersion(idx.flatMap((k) => (daily as number[]).slice(obsFrom[k], k + 1)), 0).sd === 0) return idx.map(at);
  return idx.map((k) => {
    let g = 1;
    for (let i = obsFrom[k]; i < k; i++) g *= 1 + at(i);
    return obsFrom[k] === k ? at(k) : g * (1 + at(k)) - 1;
  });
}
