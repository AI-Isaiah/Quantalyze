"use client";

import { useMemo } from "react";
import { usePayload, useActiveComparator } from "./factsheet-context";
import { useBasisOrCash, useBasisSeriesView } from "./basis-context";
import { ResponsiveChartFrame, useChartWidth } from "@/components/ResponsiveChartFrame";
import { comparatorPartialYear, headlineCoverageNote, isoToMonthDay, PanelWithheldNote } from "./MetricsColumn";
import { COMPARATOR_CALENDARS } from "@/lib/factsheet/align";
import { yearlyFromCumulative } from "@/lib/factsheet/comparator-block";
import { benchmarkWithheldReason } from "@/lib/factsheet/returns-unit";
import { formatFixedSigned } from "@/lib/factsheet/display-sign";
import { MIN_PAIRED_OBSERVATIONS } from "@/lib/factsheet/joint";
import type { CorrelationRow } from "@/lib/factsheet/types";
import { formatDay } from "@/lib/utils";
import { intl, pctSigned, ratio, signed } from "./format";
import { Term } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";
import { estLabelWidth, fitTickLabel } from "@/lib/chart-ticks";

// The width drawn before a chart has measured its own (the server, and the first client render).
const INITIAL_W = 880;

/**
 * Three compact analytical panels sharing a common visual language:
 *
 *   - EndOfYearBarsPanel: horizontal bars, one per calendar year, scaled to
 *     the widest absolute return. Positive teal / negative red. Right-justified
 *     percentage labels alongside the bars.
 *
 *   - QuantileBoxPlotPanel: 5-number summary on the daily-return distribution
 *     drawn as a horizontal box-and-whisker with min/max whiskers, P25-P75 box,
 *     and P50 median line. Mean dot for reference.
 *
 *   - CorrelationStripPanel: ρ vs each available benchmark as a centred
 *     horizontal bar from −1 to +1. The mockup callout reads as a diversification
 *     story when all ρ cluster near zero.
 *
 * All three use real data — no demo badges.
 */

/* -------------------- EOY bars -------------------- */

