"use client";

import { useMemo, type ReactNode } from "react";
import { Bar, BarChart, Cell, ResponsiveContainer, XAxis } from "recharts";
import { TouchTooltip } from "@/components/charts/TouchTooltip";
import {
  CHART_AXIS_TICK,
  CHART_BORDER,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from "@/components/charts/chart-tokens";
import { Explanation } from "@/components/ui/Explanation";
import { Term } from "@/components/ui/Term";
import { CVAR_MIN_OBS } from "@/lib/figure-conventions";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import { cn, formatDay, formatPercent } from "@/lib/utils";
import { oneDayRisk, type OneDayRisk } from "../../lib/one-day-risk";
import { buildCompositeReturns } from "../lib/composite-returns";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import { riskWidgetDataSchema, type RiskWidgetData } from "../lib/widget-data";

// ---------------------------------------------------------------------------
// One day: Value at Risk (95%, 99%), the average of the worst days (CVaR 95%),
// the days that lost more than 2%, and every daily return as a histogram with
// those at or below the VaR 95% dark. The figures are ink: they describe days that may come, not
// a loss that was made (design build step 7).
// ---------------------------------------------------------------------------

/** The days that lost more than 2%: named up to three, then counted with the worst one named. */
export function largeLossSentence({ days, largeLosses }: OneDayRisk): string {
  const all = `All ${days} daily returns.`;
  const n = largeLosses.length;
  const name = (d: DailyPoint) => `${formatDay(d.date)} (${formatPercent(d.value)})`;
  if (n === 0) return `${all} None lost more than 2%.`;
  if (n > 3) return `${all} ${n} lost more than 2%, the worst on ${name(largeLosses[0])}.`;
  const names = largeLosses.map(name);
  const list = n === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[n - 1]}`;
  return `${all} ${n} lost more than 2%: ${list}.`;
}

const BARS = 16;

/**
 * Equal bins with one edge exactly on the VaR, so each bar is wholly at or below it or
 * wholly above it.
 */
export function lossBins(values: number[], var95: number): { from: number; count: number; tail: boolean }[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const width = (max - min) / BARS;
  if (!(width > 0)) return [];
  const index = (v: number) => Math.ceil((v - var95) / width);
  const first = index(min);
  const bins = Array.from({ length: index(max) - first + 1 }, (_, i) => ({
    from: var95 + (first + i - 1) * width,
    count: 0,
    tail: first + i <= 0,
  }));
  for (const v of values) bins[index(v) - first].count += 1;
  return bins;
}

function Figure({ label, value, children }: { label: ReactNode; value: number | null; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-micro font-mono uppercase tracking-[0.14em] text-text-muted">{label}</p>
      <p className="font-metric text-h3 font-medium tabular-nums text-text-primary max-sm:text-fixed-18 max-sm:font-semibold">{formatPercent(value)}</p>
      {/* On a phone the tap above explains the three; a dash keeps its reason. */}
      <p className={cn("text-balance text-explanation text-text-secondary", value !== null && "max-sm:hidden")}>{children}</p>
    </div>
  );
}

function VarExpectedShortfallInner({ data }: { data: RiskWidgetData } & BaseWidgetProps) {
  const { risk, bins } = useMemo(() => {
    const returns: DailyPoint[] = data.compositeReturns ?? buildCompositeReturns(data.strategies);
    const r = oneDayRisk(returns);
    const values = returns.map((d) => d.value).filter(Number.isFinite);
    return { risk: r, bins: r === null ? [] : lossBins(values, r.var95) };
  }, [data]);

  // Bars narrower than 0.1% would repeat a label with one decimal.
  const labelDp = bins.length > 1 && bins[1].from - bins[0].from < 0.001 ? 2 : 1;

  // Only zeros: nothing was earned or lost yet, so there is nothing to measure.
  if (risk === null || (risk.var95 === 0 && risk.var99 === 0 && !risk.cvar95)) {
    return (
      <p className="text-explanation text-text-secondary">Insufficient return data for VaR calculation</p>
    );
  }

  return (
    <div data-testid="var-expected-shortfall">
      <Explanation
        short={
          risk.worst.value < 0
            ? `Worst day: ${formatPercent(risk.worst.value)} on ${formatDay(risk.worst.date)}`
            : "No losing day"
        }
      >
        {largeLossSentence(risk)}
        <span className="sm:hidden">
          {" "}
          {risk.better95} days were better than the VaR 95%, {risk.better99} better than the VaR 99%. CVaR 95% is the
          average of the worst 5%. The bars count days by return; the dark ones are at or below the VaR 95%.
        </span>
      </Explanation>
      <div className="mt-2 grid grid-cols-3 gap-3">
        <Figure label={<Term k="var_95">VaR 95%</Term>} value={risk.var95}>
          {risk.better95} days were better
        </Figure>
        <Figure label="VaR 99%" value={risk.var99}>
          {risk.better99} were better
        </Figure>
        <Figure label={<Term k="cvar_95">CVaR 95%</Term>} value={risk.cvar95}>
          {risk.cvar95 === null ? (
            <span data-testid="cvar-floor-note">Needs {CVAR_MIN_OBS} observations</span>
          ) : (
            "average of the worst 5%"
          )}
        </Figure>
      </div>
      {bins.length > 0 && (
        <div className="phone-chart-labels mt-2 h-32 max-sm:h-28">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 100, height: 100 }}>
            <BarChart accessibilityLayer={false} data={bins} margin={{ top: 4, right: 20, bottom: 0, left: 20 }} barCategoryGap={1}>
              <XAxis
                dataKey="from"
                tick={CHART_TICK_STYLE}
                tickFormatter={(v: number) => formatPercent(v, labelDp)}
                tickLine={false}
                axisLine={{ stroke: CHART_BORDER }}
                interval="equidistantPreserveStart"
                minTickGap={16}
              />
              <TouchTooltip
                labelFormatter={(v) => `From ${formatPercent(Number(v), 2)}`}
                formatter={(v) => [String(v), "Days"]}
                contentStyle={CHART_TOOLTIP_STYLE}
              />
              <Bar dataKey="count" isAnimationActive={false}>
                {bins.map((b) => (
                  <Cell key={b.from} fill={b.tail ? CHART_AXIS_TICK : "#CBD5E1"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="text-explanation text-text-muted max-sm:hidden">Days by return. Dark: at or below the VaR 95%.</p>
    </div>
  );
}

// B21: validate `data` against the shared risk-widget contract + contain throws.
export const VarExpectedShortfall = withWidgetBoundary(
  riskWidgetDataSchema,
  VarExpectedShortfallInner,
  { area: "var-expected-shortfall" },
);
