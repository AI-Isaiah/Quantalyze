"use client";

import { useId, type ReactNode } from "react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { formatPercent, formatNumber, formatDay, formatDayTime } from "@/lib/utils";
import { formatUsd } from "@/lib/dollar-validation";
import { Term } from "@/components/ui/Term";
import type { TermContext, TermKey } from "@/lib/glossary";
import { formatCloseDay } from "@/lib/factsheet/returns-unit";
import { annualizedCell } from "@/components/strategy/annualized-cell";
import type { StrategyRow } from "@/lib/aum-breakdown";
import {
  BOOK_FIGURES_SERIES_CAPTION,
  holdingsReadDay,
  liveBookFigures,
} from "../lib/book-figures";
import { isImpossibleDrawdown, valueColorClass } from "./KpiStrip";

/**
 * Phase 198 plan 01 (D-06, ROUTE-07, SC-2): the Overview's at-a-glance panel. One
 * data panel (square, hairline, flat; DESIGN.md data density), never cards.
 *
 * Every figure comes from `../lib/book-figures`, the module Scenario's live strip
 * also reads, and prints through the same formatters and tone rule as that strip
 * (`valueColorClass` and `isImpossibleDrawdown` are KpiStrip's own exports), so the
 * two surfaces print byte-equal strings for one payload.
 *
 * Research C7: Return and Risk do not depend on `equityHistoryState`. A figure that
 * does not exist prints a dash. 198-UAT-01 (D-10): a cell that prints a value
 * never points at the Overview's missing-data note, because no line of it
 * explains a printed figure. Only when there is no live series at all (no live
 * figures, and not the all-keys-stale case the staleness banner explains) and
 * the note renders below (`noteBelow`), the dash cells carry an sr-only pointer
 * to it: that note is then the only explanation of the dashes (198-14 SFH-01).
 * A withheld Sharpe carries its own reason through `annualizedCell` and never the
 * pointer. Phase 289 (G1): the Holdings group counts positions and strategies; the
 * holdings rows are never summed here as capital, because AUM is the first row's
 * figure, read from the stored curve (EXPO-02).
 *
 * The container-query host sits on its own ancestor (an element never queries its
 * own container); the three groups stack below `@lg` of the panel's own width.
 */

type Payload = MyAllocationDashboardPayload;

interface GlancePanelProps {
  liveBaselineMetrics: Payload["liveBaselineMetrics"] | null | undefined;
  holdingsSummary: Payload["holdingsSummary"];
  allKeysStale: boolean;
  /** True when the Overview renders a note about missing data below this panel. */
  noteBelow: boolean;
  /**
   * Phase 289 plan 05 (BAUM-01, EXPO-02). The accepted curve's last point and its day
   * (`allocationAum`), or null when there is no accepted curve. The only source of the
   * AUM figure.
   */
  aum: { usd: number; asOfDay: string } | null;
  /** `derivedCurveComputedAt`: when the stored curve was computed, else null. */
  derivedCurveComputedAt: string | null;
  /** The strategy rows (`buildStrategyRows`), or null when the stored terminals are not known. */
  strategyRows: StrategyRow[] | null;
}

const CELL = "px-4 py-3 min-w-0";
const LABEL =
  "text-micro font-semibold uppercase tracking-wider text-text-muted";
const VALUE = "mt-1 font-mono text-lg font-medium tabular-nums whitespace-nowrap";

/** 288 S1 copy, verbatim from 289-UI-SPEC "Copywriting Contract". */
const AUM_REFUSED_CAPTION = "AUM appears with your allocation's history. See the note below.";
const AUM_PARTIAL_LINE = "The breakdown by strategy appears after the next daily recompute.";
const ONE_STRATEGY_LINE = (label: string) => `${label} is the only strategy in your allocation.`;
const STRATEGY_COUNT_LINE = (n: number, m: number) =>
  m === n ? `${n} strategies` : `${n} strategies \u00b7 ${m} counted in AUM`;