export function EndOfYearBarsPanel({ fullHistoryWithheld }: { fullHistoryWithheld: boolean }) {
  // Phase 103 (MTM-04, root-cause flip): EoY follows the active basis. Both the
  // strategy per-year (`view.strategyMetrics.yearly` — the bundle's compute() on
  // the MTM series under mark_to_market) and the comparator level series
  // (`vcmp.cumulative`, aligned on the VIEW's own date axis) come from the view,
  // so under MTM the bars ride the MTM strategy and the axis-matched benchmark.
  // Under cash the view returns `payload` by reference (byte-identical).
  const payload = usePayload();
  const view = useBasisSeriesView(payload);
  const basis = useBasisOrCash();
  const { key: cmpKey } = useActiveComparator();
  const vcmp = view.comparators[cmpKey];
  const { ref, width } = useChartWidth(INITIAL_W);
  const hasBench = cmpKey !== "none" && Array.isArray(vcmp.dailyReturns);
  // Phase 169.5 (SFH-M-05, keeps D-54): the year whose comparator bar compounds
  // part of the year only, dated in the subtitle beside the bars.
  const partialYear = hasBench ? comparatorPartialYear(vcmp.through, view.dates, COMPARATOR_CALENDARS[cmpKey]) : null;

  // Strategy per-year compounded — already pre-aggregated in the basis bundle.
  const stratByYear = view.strategyMetrics.yearly;
  // Comparator per-year — the year ratio of the comparator's `cumulative` level on the
  // view's own axis (Phase 283 VROB-03: a calendar-year return is a level, so it compounds
  // every covered value, a move bridged across a missing stored close included; the
  // one-day `dailyReturns` would drop it). Doing it here keeps the comparator picker reactive.
  const benchByYear = useMemo(
    () => (hasBench && Array.isArray(vcmp.cumulative) ? yearlyFromCumulative(vcmp.cumulative, view.dates) : {}),
    [hasBench, vcmp.cumulative, view.dates],
  );

  // Phase 237 FACT-01 (CONTEXT "Follow-ons of the FACT-01 ruling", UI-SPEC 1.6): on a Withheld
  // full-history view the chart prints no per-year figure at all, because the year that holds the
  // break compounds across it and a Withheld row cannot name which year that is (the rail's EOY
  // Returns table withholds the same figures, founder Q2). The gate is decided once, in
  // `FactsheetView`, and arrives as `fullHistoryWithheld`; this chart always shows the full
  // history, a zoom included. It supersedes plan 15 round 3's last-year-only rule (WR-02).
  const rows = useMemo(() => {
    const years = new Set<string>([...Object.keys(stratByYear), ...Object.keys(benchByYear)]);
    return Array.from(years).sort().map(year => ({
      year,
      strat: stratByYear[year] ?? null,
      bench: hasBench ? (benchByYear[year] ?? null) : null,
    }));
  }, [stratByYear, benchByYear, hasBench]);

  const maxAbs = useMemo(() => {
    let m = 0.01;
    for (const r of rows) {
      if (r.strat != null) m = Math.max(m, Math.abs(r.strat));
      if (r.bench != null) m = Math.max(m, Math.abs(r.bench));
    }
    return m;
  }, [rows]);
  if (rows.length === 0) return null;

  // The panel sentence by cause (plan 03's "panel" slot): withheld, recomputing, or null for a
  // failed row, where the page already says the analytics could not be computed and the figure
  // is absent. Computed here, in-panel, the way MetricsColumn's cumulative panel computes its own.
  const withheldNote = fullHistoryWithheld ? headlineCoverageNote(payload.dataQuality, basis, "panel") : null;
  if (fullHistoryWithheld && withheldNote === null) return null;
  if (withheldNote !== null) {
    return (
      <figure className="flex flex-col gap-2">
        <header>
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
            {hasBench ? `End-of-Year Returns vs ${vcmp.shortName}` : "End-of-Year Returns"}
          </h3>
        </header>
        <PanelWithheldNote note={withheldNote} testId="chart-withheld-note" />
      </figure>
    );
  }

  // Wider rows when paired with benchmark — two bars + a thin gap need vertical room.
  const ROW_H = hasBench ? 30 : 22;
  const BAR_H = hasBench ? 11 : 16;
  const PAD = { top: 8, right: 64, bottom: 8, left: 40 };
  const stratValFont = 11;
  const benchValFont = 10;
  // Phase 170.1.3 NARROWCHARTS (G-01, D-02): the value labels are start-anchored beside the bars, so a
  // six-digit compounded year ("+446948.6%") ran past the svg's right edge. The right
  // gutter grows from the widest drawn label, the rule ReturnQuantiles (D-03c) and TimeSeriesChart's
  // padLeft (round 2) already use; the PAD literal stays the minimum, so a label that fits keeps
  // it. Anchoring the label inward is not an option here: it would lay it over
  // the bars. The strings are built once so the width estimate and the drawn text cannot differ.
  const stratLabels = rows.map(r => (r.strat != null ? pctSigned(r.strat) : null));
  const benchLabels = rows.map(r => (hasBench && r.bench != null ? pctSigned(r.bench) : null));
  let widest = 0;
  for (const l of stratLabels) if (l != null) widest = Math.max(widest, estLabelWidth(l, stratValFont));
  for (const l of benchLabels) if (l != null) widest = Math.max(widest, estLabelWidth(l, benchValFont));
  const padRight = Math.max(PAD.right, Math.ceil((widest + 6) / 4) * 4);
  const plotW = width - PAD.left - padRight;
  const VB_H = PAD.top + rows.length * ROW_H + PAD.bottom;
  const zeroX = PAD.left + plotW / 2;

  return (
    <figure className="flex flex-col gap-2" style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${VB_H + 60}px` }}>
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
          {hasBench ? `End-of-Year Returns vs ${vcmp.shortName}` : "End-of-Year Returns"}
        </h3>
        <p className="text-micro text-text-muted">
          compounded annual returns · scale ±{(maxAbs * 100).toFixed(0)}%
          {partialYear != null && typeof vcmp.through === "string"
            ? ` · ${vcmp.shortName} ${partialYear} through ${isoToMonthDay(vcmp.through)} only`
            : ""}
        </p>
      </header>
      {hasBench && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-micro" data-testid="eoy-legend">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-block w-2.5 h-2.5" style={{ background: "var(--color-accent)" }} />
            <span className="text-text-2">{view.strategyName}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-block w-2.5 h-2.5" style={{ background: "var(--color-text-muted)" }} />
            <span className="text-text-2">{vcmp.name}</span>
          </span>
        </div>
      )}
      <ResponsiveChartFrame
        ref={ref}
        width={width}
        height={VB_H}
        atWidth
        role="img"
        aria-label={hasBench ? `End-of-year returns by calendar year, strategy vs ${vcmp.shortName}` : "End-of-year returns by calendar year"}
      >
        {/* Center axis */}
        <line x1={zeroX} y1={PAD.top - 4} x2={zeroX} y2={VB_H - PAD.bottom} stroke="var(--color-text)" strokeWidth={1} />
        {rows.map((r, i) => {
          const cy = PAD.top + i * ROW_H + ROW_H / 2;
          // Year label
          return (
            <g key={r.year}>
              <text
                x={PAD.left - 8}
                y={cy + 4}
                textAnchor="end"
                fontSize={11}
                fontFamily="var(--font-mono)"
                fill="var(--color-text-2)"
              >
                {r.year}
              </text>
              {r.strat != null && (() => {
                const halfW = (Math.abs(r.strat) / maxAbs) * (plotW / 2);
                const isPos = r.strat >= 0;
                const x = isPos ? zeroX : zeroX - halfW;
                const sy = hasBench ? cy - BAR_H - 1 : cy - BAR_H / 2;
                return (
                  <rect
                    x={x}
                    y={sy}
                    width={halfW}
                    height={BAR_H}
                    fill="var(--color-accent)"
                    fillOpacity={0.9}
                  />
                );
              })()}
              {hasBench && r.bench != null && (() => {
                const halfW = (Math.abs(r.bench) / maxAbs) * (plotW / 2);
                const isPos = r.bench >= 0;
                const x = isPos ? zeroX : zeroX - halfW;
                return (
                  <rect
                    x={x}
                    y={cy + 1}
                    width={halfW}
                    height={BAR_H}
                    fill="var(--color-text-muted)"
                    fillOpacity={0.7}
                  />
                );
              })()}
              {/* Right-edge labels: strategy value (accent), benchmark delta if present */}
              {r.strat != null && (
                <text
                  x={width - padRight + 6}
                  y={hasBench ? cy - 2 : cy + 4}
                  textAnchor="start"
                  fontSize={stratValFont}
                  fontFamily="var(--font-mono)"
                  fill="var(--color-text-primary)"
                >
                  {stratLabels[i]}
                </text>
              )}
              {hasBench && r.bench != null && (
                <text
                  x={width - padRight + 6}
                  y={cy + 11}
                  textAnchor="start"
                  fontSize={benchValFont}
                  fontFamily="var(--font-mono)"
                  fill="var(--color-text-muted)"
                >
                  {benchLabels[i]}
                </text>
              )}
            </g>
          );
        })}
      </ResponsiveChartFrame>
    </figure>
  );
}

/* -------------------- Quantile box plot -------------------- */

export function QuantileBoxPlotPanel() {
  // Phase 103 (MTM-04): the daily-return quantile box is a pure function of the
  // strategy's own daily series → follows the active basis (cash === payload).
  const view = useBasisSeriesView(usePayload());
  const { ref, width } = useChartWidth(INITIAL_W);
  const q = view.quantiles;
  // Phase 164.6.6.3.3 (D-10, UI-SPEC §5): a view with no usable daily returns has no
  // quantiles (NaN, or null after a JSON round trip). Drawing the box from them would
  // paint a chart of invented values, so the header stays and the body says so.
  const hasQuantiles = [q.p05, q.p25, q.p50, q.p75, q.p95, q.min, q.max, q.mean].every(Number.isFinite);
  if (!hasQuantiles) {
    return (
      <figure className="flex flex-col gap-2">
        <header>
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
            Daily-Return Quantile Box
          </h3>
          <p className="text-micro text-text-muted">This view has no usable daily returns to summarise.</p>
        </header>
        <div className="grid grid-cols-5 gap-3 text-micro tabular-nums font-mono mt-1">
          <Kpi label="P5" term="percentile" value="—" tone="muted" />
          <Kpi label="P25" term="percentile" value="—" tone="muted" />
          <Kpi label="Median" value="—" tone="accent" />
          <Kpi label="P75" term="percentile" value="—" tone="muted" />
          <Kpi label="P95" term="percentile" value="—" tone="muted" />
        </div>
      </figure>
    );
  }
  // Use min/max as the visible range; clamp at twice the P95-P05 IQR-ish so
  // a 50% tail-event day doesn't push the box into a tiny sliver.
  const span = Math.max(Math.abs(q.p95 - q.p05), 0.005);
  const lo = Math.max(q.min, q.p05 - span * 1.5);
  const hi = Math.min(q.max, q.p95 + span * 1.5);
  const VB_H = 130;
  const PAD = { top: 30, right: 30, bottom: 26, left: 30 };
  const plotW = width - PAD.left - PAD.right;
  const cy = PAD.top + (VB_H - PAD.top - PAD.bottom) / 2;
  const X = (v: number) => PAD.left + ((v - lo) / (hi - lo || 1)) * plotW;
  const boxTop = cy - 22;
  const boxBot = cy + 22;
  const whiskerTop = cy - 14;
  const whiskerBot = cy + 14;
  // Phase 170.1.3 (D-02, D-03a): each reference label is built once and the same string is
  // measured and drawn, so a label on the range end anchors inward instead of being cut
  // ("P95 +1.0%" lost its last glyphs at 390 px). A label that fits keeps "middle".
  const p05Text = `P5 ${pctSigned(q.p05)}`;
  const p95Text = `P95 ${pctSigned(q.p95)}`;
  // Two labels that would touch are set outwards from their lines instead of centred on them.
  const apart = X(q.p95) - X(q.p05) >= (estLabelWidth(p05Text, 10) + estLabelWidth(p95Text, 10)) / 2 + 8;
  const p05Label = fitTickLabel(X(q.p05), p05Text, 10, 0, width, apart ? "middle" : "end");
  const p95Label = fitTickLabel(X(q.p95), p95Text, 10, 0, width, apart ? "middle" : "start");
  // The whiskers stop where the drawn range does, so a tail day further out is named in words.
  const lowClipped = q.min < lo;
  const highClipped = q.max > hi;
  const worstBest = `worst day ${pctSigned(q.min)} · best day ${pctSigned(q.max)}`;
  // The zero tick gives way to an end tick it would touch.
  const zeroFits = Math.min(X(0) - X(lo), X(hi) - X(0)) >= (estLabelWidth(pctSigned(lo), 10) + 24) / 2 + 8;
  const ticks: { value: number; label: string }[] = [
    { value: lo, label: pctSigned(lo) },
    ...(lo < 0 && hi > 0 && zeroFits ? [{ value: 0, label: "0%" }] : []),
    { value: hi, label: pctSigned(hi) },
  ];

  return (
    <figure className="flex flex-col gap-2" style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${VB_H + 60}px` }}>
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
          Daily-Return Quantile Box
        </h3>
        <p className="text-micro text-text-muted">
          {lowClipped || highClipped
            ? `box P25–P75 with the median line · circle = mean · whiskers cut short to keep the box readable: ${worstBest}`
            : `box P25–P75 with the median line · circle = mean · whiskers reach the ${worstBest}`}
        </p>
      </header>
      <ResponsiveChartFrame
        ref={ref}
        width={width}
        height={VB_H}
        atWidth
        role="img"
        aria-label="Quantile box plot for the strategy's daily return distribution"
      >
        {/* Centre line */}
        <line x1={PAD.left} y1={cy} x2={PAD.left + plotW} y2={cy} stroke="var(--color-text-muted)" strokeOpacity={0.3} strokeWidth={1} />
        {/* Whiskers from clamped min/max into the box */}
        <line x1={X(lo)} y1={cy} x2={X(q.p25)} y2={cy} stroke="var(--color-text-2)" strokeWidth={1.2} />
        <line x1={X(q.p75)} y1={cy} x2={X(hi)} y2={cy} stroke="var(--color-text-2)" strokeWidth={1.2} />
        {/* Whisker caps, only at a true minimum or maximum: a whisker cut short has no cap */}
        {!lowClipped && <line data-whisker-cap="min" x1={X(lo)} y1={whiskerTop} x2={X(lo)} y2={whiskerBot} stroke="var(--color-text-2)" strokeWidth={1.2} />}
        {!highClipped && <line data-whisker-cap="max" x1={X(hi)} y1={whiskerTop} x2={X(hi)} y2={whiskerBot} stroke="var(--color-text-2)" strokeWidth={1.2} />}
        {/* P25-P75 box */}
        <rect
          x={X(q.p25)}
          y={boxTop}
          width={Math.max(0, X(q.p75) - X(q.p25))}
          height={boxBot - boxTop}
          fill="var(--color-accent)"
          fillOpacity={0.15}
          stroke="var(--color-accent)"
          strokeWidth={1}
        />
        {/* Median line inside the box */}
        <line
          x1={X(q.p50)}
          y1={boxTop}
          x2={X(q.p50)}
          y2={boxBot}
          stroke="var(--color-accent)"
          strokeWidth={2}
        />
        {/* Mean as a small open circle */}
        <circle cx={X(q.mean)} cy={cy} r={3.5} fill="none" stroke="var(--color-text-primary)" strokeWidth={1.4} />
        {/* P05/P95 dashed reference lines */}
        <line x1={X(q.p05)} y1={cy - 18} x2={X(q.p05)} y2={cy + 18} stroke="var(--color-text-muted)" strokeDasharray="2 2" strokeWidth={1} />
        <line x1={X(q.p95)} y1={cy - 18} x2={X(q.p95)} y2={cy + 18} stroke="var(--color-text-muted)" strokeDasharray="2 2" strokeWidth={1} />
        {/* P05/P95 labels above */}
        <text x={p05Label.x} y={cy - 22} textAnchor={p05Label.textAnchor} fontSize={10} fontFamily="var(--font-mono)" fill="var(--color-text-muted)">
          {p05Text}
        </text>
        <text x={p95Label.x} y={cy - 22} textAnchor={p95Label.textAnchor} fontSize={10} fontFamily="var(--font-mono)" fill="var(--color-text-muted)">
          {p95Text}
        </text>
        {/* Axis ticks */}
        {ticks.map((t, i) => (
          <g key={`xt-${i}`}>
            <line x1={X(t.value)} y1={VB_H - PAD.bottom + 4} x2={X(t.value)} y2={VB_H - PAD.bottom} stroke="var(--color-text-muted)" strokeWidth={1} />
            <text
              x={X(t.value)}
              y={VB_H - PAD.bottom + 16}
              textAnchor="middle"
              fontSize={10}
              fontFamily="var(--font-mono)"
              fill="var(--color-text-muted)"
            >
              {t.label}
            </text>
          </g>
        ))}
      </ResponsiveChartFrame>
      <div className="grid grid-cols-5 gap-3 text-micro tabular-nums font-mono mt-1">
        <Kpi label="P5" term="percentile" value={pctSigned(q.p05)} tone="muted" />
        <Kpi label="P25" term="percentile" value={pctSigned(q.p25)} tone="muted" />
        <Kpi label="Median" value={pctSigned(q.p50)} tone="accent" />
        <Kpi label="P75" term="percentile" value={pctSigned(q.p75)} tone="muted" />
        <Kpi label="P95" term="percentile" value={pctSigned(q.p95)} tone="muted" />
      </div>
    </figure>
  );
}

