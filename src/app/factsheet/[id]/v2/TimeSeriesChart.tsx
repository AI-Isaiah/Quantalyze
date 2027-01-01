"use client";

import { memo, useContext, useDeferredValue, useMemo, useRef, useState, useCallback, useEffect } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { usePayload, useXRange, useActiveComparator, useRegimes } from "./factsheet-context";
import { leverageApplies, useAppliedLeverage, useBasisOrCash, useBasisSeriesView, useRangeGesture } from "./basis-context";
import { resolveSeries, resolveUnitSwitchChart, type ChartConfig, type ChartValueFormat, type ResolvedSeries } from "./chart-configs";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { unitTag } from "@/lib/factsheet/returns-unit";
import type { ComparatorBlock } from "@/lib/factsheet/types";
import {
  composeUnitSwitchSentence,
  unitSwitchBaseOnlyFigcaption,
  unitSwitchFigcaption,
  unitSwitchMastheadLine,
} from "@/lib/factsheet/unit-segments";
import { sourceTier, sourceWords } from "@/lib/design-tokens/trust-tier";
import { EXPORT_W, chartPngFile, chartSvgFile, composeChartImage, type ChartImageText } from "./chart-export";
import { trackFactsheetEvent } from "./factsheet-analytics";
import { ResponsiveChartFrame, useChartWidth } from "@/components/ResponsiveChartFrame";
import { estLabelWidth, fitTickLabel, niceStepValues, pow10, thinDateTicks, tickTolerance } from "@/lib/chart-ticks";
import { drawdownTone, formatFixedSigned, signTone } from "@/lib/factsheet/display-sign";
import {
  marksStartCaption,
  marksStartInRange,
  marksStartLabelRendered,
  marksStartSentenceOne,
  marksTrailingNote,
  MARKS_LABEL_TRACKING_EM,
  parseMarksStart,
  placeMarksStartLabel,
} from "@/lib/nav-marks-start";
import { formatIsoDate } from "../trade-fetch-lines";
import { MONTH_ABBR, formatDay } from "@/lib/utils";
import { isZoomWheel } from "./wheel-zoom";
import { ChartHintContext } from "./chart-hint";
import { PanelWithheldNote } from "./MetricsColumn";

// The width drawn before the chart has measured its own (the server, and the first client render).
const INITIAL_W = 880;
// `left` is the minimum gutter: it grows from the widest y tick label (see `padLeft`).
const PAD = { top: 20, right: 30, bottom: 24, left: 50 };
const MIN_VISIBLE = 5;
/**
 * 169.1 review MD-01 (review-fix D): a wheel zoom has no gesture end, so the
 * windowed-view hold it takes is released once the wheel has been idle this long.
 */
export const WHEEL_SETTLE_MS = 150;

/** Binary search: exact ordinal index of `target` in ascending ISO-date
 *  `dates`, or -1 if absent. ISO YYYY-MM-DD strings sort lexicographically =
 *  chronologically, so plain string compare is correct. (FS-01 boundary lookup) */
