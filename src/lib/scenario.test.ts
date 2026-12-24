import { describe, it, expect, vi } from "vitest";
import {
  buildDateMapCache,
  computeScenario,
  computeStrategyCurve,
  computeCompositeCurve,
  toWealth,
  type StrategyForBuilder,
  type DailyPoint,
  type ScenarioState,
} from "./scenario";

/**
 * Regression-critical tests for @/lib/scenario.
 *
 * This module powers the YTD chart on /allocations (My Allocation), the
 * /scenarios sandbox, and the Favorites panel overlay. It was lifted out
 * of ScenarioBuilder.tsx in PR 3 of the My Allocation restructure. Four
 * behaviors were specifically flagged by the eng review as "regression
 * candidates" because they were previously patched in ScenarioBuilder
 * and a future refactor could silently drift them. Each has a test
 * below named with "[REGRESSION PIN: ...]" so the intent stays legible
 * when the suite grows.
 *
 *   1. Weight renormalization on staggered start dates
 *   2. Avg pairwise correlation uses ABSOLUTE values
 *   3. Sortino divides the downside RMS by TOTAL observations, not by
 *      the count of negative days
 *   4. Include-from date honored per-strategy (not reduced to a global
 *      max — earlier includes actually take effect)
 */

// =========================================================================
// Test helpers
// =========================================================================

/** Generate N sequential business-day ISO dates starting at startDate. */
function buildDates(startDate: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(startDate + "T00:00:00Z");
  let i = 0;
  while (out.length < n) {
    // Skip weekends (getUTCDay: 0=Sun, 6=Sat).
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      out.push(d.toISOString().slice(0, 10));
    }
    d.setUTCDate(d.getUTCDate() + 1);
    i++;
    if (i > n * 3) break; // safety
  }
  return out;
}

/** A fixed-return strategy: every day returns exactly `value`. */
function constantReturnStrategy(
  id: string,
  dates: string[],
  value: number,
  overrides: Partial<StrategyForBuilder> = {},
): StrategyForBuilder {
  return {
    id,
    name: `Strategy ${id}`,
    codename: null,
    disclosure_tier: "institutional",
    strategy_types: ["arbitrage"],
    markets: ["BTC"],
    start_date: dates[0] ?? null,
    daily_returns: dates.map((date) => ({ date, value })),
    cagr: null,
    sharpe: null,
    volatility: null,
    max_drawdown: null,
    ...overrides,
  };
}

/** A strategy with an alternating positive/negative pattern. */
function alternatingStrategy(
  id: string,
  dates: string[],
  up: number,
  down: number,
): StrategyForBuilder {
  return constantReturnStrategy(id, dates, 0, {
    daily_returns: dates.map((date, i) => ({
      date,
      value: i % 2 === 0 ? up : down,
    })),
  });
}

function defaultState(strategies: StrategyForBuilder[]): ScenarioState {
  const selected: Record<string, boolean> = {};
  const weights: Record<string, number> = {};
  const startDates: Record<string, string> = {};
  for (const s of strategies) {
    selected[s.id] = true;
    weights[s.id] = 1;
    startDates[s.id] = s.start_date ?? "2022-01-01";
  }
  return { selected, weights, startDates };
}

// =========================================================================
// Basic edge cases
// =========================================================================

describe("computeScenario — edge cases", () => {
  it("returns null metrics when no strategies are selected", () => {
    const dates = buildDates("2024-01-02", 50);
    const strategies = [constantReturnStrategy("a", dates, 0.001)];
    const state = defaultState(strategies);
    state.selected["a"] = false; // deselect all

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.n).toBe(0);
    expect(metrics.twr).toBeNull();
    expect(metrics.cagr).toBeNull();
    expect(metrics.sharpe).toBeNull();
    expect(metrics.equity_curve).toEqual([]);
    expect(metrics.effective_start).toBeNull();
    expect(metrics.effective_end).toBeNull();
  });

  it("returns null metrics when fewer than 10 common days exist", () => {
    const dates = buildDates("2024-01-02", 5);
    const strategies = [constantReturnStrategy("a", dates, 0.001)];
    const state = defaultState(strategies);

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.n).toBe(5);
    expect(metrics.twr).toBeNull();
    expect(metrics.cagr).toBeNull();
    expect(metrics.sharpe).toBeNull();
    expect(metrics.equity_curve).toEqual([]);
    // effective_start/end still populated from the commonDates that
    // exist, even though metrics are null (useful for UX messaging).
    expect(metrics.effective_start).toBe(dates[0]);
    expect(metrics.effective_end).toBe(dates[4]);
  });

  it("[REGRESSION PIN: catastrophic-day guard] returns null metrics when any single day has return ≤ -100% (cumulative wealth flips sign)", () => {
    // Reported as Phase 10 ISSUE-001 — demo allocator with thin OKX
    // history (3 months) + a stablecoin holding showed -79,017% YTD TWR
    // and -10,976% Max DD in the Scenario tab. Root cause: at least one
    // day in `daily_returns` had a value ≤ -1 (impossible for real
    // long-only positions; signals data-quality issue — bad return
    // units, mis-stamped returns_series, or stablecoin price feed
    // glitch). Once cumulative wealth flips sign, twr/cagr/sharpe/maxDD
    // become mathematically meaningless. The guard returns null KPIs so
    // KpiStrip renders honest em-dashes instead of astronomical garbage.
    const dates = buildDates("2024-01-02", 50);
    // Day 5 has a -1.05 return (more than -100%) — clearly bad data.
    const dailyReturns: DailyPoint[] = dates.map((date, i) => ({
      date,
      value: i === 5 ? -1.05 : 0.001,
    }));
    const strategy: StrategyForBuilder = {
      ...constantReturnStrategy("a", dates, 0),
      daily_returns: dailyReturns,
    };
    const cache = buildDateMapCache([strategy]);
    const metrics = computeScenario([strategy], defaultState([strategy]), cache);

    expect(metrics.n).toBe(50);
    // All KPIs nulled out by the guard — KpiStrip will render em-dash.
    expect(metrics.twr).toBeNull();
    expect(metrics.cagr).toBeNull();
    expect(metrics.volatility).toBeNull();
    expect(metrics.sharpe).toBeNull();
    expect(metrics.sortino).toBeNull();
    expect(metrics.max_drawdown).toBeNull();
    expect(metrics.max_dd_days).toBeNull();
    expect(metrics.correlation_matrix).toBeNull();
    expect(metrics.avg_pairwise_correlation).toBeNull();
    // Equity curve also suppressed (plotting bad data misleads more
    // than empty state).
    expect(metrics.equity_curve).toEqual([]);
    // effective_start/end still populated so downstream UX can render
    // a "data quality issue" message keyed to the real date range.
    expect(metrics.effective_start).toBe(dates[0]);
    expect(metrics.effective_end).toBe(dates[49]);
  });

  it("a blend whose range opens on a loss counts that loss in the drawdown, as the factsheet body does (293)", () => {
    const dates = buildDates("2024-01-02", 12);
    // Opens -10%, then +2% a day: the deepest point is day one, 0.90 against the opening 1.00.
    // The wealth passes 1.00 again on day 7 (0.9 * 1.02^6 = 1.0136), so days 1-6 are underwater.
    const strategy = constantReturnStrategy("a", dates, 0, {
      daily_returns: dates.map((date, i) => ({ date, value: i === 0 ? -0.1 : 0.02 })),
    });
    const m = computeScenario([strategy], defaultState([strategy]), buildDateMapCache([strategy]));
    expect(m.max_drawdown).toBe(-0.1);
    expect(m.max_dd_days).toBe(6);
  });

  it("[REGRESSION PIN: catastrophic-day guard] does NOT trigger for normal market crashes (-50% single day)", () => {
    // Sanity check: a -50% single day is bad but plausible (Black
    // Monday, COVID crash, etc.). Cumulative stays positive, metrics
    // should compute normally.
    const dates = buildDates("2024-01-02", 50);
    const dailyReturns: DailyPoint[] = dates.map((date, i) => ({
      date,
      value: i === 5 ? -0.5 : 0.001,
    }));
    const strategy: StrategyForBuilder = {
      ...constantReturnStrategy("a", dates, 0),
      daily_returns: dailyReturns,
    };
    const cache = buildDateMapCache([strategy]);
    const metrics = computeScenario([strategy], defaultState([strategy]), cache);

    expect(metrics.n).toBe(50);
    expect(metrics.twr).not.toBeNull();
    expect(metrics.twr).toBeLessThan(0); // ends negative after the -50% day
    expect(metrics.twr).toBeGreaterThan(-1); // but cumulative wealth stays positive
    expect(metrics.equity_curve.length).toBeGreaterThan(0);
  });

  // M-0481 — Pitfall 1 contract pin (cumulative-RETURN vs wealth form).
  //
  // queries.ts::liveBaselineMetricsFromPerKeyDailies feeds per-key returns into
  // computeScenario and then converts the result to wealth form with
  // `value: p.value + 1` (the "EquityChart expects wealth-form" fix). That +1
  // is correct ONLY because computeScenario emits cumulative RETURN values
  // (0.0-based: `cumulative[i] - 1`). If a future scenario.ts refactor emitted
  // wealth-form directly (1.0-based), the +1 in queries.ts would silently
  // double-count and the live-baseline equity series would start near 2.0
  // instead of 1.0 — visible only in the production drawer. This test pins the
  // contract the caller depends on so that drift fails here, loudly.
  it("[REGRESSION PIN: M-0481] equity_curve emits cumulative-RETURN form (0-based), not wealth (1.0-based)", () => {
    const dates = buildDates("2024-01-02", 30);
    const r = 0.01; // +1% every day
    const strategies = [constantReturnStrategy("a", dates, r)];
    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.equity_curve.length).toBeGreaterThan(0);

    // First emitted point is at i=0 → cumulative after the first day's return,
    // expressed as a RETURN: (1 + r) - 1 = r ≈ 0.01. In wealth form it would
    // be ≈ 1.01. The distinction is the whole point of the +1 in queries.ts.
    const first = metrics.equity_curve[0];
    expect(first.value).toBeCloseTo(r, 4);
    expect(first.value).toBeLessThan(0.5); // NOT ~1.0 wealth form

    // Last point: cumulative compounded return over the full window, which
    // (in return form) equals the reported TWR. If the curve were wealth-form
    // the final point would be twr + 1, breaking this identity.
    const last = metrics.equity_curve[metrics.equity_curve.length - 1];
    expect(last.value).toBeCloseTo(metrics.twr as number, 4);
    // Compounded return is well above the first day's single-period return.
    expect(last.value).toBeGreaterThan(first.value);

    // Applying the queries.ts wealth-form conversion (p.value + 1) must yield
    // a series that STARTS at ~1.0+, proving the +1 is the correct bridge.
    const wealth = metrics.equity_curve.map((p) => p.value + 1);
    expect(wealth[0]).toBeCloseTo(1 + r, 4);
    expect(wealth[0]).toBeGreaterThan(1.0);
  });

  it("single-strategy identity: composite TWR matches (1+r)^n for a constant-return strategy", () => {
    // 252 business days of a constant +0.1% daily return.
    const dates = buildDates("2024-01-02", 252);
    const r = 0.001;
    const strategies = [constantReturnStrategy("a", dates, r)];
    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.n).toBe(252);
    // TWR = (1 + r)^252 - 1
    const expectedTwr = Math.pow(1 + r, 252) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
    // Max drawdown on a monotonically-up series is ~0 (floating-point
    // precision; allow a tiny epsilon).
    expect(metrics.max_drawdown).toBeCloseTo(0, 4);
    // Vol is effectively 0 for a constant series, so Sharpe is either
    // null (if vol rounds to exactly 0) or enormous (if float error
    // produces a tiny non-zero vol). We don't assert on Sharpe here —
    // the point of this test is the TWR identity.
  });
});

