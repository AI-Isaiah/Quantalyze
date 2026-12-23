"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
// WealthPoint + toWealth() live in the pure @/lib/scenario module (NOT here):
// this widget is "use client", and the server-rendered scenario-share page
// calls toWealth() during render — a function exported from a client module
// throws the RSC "called on the server" boundary error. We import them for this
// widget's own Props + re-export below so client-side importers are unchanged.
import { toWealth, type WealthPoint } from "@/lib/scenario";
import { useTapPin } from "@/hooks/useTapPin";
import { CustomRangePicker } from "../../components/CustomRangePicker";
import { WidgetState } from "../../components/WidgetState";
import { isWidgetStateV2Enabled } from "@/lib/widget-state-flag";
import { endedYear } from "@/lib/ended-year";
import { formatRelativeTime, formatDay, formatDayTime, MONTH_ABBR } from "@/lib/utils";
import { captureToSentry } from "@/lib/sentry-capture";
import { Term } from "@/components/ui/Term";
import { Tooltip } from "@/components/ui/Tooltip";
import { termDefinition, type TermKey } from "@/lib/glossary";
import { estLabelWidth, fitTickLabel, pow10 } from "@/lib/chart-ticks";
import { formatFixedSigned, signTone } from "@/lib/factsheet/display-sign";
import {
  MARKS_LABEL_TRACKING_EM,
  marksStartCaption,
  marksStartInRange,
  marksStartLabelRendered,
  marksStartSentenceOne,
  marksTrailingNote,
  parseMarksStart,
  placeMarksStartLabel,
} from "@/lib/nav-marks-start";
import { formatIsoDate } from "@/app/factsheet/[id]/trade-fetch-lines";
import {
  isMonotonicByDay,
  localMidnightFromIsoString,
  localMidnightToday,
  sortByDayAscending,
  utcEpochFromIsoString,
} from "@/lib/dateday";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import {
  equityChartWidgetDataSchema,
  type EquityChartWidgetData,
} from "../lib/widget-data";

// PR-3+4 silent-failure H1 (audit-2026-05-07): the chart's defensive
// guards previously degraded via `console.warn` only — invisible in
// production. Sites that signal upstream data corruption (non-monotonic
// producer, degenerate base, y-tick walker exhaustion, >50-tick flood,
// CUSTOM-range malformed bounds) must reach Sentry so the team learns
// about a broken data pipeline that still renders a chart. Module-scoped
// dedup Set collapses repeat events from the same site to one per session;
// without the cap a long hover/Tweaks session would saturate the Sentry
// tier.
const sentryEmittedSites = new Set<string>();

// Phase 170.6 (D-03): a figure's colour follows the sign of the value ROUNDED to the
// precision it prints (`signTone`). A rounded zero has no tone, so it takes the primary
// text colour rather than green or red.
function toneColor(tone: "positive" | "negative" | undefined): string {
  if (tone === "positive") return "var(--color-positive)";
  if (tone === "negative") return "var(--color-negative)";
  return "var(--color-text-primary)";
}

/**
 * Phase 170.1.3 NARROWCHARTS (D-01, UI-SPEC C-2): below this width the x tick
 * list is thinned. At or above it the list is the unchanged one, which is what
 * keeps desktop identical (every width at or above it was already drawn this
 * way, because the old 400 px floor forced it).
 */
export const NARROW_TICK_WIDTH_PX = 400;
/** The least horizontal pitch between two x ticks when thinned: a "Oct 20" label plus clear gaps, on the 4 px ladder. */
export const NARROW_TICK_PITCH_PX = 64;

/**
 * Thin an x tick list for a narrow chart: at most
 * `max(2, floor(chartW / NARROW_TICK_PITCH_PX))` ticks, every k-th counted back
 * from the newest so the most recent date keeps its label, `k = ceil(len /
 * maxTicks)`. Returns the input list unchanged at or above
 * NARROW_TICK_WIDTH_PX. Pure: no DOM read, so the server and the browser agree
 * (React #418). Never touches y ticks.
 */
export function thinXTicks<T>(
  ticks: T[],
  width: number,
  pad: { l: number; r: number },
): T[] {
  if (width >= NARROW_TICK_WIDTH_PX) return ticks;
  const chartW = Math.max(1, width - pad.l - pad.r);
  const maxTicks = Math.max(2, Math.floor(chartW / NARROW_TICK_PITCH_PX));
  if (ticks.length <= maxTicks) return ticks;
  const k = Math.ceil(ticks.length / maxTicks);
  const kept: T[] = [];
  for (let i = ticks.length - 1; i >= 0; i -= k) kept.push(ticks[i]);
  return kept.reverse();
}

/** The right-axis gutter the label room allows without growing (UI-SPEC C-3). */
const RIGHT_AXIS_DEFAULT_PAD_PX = 64;
const RIGHT_AXIS_LABEL_ROOM_PX = 60;

/**
 * The right gutter for the y labels: 64 while every label's estimated width
 * fits the 60 px of label room, else `ceil(widest) + 8` rounded up to a
 * multiple of 4. A long label grows the gutter instead of clipping; no label is
 * hidden, truncated, rotated or shrunk.
 */
export function rightAxisPad(labels: string[], fontSize: number): number {
  let widest = 0;
  for (const label of labels) {
    const w = estLabelWidth(label, fontSize);
    if (w > widest) widest = w;
  }
  if (widest <= RIGHT_AXIS_LABEL_ROOM_PX) return RIGHT_AXIS_DEFAULT_PAD_PX;
  return Math.ceil((Math.ceil(widest) + 8) / 4) * 4;
}