function Kpi({ label, term, value, tone }: { label: string; term?: TermKey; value: string; tone: "muted" | "accent" }) {
  return (
    <div>
      <p className="text-micro uppercase tracking-[0.18em] text-text-muted">{term ? <Term k={term}>{label}</Term> : label}</p>
      <p
        className="text-small"
        style={{ color: tone === "accent" && value !== "—" ? "var(--color-accent)" : "var(--color-text-primary)", fontWeight: 600 }}
      >
        {value}
      </p>
    </div>
  );
}

/* -------------------- Correlation strip -------------------- */

/** What a strip row rests on (Phase 308): its pair count and its benchmark's last price day. */
function correlationCoverage({ paired, through }: CorrelationRow): string | null {
  if (paired === undefined || through === undefined) return null;
  if (through === null) return "no prices";
  return `${intl(paired)} ${paired === 1 ? "day" : "days"} through ${formatDay(through)}`;
}

export function CorrelationStripPanel() {
  // Phase 103 (MTM-04, correction): correlations FOLLOW the active basis. A
  // correlation is corr(strategy_returns, benchmark_returns) — the benchmark legs
  // are fixed INPUT series, but the STRATEGY leg is the basis-selected dailies, so
  // ρ moves cash→MTM (nothing bypasses the backbone). The per-basis bundle carries
  // correlations now, so this view-read follows MTM with zero panel branching.
  const payload = usePayload();
  const view = useBasisSeriesView(payload);
  const { ref, width } = useChartWidth(INITIAL_W);
  // Phase 164.6.6.2 (D-10, D-17, UI-SPEC A17): for a strategy whose returns are in a
  // native unit the BTC row is withheld (a BTC series measured in BTC is a flat line,
  // the USD-priced one mixes units). It takes the non-finite row form below. ETH,
  // S&P 500, Gold and US 10Y are USD-priced comparisons and stay as measured.
  const unit = payload.returnsUnit ?? null;
  // Phase 169.5 (SFH-M-04): a benchmark whose rho is not a number (BTC unavailable,
  // or fewer than two paired intervals) keeps its row and reads "—" with no bar,
  // as the correlation matrix shows the same cell. Filtering it out made the strip
  // silently one row shorter than the matrix beside it.
  const rows =
    unit === null ? view.correlations : view.correlations.map(r => (r.name === "BTC" ? { name: r.name, rho: NaN } : r));
  if (rows.length === 0) return null;
  const ROW_H = 26;
  // The name gutter fits the longest benchmark name, so the bars get the rest of a phone's width.
  const nameW = Math.max(...rows.map((r) => estLabelWidth(r.name, 11)));
  const PAD = { top: 30, right: 48, bottom: 10, left: Math.ceil(nameW) + 16 };
  const plotW = width - PAD.left - PAD.right;
  const VB_H = PAD.top + rows.length * ROW_H + PAD.bottom;
  const zeroX = PAD.left + plotW / 2;
  const X = (rho: number) => PAD.left + ((rho + 1) / 2) * plotW;
  const ticks = plotW < 180 ? [-1, 0, 1] : [-1, -0.5, 0, 0.5, 1];

  return (
    <figure className="flex flex-col gap-2" style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${VB_H + 60}px` }}>
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
          Cross-Asset Correlation
        </h3>
        <p className="text-micro text-text-muted">
          Pearson ρ on aligned daily returns · ρ near 0 implies diversification benefit
          {unit !== null && `. BTC row not measurable: ${benchmarkWithheldReason(unit, payload.convertedFrom)}.`}
        </p>
      </header>
      <ResponsiveChartFrame
        ref={ref}
        width={width}
        height={VB_H}
        atWidth
        role="img"
        aria-label="Cross-asset correlations between strategy and major benchmarks"
      >
        {/* Top tick band */}
        {ticks.map((t, i) => (
          <g key={`tk-${i}`}>
            <line
              x1={X(t)}
              y1={PAD.top - 6}
              x2={X(t)}
              y2={VB_H - PAD.bottom}
              stroke="var(--color-border)"
              strokeDasharray={t === 0 ? "3 2" : "2 3"}
              strokeWidth={1}
            />
            <text
              x={X(t)}
              y={PAD.top - 10}
              textAnchor="middle"
              fontSize={10}
              fontFamily="var(--font-mono)"
              fill="var(--color-text-muted)"
            >
              {formatFixedSigned(t, { dp: 1 })}
            </text>
          </g>
        ))}
        {/* Each correlation as a centre-zero bar */}
        {rows.map((r, i) => {
          const cy = PAD.top + i * ROW_H + ROW_H / 2;
          const hasRho = Number.isFinite(r.rho);
          const halfW = hasRho ? (Math.abs(r.rho) / 1) * (plotW / 2) : 0;
          const isPos = r.rho >= 0;
          const x = isPos ? zeroX : zeroX - halfW;
          const fill = Math.abs(r.rho) > 0.2 ? "var(--color-accent)" : "var(--color-text-muted)";
          return (
            <g key={r.name}>
              <text
                x={PAD.left - 8}
                y={cy + 4}
                textAnchor="end"
                fontSize={11}
                fontFamily="var(--font-sans)"
                fill="var(--color-text-2)"
              >
                {r.name}
              </text>
              {hasRho && <rect x={x} y={cy - 9} width={halfW} height={18} fill={fill} fillOpacity={0.85} />}
              <text
                x={PAD.left + plotW + 6}
                y={cy + 4}
                textAnchor="start"
                fontSize={11}
                fontFamily="var(--font-mono)"
                fill="var(--color-text-primary)"
              >
                {signed(r.rho)}
              </text>
            </g>
          );
        })}
      </ResponsiveChartFrame>
      {/* Phase 308: each row's days and last price day, under the bars. */}
      <dl className="factsheet-v2-print-grid grid grid-cols-[auto_1fr] gap-x-3 font-mono text-micro tabular-nums text-text-muted">
        {rows.map((r) => {
          const coverage = correlationCoverage(r);
          return coverage === null ? null : (
            <div key={r.name} className="contents">
              <dt>{r.name}</dt>
              <dd>{coverage}</dd>
            </div>
          );
        })}
      </dl>
      <p className="text-caption text-text-muted">
        ρ measured over the strategy&apos;s own intervals, using only those each benchmark has every close for.
        {` Below ${MIN_PAIRED_OBSERVATIONS} such days ρ reads "—".`}
      </p>
    </figure>
  );
}

/* -------------------- Correlations matrix -------------------- */

/**
 * Full pairwise correlation heatmap across the strategy + all benchmarks.
 * Mockup-faithful diagonal-symmetric square. Background tinted by ρ
 * magnitude (teal positive / red negative); diagonal cells render as accent
 * filled with 1.00 in white text. Numeric labels stay inside every cell so
 * the matrix doubles as a small data table.
 */
export function CorrelationsMatrixPanel() {
  // Phase 103 (MTM-04, correction): FOLLOWS the active basis (see
  // CorrelationStripPanel) — the strategy row/column regresses the basis-selected
  // dailies, so the view-merge makes it follow MTM.
  const payload = usePayload();
  const view = useBasisSeriesView(payload);
  const { ref, width } = useChartWidth(INITIAL_W);
  const { labels, matrix } = view.correlationMatrix;
  if (labels.length === 0) return null;
  // Phase 164.6.6.2 (D-10, D-17, UI-SPEC A18): for a strategy whose returns are in a
  // native unit ONLY the strategy x BTC pair (row 0 is the strategy) is withheld. It
  // takes the cell's existing non-finite form: "—", untoned. Every other pair, the
  // strategy x ETH/SPX/Gold/IEF cells included, is measured as before.
  const unit = payload.returnsUnit ?? null;
  const btcCol = unit === null ? -1 : labels.indexOf("BTC", 1);
  const isStrategyBtcPair = (i: number, j: number) =>
    btcCol > 0 && ((i === 0 && j === btcCol) || (i === btcCol && j === 0));

  const N = labels.length;
  // Every row and column is drawn at every width: the cells share the panel's width and stop
  // shrinking at 52 px, where a "-0.12" and the column names still fit; below that the region scrolls.
  const LABEL_W = Math.ceil(Math.max(...labels.map((l) => estLabelWidth(l, 11)))) + 12;
  const MIN_W = LABEL_W + N * 52 + 6;
  const W = Math.max(width, MIN_W);
  const CELL_W = (W - LABEL_W - 6) / N;
  const CELL_H = 36;
  const HEADER_H = 28;
  const H = HEADER_H + N * CELL_H + 6;

  return (
    <figure
      className="flex flex-col gap-2"
      style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${H + 60}px` }}
    >
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
          Returns Correlations
        </h3>
        <p className="text-micro text-text-muted">
          Pearson ρ on aligned daily returns · diagonal = 1.00 · pairwise off-diagonal ·{" "}
          {`"—" below ${MIN_PAIRED_OBSERVATIONS} days in common`}
        </p>
      </header>
      {/* Focusable labeled scroll region (ResponsiveTable idiom): a scrollable
          box whose only child is a non-focusable SVG fails axe
          scrollable-region-focusable (serious) once it actually overflows —
          the same class CI run 28609918423 caught on the daily calendar. */}
      <div
        className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        role="region"
        aria-label="Correlation matrix: chart scrolls horizontally. Swipe or use arrow keys to see more columns."
        tabIndex={0}
      >
        <ResponsiveChartFrame
          ref={ref}
          width={W}
          height={H}
          atWidth
          role="img"
          aria-label="Pairwise correlation matrix of strategy and benchmarks"
          style={{ minWidth: MIN_W }}
          shapeRendering="crispEdges"
        >
          {/* Column headers */}
          {labels.map((lbl, j) => (
            <text
              key={`ch-${j}`}
              x={LABEL_W + j * CELL_W + CELL_W / 2}
              y={HEADER_H - 8}
              textAnchor="middle"
              fontSize={11}
              fontFamily="var(--font-mono)"
              fill="var(--color-text-2)"
            >
              {/* Cut to its column; the row label beside the grid names it in full. */}
              {estLabelWidth(lbl, 11) <= CELL_W - 4 ? lbl : `${lbl.slice(0, Math.floor((CELL_W - 4) / estLabelWidth("0", 11)) - 1)}…`}
            </text>
          ))}
          {/* Header underline */}
          <line x1={LABEL_W} x2={W - 6} y1={HEADER_H - 2} y2={HEADER_H - 2} stroke="var(--color-text)" strokeWidth={1} />
          {/* Row labels + cells */}
          {labels.map((rowLbl, i) => (
            <g key={`r-${i}`}>
              <text
                x={LABEL_W - 8}
                y={HEADER_H + i * CELL_H + CELL_H / 2 + 4}
                textAnchor="end"
                fontSize={11}
                fontFamily="var(--font-mono)"
                fill="var(--color-text-2)"
              >
                {rowLbl}
              </text>
              {matrix[i].map((cell, j) => {
                const rho = isStrategyBtcPair(i, j) ? NaN : cell;
                const x = LABEL_W + j * CELL_W;
                const y = HEADER_H + i * CELL_H;
                const isDiag = i === j;
                const tint = matrixTint(rho, isDiag);
                return (
                  <g key={`c-${i}-${j}`}>
                    <rect
                      x={x + 1}
                      y={y + 1}
                      width={CELL_W - 2}
                      height={CELL_H - 2}
                      fill={tint.bg}
                      stroke="var(--color-border)"
                      strokeWidth={0.5}
                    />
                    <text
                      x={x + CELL_W / 2}
                      y={y + CELL_H / 2 + 4}
                      textAnchor="middle"
                      fontSize={12}
                      fontFamily="var(--font-mono)"
                      fill={tint.fg}
                      fontWeight={isDiag ? 600 : 500}
                    >
                      {ratio(rho)}
                    </text>
                  </g>
                );
              })}
            </g>
          ))}
        </ResponsiveChartFrame>
      </div>
      {unit !== null && btcCol > 0 && (
        <p className="text-micro text-text-muted">
          Strategy × BTC not measurable: {benchmarkWithheldReason(unit, payload.convertedFrom)}.
        </p>
      )}
    </figure>
  );
}

function matrixTint(rho: number, isDiag: boolean): { bg: string; fg: string } {
  if (isDiag) return { bg: "var(--color-accent)", fg: "#FFFFFF" };
  if (!Number.isFinite(rho)) return { bg: "var(--color-surface-subtle, #FBFCFD)", fg: "var(--color-text-muted)" };
  // Tint magnitude scales |ρ|. Strong correlations (|ρ| > 0.5) darken the bg
  // so high-correlation cells stand out at a glance.
  const a = Math.min(1, Math.abs(rho) * 1.2);
  // White text only where the tint is dark enough for it; on a lighter one the ink reads better.
  const fg = a > 0.85 ? "#FFFFFF" : "var(--color-text-primary)";
  if (rho >= 0) {
    const bg = tintOf("var(--color-accent)", a);
    return { bg, fg };
  }
  const bg = tintOf("var(--color-negative)", a);
  return { bg, fg };
}

/** `color` at strength `a` on white, through the palette tokens, so the colorblind palette applies. */
function tintOf(color: string, a: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(a * 100)}%, #FFFFFF)`;
}