// =========================================================================
// Weighted composite math
// =========================================================================

describe("computeScenario — weighted composites", () => {
  it("equal-weighted two strategies average their daily returns", () => {
    const dates = buildDates("2024-01-02", 60);
    // Strategy a: +0.2% every day. Strategy b: -0.1% every day. Equal
    // weights → portfolio daily = (+0.002 + -0.001) / 2 = +0.0005.
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, -0.001),
    ];
    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    const expectedDaily = 0.0005;
    const expectedTwr = Math.pow(1 + expectedDaily, 60) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
  });

  it("weights normalize: 2:1 weighting blends returns proportionally", () => {
    const dates = buildDates("2024-01-02", 60);
    const strategies = [
      constantReturnStrategy("a", dates, 0.003),
      constantReturnStrategy("b", dates, 0.001),
    ];
    const state = defaultState(strategies);
    state.weights = { a: 2, b: 1 }; // 2/3 a, 1/3 b

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, state, cache);

    // (2/3)*0.003 + (1/3)*0.001 = 0.00233...
    const expectedDaily = (2 / 3) * 0.003 + (1 / 3) * 0.001;
    const expectedTwr = Math.pow(1 + expectedDaily, 60) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
  });
});

// =========================================================================
// Regression pins
// =========================================================================

describe("computeScenario — [REGRESSION PIN] staggered start weight renormalization", () => {
  it("earlier strategy contributes alone before the later strategy's include-from date", () => {
    // Strategy a covers the full window; strategy b only starts 20 days in.
    // On days 0-19, the composite should equal a's returns (not (a+b)/2
    // with b zero-filled, which would halve the return).
    const dates = buildDates("2024-01-02", 60);
    const stratA = constantReturnStrategy("a", dates, 0.002);
    const stratB = constantReturnStrategy("b", dates, 0.004);
    const strategies = [stratA, stratB];

    const state = defaultState(strategies);
    // Push b's include-from to the 21st business day (index 20).
    state.startDates["b"] = dates[20];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, state, cache);

    // During days 0-19, portfolio_daily should renormalize to a's full
    // weight (1.0) so the return is 0.002, not (0.002 + 0) / 2 = 0.001.
    // During days 20-59, equal-weight of a+b → (0.002 + 0.004) / 2 = 0.003.
    //
    // Cumulative ≈ (1.002^20) * (1.003^40) - 1
    const firstHalf = Math.pow(1 + 0.002, 20);
    const secondHalf = Math.pow(1 + 0.003, 40);
    const expectedTwr = firstHalf * secondHalf - 1;

    expect(metrics.twr).toBeCloseTo(expectedTwr, 3);
  });

  it("never 'shrinks' the scenario window to the overlap when a late-inception strategy joins", () => {
    // v1.5 UNION-WHEN-ABSENT PIN. This documents the PRESERVED absent-`window`
    // legacy path: with NO `state.window`, the engine keeps its UNION axis +
    // 0-fill-tail + renormalize convention byte-identically (LOAD-BEARING, 55-
    // CONTEXT §Decisions — protects the own-book callers queries.ts:2208/:2356,
    // computeCompositeCurve, and share-resolve). The NEW coverage-window /
    // intersection behavior fires ONLY when `state.window` is present and is
    // asserted by the ADDITIVE cases below — it never re-bases THIS pin.
    //
    // Strategy a has 60 days of history. Strategy b joins on day 40.
    // Before the regression fix, the scenario window was clamped to the
    // OVERLAP (20 days). After the fix, the window is the UNION (60
    // days), with b zero-filled (and weights renormalized) on days 0-39.
    const dates = buildDates("2024-01-02", 60);
    const stratA = constantReturnStrategy("a", dates, 0.001);
    const stratB = constantReturnStrategy("b", dates.slice(40), 0.002);
    const strategies = [stratA, stratB];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    // If the window were clamped to the overlap (20 days), n would be
    // 20. The regression-fixed behavior returns n = 60.
    expect(metrics.n).toBe(60);
    expect(metrics.effective_start).toBe(dates[0]);
    expect(metrics.effective_end).toBe(dates[59]);
  });
});

