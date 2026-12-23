import { describe, it, expect } from "vitest";
import { compute, drawdowns, findDrawdownPeriods, worstDrawdowns, cumEq } from "./compute";
import { bootstrapCI } from "./bootstrap";
import { calmarByYear } from "./calmar-by-year";

// 293 review WR-01: a book that loses 10% on the first day of a range is down 10% from the
// money it opened with. Seeding the peak at the first day's close hid that loss, so a range
// opening on a loss printed a shallower Max DD than the Python engine stores for it.
describe("drawdowns: the range's opening level (1.0) is the first peak", () => {
  it("a first-day loss counts in full", () => {
    // By hand: 0.90 / 1 - 1 = -0.10; 0.90 * 1.02 = 0.918, so -0.082.
    const dd = drawdowns(cumEq([-0.1, 0.02]));
    expect(dd[0]).toBeCloseTo(-0.1, 12);
    expect(dd[1]).toBeCloseTo(-0.082, 12);
  });

  it("a series that does not open on a loss is unchanged to the bit", () => {
    for (const rets of [[0, -0.3, 0.1], [0.1, -0.5, 0.6, 0.1], [0.003, 0.001, -0.02, -0.01, 0.05]]) {
      const eq = cumEq(rets);
      const fromFirstClose = eq.map((v, i) => v / Math.max(...eq.slice(0, i + 1)) - 1);
      expect(drawdowns(eq)).toEqual(fromFirstClose);
    }
  });

  it("the headline, the bootstrap's point and the year's Calmar row all count it", () => {
    // By hand: 0.80 after day one, then up: Max DD -20%.
    const rets = [-0.2, 0.05, 0.05];
    const dates = ["2026-01-01", "2026-01-02", "2026-01-03"];
    expect(compute(rets, dates).max_dd).toBeCloseTo(-0.2, 12);
    expect(bootstrapCI(rets).max_dd.point).toBeCloseTo(-0.2, 12);
    expect(calmarByYear(rets, dates)[0].max_dd).toBeCloseTo(-0.2, 12);
  });

  it("the period opens on the first day, the only date there is, and closes on recovery", () => {
    // 0.90, 0.918, 1.1016: back above 1.0 on the third day.
    expect(findDrawdownPeriods(drawdowns(cumEq([-0.1, 0.02, 0.2])))).toEqual([
      { start: 0, trough: 0, recover: 2, depth: expect.closeTo(-0.1, 12) },
    ]);
  });

  it("one that never recovers ends on the last index still under water, which the table reads as unrecovered", () => {
    const dd = drawdowns(cumEq([-0.1, 0.02, 0.03]));
    const [period] = findDrawdownPeriods(dd);
    expect(period).toMatchObject({ start: 0, trough: 0, recover: 2 });
    expect(dd[period.recover]).toBeLessThan(-1e-9);
  });
});

describe("findDrawdownPeriods", () => {
  it("returns one period for a single drawdown that recovers", () => {
    const dd = drawdowns(cumEq([0.1, -0.5, 0.6, 0.1]));
    const periods = findDrawdownPeriods(dd);
    expect(periods.length).toBe(1);
    expect(periods[0].depth).toBeCloseTo(-0.5, 6);
  });

  it("captures an open drawdown that never recovers", () => {
    const dd = drawdowns(cumEq([0.1, -0.3, -0.1]));
    const periods = findDrawdownPeriods(dd);
    expect(periods.length).toBe(1);
    expect(periods[0].recover).toBe(dd.length - 1);
  });

  it("worstDrawdowns returns the deepest N, sorted by depth", () => {
    // 3 distinct dd periods with recoveries to new peaks between them.
    const dd = drawdowns(cumEq([0.1, -0.05, 0.06, -0.1, 0.2, -0.3, 0.4, 0.5]));
    const worst = worstDrawdowns(dd, 2);
    expect(worst.length).toBe(2);
    expect(worst[0].depth).toBeLessThanOrEqual(worst[1].depth);
    expect(worst[0].depth).toBeLessThan(-0.2);
  });
});
