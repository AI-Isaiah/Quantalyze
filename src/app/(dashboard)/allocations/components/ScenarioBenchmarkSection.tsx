"use client";

import { formatPercent, formatNumber } from "@/lib/utils";
import { methodologyLine } from "@/lib/scenario-history";
import { evaluateSampleFloor } from "@/lib/sample-floor";
import {
  figureRecord,
  gateAnnualized,
  gatedValue,
  coveredDays,
  widenedShortNote,
  widenedWithheldReason,
} from "@/lib/figure-gate";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { Term } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";
import {
  computeScenarioBenchmark,
  pairScenarioWithBtc,
  type BtcCloses,
} from "../lib/scenario-benchmark";
import type { DailyPoint } from "@/lib/scenario";

/**
 * Plan 24-03 (BENCH-01) — the user-visible "vs BTC" active-return section,
 * extracted OUT of the large ScenarioComposer so its honesty invariants are
 * unit-testable in isolation (ScenarioBenchmarkSection.test.tsx).
 *
 * Purely presentational over props: the composer (and the scenario-share page)
 * fetch the BTC closes and supply them; this component pairs them with the
 * active scenario's `portfolio_daily_returns` through `pairScenarioWithBtc`, the
 * one Scenario pairing function (Phase 169.4 D-68: the engine's rule on BTC's
 * 7-day calendar), gates render on the 30-day benchmark floor, and either renders the four
 * 252-day annualized active-return metrics OR an honest "Benchmark comparison
 * unavailable" empty state.
 *
 * Honesty invariants (test-pinned):
 *   - {N} in the heading is the PAIRED count, never the union.
 *   - THREE DISTINCT empty-state bodies (#509): the SCENARIO itself produced no
 *     returns (degenerate active set) vs a no-overlap / not-covered benchmark
 *     window (incl. a failed/empty fetch) vs an overlap below the 30-day floor.
 *     The heading is constant; the body names the SPECIFIC, TRUE reason — a
 *     degenerate scenario must NOT be misattributed to benchmark coverage.
 *   - Every metric value flows through `formatPercent`/`formatNumber`, so a
 *     null/non-finite metric renders the em-dash "—" — never a fabricated 0.
 *   - The empty state is the neutral `EmptyStateCard` (no alert role, no
 *     red/amber): insufficient/missing benchmark coverage is honest absence,
 *     not an error.
 *
 * Two derived shapes from one closes source: this section pairs the closes' moves
 * with the portfolio (for the metrics); the chart overlay (wired in the composer
 * and the share page) is the close LEVEL, `btcLevelsFromCloses` (D-66).
 */

// Empty-state copy (UI-SPEC §Copywriting — verbatim; heading MUST match body).
const EMPTY_HEADING = "Benchmark comparison unavailable";
// The scenario itself produced no daily returns (no active strategies / a
// degenerate active set). The cause is scenario-side, NOT benchmark coverage —
// blaming BTC here would be a heading-matches-body lie (#509).
const NO_SCENARIO_RETURNS_BODY =
  "This scenario has no projected return history yet, so there's nothing to compare against BTC. Add strategies with enough history to the scenario first.";
const NO_OVERLAP_BODY =
  "The BTC benchmark series doesn't cover this scenario's date window, so there's nothing to compare against. Pick strategies whose history overlaps the benchmark.";
function belowFloorBody(n: number): string {
  return (
    `These dates share ${n} overlapping days with the BTC benchmark — ` +
    "fewer than the 30 needed for an honest comparison. " +
    "Pick strategies with longer common history."
  );
}

const BENCHMARK_FLOOR = 30;

interface ScenarioBenchmarkSectionProps {
  /** The active scenario's full-resolution daily portfolio returns (raw). */
  portfolioDaily: DailyPoint[];
  /**
   * BTC closes read from `/api/benchmark/btc/prices` (Phase 169.4 D-67). Null
   * when the fetch failed, timed out, returned no closes or a body of another
   * shape — the section degrades to the honest no-overlap empty state, never
   * an error.
   */
  btc: BtcCloses | null;
  /** Phase 308: the selected legs' `undefined_return_days`, for the BTC pairing. */
  tinyBaseDays?: readonly string[];
  /**
   * Phase 84 (#597 part 2) — the blend annualization basis (√365 crypto-legged /
   * √252 pure-tradfi) forwarded to `computeScenarioBenchmark`. Optional +
   * additive: omitted → 252, byte-identical for every existing caller. beta and
   * correlation are basis-invariant; TE/IR/alpha ride √periodsPerYear.
   */
  periodsPerYear?: number;
  /** What the blend's record length is judged on (`blendRecordPeriods`); omitted, `periodsPerYear`. */
  recordPeriodsPerYear?: number;
  /** The blend's `folds_weekends`: the pairs stand on the days its volatility does. */
  foldsWeekends?: boolean;
  /**
   * Phase 213 decision (d), SC-4: true while any blend leg's asset-class probe is
   * still open, so `periodsPerYear` is the interim basis and not the final one.
   * Tracking Error, Information Ratio and Alpha ride that basis, so they print the
   * silent em-dash, and the annualization note and the "{N}-day annualized" sentence
   * are not rendered (both name the basis or a cause read off an interim verdict).
   * Beta and correlation are basis-invariant and render as usual. The empty-state
   * branches above are decided by data presence only; pending never selects one.
   * Optional, default false: every other caller is byte-identical.
   */
  basisPending?: boolean;
}