// PR-3+4 performance H1 helper: shared by the x-tick month-midEpoch
// resolver and handleMove. Both pre-fix had character-identical binary-
// search loops; collapse into one — JIT inlines, no perf hit. The
// epochs array is assumed sorted ascending (invariant maintained by
// sortedEquityPoints + sliceByPeriod's filter-only semantics).
export function nearestIndex(epochs: number[], target: number): number {
  let lo = 0;
  let hi = epochs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (epochs[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(epochs[lo - 1] - target) < Math.abs(epochs[lo] - target)) {
    return lo - 1;
  }
  return lo;
}

// Phase 48 / CHART-01b — the SINGLE px→index mapping shared by BOTH the desktop
// `handleMove` mouse path AND the touch `pointerToIndex` adapter wired into
// `useTapPin`, so a tap pins exactly what hover reveals (parity is structural,
// not asserted-by-coincidence). `px` is the chart-area-local x (already
// `clientX - rect.left`). The body is a verbatim transcription of the original
// handleMove chain (EquityChart.tsx:1213-1226) — same n===0/n===1 early arms,
// same clamp, same epoch inversion, same O(log n) `nearestIndex`:
//   - n === 0 → null (no selectable index; handleMove's `if (n===0) return`)
//   - n === 1 → 0     (handleMove's `if (n===1) { setHoverIdx(0); return }`)
//   - else    → nearestIndex over the clamped target epoch
// Returning `null` (not a phantom index) for the empty window lets the touch
// adapter feed `useTapPin` a real "off-grid → un-pin" signal.
export interface EpochIndexGeom {
  padL: number;
  chartW: number;
  firstEpochX: number;
  totalMs: number;
  visibleEpochs: number[];
  n: number;
}

export function epochIndexFromPx(px: number, geom: EpochIndexGeom): number | null {
  const { padL, chartW, firstEpochX, totalMs, visibleEpochs, n } = geom;
  if (n === 0) return null;
  if (n === 1) return 0;
  const clampedPx = Math.max(padL, Math.min(padL + chartW, px));
  const targetEpoch = firstEpochX + ((clampedPx - padL) / chartW) * totalMs;
  return nearestIndex(visibleEpochs, targetEpoch);
}

function captureChartIssue(
  site: string,
  message: string,
  extra?: Record<string, unknown>,
): void {
  if (sentryEmittedSites.has(site)) return;
  sentryEmittedSites.add(site);
  captureToSentry(new Error(`[EquityChart] ${site}: ${message}`), {
    tags: { widget: "EquityChart", site },
    extra,
    level: "warning",
  });
}

// ---------------------------------------------------------------------------
// Phase 09.1 Plan 07 / D-10 — SVG EquityChart
//
// Replaces the prior Recharts-based equity-curve widget for the V2 Overview tile.
// Designer source: designer-bundle/project/src/charts.jsx:5-245.
// Preserves the Phase 07 / VOICES-ACCEPTED f7 parallel-prop path:
// `equityDailyPoints` is the canonical data input; the f7 firstPositiveIdx
// anchor is reused verbatim so zero-leading / warm-up / stale states keep
// rendering correctly.
//
// Period toggle: 1M / 3M / 6M / YTD / 1Y / ALL / CUSTOM. Default = "6M"
// per CONTEXT §specifics. Intraday (1D / 1W) toggles are deferred per
// CONTEXT §deferred — no `EQUITY_HOURLY` handling is shipped here.
//
// Holding overlays are normalized client-side to start at 1.0 at the
// CURRENT period start so each line shows percent-from-period-start
// rather than absolute multipliers — this matches the designer's
// per-overlay tooltip arithmetic (`o.series[i] / o.series[0] - 1`).
// ---------------------------------------------------------------------------

export type Period = "1M" | "3M" | "6M" | "YTD" | "1Y" | "ALL" | "CUSTOM";

const DEFAULT_PERIOD: Period = "6M";

// All 7 period tokens, ordered for the toggle button row. Each token MUST
// appear as a quoted string in this source — the per-token grep check in
// Plan 07 acceptance criteria walks the file looking for each literal.
// Re-exported for the EquityChartWidget single-row header (PR4 #1).
export const PERIODS: readonly Period[] = [
  "1M",
  "3M",
  "6M",
  "YTD",
  "1Y",
  "ALL",
  "CUSTOM",
] as const;

export type OverlaySeries = {
  id: string;
  label: string;
  color: string;
  points: DailyPoint[];
  /** Phase 201 plan 34 (U-27): the glossary term this overlay's label is. The legend, a static
   *  label, prints it with Form A. */
  term?: TermKey;
};

export type CustomRange = { start: string; end: string };

// ---------------------------------------------------------------------------
// NEW-C04-04: branded VisibleAligned type
//
// `visibleBenchmarkNormalized`, overlay `series`, and `visibleNormalized`
// are meaningful ONLY because element `i` shares the `visible[i]` date index.
// Nothing at the type level ties their length/ordering to `visible`. A future
// refactor that builds a series from a different window or ordering compiles
// fine and silently reports the wrong day for that series.
//
// Brand them so only the projection memo (which provably re-emits every series
// from the same `visible` slice) can produce them. External code that tries to
// pass a raw `Array<number|null>` where `VisibleAligned<number|null>` is
// expected gets a compile error.
// ---------------------------------------------------------------------------

/** A number array whose element `i` is provably co-indexed with `visible[i]`. */
export type VisibleAligned<T> = T[] & { readonly __visibleAligned: true };

/** Cast a series produced inside the projection memo to the branded type. */
function alignedSeries<T>(arr: T[]): VisibleAligned<T> {
  return arr as unknown as VisibleAligned<T>;
}

// NEW-C04-03: the branded WealthPoint type + toWealth() constructor moved to
// the pure @/lib/scenario module (see the import at the top of this file for
// why — RSC server/client boundary). Re-exported here so the existing
// client-side importers (ScenarioComposer, the EquityChart tests) keep their
// `from "./EquityChart"` import path unchanged.
export { toWealth, type WealthPoint };

type Props = {
  equityDailyPoints: DailyPoint[];
  benchmark?: DailyPoint[];
  overlays?: OverlaySeries[];
  stale?: boolean;
  initialPeriod?: Period;
  /**
   * Phase 10 / 10-04 D-14. Optional scenario projection — rendered as a
   * second SVG path overlay alongside the live baseline using
   * `var(--color-chart-strategy)`.
   *
   * **Caller contract (Pitfall 1 in 10-RESEARCH.md):**
   * `computeScenario().equity_curve` values are cumulative RETURN
   * (e.g. 0.18 = +18%). This chart expects cumulative WEALTH starting
   * at ~1.0. Pass through `toWealth()` before forwarding here — the
   * `WealthPoint` brand ensures mismatched raw RETURN arrays are caught
   * at compile time rather than silently rendering a 0%-baseline overlay.
   *
   * Empty array (length=0) and `null` both hide the toggle and skip
   * the overlay render. Existing call sites that don't pass this prop
   * see zero behavior change.
   */
  scenarioSeries?: WealthPoint[] | null;
  /**
   * PR4 #1 — Controlled-state escape hatch for `EquityChartWidget`'s
   * single-row card header. When `period` is supplied, the chart treats
   * the wrapper as the source of truth and forwards every period change
   * through `onPeriodChange`. When omitted, the chart runs in
   * uncontrolled mode (existing behavior — owns its own `period` state).
   */
  period?: Period;
  onPeriodChange?: (p: Period) => void;
  /** PR4 #1 — Controlled-state companion for the CUSTOM-range picker. */
  customRange?: CustomRange | null;
  onCustomRangeChange?: (r: CustomRange | null) => void;
  /**
   * PR4 #1 — When the wrapper renders the period toggle + sync stamp in
   * the card header, suppress the chart's internal copy of that row so
   * the two don't both render.
   */
  hideHeader?: boolean;
  /**
   * PR4 #1 — When the wrapper renders inline legend chips in the card
   * header, suppress the chart's internal legend strip below the header
   * row so the layout collapses to a single header line.
   */
  hideLegend?: boolean;
  /**
   * ADVERSARIAL-EQ-6 — most recent successful API key sync timestamp.
   * When `stale=true`, displayed inside the stale-dimmer overlay as
   * "Last updated 2h ago" so the allocator knows how stale the data
   * actually is. Null/undefined falls back to the previous "Data may
   * be stale" copy (so older call sites that don't yet plumb this
   * through don't regress). ISO-8601 string.
   */
  lastSyncAt?: string | null;
  /**
   * Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08: the first day recorded equity
   * begins for the keys the drawn curve includes (`YYYY-MM-DD`, already through
   * `parseMarksStart`). When it falls inside the period-sliced visible range
   * (`first < start <= last`) the chart draws the UI-SPEC's note: a solid
   * secondary line, the tracked label where it fits, and a caption paragraph.
   * ONLY the My Allocation Equity curve widget passes it, so this chart's
   * caption is always the multi-account one (S3 included). Absent or `null`:
   * nothing is drawn and every other mount is unchanged.
   */
  marksStart?: string | null;
  /**
   * SFH-2 N1: the first day AFTER the last recorded mark among the drawn keys,
   * when marks have stopped updating (`YYYY-MM-DD`, already through
   * `parseMarksStart`). Draws "Marks paused from {date}" under the chart. Not
   * range-gated: the curve ends before this day. Absent or `null`: nothing.
   */
  marksTrailingSince?: string | null;
  /**
   * Phase 285 / react-hooks 7.1 `purity`: the clock reading the two relative-time
   * labels (the header sync stamp and the stale overlay's "Last updated") are
   * computed from. The widget wrapper feeds its minute tick once that has
   * resolved. Absent (the Scenario tab, standalone mounts) or `null` (the
   * wrapper's SSR-parity placeholder): the chart falls back to the time it
   * mounted at, read once in a lazy state initialiser and never in render.
   */
  nowMs?: number | null;
};

/**
 * Phase 10 / 10-04. Independent visibility state for the scenario overlay
 * vs the live baseline. Default "both" so the comparison is the
 * first-render story; switching to "live" hides the overlay (back to the
 * existing baseline-only rendering); "scenario" de-emphasizes the live
 * baseline so the projection reads as the primary line.
 */
type VisibilityMode = "live" | "scenario" | "both";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

// Exported for `EquityChartWidget` — the wrapper needs the same f7-anchored
// first-positive date for the CustomRangePicker's `min` bound (PR4 #1).
//
// pr189-followup M8 (silent-failure-hunter MED/8) — hoist the malformed-
// date breadcrumb into parseISO itself. Pre-followup, only sliceByPeriod's
// filter callback warned; the same parseISO call is reachable from the
// benchmark builder, overlay key-lookup, custom-range bounds, tick
// midpoint search, tooltip date format, and the CustomRangePicker min.
// Any of those silently dropping a date due to a malformed input would
// stay below the engineer's radar. One module-scoped dedup Set keeps the
// warning bounded (one warn per offending input string per session).
const parseISOWarnedRef = new Set<string>();
export function parseISO(s: string): number {
  // YYYY-MM-DD → epoch ms (UTC midnight) via the shared dateday primitive
  // (B12). `utcEpochFromIsoString` is the canonical lenient data-plane parse —
  // byte-identical to the previous inline body (Date.UTC for finite parts,
  // `new Date(s)` fallback) so the chart trusts its producer exactly as before
  // and never throws. The deduped malformed-input breadcrumb stays here.
  const t = utcEpochFromIsoString(s);
  if (!Number.isFinite(t) && typeof console !== "undefined") {
    if (!parseISOWarnedRef.has(s)) {
      parseISOWarnedRef.add(s);
      console.warn("[EquityChart] parseISO — malformed date input", { input: s });
    }
  }
  return t;
}

// audit-2026-05-07 M-1060 c9 — anchorFromFirstPositive was running three
// times per top-level render for the SAME data: twice in EquityChartWidget
// (the `minDate` + `periodReturn` useMemos) and once in the inner
// EquityChart (`composite`). Each call is an O(n) findIndex + slice + map
// over the full DailyPoint[]. The three call sites all key on the same
// reference-stable `equityDailyPoints` array (the wrapper memoizes it),
// so a WeakMap keyed on the input identity collapses the duplicate passes
// to a single computation while keeping the function's public signature
// (and the existing useMemo deps at each call site) untouched. The cache
// auto-evicts when the input array is GC'd; a fresh array reference (real
// data change) is a natural cache miss and recomputes.
const anchorCache = new WeakMap<DailyPoint[], DailyPoint[]>();

/** Designer's f7 anchor — re-anchor at the first positive value.
 * Exported for `EquityChartWidget`'s picker `min` (PR4 #1). */
export function anchorFromFirstPositive(points: DailyPoint[]): DailyPoint[] {
  const cached = anchorCache.get(points);
  if (cached) return cached;
  const result = computeAnchorFromFirstPositive(points);
  anchorCache.set(points, result);
  return result;
}

function computeAnchorFromFirstPositive(points: DailyPoint[]): DailyPoint[] {
  if (points.length === 0) return [];
  const firstPositiveIdx = points.findIndex((p) => p.value > 0);
  if (firstPositiveIdx < 0) return [];
  const anchored = points.slice(firstPositiveIdx);
  const base = anchored[0].value;
  return anchored.map((p) => ({
    date: p.date,
    value: Number((p.value / base).toFixed(6)),
  }));
}

/** A period's text, on its button and beside its return. "YTD" shows the year of the last point, so it names that year once it is over. */
function periodText(p: Period, points: DailyPoint[]): string {
  return (p === "YTD" && endedYear(points[points.length - 1]?.date)) || p;
}

/**
 * Slice an anchored series down to the visible window for `period`.
 * For CUSTOM, both ends are inclusive. The composite index space is
 * preserved (we filter, not re-anchor) so the f7 anchor stays stable
 * across period switches.
 */
function sliceByPeriod(
  points: DailyPoint[],
  period: Period,
  customRange: CustomRange | null,
): DailyPoint[] {
  if (points.length === 0) return [];
  const lastEpoch = parseISO(points[points.length - 1].date);
  let startEpoch: number;
  let endEpoch = lastEpoch;
  switch (period) {
    case "1M":
      startEpoch = lastEpoch - 30 * DAY_MS;
      break;
    case "3M":
      startEpoch = lastEpoch - 90 * DAY_MS;
      break;
    case "6M":
      startEpoch = lastEpoch - 180 * DAY_MS;
      break;
    case "YTD": {
      const lastDate = new Date(lastEpoch);
      startEpoch = Date.UTC(lastDate.getUTCFullYear(), 0, 1);
      break;
    }
    case "1Y":
      startEpoch = lastEpoch - 365 * DAY_MS;
      break;
    case "ALL":
      return points;
    case "CUSTOM": {
      if (!customRange) return points;
      startEpoch = parseISO(customRange.start);
      endEpoch = parseISO(customRange.end);
      // pr189-followup M1 (code-reviewer MED/8) — guard the CUSTOM
      // bounds themselves. parseISO returns NaN for truly-malformed
      // inputs; downstream `e >= NaN` / `e <= NaN` always evaluate to
      // false, so the chart silently empties without surfacing the
      // bug. parseISO already emits a per-input breadcrumb (M8), so
      // here we just fall back to ALL-period semantics to keep the
      // chart visible.
      if (!Number.isFinite(startEpoch) || !Number.isFinite(endEpoch)) {
        // PR-3+4 silent-failure H4 (audit-2026-05-07): the allocator sees
        // a CUSTOM pill highlighted while the chart shows ALL-period data
        // — actively misleading about what range is displayed. Reach
        // Sentry so the team sees the case. A full setPeriod("ALL") fix
        // requires lifting the period state to the parent (currently this
        // component is uncontrolled when period is omitted), so the
        // captureChartIssue is the surgical fix; behavior remains the
        // existing fall-back-to-ALL but is now observable.
        if (typeof console !== "undefined") {
          console.warn(
            "[EquityChart] sliceByPeriod — malformed custom range bounds; falling back to ALL period",
            { start: customRange.start, end: customRange.end },
          );
        }
        captureChartIssue(
          "custom_range_malformed",
          "CUSTOM range bounds did not parse",
          { start: customRange.start, end: customRange.end },
        );
        return points;
      }
      break;
    }
  }
  return points.filter((p) => {
    const e = parseISO(p.date);
    // retro audit (silent-failure-hunter L10 c8): parseISO falls back
    // to `new Date(s).getTime()` which returns NaN on truly malformed
    // inputs ('2025-XX-01', 'invalid'). NaN comparisons (e >= start,
    // e <= end) always evaluate to false, so the bad point is silently
    // dropped. The user sees a chart that's quietly missing data. Surface
    // the failure via console.warn — kept inside the filter so the
    // breadcrumb names the offending date even if multiple are bad.
    if (!Number.isFinite(e)) {
      if (typeof console !== "undefined") {
        console.warn(
          "[EquityChart] sliceByPeriod — dropping malformed date",
          { date: p.date },
        );
      }
      return false;
    }
    return e >= startEpoch && e <= endEpoch;
  });
}

// audit-2026-05-07 H-1224 c9 — local-midnight Date from a YYYY-MM-DD
// string, matching CustomRangePicker's own `parseISODate`. `parseISO`
// (above) returns a UTC-midnight EPOCH, which is correct for all the
// timezone-stable epoch math/sorting in this file. But the
// CustomRangePicker consumes its `min` Date with LOCAL-time accessors
// (`getFullYear/getMonth/getDate` in toISODate/sameDay/clampDate). Wrapping
// the UTC epoch in `new Date(...)` and reading it locally yields the
// PREVIOUS calendar day for any user west of UTC — so the picker's min
// bound, disabled-cell math, and re-serialized ISO were all off by one
// (CI passes because it runs in UTC). Build the picker bound in the SAME
// local-midnight convention the picker uses so the two never disagree.
export function localDateFromISO(s: string): Date {
  // B12: the LOCAL-midnight parse now lives in dateday's `localMidnightFromIsoString`
  // (byte-identical valid path — `new Date(y, m-1, d)` for finite parts), the
  // local sibling of `parseISO`'s UTC `utcEpochFromIsoString`. Co-locating the
  // two conversions in dateday is what stops the H-1224 mistake from recurring.
  const local = localMidnightFromIsoString(s);
  if (local) return local;
  // Non-ISO fallback — defer to the Date constructor (mirrors parseISO).
  // SF-10 fix: warn when the fallback is triggered, mirroring parseISO's
  // deduped-warn pattern. A malformed date here silently produces an Invalid
  // Date that disables all calendar cells before 1970 with no diagnostic.
  const fallback = new Date(s);
  if (typeof console !== "undefined") {
    if (!parseISOWarnedRef.has(`localDateFromISO:${s}`)) {
      parseISOWarnedRef.add(`localDateFromISO:${s}`);
      console.warn(
        "[EquityChart] localDateFromISO — non-ISO input, falling back to Date constructor",
        { input: s, valid: !isNaN(fallback.getTime()) },
      );
    }
  }
  return fallback;
}

// NEW-C23-02: the CustomRangePicker `max` bound is local today-midnight (NOT
// `new Date()`, whose wall-clock time mixed with a local-midnight `min`
// produced time-of-day-dependent day counts) — now imported from dateday (B12).

function firstDate(points: DailyPoint[]): Date {
  if (points.length === 0) return new Date();
  return localDateFromISO(points[0].date);
}

// ---------------------------------------------------------------------------
// EquityChart — public component
// ---------------------------------------------------------------------------

// audit-2026-05-07 H-0167/M-1059 (+ M-1067) — a module-level frozen empty
// array as the `overlays` default. An inline `overlays = []` default param
// allocates a FRESH array on every render when the prop is omitted, which
// churns the `enrichedOverlays` → `overlaySeries` memos and therefore the
// projection memo below — defeating the hover/Tweaks memoization. A stable
// shared reference keeps those memos identity-stable across renders. Frozen
// because it must never be mutated (the chart only reads/maps overlays).
const EMPTY_OVERLAYS: readonly OverlaySeries[] = Object.freeze([]);

// B14 / NEW-C09-04 (H-1226): single source for the sync-freshness footer copy,
// shared by the inner EquityChart header stamp and the EquityChartWidgetInner
// wrapper. Both consumers MUST route through here so the never-synced state can
// never render the "sync just now" lie again.
//   - `lastSyncAt === null` → no successful sync is on record. The producer
//     (getMyAllocationDashboard) always plumbs this field, so a null is genuine
//     "never synced" (e.g. an allocator who has not connected an exchange yet),
//     NOT an unplumbed call site. Claiming "sync just now" here is the staleness
//     lie B14 exists to kill; surface honest onboarding copy instead.
//   - `nowMs === null` is the wrapper's first-render placeholder (SSR/CSR parity,
//     before the minute-tick resolves relative time). The inner stamp passes
//     its own clock reading (`clockMs`), so it never reaches this branch.
//   - `stale` is the upstream `allKeysStale` flag (>24h cutoff), independent of
//     the syncing axis (see src/lib/sync-freshness/types.ts) — a plain boolean
//     here, never folded into a precedence enum.
export function syncStampLabel(
  lastSyncAt: string | null,
  stale: boolean,
  nowMs: number | null,
): string {
  if (!lastSyncAt) {
    return stale ? "data stale" : "no sync yet";
  }
  if (nowMs === null) {
    return stale ? "data stale" : "sync just now";
  }
  const rel = formatRelativeTime(lastSyncAt, nowMs);
  return stale ? `stale · last sync ${rel}` : `last sync ${rel}`;
}

export function EquityChart({
  equityDailyPoints,
  benchmark,
  overlays = EMPTY_OVERLAYS as OverlaySeries[],
  stale = false,
  initialPeriod = DEFAULT_PERIOD,
  scenarioSeries = null,
  period: controlledPeriod,
  onPeriodChange,
  customRange: controlledCustomRange,
  onCustomRangeChange,
  hideHeader = false,
  hideLegend = false,
  lastSyncAt = null,
  marksStart = null,
  marksTrailingSince = null,
  nowMs,
}: Props) {
  // See `Props.nowMs`: the wrapper's minute tick when it has one, else the
  // mount-time clock. Lazy so the impure `Date.now()` runs once, not in render.
  const [mountedAtMs] = useState(() => Date.now());
  const clockMs = nowMs ?? mountedAtMs;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(960);
  // PR4 #1 — controlled-or-uncontrolled state: when the wrapper passes
  // `period` / `customRange`, those win; otherwise the chart manages its
  // own state internally (current behavior — preserves all existing
  // standalone consumers + tests).
  const [internalPeriod, setInternalPeriod] = useState<Period>(initialPeriod);
  const [internalCustomRange, setInternalCustomRange] =
    useState<CustomRange | null>(null);
  const period = controlledPeriod ?? internalPeriod;
  const customRange = controlledCustomRange ?? internalCustomRange;
  const setPeriod = (p: Period) => {
    onPeriodChange?.(p);
    if (controlledPeriod === undefined) setInternalPeriod(p);
  };
  const setCustomRange = (r: CustomRange | null) => {
    onCustomRangeChange?.(r);
    if (controlledCustomRange === undefined) setInternalCustomRange(r);
  };
  const [pickerOpen, setPickerOpen] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  // Phase 10 / 10-04 D-14. 3-state visibility toggle for the scenario
  // overlay. Default "both" so the live-vs-scenario comparison is the
  // first-render story when the prop is supplied.
  const [visibilityMode, setVisibilityMode] = useState<VisibilityMode>("both");
  const hasScenario = !!scenarioSeries && scenarioSeries.length > 0;

  // Phase 195 D-05: the Tweaks panel is gone. The chart always draws the
  // gradient area fill and the BTC dashed overlay + legend chip.

  // ResizeObserver — fall back to a fixed 960 in jsdom / older runtimes.
  // The svg is exactly its wrapper's content width at every width (Phase
  // 170.1.3 D-01): a floor here made a 334 px card clip a 400 px svg. The
  // narrow width arrives only through this observer, after hydration, so the
  // server render and the first client render stay identical (React #418).
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr) setWidth(Math.floor(cr.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Phase 07 f7 anchor — re-anchor from the first positive value. This
  // preserves the original `firstPositiveIdx` f7 semantics so zero-holdings /
  // warm-up / stale dimmer states keep rendering consistently.
  //
  // NEW-C04-07: sort defensively by date before anchoring so out-of-order
  // input (late-arriving backfill row appended at the end, unsorted merge)
  // can't corrupt window endpoints, periodReturn, or tick bounds.
  // sliceByPeriod uses `points[length-1].date` as chronological-last and
  // the tick builder uses `visible[0]`/`visible[n-1]`, both of which assume
  // ascending chronological order. The sort runs once per fresh reference;
  // the anchorCache then collapses duplicate calls on the sorted array.
  // A one-shot warn fires when an inversion is detected so the bad producer
  // surfaces in dev without requiring a breakpoint.
  const sortedEquityPoints = useMemo(() => {
    if (equityDailyPoints.length < 2) return equityDailyPoints;
    // NEW-C04-07 (B12): enforce ascending-by-day before anchoring/slicing via
    // dateday's shared monotonic check + defensive sort. `isMonotonicByDay` is
    // the same fast O(n) "no later date is strictly smaller" scan as before
    // (allocates nothing on the happy path); `sortByDayAscending` is the same
    // stable lexicographic copy-sort. Behaviour is byte-identical — only the
    // implementation is now single-sourced.
    if (isMonotonicByDay(equityDailyPoints)) return equityDailyPoints;
    // PR-3+4 silent-failure H1 (audit-2026-05-07): this is the ONLY
    // signal of a buggy data pipeline that still renders successfully.
    // The defensive sort hides the producer bug from the user (good),
    // but the team learns nothing in prod. Add Sentry alongside the
    // warn so the data-quality team sees the upstream drift.
    if (typeof console !== "undefined") {
      console.warn(
        "[EquityChart] equityDailyPoints is not monotonically ascending — sorting defensively. " +
          "Fix the producer to emit sorted data.",
        { firstDate: equityDailyPoints[0].date, lastDate: equityDailyPoints[equityDailyPoints.length - 1].date },
      );
    }
    captureChartIssue("non_monotonic_producer", "equityDailyPoints not sorted", {
      firstDate: equityDailyPoints[0].date,
      lastDate: equityDailyPoints[equityDailyPoints.length - 1].date,
      length: equityDailyPoints.length,
    });
    return sortByDayAscending(equityDailyPoints);
  }, [equityDailyPoints]);

  const composite = useMemo(
    () => anchorFromFirstPositive(sortedEquityPoints),
    [sortedEquityPoints],
  );

  // Visible window after period filter.
  const visible = useMemo(
    () => sliceByPeriod(composite, period, customRange),
    [composite, period, customRange],
  );

  // Benchmark anchored to the SAME base as the composite (firstPositive),
  // then sliced to the visible window. We keep dates aligned by index in
  // the visible array — sliceByPeriod is index-stable on filter only.
  const visibleBenchmark = useMemo(() => {
    if (!benchmark || benchmark.length === 0) return null;
    const anchored = anchorFromFirstPositive(benchmark);
    if (anchored.length === 0) return null;
    // Build a date → value map and re-emit values aligned to the visible
    // composite dates (so a missing benchmark day for a given visible
    // composite day surfaces as `null` and is dropped by the path builder).
    const m = new Map<string, number>();
    for (const p of anchored) m.set(p.date, p.value);
    return visible.map((p) => m.get(p.date) ?? null);
  }, [benchmark, visible]);

  // Phase 10 / 10-04. Append the scenario projection as a synthetic
  // OverlaySeries so it flows through the existing normalization pipeline
  // (start-of-period anchoring at 1.0, missing-day passthrough). Caller
  // supplies WEALTH-form values starting at ~1.0 (Pitfall 1 in
  // 10-RESEARCH.md — the +1 conversion happens upstream in
  // ScenarioComposer, NOT here).
  const enrichedOverlays = useMemo(() => {
    const base = overlays ?? [];
    if (!hasScenario) return base;
    return [
      ...base,
      {
        id: "scenario",
        label: "Scenario",
        term: "scenario" as const,
        color: "var(--color-chart-strategy)",
        points: scenarioSeries!,
      },
    ];
  }, [overlays, scenarioSeries, hasScenario]);

  // Holding overlays normalized to start at 1.0 at the visible window's
  // first date. Empty / shorter overlays are silently skipped. Phase 10:
  // the scenario overlay rides through this same pipeline via
  // `enrichedOverlays` above — keeps the diff surface minimal.
  const overlaySeries = useMemo(() => {
    if (visible.length === 0) return [];
    return enrichedOverlays
      .map((o) => {
        if (!o.points || o.points.length === 0) return null;
        const m = new Map<string, number>();
        for (const p of o.points) m.set(p.date, p.value);
        // Find the base = first overlay value at or after the visible
        // window's first date.
        let baseValue: number | null = null;
        for (const v of visible) {
          const ov = m.get(v.date);
          if (ov != null && ov > 0) {
            baseValue = ov;
            break;
          }
        }
        if (baseValue == null) return null;
        const series = visible.map((v) => {
          const ov = m.get(v.date);
          if (ov == null) return null;
          return Number((ov / (baseValue as number)).toFixed(6));
        });
        return { ...o, series };
      })
      .filter((x): x is OverlaySeries & { series: Array<number | null> } =>
        x != null,
      );
  }, [enrichedOverlays, visible]);

  // ── Projections (memoized) ─────────────────────────────────────────
  // audit-2026-05-07 H-0167 / H-0168 / M-1059 c9 — the entire chart
  // projection (period normalization, y-range scan over portfolio +
  // benchmark + every overlay, the y-tick walker, the path/area string
  // builders, and the smart x-tick density loop) used to run inline in the
  // component body. Because hover state (`hoverIdx`, set on every mousemove
  // via handleMove) and the (since removed) TweaksContext subscription
  // lived in the same body, every one of those events re-executed this O(N)
  // + O(overlays*N) work. On the ALL period with a multi-year history and
  // ~20 overlays the array hits ~50k values and the per-month x-tick loop
  // does an O(N) linear search — multi-hundred-ms per mouse pixel and per
  // Tweaks toggle. Hoisting the whole block into a useMemo keyed ONLY on
  // its real data inputs means hover/Tweaks/period-button-style churn no
  // longer recomputes it; it recomputes when the data window actually
  // changes. The empty + degenerate-base guards fold into the memo so the
  // hooks stay unconditional (Rules of Hooks); a `null` result drives the
  // single warm-up early-return below.
  const projection = useMemo(() => {
    // Empty state — Phase 07 PURGE-04 idiom (centered helper text in the
    // chart well rather than a hard error). Null here drives the warm-up
    // placeholder render below so the grid cell collapses cleanly when
    // there's nothing to show.
    //
    // Phase 38 / 38-05 PARITY-03: mirror DrawdownChart.tsx:147's
    // `&& !hasScenario` — short-circuit ONLY when there is neither a baseline
    // NOR a scenario. Previously this bailed on an empty baseline BEFORE
    // hasScenario was considered, so a blank-slate scenario rendered the
    // warm-up placeholder instead of the scenario. The Overview EquityChartWidget
    // never supplies a scenario (hasScenario=false), so its behavior is
    // unchanged. (The load-bearing blank-slate overlay render lives on the
    // composer's factsheet-backed path — ScenarioFactsheetChart — where the
    // scenario alone satisfies the data precondition.)
    // `&& !hasScenario` kept on one line to mirror DrawdownChart.tsx:147 exactly.
    if ((equityDailyPoints.length === 0 || composite.length === 0) && !hasScenario) {
      return null;
    }

    const height = 260;
    const n = visible.length;

    // Period-relative normalization — re-anchor everything to 1.0 at the
    // visible window's first point. The composite is f7-anchored to the
    // first-positive value (stable across period switches), but renders a
    // line that starts at some arbitrary value like 1.15 at the 6M window
    // start. Re-anchoring here makes the axis meaningful: the line always
    // departs from 0% at the left edge and ticks read as "percent change
    // since period start" — matching the tooltip arithmetic below.
    //
    // audit-2026-05-07 M-1063 c8 — `visible[0]?.value ?? 1` only catches
    // undefined. If the first visible point's value is literally 0 (e.g. a
    // zero-equity row that slipped past the f7 anchor because the period
    // slice landed on a pre-anchor day), every division below produces
    // Infinity / NaN, the y-tick walker reads NaN bounds, and the SVG path
    // renders as a broken line off-screen with no diagnostic. Guard against
    // non-finite and non-positive bases by returning null → the existing
    // "Equity data warming up" empty state below — this restores the
    // visual contract (a graceful, copy-driven fallback) ONLY on broken
    // data; the happy path is unchanged.
    const rawBasePort = visible[0]?.value ?? 1;
    if (!Number.isFinite(rawBasePort) || rawBasePort <= 0) {
      // PR-3+4 silent-failure H1+H2 (audit-2026-05-07): the degenerate
      // base path renders the same "Equity data warming up" copy as the
      // legitimately-empty case (equityDailyPoints.length === 0). Reach
      // Sentry so the upstream producer bug — a zero-equity row that
      // slipped past the f7 anchor — surfaces in prod. The H2 distinct-
      // copy fix is keyed on equityDailyPoints.length > 0 + null
      // projection in the render branch below.
      captureChartIssue(
        "degenerate_base",
        "first visible point not finite or non-positive",
        { firstPoint: visible[0], period },
      );
      return null;
    }
    const basePort = rawBasePort;
    // NEW-C04-04: brand as VisibleAligned — produced directly from `visible`
    const visibleNormalized: VisibleAligned<number> = alignedSeries(visible.map((p) => p.value / basePort));

    // ADVERSARIAL-EQ-5 — period total return for the always-visible
    // summary chip. The chip surfaces the end-of-window return for the
    // selected period without requiring a hover, so the allocator can
    // glance at the chart and immediately see "+12.4% over 6M". Equal
    // to (last point / first point - 1), which is exactly the y-value
    // of the rightmost line endpoint after period normalization.
    const periodReturn =
      visibleNormalized.length > 0
        ? visibleNormalized[visibleNormalized.length - 1] - 1
        : 0;
    // Phase 170.6 (D-02, D-03, D-05): the glyph and the colour follow the value ROUNDED to
    // the 2 dp it prints, so a window return of -0.00004 reads "0.00%" and is neutral.
    const periodReturnTone = signTone(periodReturn, 2, 100);
    const periodReturnLabel = formatFixedSigned(periodReturn, { dp: 2, scale: 100, suffix: "%", plus: true });

    const baseBench =
      visibleBenchmark
        ? visibleBenchmark.find((v): v is number => v != null) ?? null
        : null;
    // NEW-C04-04: brand as VisibleAligned so consumers can't accidentally
    // pass a non-co-indexed series where this is expected.
    const visibleBenchmarkNormalized: VisibleAligned<number | null> | null =
      visibleBenchmark && baseBench != null
        ? alignedSeries(visibleBenchmark.map((v) => (v == null ? null : v / baseBench)))
        : null;
    // NEW-C04-02: detect when the benchmark starts AFTER the portfolio
    // window's first date (gap at index 0). When true, the "% since period
    // start" comparison is apples-to-oranges — the benchmark is anchored to
    // a later date. Surface this via a legend note so the reader knows before
    // interpreting the relative slopes.
    const benchmarkBaselineDiffers =
      visibleBenchmark != null && visibleBenchmark[0] == null;

    // Y range over portfolio + benchmark + overlays (all period-relative
    // and centered on 1.0). Drop nulls AND non-finite values.
    //
    // retro audit (red-team L4 c8): the M-1063 basePort guard catches
    // NaN/<=0 portfolio bases, but overlay paths (overlaySeries) and the
    // benchmark normalisation could still produce NaN when an overlay
    // point divides 0/0 or carries a stored NaN that survived the
    // `v != null` guard (typeof NaN === 'number'). Filter at push-time
    // so a single corrupt overlay point can't poison yMin/yMax → NaN
    // ticks → broken SVG path with no diagnostic.
    const allValues: number[] = [];
    for (const v of visibleNormalized) {
      if (Number.isFinite(v)) allValues.push(v);
    }
    if (visibleBenchmarkNormalized) {
      for (const v of visibleBenchmarkNormalized) {
        if (v != null && Number.isFinite(v)) allValues.push(v);
      }
    }
    for (const o of overlaySeries) {
      for (const v of o.series) {
        if (v != null && Number.isFinite(v)) allValues.push(v);
      }
    }
    // Manual loop instead of Math.min(...allValues) — on the ALL period with
    // benchmark + ~20 overlay series the array grows to ~50k+ values, and
    // spreading into Math.min/max blows the JS call stack at ~125k args.
    let yMin = 0;
    let yMax = 1;
    if (allValues.length) {
      yMin = allValues[0];
      yMax = allValues[0];
      for (let i = 1; i < allValues.length; i++) {
        const v = allValues[i];
        if (v < yMin) yMin = v;
        else if (v > yMax) yMax = v;
      }
    }
    // Keep 1.0 (the 0% baseline) inside the plotted range so the baseline
    // reference line is always visible — without this, a strictly-up line
    // clips the 0% tick off-screen.
    yMin = Math.min(yMin, 1);
    yMax = Math.max(yMax, 1);
    // NEW-C04-08: capture the natural range BEFORE padding so we can annotate
    // flat windows. A range < 2% (0.02 in ratio units) is "narrow" — the
    // auto-fit axis would otherwise exaggerate a 0.1% move to fill the full
    // chart height, making every flat window look eventful.
    const naturalRange = yMax - yMin;
    const narrowRange = naturalRange < 0.02; // < ±1% from baseline
    // 4% visual padding so the line doesn't kiss the top or bottom edge.
    // Floor at 0.01 (1%) so the narrow-range annotation is meaningful.
    const naturalPadding = naturalRange * 0.04;
    const yPadding = naturalPadding > 0 ? naturalPadding : 0.01;
    yMin -= yPadding;
    yMax += yPadding;
    const yRange = yMax - yMin || 1;

    // Y-axis ticks — snap to "nice" percentage steps so labels don't read
    // "+1.37%". Always includes 1.0 so the 0% baseline sits on a tick.
    // PR4 #4: enforce a 5-tick minimum so narrow data ranges (test data,
    // flat-line allocators) match the truth screenshot's density. We pick
    // the LARGEST nice candidate that still yields >= MIN_TICKS — accepts a
    // sub-1% step like 0.25% on tight ranges so the strip never collapses
    // to 3 labels (+0% / -0.5% / -1.0%).
    const yTicks: number[] = (() => {
      const MIN_TICKS = 5;
      const niceMultipliers = [1, 2, 2.5, 5];
      const candidates: number[] = [];
      for (let p = -3; p <= 3; p++) {
        const pow = pow10(p);
        for (const m of niceMultipliers) candidates.push(m * pow);
      }
      candidates.sort((a, b) => a - b);
      const tickCount = (sp: number) => {
        const stepVal = sp / 100;
        const below = Math.floor((1 - yMin) / stepVal);
        const above = Math.floor((yMax - 1) / stepVal);
        return 1 + below + above;
      };
      // tickCount is monotonically decreasing in `c`. Walk ascending and
      // keep the largest candidate that still meets MIN_TICKS; bail on
      // first failure.
      //
      // audit-2026-05-07 M-1065 c8 — on degenerate ranges (yMin == yMax, or
      // tickCount(candidates[0]) already < MIN_TICKS because the padded
      // range is too small) the previous code left `stepPct` stuck at the
      // SEED value `candidates[0] = 0.001`%. The for-v loops below then
      // iterated ~80000+ ticks across the padded range, producing a
      // DOM/SVG flood with no error, no log, no fallback. Track whether
      // ANY candidate cleared MIN_TICKS; if none did, fall back to a 3-tick
      // render (yMin, 1, yMax) so the axis stays sane on flat-line
      // allocators and emit a one-shot console.warn so the case surfaces.
      let stepPct = candidates[0];
      let satisfied = false;
      for (const c of candidates) {
        if (tickCount(c) >= MIN_TICKS) {
          stepPct = c;
          satisfied = true;
        } else break;
      }
      if (!satisfied) {
        // PR-3+4 silent-failure H1 (audit-2026-05-07): the walker
        // exhausting candidates without clearing MIN_TICKS is a
        // schema/data-drift signal — a normal portfolio yields several
        // candidates that satisfy the floor. Reach Sentry so the team
        // sees the case in prod.
        if (typeof console !== "undefined") {
          console.warn(
            "[EquityChart] y-tick walker found no candidate meeting MIN_TICKS — falling back to 3-tick render",
            { yMin, yMax, MIN_TICKS },
          );
        }
        captureChartIssue(
          "ytick_min_ticks_unmet",
          "y-tick walker fell back to 3-tick render",
          { yMin, yMax, MIN_TICKS },
        );
        // Fixed 3-tick render: yMin / 1.0 / yMax keeps the baseline tick
        // and bounds visible without flooding the DOM. Dedup via Set in
        // case yMin / yMax round-trip to exactly 1.0 (truly-flat series
        // post-padding); the existing render code is tolerant of either
        // 1-tick or 3-tick output here.
        //
        // retro audit (red-team L4 c8): even with the push-time isFinite
        // filter above, defence-in-depth — if the filter ever lets a
        // non-finite bound through, we DO NOT want it to reach the SVG
        // y() coordinate function (NaN → invalid SVG text attribute,
        // invisible labels with no signal). Filter the fallback set so
        // a degenerate input shape can't produce a degenerate render.
        return Array.from(
          new Set([yMin, 1, yMax].filter((v) => Number.isFinite(v))),
        ).sort((a, b) => a - b);
      }
      const stepVal = stepPct / 100;
      const ticks = new Set<number>();
      ticks.add(1);
      for (let v = 1 - stepVal; v >= yMin; v -= stepVal) ticks.add(v);
      for (let v = 1 + stepVal; v <= yMax; v += stepVal) ticks.add(v);
      // pr189-followup H3 (silent-failure-hunter HIGH/8) — the M-1065 fix
      // only fires the 3-tick fallback when `!satisfied`. For TRULY-flat
      // series where one candidate clears MIN_TICKS via yPadding=0.002,
      // the loops above can still emit 400+ ticks (stepPct=0.001%, range
      // ~0.004 → ~401 ticks). The original silent-failure surface (DOM
      // flood, no warning, no fallback) survives. Cap at 50 ticks; if
      // exceeded, emit a one-shot warn and fall back to the 3-tick safe
      // render. Belt-and-suspenders alongside the !satisfied path.
      if (ticks.size > 50) {
        if (typeof console !== "undefined") {
          console.warn(
            "[EquityChart] y-tick walker emitted >50 ticks for narrow range; capping at 3-tick fallback",
            { tickCount: ticks.size, yMin, yMax, stepPct },
          );
        }
        // PR-3+4 silent-failure H1 (audit-2026-05-07): >50 ticks for a
        // narrow range indicates a truly-flat series — usually upstream
        // data corruption (zero variance, repeated rows). Reach Sentry.
        captureChartIssue(
          "ytick_overflow",
          "y-tick walker emitted >50 ticks for narrow range",
          { tickCount: ticks.size, yMin, yMax, stepPct },
        );
        return Array.from(
          new Set([yMin, 1, yMax].filter((v) => Number.isFinite(v))),
        ).sort((a, b) => a - b);
      }
      return Array.from(ticks).sort((a, b) => a - b);
    })();

    // The y label strings are built ONCE, here, so the right gutter below and
    // the text the render draws come from one source (Phase 170.1.3 D-02).
    const yLabels = yTicks.map((v) => {
      const pct = (v - 1) * 100;
      return formatFixedSigned(pct, {
        dp: pct !== 0 && Math.abs(pct) < 10 ? 1 : 0,
        suffix: "%",
        plus: true,
      });
    });

    // pad.r carries the Y-axis tick labels on the right edge. It stays 64 for
    // "+XX.X%" labels at 12px Geist Mono and grows only when a label's
    // estimated width needs it (rightAxisPad). It is derived BEFORE chartW,
    // which reads it.
    const pad = { t: 20, r: rightAxisPad(yLabels, 12), b: 28, l: 8 };
    const chartW = Math.max(1, width - pad.l - pad.r);
    const chartH = Math.max(1, height - pad.t - pad.b);

    // NEW-C04-06: map x by CALENDAR time, not array index.
    //
    // The previous index-based `x(i) = pad.l + (i/(n-1))*chartW` spaced
    // every data point uniformly regardless of calendar distance — a 10-day
    // gap and a 1-day gap occupied identical horizontal space, making slopes
    // misleading. Month tick labels were positioned by real date epoch but the
    // line was positioned by index, so they could disagree under non-uniform
    // spacing (CSV gaps, benchmark missing-day nulls, etc.).
    //
    // Calendar scale: `x(i) = pad.l + ((epoch_i - firstEpoch) / totalMs) * chartW`.
    // When the visible window is perfectly uniform (no gaps), this produces
    // the same output as the index scale. When there are gaps it renders
    // correct proportional spacing. Falls back to centre when n ≤ 1 or
    // totalMs === 0 (single-point degenerate window).
    //
    // PR-3+4 performance H1 (audit-2026-05-07): cache visible[].date →
    // epoch in ONE pass at the top of the memo. Pre-fix every x() call,
    // x-tick loop iteration, and the entire handleMove scan invoked
    // parseISO independently. For an ALL window with n daily points,
    // handleMove was O(n) parseISO per mousemove pixel and the month-
    // tick builder was O(n × ~36) parseISO per render. Now: one O(n)
    // precompute, O(1) lookup in x(), and binary search in handleMove
    // — drops both hot paths from O(n) to O(log n). visibleEpochs is
    // also exposed in the projection return for handleMove below.
    const visibleEpochs: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      visibleEpochs[i] = parseISO(visible[i].date);
    }
    const firstEpochX = n > 0 ? visibleEpochs[0] : 0;
    const totalMs = n > 0 ? visibleEpochs[n - 1] - firstEpochX : 0;
    const x = (i: number): number => {
      if (n <= 1 || totalMs === 0) return pad.l + chartW / 2;
      return pad.l + ((visibleEpochs[i] - firstEpochX) / totalMs) * chartW;
    };
    const y = (v: number) => pad.t + (1 - (v - yMin) / yRange) * chartH;

    const toPath = (arr: Array<number | null>) => {
      let d = "";
      let first = true;
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        // M-0202: skip non-finite points (Infinity/NaN) the same as null, else
        // y(Infinity) = -Infinity leaks a literal "-Infinity" coordinate into
        // the SVG path `d`, producing an invalid/off-screen line with no
        // diagnostic. A break in the path (first=true) is the correct degrade.
        if (v == null || !Number.isFinite(v)) {
          first = true;
          continue;
        }
        d += `${first ? "M" : "L"}${x(i).toFixed(2)},${y(v).toFixed(2)} `;
        first = false;
      }
      return d.trim();
    };

    const toArea = (arr: Array<number | null>) => {
      const path = toPath(arr);
      if (!path) return "";
      return `${path} L${x(n - 1).toFixed(2)},${(pad.t + chartH).toFixed(2)} L${x(0).toFixed(2)},${(pad.t + chartH).toFixed(2)} Z`;
    };

    // ── Tick density ──────────────────────────────────────────────────
    // Smart tick density: month ticks when n > 90, else 7 evenly-spaced
    // "MMM D" ticks. Mirrors designer-bundle/project/src/charts.jsx:50-87.
    type Tick = { i: number; label: string };
    const ticks: Tick[] = [];
    if (n > 90) {
      // PR-3+4 performance H1: reuse the precomputed visibleEpochs cache
      // and binary-search via nearestIndex per month-tick midEpoch.
      // Pre-fix this loop did n parseISO calls per month tick (up to 60
      // ticks, guarded). Now: nearestIndex is O(log n) on a single shared
      // epoch array.
      const firstEpoch = visibleEpochs[0];
      const lastEpoch = visibleEpochs[n - 1];
      const cursor = new Date(firstEpoch);
      cursor.setUTCDate(1);
      let guard = 0;
      while (cursor.getTime() <= lastEpoch && guard++ < 60) {
        const monthStart = Date.UTC(
          cursor.getUTCFullYear(),
          cursor.getUTCMonth(),
          1,
        );
        const monthEnd = Date.UTC(
          cursor.getUTCFullYear(),
          cursor.getUTCMonth() + 1,
          0,
        );
        const visStart = Math.max(monthStart, firstEpoch);
        const visEnd = Math.min(monthEnd, lastEpoch);
        const visDays = (visEnd - visStart) / DAY_MS;
        if (visDays >= 7) {
          const midEpoch = (visStart + visEnd) / 2;
          ticks.push({
            i: nearestIndex(visibleEpochs, midEpoch),
            // chart axis tick (D-21): the month abbreviation from the one list.
            label: MONTH_ABBR[new Date(monthStart).getUTCMonth()],
          });
        }
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      }
    } else {
      const target = 7;
      const step = Math.max(1, Math.round(n / target));
      for (let i = n - 1; i >= 0; i -= step) {
        const d = new Date(visibleEpochs[i]);
        ticks.push({
          i,
          // chart axis tick (D-21): month and day, no year, from the one list.
          label: `${MONTH_ABBR[d.getUTCMonth()]} ${d.getUTCDate()}`,
        });
      }
      ticks.reverse();
    }
    // Below 400 px fewer x ticks so the labels do not collide (D-01, C-2).
    const shownTicks = thinXTicks(ticks, width, pad);

    return {
      pad,
      height,
      chartW,
      // PR-3+4 performance H1: exposed so handleMove can binary-search
      // without redoing the O(n) parseISO scan.
      visibleEpochs,
      chartH,
      n,
      visibleNormalized,
      periodReturnTone,
      periodReturnLabel,
      visibleBenchmarkNormalized,
      yTicks,
      x,
      y,
      toPath,
      toArea,
      ticks: shownTicks,
      yLabels,
      // NEW-C04-08: range annotation for flat windows
      narrowRange,
      naturalRange,
      // NEW-C04-06: calendar scale epoch bounds for handleMove inversion
      firstEpochX,
      totalMs,
      // NEW-C04-02: flag when benchmark baseline date differs from portfolio
      benchmarkBaselineDiffers,
    };
    // `visible` already derives from `composite` (which derives from
    // `equityDailyPoints`), so it transitively covers any content change;
    // `equityDailyPoints` + `composite` are listed for the empty-guard
    // reads and to satisfy exhaustive-deps / preserve-manual-memoization.
    // `hasScenario` is read by the 38-05 PARITY-03 guard above.
  }, [
    equityDailyPoints,
    composite,
    visible,
    visibleBenchmark,
    overlaySeries,
    width,
    hasScenario,
    // `visible` is `sliceByPeriod(composite, period, customRange)` (:609-612), so a
    // `period` change already re-runs this memo through `visible`. Listing it is a
    // behavioural NO-OP and is here to satisfy exhaustive-deps honestly rather than
    // by a disable directive — `period` IS read in the body, at the degenerate-base
    // captureChartIssue payload (:759).
    period,
  ]);

  // ── Touch tap-to-pin (CHART-01b, additive) ─────────────────────────
  // Phase 48: wire the Phase-47 useTapPin gesture core onto the SAME <svg>
  // additively. The desktop onMouseMove/handleMove/hoverIdx path stays
  // byte-identical (below); this path only fires for pointerType "touch" (the
  // hook gates taps on `ti.type === "touch"`). `pointerToIndex` reuses the EXACT
  // shared `epochIndexFromPx` mapping handleMove runs, so a tap pins the value
  // the desktop hover reveals. `selectedIdx`/`pinned` are the hook's own state —
  // NOT added to any projection useMemo dep (Pitfall 7: that would re-introduce
  // the per-pixel hover regression). Dismissal matches TimeSeriesChart: re-tap
  // toggles off, a tap moves the pin, survives pointerleave, no auto-timer.
  // RULES-OF-HOOKS: this call sits ABOVE the `!projection` early-return so it
  // runs every render. `count` falls back to 0 and `pointerToIndex` guards on
  // `projection`, so the warming-up render (no <svg>, no pointer events) is a
  // harmless no-op.
  // Destructured, not held as one object: the compiler treats a hook's returned
  // object as potentially ref-bearing, so reading `tap.x` in render trips
  // react-hooks 7.1 `refs`. Each member is read directly instead.
  const {
    selectedIdx: tapSelectedIdx,
    setChartEl: setTapChartEl,
    onPointerDown: onTapPointerDown,
    onPointerMove: onTapPointerMove,
    onPointerUp: onTapPointerUp,
    onPointerLeave: onTapPointerLeave,
  } = useTapPin({
    count: projection?.n ?? 0,
    pointerToIndex: (clientX, _clientY, rect) => {
      if (!projection) return null;
      return epochIndexFromPx(clientX - rect.left, {
        padL: projection.pad.l,
        chartW: projection.chartW,
        firstEpochX: projection.firstEpochX,
        totalMs: projection.totalMs,
        visibleEpochs: projection.visibleEpochs,
        n: projection.n,
      });
    },
  });

  // Single warm-up early-return — covers BOTH the empty-series case and the
  // degenerate-base (M-1063) case, which the memo collapses to `null`.
  if (!projection) {
    return (
      <div
        ref={wrapRef}
        className="flex h-[260px] w-full items-center justify-center text-sm text-text-muted"
        role="img"
        aria-label="Equity chart"
      >
        Equity data warming up
      </div>
    );
  }

  const {
    pad,
    height,
    chartW,
    chartH,
    n,
    visibleNormalized,
    periodReturnTone,
    periodReturnLabel,
    visibleBenchmarkNormalized,
    yTicks,
    yLabels,
    x,
    y,
    toPath,
    toArea,
    ticks,
    narrowRange,
    naturalRange,
    firstEpochX,
    totalMs,
    benchmarkBaselineDiffers,
    visibleEpochs,
  } = projection;

  // Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08 (167.2.1.1.1-UI-SPEC.md "Visibility
  // rule" and "Placement and geometry"): the start-of-marks note against the
  // period-sliced `visible` range this chart is drawing right now, so it follows
  // a period or custom-range change. Null unless `first < start <= last`; the
  // line sits at the first visible day on or after the start. The `visible`
  // series is ascending (sorted before it is sliced), and `n` is its length.
  let marksStartNote: {
    xPos: number;
    date: string;
    rendered: string;
    place: ReturnType<typeof placeMarksStartLabel>;
  } | null = null;
  if (marksStart && visible.length > 0) {
    const first = visible[0].date;
    const last = visible[visible.length - 1].date;
    if (marksStartInRange(marksStart, { first, last })) {
      const idx = visible.findIndex((p) => p.date >= marksStart);
      if (idx >= 0) {
        const xPos = x(idx);
        const date = formatIsoDate(marksStart);
        const rendered = marksStartLabelRendered(date);
        marksStartNote = {
          xPos,
          date,
          rendered,
          place: placeMarksStartLabel(xPos, rendered, 12, pad.l, width - pad.r),
        };
      }
    }
  }

  // ── Hover ─────────────────────────────────────────────────────────
  // NEW-C04-06: x is now a calendar-time scale. Invert by mapping the
  // pixel position back to a target epoch and finding the nearest visible
  // data point. Clamp to [pad.l, pad.l+chartW] first so out-of-bounds
  // mouse events don't produce an impossible target epoch.
  // Phase 48 / CHART-01b: handleMove now routes through the SHARED
  // `epochIndexFromPx` helper so the desktop mouse path and the touch
  // `pointerToIndex` adapter (wired into useTapPin below) compute the index
  // from one implementation — a tap pins exactly what hover reveals.
  // Behaviour is byte-identical to the previous inline chain:
  //   n===0 → helper returns null → early-return without setting hoverIdx
  //           (the old `if (n===0) return`);
  //   n===1 → helper returns 0 → setHoverIdx(0) (the old single-point arm);
  //   else  → helper returns the same clamp+epoch+nearestIndex result.
  // The PR-3+4 performance H1 binary-search (O(log n) over the precomputed
  // visibleEpochs cache, no per-pixel parseISO) lives inside the helper.
  function handleMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const idx = epochIndexFromPx(px, {
      padL: pad.l,
      chartW,
      firstEpochX,
      totalMs,
      visibleEpochs,
      n,
    });
    if (idx == null) return;
    setHoverIdx(idx);
  }

  // Touch tap-to-pin (CHART-01b) is wired via `useTapPin` ABOVE the `!projection`
  // warm-up early-return (rules-of-hooks) — see that call site for `tap`.

  // The reveal renders the pinned tap (touch) when present, else the transient
  // mouse-hover index — identical crosshair/dot/tooltip either way, reading the
  // SAME precomputed values (no recompute). PIN-FIRST precedence mirrors
  // HeatmapPanels' `pinned ?? hovered`: on a hybrid touch+mouse device a stray
  // hover must NOT silently clear an explicit tap-pin. On a pure-mouse desktop
  // `tapSelectedIdx` is always null (useTapPin only pins on pointerType
  // "touch"), so this stays byte-identical to the hover-only path.
  const reveal = tapSelectedIdx ?? hoverIdx;

  // ── Period toggle + range picker handlers ────────────────────────
  const setPeriodChecked = (p: Period) => {
    if (p === "CUSTOM") {
      setPickerOpen(true);
      // Don't switch to CUSTOM until the user applies a range — keeps the
      // chart on the previous period if they cancel.
      return;
    }
    setPeriod(p);
    setCustomRange(null);
  };

  const applyCustom = (range: CustomRange) => {
    setCustomRange(range);
    setPeriod("CUSTOM");
    setPickerOpen(false);
  };

  // ── Render ────────────────────────────────────────────────────────
  return (
    <div ref={wrapRef} className="relative w-full">
      {/* PR3 (dashboard parity) — single header row matching the truth
          screenshot: legend chips, period toggle, and "sync just now"
          stamp on the right. The active period button uses the subtle
          accent-10 background + accent text from the prototype, not the
          solid-fill style. The always-visible return summary is gone —
          truth shows the value via Y-axis labels + the sync timestamp,
          which is the cleaner read.
          PR4 #1 — `hideHeader` lets the wrapper move title + legend +
          period toggle + sync stamp into a single card-header row above
          the chart body. */}
      {!hideHeader && (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 6,
          flexWrap: "wrap",
        }}
      >
        <div
          role="tablist"
          aria-label="Period"
          style={{
            display: "flex",
            gap: 2,
            position: "relative",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          {PERIODS.map((p) => {
            const active = period === p;
            return (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPeriodChecked(p)}
                style={{
                  padding: "4px 10px",
                  fontSize: 12,
                  fontWeight: 500,
                  fontFamily: "var(--font-mono), monospace",
                  background: active
                    ? "color-mix(in srgb, var(--color-accent) 10%, transparent)"
                    : "transparent",
                  color: active
                    ? "var(--color-accent)"
                    : "var(--color-text-secondary)",
                  border: "none",
                  borderRadius: 4,
                  cursor: "pointer",
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: "0.04em",
                }}
              >
                {periodText(p, composite)}
              </button>
            );
          })}
          {pickerOpen && (
            <CustomRangePicker
              isOpen={pickerOpen}
              onClose={() => setPickerOpen(false)}
              onApply={applyCustom}
              min={firstDate(composite)}
              // NEW-C23-02: local today-midnight instead of wall-clock new Date().
              // Mixing a UTC-midnight min with a wall-clock max produced
              // time-of-day-dependent day counts and disabled-cell math.
              max={localMidnightToday()}
              initialRange={customRange}
            />
          )}
        </div>

        {/* Visibility toggle for the scenario overlay. Renders ONLY when
            scenarioSeries is supplied and non-empty so existing call sites
            are unaffected. Small inline pill radiogroup, monospace
            tabular-nums, accent on selected. Sits between the period
            toggle and the sync stamp so the chart header reads
            left-to-right:
              [period toggle]  [series visibility]  [sync stamp]
        */}
        {hasScenario && (
          <div
            role="radiogroup"
            aria-label="Equity series visibility"
            style={{
              display: "flex",
              gap: 2,
              alignItems: "center",
            }}
          >
            {(["live", "scenario", "both"] as const).map((m) => {
              const active = visibilityMode === m;
              const label = m === "live" ? "Live" : m === "scenario" ? "Scenario" : "Both";
              const radio = (describedBy?: string) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-describedby={describedBy}
                  onClick={() => setVisibilityMode(m)}
                  style={{
                    padding: "4px 10px",
                    fontSize: 12,
                    fontWeight: 500,
                    fontFamily: "var(--font-mono), monospace",
                    background: active
                      ? "color-mix(in srgb, var(--color-accent) 10%, transparent)"
                      : "transparent",
                    color: active
                      ? "var(--color-accent)"
                      : "var(--color-text-secondary)",
                    border: "none",
                    borderRadius: 4,
                    cursor: "pointer",
                    fontVariantNumeric: "tabular-nums",
                    letterSpacing: "0.04em",
                  }}
                >
                  {label}
                </button>
              );
              if (m !== "scenario") return radio();
              // Phase 201 plan 34 (F-04, F-08, U-27) — Form B: the radio is the control, so the
              // registry definition rides on a Tooltip around it and `aria-describedby` lands on
              // the radio itself. The wrapper spans are role-less and attribute-less, and flex
              // boxes so the radio sits in the pill row as an unwrapped one does.
              return (
                <Tooltip
                  key={m}
                  content={termDefinition("scenario")}
                  className="inline-flex [&>span]:flex"
                >
                  {({ "aria-describedby": describedBy }) => radio(describedBy)}
                </Tooltip>
              );
            })}
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
          }}
        >
          {/* ADVERSARIAL-EQ-5 — always-visible period return summary so
              the allocator doesn't need to hover or read the y-axis to
              know "where the line ends up". Sits at the right edge of
              the header next to the sync stamp. */}
          <div
            aria-label={`Return over ${periodText(period, composite)}`}
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 4,
              fontFamily: "var(--font-mono), monospace",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <span
              style={{
                fontSize: 10,
                fontWeight: 500,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                color: "var(--color-text-muted)",
              }}
            >
              {periodText(period, composite)}
            </span>
            <span
              style={{
                fontSize: 14,
                fontWeight: 600,
                color: toneColor(periodReturnTone),
              }}
            >
              {periodReturnLabel}
            </span>
          </div>
          <div
            style={{
              fontSize: 12,
              color: "var(--color-text-muted)",
              fontFamily: "var(--font-sans)",
            }}
            title={
              lastSyncAt
                ? formatDayTime(lastSyncAt)
                : undefined
            }
          >
            {/* B14 / NEW-C09-04 (H-1226): route through the shared
                `syncStampLabel` so this inner stamp is stale-aware and never
                renders the "sync just now" lie. The clock is `clockMs`: the
                wrapper's minute-tick `now` when one is fed in, else the
                mount-time reading held in lazy state. It is never `Date.now()`
                in render (react-hooks 7.1 `purity`), and it is never null, so
                this inner stamp keeps no SSR-parity placeholder branch of its
                own. This header is visible wherever the inner <EquityChart>
                renders without `hideHeader` (e.g. the Scenario tab —
                ScenarioComposer). */}
            {syncStampLabel(lastSyncAt, stale, clockMs)}
          </div>
        </div>
      </div>
      )}

      {/* Always-visible legend strip — matches the paths rendered below.
          PR4 #1 — `hideLegend` collapses this row when the wrapper renders
          the legend chips inline in the card-header row instead. The
          swatch colors are CSS-resolved (children's elements inherit
          DOM color), so `var(--color-*)` works here. The chart-token
          hex literals are used inside the SVG below where SVG props
          do NOT resolve CSS vars. */}
      {!hideLegend && (
      <div
        aria-label="Series legend"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: 6,
          fontSize: 12,
          fontFamily: "var(--font-sans)",
          color: "var(--color-text-secondary)",
          flexWrap: "wrap",
        }}
      >
        <LegendSwatch color="var(--color-chart-strategy)" label="Allocation" />
        {visibleBenchmarkNormalized && (
          <LegendSwatch
            color="var(--color-chart-benchmark)"
            label={
              benchmarkBaselineDiffers
                ? "BTC (later start)"
                : "BTC"
            }
            dashed
          />
        )}
        {overlaySeries.map((o) => (
          <LegendSwatch key={o.id} color={o.color} label={o.label} term={o.term} />
        ))}
      </div>
      )}

      {/* CHART-01b: pointer-coarse:min-h-[44px] makes the touch tap-target
          contract explicit (WCAG 2.5.5). The chart body already exceeds 44px
          (height=260) so this never resizes anything; the coarse-only class
          leaves the desktop pointer-fine layout untouched. */}
      <div
        style={{ position: "relative" }}
        className="pointer-coarse:min-h-[44px]"
      >
        <svg
          ref={setTapChartEl}
          width={width}
          height={height}
          role="img"
          aria-label="Equity chart"
          style={{ display: "block", cursor: "crosshair", touchAction: "pan-y" }}
          onMouseMove={handleMove}
          onMouseLeave={() => setHoverIdx(null)}
          onPointerDown={onTapPointerDown}
          onPointerMove={onTapPointerMove}
          onPointerUp={onTapPointerUp}
          onPointerLeave={onTapPointerLeave}
        >
          {/* Gradient fill — uses the prefixed `--color-chart-strategy`
              token (DESIGN.md institutional teal). The bare
              `--chart-strategy` form previously here was an undefined
              CSS custom property — Tailwind v4 `@theme inline` only
              emits the prefixed `--color-*` names, so the gradient
              rendered as the SVG `currentColor` fallback. */}
          <defs>
            <linearGradient id="eq-grad" x1="0" x2="0" y1="0" y2="1">
              <stop
                offset="0%"
                stopColor="var(--color-chart-strategy)"
                stopOpacity="0.22"
              />
              <stop
                offset="100%"
                stopColor="var(--color-chart-strategy)"
                stopOpacity="0"
              />
            </linearGradient>
          </defs>

          {/* Y-axis gridlines + tick labels (right side). The 0% baseline
              is rendered stronger so the reader has a visual anchor. SVG
              `fill`/`stroke` props don't resolve CSS custom properties
              reliably, so we read the literal hex tokens from
              chart-tokens.ts (single source of truth, mirrored to
              DESIGN.md). 12px Geist Mono tabular-nums matches the
              v2-strategy chart axis-tick contract (DESIGN.md
              2026-04-29 entry — 4.85:1 on white, AA pass). */}
          {yTicks.map((v, i) => {
            const isBaseline = Math.abs(v - 1) < 1e-9;
            const yPos = y(v);
            const label = yLabels[i];
            return (
              <g key={i}>
                <line
                  x1={pad.l}
                  x2={width - pad.r}
                  y1={yPos}
                  y2={yPos}
                  stroke={
                    isBaseline
                      ? "var(--color-text-secondary)"
                      : "var(--color-border)"
                  }
                  strokeWidth={isBaseline ? 1.25 : 1}
                  strokeOpacity={isBaseline ? 0.85 : 0.5}
                  strokeDasharray={isBaseline ? undefined : "2 4"}
                />
                <text
                  x={width - pad.r + 4}
                  y={yPos + 3}
                  fontSize={12}
                  fill={
                    isBaseline
                      ? "var(--color-text-secondary)"
                      : "var(--color-text-muted)"
                  }
                  fontFamily="var(--font-mono), monospace"
                  textAnchor="start"
                  fontWeight={isBaseline ? 600 : 400}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {label}
                </text>
              </g>
            );
          })}

          {/* X-axis baseline + tick labels */}
          <line
            x1={pad.l}
            x2={width - pad.r}
            y1={pad.t + chartH}
            y2={pad.t + chartH}
            stroke="var(--color-border)"
            strokeWidth={1}
          />
          {ticks.map((t, i) => {
            // An edge label anchors inward when its centred box would cross
            // the svg (D-02); a label that fits keeps its centred position.
            const fit = fitTickLabel(x(t.i), t.label, 12, 0, width);
            return (
              <text
                key={i}
                x={fit.x}
                y={height - 10}
                fontSize={12}
                fill="var(--color-text-muted)"
                fontFamily="var(--font-sans)"
                textAnchor={fit.textAnchor}
              >
                {t.label}
              </text>
            );
          })}

          {/* D-08 start-of-marks note: one solid secondary line (the only solid
              vertical line in this plot, so it is told apart from the dashed
              crosshair and gridlines by pattern) and the tracked uppercase label
              where it fits. Drawn after the gridlines and axis and before the
              series paths, so the curve lies over it. */}
          {marksStartNote && (
            <g pointerEvents="none" data-testid="marks-start-marker">
              <title>{marksStartSentenceOne(marksStartNote.date)}</title>
              <line
                x1={marksStartNote.xPos}
                x2={marksStartNote.xPos}
                y1={pad.t}
                y2={pad.t + chartH}
                stroke="var(--color-text-secondary)"
                strokeWidth={1}
              />
              {marksStartNote.place && (
                <text
                  x={marksStartNote.place.x}
                  y={pad.t + 16}
                  textAnchor={marksStartNote.place.textAnchor}
                  fontSize={12}
                  fontFamily="var(--font-mono), monospace"
                  letterSpacing={`${MARKS_LABEL_TRACKING_EM}em`}
                  fill="var(--color-text-secondary)"
                >
                  {marksStartNote.rendered}
                </text>
              )}
            </g>
          )}

          {/* Benchmark (dashed) — normalized to period start so it
              departs from the 0% baseline alongside the portfolio. */}
          {visibleBenchmarkNormalized && (
            <path
              d={toPath(visibleBenchmarkNormalized)}
              fill="none"
              stroke="var(--color-chart-benchmark)"
              strokeWidth={1.25}
              strokeDasharray="3 3"
            />
          )}

          {/* Holding overlays (already period-normalized above). The
              scenario overlay rides through this same loop with
              id="scenario" — filter it out when the visibility toggle is
              on "live", and render it with a thicker 1.5px stroke so it
              reads as the projection peer of the live baseline. */}
          {overlaySeries
            .filter((o) =>
              o.id === "scenario" ? visibilityMode !== "live" : true,
            )
            .map((o) => {
              const isScenario = o.id === "scenario";
              return (
                <path
                  key={o.id}
                  d={toPath(o.series)}
                  fill="none"
                  stroke={o.color}
                  strokeWidth={isScenario ? 1.5 : 1.25}
                  strokeOpacity={isScenario ? 1 : 0.85}
                  data-testid={
                    isScenario ? "equity-chart-scenario-overlay" : undefined
                  }
                />
              );
            })}

          {/* Portfolio area + line. Phase 10 / 10-04: when the visibility toggle is on "scenario", the live
              baseline reads as a de-emphasized reference (0.3 opacity)
              so the scenario projection takes visual priority — when
              the toggle is on "live" or "both" (default) the existing
              full-opacity rendering is preserved verbatim. */}
          {visibilityMode !== "scenario" && (
            <path d={toArea(visibleNormalized)} fill="url(#eq-grad)" />
          )}
          <path
            d={toPath(visibleNormalized)}
            fill="none"
            stroke="var(--color-chart-strategy)"
            strokeWidth={1.75}
            strokeOpacity={
              hasScenario && visibilityMode === "scenario" ? 0.3 : 1
            }
          />

          {/* Hover crosshair — NEW-C04-01: gate circle on Number.isFinite so
              a corrupt interior point (NaN/Inf survived normalisation) never
              emits y(NaN) = NaN into a SVG attribute, producing an invisible
              dot with no diagnostic. The vertical rule still renders so the
              date tooltip fires at the right x position. */}
          {reveal != null && reveal < n && (
            <g>
              <line
                x1={x(reveal)}
                x2={x(reveal)}
                y1={pad.t}
                y2={pad.t + chartH}
                stroke="var(--color-chart-benchmark)"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              {Number.isFinite(visibleNormalized[reveal]) && (
                <circle
                  cx={x(reveal)}
                  cy={y(visibleNormalized[reveal])}
                  r={3.5}
                  fill="var(--color-chart-strategy)"
                  stroke="var(--color-surface)"
                  strokeWidth={1.5}
                />
              )}
            </g>
          )}
        </svg>

        {/* Tooltip popover — NEW-C04-01: gate on Number.isFinite(portNorm)
            so a corrupt interior point that survived normalisation (NaN/Inf)
            doesn't render "NaN%" to the allocator. The tooltip is simply
            suppressed for that index; the one-shot warn fires once per bad
            date so the case surfaces in local dev without flooding the log. */}
        {reveal != null && reveal < n && (() => {
          const i = reveal;
          const portNorm = visibleNormalized[i];
          if (!Number.isFinite(portNorm)) {
            if (typeof console !== "undefined") {
              const badDate = visible[i]?.date ?? String(i);
              if (!parseISOWarnedRef.has(`portNaN:${badDate}`)) {
                parseISOWarnedRef.add(`portNaN:${badDate}`);
                console.warn(
                  "[EquityChart] non-finite normalised portfolio value at hover index — showing unavailable tooltip",
                  { date: badDate, raw: visible[i]?.value },
                );
              }
            }
            // SF-9 fix: return a minimal tooltip body instead of null so the
            // allocator understands why no data appears at the crosshair position,
            // rather than seeing a crosshair with no popup and no explanation.
            return (
              <div
                style={{
                  position: "absolute",
                  top: 8,
                  left: Math.min(Math.max(x(i) + 10, 8), width - 200),
                  background: "var(--color-surface)",
                  border: "1px solid var(--color-border)",
                  borderRadius: 6,
                  padding: "8px 10px",
                  fontSize: 12,
                  boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
                  pointerEvents: "none",
                  color: "var(--color-text-muted)",
                }}
              >
                Data unavailable for this date
              </div>
            );
          }
          const portPct = (portNorm - 1) * 100;
          const benchNorm =
            visibleBenchmarkNormalized && visibleBenchmarkNormalized[i] != null
              ? visibleBenchmarkNormalized[i]!
              : null;
          const benchPct = benchNorm != null ? (benchNorm - 1) * 100 : null;
          const left = Math.min(Math.max(x(i) + 10, 8), width - 220);
          return (
            <div
              style={{
                position: "absolute",
                top: 8,
                left,
                background: "var(--color-surface)",
                border: "1px solid var(--color-border)",
                borderRadius: 6,
                padding: "8px 10px",
                fontSize: 12,
                boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
                pointerEvents: "none",
                minWidth: 190,
                fontFamily: "var(--font-sans)",
              }}
            >
              <div
                style={{
                  color: "var(--color-text-muted)",
                  fontSize: 12,
                  marginBottom: 4,
                  fontFamily: "var(--font-mono)",
                }}
              >
                {formatDay(visible[i].date)}
              </div>
              <TooltipRow
                label="Allocation"
                color="var(--color-chart-strategy)"
                pct={portPct}
              />
              {benchPct != null && (
                <TooltipRow
                  label="BTC"
                  color="var(--color-chart-benchmark)"
                  pct={benchPct}
                  dashed
                />
              )}
              {overlaySeries.map((o) => {
                const ov = o.series[i];
                // PR-3+4 NEW-C04-01 overlay-row residual (audit-2026-05-07):
                // pre-fix only `ov == null` was guarded — a non-finite ov
                // (NaN/Inf surviving the overlay normalization round-trip
                // when baseValue was near zero) rendered as
                // `(NaN - 1) * 100 = NaN%` in the tooltip. Match the
                // portfolio/benchmark path's `Number.isFinite` gate so
                // the tooltip stays honest under producer drift.
                if (ov == null || !Number.isFinite(ov)) return null;
                const ovPct = (ov - 1) * 100;
                return (
                  <TooltipRow
                    key={o.id}
                    label={o.label}
                    color={o.color}
                    pct={ovPct}
                  />
                );
              })}
            </div>
          );
        })()}

        {/* NEW-C04-08: flat-window range annotation — renders a small
            "range: ±X%" badge in the top-left of the chart area so the
            reader can interpret slope without a misleading-scale axis.
            Only shown when the natural data range is < 2% (< 0.02 in
            ratio units) — i.e. exactly the windows that auto-fit would
            exaggerate into a dramatic-looking move. */}
        {narrowRange && (
          <div
            aria-label={`Narrow range: ±${((naturalRange / 2) * 100).toFixed(2)}%`}
            data-testid="equity-chart-narrow-range"
            className="font-mono"
            style={{
              position: "absolute",
              top: 6,
              left: pad.l + 4,
              fontSize: 10,
              // I2 fix: removed inline fontFamily — use Tailwind `font-mono`
              // class (Geist Mono, per DESIGN.md) to match the rest of the
              // codebase's pattern and avoid a fragile Next.js internal var.
              color: "var(--color-text-muted)",
              background: "var(--color-surface)",
              border: "1px solid var(--color-border)",
              borderRadius: 4,
              padding: "1px 5px",
              pointerEvents: "none",
            }}
          >
            range: ±{((naturalRange / 2) * 100).toFixed(2)}%
          </div>
        )}

        {/* Stale dimmer — Phase 07 / 07-05 / D-10 visual half of the
            stale gate. Only the chart tile carries this; non-chart
            widgets are unaffected.
            ADVERSARIAL-EQ-6 — when `lastSyncAt` is supplied, the copy
            shifts from the static "Data may be stale" to a relative
            "Last updated Xh ago" so the allocator can answer "how
            stale?" without leaving the widget. */}
        {stale && (
          <div
            aria-hidden
            data-testid="equity-chart-stale"
            className="absolute inset-0 flex items-center justify-center bg-page/40 pointer-events-none"
          >
            <span className="rounded-md bg-surface px-3 py-1 text-sm font-medium text-text-secondary shadow-sm">
              {lastSyncAt
                ? `Last updated ${formatRelativeTime(lastSyncAt, clockMs)}`
                : "Data may be stale"}
            </span>
          </div>
        )}
      </div>
      {/* D-08 caption (UI-SPEC "Caption placement"): real wrapping text after the
          chart's relative container, the accessible statement (the svg is
          role="img"). Not a live region: a period change must not announce it. */}
      {marksStartNote && (
        <p data-testid="marks-start-note" className="mt-2 text-caption text-text-secondary">
          {marksStartCaption(marksStartNote.date, true)}
        </p>
      )}
      {marksTrailingSince && (
        <p
          data-testid="marks-trailing-note"
          className="mt-2 text-micro font-mono uppercase tracking-wider text-text-secondary"
        >
          {marksTrailingNote(formatIsoDate(marksTrailingSince))}
        </p>
      )}
      {/* Intraday toggles (1D / 1W) deferred per CONTEXT §deferred */}
    </div>
  );
}