function indexOfDate(dates: readonly string[], target: string): number {
  let lo = 0;
  let hi = dates.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const d = dates[mid];
    if (d === target) return mid;
    if (d < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** First index whose date sorts strictly AFTER `target` (insertion point past
 *  it). Gap days are absent from `dates` (FS-02 / CONTEXT D4), so a gap collapses
 *  to a zero-width seam at the first present index following the hole's end. */
function firstIndexAfter(dates: readonly string[], target: string): number {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Generic comparator-reactive time series chart. Replaces the single-purpose
 * CumulativeChart from slice 1. Driven by a `ChartConfig` describing which
 * strategy/comparator series feed it, what numeric format the values use,
 * and whether log/linear toggle + warmup band apply.
 *
 * Each instance subscribes to the FactsheetProvider — picker swaps trigger a
 * re-resolution of the comparator series, the rest of the chart re-renders
 * automatically.
 */
/**
 * Memoized: identity-stable `config` (from constant CHART_CONFIGS) + reference-
 * stable context values mean React.memo's default shallow check is correct here.
 * Cuts re-renders during pan/zoom on charts that don't depend on the changed
 * comparator slice.
 */
export const TimeSeriesChart = memo(TimeSeriesChartInner);

function TimeSeriesChartInner({ config }: { config: ChartConfig }) {
  // Phase 196 (D-04): in the document layout the page states the interactions once and this
  // chart points at that element instead of carrying its own sr-only copy. Absent (the full
  // layout) it renders exactly as before.
  const sharedHintId = useContext(ChartHintContext);
  // Phase 103 (MTM-04): every series/dates/marker/worst-10/comparator read goes
  // through the active-basis view — under mark_to_market with a bundle it is the
  // MTM merge ({...payload, ...seriesByBasis.mark_to_market}); under cash or an
  // absent bundle it is the original payload by reference (byte-identical render).
  const payload = usePayload();
  const view = useBasisSeriesView(payload);
  // D-08: the active basis, for the cash-drawn gate of the start-of-marks note.
  const basis = useBasisOrCash();
  const { xRange, setXRange, resetXRange } = useXRange();
  const regimes = useRegimes();
  // The comparator KEY is picker state (frozen context); the comparator BLOCK
  // must come from the VIEW so the MTM axis and the comparator arrays share ONE
  // coherent date axis (Pitfall-1). Under cash view.comparators === cash top-level.
  const { key: activeCmpKey } = useActiveComparator();
  // Phase 283: a config that pins its comparator (Rolling correlation with BTC) reads that block
  // whatever the picker holds; every later use of the key and the block follows the pin.
  const cmpKey = config.pinComparator ?? activeCmpKey;
  const cmp = view.comparators[cmpKey];

  const { ref: widthRef, width, withWidth } = useChartWidth(INITIAL_W);

  const [scale, setScale] = useState<"log" | "linear">(config.defaultScale);
  const [muted, setMuted] = useState<Set<number>>(() => new Set());
  const [crossIdx, setCrossIdx] = useState<number | null>(null);
  // When the user taps on touch the crosshair "pins" — stays visible after
  // pointerup so they can read the value without keeping a finger on the
  // chart. pointerleave clears unpinned crosshairs only.
  const [pinned, setPinned] = useState(false);
  // Tap-detection bookkeeping: if pointer never moved beyond TAP_SLOP and the
  // gesture lasted < TAP_MS, treat as a tap rather than a drag.
  const tapInfoRef = useRef<{ x: number; y: number; t: number; type: string } | null>(null);
  const movedRef = useRef(false);
  // useDeferredValue: mousemove fires 60+/sec and re-renders the heavy tooltip
  // structure. Deferring it lets React prioritize the crosshair line update
  // (cheap) over the per-series value strings (expensive on series with 1000+
  // points) so dragging feels smooth even on slower machines.
  const deferredCrossIdx = useDeferredValue(crossIdx);
  // Y-axis pull/zoom: when the user drags in the left axis gutter (or pinches),
  // override the auto-fit yDomain. Cleared on double-click reset.
  const [yOverride, setYOverride] = useState<[number, number] | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const frameRef = useCallback(
    (el: SVGSVGElement | null) => {
      svgRef.current = el;
      return widthRef(el);
    },
    [widthRef],
  );
  const panRef = useRef<{ startX: number; startRange: readonly [number, number] } | null>(null);
  // y-drag mode: anchor the cursor's data value and scale the domain around it
  // as the user drags up/down. dy in pixels → multiplicative scale factor.
  const yDragRef = useRef<{ startY: number; startDomain: [number, number]; anchor: number } | null>(null);
  // x-drag mode: vertical drag in the bottom X-axis gutter scales the x-range
  // around the cursor's index anchor. Drag UP compresses the span (zoom in);
  // drag DOWN expands it (zoom out). Symmetric to the Y-gutter pull.
  const xDragRef = useRef<{ startY: number; startRange: readonly [number, number]; anchor: number } | null>(null);

  // 169.1 review MD-01 (review-fix D): a pan, an x-pull or a wheel burst holds the
  // KPI strip and the rail on the range it started on, so they derive once when it
  // ends instead of once per event (~292 ms per derive at 3000 observations). The
  // chart itself keeps following the live xRange. `holdingRef` records that THIS
  // chart took the hold: the hold is shared, so a chart that never took it must
  // not release another component's hold when it unmounts.
  const { begin: beginGesture, end: endGesture } = useRangeGesture();
  const holdingRef = useRef(false);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdRange = useCallback(
    (startRange: readonly [number, number]) => {
      // A drag that starts inside a wheel burst takes over that burst's hold.
      if (wheelTimerRef.current != null) {
        clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
      if (holdingRef.current) return;
      holdingRef.current = true;
      beginGesture(startRange);
    },
    [beginGesture],
  );
  const releaseRange = useCallback(() => {
    if (wheelTimerRef.current != null) {
      clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
    if (!holdingRef.current) return;
    holdingRef.current = false;
    endGesture();
  }, [endGesture]);
  useEffect(() => releaseRange, [releaseRange]);

  // Phase 256 (UI-SPEC A, plan 07): a switched strategy's two native segments. The native
  // segments are drawn ONLY while the cash series is the one on screen: a mark-to-market or
  // smoothed bundle drawn is a series the unit-switch derive never wrote (it writes no
  // metrics_json_by_basis, so today this guard is for a future basis), and the same
  // three-state rule the start-of-marks note applies. Null renders today's single series.
  const unitSwitchChart = useMemo(() => {
    if (!config.unitSwitch) return null;
    const nonCashDrawn =
      (basis === "mark_to_market" && payload.seriesByBasis?.mark_to_market != null) ||
      (basis === "smoothed_mtm" && payload.seriesByBasis?.smoothed_mtm != null);
    if (nonCashDrawn) return null;
    return resolveUnitSwitchChart(config, view, cmp, xRange);
  }, [config, view, cmp, xRange, basis, payload.seriesByBasis]);

  // The second to fourth rows of text at the top of the plot ("recorded equity from" at +24, the unit
  // codes at +37 and +50) have their own room: the curves are drawn below it and the chart is taller by
  // it, so a label is never printed across a line. The first row (+11) fits in the scale's own margin.
  // The room follows the record, not the visible window, so panning does not change the height.
  const labelRoom = unitSwitchChart
    ? 56
    : config.marksStart && payload.marksSince != null
      ? 30
      : 0;
  const height = (config.height ?? 280) + labelRoom;
  const plotH = height - PAD.top - PAD.bottom;
  const curveTop = PAD.top + labelRoom;
  const curveH = plotH - labelRoom;

  // Rebase-on-zoom requires xStart so resolveSeries can divide by series[xStart].
  const series = useMemo<ResolvedSeries[]>(
    () => unitSwitchChart?.series ?? resolveSeries(config, view, cmp, xRange[0]),
    [unitSwitchChart, config, view, cmp, xRange],
  );

  // Regime segmentation from the comparator's rolling Sharpe sign. Bull when
  // positive, bear when negative. Cheap walk through the array. Empty unless
  // the regimes toggle is on AND a comparator is active AND its rolling
  // Sharpe series exists. Recomputed only when those inputs change.
  const regimeSegments = useMemo<{ start: number; end: number; bull: boolean }[]>(() => {
    if (!regimes || cmpKey === "none" || !cmp.rollingSharpe) return [];
    const segs: { start: number; end: number; bull: boolean }[] = [];
    let curStart = -1;
    let curBull: boolean | null = null;
    // Phase 169.5 (SFH-M-06): the last index with a rolling Sharpe. The final
    // segment ends there, never at the series end, so a comparator whose prices
    // stop before the strategy's (null past `through`) leaves the tail unshaded
    // instead of painting its last regime over dates it has no price for.
    // Interior nulls (a weekday comparator's weekends, a dropped close) are still
    // bridged: breaking there would shatter SPX shading into weekday islands.
    let lastNonNull = -1;
    for (let i = 0; i < cmp.rollingSharpe.length; i++) {
      const v = cmp.rollingSharpe[i];
      if (v == null || !Number.isFinite(v)) continue;
      lastNonNull = i;
      const bull = v > 0;
      if (curBull == null) {
        curStart = i;
        curBull = bull;
      } else if (bull !== curBull) {
        segs.push({ start: curStart, end: i - 1, bull: curBull });
        curStart = i;
        curBull = bull;
      }
    }
    if (curBull != null && curStart !== -1) {
      segs.push({ start: curStart, end: lastNonNull, bull: curBull });
    }
    return segs;
  }, [regimes, cmpKey, cmp.rollingSharpe]);

  // Y domain auto-fits to the currently visible x-range so zoom-in reveals
  // sub-window detail instead of staying squished against the full-range axes.
  // When the user has dragged the Y-axis gutter, yOverride takes precedence
  // until reset.
  const yDomain = useMemo<[number, number]>(() => {
    if (yOverride) return yOverride;
    let lo = Infinity;
    let hi = -Infinity;
    const useLog = config.scalable && scale === "log";
    const [s0, s1] = xRange;
    series.forEach((s, idx) => {
      if (muted.has(idx)) return;
      for (let i = s0; i <= s1; i++) {
        const v = s.values[i];
        if (v == null || !Number.isFinite(v)) continue;
        if (useLog && v <= 0) continue;
        const tv = useLog ? Math.log(v) : v;
        if (tv < lo) lo = tv;
        if (tv > hi) hi = tv;
      }
    });
    if (config.baseline != null) {
      const b = useLog && config.baseline > 0 ? Math.log(config.baseline) : config.baseline;
      if (!useLog || config.baseline > 0) {
        if (b < lo) lo = b;
        if (b > hi) hi = b;
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo === hi) {
      lo = 0;
      hi = 1;
    }
    const pad = (hi - lo) * 0.06;
    return [lo - pad, hi + pad];
  }, [series, muted, scale, config.baseline, config.scalable, xRange, yOverride]);

  const yTicks = useMemo(
    () => makeYTicks(yDomain, config.scalable && scale === "log", config.valueFormat, config.baseline),
    [yDomain, scale, config.scalable, config.valueFormat, config.baseline],
  );
  // Left gutter (Phase 170.1.3 WR-02): the widest y tick label plus its 6-unit gap, rounded up to a
  // 4-unit ladder, as ReturnQuantiles grows its gutter. A label that fits keeps PAD.left, so a chart
  // whose labels were never cut is unchanged; a long one ("+10000.00") ends at the gutter's edge
  // instead of being pushed onto the plot. Deterministic arithmetic, not a DOM read (React #418).
  const padLeft = Math.max(
    PAD.left,
    Math.ceil((Math.max(...yTicks.map((t) => estLabelWidth(t.label, 10))) + 6) / 4) * 4,
  );
  const plotW = width - padLeft - PAD.right;

  const n = view.dates.length;
  const wipedAt = view.wipedOutOn != null ? indexOfDate(view.dates, view.wipedOutOn) : -1;
  // Defensive clamp (T-103-08): the frozen xRange is maintained in cash-index
  // space (context length = cash dates). Under a SHORTER MTM axis the persisted
  // window end can exceed the MTM series bounds for the render BEFORE the
  // basis-change resetXRange effect (FactsheetView) settles — clamp so no chart
  // geometry ever indexes past view.dates, and so the MTM series fills the plot
  // width. A no-op under cash (xRange is already ≤ the cash length).
  //
  // FIX E (IN — the MTM-LONGER-than-cash edge): the clamp only shrinks (Math.min).
  // When the MTM axis is LONGER than the cash-index xRange (rare — MTM usually ≤
  // cash), xEnd stays at the shorter cash-window end (< maxIdx), so this frame
  // renders only the cash-length window and the MTM tail is briefly off-plot until
  // the SAME resetXRange effect settles the basis change (identical one-frame
  // transient to the shorter case). This is intentional and OOB-safe: xStart/xEnd
  // are always in [0, maxIdx] and every series index is computed defensively (paths
  // outside the window clip naturally), so no geometry ever indexes past view.dates
  // regardless of which axis is longer. We deliberately do NOT widen the window here
  // — distinguishing a stale cash-space range from a user zoom is the reset effect's
  // job, not this render-time clamp's.
  const maxIdx = Math.max(0, n - 1);
  const xStart = Math.min(xRange[0], maxIdx);
  const xEnd = Math.min(xRange[1], maxIdx);
  const xSpan = Math.max(1, xEnd - xStart);
  // X maps an index into the visible window onto plot pixels. Indices outside
  // [xStart, xEnd] still get computed (so paths clip naturally) but are off-plot.
  const X = useCallback(
    (i: number) => padLeft + ((i - xStart) / xSpan) * plotW,
    [xStart, xSpan, plotW, padLeft],
  );
  const Y = useCallback(
    (v: number) => {
      const useLog = config.scalable && scale === "log";
      if (useLog && v <= 0) return PAD.top + plotH;
      const tv = useLog ? Math.log(v) : v;
      return curveTop + (1 - (tv - yDomain[0]) / (yDomain[1] - yDomain[0])) * curveH;
    },
    [yDomain, scale, config.scalable, plotH, curveTop, curveH],
  );

  // Warmup band SVG subtree — memoized to avoid rebuilding the <defs><pattern>
  // every pan frame. Hidden once the visible window starts past the warmup boundary.
  const warmupBand = useMemo(() => {
    if (!config.warmup || config.warmup <= 1 || config.warmup >= n) return null;
    const warmupEndIdx = config.warmup - 1;
    if (warmupEndIdx < xStart) return null;
    const xEndPx = Math.min(padLeft + plotW, X(warmupEndIdx));
    const bandW = xEndPx - padLeft;
    if (bandW <= 0) return null;
    // Only inside the band: beside it the words would sit on days that have a value.
    const label = "no value yet";
    const inside = bandW >= estLabelWidth(label, 10) + 8;
    return (
      <g pointerEvents="none">
        <defs>
          <pattern
            id={`warmup-${config.key}`}
            patternUnits="userSpaceOnUse"
            width="6"
            height="6"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-text-muted)" strokeOpacity="0.15" strokeWidth="3" />
          </pattern>
        </defs>
        <rect x={padLeft} y={PAD.top} width={bandW} height={plotH} fill={`url(#warmup-${config.key})`} />
        {inside && (
          <text
            x={xEndPx - 4}
            y={PAD.top + 12}
            textAnchor="end"
            fontSize={10}
            fontFamily="var(--font-mono)"
            fill="var(--color-text-muted)"
          >
            {label}
          </text>
        )}
      </g>
    );
  }, [config.warmup, config.key, n, xStart, padLeft, plotW, plotH, X]);

  // FS-01/FS-02 composite seam overlay — memoized so the <defs><pattern>
  // subtrees don't rebuild every pan frame (warmupBand idiom). One
  // <g pointerEvents="none"> holding the per-key boundary markers
  // (payload.segmentBoundaries) + gap seams (payload.missingSegments), rendered
  // only on the cumulative track (config.segmentMarkers) and only when the
  // optional payload fields are present. Both fields absent → returns null, so
  // single-key / non-composite emits a byte-identical SVG (GUARD-02).
  // Phase 256 (UI-SPEC A states, reverse case): while the native segments are drawn, a headline
  // gap run that starts after the last USD day is NOT a seam here. The native coin line has that
  // day, so a "no data" seam inside it would contradict the line; the masthead unpriced note is
  // the one carrier. A run inside the USD segment draws as today.
  const switchLastDay = unitSwitchChart ? (view.unitSwitch?.lastFromDay ?? null) : null;
  const segmentMarkers = useMemo(() => {
    if (!config.segmentMarkers) return null;
    const boundaries = view.segmentBoundaries ?? [];
    const gaps = (view.chartGaps ?? view.missingSegments ?? []).filter((g) => switchLastDay === null || g.start <= switchLastDay);
    if (boundaries.length === 0 && gaps.length === 0) return null;

    const dates = view.dates;
    const plotRight = padLeft + plotW;
    const plotBottom = PAD.top + plotH;

    // Boundary (FS-01): dashed neutral vertical line + mono seq label at the
    // boundary date's index. Skip if the date is absent or off the visible
    // [xStart, xEnd] window; clamp x to the plot (ddHighlights idiom, pan/zoom safe).
    const boundaryNodes = boundaries.flatMap((b, i) => {
      // L-1: a member's `first_day` can be a guard/NaN day that is ABSENT from
      // the present series → `indexOfDate` misses. Fall back to the first PRESENT
      // day at or after the boundary date (`firstIndexAfter`, the gap-seam idiom)
      // so the seam renders at the key's real first visible day instead of
      // silently vanishing — otherwise the sr-only summary claims a handoff that
      // has no marker.
      const exact = indexOfDate(dates, b.date);
      const idx = exact >= 0 ? exact : firstIndexAfter(dates, b.date);
      if (idx >= dates.length || idx < xStart || idx > xEnd) return [];
      const x = Math.max(padLeft, Math.min(plotRight, X(idx)));
      return [
        <g key={`seg-bound-${i}`} data-idx={idx}>
          <title>{`Key ${b.seq} track begins ${b.date}`}</title>
          <line
            x1={x}
            x2={x}
            y1={PAD.top}
            y2={plotBottom}
            stroke="var(--color-text-muted)"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
          <text
            x={x + 3}
            y={PAD.top + 11}
            textAnchor="start"
            fontSize={10}
            fontFamily="var(--font-mono)"
            fill="var(--color-text-muted)"
          >
            {b.seq}
          </text>
        </g>,
      ];
    });

    // Gap seam (FS-02): gap days are ABSENT from `dates`, so the gap collapses
    // to a zero-width seam at the FIRST present index after the gap's end
    // (firstIndexAfter insertion point) — never a proportional band, never a
    // flat-zero line. Hatched sliver + neutral "{days}d — no data" label.
    // A label that would touch the last one drawn is left out; its hatched sliver stays.
    const labelEnds: number[] = [];
    // A gap that starts after the last day has no day behind it: its seam sits on that last day.
    const seamIndex = (g: { start: string; end: string }) =>
      g.start > dates[dates.length - 1] ? dates.length - 1 : firstIndexAfter(dates, g.end);
    const placeGapLabel = (g: { start: string; end: string; days: number }) => {
      const x = Math.max(padLeft, Math.min(plotRight, X(seamIndex(g))));
      const text = `${g.days}d — no data`;
      const w = estLabelWidth(text, 10);
      const place = fitTickLabel(x, text, 10, padLeft, plotRight);
      const x0 = place.textAnchor === "start" ? x : place.textAnchor === "end" ? x - w : x - w / 2;
      return { ...place, text, x0, x1: x0 + w };
    };
    const gapNodes = gaps.flatMap((g, i) => {
      const seamIdx = seamIndex(g);
      if (seamIdx >= dates.length || seamIdx < xStart || seamIdx > xEnd) return [];
      const x = Math.max(padLeft, Math.min(plotRight, X(seamIdx)));
      // Unique pattern id per config key + segment index avoids <defs> collisions.
      const patternId = `gap-${config.key}-${i}`;
      const sliver = 6;
      const x0 = Math.max(padLeft, x - sliver / 2);
      const w = Math.min(plotRight, x + sliver / 2) - x0;
      const place = placeGapLabel(g);
      const labelled = labelEnds.length === 0 || place.x0 >= labelEnds[labelEnds.length - 1] + 6;
      if (labelled) labelEnds.push(place.x1);
      return [
        <g key={`seg-gap-${i}`}>
          <title>{`No data ${g.start} → ${g.end} (${g.days} days)`}</title>
          <defs>
            <pattern
              id={patternId}
              patternUnits="userSpaceOnUse"
              width="6"
              height="6"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-text-muted)" strokeOpacity="0.15" strokeWidth="3" />
            </pattern>
          </defs>
          <rect x={x0} y={PAD.top} width={Math.max(0, w)} height={plotH} fill={`url(#${patternId})`} />
          {labelled && (
            <text
              x={place.x}
              y={PAD.top + 11}
              textAnchor={place.textAnchor}
              fontSize={10}
              fontFamily="var(--font-mono)"
              fill="var(--color-text-muted)"
            >
              {place.text}
            </text>
          )}
        </g>,
      ];
    });

    if (boundaryNodes.length === 0 && gapNodes.length === 0) return null;
    return (
      <g pointerEvents="none">
        {boundaryNodes}
        {gapNodes}
      </g>
    );
  }, [
    config.segmentMarkers,
    config.key,
    view.segmentBoundaries,
    view.missingSegments,
    view.chartGaps,
    switchLastDay,
    view.dates,
    xStart,
    xEnd,
    padLeft,
    plotW,
    plotH,
    X,
  ]);

  // Phase 256 (UI-SPEC A items 3 to 5): the switch marker and the unit codes. The marker is one
  // solid secondary line at x(S) (the last USD day), drawn only when both segments are in the
  // window; a window wholly on one side gets no marker and a single code at the plot's top-left.
  // The coin code sits right of the marker, and flips left of it, one row down, when it would
  // cross the plot's right edge (the marks-start placement arithmetic, so nothing clips).
  const unitSwitchMark = useMemo(() => {
    const sw = view.unitSwitch;
    if (!unitSwitchChart || !sw) return null;
    const { layout } = unitSwitchChart;
    if (layout.marker) {
      const x = Math.max(padLeft, Math.min(padLeft + plotW, X(layout.idxS)));
      const fitsRight = placeMarksStartLabel(x, sw.toUnit, 10, padLeft, padLeft + plotW)?.textAnchor === "start";
      return {
        kind: "marker" as const,
        x,
        fromX: x - 4,
        toX: fitsRight ? x + 4 : x - 4,
        toAnchor: fitsRight ? ("start" as const) : ("end" as const),
        toY: PAD.top + (fitsRight ? 37 : 50),
      };
    }
    if (layout.singleUnit) return { kind: "single" as const, unit: layout.singleUnit };
    return null;
  }, [unitSwitchChart, view.unitSwitch, padLeft, plotW, X]);

  // Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08 / D-12 / L2: the start-of-marks note
  // (167.2.1.1.1-UI-SPEC.md "Visibility rule" and "Placement and geometry").
  // Shown only on the cumulative track (config.marksStart), only when the chart is
  // drawing the cash-settlement series, and only while `first < start <= last` of
  // the CURRENT zoom window (dates[xStart], dates[xEnd]), so it follows pan, zoom
  // and reset. Null otherwise, so the SVG is byte-identical to today's.
  //
  // The cash-drawn rule mirrors FactsheetView's `onMtm` (three-state): a
  // mark-to-market or smoothed bundle drawn means the chart shows a series that
  // marks do not change (plans 07, 08, 09, 16), so the note would name a step the
  // drawn curve does not contain (ACCTREBUILD OQ-1). The selected basis falling
  // back to cash (its bundle absent) is cash being drawn, so the note shows.
  //
  // The payload field is re-validated here by the one reader, not trusted: the
  // payload crosses a cache and an owner-built path, and a malformed value must
  // draw nothing. Parsed in its own memo, so the reason-only warning for a bad
  // value is not repeated on every pan frame.
  const marksSince = useMemo(
    () => (config.marksStart ? parseMarksStart(payload.marksSince) : null),
    [config.marksStart, payload.marksSince],
  );
  const marksStart = useMemo(() => {
    if (!marksSince) return null;
    const start = marksSince;
    const onMtm =
      (basis === "mark_to_market" && payload.seriesByBasis?.mark_to_market != null) ||
      (basis === "smoothed_mtm" && payload.seriesByBasis?.smoothed_mtm != null);
    if (onMtm) return null;
    const dates = view.dates;
    const first = dates[xStart];
    const last = dates[xEnd];
    if (first == null || last == null) return null;
    if (!marksStartInRange(start, { first, last })) return null;
    // The first drawn index on or after the start day (a start on a day the
    // series skips lands on the next present day, the FS-01 idiom).
    const exact = indexOfDate(dates, start);
    const idx = exact >= 0 ? exact : firstIndexAfter(dates, start);
    const x = Math.max(padLeft, Math.min(padLeft + plotW, X(idx)));
    const date = formatIsoDate(start);
    const rendered = marksStartLabelRendered(date);
    return {
      x,
      date,
      rendered,
      place: placeMarksStartLabel(x, rendered, 10, padLeft, padLeft + plotW),
      // S3: the start is the earliest among several accounts on a composite or an
      // allocator portfolio chart (UI-SPEC "When S3 is shown").
      multiAccount:
        payload.dataQuality?.composite === true ||
        payload.strategyTypes.includes("allocator_portfolio"),
    };
  }, [
    marksSince,
    payload.seriesByBasis,
    payload.dataQuality,
    payload.strategyTypes,
    basis,
    view.dates,
    xStart,
    xEnd,
    padLeft,
    plotW,
    X,
  ]);

  // SFH-2 N1: the marks stopped updating. Says so beside the start note, on the same
  // cumulative cash-settlement chart and under the same basis rule, but NOT gated on
  // the zoom window: the series ends before this day, so a pan must not hide it.
  // Same reader as `marksSince`, so a malformed value draws nothing.
  const marksTrailingDate = useMemo(() => {
    if (!config.marksStart) return null;
    const onMtm =
      (basis === "mark_to_market" && payload.seriesByBasis?.mark_to_market != null) ||
      (basis === "smoothed_mtm" && payload.seriesByBasis?.smoothed_mtm != null);
    if (onMtm) return null;
    const day = parseMarksStart(payload.marksTrailingSince);
    return day ? formatIsoDate(day) : null;
  }, [config.marksStart, basis, payload.seriesByBasis, payload.marksTrailingSince]);

  const yTickTol = useMemo(() => tickTolerance(yTicks.map(t => t.value)), [yTicks]);
  const xTicks = useMemo(
    () => thinDateTicks(makeXTicks(view.dates, xStart, xEnd), X, 10),
    [view.dates, xStart, xEnd, X],
  );

  // The depth labels of the worst-drawdown bands, deepest first: a label that would touch one already
  // placed is left out (its band stays, and the drawdown table names every period).
  const ddLabels = useMemo(() => {
    const placed = new Map<number, { x: number; textAnchor: "start" | "middle" | "end"; text: string }>();
    if (!config.ddHighlights) return placed;
    const taken: [number, number][] = [];
    view.strategyWorst10.forEach((p, i) => {
      if (p.trough < xStart || p.trough > xEnd) return;
      const text = `#${i + 1} ${formatFixedSigned(p.depth, { dp: 1, scale: 100, suffix: "%" })}`;
      const w = estLabelWidth(text, 10);
      const place = fitTickLabel(X(p.trough), text, 10, padLeft, padLeft + plotW);
      const x0 = place.textAnchor === "start" ? place.x : place.textAnchor === "end" ? place.x - w : place.x - w / 2;
      if (taken.some(([a, b]) => x0 < b + 6 && x0 + w > a - 6)) return;
      taken.push([x0, x0 + w]);
      placed.set(i, { ...place, text });
    });
    return placed;
  }, [config.ddHighlights, view.strategyWorst10, xStart, xEnd, X, padLeft, plotW]);

  // Translate a mouse pixel offset into a fractional x-index in the visible window.
  const pixelToIdx = useCallback(
    (clientX: number, rect: DOMRect): number | null => {
      const px = ((clientX - rect.left) / rect.width) * width;
      const plotPx = px - padLeft;
      if (plotPx < 0 || plotPx > plotW) return null;
      const t = plotPx / plotW;
      return xStart + t * xSpan;
    },
    [width, padLeft, plotW, xStart, xSpan],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      // Flip movedRef once the gesture exceeds the tap slop. Reading
      // movedRef in onPointerUp distinguishes a tap from a drag.
      if (tapInfoRef.current) {
        const dx = e.clientX - tapInfoRef.current.x;
        const dy = e.clientY - tapInfoRef.current.y;
        if (dx * dx + dy * dy > 64 /* 8px slop */) movedRef.current = true;
      }

      // X-axis pull mode: vertical drag in the bottom gutter scales the x-range
      // around the cursor's index anchor. Drag UP compresses (zoom in); drag
      // DOWN expands (zoom out). Mirrors the Y-pull pattern below.
      if (xDragRef.current) {
        const dy = e.clientY - xDragRef.current.startY;
        const dyVb = (dy / rect.height) * height;
        const factor = Math.exp(dyVb * 0.008);
        const [s0, e0] = xDragRef.current.startRange;
        const anchor = xDragRef.current.anchor;
        const leftSpan = anchor - s0;
        const rightSpan = e0 - anchor;
        let s = Math.round(anchor - leftSpan * factor);
        let eN = Math.round(anchor + rightSpan * factor);
        if (s < 0) s = 0;
        if (eN > n - 1) eN = n - 1;
        if (eN - s >= MIN_VISIBLE - 1) setXRange([s, eN]);
        return;
      }

      // Y-axis pull mode: scale the y-domain around the cursor's anchor data value.
      // Drag DOWN expands the domain (zoom out); drag UP compresses (zoom in).
      if (yDragRef.current) {
        const dy = e.clientY - yDragRef.current.startY;
        const dyVb = (dy / rect.height) * height;
        // 1 px ≈ 0.6% scale change. Clamped so an over-drag stays sane.
        const factor = Math.exp(dyVb * 0.006);
        const [lo0, hi0] = yDragRef.current.startDomain;
        const anchor = yDragRef.current.anchor;
        const loDist = anchor - lo0;
        const hiDist = hi0 - anchor;
        const newLo = anchor - loDist * factor;
        const newHi = anchor + hiDist * factor;
        if (Number.isFinite(newLo) && Number.isFinite(newHi) && newHi > newLo) {
          setYOverride([newLo, newHi]);
        }
        return;
      }

      if (panRef.current) {
        const dxPx = e.clientX - panRef.current.startX;
        const dxIdx = -(dxPx / rect.width) * width * (xSpan / plotW);
        const [s0, e0] = panRef.current.startRange;
        let s = Math.round(s0 + dxIdx);
        let eN = Math.round(e0 + dxIdx);
        if (s < 0) {
          eN -= s;
          s = 0;
        }
        if (eN > n - 1) {
          s -= eN - (n - 1);
          eN = n - 1;
        }
        setXRange([s, eN]);
        return;
      }

      const idxF = pixelToIdx(e.clientX, rect);
      if (idxF == null) {
        setCrossIdx(null);
        return;
      }
      const idx = Math.round(idxF);
      setCrossIdx(Math.max(0, Math.min(n - 1, idx)));
    },
    [n, width, plotW, pixelToIdx, setXRange, xSpan, height],
  );

  const onPointerLeave = useCallback(() => {
    // Pinned crosshair survives pointerleave (touch users) — they lift the
    // finger and still want to read the value. Mouse users get the clear.
    if (!pinned) setCrossIdx(null);
  }, [pinned]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.button !== 0) return;
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      // Pixel-to-viewBox-x of the click. If inside the left axis gutter
      // (x < padLeft), enter Y-pull mode instead of X-pan mode.
      const vbX = ((e.clientX - rect.left) / rect.width) * width;
      const vbY = ((e.clientY - rect.top) / rect.height) * height;
      // Record tap-start for the touch tap-to-pin detection in onPointerUp.
      tapInfoRef.current = { x: e.clientX, y: e.clientY, t: Date.now(), type: e.pointerType };
      movedRef.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      if (vbY > PAD.top + plotH) {
        // X-axis gutter: anchor the data index under the cursor (clamped to
        // plot bounds) and stretch the visible range around it on vertical drag.
        const ratio = Math.max(0, Math.min(1, (vbX - padLeft) / plotW));
        holdRange(xRange);
        xDragRef.current = {
          startY: e.clientY,
          startRange: xRange,
          anchor: xStart + ratio * xSpan,
        };
      } else if (vbX < padLeft) {
        // Anchor the data value under the cursor and stretch around it.
        const ratio = 1 - (vbY - curveTop) / curveH;
        const useLog = config.scalable && scale === "log";
        const v = yDomain[0] + ratio * (yDomain[1] - yDomain[0]);
        yDragRef.current = {
          startY: e.clientY,
          startDomain: [yDomain[0], yDomain[1]],
          anchor: useLog ? v : v, // domain is already in log/linear space
        };
      } else {
        holdRange(xRange);
        panRef.current = { startX: e.clientX, startRange: xRange };
      }
    },
    [xRange, yDomain, width, padLeft, plotH, curveTop, curveH, plotW, scale, config.scalable, height, xStart, xSpan, holdRange],
  );

  const onPointerUp = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if (panRef.current || yDragRef.current || xDragRef.current) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      panRef.current = null;
      yDragRef.current = null;
      xDragRef.current = null;
      releaseRange();
    }
    // Tap-to-pin: a touch gesture that never moved beyond TAP_SLOP and lasted
    // < 350ms is a tap, not a drag. Pin the crosshair at the tap point so the
    // value stays visible after the finger lifts. A pinned tap that re-taps
    // within 10px (toggling) clears the pin instead.
    const ti = tapInfoRef.current;
    tapInfoRef.current = null;
    if (!ti || ti.type !== "touch" || movedRef.current) return;
    if (Date.now() - ti.t > 350) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const idxF = pixelToIdx(e.clientX, rect);
    if (idxF == null) {
      // Tap outside the plot — clear any existing pin.
      setPinned(false);
      setCrossIdx(null);
      return;
    }
    const idx = Math.max(0, Math.min(n - 1, Math.round(idxF)));
    // Re-tap near an existing pinned point → un-pin.
    if (pinned && crossIdx != null && Math.abs(idx - crossIdx) < 3) {
      setPinned(false);
      setCrossIdx(null);
    } else {
      setCrossIdx(idx);
      setPinned(true);
    }
  }, [pixelToIdx, n, pinned, crossIdx, releaseRange]);

  // A drag whose capture is lost without a pointer up (the browser took the
  // pointer) stops there too, and releases its hold.
  const onLostPointerCapture = useCallback(() => {
    panRef.current = null;
    yDragRef.current = null;
    xDragRef.current = null;
    releaseRange();
  }, [releaseRange]);

  const onWheel = useCallback(
    (e: ReactWheelEvent<SVGSVGElement>) => {
      // D-01: a plain wheel is a page scroll, not a range change.
      if (!isZoomWheel(e)) return;
      if (e.deltaY === 0) return;
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const idxF = pixelToIdx(e.clientX, rect);
      const anchor = idxF != null ? idxF : (xStart + xEnd) / 2;
      // deltaY > 0 → zoom out, < 0 → zoom in. Step 12% per wheel tick.
      const factor = Math.exp(e.deltaY * 0.0012);
      const leftSpan = anchor - xStart;
      const rightSpan = xEnd - anchor;
      let s = Math.round(anchor - leftSpan * factor);
      let eN = Math.round(anchor + rightSpan * factor);
      if (eN - s < MIN_VISIBLE - 1) {
        const c = Math.round((s + eN) / 2);
        s = Math.max(0, c - Math.floor((MIN_VISIBLE - 1) / 2));
        eN = Math.min(n - 1, s + MIN_VISIBLE - 1);
      }
      if (s < 0) s = 0;
      if (eN > n - 1) eN = n - 1;
      // Hold on the range the burst started on; a later tick of the same burst
      // keeps that hold and only pushes the settle back.
      holdRange(xRange);
      setXRange([s, eN]);
      // Inside a drag the drag's pointer up releases the hold, not the wheel.
      if (panRef.current || xDragRef.current) return;
      wheelTimerRef.current = setTimeout(() => {
        wheelTimerRef.current = null;
        releaseRange();
      }, WHEEL_SETTLE_MS);
    },
    [pixelToIdx, xStart, xEnd, n, setXRange, xRange, holdRange, releaseRange],
  );

  const onDoubleClick = useCallback(() => {
    resetXRange();
    setYOverride(null);
    setPinned(false);
    setCrossIdx(null);
  }, [resetXRange]);

  // Keyboard navigation: arrows pan, +/- zoom around centre, Home resets, Esc
  // also resets. Pressing the chart focuses it so screen reader users get
  // affordances; the role/aria-label on the SVG already carries the title.
  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<SVGSVGElement>) => {
      const pan = (units: number) => {
        const delta = Math.max(1, Math.round((xSpan + 1) * units));
        let s = xStart + delta;
        let eN = xEnd + delta;
        if (s < 0) { eN -= s; s = 0; }
        if (eN > n - 1) { s -= eN - (n - 1); eN = n - 1; }
        setXRange([s, eN]);
      };
      const zoom = (factor: number) => {
        const c = Math.round((xStart + xEnd) / 2);
        const leftSpan = c - xStart;
        const rightSpan = xEnd - c;
        let s = Math.round(c - leftSpan * factor);
        let eN = Math.round(c + rightSpan * factor);
        if (eN - s < MIN_VISIBLE - 1) {
          s = Math.max(0, c - Math.floor((MIN_VISIBLE - 1) / 2));
          eN = Math.min(n - 1, s + MIN_VISIBLE - 1);
        }
        if (s < 0) s = 0;
        if (eN > n - 1) eN = n - 1;
        setXRange([s, eN]);
      };
      switch (e.key) {
        case "ArrowLeft":
          e.preventDefault(); pan(-0.1); break;
        case "ArrowRight":
          e.preventDefault(); pan(0.1); break;
        case "ArrowUp":
        case "+":
        case "=":
          e.preventDefault(); zoom(0.85); break;
        case "ArrowDown":
        case "-":
        case "_":
          e.preventDefault(); zoom(1.15); break;
        case "Home":
        case "0":
        case "Escape":
          e.preventDefault(); resetXRange(); setYOverride(null); break;
      }
    },
    [xStart, xEnd, xSpan, n, setXRange, resetXRange],
  );

  // Wheel listener attached non-passively so a Ctrl/Cmd zoom can cancel the browser's own
  // page zoom (the React onWheel handler is passive in modern React, can't preventDefault).
  // A plain wheel is left alone so the page scrolls over the chart (D-01).
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const handler = (ev: WheelEvent) => { if (isZoomWheel(ev) && ev.cancelable) ev.preventDefault(); };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, []);

  const toggleMute = (idx: number) => {
    setMuted(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  // The strategy's daily bars are drawn by sign, so its key shows both colours.
  const keyOf = (s: ResolvedSeries, seriesIdx: number): { word?: string; color: string }[] =>
    config.kind === "bars" && seriesIdx === 0 ? DAY_KEY : [{ color: s.color }];

  // What a saved image says around the plot. It leaves the page, so it carries what the page says
  // beside the chart: what-if, basis and unit, and the chart's own captions.
  const appliedLeverage = useAppliedLeverage();
  const imageText = (): ChartImageText => {
    const subtitle = config.subtitle ?? subtitleFor(config, cmp.name, !!cmp.cumulative);
    const notes: string[] = [];
    if (leverageApplies(payload, basis, appliedLeverage)) {
      notes.push(`What-if at ${appliedLeverage}× leverage, not the realized track record.`);
    }
    if (basis === "mark_to_market" && payload.seriesByBasis?.mark_to_market != null) notes.push("Basis: mark-to-market.");
    if (basis === "smoothed_mtm" && payload.seriesByBasis?.smoothed_mtm != null) notes.push("Basis: smoothed mark-to-market.");
    // A converted view states its conversion in the masthead sentences below.
    if (payload.returnsUnit && !payload.convertedFrom) notes.push(`Returns measured in ${payload.returnsUnit}.`);
    // Not read from the page: the owner's sentence there names the key and the venue, and a saved image is passed on.
    if ((payload.dataQuality?.degradedMembers?.length ?? 0) > 0)
      notes.push("Part of this track record could not be included: some of its data is excluded.");
    if (svgRef.current) notes.push(...pageNotes(svgRef.current));
    return {
      name: payload.strategyName,
      title: [config.title, subtitle, config.scalable ? `${scale} scale` : ""].filter(Boolean).join(" · "),
      legend: series.flatMap((s, i) =>
        muted.has(i) ? [] : keyOf(s, i).map(({ word, color }) => ({ name: word ? `${s.name}, ${word}` : s.name, color })),
      ),
      notes: [...new Set(notes)],
      source: `${formatDay(view.dates[xStart])} – ${formatDay(view.dates[xEnd])} · ${imageSource(payload)}`,
    };
  };

  // rendering-content-visibility: defer layout/paint when the chart is fully
  // offscreen. The intrinsic size reserves space so scroll anchoring doesn't
  // jump as charts come into view. Total page has 11+ stacked charts, so the
  // win compounds.
  const cvStyle = { contentVisibility: "auto", containIntrinsicSize: `auto ${height + 60}px` } as const;

  // Screen-reader-only operator hint — describes the keyboard interactions
  // available on the focused chart so AT users have parity with mouse users.
  const chartHelpId = `chart-help-${config.key}`;

  // Phase 237 FACT-01 (UI-SPEC 1.6 row 3): a chart handed a withheld note draws its header title
  // and that note and nothing else: no subtitle, no frame, no line, bands, depth labels, crosshair
  // or export. Every hook above has already run, so this early return keeps the hook order.
  if (config.withheldNote) {
    return (
      <figure className="flex flex-col gap-2">
        <header>
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
            {config.title}
          </h3>
        </header>
        <PanelWithheldNote note={config.withheldNote} testId="chart-withheld-note" />
      </figure>
    );
  }

  // Phase 237 FACT-01 (UI-SPEC 1.6 row 4): on a rolling chart at full history on a Withheld view
  // the strategy's value at the LAST index is the figure the Rolling Metrics "Now" cells dash, so
  // the hover reading (the crosshair card and the legend chip) prints a dash there. The strategy
  // is series 0 whenever it resolved; a comparator row, and every earlier index, is unchanged.
  const strategyResolved = config.stratField !== null && view[config.stratField] != null;
  const withheldHoverIdx = config.lastPointWithheld === true && strategyResolved ? n - 1 : -1;

  return (
    <figure className="flex flex-col gap-2" style={cvStyle}>
      {sharedHintId === null && (
        <span id={chartHelpId} className="sr-only">
          Arrow keys pan the timeline. Plus and minus zoom around the center.
          Home or zero resets the view. Hold Control or Command and turn the mouse wheel to zoom toward the cursor; the wheel alone scrolls the page.
          Drag inside the plot to pan; drag the left axis to scale Y; drag the
          bottom axis to scale X.
        </span>
      )}
      <header className="flex items-baseline justify-between gap-3">
        <div>
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
            {config.title}
          </h3>
          <p className="text-[11px] text-text-muted">
            {config.subtitle ?? subtitleFor(config, cmp.name, namesComparator(config, cmp))}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {config.scalable && (
            <div className="flex gap-1" role="group" aria-label="Y-axis scale">
              {(["log", "linear"] as const).map(s => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={scale === s}
                  onClick={() => setScale(s)}
                  className={
                    "px-2 py-0.5 text-[10px] font-mono uppercase tracking-[0.14em] rounded-sm border " +
                    // On paper the active scale still says how to read the axis; the other is only a button.
                    (scale === s
                      ? "bg-accent text-white border-accent"
                      : "factsheet-v2-no-print bg-surface-subtle text-text-2 border-border hover:bg-surface")
                  }
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          <ExportMenu
            config={config}
            svgRef={svgRef}
            series={series}
            dates={view.dates}
            xRange={[xStart, xEnd] as const}
            withWidth={withWidth}
            imageText={imageText}
          />
        </div>
      </header>

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        {series.map((s, i) => (
          <button
            key={`${s.name}-${i}`}
            type="button"
            onClick={() => toggleMute(i)}
            aria-pressed={!muted.has(i)}
            className={
              "inline-flex items-center gap-1.5 cursor-pointer transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-sm " +
              (muted.has(i) ? "opacity-40" : "opacity-100")
            }
            title="Click to toggle series visibility"
          >
            {keyOf(s, i).map(({ color }) => (
              <span key={color} aria-hidden className="inline-block w-2.5 h-0.5" style={{ background: color }} />
            ))}
            <span className="text-text-2">{s.name}</span>
            {deferredCrossIdx != null && (
              <span className="font-mono tabular-nums text-text-primary">
                {i === 0 && deferredCrossIdx === withheldHoverIdx
                  ? "—"
                  : s.unit != null
                    ? nativeGrowthText(s, deferredCrossIdx)
                    : formatValue(s.values[deferredCrossIdx], config.valueFormat)}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Phase 256 (UI-SPEC A, Accessibility): said once, before the plot, for a screen reader. When the
          coin segment holds only its base there are not two lines, and the visible figcaption says so. */}
      {unitSwitchChart && view.unitSwitch && !unitSwitchChart.layout.baseOnly && (
        <p data-testid="unit-switch-sr" className="sr-only">
          {composeUnitSwitchSentence(view.unitSwitch)}. The chart draws two separate lines; the {view.unitSwitch.toUnit} line starts again at 1.00×.
        </p>
      )}

      {/* Phase 313: drawn at its own width (`useChartWidth`), so 10 px text is 10 px at every width. */}
      <ResponsiveChartFrame
        ref={frameRef}
        width={width}
        height={height}
        atWidth
        role="img"
        aria-label={ariaLabel(config, view.strategyName, cmp.name, namesComparator(config, cmp))}
        aria-describedby={sharedHintId ?? `chart-help-${config.key}`}
        tabIndex={0}
        focusable="true"
        className="cursor-crosshair touch-pan-y select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={onLostPointerCapture}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
      >
        {/* Warmup band — striped overlay on the leading N samples where rolling stats are noisy.
            Memoized so the &lt;defs&gt;&lt;pattern&gt; subtree doesn't rebuild every pan frame. */}
        {warmupBand}

        {/* Regime bands — bull (positive comparator rolling-Sharpe) tinted teal,
            bear tinted red. Drawn behind everything else as a low-opacity wash. */}
        {regimeSegments.map((seg, i) => {
          const x0 = Math.max(padLeft, X(seg.start));
          const x1 = Math.min(padLeft + plotW, X(seg.end));
          const w = x1 - x0;
          if (w <= 0) return null;
          return (
            <rect
              key={`regime-${i}`}
              x={x0}
              y={PAD.top}
              width={w}
              height={plotH}
              fill={seg.bull ? "var(--color-positive)" : "var(--color-negative)"}
              fillOpacity={0.05}
              pointerEvents="none"
            />
          );
        })}

        {/* Composite seam overlay (FS-01 per-key boundaries + FS-02 gap seams) —
            inside the plot-clip and the ExportMenu-serialized <svg> so it stays
            pan/zoom-synced and export-safe. Null on single-key / non-cumulative. */}
        {segmentMarkers}

        {/* D-08 start-of-marks note: one solid secondary line, the tracked label on the
            second annotation row (the FS-01 labels own the first) and a <title> that
            carries S1 into an exported SVG. Behind the series, pan/zoom-synced and
            export-safe like segmentMarkers. Null outside the range / on other charts. */}
        {/* Phase 256 (UI-SPEC A4, A5): the switch marker, behind the series and export-safe. One solid
            secondary line at x(S), the switch sentence as its <title> so an exported SVG carries it, and the
            two short unit codes on the third annotation row (the FS-01 labels own the first, the
            marks-start label the second). Never the sentence itself: the coin part is a few percent of
            the plot width, so a sentence would clip. */}
        {unitSwitchMark?.kind === "marker" && view.unitSwitch && (
          <g pointerEvents="none" data-testid="unit-switch-marker">
            <title>{unitSwitchMastheadLine(view.unitSwitch)}</title>
            <line
              x1={unitSwitchMark.x}
              x2={unitSwitchMark.x}
              y1={PAD.top}
              y2={PAD.top + plotH}
              stroke="var(--color-text-secondary)"
              strokeWidth={1}
            />
            <text
              x={unitSwitchMark.fromX}
              y={PAD.top + 37}
              textAnchor="end"
              fontSize={10}
              fontFamily="var(--font-mono)"
              letterSpacing={`${MARKS_LABEL_TRACKING_EM}em`}
              fill="var(--color-text-secondary)"
            >
              {view.unitSwitch.fromUnit}
            </text>
            <text
              x={unitSwitchMark.toX}
              y={unitSwitchMark.toY}
              textAnchor={unitSwitchMark.toAnchor}
              fontSize={10}
              fontFamily="var(--font-mono)"
              letterSpacing={`${MARKS_LABEL_TRACKING_EM}em`}
              fill="var(--color-text-secondary)"
            >
              {view.unitSwitch.toUnit}
            </text>
          </g>
        )}
        {unitSwitchMark?.kind === "single" && (
          <g pointerEvents="none" data-testid="unit-switch-single-code">
            <text
              x={padLeft + 4}
              y={PAD.top + 37}
              textAnchor="start"
              fontSize={10}
              fontFamily="var(--font-mono)"
              letterSpacing={`${MARKS_LABEL_TRACKING_EM}em`}
              fill="var(--color-text-secondary)"
            >
              {unitSwitchMark.unit}
            </text>
          </g>
        )}

        {marksStart && (
          <g pointerEvents="none" data-testid="marks-start-marker">
            <title>{marksStartSentenceOne(marksStart.date)}</title>
            <line
              x1={marksStart.x}
              x2={marksStart.x}
              y1={PAD.top}
              y2={PAD.top + plotH}
              stroke="var(--color-text-secondary)"
              strokeWidth={1}
            />
            {marksStart.place && (
              <text
                x={marksStart.place.x}
                y={PAD.top + 24}
                textAnchor={marksStart.place.textAnchor}
                fontSize={10}
                fontFamily="var(--font-mono)"
                letterSpacing={`${MARKS_LABEL_TRACKING_EM}em`}
                fill="var(--color-text-secondary)"
              >
                {marksStart.rendered}
              </text>
            )}
          </g>
        )}

        {yTicks.map(t => {
          // The "natural zero" line (baseline = 0 for percent/ratio charts,
          // 1 for growth charts) is the breakeven reference and deserves
          // more visual weight than the other gridlines. Drawn as a solid
          // line in the muted text colour rather than the lighter border
          // hue, so the viewer can see at a glance whether the strategy is
          // above or below zero/par without squinting.
          const isBaseline = config.baseline != null && Math.abs(t.value - config.baseline) <= yTickTol;
          return (
            <g key={`y-${t.value}`}>
              <line
                x1={padLeft}
                x2={padLeft + plotW}
                y1={Y(t.value)}
                y2={Y(t.value)}
                stroke={isBaseline ? "var(--color-text-muted)" : "var(--color-border)"}
                strokeDasharray={isBaseline ? undefined : "2 3"}
                strokeOpacity={isBaseline ? 0.6 : 1}
                strokeWidth={isBaseline ? 1.2 : 1}
              />
              <text
                x={padLeft - 6}
                y={Y(t.value) + 3}
                textAnchor="end"
                fontSize={10}
                fontFamily="var(--font-mono)"
                fill="var(--color-text-muted)"
              >
                {t.label}
              </text>
            </g>
          );
        })}

        {xTicks.map(t => (
          <g key={`x-${t.idx}`}>
            <line
              x1={X(t.idx)}
              x2={X(t.idx)}
              y1={PAD.top + plotH}
              y2={PAD.top + plotH + 4}
              stroke="var(--color-text-muted)"
              strokeWidth={1}
            />
            <text
              x={X(t.idx)}
              y={PAD.top + plotH + 16}
              textAnchor="middle"
              fontSize={10}
              fontFamily="var(--font-mono)"
              fill="var(--color-text-muted)"
            >
              {t.label}
            </text>
          </g>
        ))}

        {/* Worst-N drawdown highlight bands — drawn behind the series line. */}
        {config.ddHighlights && view.strategyWorst10.map((p, i) => {
          const label = ddLabels.get(i);
          const x0 = Math.max(padLeft, X(p.start));
          const x1 = Math.min(padLeft + plotW, X(p.recover));
          const w = x1 - x0;
          if (w <= 0) return null;
          return (
            <g key={`dd-${i}`} pointerEvents="none">
              <rect
                x={x0}
                y={PAD.top}
                width={w}
                height={plotH}
                fill="var(--color-negative)"
                opacity={i < 3 ? 0.12 : 0.06}
              />
              {label && (
                <text
                  x={label.x}
                  y={PAD.top + 11}
                  textAnchor={label.textAnchor}
                  fontSize={10}
                  fontFamily="var(--font-mono)"
                  fill={
                    drawdownTone(p.depth, 1, 100) === "negative"
                      ? "var(--color-negative)"
                      : "var(--color-text-muted)"
                  }
                  opacity={0.85}
                >
                  {label.text}
                </text>
              )}
            </g>
          );
        })}

        {/* Strategy-series average reference line — opt-in via cfg.showStratAverage
            (rolling vol/sharpe/sortino). Computed over the visible xRange so the
            "avg" the user reads matches what they're looking at. Suppressed
            when off-axis so it doesn't bleed into the y-axis labels gutter. */}
        {config.showStratAverage && series[0] && (() => {
          const values = series[0].values;
          let sum = 0;
          let count = 0;
          for (let i = xStart; i <= xEnd; i++) {
            const v = values[i];
            if (v != null && Number.isFinite(v)) { sum += v; count++; }
          }
          if (count === 0) return null;
          const avg = sum / count;
          const yAvg = Y(avg);
          if (!Number.isFinite(yAvg) || yAvg < PAD.top || yAvg > PAD.top + plotH) return null;
          return (
            <g pointerEvents="none">
              <line
                x1={padLeft}
                x2={padLeft + plotW}
                y1={yAvg}
                y2={yAvg}
                stroke={series[0].color}
                strokeOpacity={0.55}
                strokeDasharray="4 3"
                strokeWidth={1}
              />
              <text
                // At the left, over the days that have no rolling value yet, so it is not printed on a line.
                x={padLeft + 4}
                y={yAvg - 3}
                fontSize={10}
                fontFamily="var(--font-mono)"
                fill={series[0].color}
                fillOpacity={0.75}
              >
                avg {config.valueFormat === "percent"
                  ? formatFixedSigned(avg, { dp: 1, scale: 100, suffix: "%" })
                  : formatFixedSigned(avg, { dp: 2 })}
              </text>
            </g>
          );
        })()}

        {/* Clip series paths to the plot rect so off-Y-range points don't leak
            outside as visible vertical streaks. */}
        <defs>
          <clipPath id={`plot-clip-${config.key}`}>
            <rect x={padLeft} y={PAD.top} width={plotW} height={plotH} />
          </clipPath>
        </defs>
        <g clipPath={`url(#plot-clip-${config.key})`}>
          {config.kind === "bars"
            ? series.map((s, sIdx) => {
                if (muted.has(sIdx)) return null;
                const baselineY = Y(config.baseline ?? 0);
                // Total slots = visible window count. Bar width = slot width * fill ratio.
                // For overlay series, narrow + center-offset so they don't overlap the primary.
                const slotW = plotW / Math.max(1, xSpan + 1);
                const fillRatio = sIdx === 0 ? 0.85 : 0.55;
                const barW = Math.max(0.6, slotW * fillRatio);
                const opacity = sIdx === 0 ? 1 : 0.55;
                const bars: React.ReactElement[] = [];
                for (let i = xStart; i <= xEnd; i++) {
                  const v = s.values[i];
                  if (v == null || !Number.isFinite(v)) continue;
                  const cx = X(i);
                  const yV = Y(v);
                  const top = Math.min(baselineY, yV);
                  const h = Math.abs(yV - baselineY);
                  if (h < 0.4) continue;
                  // Sign-based color: positive teal, negative red, taken from the figure the
                  // tooltip prints (170.6 D-03, O-3), so a bar that reads 0.0% is muted, not
                  // red or green. Comparator bars stay muted-gray to keep the strategy as the
                  // visual focal point.
                  const tone = sIdx === 0 ? valueTone(v, config.valueFormat) : undefined;
                  const fill = tone === "positive"
                    ? "var(--color-positive)"
                    : tone === "negative"
                      ? "var(--color-negative)"
                      : "var(--color-text-muted)";
                  bars.push(
                    <rect
                      key={`bar-${sIdx}-${i}`}
                      x={cx - barW / 2}
                      y={top}
                      width={barW}
                      height={h}
                      fill={fill}
                      fillOpacity={opacity}
                    />,
                  );
                }
                return <g key={`bars-${sIdx}`}>{bars}</g>;
              })
            : series.map((s, idx) => {
                if (muted.has(idx)) return null;
                const useLog = config.scalable && scale === "log";
                const d = buildPath(s.values, X, Y, useLog, s.bridgeAt, wipedAt);
                if (s.fill && config.baseline != null) {
                  const baselineY = Y(config.baseline);
                  const filled = closePathToBaseline(d, X, baselineY, xStart, xEnd, s.values);
                  return (
                    <g key={`series-${idx}`}>
                      <path d={filled} fill={s.color} fillOpacity={0.18} stroke="none" />
                      <path
                        d={d}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={s.width}
                        strokeOpacity={s.opacity}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    </g>
                  );
                }
                return (
                  <path
                    key={`series-${idx}`}
                    d={d}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={s.width}
                    strokeOpacity={s.opacity}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                );
              })}
        </g>

        {/* D-51: where a leveraged record that lost everything ends. */}
        {config.valueFormat === "growth" && wipedAt >= xStart && wipedAt <= xEnd &&
          series.map((s, idx) => {
            if (muted.has(idx) || s.values[wipedAt] !== 0) return null;
            return (
              <g key={`wiped-${idx}`} pointerEvents="none">
                <title>{`Total loss on ${formatDay(view.dates[wipedAt])}`}</title>
                <circle data-testid="total-loss-mark" cx={X(wipedAt)} cy={Y(0)} r={3.5} fill="var(--color-negative)" />
                {/* The bottom edge is no -100% on a log scale, so the mark says it. The side without the line. */}
                <text
                  {...(X(wipedAt) + 7 + estLabelWidth("-100%", 10) <= padLeft + plotW
                    ? { x: X(wipedAt) + 7, textAnchor: "start" as const }
                    : { x: X(wipedAt) - 7, textAnchor: "end" as const })}
                  y={Y(0) - 5}
                  fontSize={10}
                  fontFamily="var(--font-mono)"
                  fill="var(--color-negative)"
                >
                  -100%
                </text>
              </g>
            );
          })}

        {crossIdx != null && (
          <g pointerEvents="none">
            <line
              x1={X(crossIdx)}
              x2={X(crossIdx)}
              y1={PAD.top}
              y2={PAD.top + plotH}
              stroke="var(--color-text-muted)"
              strokeDasharray="2 2"
              strokeWidth={1}
            />
            {/* Per-series value dots at the crosshair index — visual anchor. */}
            {series.map((s, idx) => {
              if (muted.has(idx)) return null;
              const v = hoverValue(s, crossIdx);
              if (v == null || !Number.isFinite(v)) return null;
              return (
                <circle
                  key={`dot-${idx}`}
                  cx={X(crossIdx)}
                  cy={Y(v)}
                  r={3.5}
                  fill="var(--color-surface, #FFFFFF)"
                  stroke={s.color}
                  strokeWidth={1.6}
                />
              );
            })}
            <CrosshairTooltip
              x={X(crossIdx)}
              plotLeft={padLeft}
              plotRight={padLeft + plotW}
              plotTop={PAD.top}
              date={view.dates[crossIdx]}
              crossIdx={crossIdx}
              series={series}
              muted={muted}
              valueFormat={config.valueFormat}
              withheldRow={crossIdx === withheldHoverIdx ? 0 : null}
            />
          </g>
        )}
      </ResponsiveChartFrame>
      {/* D-08 caption (UI-SPEC "Caption placement"): real HTML text after the SVG, the
          accessible statement. Not a live region: a pan or zoom must not announce it. */}
      {marksStart && (
        <figcaption data-testid="marks-start-note" className="text-caption text-text-secondary">
          {marksStartCaption(marksStart.date, marksStart.multiAccount)}
        </figcaption>
      )}
      {marksTrailingDate && (
        <figcaption
          data-testid="marks-trailing-note"
          className="text-caption text-text-secondary"
        >
          {marksTrailingNote(marksTrailingDate)}
        </figcaption>
      )}
      {/* Phase 256 (UI-SPEC A, Copywriting): the printing statement of the break. Real HTML, so it
          prints; the SVG <title> is only an addition for hover and exported SVGs. */}
      {unitSwitchChart && view.unitSwitch && (
        <figcaption data-testid="unit-switch-note" className="text-caption text-text-secondary">
          {unitSwitchChart.layout.baseOnly
            ? unitSwitchBaseOnlyFigcaption(view.unitSwitch)
            : unitSwitchFigcaption(view.unitSwitch, { comparatorActive: unitSwitchChart.layout.comparatorActive })}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * Per-chart export menu — CSV / SVG / PNG download.
 *
 *   - CSV: visible-window slice across the resolved series, ISO date column +
 *     one column per series with the chart's value format.
 *   - SVG and PNG: the chart redrawn at one width, with its colours, fonts,
 *     name, title, legend, dates and source (chart-export.ts). PNG at 2×.
 *
 * Implemented as a `<details>` popover so it's keyboard-accessible and
 * dismisses on outside-click via native browser behavior.
 */
function ExportMenu({
  config,
  svgRef,
  series,
  dates,
  xRange,
  withWidth,
  imageText,
}: {
  config: ChartConfig;
  svgRef: React.RefObject<SVGSVGElement | null>;
  withWidth: <T>(w: number, take: () => T) => T;
  /** The page text a saved image carries; read at download time, so it names what is drawn then. */
  imageText: () => ChartImageText;
  series: ResolvedSeries[];
  dates: string[];
  xRange: readonly [number, number];
}) {
  const [failed, setFailed] = useState(false);
  const filenameBase = `${config.key}-${dates[xRange[0]]}_to_${dates[xRange[1]]}`;

  const downloadCsv = () => {
    trackFactsheetEvent("factsheet_v2_chart_export", { chart: config.key, format: "csv" });
    const cols = ["date", ...series.map(s => s.name.replace(/,/g, " "))];
    const rows: string[] = [cols.join(",")];
    for (let i = xRange[0]; i <= xRange[1]; i++) {
      const cells = [dates[i] ?? ""];
      for (const s of series) {
        const v = s.values[i];
        cells.push(v == null || !Number.isFinite(v) ? "" : String(v));
      }
      rows.push(cells.join(","));
    }
    triggerDownload(new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" }), `${filenameBase}.csv`);
  };

  /** The picture both image formats save: redrawn at one width, then dressed with its page text. */
  const chartImage = (): SVGSVGElement | null =>
    withWidth(EXPORT_W, () => (svgRef.current ? composeChartImage(svgRef.current, imageText()) : null));

  const downloadImage = async (format: "svg" | "png") => {
    trackFactsheetEvent("factsheet_v2_chart_export", { chart: config.key, format });
    setFailed(false);
    try {
      const image = chartImage();
      if (!image) return;
      const file = await chartSvgFile(image);
      triggerDownload(
        format === "svg"
          ? new Blob([file], { type: "image/svg+xml;charset=utf-8" })
          : await chartPngFile(file, Number(image.getAttribute("width")), Number(image.getAttribute("height"))),
        `${filenameBase}.${format}`,
      );
    } catch (err) {
      console.warn("[factsheet] chart export failed", { chart: config.key, format, err });
      setFailed(true);
    }
  };

  return (
    <details className="factsheet-v2-no-print relative">
      <summary
        className="cursor-pointer list-none px-2 py-0.5 pointer-coarse:px-3 pointer-coarse:py-2 pointer-coarse:min-h-[44px] inline-flex items-center text-[10px] font-mono uppercase tracking-[0.14em] rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface"
        title="Download chart data or image"
      >
        Export
      </summary>
      <div className="absolute right-0 top-full z-10 mt-1 min-w-[120px] bg-surface border border-border rounded-sm shadow-sm">
        <ExportItem onClick={downloadCsv}>CSV</ExportItem>
        <ExportItem onClick={() => void downloadImage("svg")}>SVG</ExportItem>
        <ExportItem onClick={() => void downloadImage("png")}>PNG</ExportItem>
        {failed && (
          <p role="alert" className="max-w-[180px] px-3 py-1.5 text-[11px] text-negative">
            The image could not be made. Try again, or download the CSV.
          </p>
        )}
      </div>
    </details>
  );
}

function ExportItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="block w-full text-left px-3 py-1.5 pointer-coarse:py-3 text-[11px] font-mono text-text-primary hover:bg-surface-subtle"
    >
      {children}
    </button>
  );
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * SVG-native crosshair tooltip. White card with hairline border, date in bold,
 * one line per visible series with its color swatch + name + value.
 *
 * Auto-flips horizontally so the card never overflows the plot's right edge.
 * Pinned vertically near the top of the plot — keeps the cursor's data
 * region unobstructed.
 *
 * Wrapped in React.memo with the default shallow check — `series` is stable
 * across mousemoves (parent memoizes it on comparator/xRange), so only
 * `x` and the deferred `date` change between frames, which is exactly what
 * we want re-rendering.
 */
const CrosshairTooltip = memo(CrosshairTooltipInner);

function CrosshairTooltipInner({
  x,
  plotLeft,
  plotRight,
  plotTop,
  date,
  series,
  muted,
  crossIdx,
  valueFormat,
  withheldRow,
}: {
  x: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  date: string;
  series: ResolvedSeries[];
  muted: Set<number>;
  crossIdx: number;
  valueFormat: ChartValueFormat;
  /** Phase 237 FACT-01: the series row whose value prints a dash (the strategy at the last index of a withheld rolling chart), or null. */
  withheldRow: number | null;
}) {
  // Phase 256 (UI-SPEC A8): a switched strategy's native segments read in the header, not as
  // rows: `{date} · {growth}× in {unit}`, so each reading names its unit. The first drawn segment
  // that is hoverable at this index wins; at x(S) that is the USD point, because the coin base
  // vertex is not hoverable (`hoverFrom`). Every other series is a row, as before.
  let nativeReadout: string | null = null;
  for (let idx = 0; idx < series.length && nativeReadout === null; idx++) {
    const s = series[idx];
    if (s.unit == null || muted.has(idx)) continue;
    const text = nativeGrowthText(s, crossIdx);
    if (text !== "—") nativeReadout = `${text} ${unitTag(s.unit)}`;
  }
  const headerText = nativeReadout === null ? formatDay(date) : `${formatDay(date)} · ${nativeReadout}`;
  const visible = series
    .map((s, idx) => {
      const withheld = idx === withheldRow;
      return {
        name: s.name,
        color: s.color,
        idx,
        withheld,
        native: s.unit != null,
        text: withheld ? "—" : formatValue(s.values[crossIdx], valueFormat),
      };
    })
    .filter(s => !muted.has(s.idx) && !s.native);
  const rowH = 12;
  const headerH = 14;
  const padX = 8;
  const padY = 6;
  // Width: rough estimate from longest series name + value (mono font ≈ 6px/char).
  const maxRowChars = visible.reduce((m, s) => {
    const lbl = `${s.name}  ${s.text}`;
    return Math.max(m, lbl.length);
  }, Math.max(10, headerText.length));
  // Card width must fit inside the plot — on narrow viewports the estimated
  // width can exceed plot width entirely, so cap it before positioning.
  const estimatedW = Math.max(110, maxRowChars * 6 + padX * 2 + 14);
  const w = Math.min(estimatedW, Math.max(80, plotRight - plotLeft - 8));
  const h = headerH + visible.length * rowH + padY * 2 + 2;
  // Default: card to the right of crosshair. Flip if it would overflow the
  // right edge; clamp to left if still oversized after the flip.
  let tx = x + 10;
  if (tx + w > plotRight) tx = x - 10 - w;
  if (tx < plotLeft) tx = plotLeft + 2;
  if (tx + w > plotRight) tx = plotRight - w - 2;
  const ty = plotTop + 4;
  return (
    <g pointerEvents="none">
      <rect
        x={tx}
        y={ty}
        width={w}
        height={h}
        rx={4}
        fill="var(--color-surface, #FFFFFF)"
        stroke="var(--color-border)"
        strokeWidth={1}
        opacity={0.97}
      />
      <text
        x={tx + padX}
        y={ty + padY + 10}
        fontSize={10}
        fontFamily="var(--font-mono)"
        fontWeight={600}
        fill="var(--color-text-primary)"
      >
        {headerText}
      </text>
      {visible.map((s, i) => {
        const cy = ty + padY + headerH + i * rowH + 8;
        return (
          <g key={`tt-${i}-${s.name}`}>
            <rect x={tx + padX} y={cy - 6} width={8} height={2} fill={s.color} />
            <text
              x={tx + padX + 12}
              y={cy}
              fontSize={10}
              fontFamily="var(--font-mono)"
              fill="var(--color-text-2)"
            >
              {truncate(s.name, 18)}
            </text>
            <text
              x={tx + w - padX}
              y={cy}
              fontSize={10}
              fontFamily="var(--font-mono)"
              textAnchor="end"
              fill="var(--color-text-primary)"
              fontWeight={600}
              data-testid={s.withheld ? "crosshair-value-withheld" : undefined}
            >
              {s.text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** The value a hover reads for `s` at `idx`: null before `hoverFrom` (a drawn-only base vertex) or when absent. */
function hoverValue(s: ResolvedSeries, idx: number): number | null | undefined {
  if (s.hoverFrom != null && idx < s.hoverFrom) return null;
  return s.values[idx];
}

/** A native unit-switch segment's growth multiple at `idx`, `1.03×`, or a dash when it has no hoverable point. */
function nativeGrowthText(s: ResolvedSeries, idx: number): string {
  // Through the one display formatter, so the chart's printed figures stay single-sourced.
  return formatFixedSigned(hoverValue(s, idx), { dp: 2, suffix: "×" });
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

const DAY_KEY = [
  { word: "up day", color: "var(--color-positive)" },
  { word: "down day", color: "var(--color-negative)" },
];

/** The sentences the page prints about this chart, for a saved image: the figure's own captions, the
 *  ones marked to travel with a figure (conversion, missing and rebuilt days), and an unpublished state. */
function pageNotes(svg: SVGSVGElement): string[] {
  const page = svg.closest(".factsheet-v2-shell");
  const said = [
    ...(svg.closest("figure")?.querySelectorAll("figcaption") ?? []),
    ...(page?.querySelectorAll("[data-image-note] p, p[data-image-note]") ?? []),
  ].map((el) => el.textContent ?? "");
  return page?.querySelector('[aria-label="Visibility notice"]')
    ? [...said, "Not published on Quantalyze and not reviewed by Quantalyze."]
    : said;
}

/** Where the drawn record comes from, in the words of the masthead's source label. */
function imageSource(payload: FactsheetPayload): string {
  // A scenario blend is computed in the browser and carries no compute date.
  if (payload.computedAt === "") return "Hypothetical scenario";
  if (payload.strategyTypes.includes("allocator_portfolio")) return "Source: connected accounts";
  const tier = sourceTier(payload.trustTier, payload.dataQuality?.composite);
  return tier ? `Source: ${sourceWords(tier)}` : sourceWords(null);
}

/**
 * Phase 315: a scenario's BTC is a curve without daily returns or rolling figures, so a chart names
 * it only when it draws one of its series. Every other comparator has daily returns and is named as before.
 */
function namesComparator(cfg: ChartConfig, cmp: ComparatorBlock): boolean {
  if (!cmp.cumulative) return false;
  return cmp.dailyReturns != null || (cfg.comparatorField != null && cmp[cfg.comparatorField] != null);
}

/**
 * Phase 170.1 (D-11): with no comparator series (`hasCmp` false: the picker is on "None",
 * or the block carries a name but no cumulative series) the subtitle is empty. The `<p>`
 * stays rendered so the header height does not jump when a benchmark is toggled.
 */
function subtitleFor(cfg: ChartConfig, cmpName: string, hasCmp: boolean): string {
  if (!hasCmp) return "";
  if (cfg.comparatorAsPrimary && !cfg.stratField) return `${cmpName} comparator`;
  return cfg.comparatorField ? `vs ${cmpName}` : "";
}

function ariaLabel(cfg: ChartConfig, strategyName: string, cmpName: string, hasCmp: boolean): string {
  if (!hasCmp) return `${cfg.title}: ${strategyName}`;
  if (cfg.key === "cumVsBench") return `${cfg.title}: ${strategyName} divided by ${cmpName}`;
  return `${cfg.title}: ${strategyName} vs ${cmpName}`;
}

/**
 * `bridgeAt` (Phase 169.1, D-38 as narrowed by D-84) is an optional per-index
 * mask, absent by default (every null breaks the line, as before). Where it is
 * true, a null or non-finite value drawn AFTER a finite point does not break the
 * subpath: the next finite value continues it with `L`. Only `resolveSeries` sets
 * it, on the strategy series of a config that opts in (the rolling Sharpe), and
 * only at the days the active day basis excluded. That is why it is never set on
 * a comparator line (Phase 169.5 plan 02 relies on that line breaking past
 * `through`), and why a no-dispersion null (founder D7: no Sharpe exists for that
 * window) is not bridged: its mask entry is false. The leading warm-up stays a gap
 * (nothing is drawn before the first finite value), trailing nulls draw nothing,
 * and a non-positive value under log scale still breaks the line, except on `wipedAt`.
 */
function buildPath(
  values: ReadonlyArray<number | null>,
  X: (i: number) => number,
  Y: (v: number) => number,
  useLog: boolean,
  bridgeAt?: ReadonlyArray<boolean>,
  wipedAt = -1,
): string {
  const parts: string[] = [];
  let prevValid = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v)) {
      if (!bridgeAt?.[i]) prevValid = false;
      continue;
    }
    // D-51: the day of a total loss is drawn down to the bottom edge (`Y` puts 0 there).
    if (useLog && v <= 0 && !(v === 0 && i === wipedAt)) {
      prevValid = false;
      continue;
    }
    const x = X(i);
    const y = Y(v);
    parts.push(`${prevValid ? "L" : "M"} ${x.toFixed(1)} ${y.toFixed(1)}`);
    prevValid = true;
  }
  return parts.join(" ");
}

/**
 * Close an existing line path to a horizontal baseline so the area between
 * the line and the baseline can be filled. Used by the Underwater chart
 * (baseline = 0, line is always ≤ 0).
 */
function closePathToBaseline(
  linePath: string,
  X: (i: number) => number,
  baselineY: number,
  xStart: number,
  xEnd: number,
  values: ReadonlyArray<number | null>,
): string {
  if (!linePath) return "";
  // Find first and last valid x coordinates by walking the values.
  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = xStart; i <= xEnd && i < values.length; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) {
      if (firstIdx === -1) firstIdx = i;
      lastIdx = i;
    }
  }
  if (firstIdx === -1 || lastIdx === -1) return "";
  const xL = X(firstIdx).toFixed(1);
  const xR = X(lastIdx).toFixed(1);
  const yB = baselineY.toFixed(1);
  return `${linePath} L ${xR} ${yB} L ${xL} ${yB} Z`;
}

/**
 * Adaptive Y-axis tick generator. For log-scale charts, tries a richer mantissa
 * set than the default {1,2,5} so narrow log spans (which appear when the user
 * zooms in or pulls Y) still produce enough labels. Falls through to nice-step
 * linear ticks when log produces fewer than 4 candidates — that handles tight
 * windows where no round-log value lands at all.
 *
 * The fallback's tick values are computed in DISPLAY space (eLo..eHi, equity
 * units) but the chart's Y-domain is in log space, so we keep `value` in
 * display space — the Y() projection takes log() on the way in.
 */
function makeYTicks(domain: [number, number], log: boolean, format: ChartValueFormat, baseline?: number) {
  const [lo, hi] = domain;
  if (log) {
    const candidates: number[] = [];
    const eLo = Math.exp(lo);
    const eHi = Math.exp(hi);
    const decadeLo = Math.floor(Math.log10(eLo));
    const decadeHi = Math.ceil(Math.log10(eHi));
    const mantissa = [1, 1.5, 2, 3, 5, 7];
    for (let d = decadeLo; d <= decadeHi; d++) {
      for (const m of mantissa) {
        const v = m * pow10(d);
        if (v >= eLo * 0.95 && v <= eHi * 1.05) candidates.push(v);
      }
    }
    candidates.sort((a, b) => a - b);
    if (candidates.length >= 4) {
      return candidates.slice(0, 10).map(v => ({ value: v, label: formatValue(v, format) }));
    }
    // Too few log ticks — fall through to nice-step linear in display space.
    return niceLinearTicks(eLo, eHi, format, baseline ?? 0);
  }
  return niceLinearTicks(lo, hi, format, baseline ?? 0);
}

/**
 * Compute ~5 nicely-rounded ticks across [lo, hi]. The values come from the
 * engine-independent shared helper so the server and the browser agree; a tick
 * within a millionth of a step of `anchor` (the chart's baseline) is exactly
 * the anchor.
 */
function niceLinearTicks(lo: number, hi: number, format: ChartValueFormat, anchor: number): { value: number; label: string }[] {
  if (!(hi > lo)) return [{ value: lo, label: formatValue(lo, format) }];
  return niceStepValues(lo, hi, 5, 12, anchor).map(value => ({ value, label: formatValue(value, format) }));
}

function makeXTicks(dates: string[], xStart: number, xEnd: number) {
  // Adaptive cadence: year ticks when the visible window spans ≥2 years, else
  // quarter ticks (≥6 months), else month ticks. Avoids tick spam on zoomed-in
  // narrow windows and tick scarcity on wide ones.
  const out: { idx: number; label: string }[] = [];
  const visStart = Math.max(0, xStart);
  const visEnd = Math.min(dates.length - 1, xEnd);
  if (visEnd <= visStart) return out;
  const spanDays = visEnd - visStart;

  if (spanDays >= 2 * 252) {
    let lastYear: string | null = null;
    for (let i = visStart; i <= visEnd; i++) {
      const yr = dates[i].slice(0, 4);
      if (yr !== lastYear) {
        out.push({ idx: i, label: yr });
        lastYear = yr;
      }
    }
  } else if (spanDays >= 0.5 * 252) {
    let lastQ: string | null = null;
    for (let i = visStart; i <= visEnd; i++) {
      const yr = dates[i].slice(0, 4);
      const m = parseInt(dates[i].slice(5, 7), 10);
      const q = `${yr}-Q${Math.floor((m - 1) / 3) + 1}`;
      if (q !== lastQ) {
        const label = q.endsWith("Q1") ? yr : `Q${q.slice(-1)} ${yr.slice(2)}`;
        out.push({ idx: i, label });
        lastQ = q;
      }
    }
  } else {
    let lastM: string | null = null;
    for (let i = visStart; i <= visEnd; i++) {
      const key = dates[i].slice(0, 7);
      if (key !== lastM) {
        const m = parseInt(dates[i].slice(5, 7), 10);
        out.push({ idx: i, label: MONTH_ABBR[m - 1] });
        lastM = key;
      }
    }
  }
  return out;
}

/**
 * What `formatValue` prints for a chart value format: the quantity (a growth multiple prints its
 * return, so 1 is subtracted), the precision and the scale. One mapping, so the text and the
 * bar tone below read the same rounded figure (Phase 170.6 D-02, D-03, D-06).
 */
function printedFigure(v: number, format: ChartValueFormat): { v: number; dp: number; scale: number } {
  if (format === "growth") return { v: v - 1, dp: 1, scale: 100 };
  if (format === "percent") return { v, dp: 1, scale: 100 };
  return { v, dp: 2, scale: 1 };
}

function formatValue(v: number | null | undefined, format: ChartValueFormat): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const f = printedFigure(v, format);
  return formatFixedSigned(f.v, { dp: f.dp, scale: f.scale, suffix: format === "ratio" ? "" : "%", plus: true });
}

/** The sign tone of the figure `formatValue` prints for `v`: a rounded zero has none (D-03). */
function valueTone(v: number, format: ChartValueFormat): "positive" | "negative" | undefined {
  const f = printedFigure(v, format);
  return signTone(f.v, f.dp, f.scale);
}
