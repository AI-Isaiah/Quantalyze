/**
 * The MT5 weekend marker on its way from the stored rows to every scenario surface. A surface
 * that drops it shows another volatility for the same book than the one beside it, and a
 * benchmark figure paired on other days than that volatility is not comparable with it.
 */
import { describe, expect, it, vi } from "vitest";

// `queries.ts` pulls server-only modules; the baseline builder under test is a pure function.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { liveBaselineMetricsFromPerKeyDailies } from "@/lib/queries";
import { resolveSharedScenario } from "@/app/scenario-share/[token]/share-resolve";
import type { DailyPoint } from "@/lib/scenario";
import type { WeekendMarket } from "@/lib/weekend-market";
import { buildScenarioFactsheetPayload } from "../widgets/performance/scenario-factsheet-payload";
import { buildLiveBookDraft, computeDraftColumn, type ScenarioCompareInputs } from "./scenario-compare";
import { computeScenarioBenchmark, pairScenarioWithBtc } from "./scenario-benchmark";
import { computeScenarioStress } from "./scenario-stress";
import { SCENARIO_SCHEMA_VERSION, type ScenarioDraft } from "./scenario-state";

// 140 calendar days from Monday 2026-01-05, ending on Sunday 2026-05-24.
const day = (i: number) => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);
const series = (seed: number): DailyPoint[] =>
  Array.from({ length: 140 }, (_, i) => ({ date: day(i), value: 0.0006 + 0.008 * Math.sin(i * 1.7 + seed) }));
const BTC = {
  prices: Array.from({ length: 141 }, (_, i) => ({
    date: day(i - 1),
    close: 60_000 * (1 + 0.03 * Math.sin(i * 0.9) + 0.0008 * i),
  })),
  dropped: [] as string[],
};
const isWeekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());

const KEYS = { "key-a": series(0), "key-b": series(2) };
const inputs = (markers?: Record<string, WeekendMarket>): ScenarioCompareInputs => ({
  addedStrategyReturnsLookup: {},
  addedStrategyMetadataLookup: {},
  perKeyReturnsByApiKeyId: KEYS,
  contributingApiKeyIds: ["key-a", "key-b"],
  equityByApiKeyId: { "key-a": 10_000, "key-b": 30_000 },
  exchangeByApiKeyId: { "key-a": "mt5", "key-b": "mt5" },
  ...(markers ? { weekendMarketByApiKeyId: markers } : {}),
});
const live = (markers?: Record<string, WeekendMarket>) =>
  computeDraftColumn(buildLiveBookDraft(true, ["key-a", "key-b"]), inputs(markers));
const CLOSED = { "key-a": "closed", "key-b": "closed" } as const;

describe("the per-key legs", () => {
  it("a closed book folds, an open key puts it on 365, and the record basis stays the asset class's", () => {
    expect(live()).toMatchObject({ periodsPerYear: 252, recordPeriodsPerYear: 252 });
    expect(live().metrics.folds_weekends).toBeUndefined();
    expect(live(CLOSED)).toMatchObject({ periodsPerYear: 252, recordPeriodsPerYear: 252, metrics: { folds_weekends: true } });
    const open = live({ "key-a": "open", "key-b": "closed" });
    expect(open).toMatchObject({ periodsPerYear: 365, recordPeriodsPerYear: 252 });
    expect(open.metrics.folds_weekends).toBeUndefined();
  });

  it("the server's live baseline prints the compare column's Sharpe for the same marked keys", () => {
    const baseline = (markers?: Record<string, WeekendMarket>) =>
      liveBaselineMetricsFromPerKeyDailies(
        [], KEYS, {}, { "key-a": "mt5", "key-b": "mt5" }, { "key-a": 10_000, "key-b": 30_000 }, markers,
      );
    expect(baseline(CLOSED).sharpe).toBe(live(CLOSED).metrics.sharpe);
    expect(baseline(CLOSED).sharpe).not.toBe(baseline().sharpe);
    expect({ ...baseline(CLOSED), sharpe: null }).toEqual({ ...baseline(), sharpe: null });
  });
});

