import { describe, expect, it } from "vitest";
import type { StrategyRow } from "@/lib/aum-breakdown";
import { formatDay } from "@/lib/utils";
import { mandateLimits, mandateSentence } from "./mandate-limits";

const DAY = "2026-12-22";
const AUM = { usd: 100_000, asOfDay: DAY };
const row = (apiKeyId: string, capitalUsd: number | null) =>
  ({ apiKeyId, label: `Label ${apiKeyId}`, capitalUsd }) as StrategyRow;
const series = (every: number, days = 28) =>
  Array.from({ length: days }, (_, i) => ({
    date: `2026-11-${String(i + 1).padStart(2, "0")}`,
    value: Math.floor(i / every) % 2 === 0 ? 0.01 : -0.01,
  }));
const ROWS = [row("a", 60_000), row("b", 40_000)];
// Moves that cancel over four days: correlation 0.
const RETURNS = { a: series(1), b: series(2) };
// High 1.1, then 0.99: 10% below it.
const BOOK = [
  { date: "2026-12-20", value: 0.1 },
  { date: DAY, value: -0.1 },
];
const ALL = { max_weight: 0.65, max_drawdown_tolerance: 0.15, correlation_ceiling: 0.6 };

describe("mandateLimits", () => {
  it("compares the largest strategy, the fall from the last high and the closest pair with the three limits", () => {
    const [weight, drawdown, correlation] = mandateLimits(ALL, AUM, ROWS, BOOK, RETURNS);
    expect(weight).toMatchObject({ limit: 0.65, current: 0.6, over: false });
    expect(weight.detail).toContain("Label a");
    expect(drawdown.current).toBeCloseTo(0.1, 10);
    expect(drawdown).toMatchObject({ limit: 0.15, over: false });
    expect(correlation.current).toBeCloseTo(0, 10);
    expect(correlation).toMatchObject({ over: false });
    expect(correlation.detail).toContain("over 28 shared days");
    expect(mandateSentence([weight, drawdown, correlation], DAY)).toBe(`Inside all 3 limits on ${formatDay(DAY)}.`);
  });

  it("a figure above its limit is outside, and the sentence counts it", () => {
    const limits = mandateLimits({ ...ALL, max_weight: 0.5 }, AUM, ROWS, BOOK, RETURNS);
    expect(limits.map((l) => l.over)).toEqual([true, false, false]);
    expect(mandateSentence(limits, DAY)).toBe(`Outside 1 of 3 limits on ${formatDay(DAY)}.`);
  });

  // "Inside" would claim more than was measured.
  it("an account that is not priced, or a pair with too few shared days, leaves the verdict open", () => {
    const [weight] = mandateLimits(ALL, AUM, [...ROWS, row("c", null)], BOOK, RETURNS);
    expect(weight).toMatchObject({ current: 0.6, over: null });
    expect(weight.detail).toContain("1 of 3 strategies not priced");
    const limits = mandateLimits(ALL, AUM, [...ROWS, row("c", 0)], BOOK, { ...RETURNS, c: series(1, 9) });
    expect(limits[2]).toMatchObject({ over: null });
    expect(limits[2].detail).toContain("2 pairs can't be compared");
    expect(mandateSentence(limits, DAY)).toBe(`Inside 2 of 3 limits on ${formatDay(DAY)}. 1 can't be checked yet.`);
  });

  // An account nobody could price is no row at all, and it may be the largest.
  it("an account left out altogether keeps all three open", () => {
    const limits = mandateLimits(ALL, AUM, ROWS, BOOK, RETURNS, 1);
    expect(limits.map((l) => l.over)).toEqual([null, null, null]);
    expect(limits[0].detail).toContain("1 of 3 strategies not priced");
    for (const l of limits.slice(1)) expect(l.detail).toContain("1 strategy not measured");
  });

  // Founder, 2026-12-31: a limit broken in spring and recovered since reads inside, with the day.
  // The day is the one that crossed the limit, not the deepest one, and of two breaches the later.
  it("back inside the drawdown limit: it reads inside and names the day the limit was broken", () => {
    const d = (n: number) => `2026-03-${String(n).padStart(2, "0")}`;
    const returns = [0, -0.11, 0.2, -0.05, -0.06, -0.02, 0.2].map((value, i) => ({ date: d(i + 1), value }));
    const [, drawdown] = mandateLimits({ max_drawdown_tolerance: 0.1 }, AUM, ROWS, returns, RETURNS);
    expect(drawdown.over).toBe(false);
    expect(drawdown.detail).toContain(`Limit broken on ${formatDay(d(5))}.`);
    expect(drawdown.short).toBe(`Limit broken on ${formatDay(d(5))}`);
    const [, still] = mandateLimits({ max_drawdown_tolerance: 0.1 }, AUM, ROWS, returns.slice(0, 6), RETURNS);
    expect(still).toMatchObject({ over: true, short: null });
  });

  // The phone cuts explanations to one line; a broken limit or a gap is what must survive the cut.
  it("the phone's one line names a broken limit and what was not measured, before anything else", () => {
    const back = [...BOOK, { date: "2026-12-23", value: 0.08 }];
    const short = (leftOut: number) =>
      mandateLimits({ ...ALL, max_drawdown_tolerance: 0.075 }, AUM, ROWS, back, RETURNS, leftOut).map((l) => l.short);
    expect(short(0)).toEqual([null, `Limit broken on ${formatDay(DAY)}`, null]);
    expect(short(1)).toEqual([
      "1 of 3 strategies not priced",
      `Limit broken on ${formatDay(DAY)} · 1 strategy not measured`,
      "1 strategy not measured",
    ]);
    expect(mandateLimits(ALL, AUM, ROWS, BOOK, RETURNS)[1].short).toBeNull();
  });

  it("unread strategies and an unready history are named as such, not as an empty allocation", () => {
    const unread = mandateLimits(ALL, AUM, null, BOOK, RETURNS);
    expect([unread[0].detail, unread[2].detail]).toEqual(Array(2).fill("Your strategies could not be read."));
    for (const l of mandateLimits(ALL, null, null, [], {})) expect(l.detail).toBe("Needs your allocation's AUM and history.");
  });

  it("an idle strategy is not blamed on too few days", () => {
    const flat = { ...RETURNS, b: RETURNS.b.map((d) => ({ ...d, value: 0 })) };
    expect(mandateLimits(ALL, AUM, ROWS, BOOK, flat)[2].detail).toBe("No two strategies can be compared yet.");
  });

  it("what is known to be above the limit is outside whatever is missing", () => {
    const [weight] = mandateLimits({ max_weight: 0.5 }, AUM, [...ROWS, row("c", null)], BOOK, RETURNS);
    expect(weight.over).toBe(true);
  });

  it("no limit set, and a correlation of 1, which the form calls no limit", () => {
    const limits = mandateLimits({ correlation_ceiling: 1 }, AUM, ROWS, BOOK, RETURNS);
    expect(limits.map((l) => l.limit)).toEqual([null, null, null]);
    expect(mandateSentence(limits, DAY)).toBe("No limit set yet.");
  });

  it("nothing to compare yet: no figure is invented and every one says why", () => {
    const limits = mandateLimits(ALL, null, [], [], {});
    expect(limits.map((l) => l.current)).toEqual([null, null, null]);
    for (const l of limits) expect(l.detail).not.toBe("");
    expect(mandateSentence(limits, null)).toBe("3 limits set, none can be checked yet.");
  });
});
