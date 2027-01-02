/**
 * Scenario stress-test / VaR engine (Plan 26-01, STRESS-01 + STRESS-02).
 *
 * A pure, side-effect-free sibling of `scenario-benchmark.ts`. It returns a
 * fully null-safe `ScenarioStress` result so the consuming section renders an
 * em-dash on degeneracy and NEVER a fabricated 0. Two paths:
 *
 *   - VaR / CVaR (STRESS-02) — historical / EMPIRICAL (not parametric, no
 *     Normal-tail assumption) over the already-leveraged
 *     `portfolio_daily_returns` series. We WRAP the golden-tested
 *     `computeVaR` / `computeExpectedShortfall` from `@/lib/portfolio-stats`
 *     (do NOT fork the quantile/tail arithmetic). Those helpers return a
 *     fabricated `0` (NOT null) on an empty/degenerate series — the trap. So
 *     this lib short-circuits to `null` on degeneracy BEFORE calling them, so
 *     no fabricated 0 can ever escape:
 *       1. `portfolioDaily.length === 0` (the engine emits `[]` for
 *          n<10 / constant / non-finite series) → var/cvar null.
 *       2. A numerically-CONSTANT series with n>=60 (float-residue variance
 *          ~1e-37 that an exact `=== 0` would miss) → var/cvar null, detected
 *          via the SAME shared floor (`@/lib/return-stats`) `scenario-benchmark.ts` uses.
 *     VaR/CVaR are computed on `portfolioDaily.map(d => d.value)` with NO
 *     leverage multiplier — leverage is ALREADY baked into
 *     `portfolio_daily_returns` via `w·L·r` in `computeScenario` (re-applying
 *     it double-counts). The quantile of a linearly-scaled daily series scales
 *     linearly, so 2x uniform leverage ~doubles VaR/CVaR automatically.
 *
 *   - β-propagated shock (STRESS-01) — `projectedImpact = β_portfolio · shock`,
 *     where `β_portfolio = computeScenarioBenchmark(portfolioDaily, btcCloses).beta`
 *     over the pairs of the ONE Scenario pairing function, `pairScenarioWithBtc`
 *     (Phase 169.4 D-68: the engine's rule on BTC's 7-day calendar, never a
 *     zero-filled union). We reuse `computeScenarioBenchmark` directly so the
 *     pairing and the beta have ONE site (its `computeAlphaBeta` answers a constant benchmark with a null
 *     β since Phase 166.2's D7; it used to answer β = 0). A null β ⇒ null
 *     impact ⇒ "—". A
 *     near-market-neutral book (cov ≈ 0 ⇒ β ≈ 0) ⇒ |impact| ≈ 0, NOT the full
 *     shock — the load-bearing success-criterion behavior.
 *
 * Loss-sign convention: VaR / CVaR / projectedImpact are SIGNED returns
 * (negative for a downside tail, or for a positive-β book under a −30% shock).
 * Never flip the sign.
 *
 * The two-N trap: `varN` (the VaR window = the scenario overlap,
 * `portfolioDaily.length`) and `betaN` (the β-shock window = the BTC paired
 * overlap, which can be STRICTLY smaller) are tracked as two distinct fields.
 * Conflating them is a misrepresentation bug.
 */

import { computeVaR, computeExpectedShortfall } from "@/lib/portfolio-stats";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import { dispersion } from "@/lib/return-stats";
import { CVAR_MIN_OBS } from "@/lib/figure-conventions";
import { computeScenarioBenchmark, type BtcCloses } from "./scenario-benchmark";

export interface ScenarioStress {
  /** VaR window overlap (the scenario N = `portfolioDaily.length`). */
  varN: number;
  /** β-shock window overlap (the BTC paired N; can be strictly smaller). */
  betaN: number;
  /** CAPM β cov(p,b)/var(b) over the BTC overlap. `null` on degeneracy. */
  beta: number | null;
  /** β_portfolio · shock — signed return. `null` when β is null. */
  projectedImpact: number | null;
  /** Historical VaR at `VAR_CONFIDENCE` (signed return quantile). `null` on degeneracy. */
  var: number | null;
  /** CVaR / Expected Shortfall — mean of the tail at/beyond VaR. `null` on degeneracy. */
  cvar: number | null;
}

