import { describe, it, expect, vi } from "vitest";
import {
  buildAllocatorPortfolioFactsheetPayload,
  equityCurveToDailyReturns,
  resolveDailyReturnSeries,
} from "./allocator-portfolio-payload";
import * as resolveSeries from "./resolve-series";
import { buildFactsheetPayload } from "./build-payload";
import type { DailyReturn } from "./types";
import {
  PERIODS_PER_YEAR_CRYPTO,
  PERIODS_PER_YEAR_TRADITIONAL,
} from "@/lib/figure-conventions";
import { NEVER_COMPUTED_STAMP } from "./never-computed-stamp";

describe("equityCurveToDailyReturns", () => {
  it("returns an empty array when fewer than two valid points are supplied", () => {
    expect(equityCurveToDailyReturns([])).toEqual([]);
    expect(
      equityCurveToDailyReturns([{ date: "2025-01-01", value: 1 }]),
    ).toEqual([]);
  });

  it("derives daily returns from a wealth curve (curr/prev - 1)", () => {
    const got = equityCurveToDailyReturns([
      { date: "2025-01-01", value: 1.0 },
      { date: "2025-01-02", value: 1.05 },
      { date: "2025-01-03", value: 1.0395 },
    ]);
    expect(got).toHaveLength(2);
    expect(got[0].date).toBe("2025-01-02");
    expect(got[0].value).toBeCloseTo(0.05, 6);
    expect(got[1].date).toBe("2025-01-03");
    expect(got[1].value).toBeCloseTo(-0.01, 6);
  });

  it("sorts by date and leaves a day absent when its stored-adjacent level is non-finite / non-positive (never bridged)", () => {
    // 164.6.6.2.2 D-01: the old behaviour filtered the bad levels FIRST and then
    // paired the survivors, which bridged 1.05 / 1.0 over a missing day and
    // reported a return no stored day produced. Stored adjacency, sorted:
    //   01-01 1.0 | 01-02 0 | 01-03 1.05 | 01-04 NaN | 01-05 1.1 | 01-06 1.21
    //   01-02: 0 / 1.0 - 1 -> current level not > 0, absent
    //   01-03: previous level 0 is not > 0, absent (NOT 1.05 / 1.0 - 1)
    //   01-04: current level non-finite, absent
    //   01-05: previous level non-finite, absent (NOT 1.1 / 1.05 - 1)
    //   01-06: 1.21 / 1.1 - 1 = 0.1
    const got = equityCurveToDailyReturns([
      { date: "2025-01-03", value: 1.05 },
      { date: "2025-01-01", value: 1.0 },
      { date: "2025-01-02", value: 0 },
      { date: "2025-01-04", value: NaN },
      { date: "2025-01-06", value: 1.21 },
      { date: "2025-01-05", value: 1.1 },
    ] as Array<{ date: string; value: number }>);
    expect(got.map((p) => p.date)).toEqual(["2025-01-06"]);
    expect(got[0].value).toBeCloseTo(0.1, 12);
  });
});

