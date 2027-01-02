"use client";

import { useMemo } from "react";
import { correlationBg, textColor } from "@/components/portfolio/CorrelationHeatmap";
import { cn } from "@/lib/utils";
import { DataPanel } from "@/components/ui/DataPanel";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { Term } from "@/components/ui/Term";
import { Table, TableBody, TableHead, TableHeaderCell } from "@/components/ui/Table";
import type { PublicStrategy, StrategyAnalytics } from "@/lib/types";
import { pearson } from "@/lib/return-stats";
import { formatFixedSigned } from "@/lib/factsheet/display-sign";
import {
  curveMethodFromFlags,
  resolveDailyReturnSeries,
} from "@/lib/factsheet/resolve-series";
import { CompareSwatch } from "./CompareEquityOverlay";

interface CompareItem {
  strategy: PublicStrategy;
  analytics: StrategyAnalytics;
}

const MIN_OVERLAP = 30;
const TRAILING_DAYS = 365;

/** The strategy's line colour and its name, cut to one line; the full name is in the title. */
function StrategyLabel({ index, name, end }: { index: number; name: string; end?: boolean }) {
  return (
    <span className={cn("flex items-center gap-2", end && "justify-end max-sm:flex-col max-sm:items-end max-sm:gap-1")}>
      <CompareSwatch index={index} />
      <span className="max-w-24 truncate @3xl:max-w-60 max-sm:whitespace-normal max-sm:wrap-break-word">{name}</span>
    </span>
  );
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
      <DataPanel title="How the returns move together" headingLevel={2} section>
        <p className="py-8 text-center text-small text-text-muted">
          Select at least 2 strategies to see correlation.
        </p>
      </DataPanel>
    );
  }

  return (
    <DataPanel
      title="How the returns move together"
      headingLevel={2} section
      stamp={`Last ${TRAILING_DAYS} daily returns of each`}
      note={
        <>
          <Term k="correlation">Correlation</Term> of daily returns, from -1 to 1
          <span className="max-sm:hidden">, over the days two strategies share</span>.
          <span className={cn(!matrix.some((row) => row.includes(null)) && "max-sm:hidden")}>
            {" "}
            A dash means fewer than {MIN_OVERLAP} shared days, or returns that do not vary.
          </span>
        </>
      }
      flush
    >
      <ResponsiveTable label="How the returns move together" className="@container">
        <Table aria-label="Correlation of daily returns">
          <TableHead>
            <tr>
              <TableHeaderCell className="sticky left-0 z-10 border-r border-border bg-surface">
                Strategy
              </TableHeaderCell>
              {items.map((item, i) => (
                <th
                  key={item.strategy.id}
                  scope="col"
                  className="px-4 py-3 text-right text-small font-semibold max-sm:px-2 text-text-primary"
                  title={item.strategy.name}
                >
                  <StrategyLabel index={i} name={item.strategy.name} end />
                </th>
              ))}
            </tr>
          </TableHead>
          <TableBody>
            {items.map((rowItem, i) => (
              <tr
                key={rowItem.strategy.id}
                className="group h-11 border-b border-border last:border-b-0"
              >
                <th
                  scope="row"
                  className="sticky left-0 z-10 border-r border-border bg-surface px-4 py-2 text-left text-small font-medium max-sm:pr-2 text-text-primary transition-colors group-hover:bg-page"
                  title={rowItem.strategy.name}
                >
                  <StrategyLabel index={i} name={rowItem.strategy.name} />
                </th>
                {items.map((_, j) => {
                  const val = matrix[i][j];
                  const shaded = i !== j && val !== null;

                  return (
                    <td
                      key={items[j].strategy.id}
                      className="px-4 py-2 text-right font-metric tabular-nums text-small text-text-muted max-sm:px-2 transition-colors group-hover:bg-page"
                      // The figure's own colour is data, so it stays inline and wins over the hover.
                      style={
                        shaded
                          ? { backgroundColor: correlationBg(val), color: textColor(val) }
                          : undefined
                      }
                      title={val === null ? "Insufficient data" : undefined}
                    >
                      {val === null ? "—" : formatFixedSigned(val, { dp: 2 })}
                    </td>
                  );
                })}
              </tr>
            ))}
          </TableBody>
        </Table>
      </ResponsiveTable>
    </DataPanel>
  );
}