// =========================================================================
// v1.5 COVERAGE-WINDOW BLEND (ADR-001, BLEND-01…06)
//
// When `state.window` is PRESENT, computeScenario blends ONLY members whose
// coverage span ⊇ the window, with a CONSTANT divisor = member count. An ended
// strategy (span ends before winEnd) is NOT a member and no longer dilutes the
// mean toward zero (the whole reason for v1.5). These cases are ADDITIVE — the
// absent-`window` union pin above stays green.
// =========================================================================

describe("computeScenario — v1.5 coverage window", () => {
  it("[BLEND-01] with an explicit window the axis is exactly [winStart,winEnd] and n === trading-day count", () => {
    const dates = buildDates("2024-01-02", 60);
    const strategies = [constantReturnStrategy("a", dates, 0.001)];
    const cache = buildDateMapCache(strategies);
    // Window = the middle 20 days [dates[20], dates[39]].
    const state: ScenarioState = {
      ...defaultState(strategies),
      window: { start: dates[20], end: dates[39] },
    };
    const metrics = computeScenario(strategies, state, cache);

    // n === closed-window trading-day count (20), effective bounds === window.
    expect(metrics.n).toBe(20);
    expect(metrics.effective_start).toBe(dates[20]);
    expect(metrics.effective_end).toBe(dates[39]);
    // Single full-window member.
    expect(metrics.member_count).toBe(1);
    expect(metrics.member_ids).toEqual(["a"]);
  });

  it("[BLEND-02][member_count] an ended-tail strategy is NOT a member and no longer dilutes — divisor === 1 on the post-end tail", () => {
    // A covers the full 60-day window; B ends on day 39 (span [d0, d39]). The
    // window is the full [d0, d59]. B does NOT cover it (last < winEnd) → B is
    // excluded; member_count === 1, and the blend over the WHOLE window equals
    // A alone (no half-toward-zero tail dilution).
    const dates = buildDates("2024-01-02", 60);
    const stratA = constantReturnStrategy("a", dates, 0.002);
    const stratB = constantReturnStrategy("b", dates.slice(0, 40), 0.004);
    const strategies = [stratA, stratB];
    const cache = buildDateMapCache(strategies);
    const state: ScenarioState = {
      ...defaultState(strategies),
      window: { start: dates[0], end: dates[59] },
    };
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.member_count).toBe(1);
    expect(metrics.member_ids).toEqual(["a"]);
    // Portfolio return over the full window === A alone: (1.002)^60 - 1. If B
    // still divided the tail toward zero, twr would be materially lower.
    const expectedTwr = Math.pow(1 + 0.002, 60) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
  });

  it("[BLEND-02] two full-window members equal-weight each contribute exactly 1/2 (constant divisor === 2)", () => {
    const dates = buildDates("2024-01-02", 60);
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, -0.001),
    ];
    const cache = buildDateMapCache(strategies);
    const state: ScenarioState = {
      ...defaultState(strategies),
      window: { start: dates[0], end: dates[59] },
    };
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.member_count).toBe(2);
    expect(metrics.member_ids).toEqual(["a", "b"]);
    // (0.002 + -0.001) / 2 = 0.0005 every day.
    const expectedTwr = Math.pow(1 + 0.0005, 60) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
  });

  it("[BLEND-03][interior gap] a member missing ONE mid-window day stays a member; that day contributes 0; divisor unchanged", () => {
    // A: full window. B: covers the window (data on/before winStart AND on/
    // after winEnd) but is MISSING one interior day. B stays a member (its span
    // brackets the window); the missing day 0-fills in the numerator only.
    const dates = buildDates("2024-01-02", 60);
    const stratA = constantReturnStrategy("a", dates, 0.002);
    // B has data on every day EXCEPT interior day index 30.
    const bDates = dates.filter((_, i) => i !== 30);
    const stratB = constantReturnStrategy("b", bDates, 0.002);
    const strategies = [stratA, stratB];
    const cache = buildDateMapCache(strategies);
    const state: ScenarioState = {
      ...defaultState(strategies),
      window: { start: dates[0], end: dates[59] },
    };
    const metrics = computeScenario(strategies, state, cache);

    // B still covers [d0, d59] (its first/last bracket the window) → member.
    expect(metrics.member_count).toBe(2);
    expect(metrics.member_ids).toEqual(["a", "b"]);
    // n is the full window (60): the interior gap does NOT shrink the axis.
    expect(metrics.n).toBe(60);
    // On the missing day, B contributes 0 → portfolio return that day is
    // (0.002 + 0)/2 = 0.001; every other day (0.002 + 0.002)/2 = 0.002.
    const expectedTwr = Math.pow(1 + 0.002, 59) * Math.pow(1 + 0.001, 1) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
  });

  it("[BLEND-04][renorm] weighted members renormalize to sum-1 after a coverage drop WITHOUT mutating state.weights", () => {
    // A(0.6) full window, B(0.2) full window, C(0.2) ends before winEnd (dropped
    // for non-coverage). Surviving A,B renormalize to 0.75 / 0.25.
    const dates = buildDates("2024-01-02", 60);
    const stratA = constantReturnStrategy("a", dates, 0.003);
    const stratB = constantReturnStrategy("b", dates, 0.001);
    const stratC = constantReturnStrategy("c", dates.slice(0, 40), 0.01);
    const strategies = [stratA, stratB, stratC];
    const cache = buildDateMapCache(strategies);
    const state: ScenarioState = {
      ...defaultState(strategies),
      weights: { a: 0.6, b: 0.2, c: 0.2 },
      window: { start: dates[0], end: dates[59] },
    };
    const frozenWeights = { ...state.weights };
    const metrics = computeScenario(strategies, state, cache);

    // C dropped; A,B members; renormalized 0.6/0.8=0.75, 0.2/0.8=0.25.
    expect(metrics.member_count).toBe(2);
    expect(metrics.member_ids).toEqual(["a", "b"]);
    const expectedDaily = 0.75 * 0.003 + 0.25 * 0.001;
    const expectedTwr = Math.pow(1 + expectedDaily, 60) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
    // Typed weights are the source of truth — never mutated by the renorm.
    expect(state.weights).toEqual(frozenWeights);
  });

  it("[BLEND-04][renorm] a narrow-back window that re-admits C restores C's typed 0.2 then re-renormalizes to 0.6/0.2/0.2", () => {
    // Same book, but a NARROWER window [d0, d39] that C DOES cover → all three
    // are members again; typed weights (0.6/0.2/0.2) already sum to 1, so the
    // blend is the full 3-way weighted mean.
    const dates = buildDates("2024-01-02", 60);
    const stratA = constantReturnStrategy("a", dates, 0.003);
    const stratB = constantReturnStrategy("b", dates, 0.001);
    const stratC = constantReturnStrategy("c", dates.slice(0, 40), 0.01);
    const strategies = [stratA, stratB, stratC];
    const cache = buildDateMapCache(strategies);
    const state: ScenarioState = {
      ...defaultState(strategies),
      weights: { a: 0.6, b: 0.2, c: 0.2 },
      window: { start: dates[0], end: dates[39] },
    };
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.member_count).toBe(3);
    expect(metrics.member_ids).toEqual(["a", "b", "c"]);
    const expectedDaily = 0.6 * 0.003 + 0.2 * 0.001 + 0.2 * 0.01;
    const expectedTwr = Math.pow(1 + expectedDaily, 40) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
  });

  it("[BLEND-05][empty] a window no selected strategy fully covers → member_count 0, honest empty-state (no ÷0, no fabricated flat-zero curve)", () => {
    // A covers [d0, d29], B covers [d30, d59]. A window [d0, d59] is covered by
    // NEITHER (each ends/starts mid-window) → zero members → empty state.
    const dates = buildDates("2024-01-02", 60);
    const stratA = constantReturnStrategy("a", dates.slice(0, 30), 0.002);
    const stratB = constantReturnStrategy("b", dates.slice(30), 0.002);
    const strategies = [stratA, stratB];
    const cache = buildDateMapCache(strategies);
    const state: ScenarioState = {
      ...defaultState(strategies),
      window: { start: dates[0], end: dates[59] },
    };
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.member_count).toBe(0);
    expect(metrics.member_ids).toEqual([]);
    // Honest empty-state: NULL metrics, EMPTY series — never a flat-zero curve.
    expect(metrics.n).toBe(0);
    expect(metrics.twr).toBeNull();
    expect(metrics.cagr).toBeNull();
    expect(metrics.sharpe).toBeNull();
    expect(metrics.equity_curve).toEqual([]);
    expect(metrics.portfolio_daily_returns).toEqual([]);
    expect(metrics.effective_start).toBeNull();
    expect(metrics.effective_end).toBeNull();
  });

  it("[BLEND-06][member_count] a single-member window computes honestly with member_count 1 and the window bounds", () => {
    const dates = buildDates("2024-01-02", 60);
    // A covers the window; B ends early (not a member).
    const stratA = constantReturnStrategy("a", dates, 0.0015);
    const stratB = constantReturnStrategy("b", dates.slice(0, 25), 0.01);
    const strategies = [stratA, stratB];
    const cache = buildDateMapCache(strategies);
    const state: ScenarioState = {
      ...defaultState(strategies),
      window: { start: dates[10], end: dates[59] },
    };
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.member_count).toBe(1);
    expect(metrics.member_ids).toEqual(["a"]);
    expect(metrics.effective_start).toBe(dates[10]);
    expect(metrics.effective_end).toBe(dates[59]);
    expect(metrics.n).toBe(50);
    // Blend === A alone over the window: (1.0015)^50 - 1.
    const expectedTwr = Math.pow(1 + 0.0015, 50) - 1;
    expect(metrics.twr).toBeCloseTo(expectedTwr, 4);
  });

  it("[BLEND-06][member_count] absent-window path also reports member_count / member_ids from the active set", () => {
    // Output completeness: even on the preserved union path, member_count and
    // member_ids are populated (from the active set) so consumers always read
    // them with a real value, not undefined.
    const dates = buildDates("2024-01-02", 30);
    const strategies = [
      constantReturnStrategy("a", dates, 0.001),
      constantReturnStrategy("b", dates, 0.002),
    ];
    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.member_count).toBe(2);
    expect(metrics.member_ids).toEqual(["a", "b"]);
  });
});

