import { describe, it, expect } from "vitest";
import { buildPerKeyStrategyForBuilderSet } from "./scenario-adapter";
import { calendarFigures, currentAllocationOver } from "./calendar-figures";

/** `days` consecutive days from `from`, each returning `value(date)`. */
function series(from: string, days: number, value: (date: string) => number) {
  const t0 = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(t0 + i * 86_400_000).toISOString().slice(0, 10);
    return { date, value: value(date) };
  });
}

describe("calendarFigures (311 D-02)", () => {
  it("year-to-date leaves out last year's returns", () => {
    // +50 % on one day of last year, +10 % on one day of this year.
    const s = series("2025-11-18", 400, (d) =>
      d === "2025-12-01" ? 0.5 : d === "2026-06-01" ? 0.1 : 0,
    );
    expect(calendarFigures(s).ytd_twr).toBeCloseTo(0.1, 12);
  });

  it("a series that starts after 1 January has no year-to-date", () => {
    expect(calendarFigures(series("2026-03-01", 100, () => 0.01)).ytd_twr).toBeNull();
  });

  it("the 12-month drawdown leaves out an older, deeper one", () => {
    const s = series("2024-01-01", 1000, (d) =>
      d === "2024-02-01" ? -0.6 : d === "2026-06-01" ? -0.2 : 0,
    );
    expect(calendarFigures(s).max_drawdown_12m).toBeCloseTo(-0.2, 12);
  });

  it("a series shorter than 12 months says from which day its drawdown is measured", () => {
    const year = calendarFigures(series("2025-01-01", 400, () => 0.001));
    expect(year.max_drawdown_since).toBeUndefined();
    const short = calendarFigures(
      series("2026-09-01", 112, (d) => (d === "2026-10-10" ? -0.03 : 0)),
    );
    expect(short.max_drawdown_12m).toBeCloseTo(-0.03, 12);
    expect(short.max_drawdown_since).toBe("2026-09-01");
  });

  it("no series, one day, or an unreadable return gives no figure", () => {
    const none = { ytd_twr: null, max_drawdown_12m: null };
    expect(calendarFigures([])).toEqual(none);
    expect(calendarFigures(series("2026-01-01", 1, () => 0.1))).toEqual(none);
    expect(calendarFigures(series("2026-01-01", 30, () => NaN))).toEqual(none);
  });
});

// The "vs current allocation" side: a difference is only one over a single period.
describe("currentAllocationOver", () => {
  // Loses 15 % in February 2026 and 3 % in October 2026.
  const wave = (from: string, days: number) =>
    series(from, days, (d) =>
      d === "2026-02-10" ? -0.15 : d === "2026-10-10" ? -0.03 : Number(d.slice(8)) % 2 ? 0.001 : 0.0005,
    );
  const flat = (from: string, days: number) =>
    series(from, days, (d) => (Number(d.slice(8)) % 3 ? 0.001 : -0.0005));
  const book = (keys: Record<string, ReturnType<typeof series>>, equity: Record<string, number>) =>
    buildPerKeyStrategyForBuilderSet(keys, equity, new Map());
  const over = (start: string, end: string, last_day = end) => ({ start, end, last_day });
  const one = book({ a: wave("2025-01-01", 720) }, { a: 100 });

  it("measures only the scenario's period, not the whole record", () => {
    const f = currentAllocationOver(one, over("2026-09-01", "2026-12-21"))!;
    expect(f.max_drawdown).toBeCloseTo(-0.03, 4);
    expect(f.max_drawdown_12m).toBeCloseTo(-0.03, 4);
    expect(f.n).toBe(112);
  });

  it("a key with weight that misses part of the period leaves no figure at all", () => {
    const two = book({ a: wave("2025-01-01", 720), b: flat("2026-10-01", 82) }, { a: 100, b: 50 });
    expect(currentAllocationOver(two, over("2026-09-01", "2026-12-21"))).toBeNull();
    expect(currentAllocationOver(two, over("2026-10-01", "2026-12-21"))).not.toBeNull();
  });

  it("a key without weight changes no return, so only the correlation needs it", () => {
    const two = book({ a: wave("2025-01-01", 720), b: flat("2026-10-01", 82) }, { a: 100, b: 0 });
    const f = currentAllocationOver(two, over("2026-09-01", "2026-12-21"))!;
    expect(f.twr).toBe(currentAllocationOver(one, over("2026-09-01", "2026-12-21"))!.twr);
    expect(f.avg_pairwise_correlation).toBeNull();
    expect(
      currentAllocationOver(two, over("2026-10-01", "2026-12-21"))!.avg_pairwise_correlation,
    ).not.toBeNull();
  });

  it("does not compare the year-to-date of two different years", () => {
    const f = currentAllocationOver(one, over("2025-01-01", "2026-01-02", "2025-12-31"))!;
    expect(f.ytd_twr).toBeNull();
    expect(f.max_drawdown_12m).not.toBeNull();
  });

  it("no scenario period or no book, no figure", () => {
    expect(currentAllocationOver(one, { start: null, end: null })).toBeNull();
    expect(currentAllocationOver(book({}, {}), over("2026-09-01", "2026-12-21"))).toBeNull();
  });
});
