/**
 * Scenario math — client-side portfolio analytics from raw daily returns.
 *
 * Extracted from `src/components/scenarios/ScenarioBuilder.tsx` in PR 3
 * of the My Allocation restructure so the exact same math can power both
 * the Scenario Builder page (unchanged behavior) and the Favorites panel
 * overlay on the My Allocation dashboard (new in PR 3/4).
 *
 * The core function `computeScenario` takes a set of strategies with
 * embedded daily-return series, a weights + include-from state object,
 * and a pre-built date-map cache, and returns a full set of portfolio
 * metrics: TWR, CAGR, volatility, Sharpe, Sortino, max drawdown, the
 * correlation matrix, and a cumulative equity curve.
 *
 * Behavior notes preserved verbatim from ScenarioBuilder:
 *
 *   1. Per-strategy "include from" dates are honored PER strategy. The
 *      merged date axis is the UNION of every active strategy's dates
 *      >= its own configured start. On days where a strategy isn't yet
 *      active, its return is zero-filled and the weight sum is
 *      renormalized so the active subset still sums to 1. This prevents
 *      the scenario from silently shrinking its window to the overlap
 *      when a late-inception strategy joins, and makes earlier
 *      include-from dates actually take effect.
 *
 *      v1.5 COVERAGE-WINDOW (ADR-001): behavior 1 above is the
 *      absent-`state.window` (UNION) path, preserved BYTE-IDENTICALLY for
 *      every own-book caller (queries.ts, computeCompositeCurve, share-
 *      resolve). When `state.window` is PRESENT (the scenario tab passes
 *      it explicitly), the engine instead blends over the CLOSED window
 *      `[winStart, winEnd]` with a CONSTANT divisor = member count:
 *        - member iff `enabled AND coverageSpanOf(returns) ⊇ window`
 *          (INCLUSIVE-CLOSED containment: `span.first <= winStart &&
 *          span.last >= winEnd`). An ENDED strategy (last < winEnd) is NOT
 *          a member and no longer divides the mean toward zero.
 *        - the divisor is constant across the window (window-fixed
 *          membership); interior mid-window gaps for a member 0-fill in
 *          the numerator ONLY (never outside the window, never for a
 *          non-member — that would reintroduce the tail dilution).
 *        - weighted blends renormalize the SURVIVING members' weights to
 *          sum-to-1 (typed `state.weights` stay the source of truth; the
 *          renorm is ephemeral, never mutates the caller's weights).
 *        - a ZERO-member window returns the honest empty-state shape
 *          (`member_count: 0`, null metrics, empty series) — no
 *          divide-by-zero, no fabricated flat-zero curve (no-invented-data).
 *      Coverage spans are derived INSIDE the engine from the returns maps
 *      via `scenario-window.ts`, never from `start_date` or the
 *      `"2022-01-01"` sentinel. Output exposes `member_count` /
 *      `member_ids` additively; `effective_start`/`effective_end` carry
 *      the window bounds and `n` carries N.
 *
 *   2. Correlation is Pearson, computed by `return-stats` `pearson`
 *      (Phase 166.1 D-17). Pearson is ddof-invariant, so it is consistent
 *      with the SAMPLE std used for portfolio volatility. Correlation
 *      between two identical series is 1.
 *
 *   3. Avg pairwise correlation is the average of ABSOLUTE correlations.
 *      A signed average would mask a book that's half strongly positive
 *      and half strongly negative as "diversified". A pair whose correlation
 *      is undefined (a leg with no dispersion) is left out of the matrix AND
 *      out of the average's sum and count (founder decision D7, 2026-09-26):
 *      it is not a measured 0, and counting it as one made a book with a flat
 *      leg read as more diversified. The heatmap renders the missing cell "—".
 *
 *   4. Sortino divides the downside RMS by TOTAL observations (n), not
 *      by the count of negative days. Dividing by downsides.length
 *      inflates Sortino during calm periods.
 *
 *   5. Equity curve is downsampled to every 5 business days for payload
 *      size, with the final point always included so the curve touches
 *      the effective_end date.
 *
 *   6. 188 D-07 — a unit may name days on which it has NO return
 *      (`StrategyForBuilder.undefined_return_days`: the days the tiny-base rule
 *      left out of that key's stored series). This is the TypeScript mirror of
 *      the compose's `portfolio_returns(dropped_days_by_key=...)`: on a named
 *      day the unit sits out the day's numerator AND its weight in
 *      `activeWeightSum`, and the date axis is built without the unit's named
 *      days, so a day on which no unit has a return is absent, never written as
 *      0%. Correlation uses ONE day set for every pair (the axis days no unit
 *      names), so the diversification panel's single covariance matrix still
 *      reproduces `correlation_matrix`. ONLY named days change; every other
 *      absent day keeps the 0-fill above, and a unit without the field (or with
 *      an empty list) is byte-identical to before.
 *
 * Any change to these behaviors is a regression — unit tests in
 * `src/lib/scenario.test.ts` pin them (PR 3 scope).
 */

