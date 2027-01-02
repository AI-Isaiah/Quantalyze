/**
 * The MT5 weekend rule (founder, 2026-12-30), TypeScript half. The shared cases and the record's
 * expected figures are the ones `analytics-service/tests/test_weekend_market.py` runs; the figures
 * were computed without either engine, so a drift between the two shows up as one red side.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildFactsheetPayload, deriveSeriesBundle } from "./factsheet/build-payload";
import type { BuildFactsheetOpts } from "./factsheet/build-payload";
import { windowView } from "@/app/factsheet/[id]/v2/basis-context";
import { foldWeekends, parseWeekendMarket, riskClock } from "./weekend-market";
import type { WeekendMarket } from "./weekend-market";

type Rows = Array<[string, number | null]>;
const CASES = JSON.parse(
  readFileSync(join(process.cwd(), "analytics-service/tests/fixtures/weekend_market_cases.json"), "utf8"),
) as {
  risk_clock: Array<{ asset_periods: number; marker: WeekendMarket | null; periods_per_year: number; fold: boolean }>;
  fold: Array<{ name: string; rows: Rows; folded: Rows }>;
  record: {
    returns: Array<[string, number]>;
    btc_closes: Array<[string, number]>;
    expected: Record<"closed" | "open" | "no_marker", Record<string, number>>;
  };
};

const daily = (rows: Rows) => rows.map(([date, value]) => ({ date, value: value ?? NaN }));
const isWeekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());

const RECORD = CASES.record.returns.map(([date, value]) => ({ date, value }));
const BTC = {
  prices: CASES.record.btc_closes.map(([date, close]) => ({ date, close })),
  through: CASES.record.btc_closes[CASES.record.btc_closes.length - 1][0],
  dropped: [],
};
const STRATEGY = {
  id: "s-weekend",
  name: "Weekend Fixture",
  types: ["quant"],
  markets: ["forex"],
  computedAt: "2026-10-01T00:00:00Z",
  trustTier: null,
  assetClass: "traditional",
  ingestSource: "csv" as const,
};
const build = (weekendMarket?: WeekendMarket | null, rest: Partial<BuildFactsheetOpts> = {}, rows = RECORD) =>
  buildFactsheetPayload(STRATEGY, rows, {
    benchmarkPrices: BTC,
    recordObservations: 198,
    ...rest,
    ...(weekendMarket === undefined ? {} : { weekendMarket }),
  })!;

describe("the shared cases", () => {
  it.each(CASES.risk_clock)("clock $asset_periods / $marker", (c) => {
    expect(riskClock(c.asset_periods, c.marker)).toEqual({ periodsPerYear: c.periods_per_year, foldWeekends: c.fold });
  });

  it.each(CASES.fold)("fold: $name", (c) => {
    const folded = foldWeekends(daily(c.rows));
    expect(folded.map((r) => r.date)).toEqual(c.folded.map(([d]) => d));
    folded.forEach((r, i) => {
      const want = c.folded[i][1];
      if (want === null) expect(r.value).toBeNaN();
      else expect(r.value).toBeCloseTo(want, 14);
    });
  });

  it("an unrecognised stored value is no marker, so the figure stays what it was", () => {
    expect([parseWeekendMarket("closed"), parseWeekendMarket("shut"), parseWeekendMarket(undefined)]).toEqual([
      "closed",
      null,
      null,
    ]);
  });
});

describe("the factsheet", () => {
  // Volatility and the benchmark figures must stand on one set of days: a volatility on weekdays
  // beside an alpha on calendar days would describe two different records.
  it.each(["closed", "open", "no_marker"] as const)("%s: every risk and BTC figure matches the independent calculation", (key) => {
    const p = build(key === "no_marker" ? null : key);
    const want = CASES.record.expected[key];
    const joint = p.comparators.btc.joint!;
    const got = {
      volatility: p.strategyMetrics.ann_vol,
      sharpe: p.strategyMetrics.sharpe,
      sortino: p.strategyMetrics.sortino,
      alpha: joint.alpha,
      beta: joint.beta,
      information_ratio: joint.info_ratio,
    };
    for (const [name, value] of Object.entries(got)) {
      expect(Math.abs(value / want[name] - 1), name).toBeLessThan(1e-9);
    }
  });

  it("closed: levels, returns, drawdown and distribution figures do not move", () => {
    const base = build();
    const closed = build("closed");
    for (const key of [
      "dates", "strategyReturns", "strategyEquity", "strategyDrawdowns", "strategyWorst10", "monthlyReturns",
      "dailyHeatmap", "quantiles", "streaks", "calmarByYear", "stressWindows", "figureRecord",
    ] as const) {
      expect(closed[key], key).toEqual(base[key]);
    }
    const { ann_vol: _v, sharpe: _s, sortino: _o, ...levels } = closed.strategyMetrics;
    const { ann_vol: _v0, sharpe: _s0, sortino: _o0, ...levels0 } = base.strategyMetrics;
    expect(levels).toEqual(levels0);
    for (const key of ["cumulative", "cumVsBench", "dailyReturns", "through"] as const) {
      expect(closed.comparators.btc[key], key).toEqual(base.comparators.btc[key]);
    }
    expect(closed.bootstrapCI.max_dd).toEqual(base.bootstrapCI.max_dd);
  });

  it("closed: every risk figure is the one the weekday-only record gives", () => {
    const closed = build("closed");
    const weekdays = build(null, {}, foldWeekends(RECORD));
    expect(closed.correlations).toEqual(weekdays.correlations);
    expect(closed.correlationMatrix).toEqual(weekdays.correlationMatrix);
    expect(closed.comparators.spx.joint).toEqual(weekdays.comparators.spx.joint);
    expect(closed.bootstrapCI.sharpe).toEqual(weekdays.bootstrapCI.sharpe);
    const onWeekdays = (xs: Array<number | null>) => xs.filter((_, i) => !isWeekend(closed.dates[i]));
    for (const key of ["strategyRollingVol", "strategyRollingSharpe", "strategyRollingSortino"] as const) {
      expect(closed[key]).toHaveLength(closed.dates.length);
      expect(onWeekdays(closed[key]), key).toEqual(weekdays[key]);
    }
    expect(onWeekdays(closed.comparators.btc.rollingBeta!)).toEqual(weekdays.comparators.btc.rollingBeta);
  });

  it("closed: a record that ends on a Sunday still has a current rolling window (Friday's)", () => {
    const toSunday = RECORD.slice(0, RECORD.findLastIndex((r) => new Date(`${r.date}T00:00:00Z`).getUTCDay() === 0) + 1);
    const vol = build("closed", {}, toSunday).strategyRollingVol;
    expect(vol[vol.length - 1]).not.toBeNull();
    expect(vol[vol.length - 1]).toBe(vol[vol.length - 3]);
  });

  it("closed: a 1-year window starts at the same calendar day of the axis", () => {
    const start = Date.parse("2024-01-01T00:00:00Z");
    const rows = Array.from({ length: 500 }, (_, i) => ({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      value: Math.sin(i * 0.37) * 0.01,
    }));
    const p = build("closed", { benchmarkPrices: { unavailable: true } }, rows);
    const first = p.rollingWindow1y!.window - 1;
    expect(p.strategyRollingVol1y![first]).not.toBeNull();
    expect(p.strategyRollingVol1y![first - 1]).toBeNull();
  });

  it("closed: a selected range keeps the rule", () => {
    const closed = build("closed");
    const view = windowView(closed, 0, 99);
    const folded = foldWeekends(RECORD.slice(0, 100));
    const want = deriveSeriesBundle(folded, {
      periodsPerYear: 252,
      isArithmetic: false,
      markets: STRATEGY.markets,
      strategyName: STRATEGY.name,
      benchmarkPrices: BTC,
      figureRecord: closed.figureRecord ?? null,
    });
    expect(view.strategyMetrics.ann_vol).toBe(want.strategyMetrics.ann_vol);
    expect(view.comparators.btc.joint).toEqual(want.comparators.btc.joint);
  });

  it("closed: a selected range of one weekend shows no risk figure and does not throw", () => {
    const sat = RECORD.findIndex((r) => new Date(`${r.date}T00:00:00Z`).getUTCDay() === 6);
    const view = windowView(build("closed"), sat, sat + 1);
    expect(view.strategyMetrics.ann_vol).toBeNaN();
    expect(Number.isFinite(view.strategyMetrics.cum_ret)).toBe(true);
  });

  it("open and unknown read alike: 365, every row its own day", () => {
    const open = build("open");
    expect(open).toEqual(build("unknown"));
    expect(open.periodsPerYear).toBe(365);
    expect("foldWeekends" in open).toBe(false);
    // The minimum record length stays the asset class's, as on every list.
    expect(open.figureRecord).toEqual(build().figureRecord);
  });

  it("open: the two halves of Style Drift ride the headline's clock", () => {
    const halves = (p: ReturnType<typeof build>) => [p.styleDrift!.h1.ann_vol, p.styleDrift!.h2.ann_vol];
    const base = halves(build());
    halves(build("open")).forEach((vol, i) => expect(vol / base[i]).toBeCloseTo(Math.sqrt(365 / 252), 12));
  });

  it("no marker, a crypto record, a simple method and a composite are byte-identical to today", () => {
    const bytes = (p: unknown) => JSON.stringify(p);
    expect(bytes(build(null))).toBe(bytes(build()));
    const simple = { cumulativeMethod: "arithmetic" as const };
    expect(bytes(build("closed", simple))).toBe(bytes(build(undefined, simple)));
    const composite = { dataQuality: { composite: true } } as Partial<BuildFactsheetOpts>;
    expect(bytes(build("open", composite))).toBe(bytes(build(undefined, composite)));
    const crypto = (weekendMarket?: WeekendMarket) =>
      buildFactsheetPayload({ ...STRATEGY, assetClass: "crypto" }, RECORD, { benchmarkPrices: BTC, weekendMarket });
    expect(bytes(crypto("closed"))).toBe(bytes(crypto()));
  });
});