describe("computeScenario — [REGRESSION PIN] avg pairwise correlation uses absolute values", () => {
  it("two strongly anti-correlated strategies report high |avg corr|, not zero", () => {
    // Strategy a: +0.01 on even days, -0.01 on odd days.
    // Strategy b: -0.01 on even days, +0.01 on odd days.
    // They're perfectly anti-correlated (corr = -1).
    //
    // A SIGNED average of pair correlations would be -1. An ABSOLUTE
    // average is 1 (high concentration). The chart KPI is labelled
    // "Avg |corr|" — the math must match.
    const dates = buildDates("2024-01-02", 50);
    const stratA = alternatingStrategy("a", dates, 0.01, -0.01);
    const stratB = alternatingStrategy("b", dates, -0.01, 0.01);
    const strategies = [stratA, stratB];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.correlation_matrix).not.toBeNull();
    // Direct pair correlation should be close to -1.
    expect(metrics.correlation_matrix!["a"]["b"]).toBeCloseTo(-1, 2);
    // |corr| aggregate should be close to 1 (absolute value), NOT -1.
    expect(metrics.avg_pairwise_correlation).toBeCloseTo(1, 2);
    expect(metrics.avg_pairwise_correlation).toBeGreaterThan(0);
  });
});

describe("computeScenario — [REGRESSION PIN] Sortino denominator is total observations", () => {
  it("Sortino divides downside RMS by total n (not the count of negative days)", () => {
    // Build a series with 60 days total: 30 positive +0.005, 30 negative
    // -0.005. Dividing downside sum-of-squares by 30 (negative count)
    // would inflate Sortino. Dividing by 60 (total n) is the fix.
    //
    // We construct the exact expected Sortino from both formulas and
    // assert that we get the "total n" answer.
    const dates = buildDates("2024-01-02", 60);
    const values: number[] = [];
    for (let i = 0; i < 60; i++) values.push(i % 2 === 0 ? 0.005 : -0.005);
    const dr: DailyPoint[] = dates.map((date, i) => ({ date, value: values[i] }));
    const strategies: StrategyForBuilder[] = [
      { ...constantReturnStrategy("a", dates, 0), daily_returns: dr },
    ];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    // Mean of the series = 0 → numerator in Sortino = 0 → Sortino = 0.
    // Even at 0 the denominator math still has to be right, so we also
    // assert that downside vol is consistent with dividing by n, not by
    // the count of negatives.
    //
    // downsideSumSq = 30 * (0.005^2) = 0.00075
    // With the CORRECT denominator (n=60): downsideVar = 0.0000125,
    //   downsideVolDaily = ~0.00354, * sqrt(252) ≈ 0.0561
    // With the BUG denominator (negCount=30): downsideVar = 0.000025,
    //   downsideVolDaily = ~0.005, * sqrt(252) ≈ 0.0794
    //
    // We infer which denominator was used by checking the numeric
    // consistency of the returned Sortino. Since mean = 0, Sortino is
    // 0, but we can compute implied downside vol through Sharpe if vol
    // is non-zero. Safer: compute the expected mean-of-zero edge and
    // verify the computeScenario returns 0 cleanly.
    expect(metrics.sortino).toBeCloseTo(0, 4);

    // Direct verification via an asymmetric series where mean > 0 and
    // the denominator choice makes the Sortino value observably different.
    const values2: number[] = [];
    for (let i = 0; i < 100; i++) {
      // 80 positive small + 20 negative large.
      values2.push(i < 80 ? 0.001 : -0.003);
    }
    const dates2 = buildDates("2024-01-02", 100);
    const dr2: DailyPoint[] = dates2.map((date, i) => ({
      date,
      value: values2[i],
    }));
    const strategies2: StrategyForBuilder[] = [
      { ...constantReturnStrategy("b", dates2, 0), daily_returns: dr2 },
    ];
    const cache2 = buildDateMapCache(strategies2);
    const metrics2 = computeScenario(
      strategies2,
      defaultState(strategies2),
      cache2,
    );

    // Compute expected Sortino with the CORRECT denominator.
    const meanR2 = values2.reduce((s, r) => s + r, 0) / 100;
    const downsideSumSq2 = values2.reduce(
      (s, r) => s + (r < 0 ? r * r : 0),
      0,
    );
    const downsideVarCorrect = downsideSumSq2 / 100;
    const downsideVolCorrect = Math.sqrt(downsideVarCorrect) * Math.sqrt(252);
    const expectedSortino = (meanR2 * 252) / downsideVolCorrect;

    // And the BUG variant (dividing by negative count 20).
    const downsideVarBug = downsideSumSq2 / 20;
    const downsideVolBug = Math.sqrt(downsideVarBug) * Math.sqrt(252);
    const bugSortino = (meanR2 * 252) / downsideVolBug;

    // The returned value must be close to the CORRECT formula, NOT the bug.
    expect(metrics2.sortino).toBeCloseTo(Number(expectedSortino.toFixed(3)), 2);
    expect(
      Math.abs((metrics2.sortino ?? 0) - bugSortino),
    ).toBeGreaterThan(0.1);
  });
});

// =========================================================================
// Strategy curve + composite curve wrappers
// =========================================================================

describe("computeStrategyCurve", () => {
  it("computes cumulative wealth from daily returns (1.0 = flat)", () => {
    const dr: DailyPoint[] = [
      { date: "2024-01-02", value: 0.01 },
      { date: "2024-01-03", value: 0.02 },
      { date: "2024-01-04", value: -0.005 },
    ];
    const curve = computeStrategyCurve(dr);

    expect(curve).toHaveLength(3);
    expect(curve[0].value).toBeCloseTo(1.01, 4);
    expect(curve[1].value).toBeCloseTo(1.01 * 1.02, 4);
    expect(curve[2].value).toBeCloseTo(1.01 * 1.02 * 0.995, 4);
    expect(curve[0].date).toBe("2024-01-02");
    expect(curve[2].date).toBe("2024-01-04");
  });

  it("returns empty array for empty input", () => {
    expect(computeStrategyCurve([])).toEqual([]);
  });
});

