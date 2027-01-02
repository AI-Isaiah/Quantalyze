"use client";

import Link from "next/link";
import { formatPercent, formatNumber, formatDay, cn } from "@/lib/utils";
import { getMetricLabel } from "@/lib/metric-labels";
import { DataPanel } from "@/components/ui/DataPanel";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { Table, TableBody, TableHead, TableHeaderCell } from "@/components/ui/Table";
import { Term } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";
import { signTone } from "@/lib/factsheet/display-sign";
import type { PublicStrategy, StrategyAnalytics } from "@/lib/types";
import {
  ANNUALIZED_KEYS,
  SHORT_TRACK_MARKER,
  gateAnnualized,
  gatedValue,
  isUnderOneYear,
  shortTrackMarkerTitle,
  withheldCellTitle,
  type FigureRecord,
  type FigureState,
} from "@/lib/figure-gate";
import type { HoldingCompareItem } from "@/app/(dashboard)/compare/lib/holding-compare-adapter";
import { CompareSwatch } from "./CompareEquityOverlay";
import { HoldingFactsheet } from "./HoldingFactsheet";

interface StrategyItem {
  kind: "strategy";
  strategy: PublicStrategy;
  analytics: StrategyAnalytics;
  /**
   * 194 D-15: the strategy's TOTAL record (span, stored observation count, crypto), built
   * SERVER-SIDE by compare/page.tsx. The table never sees `headline_since`, the count
   * alias or a series, only these three scalars.
   */
  figureRecord: FigureRecord;
}

// Phase 09 / finding g4: discriminated union so CompareTable can render
// both strategy columns and holding-side factsheet panels.
type CompareItem = StrategyItem | HoldingCompareItem;

interface MetricRow {
  label: string;
  key: string;
  format: "percent" | "percentUnsigned" | "number" | "days";
  higherIsBetter: boolean;
  qualKey?: string;
  /** The registry key this row's label names (D-02); the label renders as a `Term`. */
  term?: TermKey;
}

const METRICS: MetricRow[] = [
  { label: "Cumulative Return", key: "cumulative_return", format: "percent", higherIsBetter: true },
  { label: "CAGR", key: "cagr", format: "percent", higherIsBetter: true, qualKey: "cagr", term: "cagr" },
  { label: "Sharpe", key: "sharpe", format: "number", higherIsBetter: true, qualKey: "sharpe", term: "sharpe" },
  { label: "Sortino", key: "sortino", format: "number", higherIsBetter: true, qualKey: "sortino", term: "sortino" },
  { label: "Calmar", key: "calmar", format: "number", higherIsBetter: true, qualKey: "calmar", term: "calmar" },
  { label: "Max Drawdown", key: "max_drawdown", format: "percent", higherIsBetter: true, qualKey: "max_drawdown", term: "max_drawdown" },
  { label: "DD Duration", key: "max_drawdown_duration_days", format: "days", higherIsBetter: false, term: "dd_duration" },
  { label: "Volatility", key: "volatility", format: "percentUnsigned", higherIsBetter: false, qualKey: "volatility", term: "volatility" },
  { label: "6 Month Return", key: "six_month_return", format: "percent", higherIsBetter: true },
];

function getValue(analytics: StrategyAnalytics, key: string): number | null {
  const val = (analytics as unknown as Record<string, unknown>)[key];
  return typeof val === "number" ? val : null;
}

// 194 D-04 as superseded by D-15: CAGR, Sharpe, Sortino, Calmar and Volatility go through
// the total-record gate. A withheld value is null here, so it prints `—`, carries no
// qualitative chip and can never be the column's best.
const ANNUALIZED = new Set<string>(ANNUALIZED_KEYS);

/** CAGR and Calmar need a year of record; under it Cumulative Return and Sortino stand for them. */
const NEEDS_A_YEAR = new Set(["cagr", "calmar"]);

function cellValue(item: StrategyItem, key: string, state: FigureState): number | null {
  if (NEEDS_A_YEAR.has(key) && isUnderOneYear(item.figureRecord)) return null;
  const val = getValue(item.analytics, key);
  return ANNUALIZED.has(key) ? gatedValue(val, state) : val;
}

function formatValue(value: number | null, format: MetricRow["format"]): string {
  if (value == null) return "—";
  if (format === "percent") return formatPercent(value);
  // Phase 201 D-15/D-25: volatility is never negative, so a plus sign says nothing. Unsigned,
  // the same as the discovery table and the tearsheet print it.
  if (format === "percentUnsigned") return formatPercent(value, 2, { signed: false });
  if (format === "days") return `${value}d`;
  return formatNumber(value);
}