describe("a shared link", () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  const draft: ScenarioDraft = {
    schema_version: SCENARIO_SCHEMA_VERSION,
    init_holdings_fingerprint: "",
    toggleByScopeRef: { [ID]: true },
    addedStrategies: [{ id: ID as never, name: "Added", markets: [], strategy_types: [] }],
    weightOverrides: { [ID]: 1 },
    memberKeyIds: [],
    lastEditedAt: "2026-12-30T00:00:00.000Z",
  };
  const row = { name: "s", draft, schema_version: SCENARIO_SCHEMA_VERSION, series: [{ strategy_id: ID, daily_returns: series(0) }] };
  const shared = (marker?: WeekendMarket) => {
    const r = resolveSharedScenario(
      row, { [ID]: "traditional" }, {}, {}, null, {}, {}, marker ? { [ID]: marker } : undefined,
    );
    if (r.kind !== "ok") throw new Error("expected ok");
    return r;
  };

  it("prints what the owner's own column prints for the same marked strategy", () => {
    const owner = computeDraftColumn(draft, {
      addedStrategyReturnsLookup: { [ID]: series(0) },
      addedStrategyMetadataLookup: {
        [ID]: { disclosure_tier: "public", cagr: null, sharpe: null, asset_class: "traditional", weekend_market: "closed" },
      },
    });
    expect(shared("closed").metrics).toEqual(owner.metrics);
    expect(shared("closed").metrics.volatility).not.toBe(shared().metrics.volatility);
    expect(shared("open")).toMatchObject({ periodsPerYear: 365, recordPeriodsPerYear: 252 });
  });
});

describe("the benchmark figures beside a folded volatility", () => {
  const { metrics } = live(CLOSED);
  const daily = metrics.portfolio_daily_returns!;

  it("pair the weekday-only record, BTC's side of a Monday being its move since Friday", () => {
    const { dates, b } = pairScenarioWithBtc(daily, BTC, undefined, true);
    expect(dates.some(isWeekend)).toBe(false);
    const close = new Map(BTC.prices.map((p) => [p.date, p.close]));
    // Monday 2026-01-12 against Friday 2026-01-09.
    expect(b[dates.indexOf("2026-01-12")]).toBeCloseTo(close.get("2026-01-12")! / close.get("2026-01-09")! - 1, 12);
  });

  it("the information ratio is the folded pairs' own mean over their own dispersion", () => {
    const { p, b } = pairScenarioWithBtc(daily, BTC, undefined, true);
    const x = p.map((v, i) => v - b[i]);
    const mean = x.reduce((s, v) => s + v, 0) / x.length;
    const sd = Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / (x.length - 1));
    const bench = computeScenarioBenchmark(daily, BTC, 252, undefined, true);
    expect(bench.n).toBe(100);
    expect(bench.trackingError).toBeCloseTo(sd * Math.sqrt(252), 10);
    expect(bench.informationRatio).toBeCloseTo((mean / sd) * Math.sqrt(252), 10);
    expect(bench.beta).not.toBeCloseTo(computeScenarioBenchmark(daily, BTC, 252).beta!, 4);
  });

  it("the stress section's beta is the benchmark section's; its VaR keeps every day", () => {
    const stress = computeScenarioStress(daily, BTC, { foldsWeekends: true });
    expect(stress.beta).toBe(computeScenarioBenchmark(daily, BTC, 252, undefined, true).beta);
    expect(stress.var).toBe(computeScenarioStress(daily, BTC).var);
  });
});

describe("the scenario factsheet of a folded blend", () => {
  const { metrics } = live(CLOSED);
  const portfolioDaily = metrics.portfolio_daily_returns!;
  const build = (foldsWeekends?: boolean) =>
    buildScenarioFactsheetPayload({ benchmark: null, portfolioDaily, periodsPerYear: 252, foldsWeekends });

  it("prints the engine's risk figures and keeps every level, return and drawdown", () => {
    const folded = build(true);
    const plain = build();
    expect(folded.strategyMetrics.ann_vol).toBeCloseTo(metrics.volatility!, 5);
    expect(folded.strategyMetrics.sharpe).toBeCloseTo(metrics.sharpe!, 3);
    expect(folded.strategyMetrics.sortino).toBeCloseTo(metrics.sortino!, 3);
    const { ann_vol: _v, sharpe: _s, sortino: _o, ...levels } = folded.strategyMetrics;
    expect(plain.strategyMetrics).toMatchObject(levels);
    for (const k of ["dates", "strategyEquity", "strategyDrawdowns", "strategyReturns", "monthlyReturns", "quantiles", "figureRecord"] as const) {
      expect(folded[k]).toEqual(plain[k]);
    }
  });

  it("the rolling series ends on the last weekday's window, on the unchanged axis", () => {
    const { dates, strategyRollingVol } = build(true);
    expect(strategyRollingVol).toHaveLength(dates.length);
    // The record ends on a Sunday: Saturday and Sunday repeat Friday's window.
    expect(strategyRollingVol.at(-1)).toBe(strategyRollingVol.at(-3));
    expect(strategyRollingVol.at(-3)).not.toBeNull();
    expect(strategyRollingVol.at(-3)).not.toBe(strategyRollingVol.at(-4));
  });

  it("without the fold the payload is unchanged, key for key", () => {
    expect(build(false)).toEqual(build());
    expect("foldWeekends" in build(false)).toBe(false);
    expect(build(true).foldWeekends).toBe(true);
  });
});