describe("computeCompositeCurve", () => {
  it("returns empty array for empty strategies", () => {
    const out = computeCompositeCurve([], {}, "2024-01-02");
    expect(out).toEqual([]);
  });

  it("returns cumulative WEALTH values (1.0-based), not cumulative RETURN", () => {
    // computeScenario internally returns value as (cumulative - 1).
    // computeCompositeCurve wraps that and adds 1 back so the output is
    // ready to feed into PortfolioEquityCurve (which expects wealth).
    const dates = buildDates("2024-01-02", 30);
    const strategies = [constantReturnStrategy("a", dates, 0.001)];
    const curve = computeCompositeCurve(strategies, { a: 1 }, "2024-01-02");

    expect(curve.length).toBeGreaterThan(0);
    // Every point should be >= 1.0 for a positive-return strategy.
    for (const p of curve) {
      expect(p.value).toBeGreaterThanOrEqual(1);
    }
    // Final value ≈ (1.001)^30
    const expectedFinal = Math.pow(1.001, 30);
    const lastPoint = curve[curve.length - 1];
    expect(lastPoint.value).toBeCloseTo(expectedFinal, 3);
  });

  it("clamps a favorite with a later start_date to its own launch date (no time travel)", () => {
    const allDates = buildDates("2024-01-02", 60);
    const lateDates = allDates.slice(30); // later 30 days
    const stratA = constantReturnStrategy("a", allDates, 0.001);
    const lateStrat = constantReturnStrategy("late", lateDates, 0.005);
    // The late strategy's start_date is on day 30 — after the inception
    // date we pass in (day 0). The composite should not time-travel: the
    // late strategy contributes zero on days 0-29 and its actual return
    // on days 30-59.
    const curve = computeCompositeCurve(
      [stratA, lateStrat],
      { a: 1, late: 1 },
      allDates[0],
    );

    expect(curve.length).toBeGreaterThan(0);
    // Effective start should be the earliest inception date (day 0),
    // NOT the late strategy's start_date.
    expect(curve[0].date).toBe(allDates[0]);
  });

  it("[Plan 84-06 invariance] curve is annualization-INVARIANT: 365 basis deep-equals default 252", () => {
    // computeCompositeCurve now forwards an optional periodsPerYear to the
    // internal computeScenario (completing the #597-part-2 locked call-site
    // list). The returned curve is the cumulative-return product only — no
    // annualized metric enters it — so the basis CANNOT change the output.
    // This deep-equal is the proof; it would break ONLY if a future edit
    // rerouted the curve through a basis-dependent figure. A mixed
    // alternating/positive fixture (vol > 0) so the basis WOULD bite any
    // metric it actually touched.
    const dates = buildDates("2022-01-03", 45);
    const strategies = [
      alternatingStrategy("a", dates, 0.008, -0.003),
      constantReturnStrategy("b", dates, 0.001),
    ];
    const weights = { a: 0.6, b: 0.4 };

    const curveDefault = computeCompositeCurve(strategies, weights, dates[0]);
    const curve365 = computeCompositeCurve(
      strategies,
      weights,
      dates[0],
      undefined,
      365,
    );

    expect(curve365).toEqual(curveDefault);
    expect(curveDefault.length).toBeGreaterThan(0);
  });
});

// =========================================================================
// audit-2026-05-07 G8.E.6 / G8.E.7 / G8.E.8 — scenario math polish
// =========================================================================

describe("computeScenario — [G8.E.6] Sortino returns null instead of fallback to Sharpe when downsideVol === 0", () => {
  it("strategy with no negative days → sortino: null (NOT silent Sharpe substitution)", () => {
    // All-positive constant-return strategy. downsideSumSq = 0, so
    // downsideVol = 0. Pre-fix this returned `sharpe ?? 0` and the UI
    // displayed Sharpe relabeled as Sortino — misleading the
    // allocator. Post-fix, sortino === null and the UI's
    // formatNumber path renders an em-dash.
    const dates = buildDates("2024-01-02", 60);
    const strategies = [constantReturnStrategy("a", dates, 0.001)];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.sortino).toBeNull();
    // Sharpe is also null in this constant-return case (volatility ===
    // 0 → Sharpe null). The point of this test is purely the Sortino
    // null contract.
  });
});

describe("computeScenario — [G8.E.7] NaN/Infinity guard on cumulative wealth", () => {
  it("daily_returns containing NaN → all KPIs return null (no NaN poison)", () => {
    const dates = buildDates("2024-01-02", 30);
    const dr: DailyPoint[] = dates.map((date, i) => ({
      date,
      value: i === 5 ? NaN : 0.001,
    }));
    const strategies = [
      { ...constantReturnStrategy("a", dates, 0), daily_returns: dr },
    ];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    // Pre-fix, NaN poisoned the cumulative product (NaN < Infinity is
    // false, so the catastrophic-day guard never tripped) and TWR
    // came out NaN. Post-fix, the new Number.isFinite scan triggers
    // the null-KPI return.
    expect(metrics.twr).toBeNull();
    expect(metrics.cagr).toBeNull();
    expect(metrics.volatility).toBeNull();
    expect(metrics.sharpe).toBeNull();
    expect(metrics.sortino).toBeNull();
    expect(metrics.max_drawdown).toBeNull();
    expect(metrics.equity_curve).toEqual([]);
  });

  it("daily_returns containing Infinity → all KPIs return null", () => {
    const dates = buildDates("2024-01-02", 30);
    const dr: DailyPoint[] = dates.map((date, i) => ({
      date,
      value: i === 10 ? Infinity : 0.001,
    }));
    const strategies = [
      { ...constantReturnStrategy("a", dates, 0), daily_returns: dr },
    ];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.twr).toBeNull();
    expect(metrics.equity_curve).toEqual([]);
  });

  it("daily_returns containing -Infinity → catastrophic-day guard catches it", () => {
    // -Infinity ≤ -1, so 1 + -Infinity = -Infinity. The cumulative
    // product becomes ±Infinity which is NOT finite. Either the
    // catastrophic-day guard (minCumulative <= 0) or the new
    // anyNonFinite check fires; both return null KPIs.
    const dates = buildDates("2024-01-02", 30);
    const dr: DailyPoint[] = dates.map((date, i) => ({
      date,
      value: i === 5 ? -Infinity : 0.001,
    }));
    const strategies = [
      { ...constantReturnStrategy("a", dates, 0), daily_returns: dr },
    ];

    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.twr).toBeNull();
    expect(metrics.equity_curve).toEqual([]);
  });
});