/** One label/value metric row mirroring the ScenarioCompareTable row tokens. */
function MetricRow({
  metric,
  label,
  term,
  value,
}: {
  metric: string;
  label: string;
  /** Registry key (D-01, D-02): the label opens its definition. */
  term: TermKey;
  value: string;
}) {
  return (
    <div
      data-testid={`benchmark-row-${metric}`}
      className="flex items-center justify-between border-b border-border/50 py-2"
    >
      <span className="text-xs text-text-muted">
        <Term k={term}>{label}</Term>
      </span>
      <span
        data-testid={`benchmark-value-${metric}`}
        className="text-xs font-metric text-text-secondary"
      >
        {value}
      </span>
    </div>
  );
}

export function ScenarioBenchmarkSection({
  portfolioDaily,
  btc,
  tinyBaseDays,
  periodsPerYear = 252,
  recordPeriodsPerYear = periodsPerYear,
  foldsWeekends = false,
  basisPending = false,
}: ScenarioBenchmarkSectionProps) {
  // Pair FIRST so {N} is the paired count (D-68), not the union window. The
  // heading and the methodology line read this same n.
  const paired = btc === null ? null : pairScenarioWithBtc(portfolioDaily, btc, tinyBaseDays, foldsWeekends);
  const n = paired === null ? 0 : paired.p.length;
  const verdict = evaluateSampleFloor(n, BENCHMARK_FLOOR);

  // Empty-state routing (order matters — #509; the body must name the TRUE
  // cause, checked most-specific first):
  //   0. the SCENARIO produced no returns (degenerate active set) → the
  //      scenario-side body. Checked FIRST so a degenerate scenario is never
  //      misattributed to benchmark coverage (n is 0 here for that reason, not
  //      because BTC fails to overlap a real window).
  //   1. no closes (btc null) OR zero overlap on a real scenario window → the
  //      benchmark doesn't cover it → the NO-OVERLAP body.
  //   2. a real but below-floor overlap → the BELOW-FLOOR body naming {n}.
  if (portfolioDaily.length === 0) {
    return (
      <EmptyStateCard heading={EMPTY_HEADING} body={NO_SCENARIO_RETURNS_BODY} />
    );
  }
  if (btc === null || n === 0) {
    return <EmptyStateCard heading={EMPTY_HEADING} body={NO_OVERLAP_BODY} />;
  }
  if (!verdict.ok) {
    return (
      <EmptyStateCard heading={EMPTY_HEADING} body={belowFloorBody(n)} />
    );
  }

  // Metrics path. Each value flows through a formatter so null → "—".
  const m = computeScenarioBenchmark(portfolioDaily, btc, periodsPerYear, tinyBaseDays, foldsWeekends);

  // 194 D-11 as superseded by D-15: Tracking Error, Information Ratio and Alpha are
  // annualized, so they are withheld only when the blend's TOTAL record (its own
  // first and last date, its finite-return count, the blend basis) is under D-15's
  // minimum. The paired span only qualifies them with the one muted note. Beta is
  // not annualized and is never gated. `paired` is non-null here (n > 0).
  const record = figureRecord({
    seriesStart: portfolioDaily[0].date,
    seriesEnd: portfolioDaily[portfolioDaily.length - 1].date,
    headlineSince: null,
    observations: portfolioDaily.filter((d) => Number.isFinite(d.value)).length,
    periodsPerYear: recordPeriodsPerYear,
  });
  const pairedDates = paired?.dates ?? [];
  const overlapDays = coveredDays(pairedDates[0], pairedDates[pairedDates.length - 1]);
  const state = gateAnnualized(record, overlapDays);
  // Phase 213 decision (d): pending blanks the three basis-built slots and the
  // basis-naming text; the gate state above stays a function of the interim basis
  // and is never shown.
  const note =
    basisPending
      ? null
      : state === "withheld"
      ? widenedWithheldReason("overlap", record)
      : state === "short"
        ? widenedShortNote("overlap", overlapDays)
        : null;

  return (
    <div>
      <h3 className="text-base font-semibold text-text-primary">
        vs BTC over {n} overlapping days
      </h3>
      <div className="mt-3">
        {/* TE / Alpha are active RETURNS → percent; IR / Beta are ratios → number. */}
        <MetricRow
          metric="tracking-error"
          label="Tracking Error"
          term="tracking_error"
          value={formatPercent(basisPending ? null : gatedValue(m.trackingError, state))}
        />
        <MetricRow
          metric="information-ratio"
          label="Information Ratio"
          term="information_ratio"
          value={formatNumber(basisPending ? null : gatedValue(m.informationRatio, state))}
        />
        <MetricRow
          metric="alpha"
          label="Alpha"
          term="alpha"
          value={formatPercent(basisPending ? null : gatedValue(m.alpha, state))}
        />
        <MetricRow
          metric="beta"
          label="Beta"
          term="beta"
          value={formatNumber(m.beta)}
        />
      </div>
      {note !== null ? (
        <p
          data-testid="scenario-benchmark-annualization-note"
          className="mt-2 text-fixed-11 text-text-muted"
        >
          {note}
        </p>
      ) : null}
      <p className="mt-2 text-fixed-11 text-text-muted">
        {methodologyLine(n)}
        {basisPending ? "" : ` Metrics are ${periodsPerYear}-day annualized active returns.`}
      </p>
    </div>
  );
}