// ---------------------------------------------------------------------------
// LegendSwatch — tiny always-visible legend entry for the series above the
// chart. Separate from TooltipRow because legend rows don't carry values.
// ---------------------------------------------------------------------------
function LegendSwatch({
  color,
  label,
  dashed,
  term,
}: {
  color: string;
  label: string;
  dashed?: boolean;
  /** Form A: the label is a registered term (Phase 201 plan 34, U-27). */
  term?: TermKey;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        color: "var(--color-text-secondary)",
      }}
    >
      <span
        aria-hidden
        style={{
          display: "inline-block",
          width: 14,
          height: 0,
          borderTop: `${dashed ? "1.5px dashed" : "2px solid"} ${color}`,
        }}
      />
      {term ? <Term k={term}>{label}</Term> : label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Tooltip row — small primitive, kept inline so the file stays self-contained
// ---------------------------------------------------------------------------
function TooltipRow({
  label,
  color,
  pct,
  dashed,
}: {
  label: string;
  color: string;
  pct: number;
  dashed?: boolean;
}) {
  const tone = signTone(pct, 2);
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 12,
        marginTop: 2,
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span
          style={{
            width: 8,
            height: 2,
            background: color,
            borderTop: dashed ? `1px dashed ${color}` : undefined,
          }}
        />
        {label}
      </span>
      <span
        style={{
          fontFamily: "var(--font-mono), monospace",
          fontVariantNumeric: "tabular-nums",
          color: toneColor(tone),
          fontWeight: 500,
        }}
      >
        {formatFixedSigned(pct, { dp: 2, suffix: "%", plus: true })}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Default export — WidgetProps adapter consumed via direct import (e.g.
// AllocationDashboardV2 / ScenarioComposer). Reads `equityDailyPoints` from
// the data bag (Phase 07 f7 parallel-prop path). Benchmark + overlays + stale
// forwarded from the data bag too — when not present they default to
// undefined / false.
//
// PR4 #1 — lifts period + customRange + pickerOpen state up here so the
// card header can render `Equity curve` title, legend chips, period
// toggle, and sync stamp on a single row (mirrors the truth screenshot
// from `Allocator Dashboard - Standalone.html`). The inner `EquityChart`
// runs in controlled mode with `hideHeader` / `hideLegend` so its own
// versions of those rows collapse.
// ---------------------------------------------------------------------------

// B21: `EquityChartWidgetData` + the shape's runtime validation now live in
// widget-data.ts (`equityChartWidgetDataSchema`), consumed by the
// `withWidgetBoundary` wrapper at the bottom of this file. The boundary
// validates `data` against the schema (replacing the old inline
// `isEquityChartWidgetData` guard — NEW-C04-05) and, on a non-null malformed
// payload, renders the warm-up empty state + fires ONE deduped Sentry
// breadcrumb (strictly better than the previous console.warn-only path). So the
// inner adapter receives `data` already narrowed to `EquityChartWidgetData`.
function EquityChartWidgetInner({
  data: d,
}: { data: EquityChartWidgetData } & BaseWidgetProps) {
  // Stabilize the array reference so downstream useMemo deps (minDate,
  // periodReturn) don't churn on every render. The `?? []` literal
  // would otherwise build a new empty array each call, defeating
  // memoization and tripping react-hooks/preserve-manual-memoization.
  const equityDailyPoints = useMemo(
    () => d.equityDailyPoints ?? [],
    [d.equityDailyPoints],
  );
  // Schema types btcBenchmark as nullable; the inner chart wants
  // `DailyPoint[] | undefined`. The element shape is structurally identical
  // ({date,value}), so only null needs coercing.
  const benchmark = d.btcBenchmark ?? undefined;
  // Stabilize the array reference (mirrors `equityDailyPoints` above):
  // a bare `?? []` allocates a fresh array each render, bypassing the
  // EquityChart `EMPTY_OVERLAYS` stable-default and churning the
  // enrichedOverlays → overlaySeries → projection memos whenever this
  // wrapper re-renders (e.g. the gated minute tick).
  // The boundary's `equityChartWidgetDataSchema` has already validated each
  // overlay to the `{ id, label, color, points: { date, value }[] }` shape, so
  // the cast to the local nominal `OverlaySeries` is sound — it bridges zod's
  // structurally-loose inferred element type to the inner chart's prop type.
  const overlays = useMemo<OverlaySeries[]>(
    () => (d.equityOverlays ?? []) as OverlaySeries[],
    [d.equityOverlays],
  );
  const stale = d.allKeysStale ?? false;
  const lastSyncAt = d.lastSyncAt ?? null;
  // Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08: the schema carries the start as
  // `unknown` so a malformed value cannot blank this card; the one reader turns
  // it into a real day or null (a reason-only warning for a malformed value).
  const marksStart = useMemo(() => parseMarksStart(d.marksStart), [d.marksStart]);
  const marksTrailingSince = useMemo(
    () => parseMarksStart(d.marksTrailingSince),
    [d.marksTrailingSince],
  );
  const hasBenchmark = !!benchmark && benchmark.length > 0;
  // Phase 115.1 / RD-2 — honest provenance of the equity series. The source is
  // "derived" or absent (first-connect / warm-up payloads omit the equity
  // leaves); with no derived curve there is no provenance line at all, so the
  // surface never claims a source it cannot back (DESIGN.md honesty; Phase 224
  // DEAD-03). The derived label is NEVER given the accent `api_verified`
  // treatment, it renders in muted steady-state copy.
  const isDerivedCurve = d.equityCurveSource === "derived";
  const derivedCurveComputedAt = d.derivedCurveComputedAt ?? null;

  // `now` is null on first render to keep SSR/CSR output identical. The
  // minute tick gates on label change: when the resolved relative-time
  // bucket ("2h ago") would be unchanged, return the previous value so
  // React skips the re-render. Without this gate, mounting EquityChart
  // per strategy in an aggregate-across-strategies view fires N
  // chart-subtree re-renders every minute with no visible change.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    function advance() {
      setNow((prev) => {
        const next = Date.now();
        if (prev === null) return next;
        // The tick must advance when ANY live relative-time label it drives would
        // change bucket. Two labels ride this `now`: the sync stamp (lastSyncAt)
        // AND the 115.1 derived-curve provenance stamp (derivedCurveComputedAt).
        // Watching only lastSyncAt froze the provenance label for up to ~24h when
        // keys were stale (its bucket flips slowly) but the derived curve had just
        // been recomputed — a fresh "just now" stamp stuck reading stale.
        const watchProvenance = isDerivedCurve && derivedCurveComputedAt !== null;
        // Nothing with a live relative-time label to watch → advance (preserves
        // the original !lastSyncAt fast-path).
        if (!lastSyncAt && !watchProvenance) return next;
        const syncChanged =
          !!lastSyncAt &&
          formatRelativeTime(lastSyncAt, prev) !==
            formatRelativeTime(lastSyncAt, next);
        const provenanceChanged =
          isDerivedCurve &&
          derivedCurveComputedAt !== null &&
          formatRelativeTime(derivedCurveComputedAt, prev) !==
            formatRelativeTime(derivedCurveComputedAt, next);
        return syncChanged || provenanceChanged ? next : prev;
      });
    }
    // setTimeout(0) defers the first set out of the render commit phase
    // (satisfies react-hooks/set-state-in-effect).
    const tick = setTimeout(advance, 0);
    const interval = setInterval(advance, 60_000);
    return () => {
      clearTimeout(tick);
      clearInterval(interval);
    };
  }, [lastSyncAt, derivedCurveComputedAt, isDerivedCurve]);
  // B14 / NEW-C09-04 (H-1226): pass the minute-tick `now` (null on first
  // render) so the resolved relative-time copy updates live; the shared
  // `syncStampLabel` owns the never-synced / stale / fresh copy rules.
  const syncStampCopy = syncStampLabel(lastSyncAt, stale, now);

  // Phase 115.1 / RD-2 — muted provenance copy for the equity series. Derived:
  // an honest description of the basis + a muted relative freshness stamp gated
  // on `now` (SSR/CSR parity, mirroring syncStampLabel's nowMs===null branch).
  // It carries no accent/`api_verified` treatment, and without a derived curve
  // nothing is rendered.
  const provenanceLabel = "Derived from per-key returns + flows";
  const provenanceFreshness =
    isDerivedCurve && derivedCurveComputedAt && now !== null
      ? formatRelativeTime(derivedCurveComputedAt, now)
      : null;

  const [period, setPeriod] = useState<Period>(DEFAULT_PERIOD);
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const anchored = useMemo(
    () => anchorFromFirstPositive(equityDailyPoints),
    [equityDailyPoints],
  );

  // CustomRangePicker `min` — first f7-anchored date so the picker can't
  // resolve into the leading-zero warmup window. H-1224 c9: build via the
  // local-midnight convention (NOT `new Date(parseISO(...))`, a UTC epoch)
  // so the picker — which reads `min` with local-time accessors — agrees
  // with this bound for users west of UTC instead of landing one day early.
  // H-1227: the empty fallback is localMidnightToday() (NOT a wall-clock
  // `new Date()`). Unlike the in-component EquityChart picker, this widget-level
  // picker is NOT behind the `if (!projection) return` guard — the CUSTOM
  // button is live even on a first-connect card with `equityDailyPoints: []`.
  // A wall-clock `new Date()` (e.g. 14:30) would exceed `max=localMidnightToday()`
  // (00:00), inverting min>max and rendering a fully dead popover (every cell
  // disabled, Apply stuck). Anchoring min to today-midnight keeps min<=max so
  // the no-data CUSTOM popover is at least openable on today.
  const minDate = useMemo(
    () =>
      anchored.length > 0
        ? localDateFromISO(anchored[0].date)
        : localMidnightToday(),
    [anchored],
  );

  // Period total return for the always-visible summary chip in the
  // card header. NULL when there's not enough data to draw a window
  // (the chip simply doesn't render). The `Number.isFinite(last)`
  // guard catches a corrupt trailing point that the f7 anchor's
  // `value > 0` predicate doesn't strip — without it the chip would
  // render 'NaN%' to the allocator.
  const periodReturn = useMemo<number | null>(() => {
    if (anchored.length === 0) return null;
    const window = sliceByPeriod(anchored, period, customRange);
    if (window.length === 0) return null;
    const base = window[0].value;
    const last = window[window.length - 1].value;
    if (!Number.isFinite(base) || base <= 0) return null;
    if (!Number.isFinite(last)) return null;
    return last / base - 1;
  }, [anchored, period, customRange]);

  const handlePeriodClick = (p: Period) => {
    if (p === "CUSTOM") {
      setPickerOpen(true);
      return;
    }
    setPeriod(p);
    setCustomRange(null);
  };

  const applyCustom = (range: CustomRange) => {
    setCustomRange(range);
    setPeriod("CUSTOM");
    setPickerOpen(false);
  };

  // Phase 11 / UI-BLOCK-01 — wire WidgetState v2 behind the feature flag.
  // EquityChartWidget delegates its empty branch ("Equity data warming
  // up") to the inner <EquityChart> component so the card title +
  // period toggle + sync stamp survive even when data is empty. Per
  // the UI-BLOCK-01 contract we forward the existing render through
  // <WidgetState mode="success"> when the flag is ON to prove the
  // primitive is consumed in production. The internal empty state
  // render is owned by <EquityChart> and not duplicated here.
  const v2 = isWidgetStateV2Enabled();
  const card = (
    <div
      role="region"
      aria-label="Equity curve"
      style={{
        background: "var(--color-surface)",
        border: "1px solid var(--color-border)",
        borderRadius: "0.25rem",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          padding: "10px 14px 8px",
          borderBottom: "1px solid var(--color-border)",
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            minWidth: 0,
          }}
        >
          <h3
            className="text-sm font-semibold uppercase tracking-wider text-text-primary"
            style={{ margin: 0 }}
          >
            Equity curve
          </h3>
          <div
            aria-label="Series legend"
            className="text-[11px] text-text-muted"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <HeaderLegendSwatch
              color="var(--color-chart-strategy)"
              label="Allocation"
            />
            {hasBenchmark && (
              <HeaderLegendSwatch
                color="var(--color-chart-benchmark)"
                label="BTC"
                dashed
              />
            )}
            {overlays.map((o) => (
              <HeaderLegendSwatch
                key={o.id}
                color={o.color}
                label={o.label}
              />
            ))}
          </div>
          {/* Phase 115.1 / RD-2 — honest provenance of the equity series.
              Muted micro copy per DESIGN.md (steady-state, honest-empty).
              Rendered ONLY for a derived curve: with no derived source there is
              nothing to attribute, and a false source line is worse than none
              (Phase 224 DEAD-03). Never accent/`api_verified`-styled. */}
          {isDerivedCurve && (
            <div
              data-testid="equity-provenance"
              data-source="derived"
              className="text-[10px] font-mono uppercase tracking-[0.14em] text-text-muted"
              title={
                // L2: gate the toLocaleString() title on `now !== null` exactly
                // like the visible provenanceFreshness text below. toLocaleString is
                // timezone/locale-dependent, so an UNGATED title renders a different
                // string on the server (UTC) vs the client → a hydration attribute
                // mismatch. On the first render (now === null, SSR/CSR parity) the
                // title is absent; it appears after mount.
                derivedCurveComputedAt && now !== null
                  ? formatDayTime(derivedCurveComputedAt)
                  : undefined
              }
            >
              {provenanceLabel}
              {provenanceFreshness ? ` · updated ${provenanceFreshness}` : ""}
            </div>
          )}
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div
            role="tablist"
            aria-label="Period"
            style={{
              display: "flex",
              gap: 4,
              position: "relative",
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            {PERIODS.map((p) => {
              const active = period === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handlePeriodClick(p)}
                  className={
                    "cursor-pointer px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider rounded-sm border transition-colors tabular-nums " +
                    (active
                      ? "bg-accent text-white border-accent"
                      : "bg-surface-subtle text-text-2 border-border hover:bg-surface")
                  }
                >
                  {periodText(p, anchored)}
                </button>
              );
            })}
            {pickerOpen && (
              <CustomRangePicker
                isOpen={pickerOpen}
                onClose={() => setPickerOpen(false)}
                onApply={applyCustom}
                min={minDate}
                // NEW-C23-02: local today-midnight (consistent with the
                // localDateFromISO convention used for `min`) so day counts
                // and disabled-cell comparisons are time-of-day immune.
                max={localMidnightToday()}
                initialRange={customRange}
              />
            )}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
          }}
        >
          {/* ADVERSARIAL-EQ-5 — always-visible period return summary so
              the allocator doesn't need to hover or read the y-axis to
              know "where the line ends up". Sits at the right edge of
              the card header next to the sync stamp. Hidden when the
              equity series doesn't yet have enough data to compute a
              window return (the chart itself still renders the
              warm-up placeholder). */}
          {periodReturn != null && (
            <div
              aria-label={`Return over ${periodText(period, anchored)}`}
              className="flex items-baseline gap-1 font-mono tabular-nums"
            >
              <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-text-muted">
                {periodText(period, anchored)}
              </span>
              <span
                className="text-sm font-semibold tabular-nums"
                style={{
                  color: toneColor(signTone(periodReturn, 2, 100)),
                }}
              >
                {formatFixedSigned(periodReturn, { dp: 2, scale: 100, suffix: "%", plus: true })}
              </span>
            </div>
          )}
          <div
            className="text-[10px] font-mono uppercase tracking-[0.14em] text-text-muted"
            title={
              lastSyncAt
                ? formatDayTime(lastSyncAt)
                : undefined
            }
          >
            {syncStampCopy}
          </div>
        </div>
      </div>
      <div style={{ padding: "10px 14px 14px" }}>
        <EquityChart
          equityDailyPoints={equityDailyPoints}
          benchmark={benchmark}
          overlays={overlays}
          stale={stale}
          period={period}
          onPeriodChange={setPeriod}
          customRange={customRange}
          onCustomRangeChange={setCustomRange}
          lastSyncAt={lastSyncAt}
          marksStart={marksStart}
          marksTrailingSince={marksTrailingSince}
          nowMs={now}
          hideHeader
          hideLegend
        />
      </div>
    </div>
  );

  if (v2) {
    return <WidgetState mode="success">{card}</WidgetState>;
  }
  return card;
}

function HeaderLegendSwatch({
  color,
  label,
  dashed,
}: {
  color: string;
  label: string;
  dashed?: boolean;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
      }}
    >
      <span
        aria-hidden
        style={{
          display: "inline-block",
          width: 14,
          height: 0,
          borderTop: `${dashed ? "1.5px dashed" : "2px solid"} ${color}`,
        }}
      />
      {label}
    </span>
  );
}

// B21: validate the dashboard payload against the equity-chart contract and
// contain any render throw before it reaches the factsheet Overview shell.
// AllocationDashboardV2 imports this module's default directly. `onInvalid:
// "empty"` — a structurally-malformed/warming payload reads as "Equity data
// warming up" (matching the prior isEquityChartWidgetData → {} fallback), not an
// error card; an empty `equityDailyPoints: []` still PASSES the schema and flows
// to the inner adapter, so the real first-connect warm-up keeps its full card.
export default withWidgetBoundary(
  equityChartWidgetDataSchema,
  EquityChartWidgetInner,
  {
    area: "equity-chart",
    onInvalid: "empty",
    empty: { title: "Equity data warming up" },
  },
);