function Cell({
  label,
  term,
  termContext,
  testId,
  value,
  tone = "",
  children,
}: {
  label: string;
  /** Phase 201 plan 12 (D-03): the registry term the label names; the label renders through `Term`. */
  term?: TermKey;
  termContext?: TermContext;
  testId: string;
  value: ReactNode;
  tone?: string;
  children?: ReactNode;
}) {
  return (
    <div className={CELL}>
      <div className={LABEL}>
        {term ? (
          <Term k={term} context={termContext}>
            {label}
          </Term>
        ) : (
          label
        )}
      </div>
      <div data-testid={testId} className={`${VALUE} ${tone}`}>
        {value}
      </div>
      {children}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-t border-border first:border-t-0 @lg:border-t-0 @lg:border-l @lg:first:border-l-0">
      <p className="px-4 pt-3 text-micro font-mono uppercase tracking-[0.18em] text-text-muted">
        {title}
      </p>
      <div className="grid grid-cols-2">{children}</div>
    </div>
  );
}

/**
 * Phase 289 plan 05 (BAUM-01, EXPO-02; 288 S1). The first row of the glance: one AUM
 * figure, the accepted curve's last point, with its stamp and the strategy line. It
 * sits inside the panel's `@container` host, so the stamp wraps under the figure below
 * `@lg` of the panel's own width and never on a viewport breakpoint.
 */
function AumRow({
  aum,
  derivedCurveComputedAt,
  strategyRows,
}: {
  aum: GlancePanelProps["aum"];
  derivedCurveComputedAt: string | null;
  strategyRows: StrategyRow[] | null;
}) {
  const stampId = useId();
  const stamp =
    aum === null
      ? ""
      : [
          `As of ${formatDay(aum.asOfDay)}`,
          derivedCurveComputedAt !== null
            ? `computed ${formatDayTime(derivedCurveComputedAt)}`
            : null,
        ]
          .filter((half): half is string => half !== null)
          .join(" · ");

  // Precedence: no figure -> the refused caption; a figure without terminals -> the
  // partial line; one row -> the one-key line; several -> the count line. The reader
  // returns `null` for an empty or partly-read list, so a figure with no rows at all
  // is not reachable from it; it would print no strategy line, never "0 strategies".
  let line: string | null = null;
  if (aum === null) {
    line = AUM_REFUSED_CAPTION;
  } else if (strategyRows === null) {
    line = AUM_PARTIAL_LINE;
  } else if (strategyRows.length === 1) {
    line = ONE_STRATEGY_LINE(strategyRows[0].label);
  } else if (strategyRows.length > 1) {
    const counted = strategyRows.filter(
      (r) => r.capitalUsd !== null && Number.isFinite(r.capitalUsd),
    ).length;
    line = STRATEGY_COUNT_LINE(strategyRows.length, counted);
  }

  return (
    <div
      data-testid="glance-aum-row"
      className="grid grid-cols-1 gap-y-1 border-b border-border px-4 py-3 @lg:grid-cols-[1fr_auto]"
    >
      <p className="text-micro font-mono font-semibold uppercase tracking-[0.18em] text-text-muted @lg:col-start-1 @lg:row-start-1">
        <Term k="aum" context="allocation" />
      </p>
      <p
        data-testid="glance-aum"
        aria-describedby={stamp !== "" ? stampId : undefined}
        className="font-metric text-h2 font-semibold tabular-nums text-text-primary @lg:col-span-2 @lg:row-start-2"
      >
        {aum === null ? "—" : formatUsd(aum.usd)}
      </p>
      {stamp !== "" && (
        <p
          id={stampId}
          data-testid="glance-aum-stamp"
          className="text-micro font-mono text-text-muted @lg:col-start-2 @lg:row-start-1"
        >
          {stamp}
        </p>
      )}
      {line !== null && (
        <p
          data-testid={aum === null ? "glance-aum-caption" : "glance-aum-line"}
          className="text-caption text-text-secondary @lg:col-span-2"
        >
          {line}
        </p>
      )}
    </div>
  );
}