import type { DailyPoint } from "./portfolio-math-utils";
export type { DailyPoint } from "./portfolio-math-utils";
import { coverageSpanOf, covers } from "./scenario-window";
import { blendFoldsWeekends, blendPeriodsPerYear, calendarYears } from "./closed-sets";
import { foldWeekends, type WeekendMarket } from "./weekend-market";
import { SD_DDOF } from "./figure-conventions";
import { dispersion, pearson, sharpe as returnStatsSharpe } from "@/lib/return-stats";

export interface StrategyForBuilder {
  id: string;
  name: string;
  codename: string | null;
  disclosure_tier: string;
  strategy_types: string[];
  markets: string[];
  start_date: string | null;
  daily_returns: DailyPoint[];
  cagr: number | null;
  sharpe: number | null;
  volatility: number | null;
  max_drawdown: number | null;
  /**
   * #597 — the strategy's asset class ('crypto' | 'traditional'), carried so
   * callers that build a SINGLE-asset-class blend can derive the engine's
   * `periodsPerYear` (√365 crypto / √252 traditional) via
   * `annualizationPeriods()`. OPTIONAL + additive: absent on the per-key /
   * added-strategy adapter units (mixed books), where the engine keeps its
   * 252 default. Never consumed by the engine directly — the axis-level
   * `periodsPerYear` argument is the single knob.
   */
  asset_class?: string | null;
  /**
   * 188 D-07 — the days this unit has NO return because the tiny-base rule left
   * them out of its stored series (a day measured against a nearly empty
   * account). The engine sits the unit out of those days: it adds nothing to
   * the day's numerator or weight sum, and the date axis is built without them,
   * so the day is never read as a flat 0% return. OPTIONAL + additive: absent or
   * empty is byte-identical to a unit without the field. Set by the two per-key
   * builders and by every strategy-leg builder, from the strategy's
   * `data_quality_flags.tiny_base_days` (188 D-12); a value is a day to leave
   * out, never a return.
   */
  undefined_return_days?: readonly string[];
  /** The leg's stored MT5 weekend marker (`weekend-market.ts`); absent on every other leg. */
  weekend_market?: WeekendMarket | null;
}

export interface ScenarioState {
  selected: Record<string, boolean>;
  weights: Record<string, number>; // 0..1 (or any non-negative — renormalized)
  startDates: Record<string, string>; // ISO date; strategy included from >= this
  /**
   * R4 — optional per-strategy leverage multiplier (id → L; default 1.0 when
   * absent). Applied as `wᵢ·Lᵢ·rᵢ` in the portfolio daily-return sum below, so
   * leverage scales exposure / return / vol / max-DD. Deliberately NOT applied
   * to the per-strategy series the correlation matrix is built from — leverage
   * is a scale transform and a single strategy's `L·r` has the SAME Pearson
   * correlations as `r` (it cancels in the std-normalised covariance). v1 models
   * leverage as daily-return scaling with NO borrow/funding cost, so risk-
   * adjusted metrics (Sharpe/Sortino) and the correlation matrix are leverage-
   * invariant — the UI must caveat that.
   *
   * Additive + optional: a state without `leverage` is byte-identical to the
   * pre-R4 behaviour, so every `scenario.test.ts` pin holds unchanged.
   */
  leverage?: Record<string, number>;
  /**
   * v1.5 COVERAGE-WINDOW (ADR-001) — an OPTIONAL explicit closed blend window
   * `[start, end]`. When PRESENT (the scenario tab derives it via
   * `defaultWindowFor()` and passes it in), `computeScenario` blends only
   * members whose coverage span ⊇ this window, with a constant divisor = the
   * member count (an ended strategy no longer dilutes the mean — the whole
   * point of v1.5). See the file-header behavior note.
   *
   * Additive + optional, but its byte-compat claim is CONDITIONAL (unlike
   * `leverage?`): a state WITHOUT `window` runs the legacy UNION path
   * byte-identically (the own-book callers queries.ts:2208/:2356,
   * computeCompositeCurve, and share-resolve pass no window and stay
   * unchanged — the `scenario.test.ts` "never shrinks to the overlap" pin
   * holds green). The NEW intersection behavior fires ONLY on the
   * present-`window` path.
   */
  window?: { start: string; end: string };
}