// =========================================================================
// R4 — per-strategy leverage (ScenarioState.leverage)
// =========================================================================
describe("computeScenario — R4 leverage multiplier", () => {
  const dates = buildDates("2024-01-02", 30);
  // Two genuinely different series so correlation is well-defined and the
  // blend isn't degenerate.
  const stratA = alternatingStrategy("a", dates, 0.02, -0.01);
  const stratB = alternatingStrategy("b", dates, -0.015, 0.025);
  const strategies = [stratA, stratB];
  const cache = buildDateMapCache(strategies);
  const baseState = defaultState(strategies); // equal weights, NO leverage field

  it("an absent leverage field is byte-identical to an explicit all-1× field (pre-R4 invariance)", () => {
    const withUndef = computeScenario(strategies, baseState, cache);
    const withOnes = computeScenario(
      strategies,
      { ...baseState, leverage: { a: 1, b: 1 } },
      cache,
    );
    expect(withOnes).toEqual(withUndef);
  });

  it("uniform 2× leverage scales volatility ~2× but leaves Sharpe + correlation INVARIANT (the honesty caveat)", () => {
    const base = computeScenario(strategies, baseState, cache);
    const levered = computeScenario(
      strategies,
      { ...baseState, leverage: { a: 2, b: 2 } },
      cache,
    );
    // Uniform leverage scales every daily portfolio return by L, so vol scales by L.
    expect(levered.volatility!).toBeCloseTo(2 * base.volatility!, 4);
    // Sharpe = mean/vol — both scale by L, so it cancels. This is exactly why
    // the UI MUST caveat that risk-adjusted metrics are leverage-invariant.
    expect(levered.sharpe!).toBeCloseTo(base.sharpe!, 3);
    // Correlation is built from the RAW per-strategy series, never the levered
    // portfolio sum → identical matrix + avg |ρ|.
    expect(levered.correlation_matrix).toEqual(base.correlation_matrix);
    expect(levered.avg_pairwise_correlation).toBe(base.avg_pairwise_correlation);
    // Leverage MOVES return (the whole point): cumulative TWR differs.
    expect(levered.twr).not.toBe(base.twr);
  });

  it("per-strategy leverage re-tilts the blend (levering one leg ≠ baseline) without touching correlation", () => {
    const base = computeScenario(strategies, baseState, cache);
    const tilted = computeScenario(
      strategies,
      { ...baseState, leverage: { a: 3, b: 1 } },
      cache,
    );
    expect(tilted.volatility).not.toBe(base.volatility);
    expect(tilted.correlation_matrix).toEqual(base.correlation_matrix);
  });

  it("non-finite or negative leverage defends to 1.0 (a bad caller can't poison the curve)", () => {
    const base = computeScenario(strategies, baseState, cache);
    const poisoned = computeScenario(
      strategies,
      { ...baseState, leverage: { a: NaN, b: -5 } },
      cache,
    );
    // NaN → 1.0 and a negative L → 1.0, so the metrics equal the unlevered baseline.
    expect(poisoned.twr).toBe(base.twr);
    expect(poisoned.volatility).toBe(base.volatility);
    expect(poisoned.sharpe).toBe(base.sharpe);
  });

  it("Infinity leverage defends to 1.0 (the value the UI input can produce — never poisons the curve)", () => {
    // The ScenarioComposer non-finite test feeds an "Infinity" paste; the UI
    // rejects it, but the engine must ALSO defend (Number.isFinite catches it),
    // so a future caller that bypasses the UI clamp can't blow up the curve.
    const base = computeScenario(strategies, baseState, cache);
    const inf = computeScenario(
      strategies,
      { ...baseState, leverage: { a: Infinity, b: 1 } },
      cache,
    );
    expect(inf.twr).toBe(base.twr);
    expect(inf.volatility).toBe(base.volatility);
  });

  it("L=0 is admitted (the >=0 guard): it ZEROES a leg's return but KEEPS its weight mass — dilution, not exclusion", () => {
    // 0× is a legitimate UI value (min=0). Unlike toggling a leg OFF (which
    // removes it from activeStrategies), a 0× leg still occupies the un-levered
    // weight denominator, so it dilutes the rest of the book rather than
    // dropping out. The blend must therefore differ from BOTH the baseline AND
    // a pure single-leg projection.
    const base = computeScenario(strategies, baseState, cache);
    const zeroed = computeScenario(
      strategies,
      { ...baseState, leverage: { a: 0, b: 1 } },
      cache,
    );
    expect(zeroed.twr).not.toBe(base.twr);
    // Correlation is built from the raw series, untouched by leverage → both legs
    // still present in the matrix (0× is NOT exclusion).
    expect(zeroed.correlation_matrix).toEqual(base.correlation_matrix);
  });

  it("leverage that drives a daily portfolio return below -100% trips the catastrophic-loss guard (honest null KPIs, not garbage)", () => {
    // A -50% single day is a plausible market crash that the guard deliberately
    // does NOT trip at 1× (pinned in the [catastrophic-day guard] sanity test).
    // Leverage is a NEW way to push that day's PORTFOLIO return past -100%:
    // -0.5 × 3 = -1.5 → cumulative wealth flips sign → the guard MUST return
    // null KPIs so KpiStrip renders honest em-dashes instead of astronomical
    // garbage TWR. Without leverage feeding the cumulative-wealth chain, this
    // interaction would be untested and a regression could surface false metrics.
    const dates = buildDates("2024-01-02", 50);
    const crashDay: DailyPoint[] = dates.map((date, i) => ({
      date,
      value: i === 5 ? -0.5 : 0.001,
    }));
    const strategy: StrategyForBuilder = {
      ...constantReturnStrategy("a", dates, 0),
      daily_returns: crashDay,
    };
    const cache1 = buildDateMapCache([strategy]);
    // Control: at 1× the -50% day is survivable → metrics compute.
    const unlevered = computeScenario([strategy], defaultState([strategy]), cache1);
    expect(unlevered.twr).not.toBeNull();
    // 3× turns the -50% day into a -150% portfolio day → guard trips.
    const levered = computeScenario(
      [strategy],
      { ...defaultState([strategy]), leverage: { a: 3 } },
      cache1,
    );
    expect(levered.twr).toBeNull();
    expect(levered.volatility).toBeNull();
    expect(levered.sharpe).toBeNull();
    expect(levered.max_drawdown).toBeNull();
    expect(levered.equity_curve).toEqual([]);
  });
});

// =========================================================================
// portfolio_daily_returns — additive OPTIONAL full-resolution daily series
// (Plan 24-01, BENCH-01: the source the benchmark inner-join reads from)
// =========================================================================

describe("computeScenario — portfolio_daily_returns (full daily series)", () => {
  it("[24-01] exposes the FULL daily series: length === n, dates span effective_start..effective_end, UNROUNDED", () => {
    const dates = buildDates("2024-01-02", 30);
    // A constant daily return carried to MORE than 5 decimal places. As a
    // single weight-1, leverage-1 strategy, portDaily[i] === this value
    // exactly. If the field were rounded (.toFixed(5)) the trailing digits
    // would be lost — so equality below proves the series is UNROUNDED.
    const r = 0.0012345678;
    const strategies = [constantReturnStrategy("a", dates, r)];
    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    const series = metrics.portfolio_daily_returns;
    expect(series).toBeDefined();
    // Full resolution: one point per common date, NOT the every-5-day
    // downsample the equity_curve uses.
    expect(series!.length).toBe(metrics.n);
    expect(series!.length).toBe(30);
    expect(series!.length).toBeGreaterThan(metrics.equity_curve.length);

    // Dates run along the engine's internal daily axis.
    expect(series![0].date).toBe(metrics.effective_start);
    expect(series![series!.length - 1].date).toBe(metrics.effective_end);
    expect(series![0].date).toBe(dates[0]);
    expect(series![series!.length - 1].date).toBe(dates[29]);

    // Unrounded: the exact 10-decimal daily return survives. A .toFixed(5)
    // field would have collapsed this to 0.00123.
    expect(series![0].value).toBe(r);
    expect(series![15].value).toBe(r);
    // Sanity: the rounded equity_curve point at the same place would NOT
    // equal the raw daily return (it is cumulative AND 5-decimal rounded).
    expect(series![0].value).not.toBe(
      Number((series![0].value as number).toFixed(5)),
    );
  });

  it("[24-01] equals [] on a degenerate scenario (single strategy, <10 days)", () => {
    const dates = buildDates("2024-01-02", 5); // < 10 → n<10 early return
    const strategies = [constantReturnStrategy("a", dates, 0.001)];
    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    expect(metrics.n).toBe(5);
    expect(metrics.twr).toBeNull(); // confirms we are on the degenerate path
    expect(metrics.portfolio_daily_returns).toEqual([]);
  });

  it("[24-01] equals [] when no strategies are selected", () => {
    const dates = buildDates("2024-01-02", 30);
    const strategies = [constantReturnStrategy("a", dates, 0.001)];
    const cache = buildDateMapCache(strategies);
    const state = defaultState(strategies);
    state.selected["a"] = false;
    const metrics = computeScenario(strategies, state, cache);

    expect(metrics.n).toBe(0);
    expect(metrics.portfolio_daily_returns).toEqual([]);
  });

  it("[24-01] equals [] on the non-finite / catastrophic-loss guard path", () => {
    const dates = buildDates("2024-01-02", 30);
    // A -100% single day trips the catastrophic-loss guard (minCumulative<=0).
    const poisoned = constantReturnStrategy("a", dates, 0.001, {
      daily_returns: dates.map((date, i) => ({
        date,
        value: i === 10 ? -1 : 0.001,
      })),
    });
    const cache = buildDateMapCache([poisoned]);
    const metrics = computeScenario([poisoned], defaultState([poisoned]), cache);

    expect(metrics.twr).toBeNull(); // guard tripped
    expect(metrics.equity_curve).toEqual([]);
    expect(metrics.portfolio_daily_returns).toEqual([]);
  });

  it("[24-01] for a multi-strategy blend the series equals the engine's weighted portDaily (matches equity_curve at shared sample points)", () => {
    const dates = buildDates("2024-01-02", 30);
    // Equal-weight: portDaily = (0.002 + -0.001)/2 = 0.0005 every day.
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, -0.001),
    ];
    const cache = buildDateMapCache(strategies);
    const metrics = computeScenario(strategies, defaultState(strategies), cache);

    const series = metrics.portfolio_daily_returns!;
    expect(series.length).toBe(30);
    for (const pt of series) {
      expect(pt.value).toBeCloseTo(0.0005, 12);
    }
    // The first equity_curve point (i=0, return form) is the first daily
    // return; it must match the first portfolio_daily_returns value.
    expect(metrics.equity_curve[0].value).toBeCloseTo(series[0].value, 4);
  });
});