const NULL_VAR = { var: null as number | null, cvar: null as number | null };

/**
 * The VaR/CVaR confidence level. Locked to a single named constant — NOT an
 * `opts` knob — so it can never drift from the hard-coded "95% confidence."
 * disclosure label the section renders (`StressVarSection.tsx`). The headline
 * UI label is `VAR_CONFIDENCE_LABEL`, derived from this value, so the displayed
 * confidence and the computed quantile are the same source of truth. If a future
 * surface needs a non-95% confidence, expose it as an opt AND derive the label
 * from it in the same change — never reintroduce one without the other.
 */
export const VAR_CONFIDENCE = 0.95;
/** The displayed confidence label, derived from `VAR_CONFIDENCE` (no drift). */
export const VAR_CONFIDENCE_LABEL = `${Math.round(VAR_CONFIDENCE * 100)}%`;

/**
 * Compute the stress / VaR result over the already-leveraged scenario daily
 * returns + the BTC factor closes.
 *
 * Each field is null-safe, so this can run unconditionally; the section gates
 * RENDER on `evaluateSampleFloor(varN / betaN, SAMPLE_FLOOR_OVERLAPPING_DAYS)`
 * before showing the numbers. The lib returns the value + the N; the section
 * owns the floor-gating.
 *
 * @param portfolioDaily  Already-leveraged `portfolio_daily_returns` (`[]` when
 *                        the engine suppresses a degenerate scenario).
 * @param btcCloses       The BTC factor closes from `/api/benchmark/btc/prices`
 *                        (the shock factor), or null when unavailable.
 * @param opts.shock      Factor shock magnitude (default −0.30 — "BTC −30%").
 * @param opts.tinyBaseDays  The selected legs' left-out days, for the pairing (Phase 308).
 * @param opts.foldsWeekends  The blend's `folds_weekends`, so this β is the benchmark section's.
 *
 * VaR/CVaR confidence is NOT an opt: it is locked to `VAR_CONFIDENCE` (0.95) so
 * the computed quantile can never desync from the section's hard-coded "95%"
 * disclosure label (WR-02). A non-default confidence would have to be added here
 * AND wired into the rendered label in the same change.
 */
export function computeScenarioStress(
  portfolioDaily: DailyPoint[],
  btcCloses: Pick<BtcCloses, "prices" | "dropped"> | null,
  opts?: { shock?: number; tinyBaseDays?: readonly string[]; foldsWeekends?: boolean },
): ScenarioStress {
  const shock = opts?.shock ?? -0.3;

  // ── VaR / CVaR path (STRESS-02) — WRAP, never fork ──────────────────
  // The VaR window N is the scenario overlap (portfolioDaily.length). The
  // engine already emits `[]` for n<10 / constant / non-finite, so length===0
  // is the scenario-side degenerate short-circuit.
  const varN = portfolioDaily.length;
  const { var: var_, cvar } = computeVarPath(portfolioDaily);

  // ── β-shock path (STRESS-01) — REUSE the β source, never re-derive ──
  // computeScenarioBenchmark already pairs (through `pairScenarioWithBtc`, the
  // one Scenario pairing function, Phase 169.4 D-68) and computes cov/var via the
  // golden-tested computeAlphaBeta, which answers the constant-benchmark
  // degeneracy (the shared floor) with a null beta. Call it ONCE and read both fields
  // off the single result: `.n` IS the paired overlap (the BTC-overlap N =
  // betaN) and `.beta` is the CAPM β. betaN === bench.n by construction:
  // computeScenarioBenchmark sets n = pairScenarioWithBtc(...).p.length.
  const bench = computeScenarioBenchmark(
    portfolioDaily,
    btcCloses,
    undefined,
    opts?.tinyBaseDays,
    opts?.foldsWeekends,
  );
  const betaN = bench.n;
  // Finite-aware short-circuit on the β path — mirror computeVarPath's guard for
  // the SECOND (factor) axis. Before Phase 166.2's review round 1 (D7), a
  // NaN/Infinity injected through the BTC input reached computeAlphaBeta, which
  // answered the shared beta's null with a FABRICATED finite β = 0 → a
  // fabricated projectedImpact = 0. The shared beta and computeAlphaBeta now
  // answer a non-finite leg inside the overlap with null themselves; this check
  // stays because it is broader: a non-finite contaminant ANYWHERE in the
  // factor feed, inside the overlap or not, makes it untrustworthy, so surface
  // null β ⇒ null impact ("—"). Checked on the raw closes (no second pairing:
  // computeScenarioBenchmark stays the sole pairing site). The closes route and
  // `parseBtcCloses` already refuse a non-finite close; this guard keeps the
  // lib honest for a caller that bypasses them.
  const btcIsFinite =
    btcCloses !== null && btcCloses.prices.every((p) => Number.isFinite(p.close));
  const beta = btcIsFinite ? bench.beta : null;
  // null β (no BTC / degenerate / constant BTC / below n<2 overlap / non-finite factor)
  // ⇒ null impact ⇒ "—".
  const projectedImpact = beta === null ? null : beta * shock;

  return { varN, betaN, beta, projectedImpact, var: var_, cvar };
}

