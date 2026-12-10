import { describe, it, expect } from "vitest";
import {
  buildComparatorBlock,
  noneComparatorBlock,
  unavailableComparatorBlock,
} from "./comparator-block";
import { alignCoveredReturns, CALENDAR_7D } from "./align";
import { cumEq } from "./compute";
import { buildFactsheetPayload } from "./build-payload";
import { ROLL_WINDOW_90D } from "./rolling";
import { MIN_PAIRED_OBSERVATIONS } from "./joint";
import { BENCHMARK_ROLLING_WINDOW_DAYS } from "@/lib/min-history";
import type { DailyPrice, DailyReturn } from "./types";

/**
 * Phase 283 plan 05 (UPKP-02): the BTC comparator block carries a rolling
 * correlation over a FIXED 90-day window, on the strategy's return calendar,
 * computed over PAIRED days only and only when the window holds at least
 * MIN_PAIRED_OBSERVATIONS paired days. The intent: a figure an allocator reads as
 * "how tied is this to BTC" must never be built from a bridged BTC day, never
 * print a 2-point plus or minus 1, and never turn a flat leg into a 0.
 *
 * Fixtures use full closes with no gap before the first strategy date, so they do
 * not depend on the day-one rule.
 */

const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const days = (a: string, n: number) => Array.from({ length: n }, (_, i) => addDays(a, i));

const W = BENCHMARK_ROLLING_WINDOW_DAYS;
const N = 120;
const DATES = days("2026-01-01", N);

/** A deterministic, non-degenerate BTC return series (one return per strategy date). */
const BR = DATES.map((_, i) => Math.sin(i * 1.7) * 0.03 + ((i % 5) - 2) * 0.004);

/** Closes whose day-over-day returns on DATES are exactly BR (base close dated the day before DATES[0]). */
function closesFor(br: number[]): DailyPrice[] {
  let c = 100;
  const out: DailyPrice[] = [{ date: addDays(DATES[0], -1), close: c }];
  br.forEach((r, i) => {
    c = c * (1 + r);
    out.push({ date: DATES[i], close: c });
  });
  return out;
}

function build(prices: DailyPrice[], strat: number[], windowDays: number | undefined = W) {
  const a = alignCoveredReturns(prices, [], DATES, CALENDAR_7D);
  const b = buildComparatorBlock(
    "BTC-USD", "BTC", a, strat, cumEq(strat), DATES, 0.2, 30, 60, 365, 365,
    null, undefined, undefined, windowDays,
  );
  return { a, b };
}

