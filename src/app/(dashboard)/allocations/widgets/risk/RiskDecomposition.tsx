"use client";

import { useMemo } from "react";
import { z } from "zod";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Cell,
} from "recharts";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { TouchTooltip } from "@/components/charts/TouchTooltip";
import { CHART_TEXT_MUTED } from "@/components/charts/chart-tokens";
import { degradeSegments } from "@/lib/degrade-warnings";
import { formatFixedSigned, signTone } from "@/lib/factsheet/display-sign";
import { normalizeDailyReturns } from "@/lib/portfolio-math-utils";
import { formatPercent } from "@/lib/utils";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import { riskWidgetDataSchema } from "../lib/widget-data";
import { mean } from "@/lib/portfolio-math-utils";
import { computeRiskDecomposition } from "@/lib/portfolio-stats";
import { MIN_PAIRED_OBSERVATIONS } from "@/lib/factsheet/joint";

// ---------------------------------------------------------------------------
// Risk Decomposition Widget
//
// Computes per-strategy contribution to total portfolio risk using the
// covariance matrix and each strategy's capital share (Phase 293 EXPO-03).
// Renders a horizontal bar chart with strategy names as Y-axis labels, and
// under it the table that shows each weight.
// ---------------------------------------------------------------------------

const riskDecompositionDataSchema = riskWidgetDataSchema
  .extend({
    capitalWeightsKnown: z.boolean().optional(),
    soleStrategy: z.boolean().optional(),
    decompositionExcluded: z
      .object({
        noReturns: z.array(z.string()),
        notPriced: z.array(z.object({ day: z.string(), labels: z.array(z.string()) })),
      })
      .optional(),
  })
  .loose(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: read-only widget render contract (withWidgetBoundary display), never spread into a write

type RiskDecompositionData = z.infer<typeof riskDecompositionDataSchema>;

/**
 * Compute the covariance matrix from aligned daily returns. Null when the strategies share
 * fewer than `MIN_PAIRED_OBSERVATIONS` days, the floor Alpha/Beta measures on.
 */
function buildCovMatrix(
  returnArrays: number[][],
  dates: string[],
  dateMaps: Map<string, number>[],
): number[][] | null {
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
  if (len < MIN_PAIRED_OBSERVATIONS) return null;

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
  // (percent units, scale 1). A rounded zero is the muted chart colour.
  // Phase 315: a share of the risk is a fact, so it is neutral ink. A negative share is a
  // hedge and takes the accent, as on the Scenario tab; it was drawn in loss red.
  const tone = signTone(contribution, 1);
  if (tone === "positive") return "#4A5568";
  if (tone === "negative") return "#1B6B5A";
  return CHART_TEXT_MUTED;
}

interface StrategyData {
  name: string;
  weight: number;
  dateMap: Map<string, number>;
  returns: number[];
}

/** One muted line per reason a key with capital is not in the decomposition. */
function ExcludedLines({
  excluded,
}: {
  excluded: RiskDecompositionData["decompositionExcluded"];
}) {
  if (!excluded) return null;
  const { noReturns, notPriced } = excluded;
  return (
    <>
      {noReturns.length > 0 && (
        <DegradeLine
          id="allocation.risk.no-returns-excluded"
          segments={degradeSegments("allocation.risk.no-returns-excluded", { labels: noReturns })}
          element="p"
          className="text-caption text-text-secondary"
        />
      )}
      {notPriced.map((group) => (
        <DegradeLine
          key={group.day}
          id="allocation.risk.not-priced-excluded"
          segments={degradeSegments("allocation.risk.not-priced-excluded", group)}
          element="p"
          className="text-caption text-text-secondary"
        />
      ))}
    </>
  );
}

function RiskDecompositionInner({ data }: { data: RiskDecompositionData } & BaseWidgetProps) {
  const chartData = useMemo(() => {
    const capitalKnown = data?.capitalWeightsKnown === true;
    const strategies: StrategyData[] = [];
    if (data?.strategies && Array.isArray(data.strategies)) {
      for (const s of data.strategies) {
        const dr = normalizeDailyReturns(
          s?.strategy?.strategy_analytics?.daily_returns,
        );
        if (dr.length === 0) continue;
        // No capital level, no weight: the key is left out, never weighed at 0.
        // An allocation's only strategy needs no level: with none known its weight
        // is 1, and any other allocation is refused below.
        const weight = capitalKnown ? s?.current_weight : 1;
        if (weight == null) continue;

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

    if (!capitalKnown && strategies.length > 0 && !data.soleStrategy) return "pending";

    const totalWeight = strategies.reduce((s, st) => s + st.weight, 0);
    const usable =
      Number.isFinite(totalWeight) &&
      totalWeight > 0 &&
      strategies.every((s) => s.weight >= 0);
    if (!usable) return [];

    // One order for the bars and the table: capital share first, then the label.
    strategies.sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));

    const weights = strategies.map((s) => s.weight / totalWeight);

    // A strategy with no capital adds no risk, so its days must not narrow the window
    // the others share. It sorts last, so the first `held` weights are the others'.
    const held = strategies.filter((s) => s.weight > 0);

    // Collect all dates
    const allDates = new Set<string>();
    for (const s of held) {
      for (const d of s.dateMap.keys()) allDates.add(d);
    }
    const dates = [...allDates].sort();

    const covMatrix = buildCovMatrix(
      held.map((s) => s.returns),
      dates,
      held.map((s) => s.dateMap),
    );

    // The only strategy with capital carries all of the risk, however little it moved.
    const percentages: (number | null)[] =
      held.length === 1
        ? [100]
        : covMatrix === null
          ? held.map(() => null)
          : computeRiskDecomposition(weights.slice(0, held.length), covMatrix).map(
              (d) => Math.round(d.percentage * 10) / 10,
            );

    return strategies.map((s, i) => ({
      name: s.name,
      weight: weights[i],
      contribution: i < held.length ? percentages[i] : 0,
    }));
  }, [data]);

  if (chartData === "pending" || chartData.length === 0) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-4 text-sm"
        style={{ color: "#64748B" }}
      >
        {chartData === "pending" ? (
          <DegradeLine
            id="allocation.risk.decomposition-pending"
            segments={degradeSegments("allocation.risk.decomposition-pending", undefined)}
          />
        ) : (
          "No strategy data for risk decomposition"
        )}
        <ExcludedLines excluded={data.decompositionExcluded} />
      </div>
    );
  }

  const measured = chartData.every((row) => row.contribution !== null);

  return (
    <div data-testid="risk-decomposition" className="flex h-full flex-col gap-4">
      {measured && (
        /* The chart fills what its box is given, so without a minimum height the table takes it all. */
        <div className="min-h-40 flex-1">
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
                tickFormatter={(v: number) => `${v}%`}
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
                    fill={riskContributionFill(entry.contribution ?? 0)}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <ResponsiveTable label="Risk decomposition">
        <table className="w-full text-caption">
          <thead>
            <tr className="border-b border-border text-left text-micro font-mono font-semibold uppercase tracking-[0.14em] text-text-muted">
              <th scope="col" className="px-2 py-1 font-semibold">
                Strategy
              </th>
              <th scope="col" className="px-2 py-1 text-right font-semibold">
                Weight (capital share)
              </th>
              <th scope="col" className="px-2 py-1 text-right font-semibold">
                Risk contribution
              </th>
            </tr>
          </thead>
          <tbody>
            {chartData.map((row, i) => (
              <tr key={`row-${i}`} className="border-b border-border/50 last:border-0">
                <td className="px-2 py-1 text-text-primary">{row.name}</td>
                <td className="px-2 py-1 text-right font-mono tabular-nums text-text-primary">
                  {formatPercent(row.weight, 1, { signed: false })}
                </td>
                <td className="px-2 py-1 text-right font-mono tabular-nums text-text-primary">
                  {row.contribution === null ? "—" : formatRiskContribution(row.contribution)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ResponsiveTable>
      {!measured && (
        <DegradeLine
          id="allocation.risk.few-shared-days"
          segments={degradeSegments("allocation.risk.few-shared-days", {
            days: MIN_PAIRED_OBSERVATIONS,
          })}
          element="p"
          className="text-caption text-text-secondary"
        />
      )}
      <ExcludedLines excluded={data.decompositionExcluded} />
    </div>
  );
}

// B21: validate `data` against this widget's contract + contain throws.
export const RiskDecomposition = withWidgetBoundary(
  riskDecompositionDataSchema,
  RiskDecompositionInner,
  { area: "risk-decomposition" },
);
