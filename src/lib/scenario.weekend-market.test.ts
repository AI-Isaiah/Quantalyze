/**
 * The MT5 weekend rule in the scenario engine (founder, 2026-12-30). An MT5 account stores a row
 * for every calendar day, so annualizing its risk with 252 understated its volatility. A blend of
 * accounts on markets closed at weekends now counts a weekend return on the next weekday; one leg
 * on a market open at weekends puts the blend on 365. Risk only: a return, CAGR or drawdown that
 * moved with the marker would be a different defect.
 */
import { describe, expect, it } from "vitest";

import { blendPeriodsPerYear } from "./closed-sets";
import {
  blendRecordPeriods,
  buildDateMapCache,
  computeScenario,
  type ComputedMetrics,
  type DailyPoint,
  type StrategyForBuilder,
} from "./scenario";
import type { WeekendMarket } from "./weekend-market";

// 140 calendar days from Monday 2026-01-05, weekend days included, ending on Sunday 2026-05-24.
const DATES = Array.from({ length: 140 }, (_, i) =>
  new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10),
);
const series = (seed: number): DailyPoint[] =>
  DATES.map((date, i) => ({ date, value: 0.0006 + 0.008 * Math.sin(i * 1.7 + seed) }));
const isWeekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());

const leg = (
  id: string,
  daily_returns: DailyPoint[],
  weekend_market?: WeekendMarket,
  asset_class: string | null = "traditional",
): StrategyForBuilder => ({
  id,
  name: id,
  codename: null,
  disclosure_tier: "public",
  strategy_types: [],
  markets: [],
  start_date: daily_returns[0].date,
  daily_returns,
  cagr: null,
  sharpe: null,
  volatility: null,
  max_drawdown: null,
  asset_class,
  ...(weekend_market ? { weekend_market } : {}),
});

function run(legs: StrategyForBuilder[], selected: string[] = legs.map((l) => l.id)): ComputedMetrics {
  const on = legs.filter((l) => selected.includes(l.id));
  return computeScenario(
    legs,
    {
      selected: Object.fromEntries(legs.map((l) => [l.id, selected.includes(l.id)])),
      weights: Object.fromEntries(legs.map((l) => [l.id, 1])),
      startDates: Object.fromEntries(legs.map((l) => [l.id, DATES[0]])),
    },
    buildDateMapCache(legs),
    blendPeriodsPerYear(on),
  );
}

/** The weekday-only record, folded by hand: this file must not check the helper with itself. */
function weekdayOnly(rows: readonly DailyPoint[]): DailyPoint[] {
  const out: DailyPoint[] = [];
  let carried = 1;
  for (const r of rows) {
    if (isWeekend(r.date)) carried *= 1 + r.value;
    else {
      out.push({ date: r.date, value: carried * (1 + r.value) - 1 });
      carried = 1;
    }
  }
  return out;
}

const RISK = ["volatility", "sharpe", "sortino"] as const;
const without = (m: ComputedMetrics) => {
  const { volatility: _v, sharpe: _s, sortino: _o, folds_weekends: _f, ...rest } = m;
  return rest;
};

describe("computeScenario and the MT5 weekend marker", () => {
  const unmarked = run([leg("a", series(0)), leg("b", series(2))]);
  const closed = run([leg("a", series(0), "closed"), leg("b", series(2), "closed")]);

  it("no marker: every risk figure stands on every row at 252, and no new key appears", () => {
    // Hand sums over the engine's own daily series, the pre-marker definition.
    const r = unmarked.portfolio_daily_returns!.map((d) => d.value);
    const mean = r.reduce((s, x) => s + x, 0) / r.length;
    const sd = Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1));
    expect(r).toHaveLength(140);
    expect(unmarked.volatility).toBeCloseTo(sd * Math.sqrt(252), 5);
    expect(unmarked.sharpe).toBeCloseTo((mean * 252) / (sd * Math.sqrt(252)), 3);
    expect("folds_weekends" in unmarked).toBe(false);
  });

  it("closed-only: volatility, Sharpe and Sortino are those of the weekday-only record at 252", () => {
    const folded = run([leg("blend", weekdayOnly(unmarked.portfolio_daily_returns!))]);
    for (const k of RISK) {
      expect(closed[k]).toBe(folded[k]);
      expect(closed[k]).not.toBe(unmarked[k]);
    }
    expect(closed.folds_weekends).toBe(true);
  });

  it("closed-only: every return, drawdown, curve and correlation is the unmarked blend's, exactly", () => {
    expect(without(closed)).toEqual(without(unmarked));
  });

  it.each(["open", "unknown"] as const)("one %s leg puts the blend on 365 with every row its own day", (m) => {
    const got = run([leg("a", series(0), m), leg("b", series(2), "closed")]);
    expect(got.volatility).toBeCloseTo((unmarked.volatility! * Math.sqrt(365)) / Math.sqrt(252), 4);
    expect(got.folds_weekends).toBeUndefined();
    expect(without(got)).toEqual(without(unmarked));
  });

  it("closed + crypto: 365 and no fold, the house rule for a blend with a crypto leg", () => {
    const got = run([leg("a", series(0), "closed"), leg("c", series(2), undefined, "crypto")]);
    const plain = run([leg("a", series(0)), leg("c", series(2), undefined, "crypto")]);
    expect(got).toEqual(plain);
  });

  it("a deselected closed leg has no say: the remaining blend keeps its figures", () => {
    const legs = [leg("a", series(0)), leg("b", series(2), "closed")];
    expect(run(legs, ["a"])).toEqual(run([leg("a", series(0)), leg("b", series(2))], ["a"]));
  });

  it("the minimum record never moves with the marker, only with the asset class", () => {
    const open = [leg("a", series(0), "open")];
    expect(blendPeriodsPerYear(open)).toBe(365);
    expect(blendRecordPeriods(open)).toBe(252);
    expect(blendRecordPeriods([leg("c", series(0), undefined, "crypto")])).toBe(365);
  });
});