export interface ComputedMetrics {
  n: number;
  twr: number | null;
  cagr: number | null;
  volatility: number | null;
  sharpe: number | null;
  sortino: number | null;
  max_drawdown: number | null;
  max_dd_days: number | null;
  /** A pair whose correlation is undefined has NO cell (rendered "—", D7). */
  correlation_matrix: Record<string, Record<string, number>> | null;
  /** Mean |ρ| over the pairs that HAVE a correlation; null when none does. */
  avg_pairwise_correlation: number | null;
  /**
   * NEW-C18-09 (B1, audit-2026-05-07): cumulative **RETURN** form
   * (0.18 = +18%). `computeScenario` is the only producer that may
   * fill this field with engine output. Consumers that need cumulative
   * **wealth** form (1.18 = +18% from a $1 base) must convert via
   * `toWealth()` (re-exported from `@/lib/units`).
   *
   * The adapter that lifts a server-side wealth-form baseline into a
   * `ComputedMetrics`-shaped object (see
   * `liveBaselineToComputedMetrics` in `ScenarioComposer.tsx`) leaves
   * this field empty — a wealth-form array stored here would conflict
   * with the convention above and silently render mis-scaled charts.
   */
  equity_curve: Array<{ date: string; value: number }>;
  effective_start: string | null;
  effective_end: string | null;
  /**
   * BENCH-01 (Plan 24-01): the FULL-resolution daily portfolio-return series —
   * one point per common date, in cumulative-RETURN-per-day form (NOT wealth),
   * UNROUNDED (unlike the downsampled, 5-decimal-rounded `equity_curve` above).
   * This is the source the BTC benchmark inner-join aligns against; the
   * benchmark math needs every date at full precision, so do not round or
   * downsample it. Consumers needing wealth form convert separately.
   *
   * Declared OPTIONAL so it is fully additive: external `ComputedMetrics`
   * construction sites that this engine does not own — `liveBaselineTo
   * ComputedMetrics` (ScenarioComposer.tsx) and `NULL_METRICS`
   * (ScenarioComparePanel.tsx) — compile UNCHANGED and need no edit. They read
   * it with a `?? []` default. `computeScenario` itself ALWAYS sets it: to the
   * real series on the success path, or `[]` on every degenerate early-return
   * (no overlap rather than a false window). Consumers read it with `?? []`.
   */
  portfolio_daily_returns?: Array<{ date: string; value: number }>;
  /**
   * v1.5 COVERAGE-WINDOW (ADR-001, BLEND-06) — the blend DIVISOR and its
   * membership, exposed so consumers read the divisor rather than infer it.
   *
   * `member_count` is the number of strategies that participated in the blend:
   * on the present-`window` path it is the count of members whose coverage span
   * ⊇ the window (the CONSTANT divisor); on the absent-`window` union path it is
   * the active-set size (output completeness). `member_ids` lists those ids in
   * strategy order. `effective_start`/`effective_end` carry the window bounds
   * and `n` carries N.
   *
   * Declared OPTIONAL so both fields are fully additive: the external
   * `ComputedMetrics` construction sites this engine does NOT own —
   * `liveBaselineToComputedMetrics` (ScenarioComposer.tsx) and `NULL_METRICS`
   * (ScenarioComparePanel.tsx) — compile UNCHANGED and need no edit (mirroring
   * the `portfolio_daily_returns?` additive precedent). Consumers read them with
   * a `?? 0` / `?? []` default. `computeScenario` itself ALWAYS sets both: to the
   * real member set on every return path, or `0` / `[]` on the zero-member and
   * zero-selected empty-states.
   */
  member_count?: number;
  member_ids?: string[];
  /**
   * Present (true) only when the risk figures count a weekend return on the next weekday
   * (`weekend-market.ts`). A consumer that computes a risk or benchmark figure of its own from
   * `portfolio_daily_returns` folds that series first, so both stand on the same days.
   */
  folds_weekends?: true;
}

/**
 * The periods a blend's RECORD LENGTH is judged on (`figureRecord`): its legs' asset classes
 * alone. The weekend marker moves the risk clock, never the minimum record.
 */
export function blendRecordPeriods(
  legs: ReadonlyArray<{ asset_class?: string | null }>,
): number {
  return blendPeriodsPerYear(legs.map(({ asset_class }) => ({ asset_class })));
}

/**
 * Build a per-strategy lookup Map (strategy_id → (date → daily return)).
 * The caller memoizes this against the `strategies` array so toggling a
 * checkbox or scrubbing a weight input doesn't reallocate 15 Maps of ~1000
 * entries each on every recompute.
 */
export function buildDateMapCache(
  strategies: StrategyForBuilder[],
): Map<string, Map<string, number>> {
  const cache = new Map<string, Map<string, number>>();
  for (const s of strategies) {
    const m = new Map<string, number>();
    for (const d of s.daily_returns) m.set(d.date, d.value);
    cache.set(s.id, m);
  }
  return cache;
}