describe("buildAllocatorPortfolioFactsheetPayload", () => {
  it("returns null when the input series is too short", () => {
    expect(
      buildAllocatorPortfolioFactsheetPayload(
        [{ date: "2025-01-01", value: 1 }],
        { allocatorId: "alloc-1" },
      ),
    ).toBeNull();
  });

  it("synthesises a per-allocator strategyId so persistence keys don't collide on shared devices", () => {
    // Use enough points to clear the builder's length threshold (2+).
    const wealth = Array.from({ length: 10 }).map((_, i) => ({
      date: `2025-02-${String(i + 1).padStart(2, "0")}`,
      value: 1 + i * 0.01,
    }));
    const payload = buildAllocatorPortfolioFactsheetPayload(wealth, {
      allocatorId: "alloc-7",
      portfolioName: "Multi-Asset",
    });
    // The benchmark fixture covers 2023-04-26 onwards, so the 2025-02
    // window clips cleanly through and yields a payload.
    expect(payload).not.toBeNull();
    expect(payload!.strategyId).toBe("portfolio:alloc-7");
    expect(payload!.strategyName).toBe("Multi-Asset");
    // Allocator-portfolio derived series should NOT carry a trust tier
    // (it's not a published strategy) and no benchmark ticker.
    expect(payload!.trustTier).toBeNull();
    expect(payload!.benchmark).toBeNull();
  });

  it("falls back to 'My allocation' when no name is supplied", () => {
    const wealth = Array.from({ length: 10 }).map((_, i) => ({
      date: `2025-02-${String(i + 1).padStart(2, "0")}`,
      value: 1 + i * 0.01,
    }));
    const payload = buildAllocatorPortfolioFactsheetPayload(wealth, {
      allocatorId: "alloc-default-name",
    });
    expect(payload?.strategyName).toBe("My allocation");
  });

  it("BLEND-02: risk metrics ride the √365 crypto basis; CAGR byte-identical (calendar clock)", () => {
    // A varied wealth curve: sinusoidal + drift so the derived daily returns have
    // a non-zero std AND negatives (so sharpe / ann_vol / sortino are non-trivial).
    const base = Date.UTC(2025, 0, 1);
    const wealth = Array.from({ length: 60 }).map((_, i) => ({
      date: new Date(base + i * 86_400_000).toISOString().slice(0, 10),
      value: 1 + 0.02 * Math.sin(i / 5) + i * 0.002,
    }));
    const dailyReturns: DailyReturn[] = equityCurveToDailyReturns(wealth);

    // Reference payloads built from the SAME derived series — the only knob that
    // differs is the annualization basis. strategyMetrics (sharpe/ann_vol/cagr)
    // depend ONLY on the return series + periodsPerYear, so these are exact
    // hand-computed references at 252 vs 365.
    const ref = (assetClass?: string) =>
      buildFactsheetPayload(
        {
          id: "ref",
          name: "ref",
          types: [],
          markets: [],
          computedAt: "2025-01-01T00:00:00Z",
          trustTier: null,
          ...(assetClass ? { assetClass } : {}),
        },
        dailyReturns,
      );
    const p252 = ref(); // default 252 basis
    const p365 = ref("crypto"); // 365 basis
    expect(p252).not.toBeNull();
    expect(p365).not.toBeNull();

    const alloc = buildAllocatorPortfolioFactsheetPayload(wealth, {
      allocatorId: "alloc-basis",
    });
    expect(alloc).not.toBeNull();

    // Risk metrics MOVED to the 365 basis (exact-engine identity to the 365 ref).
    expect(alloc!.strategyMetrics.sharpe).toBe(p365!.strategyMetrics.sharpe);
    expect(alloc!.strategyMetrics.ann_vol).toBe(p365!.strategyMetrics.ann_vol);
    expect(alloc!.strategyMetrics.sortino).toBe(p365!.strategyMetrics.sortino);
    // …and they scale by √(365/252) vs the 252 basis (annVol = s×√N).
    expect(
      alloc!.strategyMetrics.ann_vol / p252!.strategyMetrics.ann_vol,
    ).toBeCloseTo(Math.sqrt(365 / 252), 6);
    expect(
      alloc!.strategyMetrics.sharpe / p252!.strategyMetrics.sharpe,
    ).toBeCloseTo(Math.sqrt(365 / 252), 6);
    // Falsifiable: the two bases genuinely differ (so an allocator payload still
    // on the 252 default would fail the `=== p365` pins above).
    expect(p365!.strategyMetrics.sharpe).not.toBe(p252!.strategyMetrics.sharpe);

    // CAGR is the CALENDAR clock (first to last date, whole days / 365: F-5 / Q1) —
    // asset-class-INVARIANT.
    expect(alloc!.strategyMetrics.cagr).toBe(p252!.strategyMetrics.cagr);
    expect(p365!.strategyMetrics.cagr).toBe(p252!.strategyMetrics.cagr);
    // The year length itself, written out from the dates with no production helper: the 59
    // derived returns run 2025-01-02 to 2025-03-01 = 58 whole days over 365, and the CAGR is
    // the compounded return over that span.
    const firstMs = Date.parse(dailyReturns[0].date);
    const lastMs = Date.parse(dailyReturns[dailyReturns.length - 1].date);
    const spanDays = Math.floor((lastMs - firstMs) / 86_400_000);
    expect(spanDays).toBe(58);
    expect(alloc!.strategyMetrics.years).toBeCloseTo(58 / 365, 12);
    const compounded = dailyReturns.reduce((acc, r) => acc * (1 + r.value), 1);
    expect(alloc!.strategyMetrics.cagr).toBeCloseTo(Math.pow(compounded, 365 / 58) - 1, 10);
  });

  it("PERF-02: a traditional book annualises risk on 252, an unstated one on 365, and CAGR does not move", () => {
    const base = Date.UTC(2025, 0, 1);
    const dailyReturns: DailyReturn[] = Array.from({ length: 60 }, (_, i) => ({
      date: new Date(base + i * 86_400_000).toISOString().slice(0, 10),
      value: 0.004 * Math.sin(i / 5) + 0.001,
    }));
    const build = (assetClass?: "crypto" | "traditional") =>
      buildAllocatorPortfolioFactsheetPayload([], {
        allocatorId: "alloc-clock",
        dailyReturns,
        ...(assetClass ? { assetClass } : {}),
      })!;
    const mt5 = build("traditional");
    const unstated = build();

    expect(mt5.periodsPerYear).toBe(PERIODS_PER_YEAR_TRADITIONAL);
    expect(unstated.periodsPerYear).toBe(PERIODS_PER_YEAR_CRYPTO);
    expect(build("crypto").periodsPerYear).toBe(PERIODS_PER_YEAR_CRYPTO);
    expect(unstated.strategyMetrics.sharpe / mt5.strategyMetrics.sharpe).toBeCloseTo(
      Math.sqrt(365 / 252),
      6,
    );
    // CAGR runs on the calendar clock, so the leg rule cannot move it.
    expect(mt5.strategyMetrics.cagr).toBe(unstated.strategyMetrics.cagr);
  });

  it("PERF-03: with no compute time the payload says never computed; a given time is kept verbatim", () => {
    const dailyReturns: DailyReturn[] = [
      { date: "2025-01-02", value: 0.01 },
      { date: "2025-01-03", value: -0.004 },
    ];
    const build = (computedAt?: string | null) =>
      buildAllocatorPortfolioFactsheetPayload([], {
        allocatorId: "alloc-stamp",
        dailyReturns,
        ...(computedAt !== undefined ? { computedAt } : {}),
      })!.computedAt;

    expect(build()).toBe(NEVER_COMPUTED_STAMP);
    expect(build(null)).toBe(NEVER_COMPUTED_STAMP);
    expect(build("2026-12-21T01:55:00Z")).toBe("2026-12-21T01:55:00Z");
  });

  it("D-06: a supplied dailyReturns series is the Sharpe input and the $-curve is not converted", () => {
    // The curve doubles on day 2 (a deposit, if read as a level ratio). The
    // persisted returns are a small oscillation. Those two Sharpes differ, so
    // a builder that ignored dailyReturns would fail this.
    const base = Date.UTC(2025, 0, 1);
    const day = (i: number) =>
      new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const curve = Array.from({ length: 40 }, (_, i) => ({
      date: day(i),
      value: i === 0 ? 100 : 200,
    }));
    const dailyReturns: DailyReturn[] = Array.from({ length: 39 }, (_, i) => ({
      date: day(i + 1),
      value: i % 2 === 0 ? 0.01 : -0.004,
    }));
    const spy = vi.spyOn(resolveSeries, "equityCurveToDailyReturns");
    const fromReturns = buildAllocatorPortfolioFactsheetPayload(curve, {
      allocatorId: "alloc-returns",
      computedAt: "2025-02-10T00:00:00Z",
      dailyReturns,
    });
    expect(spy).not.toHaveBeenCalled();
    const ref = buildFactsheetPayload(
      {
        id: "portfolio:alloc-returns",
        name: "My allocation",
        types: ["allocator_portfolio"],
        markets: [],
        computedAt: "2025-02-10T00:00:00Z",
        trustTier: null,
        ingestSource: "api",
        assetClass: "crypto",
      },
      dailyReturns,
    );
    expect(fromReturns).not.toBeNull();
    expect(ref).not.toBeNull();
    expect(fromReturns!.strategyMetrics.sharpe).toBe(ref!.strategyMetrics.sharpe);
    const fromCurve = buildAllocatorPortfolioFactsheetPayload(curve, {
      allocatorId: "alloc-returns",
    });
    expect(spy).toHaveBeenCalled();
    expect(fromCurve!.strategyMetrics.sharpe).not.toBe(
      fromReturns!.strategyMetrics.sharpe,
    );
    spy.mockRestore();
  });
});

