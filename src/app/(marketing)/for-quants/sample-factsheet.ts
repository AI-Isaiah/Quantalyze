import type { FactsheetPreviewMetric } from "@/components/strategy/FactsheetPreview";
import {
  formatRatio,
  formatSignedPercent,
  formatUnsignedPercent,
} from "@/lib/factsheet/display-sign";

/**
 * The sample factsheet on /for-quants (Phase 314 D-04). The curve is invented and labelled a
 * sample; every figure beside it is computed from it here, so the two cannot disagree. (They
 * did: the page printed +158.4% over a curve that ended at +68%.)
 *
 * 30 month-end values, so 29 monthly returns.
 */
export const SAMPLE_CURVE = [
  1.0, 1.03, 1.01, 1.05, 1.09, 1.06, 1.02, 0.99, 1.03, 1.08, 1.12, 1.1, 1.15,
  1.19, 1.17, 1.22, 1.26, 1.21, 1.16, 1.13, 1.18, 1.24, 1.22, 1.28, 1.33, 1.3,
  1.35, 1.39, 1.36, 1.41,
];

const MONTHS_PER_YEAR = 12;

function sampleFigures(curve: readonly number[]) {
  const returns = curve.slice(1).map((v, i) => v / curve[i] - 1);
  const n = returns.length;
  const mean = returns.reduce((a, r) => a + r, 0) / n;
  const sd = Math.sqrt(returns.reduce((a, r) => a + (r - mean) ** 2, 0) / (n - 1));
  const downside = Math.sqrt(returns.reduce((a, r) => a + Math.min(r, 0) ** 2, 0) / n);
  let peak = curve[0];
  let maxDrawdown = 0;
  for (const v of curve) {
    peak = Math.max(peak, v);
    maxDrawdown = Math.min(maxDrawdown, v / peak - 1);
  }
  const growth = curve[n] / curve[0];
  const root = Math.sqrt(MONTHS_PER_YEAR);
  return {
    cagr: growth ** (MONTHS_PER_YEAR / n) - 1,
    sharpe: (mean / sd) * root,
    sortino: (mean / downside) * root,
    maxDrawdown,
    volatility: sd * root,
    cumulative: growth - 1,
  };
}

const f = sampleFigures(SAMPLE_CURVE);

/** `term` is the glossary key; `FactsheetPreview` explains the label from it. */
export const SAMPLE_METRICS: FactsheetPreviewMetric[] = [
  { label: "CAGR", term: "cagr", value: formatSignedPercent(f.cagr) },
  { label: "Sharpe", term: "sharpe", value: formatRatio(f.sharpe) },
  { label: "Sortino", term: "sortino", value: formatRatio(f.sortino) },
  { label: "Max drawdown", term: "max_drawdown", value: formatUnsignedPercent(f.maxDrawdown, 2) },
  { label: "Volatility", term: "volatility", value: formatUnsignedPercent(f.volatility) },
  { label: "Cumulative return", value: formatSignedPercent(f.cumulative) },
];

export const SAMPLE_CAPTION =
  "Invented data. The figures are computed from the 30 month-end values of the curve shown. Your own factsheet is computed from your exchange history once you connect a read-only API key.";