export function computeScenario(
  strategies: StrategyForBuilder[],
  state: ScenarioState,
  dateMapCache: Map<string, Map<string, number>>,
  periodsPerYear = 252,
): ComputedMetrics {
  const activeIds = strategies
    .map((s) => s.id)
    .filter((id) => state.selected[id]);
  if (activeIds.length === 0) {
    return {
      n: 0,
      twr: null,
      cagr: null,
      volatility: null,
      sharpe: null,
      sortino: null,
      max_drawdown: null,
      max_dd_days: null,
      correlation_matrix: null,
      avg_pairwise_correlation: null,
      equity_curve: [],
      effective_start: null,
      effective_end: null,
      portfolio_daily_returns: [],
      member_count: 0,
      member_ids: [],
    };
  }

  // A strategy without returns has nothing to blend. Without a window it used to stay in
  // the divisor and dilute every day towards 0.
  const activeStrategies = strategies.filter(
    (s) => state.selected[s.id] && s.daily_returns.length > 0,
  );

  // v1.5 COVERAGE-WINDOW (ADR-001). When `state.window` is PRESENT, the blend
  // is over the CLOSED window `[winStart, winEnd]` with a constant divisor =
  // the count of MEMBERS (strategies whose coverage span ⊇ the window). When
  // ABSENT, the engine keeps its legacy UNION axis byte-identically (own-book
  // callers + computeCompositeCurve + share-resolve are untouched). `members`
  // and `axisBounds` below select the axis + divisor set for the two paths;
  // everything downstream (metrics block, correlation, curve) is shared and
  // unchanged.
  const window = state.window ?? null;

  // Members = the strategies that participate in the blend / divisor.
  //   - PRESENT window: enabled AND coverageSpanOf(returns) ⊇ window (INCLUSIVE-
  //     CLOSED containment via `covers`). An ended strategy (last < winEnd) or a
  //     ragged-head one (first > winStart) is EXCLUDED and no longer dilutes.
  //     Coverage is derived from the RETURNS array only (scenario-window.ts) —
  //     never `start_date` / the "2022-01-01" sentinel.
  //   - ABSENT window: every active strategy (the legacy union divisor set).
  const members: StrategyForBuilder[] = window
    ? activeStrategies.filter((s) => {
        const span = coverageSpanOf(s.daily_returns);
        return span !== null && covers(span, window);
      })
    : activeStrategies;

  // BLEND-05 (Pitfall 4): a zero-member window returns the honest empty-state
  // shape BEFORE the day loop — never reaching the `activeWeightSum > 0 ? … : 0`
  // fabrication that would emit a plausible flat-0% curve. Only fires on the
  // present-window path (absent-window `members === activeStrategies`, already
  // non-empty here).
  if (members.length === 0) {
    return {
      n: 0,
      twr: null,
      cagr: null,
      volatility: null,
      sharpe: null,
      sortino: null,
      max_drawdown: null,
      max_dd_days: null,
      correlation_matrix: null,
      avg_pairwise_correlation: null,
      equity_curve: [],
      effective_start: null,
      effective_end: null,
      portfolio_daily_returns: [],
      member_count: 0,
      member_ids: [],
    };
  }
  const member_ids = members.map((s) => s.id);
  // Weight mass is summed over the MEMBER set (BLEND-04). On the absent-window
  // path `members === activeStrategies`, so this is byte-identical to the legacy
  // renorm over the active set. On the present-window path, a strategy dropped
  // for non-coverage is excluded from the denominator, so the SURVIVING members'
  // typed weights renormalize to sum-to-1 — WITHOUT mutating `state.weights`
  // (the renorm is ephemeral; typed weights stay the source of truth).
  const totalWeight = members.reduce(
    (s, x) => s + (state.weights[x.id] ?? 0),
    0,
  );
  // Phase 167.1.2 SC-4: members present but NO weight mass (every weight 0, NaN
  // or absent — `!(x > 0)` also catches NaN) is "no result", not a blend. Below
  // this line `normWeight` would return 0 for every member and the day loop's
  // `activeWeightSum > 0 ? … : 0` would write 0 every day: the founder saw 100
  // days of a flat +0.00% curve on a book whose contributing keys all carried
  // weight 0. Same honest empty shape as the zero-member return above, only
  // with the real member set named, since the members did exist.
  if (!(totalWeight > 0)) {
    return {
      n: 0,
      twr: null,
      cagr: null,
      volatility: null,
      sharpe: null,
      sortino: null,
      max_drawdown: null,
      max_dd_days: null,
      correlation_matrix: null,
      avg_pairwise_correlation: null,
      equity_curve: [],
      effective_start: null,
      effective_end: null,
      portfolio_daily_returns: [],
      member_count: members.length,
      member_ids,
    };
  }
  const normWeight = (id: string) =>
    totalWeight > 0 ? (state.weights[id] ?? 0) / totalWeight : 0;

  // R4 — per-strategy leverage multiplier (default 1.0). A non-finite or
  // negative L falls back to 1.0 (no shorting in v1); the UI clamps to a
  // non-negative ceiling (MAX_LEVERAGE in ScenarioComposer), but the engine
  // stays defensive so a bad caller can't poison the curve.
  const lev = (id: string): number => {
    const L = state.leverage?.[id];
    return Number.isFinite(L) && (L as number) >= 0 ? (L as number) : 1;
  };

  // Per-strategy include-from.
  //   - PRESENT window: every member's include-from is `winStart` (the closed
  //     window lower bound). Members bracket the window by definition, so the
  //     axis below is exactly the window's trading days — no `startDates` /
  //     `start_date` / "2022-01-01" sentinel is consulted on this path (the
  //     coverage window is the authority; the sentinel is confined to the union
  //     path below).
  //   - ABSENT window: the legacy per-strategy include-from over the active set.
  const strategyStart = new Map<string, string>();
  if (window) {
    for (const s of members) {
      strategyStart.set(s.id, window.start);
    }
  } else {
    for (const s of activeStrategies) {
      const chosen = state.startDates[s.id] ?? s.start_date ?? "2022-01-01";
      strategyStart.set(s.id, chosen);
    }
  }

  // Merged date axis.
  //   - PRESENT window: the union of MEMBERS' dates that fall in the CLOSED
  //     window `[winStart, winEnd]`. Members bracket the window, so this is the
  //     full set of the window's trading days; a member missing an interior day
  //     leaves a gap that 0-fills in the numerator only (below), never shrinking
  //     the axis or the divisor (BLEND-03). Dates OUTSIDE the window are never
  //     added — 0-fill can never leak past the window (Pitfall 3).
  //   - ABSENT window: the legacy UNION of every active strategy's dates >= its
  //     own include-from (byte-identical).
  //
  // 188 D-07 (T-KL1-AXIS): a unit's named days are not on its axis. A named day
  // that no other unit has a return on is therefore absent from the axis, so
  // the `activeWeightSum > 0 ? … : 0` guard below can never write it as 0.
  const namedDays = new Map<string, ReadonlySet<string>>();
  for (const s of activeStrategies) {
    if (s.undefined_return_days && s.undefined_return_days.length > 0) {
      namedDays.set(s.id, new Set(s.undefined_return_days));
    }
  }
  const allDateSet = new Set<string>();
  if (window) {
    for (const s of members) {
      const named = namedDays.get(s.id);
      for (const d of s.daily_returns) {
        if (named?.has(d.date)) continue;
        if (d.date >= window.start && d.date <= window.end) {
          allDateSet.add(d.date);
        }
      }
    }
  } else {
    for (const s of activeStrategies) {
      const from = strategyStart.get(s.id)!;
      const named = namedDays.get(s.id);
      for (const d of s.daily_returns) {
        if (named?.has(d.date)) continue;
        if (d.date >= from) allDateSet.add(d.date);
      }
    }
  }
  const commonDates = Array.from(allDateSet).sort();
  const n = commonDates.length;
  if (n < 10) {
    return {
      n,
      twr: null,
      cagr: null,
      volatility: null,
      sharpe: null,
      sortino: null,
      max_drawdown: null,
      max_dd_days: null,
      correlation_matrix: null,
      avg_pairwise_correlation: null,
      equity_curve: [],
      effective_start: window ? window.start : commonDates[0] ?? null,
      effective_end: window ? window.end : commonDates[n - 1] ?? null,
      portfolio_daily_returns: [],
      member_count: members.length,
      member_ids,
    };
  }

  // Downstream loops iterate the MEMBER set. On the absent-window path
  // `members === activeStrategies`, so the axis / blend / correlation are
  // byte-identical to the legacy union behavior; on the present-window path
  // only covering members participate (constant divisor).
  const strategyReturns: Record<string, number[]> = {};
  for (const s of members) {
    const map = dateMapCache.get(s.id)!;
    const from = strategyStart.get(s.id)!;
    strategyReturns[s.id] = commonDates.map((d) =>
      d >= from ? (map.get(d) ?? 0) : 0,
    );
  }

  // Portfolio daily returns = weighted sum, with renormalization on days
  // where some strategies haven't started yet (absent-window path) or over
  // the constant member set (present-window path — divisor is constant, so
  // `activeWeightSum` sums the full member mass every day).
  const portDaily: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    let activeWeightSum = 0;
    for (const s of members) {
      const from = strategyStart.get(s.id)!;
      if (commonDates[i] < from) continue;
      // 188 D-07: a named day is a day with no return: the unit adds neither
      // its return nor its weight (the mirror of the compose's dropped day).
      if (namedDays.get(s.id)?.has(commonDates[i])) continue;
      const w = normWeight(s.id);
      // R4 — leverage AMPLIFIES exposure: scale the return by Lᵢ in the
      // numerator but renormalize by the (un-levered) weight mass, so a 2x
      // strategy genuinely contributes 2x its return rather than cancelling.
      r += w * lev(s.id) * strategyReturns[s.id][i];
      activeWeightSum += w;
    }
    portDaily[i] = activeWeightSum > 0 ? r / activeWeightSum : 0;
  }

  // BENCH-01 (Plan 24-01): full-resolution daily portfolio-return series,
  // exact dates, UNROUNDED — the source the BTC benchmark inner-join aligns
  // against. Built from the same axis (commonDates) and weighted/renormalized/
  // leveraged returns (portDaily) the engine already computed above; the
  // benchmark math must NOT re-derive these (drift risk). Do not round or
  // downsample. Suppressed (→ []) on the degenerate early-returns above so a
  // degenerate scenario yields no false overlap window.
  const portfolio_daily_returns = commonDates.map((date, i) => ({
    date,
    value: portDaily[i],
  }));

  // Cumulative (full-resolution) used for TWR / CAGR / drawdown. Equity
  // curve output is downsampled below for payload size.
  const cumulative: number[] = new Array(n);
  let c = 1;
  for (let i = 0; i < n; i++) {
    c *= 1 + portDaily[i];
    cumulative[i] = c;
  }

  // Bug-guard: cumulative wealth must stay strictly positive AND
  // finite. Two failure modes are caught here:
  //
  //   1. Catastrophic single-day loss — any daily portfolio return
  //      ≤ -1 (i.e., -100% or worse, impossible for real long-only
  //      positions). Signals a data-quality issue: bad return units,
  //      mis-stamped returns_series, or a stablecoin price feed
  //      glitch. The wealth chain flips sign and downstream metrics
  //      (twr = wealth - 1, max_dd via wealth/peak - 1, sharpe via
  //      mean/std) become mathematically meaningless.
  //
  //   2. NaN / non-finite contamination — any daily_returns entry
  //      with NaN, Infinity, or -Infinity poisons the cumulative
  //      product. NaN is NEVER less-than any number under JS
  //      comparison, so a `minCumulative <= 0` check ALONE does
  //      not catch it (audit-2026-05-07 G8.E.7 / FIX-LIST P344).
  //      We additionally short-circuit if any cumulative value is
  //      not finite. Real-world: returns_series ingestion can
  //      occasionally produce NaN from upstream parser bugs.
  //
  // In either case, return null KPIs so the UI renders honest
  // em-dashes instead of astronomical garbage like -79,017% TWR.
  // The equity_curve is also suppressed because plotting nonsensical
  // values misleads more than empty state.
  let minCumulative = Infinity;
  let anyNonFinite = false;
  for (let i = 0; i < cumulative.length; i++) {
    const v = cumulative[i];
    if (!Number.isFinite(v)) {
      anyNonFinite = true;
      break;
    }
    if (v < minCumulative) minCumulative = v;
  }
  if (anyNonFinite || minCumulative <= 0) {
    return {
      n,
      twr: null,
      cagr: null,
      volatility: null,
      sharpe: null,
      sortino: null,
      max_drawdown: null,
      max_dd_days: null,
      correlation_matrix: null,
      avg_pairwise_correlation: null,
      equity_curve: [],
      effective_start: window ? window.start : commonDates[0],
      effective_end: window ? window.end : commonDates[n - 1],
      portfolio_daily_returns: [],
      member_count: members.length,
      member_ids,
    };
  }

  const twr = cumulative[n - 1] - 1;
  // TWO CLOCKS (#597 / TWR-05 governing ruling; see metrics.py; compute.ts follows in plan 236-10):
  //   • RETURN / CAGR ride the CALENDAR clock — whole days first to last date / 365 — and are
  //     asset-class / periodsPerYear-INVARIANT. Below, `years` is the real
  //     calendar span of the ACTUAL return axis (first→last commonDate), so a
  //     sparse/gappy track no longer over-annualizes the way n/periodsPerYear
  //     did (the retired count clock). A 252-basis run and a 365-basis run
  //     produce the SAME cagr (pinned in scenario.test.ts).
  //   • RISK (volatility / sharpe / sortino, below) rides the FREQUENCY clock —
  //     √periodsPerYear and mean·periodsPerYear — 365 crypto / 252 traditional.
  //
  // Plan 84-06 discharged the #597-blend FOLLOW-UP that this block previously
  // carried: the count-based approximation (`years = n / periodsPerYear`) is
  // replaced by the calendar span. This is a DELIBERATE, reviewed VALUE change
  // — re-derived, never blind-updated — per the [73-02] metrics.py TWR-05
  // precedent. We derive the span from the SERIES dates (mirroring compute.ts),
  // NOT from any window bound: a window wider than member coverage would
  // overstate the span. The `years > 0 ? … : null` guard is preserved verbatim
  // (calendarYears returns 0 on a non-positive/non-finite span).
  const years = calendarYears(Date.parse(commonDates[0]), Date.parse(commonDates[n - 1]));
  const cagr = years > 0 ? Math.pow(1 + twr, 1 / years) - 1 : null;

  // Vol (sample std), Sharpe (rf=0), Sortino (rf=0). The mean and sample sd
  // are the shared `dispersion` (SFH-M7): the same arithmetic this block did by
  // hand (sum / n, then sum of squared deviations / (n - 1)), except that a
  // float-residue sd reads exactly 0, as the factsheet's ann_vol does.
  //
  // The MT5 weekend rule (`weekend-market.ts`): on a 252 blend with a leg on a market closed at
  // weekends, these three stand on the weekday-only series. Everything else keeps every day.
  const foldsWeekends = blendFoldsWeekends(activeStrategies, periodsPerYear);
  const riskDaily = foldsWeekends
    ? foldWeekends(portfolio_daily_returns).map((d) => d.value)
    : portDaily;
  const { mean: meanR, sd: volDaily } = dispersion(riskDaily, SD_DDOF);
  const volatility = riskDaily.length < 2 ? null : volDaily * Math.sqrt(periodsPerYear);
  // The ONE TS Sharpe (Phase 166.1 D-17), sample basis: null when the blend has
  // no dispersion, including the float residue of a compounding constant yield.
  const sharpe = returnStatsSharpe(riskDaily, { periodsPerYear, ddof: SD_DDOF });

  // Sortino: downside RMS divides by TOTAL observations (n), not by the
  // count of negative days. See the file-level behavior notes.
  //
  // audit-2026-05-07 G8.E.6 / FIX-LIST P343 — when downsideVol === 0
  // (a strategy with no down days in the window), the previous fallback
  // silently returned `sharpe ?? 0`. The KPI card then displayed e.g.
  // "Sortino: 1.42" when the value was actually Sharpe-relabeled, which
  // misleads an allocator making a real allocation decision.  Return
  // `null` so the UI renders "—" through its existing `formatNumber`
  // path; allocators interpret the dash as "insufficient data" rather
  // than the wrong metric.
  const downsideSumSq = riskDaily.reduce(
    (s, r) => s + (r < 0 ? r * r : 0),
    0,
  );
  const downsideVar = downsideSumSq / riskDaily.length;
  const downsideVol = Math.sqrt(downsideVar) * Math.sqrt(periodsPerYear);
  const sortino: number | null =
    downsideVol > 0 ? (meanR * periodsPerYear) / downsideVol : null;

  // Max drawdown + duration.
  let peak = 1; // the opening level, so a loss on the first day counts
  let maxDD = 0;
  let currentDuration = 0;
  let maxDuration = 0;
  for (let i = 0; i < n; i++) {
    if (cumulative[i] > peak) {
      peak = cumulative[i];
      currentDuration = 0;
    } else {
      currentDuration += 1;
    }
    const dd = cumulative[i] / peak - 1;
    if (dd < maxDD) maxDD = dd;
    if (currentDuration > maxDuration) maxDuration = currentDuration;
  }

  // Correlation matrix (Pearson on daily returns) through the ONE TS Pearson
  // (Phase 166.1 D-17). Pearson is ddof-invariant, so it agrees with the sample
  // basis above. A pair with a leg that has no dispersion (0 or float residue)
  // has no correlation: the cell is left out (the heatmap renders a missing
  // cell as "—", clusterOrder reads it as distance 1, tooSimilarPairs skips
  // it) and the pair is left out of the average (D7, WR-03 / SFH-M2).
  //
  // 188 D-07 (T-KL1-CORR): when any member names days, EVERY pair is measured
  // on the same day set, the axis days no member names (one covariance matrix
  // for the diversification panel). With none named this is the full series,
  // unchanged.
  const corrKeep: boolean[] | null = members.some((m) => namedDays.has(m.id))
    ? commonDates.map((d) => !members.some((m) => namedDays.get(m.id)?.has(d)))
    : null;
  const corrSeries: Record<string, number[]> = {};
  for (const m of members) {
    corrSeries[m.id] = corrKeep
      ? strategyReturns[m.id].filter((_, k) => corrKeep[k])
      : strategyReturns[m.id];
  }
  const correlation_matrix: Record<string, Record<string, number>> = {};
  let absCorrSum = 0;
  let corrCount = 0;
  for (let i = 0; i < members.length; i++) {
    const idA = members[i].id;
    correlation_matrix[idA] = {};
    for (let j = 0; j < members.length; j++) {
      const idB = members[j].id;
      if (i === j) {
        correlation_matrix[idA][idB] = 1;
        continue;
      }
      const corr = pearson(corrSeries[idA], corrSeries[idB]);
      if (corr === null) continue;
      correlation_matrix[idA][idB] = Number(corr.toFixed(3));
      if (j > i) {
        // Absolute values to match the "Avg |corr|" label.
        absCorrSum += Math.abs(corr);
        corrCount += 1;
      }
    }
  }
  const avg_pairwise_correlation =
    corrCount > 0 ? Number((absCorrSum / corrCount).toFixed(3)) : null;

  // Downsampled equity curve (weekly, every 5 business days).
  const equity_curve: Array<{ date: string; value: number }> = [];
  for (let i = 0; i < n; i += 5) {
    equity_curve.push({
      date: commonDates[i],
      value: Number((cumulative[i] - 1).toFixed(5)),
    });
  }
  if (equity_curve[equity_curve.length - 1]?.date !== commonDates[n - 1]) {
    equity_curve.push({
      date: commonDates[n - 1],
      value: Number((cumulative[n - 1] - 1).toFixed(5)),
    });
  }

  return {
    n,
    twr: Number(twr.toFixed(5)),
    cagr: cagr !== null ? Number(cagr.toFixed(5)) : null,
    volatility: volatility !== null ? Number(volatility.toFixed(5)) : null,
    sharpe: sharpe !== null ? Number(sharpe.toFixed(3)) : null,
    sortino: sortino !== null ? Number(sortino.toFixed(3)) : null,
    max_drawdown: Number(maxDD.toFixed(5)),
    max_dd_days: maxDuration,
    correlation_matrix,
    avg_pairwise_correlation,
    equity_curve,
    // PRESENT window: the effective bounds ARE the window `[winStart, winEnd]`
    // (members bracket the window, so commonDates[0]/[n-1] equal the window
    // bounds anyway — but pin them explicitly to the window authority).
    // ABSENT window: the legacy union bounds (byte-identical).
    effective_start: window ? window.start : commonDates[0],
    effective_end: window ? window.end : commonDates[n - 1],
    portfolio_daily_returns,
    member_count: members.length,
    member_ids,
    ...(foldsWeekends ? { folds_weekends: true as const } : {}),
  };
}