describe("resolveDailyReturnSeries — analytics column-drift fallback", () => {
  // Regression: analytics-service writes the cumprod equity curve to
  // `returns_series`; the `daily_returns` column is only populated by
  // CSV ingest. Strategies computed only by analytics-service (e.g.
  // Phoenix Protocol on 2026-05-20) leave `daily_returns=null`, so the
  // factsheet route used to render the "still computing" placeholder
  // even though the real wealth curve already existed in `returns_series`.
  // Pin the resolver so the route's fallback chain can't silently regress.
  // Found by /qa on 2026-05-20.
  it("returns the daily_returns array verbatim when populated", () => {
    const got = resolveDailyReturnSeries(
      [
        { date: "2025-01-01", value: 0.01 },
        { date: "2025-01-02", value: -0.005 },
      ],
      null,
    );
    expect(got).toHaveLength(2);
    expect(got[0]).toEqual({ date: "2025-01-01", value: 0.01 });
  });

  it("derives daily returns from the cumprod equity curve when daily_returns is null", () => {
    const wealthSeries = Array.from({ length: 80 }).map((_, i) => {
      const day = String((i % 28) + 1).padStart(2, "0");
      const month = String(((i / 28) | 0) + 1).padStart(2, "0");
      return {
        date: `2024-${month}-${day}`,
        value: 1 + Math.sin(i / 7) * 0.01,
      };
    });
    const got = resolveDailyReturnSeries(null, wealthSeries);
    expect(got.length).toBeGreaterThanOrEqual(2);
    expect(Math.abs(got[0].value)).toBeLessThan(0.05);
  });

  it("yields a non-null FactsheetPayload end-to-end for a Phoenix-shaped strategy", () => {
    const wealthSeries = Array.from({ length: 80 }).map((_, i) => {
      const day = String((i % 28) + 1).padStart(2, "0");
      const month = String(((i / 28) | 0) + 1).padStart(2, "0");
      return {
        date: `2024-${month}-${day}`,
        value: 1 + Math.sin(i / 7) * 0.01,
      };
    });
    const dailyReturns = resolveDailyReturnSeries(null, wealthSeries);
    const payload = buildFactsheetPayload(
      {
        id: "phoenix-protocol-fake",
        name: "Phoenix Protocol",
        types: ["long_short"],
        markets: ["crypto"],
        computedAt: "2026-05-20T04:01:05.469Z",
        trustTier: null,
      },
      dailyReturns,
    );
    expect(payload).not.toBeNull();
    expect(payload!.strategyName).toBe("Phoenix Protocol");
    expect(payload!.dates.length).toBeGreaterThanOrEqual(2);
  });

  it("returns an empty array when neither column has data", () => {
    expect(resolveDailyReturnSeries(null, null)).toEqual([]);
    expect(resolveDailyReturnSeries(undefined, undefined)).toEqual([]);
  });
});