export function GlancePanel({
  liveBaselineMetrics,
  holdingsSummary,
  allKeysStale,
  noteBelow,
  aum,
  derivedCurveComputedAt,
  strategyRows,
}: GlancePanelProps) {
  const titleId = useId();
  const figures = liveBookFigures(liveBaselineMetrics);

  // Stale collapses the three cells exactly as KpiStrip does.
  const ytd = allKeysStale ? null : figures.ytdTwr;
  // The figure is the return of the whole record; its first day comes from that record.
  const returnSince = ytd === null ? null : (liveBaselineMetrics?.returnSince ?? null);
  const sharpe = allKeysStale ? null : figures.sharpe;
  const maxDd = allKeysStale ? null : figures.maxDd;
  const maxDdShown = isImpossibleDrawdown(maxDd) ? null : maxDd;

  // Only a dash with no live series behind it points at the note below.
  const noLiveFigures = noteBelow && !allKeysStale && figures.seriesEndDay === null;
  const noFiguresPointer = (value: number | null, withheld = false) =>
    value === null && noLiveFigures && !withheld ? (
      <span className="sr-only">No live figures yet. See the note below.</span>
    ) : null;

  const sharpeWithheld = !allKeysStale && figures.sharpeState === "withheld";
  const sharpeContent: ReactNode = sharpeWithheld
    ? annualizedCell("—", figures.sharpeState, figures.sharpeRecord)
    : sharpe === null
      ? "—"
      : annualizedCell(formatNumber(sharpe, 2), figures.sharpeState, figures.sharpeRecord);

  // Phase 289 plan 05 (G1): the Strategies cell counts the S2 rows. S2 does not render
  // when AUM is refused, and with no rows to count (the terminals are not known, or
  // there are none) there is nothing to count, so the cell prints a dash (OI-8 interim).
  const strategyCount =
    aum !== null && strategyRows !== null && strategyRows.length > 0
      ? strategyRows.length.toLocaleString("en-US")
      : "—";

  const throughDay = figures.seriesEndDay
    ? formatCloseDay(figures.seriesEndDay)
    : "—";
  const readDayIso = holdingsReadDay(holdingsSummary);
  const readDay = readDayIso ? formatCloseDay(readDayIso) : "—";
  const stamp = [
    throughDay !== "—" ? `Figures through ${throughDay}` : null,
    readDay !== "—" ? `holdings read ${readDay}` : null,
  ]
    .filter((half): half is string => half !== null)
    .join(" · ");

  return (
    <section
      aria-labelledby={titleId}
      className="mb-3 border border-border bg-surface"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-3">
        <h2
          id={titleId}
          className="text-micro font-mono uppercase tracking-[0.18em] text-text-muted"
        >
          Allocation at a glance
        </h2>
        {stamp !== "" && (
          <p className="text-micro font-mono text-text-muted">{stamp}</p>
        )}
      </div>
      <div className="@container">
        <AumRow
          aum={aum}
          derivedCurveComputedAt={derivedCurveComputedAt}
          strategyRows={strategyRows}
        />
        <div className="grid grid-cols-1 @lg:grid-cols-3">
          <Group title="Return">
            <Cell
              label="Cumulative Return"
              term="twr"
              testId="glance-ytd"
              value={
                <>
                  {formatPercent(ytd)}
                  {noFiguresPointer(ytd)}
                </>
              }
              tone={valueColorClass(ytd, 100)}
            >
              {returnSince !== null && (
                <div className="mt-1 text-xs text-text-secondary">since {formatCloseDay(returnSince)}</div>
              )}
            </Cell>
          </Group>
          <Group title="Risk">
            <Cell
              label="Sharpe"
              term="sharpe"
              testId="glance-sharpe"
              value={
                <>
                  {sharpeContent}
                  {noFiguresPointer(sharpe, sharpeWithheld)}
                </>
              }
              tone={valueColorClass(sharpe, 1)}
            />
            <Cell
              label="Max DD 12m"
              term="max_drawdown"
              termContext="last12m"
              testId="glance-maxdd"
              value={
                <>
                  {formatPercent(maxDdShown)}
                  {noFiguresPointer(maxDdShown)}
                </>
              }
              tone={valueColorClass(maxDdShown, 100, true)}
            />
          </Group>
          <Group title="Holdings">
            <Cell label="Strategies" testId="glance-strategies" value={strategyCount} />
            <Cell
              label="Positions"
              testId="glance-positions"
              value={holdingsSummary.length.toLocaleString("en-US")}
            />
          </Group>
        </div>
      </div>
      <p className="border-t border-border px-4 py-2 text-micro text-text-muted">
        {BOOK_FIGURES_SERIES_CAPTION}
      </p>
    </section>
  );
}