/**
 * Compute a single strategy's cumulative equity curve from its daily
 * returns series. Returns full daily resolution (NOT downsampled) so the
 * multi-strategy chart on the My Allocation dashboard can align all lines
 * on the same date axis without interpolation.
 *
 * `value` is the cumulative wealth multiplier: 1.0 = flat, 1.18 = +18%,
 * matching the format PortfolioEquityCurve expects for its `strategies[]`
 * prop.
 */
export function computeStrategyCurve(
  dailyReturns: DailyPoint[],
): DailyPoint[] {
  let c = 1;
  const out: DailyPoint[] = new Array(dailyReturns.length);
  for (let i = 0; i < dailyReturns.length; i++) {
    c *= 1 + dailyReturns[i].value;
    out[i] = { date: dailyReturns[i].date, value: Number(c.toFixed(6)) };
  }
  return out;
}

// ---------------------------------------------------------------------------
// NEW-C04-03: branded WealthPoint type + toWealth() constructor.
//
// MUST live in this PURE (non-"use client") module, NOT in the EquityChart
// widget. EquityChart is `"use client"`; the public scenario-share page is a
// Server Component that calls `toWealth()` during server render. A function
// exported from a "use client" module throws "Attempted to call toWealth()
// from the server but toWealth() is on the client" when invoked server-side
// (a runtime RSC-boundary error → 500). Keeping the constructor here lets both
// the server page and the client chart import it; EquityChart re-exports it for
// its existing client-side importers.
//
// `computeScenario().equity_curve` produces cumulative RETURN values (e.g.
// 0.18 = +18%). The chart needs cumulative WEALTH (starting at ~1.0). Callers
// MUST convert via `toWealth()` before passing scenarioSeries; a raw
// DailyPoint[] fails to typecheck so the silent 0%-baseline miscompare is
// caught at compile time.
// ---------------------------------------------------------------------------

