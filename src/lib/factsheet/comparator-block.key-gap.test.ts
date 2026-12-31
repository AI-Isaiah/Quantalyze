import { describe, expect, it } from "vitest";
import { alignCoveredReturns, COMPARATOR_CALENDARS } from "./align";
import { buildComparatorBlock } from "./comparator-block";
import { cumEq } from "./compute";

/**
 * Phase 309: a composite's days between two keys count in the strategy's longest drawdown, so
 * the benchmark beside it counts its OWN days there (every day for BTC, sessions for the S&P).
 */
const DAY = 86_400_000;
const span = (a: string, b: string) =>
  Array.from({ length: (Date.parse(b) - Date.parse(a)) / DAY + 1 }, (_, i) => new Date(Date.parse(a) + i * DAY).toISOString().slice(0, 10));

type Opts = { gaps?: Array<{ start: string; end: string }>; window1y?: number; close?: (date: string) => number; dropped?: string[] };

function block(key: "btc" | "spx", dates: string[], closes: string[], { gaps, window1y, close, dropped = [] }: Opts = {}) {
  // By default the first strategy date closes at the peak and every later close is below it.
  const prices = closes
    .filter((d) => COMPARATOR_CALENDARS[key][new Date(`${d}T00:00:00Z`).getUTCDay()])
    .filter((d) => !dropped.includes(d))
    .map((date, i) => ({ date, close: close?.(date) ?? (date <= dates[0] ? 100 : 80 + (i % 2)) }));
  const al = alignCoveredReturns(prices, dropped, dates, COMPARATOR_CALENDARS[key], [], gaps);
  const strat = dates.map((_, i) => (i % 2 ? 0.01 : -0.01));
  return buildComparatorBlock(key, key, al, strat, cumEq(strat), dates, 0.2, 30, 30, 365, 365, null, null, window1y);
}

describe("a benchmark beside a composite with days between two keys (309)", () => {
  // Mon 1 to Fri 5 Jan, no key from Sat 6 to Sun 14, Mon 15 to Wed 17 Jan 2024.
  const dates = [...span("2024-01-01", "2024-01-05"), ...span("2024-01-15", "2024-01-17")];
  const closes = span("2023-12-29", "2024-01-17");
  const gaps = [{ start: "2024-01-06", end: "2024-01-14" }];

  it("its longest drawdown goes on through the gap, in its own days", () => {
    // 7 rows below the peak + 9 calendar days, or + the 5 sessions of 8 to 12 January.
    expect(block("btc", dates, closes, { gaps }).summary!.longest_dd).toBe(16);
    expect(block("spx", dates, closes, { gaps }).summary!.longest_dd).toBe(12);
    // Without the spans (a single key, a CSV) the count is the rows, as it was.
    expect(block("btc", dates, closes).summary!.longest_dd).toBe(7);
    // A listed gap day that has a row is counted once, by its row.
    expect(block("btc", span("2024-01-01", "2024-01-17"), closes, { gaps }).summary!.longest_dd).toBe(16);
    expect(block("spx", span("2024-01-01", "2024-01-17"), closes, { gaps }).summary!.longest_dd).toBe(12);
  });

  it("a recovery or a fall inside the gap is read off its closes, not assumed", () => {
    // Below the 1 January peak from the 2nd to the 9th, a new high on the 10th, below that to the end.
    const recovers = (d: string) => (d <= "2024-01-01" ? 100 : d < "2024-01-10" ? 80 : d === "2024-01-10" ? 120 : 90);
    expect(block("btc", dates, closes, { gaps, close: recovers }).summary!.longest_dd).toBe(8);
    // Level to 9 January, below that from the 10th: 8 calendar days, or 6 sessions, to the 17th.
    const falls = (d: string) => (d < "2024-01-10" ? 100 : 80);
    expect(block("btc", dates, closes, { gaps, close: falls }).summary!.longest_dd).toBe(8);
    expect(block("spx", dates, closes, { gaps, close: falls }).summary!.longest_dd).toBe(6);
    // Only the day count reads the closes in the gap.
    const { longest_dd: _with, ...rest } = block("btc", dates, closes, { gaps, close: recovers }).summary!;
    const { longest_dd: _without, ...plain } = block("btc", dates, closes, { close: recovers }).summary!;
    expect({ cagr: rest.cagr, cum: rest.cum_ret, dd: rest.max_dd }).toEqual({ cagr: plain.cagr, cum: plain.cum_ret, dd: plain.max_dd });
  });

  it("its 1y line asks for the same 60 returns after a gap of a year", () => {
    const rows = [...span("2023-01-01", "2024-01-31"), ...span("2025-02-05", "2025-04-20")];
    const all = span("2022-12-31", "2025-04-20");
    const year = [{ start: "2024-02-01", end: "2025-02-04" }];
    // An unusable close inside the gap changes nothing: the window still holds the gap.
    for (const dropped of [[], ["2024-06-10"]]) {
      const vol = block("btc", rows, all, { gaps: year, window1y: 365, dropped }).rollingVol1y!;
      // 5 February's own move spans the gap and is no one-day return, so the 60th is on 6 April.
      expect(vol[rows.indexOf("2025-04-05")]).toBeNull();
      expect(vol[rows.indexOf("2025-04-06")]).not.toBeNull();
    }
    expect(block("btc", rows, all, { window1y: 365 }).rollingVol1y![rows.indexOf("2025-02-07")]).not.toBeNull();
  });
});
