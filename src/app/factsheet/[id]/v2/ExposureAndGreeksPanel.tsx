"use client";

import type { ReactNode } from "react";
import { Term } from "@/components/ui/Term";
import { formatUsd } from "@/lib/dollar-validation";
import type { TermKey } from "@/lib/glossary";
import { COMPARATOR_CALENDARS } from "@/lib/factsheet/align";
import { BENCHMARK_ROLLING_WINDOW_DAYS } from "@/lib/min-history";
import { formatRatio, formatSignedPercent } from "@/lib/factsheet/display-sign";
import {
  EXPOSURE_UNVERIFIABLE_VALUE_WHY,
  EXPOSURE_WHY,
  EXPOSURE_WRITE_FAILED_WHY,
  TURNOVER_UNVERIFIABLE_VALUE_WHY,
  TURNOVER_WHY,
  TURNOVER_WRITE_FAILED_WHY,
} from "@/lib/factsheet/panel-series";
import { benchmarkWithheldReason, formatCloseDay, parseIsoDay } from "@/lib/factsheet/returns-unit";
import type {
  ExposureAbsentCause,
  ExposurePoint,
  FactsheetPayload,
  JointMetrics,
  PanelSeriesBlock,
  TurnoverAbsentCause,
  TurnoverPoint,
} from "@/lib/factsheet/types";
import { FULL_HISTORY_NOTE, ScopeNote } from "./AnalyticalPanels";
import {
  BaseLeverageNote,
  useAppliedLeverage,
  useBasisOrCash,
  useBasisSeriesView,
  useWindowedView,
  leverageApplies,
} from "./basis-context";
import { benchmarkJointState, relativeFiguresShown } from "./benchmark-joint-state";
import { usePayload, useActiveComparator } from "./factsheet-context";
import { ROLLING_CORR_CONFIG } from "./chart-configs";
import { intl, pct, ratio } from "./format";
import {
  PanelWithheldNote,
  comparatorPartialThrough,
  headlineCoverageNote,
  isHeadlineWithheld,
  isRangeWithheld,
  useFullHistoryWithheld,
} from "./MetricsColumn";
import { StaticSeriesChart } from "./StaticSeriesChart";
import { TimeSeriesChart } from "./TimeSeriesChart";

/**
 * Phase 283 (UPKP-02, UI-SPEC "Section: Exposure & benchmark greeks") - the body of the "Exposure &
 * benchmark greeks" section inside Advanced.
 *
 * ONE SOURCE (CONTEXT, Phase 194 FIGURETRUTH). The Benchmark greeks table repeats figures the page
 * already prints: Alpha (ann) and Information Ratio sit in the KPI strip, Beta, Correlation and
 * Treynor in the Detailed metrics rail. It derives none of them. It gathers the same hooks both
 * surfaces gather and asks the same two decisions they ask (`benchmarkJointState` for the rail's
 * four states, reasons and annualization note, `relativeFiguresShown` for the strip's show-or-dash),
 * so a figure, a dash and a reason sentence cannot differ between the table and the surface it
 * mirrors.
 *
 * WHICH GATES APPLY. The greeks follow the zoomed range, the basis, the leverage what-if and the
 * unit view exactly as the rail does (so they carry no "Full history" note). The record gate (194
 * D-15) reaches only the annualized joint figures, Alpha, Information Ratio and Treynor, and it
 * reaches them through the joint the selector hands back: this file reads no record verdict of its
 * own. Beta and Correlation are not annualized and take none.
 *
 * NET & GROSS EXPOSURE AND TURNOVER are whole-record figures on position-snapshot dates, drawn by
 * `StaticSeriesChart`. They are not annualized, so the record gate does not touch them, and they do
 * not follow the window (a range shows the "Full history" note, as the heatmaps and Calmar by Year
 * do). The unit views do not move them either: both views' payloads carry the same series. Their
 * states follow one precedence, first match wins (UI-SPEC "Figure Gates"): read failure, absent
 * (a say-why line by cause), gated (exposure only: a viewer without AUM, T-283-16), populated. The
 * per-viewer strip (`withViewerAum`) leaves the absence verdict in place and removes every point, so
 * a gated block holds no number this file could print.
 *
 * ROLLING CORRELATION WITH BTC (plan 283-10) sits between Turnover and the greeks. It is drawn by
 * `TimeSeriesChart` from the BTC block whatever comparator is active (`ROLLING_CORR_CONFIG` pins
 * it), so it follows the zoom, the basis and the unit view like Rolling beta. It is not annualized
 * and takes no record gate. ONE rule decides drawing and the short-history line: W =
 * `BENCHMARK_ROLLING_WINDOW_DAYS`, and the chart draws from W + 1 paired days with at least one
 * finite point (every finite point already carries the per-window floor of
 * `MIN_PAIRED_OBSERVATIONS` paired days, plan 283-05). Otherwise the header and the first-matching
 * say-why line stand in its place.
 */