/** Branded DailyPoint in cumulative-WEALTH form (value starts near 1.0). */
export type WealthPoint = DailyPoint & { readonly __wealthBrand: true };

/**
 * Convert a cumulative-RETURN point to WEALTH form. Pass
 * `computeScenario().equity_curve` through this before forwarding to
 * `scenarioSeries`. A cheap boundary warn fires when the first value is < 0.05
 * (a reliable indicator of an unconverted RETURN-form array: return-form starts
 * near 0.0 = 0% cumulative gain, wealth-form starts near 1.0; a value strictly
 * < 0.05 means a –95%+ cumulative return at t=0, implausible for any dataset
 * that passes the leading-zero trim, so it reliably indicates a miscall).
 */
export function toWealth(points: DailyPoint[]): WealthPoint[] {
  if (points.length > 0 && points[0].value < 0.05) {
    if (typeof console !== "undefined") {
      console.warn(
        "[scenario] toWealth: first value < 0.05 — input is likely raw RETURN-form (not wealth). Did you forget to call toWealth() or add +1?",
        { first: points[0] },
      );
    }
  }
  return points.map((p) => ({ ...p, __wealthBrand: true as const }));
}

/**
 * Compute a weighted composite cumulative curve for a set of strategies
 * with explicit per-strategy weights. Thin wrapper over computeScenario
 * that skips the correlation/risk metrics and just returns the curve in
 * full daily resolution, suitable for direct rendering via
 * PortfolioEquityCurve.
 *
 * Used by the My Allocation page to render the real portfolio's composite
 * curve (no favorites, current weights) and by PR 4's Favorites panel to
 * render the "+ Favorites" overlay curve (real + toggled favorites with a
 * sleeve carved out of the book).
 *
 * `weightsById` maps strategy_id → weight (any non-negative; renormalized
 * internally by computeScenario). `inceptionDate` is the portfolio's
 * inception (typically portfolios.created_at) — every strategy defaults
 * to starting from this date, but if a strategy's own start_date is
 * later, its include-from is clamped to that later date so the overlay
 * never time-travels.
 *
 * `periodsPerYear` (default 252) completes the #597-part-2 locked
 * computeScenario call-site contract: it is forwarded to the internal
 * computeScenario call for uniformity, but the returned value is the
 * wealth-form equity curve — built purely from the cumulative return product
 * — and NOTHING here consumes the basis (only cagr/vol/sharpe/sortino do, and
 * none are returned). The curve is therefore annualization-INVARIANT: passing
 * 365 vs the default 252 yields deep-equal output, so callers (My Allocation
 * composite, favorites overlay) need no change. The invariance is CI-pinned in
 * scenario.test.ts rather than assumed; the pin would only break if a future
 * edit routed the curve through a basis-dependent metric (e.g. rescaling the
 * points by an annualized figure).
 */