/**
 * toWealth() moved here from the EquityChart "use client" widget so the
 * server-rendered scenario-share page can call it without the RSC client/server
 * boundary 500 (see scenario-share/[token]/page-server-boundary.test.ts).
 * Its behavior was previously exercised only via the EquityChart re-export;
 * these tests pin the constructor at its new home, imported directly from
 * "./scenario".
 */
describe("toWealth (pure constructor, RSC-safe home)", () => {
  it("brands each point and preserves date+value", () => {
    const pts: DailyPoint[] = [
      { date: "2024-01-01", value: 1.0 },
      { date: "2024-01-02", value: 1.1 },
    ];
    const w = toWealth(pts);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ date: "2024-01-01", value: 1.0, __wealthBrand: true });
    expect(w[1]).toMatchObject({ date: "2024-01-02", value: 1.1, __wealthBrand: true });
  });

  it("returns [] for empty input and never warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(toWealth([])).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("warns when the first value is below the 0.05 miscall threshold (likely raw RETURN-form)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    toWealth([
      { date: "2024-01-01", value: 0.04 },
      { date: "2024-01-02", value: 0.05 },
    ]);
    const hits = warn.mock.calls.filter(
      (c) => typeof c[0] === "string" && c[0].includes("[scenario] toWealth"),
    );
    expect(hits.length).toBeGreaterThanOrEqual(1);
    warn.mockRestore();
  });

  it("does NOT warn at the 0.05 boundary (a legitimately deep but valid wealth curve)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    toWealth([
      { date: "2024-01-01", value: 0.05 },
      { date: "2024-01-02", value: 0.06 },
    ]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

// =========================================================================
// Plan 84-06 — CAGR rides the CALENDAR clock (whole days / 365), NOT the count
// clock (n / periodsPerYear). This is a DELIBERATE VALUE change, re-derived
// (never blind-updated) per the [73-02] metrics.py TWR-05 landing precedent.
// The two-clocks ruling: RETURN/CAGR = calendar clock, asset-class-INVARIANT;
// risk (vol/sharpe/sortino) = frequency clock (√periodsPerYear).
// =========================================================================

