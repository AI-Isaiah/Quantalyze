"use client";

import { useMemo } from "react";
import { Area, AreaChart, ReferenceDot, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { Explanation } from "@/components/ui/Explanation";
import { EdgeFitXTick } from "@/components/charts/EdgeFitXTick";
import { TouchTooltip } from "@/components/charts/TouchTooltip";
import {
  CHART_BORDER,
  CHART_NEGATIVE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from "@/components/charts/chart-tokens";
import { formatUnsignedPercent } from "@/lib/factsheet/display-sign";
import { formatDay, formatMonth } from "@/lib/utils";
import { bookDrawdown, type BookDrawdown as Drawdown } from "../../lib/book-drawdown";
import { limitDp } from "../../lib/mandate-limits";
import { buildCompositeReturns } from "../lib/composite-returns";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import { riskWidgetDataSchema } from "../lib/widget-data";
import { z } from "zod";

const drawdownDataSchema = riskWidgetDataSchema
  .extend({ drawdownLimit: z.number().nullable().optional() })
  .loose(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: read-only widget render contract (withWidgetBoundary display), never spread into a write

/** The chart in words: how deep, from when to when, whether it recovered, and where it stands now. */
export function drawdownSentence(dd: Drawdown): string {
  const span = dd.wholeRecord ? "Deepest so far" : "Deepest in 12 months";
  const now = dd.now === 0 ? "Now at its high." : `Now ${formatUnsignedPercent(dd.now, 2)}.`;
  if (dd.deepest === 0) return "At a new high on every day.";
  // The first panel's figure restarts its high at these 12 months; this one says when it does not.
  const earlier = dd.deepestFrom !== null && dd.deepestFrom < dd.days[0].date ? "the earlier high of " : "";
  const from = dd.deepestFrom === null ? "" : `from ${earlier}${formatDay(dd.deepestFrom)} `;
  const recovered = dd.recovered === null ? "" : ` Recovered ${formatDay(dd.recovered)}.`;
  return `${span}: ${formatUnsignedPercent(dd.deepest, 2)}, ${from}to ${formatDay(dd.deepestDay)}.${recovered} ${now}`;
}

const month = (d: string) => formatMonth(d).slice(0, 3);

const STEPS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25];

/** Round marks from zero down to the first one at or below `lowest`, four at most. */
export function drawdownTicks(lowest: number): number[] {
  const depth = Math.max(Math.abs(lowest), STEPS[0]);
  const step = STEPS.find((s) => depth / s <= 4) ?? 0.25;
  // The small number keeps 0.3 / 0.1 at 3 marks and not 4.
  const marks = Math.ceil(depth / step - 1e-9);
  return Array.from({ length: marks + 1 }, (_, i) => -i * step + 0);
}

function BookDrawdownInner({ data }: { data: z.infer<typeof drawdownDataSchema> } & BaseWidgetProps) {
  const dd = useMemo(
    () => bookDrawdown(data.compositeReturns ?? buildCompositeReturns(data.strategies)),
    [data],
  );
  if (dd === null) {
    return <p className="text-explanation text-text-secondary">The drawdown appears after two days of returns.</p>;
  }
  // A limit far below the curve would press the curve flat; the mandate names it either way.
  const limit =
    data.drawdownLimit != null && data.drawdownLimit <= 4 * Math.abs(dd.deepest)
      ? -data.drawdownLimit
      : null;
  const fell = dd.deepest !== 0;
  const ticks = drawdownTicks(Math.min(dd.deepest, limit ?? 0));
  // A month that starts at the very left would stand on the lowest mark of the other axis.
  const months = dd.days.filter((d, i) => i > dd.days.length * 0.04 && d.date.slice(0, 7) !== dd.days[i - 1].date.slice(0, 7));
  return (
    <div data-testid="book-drawdown">
      {/* A phone reads it off the first box, unless the fall began before that box's 12 months. */}
      <Explanation
        short={
          fell && !dd.wholeRecord && (dd.deepestFrom ?? "") < dd.days[0].date
            ? `Deepest in 12 months: ${formatUnsignedPercent(dd.deepest, 2)} on ${formatDay(dd.deepestDay)}`
            : null
        }
      >{drawdownSentence(dd)}</Explanation>
      {/* The chart itself says nothing to a screen reader. */}
      <p className="sr-only sm:hidden">{drawdownSentence(dd)}</p>
      <div className="phone-chart-labels mt-2 h-52 max-sm:h-40">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 100, height: 100 }}>
          <AreaChart accessibilityLayer={false} data={dd.days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <XAxis
              dataKey="date"
              ticks={months.map((d) => d.date)}
              tickFormatter={month}
              tick={<EdgeFitXTick {...CHART_TICK_STYLE} />}
              tickLine={false}
              axisLine={{ stroke: CHART_BORDER }}
              interval="equidistantPreserveStart"
              minTickGap={12}
            />
            <YAxis
              width={52}
              tick={CHART_TICK_STYLE}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => formatUnsignedPercent(v, 1)}
              ticks={ticks}
              interval={0}
              domain={[ticks[ticks.length - 1], 0]}
            />
            <TouchTooltip
              labelFormatter={(d) => formatDay(String(d))}
              formatter={(v) => [formatUnsignedPercent(Number(v), 2), "From the last high"]}
              contentStyle={CHART_TOOLTIP_STYLE}
            />
            <Area
              type="linear"
              dataKey="value"
              stroke={CHART_NEGATIVE}
              strokeWidth={1.25}
              fill={CHART_NEGATIVE}
              fillOpacity={0.1}
              isAnimationActive={false}
            />
            {limit !== null && (
              <ReferenceLine
                y={limit}
                stroke="#1A1A2E"
                label={{
                  value: `Your limit ${formatUnsignedPercent(limit, limitDp(limit))}`,
                  position: "insideBottomLeft",
                  ...CHART_TICK_STYLE,
                  fill: "#1A1A2E",
                }}
              />
            )}
            {fell && (
              <ReferenceDot x={dd.deepestDay} y={dd.deepest} r={3} fill={CHART_NEGATIVE} stroke="none" />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export const BookDrawdown = withWidgetBoundary(drawdownDataSchema, BookDrawdownInner, {
  area: "book-drawdown",
});
