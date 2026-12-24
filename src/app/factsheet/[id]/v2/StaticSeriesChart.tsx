"use client";

import { ResponsiveChartFrame, useChartWidth } from "@/components/ResponsiveChartFrame";
import { estLabelWidth, fitBaselineY, fitTickLabel, fitXTickValues, niceStepValues } from "@/lib/chart-ticks";
import { parseIsoDay } from "@/lib/factsheet/returns-unit";
import { formatMonth } from "@/lib/utils";

/**
 * Phase 283 (UPKP-02, UI-SPEC "Static series chart") - the one new chart primitive: a small static
 * SVG line chart for series that live on position-snapshot dates (Net & gross exposure, Turnover).
 * They cannot ride `TimeSeriesChart`, whose axis is the page's one return calendar.
 *
 *   - Time-proportional x: each point sits at its own UTC day relative to the first and last day,
 *     never at its index, so a gap between two stored points reads as a longer segment. Points are
 *     joined in date order; nothing is interpolated past a real point and none is invented. A
 *     point whose date is not a calendar day is dropped, never placed at a guessed x.
 *   - Static: no hover, no zoom, no focus, not in the tab order, and no reference to the page's
 *     chart hint (the hint describes the interactive charts only). The caller prints the latest
 *     values in a caption, so the figure reads on paper and to a screen reader without hover.
 *   - Colour only through CSS custom properties (`var(--color-accent)` and friends), never the
 *     chart-token module: the figure follows the theme without a second palette.
 *   - Tick geometry is arithmetic (`chart-ticks`), never a DOM measurement, so the server and the
 *     browser draw the same markup.
 */

export type StaticSeries = {
  key: string;
  points: { date: string; value: number }[];
  stroke: "accent" | "secondary";
  dashed?: boolean;
};

const STROKE = { accent: "var(--color-accent)", secondary: "var(--color-text-secondary)" } as const;

const INITIAL_W = 880;
const VB_H = 200;
const FONT = 10;
const MAX_X_TICKS = 6;
const DAY_MS = 86_400_000;

type Placed = { x: number; t: number; value: number };