/** N monthly ISO dates (same day-of-month) starting at `startISO`. */
function buildMonthlyDates(startISO: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(startISO + "T00:00:00Z");
  for (let i = 0; i < n; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

/**
 * Independent calendar-year span — deliberately NOT importing calendarYears
 * from the source, so this fixture cannot tautologically mirror the
 * implementation. Pure Date.parse arithmetic: whole days from the first to the
 * last observed date (floor, as Python's Timedelta.days), over 365 (F-5 / Q1).
 */
const CAL_DAYS_PER_YEAR = 365;
function calendarYearsIndep(firstISO: string, lastISO: string): number {
  const wholeDays = Math.floor((Date.parse(lastISO) - Date.parse(firstISO)) / 86_400_000);
  return wholeDays / CAL_DAYS_PER_YEAR;
}

describe("computeScenario — CAGR calendar clock (Plan 84-06, [73-02] precedent)", () => {
  it("[gap-axis] calendar-span CAGR diverges from the retired count-based CAGR", () => {
    // 24 MONTHLY observations span ~1.9 calendar years but only 24 counts.
    // Old count clock: years = 24/252 ≈ 0.095 → annualizes ~10.5× (a wildly
    // over-stated CAGR). Calendar clock: years ≈ 1.9 → the honest span. This
    // fixture makes the two clocks visibly disagree, so the assertions below
    // FAIL on the pre-84-06 count source and PASS after the calendar edit.
    const dates = buildMonthlyDates("2022-01-01", 24);
    const r = 0.01;
    const strat = constantReturnStrategy("a", dates, r);
    const cache = buildDateMapCache([strat]);
    const metrics = computeScenario([strat], defaultState([strat]), cache);

    const n = dates.length;
    // Derive the expected CAGR from the engine's OWN twr (not a naïve
    // recompute) so this pin isolates the calendar CLOCK and is robust to the
    // engine's internal per-day return rounding.
    const twrActual = metrics.twr!;
    expect(twrActual).toBeGreaterThan(0.26); // sanity: ~1.01^24 - 1 ≈ 0.2697
    const calYears = calendarYearsIndep(dates[0], dates[n - 1]);
    const expectedCalendarCagr = Math.pow(1 + twrActual, 1 / calYears) - 1;
    const retiredCountCagr = Math.pow(1 + twrActual, 1 / (n / 252)) - 1;

    // CAGR now rides the calendar clock… (4-dp tolerance: the engine rounds
    // both twr and cagr to 5 decimals — toFixed(5) — so an expectation built
    // from the rounded twr lands within ~5e-5 of the rounded cagr).
    expect(metrics.cagr).toBeCloseTo(expectedCalendarCagr, 4);
    // …and is demonstrably NOT the retired count-based value (they diverge by
    // an order of magnitude here — ~0.13 calendar vs ~11 count — the
    // falsifiable half of this pin).
    expect(metrics.cagr).not.toBeCloseTo(retiredCountCagr, 2);
  });

  it("[emptied-stretch] a month with no observations stays in the CAGR span (Q1: first to last date)", () => {
    // 20 weekdays, then nothing for ~10 weeks, then 20 more weekdays. The span is the
    // first to the LAST observed date, so the empty stretch is inside the denominator.
    const before = buildDates("2022-01-03", 20);
    const after = buildDates("2022-03-14", 20);
    const dates = [...before, ...after];
    const strat = constantReturnStrategy("a", dates, 0.001);
    const metrics = computeScenario([strat], defaultState([strat]), buildDateMapCache([strat]));

    const twr = Math.pow(1.001, dates.length) - 1;
    const spanYears = calendarYearsIndep(dates[0], dates[dates.length - 1]);
    const expected = Math.pow(1 + twr, 1 / spanYears) - 1;
    expect(metrics.cagr).toBeCloseTo(expected, 4);

    // The same 40 observations with the stretch removed would span far fewer days and
    // annualize much higher; the emptied-stretch figure must not equal that one.
    const contiguous = buildDates("2022-01-03", dates.length);
    const droppedYears = calendarYearsIndep(contiguous[0], contiguous[contiguous.length - 1]);
    const droppedStretchCagr = Math.pow(1 + twr, 1 / droppedYears) - 1;
    expect(metrics.cagr).not.toBeCloseTo(droppedStretchCagr, 2);
  });

  it("[invariance] CAGR is basis-INVARIANT (252 vs 365 identical) while Sharpe/vol ride the frequency clock", () => {
    // Alternating returns → vol > 0, so Sharpe is defined and basis-sensitive.
    const dates = buildDates("2022-01-03", 60);
    const strat = alternatingStrategy("a", dates, 0.01, -0.005);
    const cache = buildDateMapCache([strat]);
    const state = defaultState([strat]);

    const at252 = computeScenario([strat], state, cache, 252);
    const at365 = computeScenario([strat], state, cache, 365);

    // RETURN/CAGR = calendar clock → byte-identical across bases.
    expect(at365.cagr).toBe(at252.cagr);
    expect(at365.twr).toBe(at252.twr); // twr is basis-free too
    // RISK = frequency clock → Sharpe & volatility MUST differ by the √ ratio.
    expect(at365.sharpe).not.toBe(at252.sharpe);
    expect(at365.volatility).not.toBe(at252.volatility);
  });

  it("[gap-robustness] same returns & same n but a wider date span → different CAGR, identical Sharpe/vol", () => {
    // Two series with IDENTICAL return SEQUENCES and IDENTICAL n. Series A is
    // business-daily; series B is stretched to monthly. CAGR is span-driven so
    // it MUST differ; twr/vol/sharpe are count-driven so they MUST match.
    // Under the retired count clock CAGR would have been identical — this pins
    // that a sparse track no longer over-annualizes.
    const n = 30;
    const denseDates = buildDates("2022-01-03", n); // ~business-daily
    const sparseDates = buildMonthlyDates("2022-01-03", n); // monthly
    const up = 0.01;
    const down = -0.004;
    const mkReturns = (dts: string[]) =>
      dts.map((date, i) => ({ date, value: i % 2 === 0 ? up : down }));

    const dense = constantReturnStrategy("a", denseDates, 0, {
      daily_returns: mkReturns(denseDates),
    });
    const sparse = constantReturnStrategy("a", sparseDates, 0, {
      daily_returns: mkReturns(sparseDates),
    });

    const mDense = computeScenario(
      [dense],
      defaultState([dense]),
      buildDateMapCache([dense]),
    );
    const mSparse = computeScenario(
      [sparse],
      defaultState([sparse]),
      buildDateMapCache([sparse]),
    );

    // Same return values, same n → identical twr, vol, sharpe (count-driven).
    expect(mSparse.twr).toBeCloseTo(mDense.twr!, 12);
    expect(mSparse.volatility).toBeCloseTo(mDense.volatility!, 12);
    expect(mSparse.sharpe).toBeCloseTo(mDense.sharpe!, 12);
    // Different calendar span → DIFFERENT cagr (the gap-robustness contract).
    expect(mSparse.cagr).not.toBeCloseTo(mDense.cagr!, 4);
  });
});


// =========================================================================
// Phase 167.1.2 SC-4 — zero weight mass is "no result", never a flat +0.00%
// =========================================================================
//
// WHY: on the founder's book every contributing key got weight 0 (the shared
// account's holdings were attributed to a key that does not contribute), and
// the engine turned that into 100 days of +0.00%. `normWeight` returns 0 when
// the mass is not positive and the day loop's `activeWeightSum > 0 ? … : 0`
// then writes 0 every day: a confident flat line out of no data. A blend with
// no weight has no answer, so it must return the SAME honest empty shape the
// zero-member window returns, only with the real member set named.

describe("computeScenario — [167.1.2 SC-4] zero weight mass returns the honest empty shape", () => {
  function expectHonestEmpty(
    metrics: ReturnType<typeof computeScenario>,
    memberIds: string[],
  ) {
    // No series, no figure: a flat 0% curve is exactly the fabrication pinned.
    expect(metrics.n).toBe(0);
    expect(metrics.equity_curve).toEqual([]);
    expect(metrics.portfolio_daily_returns).toEqual([]);
    expect(metrics.twr).toBeNull();
    expect(metrics.cagr).toBeNull();
    expect(metrics.volatility).toBeNull();
    expect(metrics.sharpe).toBeNull();
    expect(metrics.sortino).toBeNull();
    expect(metrics.max_drawdown).toBeNull();
    expect(metrics.max_dd_days).toBeNull();
    expect(metrics.correlation_matrix).toBeNull();
    expect(metrics.avg_pairwise_correlation).toBeNull();
    expect(metrics.effective_start).toBeNull();
    expect(metrics.effective_end).toBeNull();
    // Unlike the zero-member return, the members DID exist: the consumers'
    // coverage cross-check reads `member_ids`, so the real set is named.
    expect(metrics.member_count).toBe(memberIds.length);
    expect(metrics.member_ids).toEqual(memberIds);
  }

  it("members present with every weight 0 → n 0, empty curve, null metrics (today: a flat +0.00% curve over every date)", () => {
    const dates = buildDates("2024-01-02", 30);
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, -0.001),
    ];
    const state = defaultState(strategies);
    state.weights = { a: 0, b: 0 };
    const metrics = computeScenario(
      strategies,
      state,
      buildDateMapCache(strategies),
    );
    expectHonestEmpty(metrics, ["a", "b"]);
  });

  it("NaN weights are no mass either → the same honest empty shape, never a NaN curve", () => {
    const dates = buildDates("2024-01-02", 30);
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, 0.001),
    ];
    const state = defaultState(strategies);
    state.weights = { a: Number.NaN, b: Number.NaN };
    const metrics = computeScenario(
      strategies,
      state,
      buildDateMapCache(strategies),
    );
    expectHonestEmpty(metrics, ["a", "b"]);
  });

  it("an absent weight map is no mass → the honest empty shape", () => {
    const dates = buildDates("2024-01-02", 30);
    const strategies = [constantReturnStrategy("a", dates, 0.002)];
    const state = defaultState(strategies);
    state.weights = {};
    const metrics = computeScenario(
      strategies,
      state,
      buildDateMapCache(strategies),
    );
    expectHonestEmpty(metrics, ["a"]);
  });

  it("the present-window path: covering members with zero mass → the honest empty shape naming the members", () => {
    const dates = buildDates("2024-01-02", 60);
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, 0.001),
    ];
    const state: ScenarioState = {
      ...defaultState(strategies),
      weights: { a: 0, b: 0 },
      window: { start: dates[5], end: dates[55] },
    };
    const metrics = computeScenario(
      strategies,
      state,
      buildDateMapCache(strategies),
    );
    expectHonestEmpty(metrics, ["a", "b"]);
  });

  it("[regression guard] one positive weight beside a zero one still blends that member alone, unchanged", () => {
    const dates = buildDates("2024-01-02", 30);
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, 0.01),
    ];
    const state = defaultState(strategies);
    state.weights = { a: 1, b: 0 };
    const metrics = computeScenario(
      strategies,
      state,
      buildDateMapCache(strategies),
    );
    expect(metrics.n).toBe(30);
    expect(metrics.member_count).toBe(2);
    // b has no weight, so the blend is a alone: (1.002)^30 − 1, not b's 1%.
    expect(metrics.twr).toBeCloseTo(Math.pow(1.002, 30) - 1, 4);
    expect(metrics.equity_curve.length).toBeGreaterThan(0);
  });

  it("computeCompositeCurve (a computeScenario caller) returns [] for all-zero weights, never a flat 1.0 wealth line", () => {
    const dates = buildDates("2024-01-02", 30);
    const strategies = [
      constantReturnStrategy("a", dates, 0.002),
      constantReturnStrategy("b", dates, 0.001),
    ];
    const curve = computeCompositeCurve(strategies, { a: 0, b: 0 }, dates[0]);
    expect(curve).toEqual([]);
  });
});

// 311: without a common window every selected strategy is a member, and one without returns
// used to stay in the divisor from its include-from date, so it halved the others' days.
describe("computeScenario — a selected strategy without returns (311)", () => {
  it("adds no weight and is not a member when there is no window", () => {
    const a = constantReturnStrategy("a", buildDates("2024-01-02", 20), 0.01);
    const b = constantReturnStrategy("b", buildDates("2025-01-02", 20), 0.02);
    const none = constantReturnStrategy("none", [], 0);
    const strategies = [a, b, none];
    const m = computeScenario(
      strategies,
      {
        selected: { a: true, b: true, none: true },
        weights: { a: 1, b: 1, none: 1 },
        startDates: { a: "2024-01-02", b: "2025-01-02", none: "2022-01-01" },
      },
      buildDateMapCache(strategies),
    );
    expect(m.member_ids).toEqual(["a", "b"]);
    expect(m.portfolio_daily_returns?.[0].value).toBeCloseTo(0.01, 12);
  });
});
