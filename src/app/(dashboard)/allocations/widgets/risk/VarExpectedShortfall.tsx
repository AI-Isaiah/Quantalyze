"use client";

import { useMemo } from "react";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import { buildCompositeReturns } from "../lib/composite-returns";
import { computeVaR, computeExpectedShortfall } from "@/lib/portfolio-stats";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import { riskWidgetDataSchema, type RiskWidgetData } from "../lib/widget-data";
import { formatPercent } from "@/lib/utils";
import { Term } from "@/components/ui/Term";
import { signTone } from "@/lib/factsheet/display-sign";
import { CVAR_MIN_OBS } from "@/lib/figure-conventions";

// ---------------------------------------------------------------------------
// VaR & Expected Shortfall Widget
//
// Computes Value at Risk (95%, 99%) and Expected Shortfall (CVaR 95%)
// from portfolio composite weighted daily returns. Renders three large
// numbers with labels and names the risk zone the VaR falls in.
// ---------------------------------------------------------------------------

/** Map a VaR value to a zone for the bar indicator. */
function riskZone(var95: number): "green" | "yellow" | "red" {
  const absVar = Math.abs(var95);
  if (absVar < 0.02) return "green";
  if (absVar < 0.05) return "yellow";
  return "red";
}

const ZONES = [
  { zone: "green", label: "Low", bar: "bg-positive", text: "text-positive" },
  { zone: "yellow", label: "Medium", bar: "bg-warning", text: "text-warning" },
  { zone: "red", label: "High", bar: "bg-negative", text: "text-negative" },
] as const;

/**
 * Phase 170.6 (D-03, W-B): a VaR / CVaR figure is red only when the value it PRINTS (`formatPercent`,
 * 2 dp) rounds below zero. A positive or rounded-zero figure takes the neutral primary text colour
 * (DESIGN.md `--color-text-primary`), not green: a positive VaR is not a gain to celebrate.
 */
function figureColor(v: number | null): string {
  return signTone(v, 2, 100) === "negative" ? "var(--color-negative)" : "var(--color-text-primary)";
}

function VarExpectedShortfallInner({ data }: { data: RiskWidgetData } & BaseWidgetProps) {
  const { var95, var99, es95, zone } = useMemo(() => {
    // Use weighted composite returns instead of unweighted concatenation
    const composite: DailyPoint[] = data.compositeReturns ?? buildCompositeReturns(data.strategies);
    const allReturns = composite.map((d) => d.value);

    if (allReturns.length < 10) {
      return { var95: 0, var99: 0, es95: null, zone: "green" as const };
    }

    const v95 = computeVaR(allReturns, 0.95);
    const v99 = computeVaR(allReturns, 0.99);
    // Phase 236 FIG-03 (F-6, CONTEXT Q2 "Total record only"): `allReturns` is the book's TOTAL
    // return record, so its CVaR is the dash below CVAR_MIN_OBS observations. VaR is not floored
    // (F-6 names CVaR only), and the n<10 insufficient state above is unchanged.
    const e95 = allReturns.length >= CVAR_MIN_OBS ? computeExpectedShortfall(allReturns, 0.95) : null;

    return { var95: v95, var99: v99, es95: e95, zone: riskZone(v95) };
  }, [data]);

  // A null ES95 alone is the CVaR floor, not missing data: only an all-zero reading is insufficient.
  if (var95 === 0 && var99 === 0 && (es95 === null || es95 === 0)) {
    return (
      <div
        className="flex h-full items-center justify-center text-small text-text-muted"
      >
        Insufficient return data for VaR calculation
      </div>
    );
  }

  return (
    <div
      className="flex h-full flex-col justify-between gap-4"
      data-testid="var-expected-shortfall"
    >
      {/* Three metrics */}
      <div className="grid grid-cols-3 gap-3">
        <div className="text-center">
          <div
            className="font-metric text-xl tabular-nums"
            style={{ color: figureColor(var95) }}
          >
            {formatPercent(var95)}
          </div>
          <div
            className="mt-1 text-micro font-mono uppercase tracking-[0.14em] text-text-muted"
          >
            <Term k="var_95">VaR 95%</Term>
          </div>
        </div>
        <div className="text-center">
          <div
            className="font-metric text-xl tabular-nums"
            style={{ color: figureColor(var99) }}
          >
            {formatPercent(var99)}
          </div>
          <div
            className="mt-1 text-micro font-mono uppercase tracking-[0.14em] text-text-muted"
          >
            VaR 99%
          </div>
        </div>
        <div className="text-center">
          <div
            className="font-metric text-xl tabular-nums"
            style={{ color: figureColor(es95) }}
          >
            {formatPercent(es95)}
          </div>
          <div
            className="mt-1 text-micro font-mono uppercase tracking-[0.14em] text-text-muted"
          >
            <Term k="cvar_95">CVaR 95%</Term>
          </div>
          {/* SFH #8: a null ES95 here is the CVaR floor alone (the n<10 state returned above), so name it. */}
          {es95 === null && (
            <div
              className="mt-0.5 text-caption text-text-muted"
              data-testid="cvar-floor-note"
            >
              Needs {CVAR_MIN_OBS} observations
            </div>
          )}
        </div>
      </div>

      {/* The zone the 95% VaR falls in is filled; the others stay on the track. */}
      <div className="grid grid-cols-3 gap-0.5 text-center text-caption">
        {ZONES.map((z) => {
          const current = z.zone === zone;
          return (
            <div key={z.zone}>
              <div className={`h-2 ${current ? z.bar : "bg-track"}`} />
              <p
                aria-current={current ? "true" : undefined}
                className={`mt-1.5 ${current ? `font-medium ${z.text}` : "text-text-muted"}`}
              >
                {z.label}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// B21: validate `data` against the shared risk-widget contract + contain throws.
export const VarExpectedShortfall = withWidgetBoundary(
  riskWidgetDataSchema,
  VarExpectedShortfallInner,
  { area: "var-expected-shortfall" },
);
