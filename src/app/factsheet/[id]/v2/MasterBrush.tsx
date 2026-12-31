"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { usePayload, useXRange } from "./factsheet-context";
import { useBasisSeriesView, useRangeGesture } from "./basis-context";
import { ResponsiveChartFrame, useChartWidth } from "@/components/ResponsiveChartFrame";
import { ChartHintContext } from "./chart-hint";
import { fitTickLabel, thinDateTicks } from "@/lib/chart-ticks";
import { formatDay } from "@/lib/utils";

/**
 * Master brush — a mini equity-curve overview pinned above the chart stack.
 *
 * Behavior:
 *   - Renders the full-history strategy equity in a 60px tall sparkline.
 *   - A draggable translucent window overlays the current xRange.
 *   - Drag inside the window → pan xRange.
 *   - Drag a left/right edge handle → resize xRange.
 *   - Click outside the window → re-anchor the window at click point,
 *     preserving its current width.
 *   - Double-click anywhere → reset to full range.
 *   - Keyboard: each handle is a slider (arrows move it one day, Page Up / Page Down 30 days,
 *     Home and End go as far as the other handle or the record allows).
 *
 * Bidirectional: any chart that changes xRange via context re-paints the
 * brush window without a round-trip, since context is the single source of
 * truth for the visible window.
 */

const INITIAL_W = 900;
const VB_H = 64;
const PAD = { top: 6, right: 8, bottom: 18, left: 8 };
const PLOT_H = VB_H - PAD.top - PAD.bottom;
const HANDLE_W = 8; // visible handle width
// Hit-test radius for handles, wider than the visible handle so touch users get a 44 px target.
const HANDLE_HIT_W = 22;
const MIN_VISIBLE = 5;

