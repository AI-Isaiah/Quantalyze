"use client";

import { forwardRef, useCallback, useRef, useState, type CSSProperties, type ReactNode, type SVGProps } from "react";
import { flushSync } from "react-dom";

/**
 * Letter portrait less the tear sheet's 1in margins, in CSS px. A chart is redrawn at this width
 * for paper, where a layout no script can measure in time replaces the one on screen.
 */
export const PRINT_CHART_W = 624;

// A chart that `LazyMount` mounts during `beforeprint` attaches too late to hear that event, so it
// asks here. Capture listeners run first.
let printing = false;
if (typeof window !== "undefined") {
  window.addEventListener("beforeprint", () => void (printing = true), { capture: true });
  window.addEventListener("afterprint", () => void (printing = false), { capture: true });
}

/**
 * The width a chart draws at: its own rendered width, so one drawing unit is one CSS pixel and a
 * 10 px label is 10 px on a phone, a tablet and a desktop (Phase 313). Pass `ref` and `width` to a
 * `ResponsiveChartFrame` with `atWidth`; its height is fixed, so nothing moves when the measured
 * width replaces `initial`, which is what the server and the first client render draw.
 */
export function useChartWidth(initial: number) {
  const [width, setWidth] = useState(initial);
  const onScreen = useRef(initial);
  const ref = useCallback((el: SVGSVGElement | null) => {
    if (!el) return;
    let onPaper = printing;
    if (onPaper) setWidth(PRINT_CHART_W);
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (onPaper || w <= 0) return;
      onScreen.current = w;
      setWidth(w);
    };
    const toPaper = () => {
      onPaper = true;
      flushSync(() => setWidth(PRINT_CHART_W));
    };
    const toScreen = () => {
      onPaper = false;
      measure();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("beforeprint", toPaper);
    window.addEventListener("afterprint", toScreen);
    return () => {
      observer.disconnect();
      window.removeEventListener("beforeprint", toPaper);
      window.removeEventListener("afterprint", toScreen);
    };
  }, []);
  /** Draw at `w`, read the result with `take`, and go back, all before the browser paints. */
  const withWidth = useCallback(<T,>(w: number, take: () => T): T => {
    flushSync(() => setWidth(w));
    try {
      return take();
    } finally {
      flushSync(() => setWidth(onScreen.current));
    }
  }, []);
  return { ref, width, withWidth };
}

/**
 * Phase 44 / A11Y-02 — the reusable responsive SVG container recipe.
 *
 * Extracted VERBATIM from `TimeSeriesChart` (factsheet/[id]/v2/TimeSeriesChart.tsx)
 * so phases 47/48 can wrap 16+ bespoke SVG charts off ONE responsive recipe
 * instead of re-deriving the viewBox / preserveAspectRatio / aspect-ratio math
 * per chart.
 *
 * The responsive core that MUST stay byte-identical to TimeSeriesChart's `<svg>`:
 *  - `viewBox="0 0 {width} {height}"`
 *  - `preserveAspectRatio="xMidYMid meet"` — `meet` preserves the chart's natural
 *    aspect (text + axis spacing stays proportional); paired with the CSS
 *    `aspect-ratio` below the container height tracks width with no letterbox.
 *  - className prefixed with the load-bearing responsive classes `block w-full`,
 *    caller classes appended verbatim.
 *  - `style` carrying `aspectRatio: "{width} / {height}"`, `maxHeight: {height}`,
 *    `width: "100%"`, `height: "auto"` (caller style spread last so callers can
 *    add keys without losing the responsive ones unless they explicitly override).
 *
 * Everything else (ref, the 7 pointer/key handlers, role, aria-*, tabIndex,
 * focusable, the chart-specific className tail, children) passes straight
 * through via `...rest`, so the frame is a drop-in replacement that produces the
 * identical SVG DOM.
 */
export interface ResponsiveChartFrameProps
  extends Omit<SVGProps<SVGSVGElement>, "viewBox" | "preserveAspectRatio" | "width" | "height"> {
  /** viewBox width (e.g. TimeSeriesChart's VB_W = 880). */
  width: number;
  /** viewBox height (e.g. TimeSeriesChart's config.height ?? 280). */
  height: number;
  /**
   * The drawing is as wide as its box (`useChartWidth`): the height is fixed in CSS px instead of
   * scaling with the width. Paper keeps the drawing's own ratio (globals.css, `@media print`).
   */
  atWidth?: boolean;
  /** Chart-specific classes appended after the responsive `block w-full` core. */
  className?: string;
  /** Extra inline style merged AFTER the responsive style keys. */
  style?: CSSProperties;
  children?: ReactNode;
}

export const ResponsiveChartFrame = forwardRef<SVGSVGElement, ResponsiveChartFrameProps>(
  ({ width, height, atWidth, className, style, children, ...rest }, ref) => {
    return (
      <svg
        ref={ref}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        className={`block w-full ${className ?? ""}`.trim()}
        style={
          atWidth
            ? { width: "100%", height, ...style }
            : { aspectRatio: `${width} / ${height}`, maxHeight: height, width: "100%", height: "auto", ...style }
        }
        {...rest}
      >
        {children}
      </svg>
    );
  },
);

ResponsiveChartFrame.displayName = "ResponsiveChartFrame";