function findWinner(
  items: StrategyItem[],
  states: FigureState[],
  key: string,
  higherIsBetter: boolean,
): number | null {
  let bestIdx: number | null = null;
  let bestVal: number | null = null;
  items.forEach((item, i) => {
    const val = cellValue(item, key, states[i]);
    if (val == null) return;
    if (bestVal == null || (higherIsBetter ? val > bestVal : val < bestVal)) {
      bestVal = val;
      bestIdx = i;
    }
  });
  return bestIdx;
}

/**
 * The day the stored figures run to: the last stored return of each column, as one
 * day or as a range. Null when a column has no dated return, so no date is implied
 * for it.
 */
function figuresThrough(items: StrategyItem[]): string | null {
  const ends: string[] = [];
  for (const item of items) {
    const end = item.analytics.returns_series?.at(-1)?.date;
    if (!end) return null;
    ends.push(end);
  }
  ends.sort();
  const first = formatDay(ends[0]);
  const last = formatDay(ends[ends.length - 1]);
  return first === last ? `Figures through ${last}` : `Figures end ${first} to ${last}`;
}

/** Opaque, so the figures scroll under the pinned metric column and not through it. */
const PINNED = "sticky left-0 z-10 border-r border-border bg-surface";

export function CompareTable({
  items,
  removeHrefs,
}: {
  items: CompareItem[];
  /**
   * Phase 197 (D-04, U-10): strategy id to the comparison URL without it. When an
   * entry exists the column header gets a Remove link; absent, the header is
   * unchanged. Holding panels never get one.
   */
  removeHrefs?: Record<string, string>;
}) {
  if (items.length === 0) {
    return <p className="text-small text-text-muted text-center py-8">Select strategies to compare.</p>;
  }

  // Phase 09 / finding g4: separate holding items (full-width factsheet card) from
  // strategy items (tabular comparison columns).
  const holdingItems = items.filter((item): item is HoldingCompareItem => item.kind === "holding");
  const strategyItems = items.filter((item): item is StrategyItem => item.kind === "strategy");
  // One verdict per strategy column, from its total record (D-15).
  const states = strategyItems.map((item) => gateAnnualized(item.figureRecord));
  // A row that no column could fill is left out.
  const allShort = strategyItems.every((item) => isUnderOneYear(item.figureRecord));
  const metrics = METRICS.filter((m) => !(allShort && NEEDS_A_YEAR.has(m.key)));

  return (
    <div className="space-y-6">
      {/* Holding-side factsheet panels — rendered first, full-width, per finding g4 */}
      {holdingItems.map((item) => (
        <HoldingFactsheet key={item.holding_ref} item={item} />
      ))}

      {/* 52-03 / TYPE-04: the scroll region is the `@container`, so the columns react to
          the TABLE's own width, never a viewport `lg:`. */}
      {strategyItems.length > 0 && (
        <DataPanel
          title="Metrics"
          headingLevel={2} section
          stamp={figuresThrough(strategyItems)}
          note={
            <>
              <span className={strategyItems.length > 1 ? "max-sm:hidden" : undefined}>
                Returns, drawdown and volatility in percent, duration in days, the other figures are ratios.
              </span>
              {strategyItems.length > 1 && " A tick marks the best value."}
              {/* A phone has no hover text, so the reason for the dashes stands here. */}
              {strategyItems.map(
                (item, i) =>
                  states[i] === "withheld" && (
                    <span key={item.strategy.id} className="block sm:hidden">
                      {`${item.strategy.name}: ${withheldCellTitle(item.figureRecord)}`}
                    </span>
                  ),
              )}
            </>
          }
          flush
        >
          <ResponsiveTable label="Metrics" className="@container">
            <Table aria-label="Strategy metrics">
              <TableHead>
                <tr>
                  <TableHeaderCell className={`${PINNED} @3xl:px-8 @3xl:w-40`}>Metric</TableHeaderCell>
                  {strategyItems.map((item, i) => (
                    // TYPE-02 tabular treatment: single-line name + title={name} so
                    // the full strategy name recovers on hover in this dense
                    // tabular-aligned context (audit treatment (b)). Never a
                    // fabricated placeholder — the real name renders.
                    <th
                      key={item.strategy.id}
                      scope="col"
                      title={item.strategy.name}
                      className="text-right px-4 @3xl:px-8 py-3 text-small font-semibold text-text-primary whitespace-nowrap max-sm:px-2 max-sm:whitespace-normal"
                    >
                      <span className="flex items-center justify-end gap-2 max-sm:flex-col max-sm:items-end max-sm:gap-1">
                        <CompareSwatch index={i} />
                        {/* A long name must not push the next column off a phone. */}
                        <span className="max-w-40 truncate @3xl:max-w-none max-sm:whitespace-normal max-sm:wrap-break-word">{item.strategy.name}</span>
                      </span>
                      {removeHrefs?.[item.strategy.id] && (
                        <Link
                          href={removeHrefs[item.strategy.id]}
                          aria-label={`Remove ${item.strategy.name} from the comparison`}
                          className="text-explanation font-normal text-text-muted underline hover:text-text-primary"
                        >
                          Remove
                        </Link>
                      )}
                    </th>
                  ))}
                </tr>
              </TableHead>
              <TableBody>
                {metrics.map((metric) => {
                  const winnerIdx = findWinner(strategyItems, states, metric.key, metric.higherIsBetter);
                  const gated = ANNUALIZED.has(metric.key);
                  return (
                    <tr key={metric.key} className="group border-b border-border last:border-b-0 hover:bg-page/50">
                      <th scope="row" className={`${PINNED} px-4 @3xl:px-8 py-2.5 text-left text-small font-normal max-sm:pr-2 text-text-muted group-hover:bg-page`}>{metric.term ? <Term k={metric.term}>{metric.label}</Term> : metric.label}</th>
                      {strategyItems.map((item, i) => {
                        const val = cellValue(item, metric.key, states[i]);
                        const record = item.figureRecord;
                        const withheld = gated && states[i] === "withheld";
                        const needsAYear = !withheld && NEEDS_A_YEAR.has(metric.key) && isUnderOneYear(record);
                        // Only a loss is red: a gain, a drawdown and a word like "Good" are ink.
                        const isLoss = metric.format === "percent" && metric.key !== "max_drawdown" && signTone(val, 2, 100) === "negative";
                        const shortSpan =
                          gated && !needsAYear && states[i] === "short" && record.spanDays != null ? record.spanDays : null;
                        const isWinner = winnerIdx === i && strategyItems.length > 1;
                        const qual = metric.qualKey ? getMetricLabel(metric.qualKey, val) : null;
                        return (
                          <td key={item.strategy.id} className="text-right px-4 @3xl:px-8 py-2.5 max-sm:px-2">
                            <div className="flex items-center justify-end gap-2">
                              {qual && (
                                // DS-04 / 52-UI-SPEC badge exception: the qual chip
                                // uses the --text-micro tier (10→11px), permitted
                                // ONLY for badge text. Migrated off the prior raw
                                // font-px literal onto the named tier.
                                <span className="rounded bg-page px-1.5 py-0.5 text-micro font-medium text-text-secondary max-sm:hidden">
                                  {qual.label}
                                </span>
                              )}
                              {/* TYPE-04: tabular-nums on every numeric value so the
                                  comparison columns stay digit-aligned under the
                                  fluid type spine and across the @container reflow. */}
                              <span
                                title={withheld ? withheldCellTitle(record) : undefined}
                                className={cn(
                                  "text-small font-metric tabular-nums",
                                  isLoss ? "text-negative" : isWinner ? "text-text-primary" : "text-text-secondary",
                                  isWinner && "font-semibold",
                                )}
                              >
                                {formatValue(val, metric.format)}
                                {withheld && <span className="sr-only">{withheldCellTitle(record)}</span>}
                                {needsAYear && <span className="ml-1 font-sans text-text-muted">under one year</span>}
                                {shortSpan != null && (
                                  <span
                                    title={shortTrackMarkerTitle(shortSpan)}
                                    className="ml-1 inline-block min-w-[3ch] text-right align-baseline text-micro font-mono tabular-nums text-text-muted"
                                  >
                                    {SHORT_TRACK_MARKER}
                                    <span className="sr-only"> {shortTrackMarkerTitle(shortSpan)}</span>
                                  </span>
                                )}
                                {/* Winner mark: a discrete DM Sans accent glyph
                                    (own span, own spacing) — NOT a " ✓" string
                                    concatenated into the mono numeric run. Drops
                                    the banned third weight (font-bold) too. */}
                                {isWinner && (
                                  <span className="ml-1 font-sans text-accent">
                                    <span aria-hidden="true">✓</span>
                                    <span className="sr-only"> best</span>
                                  </span>
                                )}
                              </span>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </TableBody>
            </Table>
          </ResponsiveTable>
        </DataPanel>
      )}
    </div>
  );
}
