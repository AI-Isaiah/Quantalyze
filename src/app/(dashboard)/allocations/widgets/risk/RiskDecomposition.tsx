"use client";

import { useMemo } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Cell,
} from "recharts";
import { TouchTooltip } from "@/components/charts/TouchTooltip";
import { CHART_TEXT_MUTED } from "@/components/charts/chart-tokens";
import { formatFixedSigned, signTone } from "@/lib/factsheet/display-sign";
import { normalizeDailyReturns } from "@/lib/portfolio-math-utils";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import { riskWidgetDataSchema, type RiskWidgetData } from "../lib/widget-data";
import { mean } from "@/lib/portfolio-math-utils";
import { computeRiskDecomposition } from "@/lib/portfolio-stats";

// ---------------------------------------------------------------------------
// Risk Decomposition Widget
//
// Computes per-strategy contribution to total portfolio risk using the
// covariance matrix and current weights. Renders a horizontal bar chart
// with strategy names as Y-axis labels.
// ---------------------------------------------------------------------------

/** Compute the covariance matrix from aligned daily returns. */
function buildCovMatrix(
  returnArrays: number[][],
  dates: string[],
  dateMaps: Map<string, number>[],
): number[][] {
  const n = returnArrays.length;
  // Align on common dates
  const aligned: number[][] = Array.from({ length: n }, () => []);

  for (const d of dates) {
    const vals: (number | undefined)[] = dateMaps.map((m) => m.get(d));
    if (vals.every((v) => v !== undefined)) {
      for (let i = 0; i < n; i++) {
        aligned[i].push(vals[i]!);
      }
    }
  }

  const len = aligned[0]?.length ?? 0;
  if (len < 2) {
    return Array.from({ length: n }, () => Array(n).fill(0));
  }

  const means = aligned.map((a) => mean(a));
  const cov: number[][] = Array.from({ length: n }, () => Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let sum = 0;
      for (let k = 0; k < len; k++) {
        sum += (aligned[i][k] - means[i]) * (aligned[j][k] - means[j]);
      }
      const c = sum / (len - 1);
      cov[i][j] = c;
      cov[j][i] = c;
    }
  }

  return cov;
}

/**
 * The tooltip text and the bar fill, lifted to named exports so a test can read them
 * (Recharts does not render a tooltip or a Cell fill in jsdom).
 */
export function formatRiskContribution(v: unknown): string {
  return formatFixedSigned(Number(v), { dp: 1, suffix: "%" });
}
export function riskContributionFill(contribution: number): string {
  // Phase 170.6 (D-03): the colour follows the contribution ROUNDED to the 1 dp it prints
  // (percent units, scale 1). A rounded zero is the muted chart colour, not red or accent.
  const tone = signTone(contribution, 1);
  if (tone === "positive") return "#1B6B5A";
  if (tone === "negative") return "#DC2626";
  return CHART_TEXT_MUTED;
}

interface StrategyData {
  name: string;
  weight: number;
  dateMap: Map<string, number>;
  returns: number[];
}

function RiskDecompositionInner({ data }: { data: RiskWidgetData } & BaseWidgetProps) {
  const chartData = useMemo(() => {
    const strategies: StrategyData[] = [];
    if (data?.strategies && Array.isArray(data.strategies)) {
      for (const s of data.strategies) {
        const dr = normalizeDailyReturns(
          s?.strategy?.strategy_analytics?.daily_returns,
        );
        if (dr.length === 0) continue;

        // Phase 169.4 D-75: the FULL label, never cut in code. A cut collapsed
        // two keys on one exchange into one name; the Y axis width is the only
        // visual limit now (SVG text does not take a CSS ellipsis).
        // D-09: alias, then the name, then the codename. The payload nulls
        // `name` upstream for a strategy the viewer cannot see (D-17).
        const name =
          s?.alias ??
          (s?.strategy?.name?.trim() || undefined) ??
          s?.strategy?.codename ??
          "?";
        const weight = s?.current_weight ?? 0;
        const dateMap = new Map<string, number>();
        for (const d of dr) dateMap.set(d.date, d.value);

        strategies.push({
          name,
          weight,
          dateMap,
          returns: dr.map((d: { value: number }) => d.value),
        });
      }
    }

    if (strategies.length === 0) return [];

    // Normalize weights
    const totalWeight = strategies.reduce((s, st) => s + st.weight, 0);
    const weights =
      totalWeight > 0
        ? strategies.map((s) => s.weight / totalWeight)
        : strategies.map(() => 1 / strategies.length);

    // Collect all dates
    const allDates = new Set<string>();
    for (const s of strategies) {
      for (const d of s.dateMap.keys()) allDates.add(d);
    }
    const dates = [...allDates].sort();

    const covMatrix = buildCovMatrix(
      strategies.map((s) => s.returns),
      dates,
      strategies.map((s) => s.dateMap),
    );

    const decomp = computeRiskDecomposition(weights, covMatrix);

    return decomp.map((d, i) => ({
      name: strategies[i].name,
      contribution: Math.round(d.percentage * 10) / 10,
    }));
  }, [data]);

  if (chartData.length === 0) {
    return (
      <div
        className="flex h-full items-center justify-center text-sm"
        style={{ color: "#64748B" }}
      >
        No strategy data for risk decomposition
      </div>
    );
  }

  return (
    <div data-testid="risk-decomposition" className="h-full">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 100, height: 100 }}>
        <BarChart
          accessibilityLayer={false}
          data={chartData}
          layout="vertical"
          margin={{ top: 5, right: 20, bottom: 5, left: 5 }}
        >
          <XAxis
            type="number"
            tick={{ fontSize: 10, fill: "#64748B" }}
            tickLine={false}
            axisLine={{ stroke: "#E2E8F0" }}
            tickFormatter={(v: number) => `${v}%`.replace("-", "−")}
          />
          <YAxis
            type="category"
            dataKey="name"
            tick={{ fontSize: 11, fill: "#4A5568" }}
            tickLine={false}
            axisLine={false}
            width={80}
          />
          <TouchTooltip
            contentStyle={{
              fontSize: 12,
              borderColor: "#E2E8F0",
              borderRadius: 6,
            }}
            formatter={(v) => [formatRiskContribution(v), "Risk Contribution"]}
          />
          <Bar dataKey="contribution" radius={[0, 3, 3, 0]} maxBarSize={20}>
            {chartData.map((entry, i) => (
              <Cell
                key={`cell-${i}`}
                fill={riskContributionFill(entry.contribution)}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// B21: validate `data` against the shared risk-widget contract + contain throws.
export const RiskDecomposition = withWidgetBoundary(
  riskWidgetDataSchema,
  RiskDecompositionInner,
  { area: "risk-decomposition" },
);