/** A coordinate at 2 places: enough for a drawing in CSS px, and the same string on the server and in the browser. */
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** The months whose first day falls inside `[t0, t1]`, as UTC midnight timestamps. */
function monthStarts(t0: number, t1: number): number[] {
  const first = new Date(t0);
  let y = first.getUTCFullYear();
  let m = first.getUTCMonth();
  const out: number[] = [];
  for (;;) {
    const t = Date.UTC(y, m, 1);
    if (t > t1) break;
    if (t >= t0) out.push(t);
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return out;
}

/** At most `max` values, always keeping the first and the last, spread evenly. */
function capEvenly<T>(values: T[], max: number): T[] {
  if (values.length <= max) return values;
  if (max < 2) return [values[values.length - 1]];
  const last = values.length - 1;
  return Array.from({ length: max }, (_, j) => values[Math.round((j * last) / (max - 1))]);
}

export function StaticSeriesChart({
  series,
  formatY,
  yFromZero = false,
  ariaLabel,
}: {
  series: StaticSeries[];
  formatY: (v: number) => string;
  /** Anchor the y domain at 0 (Turnover). */
  yFromZero?: boolean;
  ariaLabel: string;
}) {
  const { ref, width } = useChartWidth(INITIAL_W);

  // Date-ordered, real-day points only.
  const dated = series.map((s) => ({
    ...s,
    points: s.points
      .map((p) => ({ t: parseIsoDay(p.date), value: p.value }))
      .filter((p): p is { t: number; value: number } => p.t !== null && Number.isFinite(p.value))
      .sort((a, b) => a.t - b.t),
  }));
  const all = dated.flatMap((s) => s.points);
  if (all.length < 2) return null;

  const t0 = Math.min(...all.map((p) => p.t));
  const t1 = Math.max(...all.map((p) => p.t));
  const values = all.map((p) => p.value);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (yFromZero) lo = Math.min(0, lo);
  // A flat series still needs a span to draw on.
  if (hi === lo) hi = lo + (Math.abs(lo) || 1);
  else hi += (hi - lo) * 0.05;
  const yTicks = niceStepValues(lo, hi, 4, 6).filter((v) => v >= lo && v <= hi);
  const yLabels = yTicks.map((v) => ({ value: v, label: formatY(v) }));

  const PAD_TOP = Math.ceil(FONT * 1.05) + 2;
  const PAD_BOTTOM = FONT + 14;
  const PAD_RIGHT = 16;
  const widest = Math.max(0, ...yLabels.map((l) => estLabelWidth(l.label, FONT)));
  const PAD_LEFT = Math.ceil(widest) + 14;
  const plotL = PAD_LEFT;
  const plotR = width - PAD_RIGHT;
  const plotT = PAD_TOP;
  const plotB = VB_H - PAD_BOTTOM;
  const spanT = t1 - t0 || DAY_MS;
  const X = (t: number) => plotL + ((t - t0) / spanT) * (plotR - plotL);
  const Y = (v: number) => plotT + (1 - (v - lo) / (hi - lo)) * (plotB - plotT);

  const placed = dated.map((s) => ({
    ...s,
    placed: s.points.map((p): Placed => ({ x: X(p.t), t: p.t, value: p.value })),
  }));

  // X ticks at month starts; a span inside one month has none, so its first day's month stands.
  const starts = monthStarts(t0, t1);
  const xTickTimes = starts.length > 0 ? starts : [t0];
  const xLabelOf = (t: number) => formatMonth(new Date(t).toISOString());
  const widestX = Math.max(...xTickTimes.map((t) => estLabelWidth(xLabelOf(t), FONT)));
  const xTicks = fitXTickValues(capEvenly(xTickTimes, MAX_X_TICKS), widestX, plotL, plotR, width);
  const startAnchored = starts.length === 0;

  const hasZeroLine = lo < 0 && hi > 0;

  return (
    <ResponsiveChartFrame ref={ref} width={width} height={VB_H} atWidth role="img" aria-label={ariaLabel} data-testid="static-series-chart">
      {/* Axis line */}
      <line x1={plotL} y1={plotB} x2={plotR} y2={plotB} stroke="var(--color-border)" strokeWidth={1} />
      {hasZeroLine && (
        <line x1={plotL} y1={Y(0)} x2={plotR} y2={Y(0)} stroke="var(--color-border)" strokeWidth={1} />
      )}
      {yLabels.map(({ value, label }) => (
        <text
          key={value}
          x={plotL - 6}
          y={Y(value) + FONT / 3}
          textAnchor="end"
          fontSize={FONT}
          fontFamily="var(--font-mono)"
          fill="var(--color-text-muted)"
        >
          {label}
        </text>
      ))}
      {xTicks.map((t) => {
        const label = xLabelOf(t);
        const fitted = startAnchored
          ? { x: X(t), textAnchor: "start" as const }
          : fitTickLabel(X(t), label, FONT, 0, width);
        return (
          <text
            key={t}
            x={fitted.x}
            y={fitBaselineY(plotB + FONT + 6, FONT)}
            textAnchor={fitted.textAnchor}
            fontSize={FONT}
            fontFamily="var(--font-mono)"
            fill="var(--color-text-muted)"
          >
            {label}
          </text>
        );
      })}
      {placed.map((s) => (
        <polyline
          key={s.key}
          data-series={s.key}
          points={s.placed.map((p) => `${r2(p.x)},${r2(Y(p.value))}`).join(" ")}
          fill="none"
          stroke={STROKE[s.stroke]}
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeDasharray={s.dashed ? "6 3" : undefined}
        />
      ))}
    </ResponsiveChartFrame>
  );
}
