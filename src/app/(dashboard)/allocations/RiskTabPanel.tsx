"use client";

import { Suspense } from "react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { WIDGET_COMPONENTS, type WidgetId } from "./widgets";
import { bookRiskInput } from "./widgets/lib/book-risk-input";
import { Skeleton } from "@/components/ui/Skeleton";
import { formatDay } from "@/lib/utils";

/**
 * Phase 198 plan 06 (D-02) — the Overview Risk section's widget grid.
 *
 * Phase 09.1 D-06 made this the Risk tab body; the tab is retired (198 D-02)
 * and its six widgets now render in `<section id="risk">` of the Overview.
 * Curated 6-widget grid via WIDGET_COMPONENTS (no new widgets — picker
 * rendering only). Order matches the planning §D-06 list.
 *
 * The gate lives in the Overview, not here (RESEARCH P5): the Overview's ONE
 * `historyGate` call decides the whole page, and this grid is mounted only by
 * its "ready" branch, so the page and the Risk section can never disagree. The
 * panel no longer gates itself; rendered on its own it draws the grid for
 * whatever payload it is handed, so a caller must not mount it over a history
 * the gate holds back.
 *
 * Each tile carries `data-widget-id` so a future IntersectionObserver
 * (Plan 05 in the AllocationDashboardV2 root) can fire `widget_viewed`
 * analytics for these widgets too.
 */

interface RiskTile {
  // H-0157 / M-1096: typed against WidgetId, so the panel can only list ids that
  // exist in WIDGET_COMPONENTS: a typo is a compile error, not a runtime tile.
  id: WidgetId;
  title: string;
  /** What the figures count, in one short line. */
  unit: string;
  /**
   * The chart is drawn with `height="100%"`, which is zero unless an ancestor
   * has a height. The tile body owns it.
   */
  chart?: true;
  /** Reads the book's own return series, so its last day dates the tile. */
  dated?: true;
}

const RISK_TILES: readonly RiskTile[] = [
  { id: "var-expected-shortfall", title: "Value at risk", unit: "One-day return", dated: true },
  { id: "tail-risk", title: "Tail risk", unit: "Days by size of loss", chart: true, dated: true },
  { id: "risk-decomposition", title: "Risk by strategy", unit: "Share of total risk", chart: true },
  { id: "alpha-beta-decomposition", title: "Alpha and beta", unit: "Against BTC", chart: true },
  { id: "regime-detector", title: "Return trend", unit: "50-day against 200-day average", dated: true },
  { id: "correlation-matrix", title: "Correlation", unit: "Daily returns, pair by pair" },
];

export function RiskTabPanel(props: MyAllocationDashboardPayload) {
  // Every widget reads the book the Overview charts, through the one adapter.
  const data = bookRiskInput(props);
  const lastDay = data.compositeReturns.at(-1)?.date;
  return (
    <div
      data-tab-panel="risk"
      className="grid grid-cols-1 gap-4 lg:grid-cols-2"
    >
      {RISK_TILES.map(({ id, title, unit, chart, dated }) => {
        const Component = WIDGET_COMPONENTS[id];
        return (
          <section
            key={id}
            data-widget-id={id}
            aria-labelledby={`risk-tile-${id}`}
            className="flex min-w-0 flex-col border border-border bg-surface"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-3">
              <h3
                id={`risk-tile-${id}`}
                className="text-micro font-mono uppercase tracking-[0.18em] text-text-muted"
              >
                {title}
              </h3>
              <p className="text-micro font-mono text-text-muted">
                {unit}
                {dated && lastDay ? ` · to ${formatDay(lastDay)}` : ""}
              </p>
            </div>
            <div className={`p-4 ${chart ? "h-64" : "min-h-40 flex-1"}`}>
              <Suspense
                fallback={
                  <div className="h-full" role="status">
                    <span className="sr-only">Loading {title}</span>
                    <Skeleton className="h-32 w-full" />
                  </div>
                }
              >
                <Component
                  // B21: `data` is `unknown` on WidgetProps; each widget validates
                  // it through its own schema, so the adapted payload passes as-is
                  // (no `as any` escape hatch).
                  // H-0076: width/height omitted — widgets size via ResponsiveContainer.
                  data={data}
                  timeframe="1YTD"
                />
              </Suspense>
            </div>
          </section>
        );
      })}
    </div>
  );
}