describe("283-05 rolling correlation with BTC: the series", () => {
  it("identity arm: a strategy equal to 2 x BTC correlates 1, equal to -1 x BTC correlates -1, from index W - 1 on", () => {
    const up = build(closesFor(BR), BR.map(r => 2 * r)).b.rollingCorr!;
    const down = build(closesFor(BR), BR.map(r => -r)).b.rollingCorr!;
    expect(up).toHaveLength(N);
    for (let i = W - 1; i < N; i++) {
      expect(up[i]).toBeCloseTo(1, 12);
      expect(down[i]).toBeCloseTo(-1, 12);
    }
  });

  it("warm-up arm: indices below W - 1 are null", () => {
    const s = build(closesFor(BR), BR.map(r => 2 * r)).b.rollingCorr!;
    for (let i = 0; i < W - 1; i++) expect(s[i]).toBeNull();
  });

  it("unpaired arm: a missing BTC close leaves the bridged day unpaired, null, and out of every window", () => {
    const prices = closesFor(BR).filter(p => p.date !== DATES[60]);
    const strat = BR.map(r => 2 * r);
    const { a, b } = build(prices, strat);
    expect(a.paired[61]).toBe(false); // bridged: its base close is missing
    expect(b.rollingCorr![61]).toBeNull();
    // Window 11..100 holds the bridged day 61; had it entered, the pair (2 x BR[61], bridged BTC move) would break the identity.
    expect(b.rollingCorr![100]).toBeCloseTo(1, 12);
    expect(b.rollingCorr![W + 20]).toBeCloseTo(1, 12);
  });

  it("flat-leg arm: a constant strategy leg gives null at the window's end, never 0", () => {
    const s = build(closesFor(BR), BR.map(() => 0.001)).b.rollingCorr!;
    expect(s[W - 1]).toBeNull();
    expect(s[N - 1]).toBeNull();
    expect(s.every(v => v === null)).toBe(true);
  });

  it("sparse-window arm: 9 paired days in a window give null, 10 give a finite value", () => {
    const full = closesFor(BR);
    // Closes only on indices 80..89 -> paired days 81..89 (nine), the index-89 window holds nine.
    const nine = full.filter(p => p.date >= DATES[80] && p.date <= DATES[89]);
    const strat = BR.map((r, i) => r * 2 + ((i % 3) - 1) * 0.01);
    const a9 = build(nine, strat);
    expect(a9.a.paired.filter(Boolean)).toHaveLength(9);
    expect(a9.b.rollingCorr![W - 1]).toBeNull();
    // Closes on 79..89 -> ten paired days, the MIN_PAIRED_OBSERVATIONS floor itself.
    const ten = full.filter(p => p.date >= DATES[79] && p.date <= DATES[89]);
    const a10 = build(ten, strat);
    expect(a10.a.paired.filter(Boolean)).toHaveLength(MIN_PAIRED_OBSERVATIONS);
    const v = a10.b.rollingCorr![W - 1];
    expect(v).not.toBeNull();
    expect(Number.isFinite(v as number)).toBe(true);
    expect(Math.abs(v as number)).toBeLessThan(1);
  });

  it("count arm: rollingCorrPaired is the number of paired days in the alignment", () => {
    const prices = closesFor(BR).filter(p => p.date !== DATES[60]);
    const { a, b } = build(prices, BR.map(r => 2 * r));
    expect(b.rollingCorrPaired).toBe(a.paired.filter(Boolean).length);
    expect(b.rollingCorrPaired).toBeLessThan(N);
  });
});

describe("283-05 rolling correlation with BTC: scope", () => {
  it("absent parameter: neither key is present, so every existing call is unchanged", () => {
    const a = alignCoveredReturns(closesFor(BR), [], DATES, CALENDAR_7D);
    const b = buildComparatorBlock("S&P 500", "SPX", a, BR, cumEq(BR), DATES, 0.2, 30, 60);
    expect("rollingCorr" in b).toBe(false);
    expect("rollingCorrPaired" in b).toBe(false);
  });

  it("the none block and the unavailable block carry no rollingCorr key", () => {
    expect("rollingCorr" in noneComparatorBlock).toBe(false);
    expect("rollingCorr" in unavailableComparatorBlock("BTC-USD", "BTC")).toBe(false);
    expect("rollingCorrPaired" in unavailableComparatorBlock("BTC-USD", "BTC")).toBe(false);
  });

  it("a built payload carries comparators.btc.rollingCorr with one entry per date, and no other block carries it", () => {
    const series: DailyReturn[] = DATES.map((date, i) => ({ date, value: ((i % 7) - 3) / 200 }));
    const p = buildFactsheetPayload(
      {
        id: "s-283-05", name: "Rolling corr fixture", types: ["quant"], markets: ["crypto"],
        computedAt: "2026-05-01T00:00:00Z", trustTier: null, assetClass: "crypto", description: "fixture",
        subtypes: ["basis_trade"], supportedExchanges: ["deribit"], leverageRange: "0-3x",
        aum: 1_000_000, maxCapacity: 5_000_000, avgDailyTurnover: 250_000, startDate: DATES[0],
        benchmark: "BTC", ingestSource: "csv" as const,
      },
      series,
    )!;
    expect(p.comparators.btc.rollingCorr).toHaveLength(p.dates.length);
    expect(typeof p.comparators.btc.rollingCorrPaired).toBe("number");
    expect("rollingCorr" in p.comparators.spx).toBe(false);
    expect("rollingCorr" in p.comparators.none).toBe(false);
  });
});

describe("283-05 the window pin", () => {
  it("BENCHMARK_ROLLING_WINDOW_DAYS equals ROLL_WINDOW_90D, so the title and the series cannot drift apart", () => {
    expect(BENCHMARK_ROLLING_WINDOW_DAYS).toBe(ROLL_WINDOW_90D);
  });
});