const CELLS: { label: string; term: TermKey }[] = [
  { label: "Alpha (ann)", term: "alpha" },
  { label: "Beta", term: "beta" },
  { label: "Correlation", term: "correlation" },
  { label: "Information Ratio", term: "information_ratio" },
  { label: "Treynor", term: "treynor" },
];

const NO_COMPARATOR_LINE =
  "No comparator is selected, so no benchmark greeks are shown. Choose BTC or SPX under Compare to.";
const WITHHELD_FALLBACK_LINE = "Benchmark greeks are withheld for this record, as the headline figures above are.";

const DASH = "—";

function GreeksFigure() {
  const payload = usePayload();
  const { block: cmp, key: cmpKey } = useActiveComparator();
  // The rail's own gathering (MetricsColumn): the windowed view, the basis and the Withheld verdict.
  const { view, scope } = useWindowedView(payload);
  const selected = scope.kind === "selected";
  const basis = useBasisOrCash();
  const leverageApplied = leverageApplies(payload, basis, useAppliedLeverage());
  const fullHistoryWithheld = useFullHistoryWithheld();
  const rangeWithheld = selected && isRangeWithheld(payload.dataQuality, basis);
  const wholeRecordWithheld = fullHistoryWithheld && (!selected || rangeWithheld);
  const block = view.comparators[cmpKey];
  const shortName = cmpKey === "none" ? undefined : cmp.shortName;
  const benchThrough =
    cmpKey === "none"
      ? null
      : comparatorPartialThrough(block.through, view.dates[view.dates.length - 1], COMPARATOR_CALENDARS[cmpKey]);

  const state = benchmarkJointState({
    returnsUnit: payload.returnsUnit,
    convertedFrom: payload.convertedFrom,
    cmpKey,
    shortName,
    block,
    wholeRecordWithheld,
    selected,
    figureRecord: payload.figureRecord ?? null,
    benchThrough,
  });

  // The strip's show-or-dash decision, with the strip's own inputs (KpiStrip).
  const relativeShown = relativeFiguresShown({
    basis,
    mtmBundlePresent: payload.seriesByBasis?.mark_to_market != null,
    smoothedBundlePresent: payload.seriesByBasis?.smoothed_mtm != null,
    selected,
    rangeWithheld,
    leverageApplied,
    headlineWithheld: isHeadlineWithheld(payload.dataQuality, basis),
  });

  // The rail's title is "Benchmark - vs {name}"; this figure keeps the suffix and says what it is.
  const title = state ? `Benchmark greeks${state.title.slice("Benchmark".length)}` : "Benchmark greeks";

  const joint: JointMetrics | null = state?.joint ?? null;
  const stripJoint = relativeShown ? joint : null;
  const values: Record<string, string> = {
    "Alpha (ann)": stripJoint ? formatSignedPercent(stripJoint.alpha, 1) : DASH,
    Beta: joint ? ratio(joint.beta) : DASH,
    Correlation: joint ? ratio(joint.corr) : DASH,
    "Information Ratio": stripJoint ? formatRatio(stripJoint.info_ratio, 2) : DASH,
    Treynor: joint ? ratio(joint.treynor) : DASH,
  };

  // A whole-record withhold: the rail dashes the joint and carries no reason line of its own, so a
  // dash must not stand alone here. The page's panel note, or the fixed sentence where there is none.
  const panelNote = wholeRecordWithheld ? headlineCoverageNote(payload.dataQuality, basis, "panel") : null;

  // Phase 308: the span label the rail's Benchmark section prints, under the same condition.
  const spanNote =
    selected || cmpKey === "none" ? null : headlineCoverageNote(payload.dataQuality, basis, "benchmark");

  return (
    <figure data-testid="greeks-figure" className="@container flex flex-col gap-2">
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">{title}</h3>
      </header>
      {state ? (
        <>
          {spanNote ? (
            <p data-testid="greeks-span-note" className="text-micro text-text-muted">
              {spanNote.text}
            </p>
          ) : null}
          {/* One definition list per cell, not one list holding every pair: the census counter reads
              `dl > dt` (scripts/factsheet-census/count.ts), and a pair wrapped in a `div` inside one
              grid list is invisible to it, so the five repeats the census pins would go uncounted. */}
          <div className="grid grid-cols-3 @md:grid-cols-5 gap-3">
            {CELLS.map(({ label, term }) => (
              <dl key={label}>
                <dt className="font-mono text-micro uppercase tracking-[0.18em] text-text-muted">
                  <Term k={term}>{label}</Term>
                </dt>
                <dd className="text-small font-semibold font-mono tabular-nums text-text-primary">{values[label]}</dd>
              </dl>
            ))}
          </div>
          {wholeRecordWithheld && !state.reason ? (
            panelNote ? (
              <PanelWithheldNote note={panelNote} />
            ) : (
              <p data-testid="greeks-reason" className="text-micro text-text-muted">
                {WITHHELD_FALLBACK_LINE}
              </p>
            )
          ) : null}
          {state.reason ? (
            <p data-testid="greeks-reason" className="text-micro text-text-muted">
              {state.reason}
            </p>
          ) : null}
          {state.annualizationNote ? (
            <p data-testid="greeks-annualization-note" className="text-micro text-text-muted">
              {state.annualizationNote}
            </p>
          ) : null}
        </>
      ) : cmpKey === "none" ? (
        <p data-testid="greeks-no-comparator" className="text-micro text-text-muted">
          {NO_COMPARATOR_LINE}
        </p>
      ) : (
        // A comparator is selected but its block holds neither a joint nor a paired-floor verdict
        // (the rail renders no Benchmark section for it either): say so, never "no comparator".
        <p data-testid="greeks-unavailable" className="text-micro text-text-muted">
          {`No benchmark greeks are computed against ${cmp.shortName} for this record.`}
        </p>
      )}
    </figure>
  );
}

