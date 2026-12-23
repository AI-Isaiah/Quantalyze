"use client";

import { useMemo } from "react";
import type { PublicStrategy, StrategyAnalytics } from "@/lib/types";
import { pearson } from "@/lib/return-stats";
import { formatFixedSigned } from "@/lib/factsheet/display-sign";
import {
  curveMethodFromFlags,
  resolveDailyReturnSeries,
} from "@/lib/factsheet/resolve-series";

interface CompareItem {
  strategy: PublicStrategy;
  analytics: StrategyAnalytics;
}

const MIN_OVERLAP = 30;
const TRAILING_DAYS = 365;

function cellBg(val: number | null): string {
  if (val === null) return "transparent";
  if (val > 0.7) return "rgba(220,38,38,0.1)";
  if (val < 0.2) return "rgba(21,128,61,0.1)";
  return "transparent";
}

export function CompareCorrelationMatrix({ items }: { items: CompareItem[] }) {
  const matrix = useMemo(() => {
    // Extract trailing daily returns keyed by date for each strategy.
    // `returns_series` is the stored cumulative CURVE, not daily returns: a
    // Pearson over its levels reads near +1 for any two rising strategies. It
    // goes through the shared boundary (a curve level is never read as a
    // return), by the row's own method. `daily_returns` is deliberately not
    // projected on this cross-tenant read (COMPARE_ANALYTICS_COLUMNS), so the
    // curve is the only input; only the method alias travels.
    const series = items.map((item) => {
      const daily = resolveDailyReturnSeries(
        null,
        item.analytics.returns_series,
        curveMethodFromFlags({ cumulative_method: item.analytics.cumulative_method }),
      );
      const m = new Map<string, number>();
      for (const p of daily.slice(-TRAILING_DAYS)) m.set(p.date, p.value);
      return m;
    });

    // Build NxN matrix
    const n = items.length;
    const result: (number | null)[][] = Array.from({ length: n }, () =>
      Array(n).fill(null) as (number | null)[],
    );

    for (let i = 0; i < n; i++) {
      result[i][i] = 1.0;
      for (let j = i + 1; j < n; j++) {
        // Find overlapping dates
        const datesA = series[i];
        const datesB = series[j];
        const common: string[] = [];
        for (const d of datesA.keys()) {
          if (datesB.has(d)) common.push(d);
        }

        if (common.length < MIN_OVERLAP) {
          result[i][j] = null;
          result[j][i] = null;
        } else {
          const a = common.map((d) => datesA.get(d)!);
          const b = common.map((d) => datesB.get(d)!);
          const corr = pearson(a, b);
          result[i][j] = corr;
          result[j][i] = corr;
        }
      }
    }

    return result;
  }, [items]);

  if (items.length < 2) {
    return (
      <div
        className="flex items-center justify-center py-8 text-sm"
        style={{ color: "#64748B" }}
      >
        Select at least 2 strategies to see correlation.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b" style={{ borderColor: "#E2E8F0" }}>
            <th
              className="px-3 py-2 text-left text-fixed-11 font-medium uppercase tracking-wider"
              style={{ color: "#64748B" }}
            />
            {items.map((item) => (
              <th
                key={item.strategy.id}
                className="px-3 py-2 text-right text-fixed-11 font-medium uppercase tracking-wider truncate max-w-[120px]"
                style={{ color: "#1A1A2E" }}
                title={item.strategy.name}
              >
                {item.strategy.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((rowItem, i) => (
            <tr
              key={rowItem.strategy.id}
              className="border-b last:border-b-0 transition-colors"
              style={{ borderColor: "#E2E8F0", height: 44 }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLElement).style.backgroundColor = "#F8F9FA";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLElement).style.backgroundColor = "";
              }}
            >
              <td
                className="px-3 py-2 text-xs font-medium truncate max-w-[120px]"
                style={{ color: "#1A1A2E" }}
                title={rowItem.strategy.name}
              >
                {rowItem.strategy.name}
              </td>
              {items.map((_, j) => {
                const val = matrix[i][j];
                const isDiag = i === j;

                return (
                  <td
                    key={items[j].strategy.id}
                    className="px-3 py-2 text-right font-metric tabular-nums text-xs"
                    style={{
                      color: isDiag ? "#64748B" : "#1A1A2E",
                      backgroundColor: isDiag ? "transparent" : cellBg(val),
                    }}
                    title={
                      val === null
                        ? "Insufficient data"
                        : undefined
                    }
                  >
                    {val === null ? "—" : formatFixedSigned(val, { dp: 2 })}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
