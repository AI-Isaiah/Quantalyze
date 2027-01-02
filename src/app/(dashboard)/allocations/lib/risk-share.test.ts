import { describe, expect, it } from "vitest";
import type { StrategyRow } from "@/lib/aum-breakdown";
import { riskShares } from "./risk-share";

// Two 28-day series of plus or minus 1%, each with mean 0. The first flips every day and the
// second every second day, so their products cancel in every 4 days: equal variance,
// covariance 0. A share of risk is then w^2 / (sum of w^2), worked out by hand below.
const series = (every: number, days = 28) =>
  Array.from({ length: 28 }, (_, i) => ({
    date: `2026-01-${String(i + 1).padStart(2, "0")}`,
    value: Math.floor(i / every) % 2 === 0 ? 0.01 : -0.01,
  })).slice(-days);
const S1 = series(1);
const S2 = series(2);

const row = (apiKeyId: string, capitalUsd: number | null) =>
  ({ apiKeyId, label: `Label ${apiKeyId}`, capitalUsd }) as StrategyRow;
const shares = (r: ReturnType<typeof riskShares>) => Object.fromEntries(r.byKey);

describe("riskShares", () => {
  it("weighs each strategy by its capital, and the shares add up to all of the risk", () => {
    const r = riskShares([row("a", 60_000), row("b", 40_000)], { a: S1, b: S2 });
    expect(r.byKey.get("a")).toBeCloseTo(0.36 / 0.52, 10);
    expect(r.byKey.get("b")).toBeCloseTo(0.16 / 0.52, 10);
    expect(r.unmeasured).toBeNull();
  });

  it("a hedge takes risk away: its share is negative and the sum stays 1", () => {
    const against = S1.map((d) => ({ ...d, value: -d.value / 2 }));
    const r = riskShares([row("a", 50_000), row("b", 50_000)], { a: S1, b: against });
    expect(r.byKey.get("b")).toBeLessThan(0);
    expect((r.byKey.get("a") as number) + (r.byKey.get("b") as number)).toBeCloseTo(1, 10);
  });

  it("the only strategy with capital carries all of it, however little it moved", () => {
    const flat = S1.map((d) => ({ ...d, value: 0 }));
    expect(shares(riskShares([row("a", 60_000)], { a: flat }))).toEqual({ a: 1 });
    expect(shares(riskShares([row("a", 60_000), row("b", 0)], { a: S1, b: S2 }))).toEqual({ a: 1, b: 0 });
  });

  it("a strategy without a capital figure or without returns has no share; the one without returns is named", () => {
    const r = riskShares([row("a", 60_000), row("late", null), row("new", 5_000)], { a: S1, late: S2 });
    expect(shares(r)).toEqual({ a: 1 });
    expect(r.noReturns).toEqual(["Label new"]);
  });

  it("nine shared days are too few, ten are enough", () => {
    const rows = [row("a", 60_000), row("b", 40_000)];
    expect(riskShares(rows, { a: S1, b: series(2, 9) })).toMatchObject({ unmeasured: "few-days" });
    expect(riskShares(rows, { a: S1, b: series(2, 9) }).byKey.size).toBe(0);
    expect(riskShares(rows, { a: S1, b: series(2, 10) }).byKey.size).toBe(2);
  });

  it("a strategy with no capital does not narrow the days the others share", () => {
    const r = riskShares([row("a", 60_000), row("b", 30_000), row("c", 0)], { a: S1, b: S2, c: series(1, 1) });
    expect(r.byKey.get("a")).toBeCloseTo(0.8, 10);
    expect(r.byKey.get("c")).toBe(0);
  });

  it("an account below zero, returns that never move or no capital at all give no shares, never equal ones", () => {
    const flat = S1.map((d) => ({ ...d, value: 0 }));
    const at = (a: number, b: number, ra = S1, rb = S2) =>
      riskShares([row("a", a), row("b", b)], { a: ra, b: rb });
    expect(at(60_000, -10_000)).toMatchObject({ unmeasured: "below-zero" });
    expect(at(60_000, 40_000, flat, flat)).toMatchObject({ unmeasured: "no-movement" });
    expect(at(0, 0)).toMatchObject({ unmeasured: null });
    for (const r of [at(60_000, -10_000), at(60_000, 40_000, flat, flat), at(0, 0), at(1e308, 1e308)]) {
      expect(r.byKey.size).toBe(0);
    }
  });
});
