import { describe, it, expect } from "vitest";
import { alignCoveredReturns, CALENDAR_7D, COMPARATOR_CALENDARS } from "./align";

/**
 * The interval-pairing rule these cases pin is Phase 166.4 BENCHALIGN founder decision D-A
 * (with its ratified D-05 day one and D-07 base close, and the engine's interior-gap fix
 * d1d1fc077, 166.4 review WR-01), applied in TypeScript by Phase 169.5 (169.5-CONTEXT D-63,
 * D-64). Rewritten 2026-09-30 (169.5-01, B3): the old helper filled an uncovered day with a
 * 0% return; a gap is null here, never 0 (169 D-09, 169.5 D-54, D-58, D-64).
 */
describe("alignCoveredReturns", () => {
  it("a BTC close missing AT a strategy date: that date is null, the next carries the move in the series, unpaired", () => {
    const prices = [
      { date: "2024-01-01", close: 100 },
      { date: "2024-01-03", close: 110 },
    ];
    const a = alignCoveredReturns(prices, [], ["2024-01-01", "2024-01-02", "2024-01-03"], CALENDAR_7D);
    expect(a.returns[0]).toBeNull(); // no close before 01-01 (D-64 day one)
    expect(a.returns[1]).toBeNull(); // no close dated 01-02 (D-58)
    expect(a.returns[2]).toBeCloseTo(0.1, 12); // the move between two real closes (D-58 amendment)
    expect(a.paired).toEqual([false, false, false]);
  });

  it("a lone close has no prior close: day one is null, never 0", () => {
    const a = alignCoveredReturns([{ date: "2024-01-01", close: 50 }], [], ["2024-01-01"], CALENDAR_7D);
    expect(a.returns).toEqual([null]);
    expect(a.paired).toEqual([false]);
  });

  it("day one with a close before it is the benchmark's own return for that date, paired (D-64, 166.4 D-05)", () => {
    const a = alignCoveredReturns(
      [
        { date: "2023-12-31", close: 40 },
        { date: "2024-01-01", close: 50 },
      ],
      [],
      ["2024-01-01"],
      CALENDAR_7D,
    );
    expect(a.returns[0]).toBeCloseTo(0.25, 12);
    expect(a.paired).toEqual([true]);
  });

  it("day one whose previous close is missing: the bridged two-day move is not paired (VROB-03)", () => {
    // 2023-12-31 has no stored close, so the point dated 2024-01-01 is the 2023-12-30 to
    // 2024-01-01 move (two calendar days on a 7-day market): never one day's return.
    // Expected values come from the price ratio, not from the function under test.
    const a = alignCoveredReturns(
      [
        { date: "2023-12-30", close: 40 },
        { date: "2024-01-01", close: 50 },
        { date: "2024-01-02", close: 55 },
      ],
      [],
      ["2024-01-01", "2024-01-02"],
      CALENDAR_7D,
    );
    expect(a.paired[0]).toBe(false);
    expect(a.returns[0]).toBeNull();
    expect(a.paired[1]).toBe(true);
    expect(a.returns[1]).toBeCloseTo(55 / 50 - 1, 12);
  });

  it("a weekday comparator's Friday-to-Monday move on a Monday first date is one day on its own calendar, still paired (VROB-03, RESEARCH Pitfall 8)", () => {
    // 2024-01-05 is a Friday, 2024-01-08 a Monday: SPX has no Saturday or Sunday close.
    const a = alignCoveredReturns(
      [
        { date: "2024-01-05", close: 4700 },
        { date: "2024-01-08", close: 4750 },
      ],
      [],
      ["2024-01-08"],
      COMPARATOR_CALENDARS.spx,
    );
    expect(a.paired).toEqual([true]);
    expect(a.returns[0]).toBeCloseTo(4750 / 4700 - 1, 12);
  });

  it("day one whose previous close was DROPPED (corrupt): no point at all, so unpaired and null; the one-day rule did not re-admit it (VROB-03)", () => {
    // 2024-01-01 is stored corrupt (in `dropped`, not in `prices`): the bridge refuses a
    // pair whose span holds a dropped date, so the first date carries no point.
    const a = alignCoveredReturns(
      [
        { date: "2023-12-31", close: 40 },
        { date: "2024-01-02", close: 55 },
      ],
      ["2024-01-01"],
      ["2024-01-02"],
      CALENDAR_7D,
    );
    expect(a.paired).toEqual([false]);
    expect(a.returns).toEqual([null]);
  });

  it("the prior close unavailable: both indices null (D-09, D-54, D-64)", () => {
    const a = alignCoveredReturns([{ date: "2024-01-02", close: 100 }], [], ["2024-01-01", "2024-01-02"], CALENDAR_7D);
    expect(a.returns).toEqual([null, null]);
    expect(a.paired).toEqual([false, false]);
  });

  it("a day missing INTERIOR to one interval (weekday strategy, BTC Saturday missing): exact Monday/Friday ratio, NOT paired (d1d1fc077)", () => {
    // 2024-01-05 is a Friday, 2024-01-08 a Monday. BTC's calendar is all seven days,
    // passed in (review WR-02), never inferred from these closes.
    const prices = [
      ...["2023-12-30", "2023-12-31", "2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"].map((date, i) => ({
        date,
        close: 90 + i,
      })),
      { date: "2024-01-05", close: 100 },
      { date: "2024-01-07", close: 104 },
      { date: "2024-01-08", close: 98 },
    ];
    const a = alignCoveredReturns(prices, [], ["2024-01-05", "2024-01-08"], CALENDAR_7D);
    expect(a.returns[1]).toBeCloseTo(98 / 100 - 1, 12);
    expect(a.paired[1]).toBe(false);
  });

  it("309: an interval holding a composite's days between two keys keeps its value and is NOT paired", () => {
    const prices = ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"].map((date, i) => ({ date, close: 100 + i }));
    const dates = ["2024-01-01", "2024-01-04"];
    const gap = [{ start: "2024-01-02", end: "2024-01-03" }];
    const a = alignCoveredReturns(prices, [], dates, CALENDAR_7D, [], gap);
    expect(a.returns[1]).toBeCloseTo(0.03, 12);
    expect(a.paired[1]).toBe(false);
    expect(a.oneDay[1]).toBe(false);
    const noGap = alignCoveredReturns(prices, [], dates, CALENDAR_7D);
    expect([noGap.paired[1], noGap.oneDay[1]]).toEqual([true, true]);
    // The same on a Monday-to-Friday calendar, whose pairing has its own branch.
    expect(alignCoveredReturns(prices, [], dates, COMPARATOR_CALENDARS.spx, [], gap).paired[1]).toBe(false);
    expect(alignCoveredReturns(prices, [], dates, COMPARATOR_CALENDARS.spx).paired[1]).toBe(true);
  });

  it("309: a listed gap day that still has a row is no gap, on a Monday-to-Friday calendar too", () => {
    // Fri 5 Jan to Tue 9 Jan with a row on every day; the spans list the weekend, whose rows were kept.
    const dates = ["2024-01-05", "2024-01-06", "2024-01-07", "2024-01-08", "2024-01-09"];
    const prices = ["2024-01-04", "2024-01-05", "2024-01-08", "2024-01-09"].map((date, i) => ({ date, close: 100 + i }));
    const weekend = [{ start: "2024-01-06", end: "2024-01-07" }];
    const spx = COMPARATOR_CALENDARS.spx;
    expect(alignCoveredReturns(prices, [], dates, spx, [], weekend).paired).toEqual([true, false, false, true, true]);
    // Sunday's row gone: Monday's return covers one day, the close moved over a day no key covers.
    // Tuesday starts from Monday's close and is paired again.
    const noSunday = dates.filter((d) => d !== "2024-01-07");
    expect(alignCoveredReturns(prices, [], noSunday, spx, [], weekend).paired).toEqual([true, false, false, true]);
  });

  it("review WR-02 / SFH-M-03: the calendar is BTC's seven days even when the window's only Saturday is missing", () => {
    // Weekday strategy Thu 2025-01-02, Fri 01-03, Mon 01-06, Tue 01-07. BTC closes daily
    // from 2025-01-01 with Saturday 01-04 missing, and the window holds no other Saturday.
    // Inferring the calendar from these closes would drop Saturday, so (Fri, Mon] would
    // expect 2 points, find 2 (Sunday bridges Fri->Sun) and pair. The engine infers from
    // BTC's full stored history, expects 3, and leaves it unpaired.
    const prices = [
      { date: "2025-01-01", close: 100 },
      { date: "2025-01-02", close: 101 },
      { date: "2025-01-03", close: 103 },
      { date: "2025-01-05", close: 99 },
      { date: "2025-01-06", close: 102 },
      { date: "2025-01-07", close: 104 },
    ];
    const a = alignCoveredReturns(prices, [], ["2025-01-02", "2025-01-03", "2025-01-06", "2025-01-07"], CALENDAR_7D);
    expect(a.paired).toEqual([true, true, false, true]);
    expect(a.returns[2]).toBeCloseTo(102 / 103 - 1, 12); // the series keeps the real move (D-64(2))
  });

  it("the base close (166.4 D-07): a strategy date equal to the first close pairs the next interval", () => {
    const prices = [
      { date: "2024-01-02", close: 100 },
      { date: "2024-01-03", close: 105 },
    ];
    const a = alignCoveredReturns(prices, [], ["2024-01-01", "2024-01-02", "2024-01-03"], CALENDAR_7D);
    expect(a.returns.slice(0, 2)).toEqual([null, null]);
    expect(a.returns[2]).toBeCloseTo(0.05, 12);
    expect(a.paired).toEqual([false, false, true]);
  });

  it("null past `through`, and `through` is the last close on or before the strategy's last date", () => {
    const prices = [
      { date: "2024-01-01", close: 100 },
      { date: "2024-01-02", close: 101 },
      { date: "2024-01-03", close: 102 },
    ];
    const a = alignCoveredReturns(prices, [], ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"], CALENDAR_7D);
    expect(a.through).toBe("2024-01-03");
    expect(a.returns[2]).toBeNull();
    expect(a.returns[3]).toBeNull();
    expect(a.paired.slice(2)).toEqual([false, false]);
  });
});

describe("tinyBaseDays: the return after a left-out stretch is unpaired (Phase 308)", () => {
  // Closes 100, 102, 90, 80, 70, 77 on 01-01 to 01-06; the strategy has rows on 01-02 and 01-05 on.
  const prices = [100, 102, 90, 80, 70, 77].map((close, i) => ({ date: `2025-01-0${i + 1}`, close }));
  const dates = ["2025-01-02", "2025-01-05", "2025-01-06"];

  it("one listed day inside the interval unpairs it; the series, the one-day flag and the next interval keep", () => {
    for (const tiny of [["2025-01-03", "2025-01-04"], ["2025-01-03"], ["2025-01-04"]]) {
      const a = alignCoveredReturns(prices, [], dates, CALENDAR_7D, tiny);
      expect(a.paired).toEqual([true, false, true]);
      expect(a.returns[1]).toBeCloseTo(70 / 102 - 1, 12);
      expect(a.returns[2]).toBeCloseTo(0.1, 12);
      expect(a.oneDay).toEqual([true, true, true]);
    }
  });

  it("a covered day (absent, not listed) keeps its pairing over the whole interval", () => {
    const a = alignCoveredReturns(prices, [], dates, CALENDAR_7D);
    expect(a.paired).toEqual([true, true, true]);
    expect(a.returns[1]).toBeCloseTo(70 / 102 - 1, 12);
  });

  it("a listed day that has a row of its own, or lies outside the interval, unpairs nothing", () => {
    const listed = ["2025-01-01", "2025-01-02", "2025-01-05", "2025-01-06"];
    expect(alignCoveredReturns(prices, [], dates, CALENDAR_7D, listed).paired).toEqual([true, true, true]);
  });
});

describe("isPastCoverage (169.5 review WR-01)", () => {
  it("reads the gap on the benchmark's own calendar, not by raw date", async () => {
    const { isPastCoverage, CALENDAR_7D, CALENDAR_WEEKDAY } = await import("./align");
    // Fri 2025-03-14 -> Sun 2025-03-16: nothing missing for a weekday market, two days for a 7-day one.
    expect(isPastCoverage("2025-03-14", "2025-03-16", CALENDAR_WEEKDAY)).toBe(false);
    expect(isPastCoverage("2025-03-14", "2025-03-16", CALENDAR_7D)).toBe(true);
    // Fri -> Mon is a missing weekday close.
    expect(isPastCoverage("2025-03-14", "2025-03-17", CALENDAR_WEEKDAY)).toBe(true);
    expect(isPastCoverage("2025-03-16", "2025-03-16", CALENDAR_7D)).toBe(false);
    expect(isPastCoverage(null, "2025-03-16", CALENDAR_7D)).toBe(true);
  });
});

/**
 * 194.2 D-05 (194-ZOOM-BENCHMARK-COVERAGE). WHY: the zoomed rail says "its data starts after this
 * range" only when the benchmark really has a day missing at the front. A weekday benchmark against a
 * window that opens on a weekend has no close until Monday by construction, so a raw-date compare
 * would print a false "starts after" for SPX, GLD and IEF. Dates: 2026-02-28 is a Saturday,
 * 2026-03-01 a Sunday, 2026-03-02 a Monday, 2026-03-03 a Tuesday.
 */
describe("startsAfterCoverage (194.2 D-05)", () => {
  it("a weekday benchmark whose first covered day is the Monday after a Saturday window start is NOT short", async () => {
    const { startsAfterCoverage, CALENDAR_WEEKDAY } = await import("./align");
    expect(startsAfterCoverage("2026-03-02", "2026-02-28", CALENDAR_WEEKDAY)).toBe(false);
    // Sunday start, Monday first close: the same.
    expect(startsAfterCoverage("2026-03-02", "2026-03-01", CALENDAR_WEEKDAY)).toBe(false);
  });

  it("a weekday benchmark that skips a real weekday after the window start IS short", async () => {
    const { startsAfterCoverage, CALENDAR_WEEKDAY } = await import("./align");
    // Saturday start, first close Tuesday: Monday is missing.
    expect(startsAfterCoverage("2026-03-03", "2026-02-28", CALENDAR_WEEKDAY)).toBe(true);
  });

  it("a 7-day benchmark (BTC) starting two days after the window start IS short", async () => {
    const { startsAfterCoverage, CALENDAR_7D } = await import("./align");
    expect(startsAfterCoverage("2026-03-03", "2026-03-01", CALENDAR_7D)).toBe(true);
    // One day late is already a missing BTC day.
    expect(startsAfterCoverage("2026-03-02", "2026-03-01", CALENDAR_7D)).toBe(true);
  });

  it("first covered on the window start, an absent first covered day, or a window start after it is never short", async () => {
    const { startsAfterCoverage, CALENDAR_7D } = await import("./align");
    expect(startsAfterCoverage("2026-03-01", "2026-03-01", CALENDAR_7D)).toBe(false);
    expect(startsAfterCoverage(null, "2026-03-01", CALENDAR_7D)).toBe(false);
    expect(startsAfterCoverage(undefined, "2026-03-01", CALENDAR_7D)).toBe(false);
    expect(startsAfterCoverage("2026-03-01", "2026-03-05", CALENDAR_7D)).toBe(false);
    expect(startsAfterCoverage("2026-03-03", undefined, CALENDAR_7D)).toBe(false);
  });
});

/**
 * VROB-03 (Phase 283, plan 08): `oneDay[k]` says whether the value at index k may enter the
 * benchmark's OWN per-day statistics. On a seven-day calendar a missing stored close is a
 * missing close, so a move bridged across it is not one day. On a Monday-to-Friday calendar
 * (no holiday list) a gap may be a real one-trading-day move, so every non-null value counts
 * (CONTEXT, VROB-03 Q4 clarification 2026-12-09, its scope sentence).
 */
describe("oneDay: the benchmark's own per-day flag (VROB-03, 283)", () => {
  const DAY = 86_400_000;
  const addDays = (d: string, n: number) =>
    new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

  it("seven-day calendar: a move bridged across a missing stored close is not one day, yet its value stays in returns", () => {
    const dates = Array.from({ length: 40 }, (_, i) => addDays("2024-01-01", i)); // to 2024-02-09
    const missing = "2024-01-10";
    const stored = Array.from({ length: 41 }, (_, i) => addDays("2023-12-31", i))
      .filter((d) => d !== missing)
      .map((date, i) => ({ date, close: 100 + i * 1.3 + (i % 4 === 0 ? 2 : 0) }));
    const a = alignCoveredReturns(stored, [], dates, CALENDAR_7D);

    const iMissing = dates.indexOf("2024-01-10");
    const iBridged = dates.indexOf("2024-01-11");
    expect([iMissing, iBridged]).toEqual([9, 10]);
    expect(a.oneDay).toHaveLength(dates.length);
    expect(a.returns[iMissing]).toBeNull();
    expect(a.oneDay[iMissing]).toBe(false);
    // The bridged move stays in the series (the level), written from the closes.
    const c = (d: string) => stored.find((p) => p.date === d)!.close;
    expect(a.returns[iBridged]).toBeCloseTo(c("2024-01-11") / c("2024-01-09") - 1, 12);
    expect(a.oneDay[iBridged]).toBe(false);
    // Every other non-null value is a one-day move.
    for (let k = 0; k < dates.length; k++) {
      if (k === iMissing || k === iBridged) continue;
      expect(a.returns[k], dates[k]).not.toBeNull();
      expect(a.oneDay[k], dates[k]).toBe(true);
    }
    // The pairing rule is unchanged by the flag.
    expect(a.paired.map((p, k) => (p ? -1 : k)).filter((k) => k >= 0)).toEqual([iMissing, iBridged]);
  });

  it("oneDay is never true where returns is null", () => {
    const dates = ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"];
    const stored = [
      { date: "2024-01-01", close: 100 },
      { date: "2024-01-03", close: 103 },
    ];
    const a = alignCoveredReturns(stored, [], dates, CALENDAR_7D);
    expect(a.oneDay).toHaveLength(dates.length);
    a.returns.forEach((r, k) => {
      if (r == null) expect(a.oneDay[k], dates[k]).toBe(false);
    });
  });

  it("Monday-to-Friday calendar: a move over a weekday without a close (a market holiday) is kept, so the comparator's own figures do not move", () => {
    // Friday 2024-01-12 .. Tuesday 2024-01-16; Monday 2024-01-15 has no close.
    const dates = ["2024-01-12", "2024-01-13", "2024-01-14", "2024-01-15", "2024-01-16"];
    const stored = [
      { date: "2024-01-11", close: 100 },
      { date: "2024-01-12", close: 101 },
      { date: "2024-01-16", close: 103 },
    ];
    const a = alignCoveredReturns(stored, [], dates, COMPARATOR_CALENDARS.spx);
    expect(a.returns[0]).toBeCloseTo(101 / 100 - 1, 12);
    expect(a.oneDay[0]).toBe(true);
    expect(a.returns[4]).toBeCloseTo(103 / 101 - 1, 12);
    expect(a.paired[4]).toBe(true); // one session since Friday (Phase 308)
    expect(a.obsFrom![4]).toBe(1); // it holds the strategy's returns from Saturday on
    expect(a.oneDay[4]).toBe(true); // no holiday list on a weekday calendar
  });

  it("Monday-to-Friday calendar: a first strategy date right after a market holiday keeps its day-one value, paired, as at the base commit (review WR-01)", () => {
    // Fri 2024-01-12 close, Mon 2024-01-15 (MLK holiday) has no close, first strategy
    // date Tue 2024-01-16. The Fri-to-Tue move is a real one-trading-day move; the
    // comparator's own figures stay as at HEAD, so day one is neither nulled nor unpaired.
    const a = alignCoveredReturns(
      [
        { date: "2024-01-12", close: 101 },
        { date: "2024-01-16", close: 103 },
        { date: "2024-01-17", close: 104 },
      ],
      [],
      ["2024-01-16", "2024-01-17"],
      COMPARATOR_CALENDARS.spx,
    );
    expect(a.returns[0]).toBeCloseTo(103 / 101 - 1, 12);
    expect(a.paired[0]).toBe(true);
    expect(a.oneDay[0]).toBe(true);
    expect(a.returns[1]).toBeCloseTo(104 / 103 - 1, 12);
  });

  it("a strategy that skips a trading day and resumes on a day without a close loses no move of the comparator (Phase 308)", () => {
    // Closes Wed 2024-01-10 to Tue 2024-01-16 (Monday was a holiday). The strategy has no Friday row, and
    // its next rows are Saturday to Monday. Friday's move belongs to Tuesday, the next day with a close.
    const stored = [
      { date: "2024-01-10", close: 100 },
      { date: "2024-01-11", close: 101 },
      { date: "2024-01-12", close: 110 },
      { date: "2024-01-16", close: 112 },
      { date: "2024-01-17", close: 113 },
    ];
    const dates = ["2024-01-11", "2024-01-13", "2024-01-14", "2024-01-15", "2024-01-16", "2024-01-17"];
    const a = alignCoveredReturns(stored, [], dates, COMPARATOR_CALENDARS.spx);
    expect(a.returns.slice(1, 4)).toEqual([null, null, null]);
    expect(a.returns[4]).toBeCloseTo(112 / 101 - 1, 12);
    expect(a.paired).toEqual([true, false, false, false, true, true]);
    const level = a.returns.reduce<number>((g, r) => g * (1 + (r ?? 0)), 1);
    expect(level).toBeCloseTo(113 / 100, 12); // the level is the last close over the first base close
  });
});