export function MasterBrush() {
  // Phase 196 (D-04): the brush has no hint of its own; in the document layout it points at the
  // page's one chart hint. Absent (the full layout) it carries no description, as before.
  const sharedHintId = useContext(ChartHintContext);
  // F2 (phase 103, MTM-follow): route the sparkline equity, the date axis, the
  // window edge labels AND the emitted xRange indices through the basis view so
  // the brush follows the active basis. Under cash (or an absent MTM bundle)
  // `useBasisSeriesView` returns the payload BY REFERENCE, so the sparkline, the
  // year ticks, the "Timeline start → end" labels and the drag index space are
  // byte-identical to today (SC-4). Under mark_to_market it swaps in the bundle's
  // MTM `strategyEquity`/`dates`, so (1) the sparkline is the MTM equity, (2) the
  // window labels + emitted xRange ride the MTM axis (matching the MTM-following
  // TimeSeriesChart — no more cash-index-on-MTM-axis mislabel), and (3) the drag
  // math's `n` is the MTM axis length, so under an MTM axis LONGER than cash the
  // recent MTM days are reachable (the factsheet-context setXRange clamp was
  // widened to the longer axis to admit those indices). This is why MasterBrush
  // is UNFROZEN in phase-52-frozen-spine-guards.test.ts.
  const payload = useBasisSeriesView(usePayload());
  const { xRange, setXRange, resetXRange } = useXRange();
  // 169.1 review MD-01: a drag holds the KPI strip and the rail on the range it
  // started on, so they derive once on release, not once per pointer move. Every
  // way a drag stops ends the hold (pointer up / cancel / lost capture route to
  // onPointerUp; the effect below covers an unmount mid-drag).
  const { begin: beginGesture, end: endGesture } = useRangeGesture();
  useEffect(() => endGesture, [endGesture]);
  const { ref: widthRef, width } = useChartWidth(INITIAL_W);
  const plotW = width - PAD.left - PAD.right;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const frameRef = useCallback(
    (el: SVGSVGElement | null) => {
      svgRef.current = el;
      return widthRef(el);
    },
    [widthRef],
  );
  const [focused, setFocused] = useState<"start" | "end" | null>(null);
  const dragRef = useRef<
    | { mode: "pan" | "left" | "right" | "select"; startVbX: number; startRange: readonly [number, number] }
    | null
  >(null);
  // isDragging mirrors dragRef as React state so the cursor swap actually
  // re-renders — ref mutation alone never triggers React. (H3 fix)
  const [isDragging, setIsDragging] = useState(false);

  const n = payload.dates.length;
  const eq = payload.strategyEquity;
  const wipedAt = payload.wipedOutOn != null ? payload.dates.indexOf(payload.wipedOutOn) : -1;

  // Sparkline path on log y-scale — equity growth is multiplicative so log
  // keeps early-period detail visible alongside late-period gains.
  const path = useMemo(() => {
    if (eq.length < 2) return "";
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of eq) {
      if (!Number.isFinite(v) || v <= 0) continue;
      const lv = Math.log(v);
      if (lv < lo) lo = lv;
      if (lv > hi) hi = lv;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo === hi) {
      lo = 0;
      hi = 1;
    }
    const parts: string[] = [];
    for (let i = 0; i < eq.length; i++) {
      const v = eq[i];
      // D-51: a total loss has no logarithm; its line drops to the bottom edge that day.
      const lost = v === 0 && i === wipedAt;
      if (!Number.isFinite(v) || (v <= 0 && !lost)) continue;
      const x = PAD.left + (i / (eq.length - 1)) * plotW;
      const y = lost ? PAD.top + PLOT_H : PAD.top + (1 - (Math.log(v) - lo) / (hi - lo)) * PLOT_H;
      parts.push(`${parts.length === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return parts.join(" ");
  }, [eq, plotW, wipedAt]);

  const idxToX = useCallback(
    (i: number) => PAD.left + (n > 1 ? i / (n - 1) : 0) * plotW,
    [n, plotW],
  );
  const xToIdx = useCallback(
    (vbX: number) => {
      if (n < 2) return 0;
      const t = (vbX - PAD.left) / plotW;
      return Math.max(0, Math.min(n - 1, Math.round(t * (n - 1))));
    },
    [n, plotW],
  );

  const [xs, xe] = xRange;
  const winLeftPx = idxToX(xs);
  const winRightPx = idxToX(xe);
  const winWidthPx = Math.max(2, winRightPx - winLeftPx);

  const clientToVbX = useCallback(
    (clientX: number, rect: DOMRect): number => ((clientX - rect.left) / rect.width) * width,
    [width],
  );

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.button !== 0) return;
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const vbX = clientToVbX(e.clientX, rect);
      e.currentTarget.setPointerCapture(e.pointerId);
      // Before any setXRange below, so the hold is the range the strip shows now.
      beginGesture(xRange);
      // Hit-test handles first, then window body, then plot background. Inside the window a handle
      // takes at most a third of it, so a narrow window can still be panned and both ends grabbed.
      const inner = Math.min(HANDLE_HIT_W, winWidthPx / 3);
      const onHandle = (px: number, inward: number) => {
        const d = (vbX - px) * inward;
        return d >= -HANDLE_HIT_W && d <= inner;
      };
      if (onHandle(winLeftPx, 1)) {
        dragRef.current = { mode: "left", startVbX: vbX, startRange: xRange };
      } else if (onHandle(winRightPx, -1)) {
        dragRef.current = { mode: "right", startVbX: vbX, startRange: xRange };
      } else if (vbX > winLeftPx && vbX < winRightPx) {
        dragRef.current = { mode: "pan", startVbX: vbX, startRange: xRange };
      } else {
        // Outside the window: re-anchor a NEW selection of the same width
        // centred on the click point. Single-click jump, no drag required.
        const span = xe - xs;
        const center = xToIdx(vbX);
        let s = Math.max(0, center - Math.floor(span / 2));
        const eN = Math.min(n - 1, s + span);
        if (eN === n - 1) s = Math.max(0, eN - span);
        setXRange([s, eN]);
        dragRef.current = { mode: "select", startVbX: vbX, startRange: [s, eN] as const };
      }
      setIsDragging(true);
    },
    [winLeftPx, winRightPx, winWidthPx, xRange, xs, xe, n, setXRange, xToIdx, beginGesture, clientToVbX],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (!dragRef.current) return;
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const vbX = clientToVbX(e.clientX, rect);
      const dVb = vbX - dragRef.current.startVbX;
      const dIdx = Math.round((dVb / plotW) * (n - 1));
      const [s0, e0] = dragRef.current.startRange;
      let s = s0;
      let eN = e0;
      switch (dragRef.current.mode) {
        case "pan": {
          s = s0 + dIdx;
          eN = e0 + dIdx;
          if (s < 0) { eN -= s; s = 0; }
          if (eN > n - 1) { s -= eN - (n - 1); eN = n - 1; }
          break;
        }
        case "left": {
          s = Math.max(0, Math.min(e0 - (MIN_VISIBLE - 1), s0 + dIdx));
          break;
        }
        case "right": {
          eN = Math.min(n - 1, Math.max(s0 + (MIN_VISIBLE - 1), e0 + dIdx));
          break;
        }
        case "select": {
          // Re-anchor: window grows/shrinks around the original click point.
          const center = xToIdx(dragRef.current.startVbX);
          const half = Math.max(MIN_VISIBLE, Math.abs(dIdx));
          s = Math.max(0, center - half);
          eN = Math.min(n - 1, center + half);
          break;
        }
      }
      setXRange([s, eN]);
    },
    [n, plotW, setXRange, xToIdx, clientToVbX],
  );

  const onPointerUp = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      dragRef.current = null;
      setIsDragging(false);
      endGesture();
    }
  }, [endGesture]);

  const onDoubleClick = useCallback(() => {
    resetXRange();
  }, [resetXRange]);

  // Q S26: the range by keyboard. A handle stops where dragging it would: at the record's end, or
  // MIN_VISIBLE days from the other handle.
  const onHandleKey = (which: "start" | "end") => (e: ReactKeyboardEvent<SVGGElement>) => {
    const [min, max] = which === "start" ? [0, xe - (MIN_VISIBLE - 1)] : [xs + (MIN_VISIBLE - 1), n - 1];
    const at = which === "start" ? xs : xe;
    const to: Record<string, number> = {
      ArrowLeft: at - 1,
      ArrowDown: at - 1,
      ArrowRight: at + 1,
      ArrowUp: at + 1,
      PageDown: at - 30,
      PageUp: at + 30,
      Home: min,
      End: max,
    };
    if (!(e.key in to)) return;
    e.preventDefault();
    if (max < min) return;
    // Held like a drag: the figures follow once the key is released, not at every repeat.
    if (!e.repeat) beginGesture(xRange);
    const next = Math.max(min, Math.min(max, to[e.key]));
    setXRange(which === "start" ? [next, xe] : [xs, next]);
  };

  // Date labels at the brush window edges so the user always sees the absolute
  // boundaries of what's selected, not just the relative slider position.
  const startDate = payload.dates[xs] ?? "—";
  const endDate = payload.dates[xe] ?? "—";
  const handles = [
    { which: "start" as const, label: "First day shown", x: winLeftPx, at: xs, date: startDate, min: 0, max: xe },
    { which: "end" as const, label: "Last day shown", x: winRightPx, at: xe, date: endDate, min: xs, max: Math.max(0, n - 1) },
  ];

  return (
    <section
      className="mt-6 border border-border bg-surface p-2"
      aria-label="Timeline"
    >
      <div className="flex items-baseline justify-between px-1 pb-1 text-[10px] font-mono uppercase tracking-[0.18em] text-text-muted">
        <span>Timeline</span>
        <span className="normal-case tracking-normal text-text-2">
          {formatDay(startDate)} – {formatDay(endDate)}
        </span>
      </div>
      <ResponsiveChartFrame
        ref={frameRef}
        width={width}
        height={VB_H}
        atWidth
        className="touch-pan-y select-none"
        style={{ cursor: isDragging ? "grabbing" : "default" }}
        // A group, not an image: an image hides the two sliders inside it from assistive technology.
        role="group"
        aria-label="Timeline: choose the days the page shows"
        aria-describedby={sharedHintId ?? undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        {/* Plot background */}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={plotW}
          height={PLOT_H}
          fill="var(--color-surface-subtle, #FBFCFD)"
        />
        {/* Sparkline */}
        <path d={path} fill="none" stroke="var(--color-accent)" strokeWidth={1.4} strokeLinejoin="round" />
        {/* Unselected dimming on the left + right of the window */}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={Math.max(0, winLeftPx - PAD.left)}
          height={PLOT_H}
          fill="var(--color-text)"
          fillOpacity={0.08}
        />
        <rect
          x={winRightPx}
          y={PAD.top}
          width={Math.max(0, PAD.left + plotW - winRightPx)}
          height={PLOT_H}
          fill="var(--color-text)"
          fillOpacity={0.08}
        />
        {/* Window outline */}
        <rect
          x={winLeftPx}
          y={PAD.top}
          width={winWidthPx}
          height={PLOT_H}
          fill="var(--color-accent)"
          fillOpacity={0.06}
          stroke="var(--color-accent)"
          strokeWidth={1}
          style={{ cursor: "grab" }}
        />
        {handles.map((h) => (
          <g
            key={h.which}
            role="slider"
            tabIndex={0}
            aria-label={h.label}
            aria-valuemin={h.min}
            aria-valuemax={h.max}
            aria-valuenow={h.at}
            aria-valuetext={formatDay(h.date)}
            onKeyDown={onHandleKey(h.which)}
            onFocus={(e) => setFocused(e.currentTarget.matches(":focus-visible") ? h.which : null)}
            onKeyUp={endGesture}
            onBlur={() => {
              setFocused(null);
              endGesture();
            }}
            style={{ outline: "none", cursor: "ew-resize" }}
          >
            {focused === h.which && (
              <rect
                data-testid="brush-focus-ring"
                x={h.x - HANDLE_W / 2 - 3}
                y={PAD.top + PLOT_H / 2 - 13}
                width={HANDLE_W + 6}
                height={26}
                rx={3}
                fill="var(--color-surface)"
                stroke="var(--color-accent)"
                strokeWidth={2}
              />
            )}
            <rect x={h.x - 1} y={PAD.top} width={2} height={PLOT_H} fill="var(--color-accent)" />
            <rect
              x={h.x - HANDLE_W / 2}
              y={PAD.top + PLOT_H / 2 - 10}
              width={HANDLE_W}
              height={20}
              rx={1}
              fill="var(--color-accent)"
            />
          </g>
        ))}
        {/* X-axis baseline + sparse year ticks */}
        <line
          x1={PAD.left}
          x2={PAD.left + plotW}
          y1={PAD.top + PLOT_H}
          y2={PAD.top + PLOT_H}
          stroke="var(--color-text)"
          strokeWidth={1}
        />
        {thinDateTicks(yearTicks(payload.dates), idxToX, 10).map(t => {
          // Phase 170.1.3 (D-02, D-03a): a year tick on the viewBox's edge anchors inward so
          // its box stays inside the svg ("2025" was drawn "025"). A tick that fits keeps
          // "middle" and its x. The tick mark itself stays on the date.
          const label = fitTickLabel(idxToX(t.idx), t.label, 10, 0, width);
          return (
            <g key={`y-${t.idx}`}>
              <line
                x1={idxToX(t.idx)}
                x2={idxToX(t.idx)}
                y1={PAD.top + PLOT_H}
                y2={PAD.top + PLOT_H + 3}
                stroke="var(--color-text-muted)"
                strokeWidth={1}
              />
              <text
                x={label.x}
                y={PAD.top + PLOT_H + 12}
                textAnchor={label.textAnchor}
                fontSize={10}
                fontFamily="var(--font-mono)"
                fill="var(--color-text-muted)"
              >
                {t.label}
              </text>
            </g>
          );
        })}
      </ResponsiveChartFrame>
    </section>
  );
}

function yearTicks(dates: string[]): { idx: number; label: string }[] {
  if (dates.length === 0) return [];
  const out: { idx: number; label: string }[] = [];
  let lastYr = "";
  for (let i = 0; i < dates.length; i++) {
    const yr = dates[i].slice(0, 4);
    if (yr !== lastYr) {
      out.push({ idx: i, label: yr });
      lastYr = yr;
    }
  }
  return out;
}
