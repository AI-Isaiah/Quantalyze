/**
 * Minimum-history thresholds for institutional-fidelity charts.
 *
 * Charts in PerformanceReport (CorrelationWithBenchmark, WorstDrawdowns,
 * RollingMetrics, …) project an "this number is robust" aesthetic — clean
 * lines, precise tabular-nums, dashed average reference lines. A 90-day
 * correlation or 30-day Sharpe is statistically meaningless to a serious
 * allocator; surfacing them with the same dignified styling is exactly
 * the "misrepresent risk under specific data conditions" trust regression
 * audit-2026-05-07 G11.A.5 (P69) flagged.
 *
 * Each chart imports its threshold from here and renders an
 * "Insufficient history" empty state below threshold instead of a
 * fully-styled chart. Numbers are conservative defaults; when DESIGN.md
 * or the analytics team formalises an institutional-fidelity bar, update
 * here — single synchronisation point across charts.
 */

/**
 * The rolling-correlation window, in days, of the factsheet's "Rolling correlation (90d) with
 * BTC" figure (Phase 283, the comparator block's `rollingCorr` series and the chart config's
 * title). The first point exists only after this many days, and a line needs 2 points, so the
 * history needed to draw one is `BENCHMARK_ROLLING_WINDOW_DAYS + 1`. Pinned equal to
 * `ROLL_WINDOW_90D` by a test.
 */
export const BENCHMARK_ROLLING_WINDOW_DAYS = 90;

/** Long-run Sharpe reference line needs a full year so the average isn't a 30-day artifact. */
export const ROLLING_SHARPE_MIN_DAYS = 365;

/**
 * Render a friendly "insufficient history" message for a chart that
 * needs `requiredDays` of history but only has `actualDays`. Keeps copy
 * consistent across surfaces.
 */
export function insufficientHistoryMessage(
  metric: string,
  requiredDays: number,
  actualDays: number,
): string {
  return `Insufficient history for institutional-grade ${metric} (have ${actualDays} days, need ${requiredDays}).`;
}
