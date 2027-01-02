import { describe, expect, it } from "vitest";
import { formatDay } from "@/lib/utils";
import { drawdownSentence, drawdownTicks } from "../widgets/risk/BookDrawdown";
import { bookDrawdown } from "./book-drawdown";

const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const series = (values: number[]) => values.map((value, i) => ({ date: day(i), value }));

describe("bookDrawdown", () => {
  it("names the high, the deepest day, the recovery and where it stands now", () => {
    // Levels: 1.1, 0.99, 0.88, 1.1, 1.045. High 1.1, so -10%, -20%, 0, -5%.
    const dd = bookDrawdown(series([0.1, -0.1, 0.88 / 0.99 - 1, 0.25, -0.05]));
    expect(dd?.deepest).toBeCloseTo(-0.2, 10);
    expect(dd).toMatchObject({ deepestDay: day(2), deepestFrom: day(0), nowFrom: expect.any(String), wholeRecord: true });
    expect(dd?.now).toBeCloseTo(-0.05, 10);
  });

  it("not recovered: there is no recovery day", () => {
    expect(bookDrawdown(series([0.1, -0.1, 0.02]))?.recovered).toBeNull();
    expect(bookDrawdown(series([0.1, -0.1, 0.5]))?.recovered).toBe(day(2));
  });

  it("a fall from the first day is measured from the start, with no high to name", () => {
    const dd = bookDrawdown(series([-0.1, 0]));
    expect(dd).toMatchObject({ deepestFrom: null, nowFrom: null });
    expect(dd?.now).toBeCloseTo(-0.1, 10);
  });

  // A limit is about the fall from the last high. Resetting the high at the window's first day would
  // show an account that lost 30% two years ago as "at its high".
  it("a high older than the 365 days shown still counts", () => {
    const dd = bookDrawdown(series([0.1, -0.3, ...Array.from({ length: 500 }, () => 0)]));
    expect(dd?.wholeRecord).toBe(false);
    expect(dd?.days).toHaveLength(365);
    expect(dd?.now).toBeCloseTo(-0.3, 10);
    expect(dd?.nowFrom).toBe(day(0));
  });

  it("nothing to draw: fewer than two days, or a value that is not a number", () => {
    expect(bookDrawdown(series([0.1]))).toBeNull();
    expect(bookDrawdown(series([0.1, Number.NaN, 0.1]))).toBeNull();
  });
});

describe("the drawdown in words, and its marks", () => {
  const D = (i: number) => formatDay(day(i));
  const words = (values: number[]) => drawdownSentence(bookDrawdown(series(values)) as NonNullable<ReturnType<typeof bookDrawdown>>);

  it("says how deep, from when to when, whether it recovered and where it stands", () => {
    expect(words([0.1, -0.1, 0.02])).toBe(`Deepest so far: -10.00%, from ${D(0)} to ${D(1)}. Now -8.20%.`);
    expect(words([0.1, -0.1, 0.5])).toBe(`Deepest so far: -10.00%, from ${D(0)} to ${D(1)}. Recovered ${D(2)}. Now at its high.`);
    expect(words([0.1, 0.1])).toBe("At a new high on every day.");
  });

  it("a high from before the days shown is called an earlier one", () => {
    expect(words([0.1, -0.3, ...Array.from({ length: 500 }, () => 0)])).toContain(`from the earlier high of ${D(0)} to`);
  });

  it("round marks that reach below the deepest point, four at most", () => {
    expect(drawdownTicks(-0.0422)).toEqual([0, -0.025, -0.05]);
    expect(drawdownTicks(-0.1)).toEqual([0, -0.025, -0.05, -0.075, -0.1].map((v) => expect.closeTo(v, 10)));
    expect(drawdownTicks(0)).toEqual([0, -0.001]);
    expect(drawdownTicks(-0.97).at(-1)).toBeCloseTo(-1, 10);
  });
});