/**
 * The null-on-degenerate VaR/CVaR envelope around the existing `computeVaR` /
 * `computeExpectedShortfall`. Returns `{ var: null, cvar: null }` on a degenerate
 * series so a fabricated 0 never escapes; otherwise the floor-quantile VaR + the
 * tail-mean CVaR over the (leverage-already-baked-in) signed daily returns.
 */
function computeVarPath(
  portfolioDaily: DailyPoint[],
): { var: number | null; cvar: number | null } {
  // 1. The engine emits [] for n<10 / constant / non-finite → scenario-side null (var AND cvar).
  //    Two floors, then: n<10 nulls both (the engine's); n<CVAR_MIN_OBS nulls CVaR alone (step 3).
  if (portfolioDaily.length === 0) return NULL_VAR;

  const values = portfolioDaily.map((d) => d.value);

  // 1b. Finite-aware short-circuit — honor the "fully null-safe" contract for a
  // NaN/Infinity injected DIRECTLY through this public signature, independent of
  // the upstream `computeScenario` producer. A non-finite contaminant defeats the
  // shared-floor guard below (NaN <= NaN is false, so it would NOT short-circuit)
  // and reaches `computeVaR`, whose `sort((a,b) => a - b)` returns NaN for any pair
  // involving the contaminant → an undefined ordering / corrupted (possibly
  // non-NaN-but-wrong) quantile that the section would render as a confident,
  // fabricated number. Surface null instead so no fabricated value can escape.
  if (!values.every(Number.isFinite)) return NULL_VAR;

  // 2. Degeneracy guard: the shared floor of `@/lib/return-stats` (Phase 166.1
  // D-17), the same one scenario-benchmark.ts uses.
  // A numerically-constant n>=60 window leaves a float-residue variance (~1e-37),
  // and a compounding-NAV constant yield a spread of about 1e-16, that an exact
  // `=== 0` would miss, letting computeVaR return a meaningless (constant)
  // quantile that the section would render as a fabricated number. The honest
  // test is: the series' own spread (std) is float residue,
  // `std <= 1e-12 * max(1, |mean|)` → surface null so the UI renders "—".
  // `max(1, |mean|)` matters: the residue of a compounding NAV is about 1e-16
  // ABSOLUTE whatever the yield, and the floor this file carried before scaled
  // with `|mean|` alone, so it missed daily 1e-5, daily 1e-4 and APYs up to 3%
  // (measured 2026-09-26).
  // The shared `dispersion` (SFH-M7) reports a residue sd as exactly 0.
  const seriesIsDegenerate = dispersion(values, 0).sd === 0;
  if (seriesIsDegenerate) return NULL_VAR;

  // 3. Non-empty, non-constant series → the floor-quantile VaR + tail-mean CVaR.
  // NO leverage multiplier — leverage is baked into portfolio_daily_returns.
  // Phase 236 FIG-03 (A6, CONTEXT Q2 "Total record only"): `portfolioDaily` is the blend's whole
  // common series, its TOTAL record, so CVaR is null below CVAR_MIN_OBS observations. VaR keeps
  // only the engine's own n<10 floor (F-6 names CVaR only).
  return {
    var: computeVaR(values, VAR_CONFIDENCE),
    cvar: values.length < CVAR_MIN_OBS ? null : computeExpectedShortfall(values, VAR_CONFIDENCE),
  };
}
