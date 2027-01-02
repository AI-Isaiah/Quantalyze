import type { DailyPoint } from "@/lib/portfolio-math-utils";
import { trailingYearStart } from "./book-glance";

export type BookDrawdown = {
  /** The distance from the last high on each day shown: the last 365 days of the record. */
  days: DailyPoint[];
  /** The same distance on every day of the record. */
  allDays: DailyPoint[];
  /** True when the record is no longer than the days shown. */
  wholeRecord: boolean;
  deepest: number;
  deepestDay: string;
  /** The high the deepest day is measured from; null when the record starts below it. */
  deepestFrom: string | null;
  /** The first day at a new high after the deepest one, or null while it is not recovered. */
  recovered: string | null;
  now: number;
  /** The high today is measured from. */
  nowFrom: string | null;
};

/**
 * The drawdown of the whole record, shown for its last 365 days. A high from before those days
 * still counts: a limit is about the fall from the last high, whenever that was.
 */
export function bookDrawdown(returns: ReadonlyArray<DailyPoint>): BookDrawdown | null {
  if (returns.length < 2) return null;
  const all: { date: string; value: number; from: string | null }[] = [];
  let level = 1;
  let high = 1;
  let highDay: string | null = null;
  for (const d of returns) {
    level *= 1 + d.value;
    if (level >= high) {
      high = level;
      highDay = d.date;
    }
    all.push({ date: d.date, value: level / high - 1, from: highDay });
  }
  if (all.some((d) => !Number.isFinite(d.value))) return null;
  const start = trailingYearStart(all.map((d) => d.date), all[all.length - 1].date) ?? 0;
  const shown = all.slice(start);
  const last = shown[shown.length - 1];
  const at = shown.reduce((low, d, i) => (d.value < shown[low].value ? i : low), 0);
  return {
    days: shown.map(({ date, value }) => ({ date, value })),
    allDays: all.map(({ date, value }) => ({ date, value })),
    wholeRecord: start === 0,
    deepest: shown[at].value,
    deepestDay: shown[at].date,
    deepestFrom: shown[at].from,
    recovered: shown.slice(at + 1).find((d) => d.value === 0)?.date ?? null,
    now: last.value,
    nowFrom: last.from,
  };
}
