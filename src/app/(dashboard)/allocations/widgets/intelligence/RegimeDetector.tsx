"use client";

import { useMemo } from "react";
import { detectRegimeChanges } from "@/lib/portfolio-stats";
import { formatDay } from "@/lib/utils";
import { buildCompositeReturns } from "../lib/composite-returns";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import { riskWidgetDataSchema, type RiskWidgetData } from "../lib/widget-data";

// The averages are of the book's own cumulative return, not of a market, so the
// words describe the book. No crossover is not "range-bound": a book that rose
// every day has none either.
const REGIME_CONFIG = {
  bullish: { label: "Uptrend", tone: "text-positive" },
  bearish: { label: "Downtrend", tone: "text-negative" },
  neutral: { label: "No crossover", tone: "text-text-primary" },
} as const;

function daysBetween(a: string, b: string): number {
  return Math.floor(
    (new Date(b).getTime() - new Date(a).getTime()) / 86_400_000,
  );
}

function RegimeDetectorInner({ data }: { data: RiskWidgetData } & BaseWidgetProps) {
  const regime = useMemo(() => {
    // M-0174: the regime LABEL must reflect the allocator's actual
    // WEIGHTED portfolio, not an equal-weight average of every strategy.
    // The prior inline `sum/count` mean ignored current_weight, so one
    // 90%-weight winner among nine 1%-weight losers showed the losers'
    // regime. Use the shared weighted composite (date-keyed, per-date
    // renormalized — F2 H-0158) like the sibling risk widgets
    // (TailRisk / VarExpectedShortfall / RiskDecomposition).
    const composite =
      data.compositeReturns ?? buildCompositeReturns(data.strategies);

    if (composite.length < 200) return null;

    const crossovers = detectRegimeChanges(composite);

    if (crossovers.length === 0) {
      // No crossovers: determine direction from MA relationship
      return {
        direction: "neutral" as const,
        startDate: composite[199].date,
        endDate: composite[composite.length - 1].date,
      };
    }

    const last = crossovers[crossovers.length - 1];
    return {
      direction: last.direction,
      startDate: last.date,
      endDate: composite[composite.length - 1].date,
    };
  }, [data.strategies, data.compositeReturns]);

  if (!regime) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="text-small text-text-muted">
          Needs at least 200 days of returns
        </span>
      </div>
    );
  }

  const cfg =
    regime.direction === "bullish"
      ? REGIME_CONFIG.bullish
      : regime.direction === "bearish"
        ? REGIME_CONFIG.bearish
        : REGIME_CONFIG.neutral;

  const duration = daysBetween(regime.startDate, regime.endDate);

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3">
      <p className={`text-h2 font-medium ${cfg.tone}`}>{cfg.label}</p>
      <p className="text-caption text-text-muted">
        <span>
          Since <span className="font-metric tabular-nums">{formatDay(regime.startDate)}</span>
        </span>
        , <span className="font-metric tabular-nums">{duration}</span> days
      </p>
    </div>
  );
}

// B21: validate `data` against the shared risk-widget contract + contain throws.
export const RegimeDetector = withWidgetBoundary(
  riskWidgetDataSchema,
  RegimeDetectorInner,
  { area: "regime-detector" },
);
