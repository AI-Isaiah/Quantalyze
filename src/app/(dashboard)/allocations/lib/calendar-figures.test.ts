import { describe, it, expect } from "vitest";
import { calendarFigures, calendarFiguresAlongside } from "./calendar-figures";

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

// The "vs current allocation" side: a delta is only a delta over one period.
describe("calendarFiguresAlongside (311 review)", () => {
  // The book loses 15 % in February 2026, 3 % in October 2026, gains 10 % in November.
  const book = (from: string, days: number) =>
    series(from, days, (d) =>
      d === "2026-02-10" ? -0.15 : d === "2026-10-10" ? -0.03 : d === "2026-11-10" ? 0.1 : 0,
    );
  const flat = (from: string, days: number) => series(from, days, () => 0.001);
  const wholeBook = book("2025-01-01", 720); // to 2026-12-21

  it("ends on the scenario's last day, not on the book's", () => {
    // Scenario to 2026-06-30: the book's October and November days are not in it.
    const f = calendarFiguresAlongside(wholeBook, flat("2025-01-01", 546));
    expect(f.ytd_twr).toBeCloseTo(-0.15, 12);
    expect(f.max_drawdown_12m).toBeCloseTo(-0.15, 12);
  });

  it("measures the drawdown over the scenario's own months, not over the book's year", () => {
    // Scenario from 2026-09-01: February's -15 % is before it.
    const f = calendarFiguresAlongside(wholeBook, flat("2026-09-01", 112));
    expect(f.max_drawdown_12m).toBeCloseTo(-0.03, 12);
  });

  it("a book that ended months before the scenario has no figure to compare", () => {
    expect(calendarFiguresAlongside(book("2025-01-01", 526), flat("2025-01-01", 720))).toEqual({
      ytd_twr: null,
      max_drawdown_12m: null,
    });
  });

  it("a book one day behind still compares", () => {
    const f = calendarFiguresAlongside(book("2025-01-01", 719), flat("2025-01-01", 720));
    expect(f.ytd_twr).not.toBeNull();
    expect(f.max_drawdown_12m).not.toBeNull();
  });

  it("a book that starts after the scenario has no drawdown over the same period", () => {
    const f = calendarFiguresAlongside(book("2026-07-01", 174), flat("2026-01-01", 355));
    expect(f).toEqual({ ytd_twr: null, max_drawdown_12m: null });
  });

  it("no scenario series, no figure", () => {
    expect(calendarFiguresAlongside(wholeBook, []).ytd_twr).toBeNull();
  });
});
