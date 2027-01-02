"use client";

import { Suspense } from "react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { WIDGET_COMPONENTS, type WidgetId } from "./widgets";
import { bookRiskInput } from "./widgets/lib/book-risk-input";
import { ClosedRow } from "@/components/ui/ClosedRow";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";

/**
 * The body of the Overview's Risk panel (design build step 7): the drawdown and what one day can
 * lose side by side, and the rest behind one closed line.
 *
 * The gate lives in the Overview, not here (198 RESEARCH P5): the Overview's ONE `historyGate`
 * call decides the whole page, and this body is mounted only by its "ready" branch. Rendered on
 * its own it draws whatever payload it is handed, so a caller must not mount it over a history
 * the gate holds back. Each strategy's share of the risk stands in "AUM by strategy".
 */

interface RiskTile {
  // H-0157 / M-1096: typed against WidgetId, so the panel can only list ids that
  // exist in WIDGET_COMPONENTS: a typo is a compile error, not a runtime tile.
  id: WidgetId;
  title: string;
  /** What the figures count, in one short line. */
  unit?: string;
  /**
   * The chart is drawn with `height="100%"`, which is zero unless an ancestor
   * has a height. The tile body owns it.
   */
  chart?: true;
  /** Takes the row alone: the third tile of a two-column grid. */
  wide?: true;
}

const OPEN_TILES: readonly RiskTile[] = [
  { id: "book-drawdown", title: "Drawdown from the last high" },
  { id: "var-expected-shortfall", title: "One day" },
];

const MORE_TILES: readonly RiskTile[] = [
  { id: "alpha-beta-decomposition", title: "Alpha and beta", unit: "Against BTC", chart: true },
  { id: "regime-detector", title: "Return trend", unit: "50-day against 200-day average" },
  { id: "correlation-matrix", title: "How the returns move together", unit: "Correlation, pair by pair", wide: true },
];

export function RiskTabPanel(props: MyAllocationDashboardPayload) {
  // Every widget reads the book the Overview charts, through the one adapter.
  const data = {
    ...bookRiskInput(props),
    drawdownLimit: props.mandate?.max_drawdown_tolerance ?? null,
  };
  const tile = ({ id, title, unit, chart, wide }: RiskTile) => {
    const Component = WIDGET_COMPONENTS[id];
    return (
      <section
        key={id}
        aria-labelledby={`risk-${id}`}
        data-widget-id={id}
        className={cn("min-w-0 bg-surface px-4 py-3 max-sm:py-4", wide && "@3xl:col-span-2")}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 id={`risk-${id}`} className="text-h3 font-semibold text-text-primary">
            {title}
          </h3>
          {unit && <p className="text-explanation text-text-secondary">{unit}</p>}
        </div>
        <div className={chart ? "mt-2 h-56" : "mt-1"}>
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
  };
  return (
    <div data-tab-panel="risk" className="@container">
      <div className="grid gap-px bg-border @3xl:grid-cols-[6fr_5fr]">{OPEN_TILES.map(tile)}</div>
      <ClosedRow title="More risk figures" note="Alpha and beta against BTC · Return trend · Correlation"
        phoneNote={null}>
        <div className="grid gap-px border-t border-border bg-border @3xl:grid-cols-2">
          {MORE_TILES.map(tile)}
        </div>
      </ClosedRow>
    </div>
  );
}