const EXPOSURE_GATE_LINE = "Exposure in dollars is shown to allocators and to the strategy's manager.";
const EXPOSURE_READ_ERROR = "Net and gross exposure could not be read. Reload the page to try again.";
const TURNOVER_READ_ERROR = "Turnover could not be read. Reload the page to try again.";
/**
 * Shown whenever the turnover chart is drawn: the denominator is a per-strategy constant, the peak
 * gross exposure in the position snapshots, never the account balance (audit C-0221 / H-0636).
 */
const TURNOVER_DENOMINATOR_NOTE =
  "Approximate: turnover is measured against peak gross exposure, not against the account balance.";

/** The points whose date is a real calendar day, in date order: the only ones a time axis can place. */
function onRealDays<P extends { date: string }>(points: P[]): P[] {
  return points
    .filter((p) => parseIsoDay(p.date) !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * The cause a payload with no `panelSeries` reads as. The server never writes `csv`: no CSV build
 * reads a series, so the client resolves it from the ingest source. A composite is built with
 * `ingestSource: "csv"` but was never uploaded as one file, so it reads as not stored.
 */
function missingCause(payload: FactsheetPayload): "csv" | "not_stored" {
  if (payload.dataQuality?.composite === true) return "not_stored";
  return payload.ingestSource === "csv" ? "csv" : "not_stored";
}

function FigureHeader({
  title,
  subtitle,
  selected,
  children,
}: {
  title: string;
  subtitle: string;
  selected: boolean;
  children?: ReactNode;
}) {
  return (
    <header>
      {selected ? (
        <div className="flex items-baseline gap-2">
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">{title}</h3>
          <ScopeNote text={FULL_HISTORY_NOTE} />
        </div>
      ) : (
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">{title}</h3>
      )}
      <p className="text-micro text-text-muted">{subtitle}</p>
      {children}
    </header>
  );
}

function ReadError({ children }: { children: string }) {
  return (
    <p data-testid="series-read-error" className="text-micro text-warning">
      {children}
    </p>
  );
}

function SayWhy({ testId, children }: { testId: string; children: string }) {
  return (
    <p data-testid={testId} className="text-micro text-text-muted">
      {children}
    </p>
  );
}

function LegendSwatch({ label, dashed, stroke }: { label: string; dashed?: boolean; stroke: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="6" viewBox="0 0 18 6" aria-hidden="true" focusable="false">
        <line x1="0" y1="3" x2="18" y2="3" stroke={stroke} strokeWidth={1.5} strokeDasharray={dashed ? "6 3" : undefined} />
      </svg>
      {label}
    </span>
  );
}

function ExposureFigure() {
  const payload = usePayload();
  const selected = useWindowedView(payload).scope.kind === "selected";
  const writerFailed = payload.dataQuality?.positionMetricsFailed === true;
  const refused = payload.dataQuality?.panelInverseLegUnsupported === true;
  const block: PanelSeriesBlock<ExposurePoint, ExposureAbsentCause> | { state: "gated" } =
    payload.panelSeries?.exposure ?? { state: "absent", cause: missingCause(payload) };
  // Fewer than 2 points on real days cannot be drawn on a time axis: the same absence as the
  // server's own "fewer than 2 valid points".
  const points = block.state === "present" ? onRealDays(block.points) : [];
  const last = points.length >= 2 ? points[points.length - 1] : null;
  const caption = last
    ? `Latest ${formatCloseDay(last.date)}: gross ${formatUsd(last.gross)} · net ${formatUsd(last.net)}.`
    : "";
  const title = "Net & gross exposure";
  return (
    <figure data-testid="exposure-figure" className="flex flex-col gap-2">
      <FigureHeader title={title} subtitle="USD notional, from position snapshots." selected={selected}>
        {last ? (
          <p className="mt-1 flex gap-4 font-mono text-micro uppercase tracking-[0.18em] text-text-muted">
            <LegendSwatch label="Gross" dashed stroke="var(--color-text-secondary)" />
            <LegendSwatch label="Net" stroke="var(--color-accent)" />
          </p>
        ) : null}
      </FigureHeader>
      {block.state === "read_failed" ? (
        <ReadError>{EXPOSURE_READ_ERROR}</ReadError>
      ) : block.state === "absent" ? (
        <SayWhy testId="exposure-say-why">
          {block.cause === "not_stored" && writerFailed
            ? EXPOSURE_WRITE_FAILED_WHY
            : block.cause === "not_stored" && refused
              ? EXPOSURE_UNVERIFIABLE_VALUE_WHY
              : EXPOSURE_WHY[block.cause]}
        </SayWhy>
      ) : block.state === "gated" ? (
        <SayWhy testId="dollar-gate-line">{EXPOSURE_GATE_LINE}</SayWhy>
      ) : !last ? (
        <SayWhy testId="exposure-say-why">{EXPOSURE_WHY.too_few_points}</SayWhy>
      ) : (
        <>
          <StaticSeriesChart
            series={[
              { key: "gross", points: points.map((p) => ({ date: p.date, value: p.gross })), stroke: "secondary", dashed: true },
              { key: "net", points: points.map((p) => ({ date: p.date, value: p.net })), stroke: "accent" },
            ]}
            formatY={formatUsd}
            ariaLabel={`${title}, ${formatCloseDay(points[0].date)} to ${formatCloseDay(last.date)}. ${caption}`}
          />
          <p data-testid="exposure-caption" className="text-micro text-text-muted">
            {caption}
          </p>
        </>
      )}
      <BaseLeverageNote payload={payload} label="Exposure shown at base 1× leverage" />
    </figure>
  );
}

function TurnoverFigure() {
  const payload = usePayload();
  const selected = useWindowedView(payload).scope.kind === "selected";
  const writerFailed = payload.dataQuality?.positionMetricsFailed === true;
  const refused = payload.dataQuality?.panelInverseLegUnsupported === true;
  const block: PanelSeriesBlock<TurnoverPoint, TurnoverAbsentCause> =
    payload.panelSeries?.turnover ?? { state: "absent", cause: missingCause(payload) };
  const points = block.state === "present" ? onRealDays(block.points) : [];
  const last = points.length >= 2 ? points[points.length - 1] : null;
  const caption = last ? `Latest ${formatCloseDay(last.date)}: ${pct(last.value, 1)} of peak gross exposure.` : "";
  const title = "Turnover";
  return (
    <figure data-testid="turnover-figure" className="flex flex-col gap-2">
      <FigureHeader title={title} subtitle="Daily turnover as a percent of peak gross exposure." selected={selected}>
        {last ? <p className="text-caption text-text-muted">{TURNOVER_DENOMINATOR_NOTE}</p> : null}
      </FigureHeader>
      {block.state === "read_failed" ? (
        <ReadError>{TURNOVER_READ_ERROR}</ReadError>
      ) : block.state === "absent" ? (
        <SayWhy testId="turnover-say-why">
          {block.cause === "not_stored" && writerFailed
            ? TURNOVER_WRITE_FAILED_WHY
            : block.cause === "not_stored" && refused
              ? TURNOVER_UNVERIFIABLE_VALUE_WHY
              : TURNOVER_WHY[block.cause]}
        </SayWhy>
      ) : !last ? (
        <SayWhy testId="turnover-say-why">{TURNOVER_WHY.too_few_points}</SayWhy>
      ) : (
        <>
          <StaticSeriesChart
            series={[{ key: "turnover", points: points.map((p) => ({ date: p.date, value: p.value })), stroke: "accent" }]}
            formatY={(v) => pct(v, 1)}
            yFromZero
            ariaLabel={`${title}, ${formatCloseDay(points[0].date)} to ${formatCloseDay(last.date)}. ${caption}`}
          />
          <p data-testid="turnover-caption" className="text-micro text-text-muted">
            {caption}
          </p>
        </>
      )}
      <BaseLeverageNote payload={payload} label="Turnover shown at base 1× leverage" />
    </figure>
  );
}

const CORR_WINDOW = BENCHMARK_ROLLING_WINDOW_DAYS;
const CORR_BTC_UNAVAILABLE = "BTC benchmark prices are unavailable for this record.";
const CORR_NOT_COMPUTED = "Rolling correlation with BTC is not computed for this strategy.";

function CorrelationFigure() {
  const payload = usePayload();
  // The view `TimeSeriesChart` reads its series from, so the ladder and the chart cannot disagree.
  const btc = useBasisSeriesView(payload).comparators.btc;
  const paired = btc.rollingCorrPaired;
  const hasPoint = btc.rollingCorr?.some((v) => v != null && Number.isFinite(v)) ?? false;
  const shortHistory = paired != null && paired < CORR_WINDOW + 1;
  // First match wins (UI-SPEC "Figure 5" ladder): a native-unit record is not paired with BTC at all,
  // so that cause is named before any price or history cause.
  const line =
    payload.returnsUnit != null
      ? `Not paired with BTC: ${benchmarkWithheldReason(payload.returnsUnit, payload.convertedFrom)}.`
      : btc.summary === null
        ? CORR_BTC_UNAVAILABLE
        : shortHistory
          ? `Not enough history for the ${CORR_WINDOW}-day rolling correlation: it needs ${CORR_WINDOW + 1} days paired with BTC, and this record has ${intl(paired)}.`
          : !hasPoint
            ? CORR_NOT_COMPUTED
            : null;
  if (line === null) return <TimeSeriesChart config={ROLLING_CORR_CONFIG} />;
  return (
    <figure data-testid="correlation-figure" className="flex flex-col gap-2">
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">{ROLLING_CORR_CONFIG.title}</h3>
        <p className="text-micro text-text-muted">{ROLLING_CORR_CONFIG.subtitle}</p>
      </header>
      <SayWhy testId="correlation-say-why">{line}</SayWhy>
    </figure>
  );
}

export function ExposureAndGreeksPanel() {
  return (
    <>
      <ExposureFigure />
      <TurnoverFigure />
      <CorrelationFigure />
      <GreeksFigure />
    </>
  );
}