export function computeCompositeCurve(
  strategies: StrategyForBuilder[],
  weightsById: Record<string, number>,
  inceptionDate: string,
  dateMapCache?: Map<string, Map<string, number>>,
  periodsPerYear = 252,
): DailyPoint[] {
  if (strategies.length === 0) return [];

  const cache = dateMapCache ?? buildDateMapCache(strategies);
  const selected: Record<string, boolean> = {};
  const startDates: Record<string, string> = {};
  for (const s of strategies) {
    selected[s.id] = true;
    // Clamp to the later of inception and the strategy's own start_date
    // so a favorite that launched AFTER the allocator's portfolio was
    // created only contributes from its own launch date forward.
    const strategyStart = s.start_date ?? inceptionDate;
    startDates[s.id] =
      strategyStart > inceptionDate ? strategyStart : inceptionDate;
  }

  const metrics = computeScenario(
    strategies,
    { selected, weights: weightsById, startDates },
    cache,
    periodsPerYear,
  );

  // computeScenario returns the curve as cumulative RETURN (0.18 = +18%).
  // PortfolioEquityCurve expects cumulative WEALTH (1.18 = +18%). Convert
  // by adding 1 to each value.
  return metrics.equity_curve.map((p) => ({
    date: p.date,
    value: Number((p.value + 1).toFixed(6)),
  }));
}