/**
 * Phase 169.4 plan 02 (SC3, D-09, D-69). The /allocations Overview used to
 * reach `buildFactsheetPayload` with no BTC opt, so its BTC comparator was the
 * bundled fixture (last date 2026-05-12) while every factsheet read the fed
 * table. These cases pin that the dashboard's database closes reach the build,
 * and that a read error renders the unavailable comparator, never the fixture.
 * The book is dated after the fixture's last date so a fixture close can never
 * stand in for a database close.
 */
describe("buildAllocatorPortfolioFactsheetPayload — the dashboard's BTC closes (169.4-02)", () => {
  const DAY_MS = 86_400_000;
  const isoDay = (startIso: string, i: number) =>
    new Date(Date.parse(`${startIso}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);
  // 101 book returns, 2026-06-21 .. 2026-09-29 ("yesterday" for these cases). 170.6 plan 11 (D-07):
  // the span is 100 elapsed days, above the 90-day annualization floor, so the BTC comparator's
  // annualized volatility is still a number here (it was 60 days from 2026-08-01 before).
  const BOOK: DailyReturn[] = Array.from({ length: 101 }, (_, i) => ({
    date: isoDay("2026-06-21", i),
    value: 0.002 * Math.sin(i / 3) + 0.0005,
  }));
  // BTC closes from the day before the book's first date through its last.
  const CLOSES = Array.from({ length: 102 }, (_, i) => ({
    date: isoDay("2026-06-20", i),
    close: 60_000 * (1 + 0.01 * Math.cos(i / 4)),
  }));
  const meta = { allocatorId: "a-1", dailyReturns: BOOK };

  it("closes through yesterday: the BTC comparator is dated yesterday (not the fixture's 2026-05-12) with numeric windows", () => {
    const payload = buildAllocatorPortfolioFactsheetPayload([], {
      ...meta,
      btcBenchmarkPrices: { prices: CLOSES, through: "2026-09-29", dropped: [] },
    });
    const btc = payload!.comparators.btc;
    expect(btc.through).toBe("2026-09-29");
    expect(btc.summary).not.toBeNull();
    expect(Number.isFinite(btc.summary!.cum_ret)).toBe(true);
    expect(Number.isFinite(btc.summary!.ann_vol)).toBe(true);
    expect(btc.joint).not.toBeNull();
    expect(Number.isFinite(btc.joint!.beta)).toBe(true);
  });

  it("the unavailable marker: the BTC comparator is the unavailable form, never fixture closes", () => {
    // A book dated INSIDE the bundled fixture's range, so a build that ignored
    // the marker would fall back to fixture closes and show a BTC summary.
    const bookInFixture: DailyReturn[] = BOOK.slice(0, 60).map((r, i) => ({ ...r, date: isoDay("2026-03-01", i) }));
    const withoutOpt = buildAllocatorPortfolioFactsheetPayload([], { allocatorId: "a-1", dailyReturns: bookInFixture });
    expect(withoutOpt!.comparators.btc.summary).not.toBeNull(); // the fixture path this case guards against
    const payload = buildAllocatorPortfolioFactsheetPayload([], {
      allocatorId: "a-1",
      dailyReturns: bookInFixture,
      btcBenchmarkPrices: { unavailable: true },
    });
    const btc = payload!.comparators.btc;
    expect(btc.summary).toBeNull();
    expect(btc.through ?? null).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08: the embedded portfolio factsheet's
// cumulative chart follows the same start-of-marks rule as the Equity curve
// widget above it, so the dashboard's start day rides in as an optional meta
// field and lands on `payload.marksSince`. Dates are synthetic.
// ---------------------------------------------------------------------------
describe("buildAllocatorPortfolioFactsheetPayload - marksStart (NAVMTM D-08)", () => {
  const isoDay = (startIso: string, i: number) =>
    new Date(Date.parse(`${startIso}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
  const book: DailyReturn[] = Array.from({ length: 30 }, (_, i) => ({
    date: isoDay("2026-02-01", i),
    value: i % 2 === 0 ? 0.004 : -0.002,
  }));
  const build = (marksStart?: unknown) =>
    buildAllocatorPortfolioFactsheetPayload([], {
      allocatorId: "a-1",
      dailyReturns: book,
      ...(marksStart === undefined ? {} : { marksStart }),
    });

  it("a start day in the meta becomes payload.marksSince", () => {
    expect(build("2026-02-10")!.marksSince).toBe("2026-02-10");
  });

  it("the payload is still the allocator portfolio, so the chart's caption takes the multi-account form", () => {
    expect(build("2026-02-10")!.strategyTypes).toContain("allocator_portfolio");
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["an impossible day", "2026-02-30"],
    ["a number", 20260210],
  ])("%s reads null, never a date", (_label, value) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(build(value)!.marksSince ?? null).toBeNull();
  });
});

// SFH-2 N1: the dashboard's earliest paused-marks day rides in beside the start
// and lands on `payload.marksTrailingSince`, parsed by the same reader.
describe("buildAllocatorPortfolioFactsheetPayload - marksTrailingSince (SFH-2 N1)", () => {
  const isoDay = (startIso: string, i: number) =>
    new Date(Date.parse(`${startIso}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
  const book: DailyReturn[] = Array.from({ length: 30 }, (_, i) => ({
    date: isoDay("2026-02-01", i),
    value: i % 2 === 0 ? 0.004 : -0.002,
  }));
  const build = (marksTrailingSince?: unknown, marksStart?: unknown) =>
    buildAllocatorPortfolioFactsheetPayload([], {
      allocatorId: "a-1",
      dailyReturns: book,
      ...(marksTrailingSince === undefined ? {} : { marksTrailingSince }),
      ...(marksStart === undefined ? {} : { marksStart }),
    });

  it("a paused-marks day in the meta becomes payload.marksTrailingSince, with or without a start", () => {
    expect(build("2026-02-20")!.marksTrailingSince).toBe("2026-02-20");
    const both = build("2026-02-20", "2026-02-10")!;
    expect(both.marksTrailingSince).toBe("2026-02-20");
    expect(both.marksSince).toBe("2026-02-10");
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["an impossible day", "2026-02-30"],
    ["a number", 20260220],
  ])("%s reads no key at all", (_label, value) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect("marksTrailingSince" in build(value)!).toBe(false);
  });
});

// Phase 185 (DERIBITFLOWTIME) D-04, SC-3: the dashboard's interim options caveat
// rides in as `optionsCashBasis` and lands on `payload.dataQuality`, only when it
// is the boolean true. A book without it keeps the payload it had before.
describe("buildAllocatorPortfolioFactsheetPayload - optionsCashBasis (185 D-04)", () => {
  const isoDay = (startIso: string, i: number) =>
    new Date(Date.parse(`${startIso}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
  const book: DailyReturn[] = Array.from({ length: 30 }, (_, i) => ({
    date: isoDay("2026-02-01", i),
    value: i % 2 === 0 ? 0.004 : -0.002,
  }));
  const build = (extra: Record<string, unknown> = {}) =>
    buildAllocatorPortfolioFactsheetPayload([], {
      allocatorId: "a-1",
      computedAt: "2026-03-01T00:00:00Z",
      dailyReturns: book,
      ...extra,
    });

  it("the flag true lands on dataQuality, beside composite false", () => {
    expect(build({ optionsCashBasis: true })!.dataQuality).toEqual({ composite: false, optionsCashBasis: true });
  });

  it.each([
    ["the string \"true\"", "true"],
    ["the number 1", 1],
    ["false", false],
    ["null", null],
    ["absent", undefined],
  ])("%s gives the payload the build without the key gives", (_label, value) => {
    const expected = build();
    expect(build(value === undefined ? {} : { optionsCashBasis: value })).toStrictEqual(expected);
    expect(expected!.dataQuality).toBeUndefined();
  });

  it("with a start day the flag adds dataQuality and keeps marksSince", () => {
    const withFlag = build({ marksStart: "2026-02-10", optionsCashBasis: true })!;
    expect(withFlag.marksSince).toBe("2026-02-10");
    expect(withFlag.dataQuality).toEqual({ composite: false, optionsCashBasis: true });
  });
});

// Phase 188 (TINYBASE) plan 08, D-02 and D-06: the days a drawn key was left out because its
// account was nearly empty ride in as `tinyBaseDays` and land on `payload.dataQuality`, only
// as a non-empty, wholly valid list of real days. A book without them keeps the payload it had.
describe("buildAllocatorPortfolioFactsheetPayload - tinyBaseDays (188 D-02, D-06)", () => {
  const isoDay = (startIso: string, i: number) =>
    new Date(Date.parse(`${startIso}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
  const book: DailyReturn[] = Array.from({ length: 30 }, (_, i) => ({
    date: isoDay("2026-02-01", i),
    value: i % 2 === 0 ? 0.004 : -0.002,
  }));
  const build = (extra: Record<string, unknown> = {}) =>
    buildAllocatorPortfolioFactsheetPayload([], {
      allocatorId: "a-1",
      computedAt: "2026-03-01T00:00:00Z",
      dailyReturns: book,
      ...extra,
    });

  it("a valid list lands on dataQuality beside composite false", () => {
    expect(build({ tinyBaseDays: ["2026-10-27", "2026-10-28"] })!.dataQuality).toEqual({
      composite: false,
      tinyBaseDays: ["2026-10-27", "2026-10-28"],
    });
  });

  it("keeps an options caveat already set, and all three of marks, caveat and days at once", () => {
    const both = build({ optionsCashBasis: true, tinyBaseDays: ["2026-10-27"] })!;
    expect(both.dataQuality).toEqual({ composite: false, optionsCashBasis: true, tinyBaseDays: ["2026-10-27"] });

    const all = build({ marksStart: "2026-02-10", optionsCashBasis: true, tinyBaseDays: ["2026-10-27", "2026-10-28"] })!;
    expect(all.marksSince).toBe("2026-02-10");
    expect(all.dataQuality).toEqual({
      composite: false,
      optionsCashBasis: true,
      tinyBaseDays: ["2026-10-27", "2026-10-28"],
    });
  });

  it("the days reach the benchmark pairing of the build (Phase 308)", () => {
    const gap = ["2026-02-10", "2026-02-11"];
    const closes = Array.from({ length: 31 }, (_, i) => ({ date: isoDay("2026-01-31", i), close: 100 + ((i * 7) % 5) }));
    const btcBenchmarkPrices = { prices: closes, through: closes[30].date, dropped: [] };
    const dailyReturns = book.filter((r) => !gap.includes(r.date));
    const paired = (extra: Record<string, unknown>) =>
      build({ dailyReturns, btcBenchmarkPrices, ...extra })!.comparators.btc.rollingCorrPaired;
    expect(paired({})).toBe(28);
    expect(paired({ tinyBaseDays: gap })).toBe(27);
  });

  it("with the days alone the payload is the build without them plus dataQuality only", () => {
    // The base build carries `dataQuality: undefined` as a key, so compare without that key on both sides.
    const { dataQuality: baseQuality, ...baseRest } = build()!;
    const { dataQuality, ...rest } = build({ tinyBaseDays: ["2026-10-27"] })!;
    expect(baseQuality).toBeUndefined();
    expect(dataQuality).toEqual({ composite: false, tinyBaseDays: ["2026-10-27"] });
    expect(rest).toStrictEqual(baseRest);
  });

  it.each([
    ["an empty list", []],
    ["an impossible date", ["2026-02-30"]],
    ["one good day and one impossible date", ["2026-10-27", "2026-02-30"]],
    ["a number", 3],
    ["a string", "2026-10-27"],
    ["null", null],
    ["absent", undefined],
  ])("%s gives the payload the build without the key gives (T-188-15)", (_label, value) => {
    const expected = build();
    expect(build(value === undefined ? {} : { tinyBaseDays: value })).toStrictEqual(expected);
    expect(expected!.dataQuality).toBeUndefined();
  });

  it.each([
    ["an impossible date", ["2026-02-30"]],
    ["a string", "2026-10-27"],
    ["a number", 3],
  ])("188 round 1 (MEDIUM-5): %s is reported to Sentry once, tagged, without the value", async (_label, value) => {
    const sentry = await import("@/lib/sentry-capture");
    const captureSpy = vi.spyOn(sentry, "captureToSentry").mockImplementation(async () => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    build({ tinyBaseDays: value });
    expect(captureSpy).toHaveBeenCalledTimes(1);
    expect(captureSpy.mock.calls[0]![1].tags.reason).toBe("tiny_base_days_malformed");
    expect(JSON.stringify(captureSpy.mock.calls[0])).not.toContain("2026-02-30");
    captureSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it.each([["an empty list", []], ["null", null], ["absent", undefined], ["a valid list", ["2026-10-27"]]])(
    "188 round 1 (MEDIUM-5): %s is not reported",
    async (_label, value) => {
      const sentry = await import("@/lib/sentry-capture");
      const captureSpy = vi.spyOn(sentry, "captureToSentry").mockImplementation(async () => {});
      build(value === undefined ? {} : { tinyBaseDays: value });
      expect(captureSpy).not.toHaveBeenCalled();
      captureSpy.mockRestore();
    },
  );

  it("a malformed list leaves an already-set options caveat untouched", () => {
    expect(build({ optionsCashBasis: true, tinyBaseDays: ["2026-02-30"] })!.dataQuality).toEqual({
      composite: false,
      optionsCashBasis: true,
    });
  });
});
