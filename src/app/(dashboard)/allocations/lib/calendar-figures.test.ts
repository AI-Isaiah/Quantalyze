import { describe, it, expect } from "vitest";
import { calendarFigures } from "./calendar-figures";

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

  it("no series, one day, or an unreadable return gives no figure", () => {
    const none = { ytd_twr: null, max_drawdown_12m: null };
    expect(calendarFigures([])).toEqual(none);
    expect(calendarFigures(series("2026-01-01", 1, () => 0.1))).toEqual(none);
    expect(calendarFigures(series("2026-01-01", 30, () => NaN))).toEqual(none);
  });
});
