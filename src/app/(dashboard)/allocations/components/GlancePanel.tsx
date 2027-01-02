"use client";

import { Fragment, useId, type ReactNode } from "react";
import type { UnpricedNativeAccount } from "@/lib/queries";
import type { PriceInput } from "@/lib/native-price-inputs";
import { degradeSegments } from "@/lib/degrade-warnings";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { cn, formatNumber, formatDay, formatDayTime } from "@/lib/utils";
import { formatUsd } from "@/lib/dollar-validation";
import { Term } from "@/components/ui/Term";
import type { TermContext, TermKey } from "@/lib/glossary";
import { endedYear } from "@/lib/ended-year";
import { yearRowLabel } from "@/app/factsheet/[id]/v2/MetricsColumn";
import {
  drawdownTone,
  formatSignedPercent,
  formatUnsignedPercent,
  signTone,
} from "@/lib/factsheet/display-sign";
import { annualizedCell } from "@/components/strategy/annualized-cell";
import type { StrategyRow } from "@/lib/aum-breakdown";
import type { BookGlanceFigures } from "../lib/book-glance";
import { noReturnSr } from "./AumByStrategyTable";
import { isImpossibleDrawdown, valueColorClass } from "./KpiStrip";

/**
 * Phase 198 plan 01 (D-06, ROUTE-07, SC-2): the Overview's at-a-glance panel. One
 * data panel (square, hairline, flat; DESIGN.md data density), never cards. AUM and the
 * figures stand on the left, the curve (`children`) beside them (design build step 5).
 *
 * Phase 293 plan 05 (PERF-01, G3): the figures are `bookGlanceFigures` of the one
 * `FactsheetPayload` the factsheet below renders, so the two agree for one payload.
 * Scenario's live strip keeps its own engine. AUM is the stored curve's last point; the
 * holdings rows are never summed here (Phase 289 G1, EXPO-02).
 *
 * A figure that does not exist prints a dash. 198-UAT-01 (D-10): a cell that prints
 * a value never points at the Overview's missing-data note, because no line of it
 * explains a printed figure. Only when there is no series at all and the note renders
 * below (`noteBelow`), the dash cells carry an sr-only pointer to it: that note is
 * then the only explanation of the dashes (198-14 SFH-01).
 * A withheld Sharpe carries its own reason through `annualizedCell` and never the
 * pointer.
 */

interface GlancePanelProps {
  /** Read off the `FactsheetPayload` the factsheet below renders. */
  figures: BookGlanceFigures;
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
  /** The accounts the stored curve could not price; a dated one is named under the AUM figure. */
  unpricedNativeAccounts: ReadonlyArray<UnpricedNativeAccount>;
  /** How many items wait at the end of the page; the number links to them. */
  openItems?: number;
  /** The curve, beside the figures; null while there is none to show. */
  children?: ReactNode;
}

// Beside the curve the cells are full-width rows, label left and figure right, so the column is as
// tall as the curve without empty boxes; otherwise the figure stands under its label.
const CELL =
  "min-w-0 bg-surface px-4 py-3 @4xl:group-data-beside/figures:grid @4xl:group-data-beside/figures:grid-cols-[1fr_auto] @4xl:group-data-beside/figures:content-center @4xl:group-data-beside/figures:items-center";
const LABEL =
  "text-micro font-mono uppercase tracking-[0.14em] text-text-muted";
const VALUE =
  "mt-1 font-mono text-h2 leading-tight font-medium tabular-nums whitespace-nowrap max-sm:text-fixed-22 @4xl:group-data-beside/figures:col-start-2 @4xl:group-data-beside/figures:mt-0";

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
  under,
  phoneUnder = false,
}: {
  label: string;
  /** Phase 201 plan 12 (D-03): the registry term the label names; the label renders through `Term`. */
  term?: TermKey;
  termContext?: TermContext;
  testId: string;
  value: ReactNode;
  tone?: string;
  /** The span the figure covers, when the label does not say it. */
  under?: string | null;
  /** The phone shows it too: the figure is not of the day the page names. */
  phoneUnder?: boolean;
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
      <div data-testid={testId} className={cn(VALUE, under && "@4xl:group-data-beside/figures:row-span-2", tone)}>
        {value}
      </div>
      {under && <p className={cn(!phoneUnder && "max-sm:hidden", "text-explanation text-text-secondary")}>{under}</p>}
    </div>
  );
}

/**
 * Phase 291 plan 13 (FX-06, P-9; UI-SPEC S1, CONTEXT R-1). The accounts left out of the curve's
 * latest day, one group per missing price and day: the euro groups first, then the earlier day.
 * An input outside the closed set (null) has no sentence that names its cause, so it has no
 * group (OI-6); its S2 row still says which day is not priced.
 */
function incompleteDays(
  accounts: ReadonlyArray<UnpricedNativeAccount>,
): { input: PriceInput; day: string; labels: string[] }[] {
  const groups = new Map<string, { input: PriceInput; day: string; labels: string[] }>();
  for (const a of [...accounts].sort((x, y) => x.label.localeCompare(y.label))) {
    if (a.kind !== "dated" || a.input === null) continue;
    const key = `${a.input} ${a.day}`;
    const group = groups.get(key) ?? { input: a.input, day: a.day, labels: [] };
    group.labels.push(a.label);
    groups.set(key, group);
  }
  return [...groups.values()].sort((x, y) =>
    x.input === y.input ? x.day.localeCompare(y.day) : x.input === "eur_rate" ? -1 : 1,
  );
}

/**
 * Phase 289 plan 05 (BAUM-01, EXPO-02; 288 S1). One AUM figure, the accepted curve's last
 * point, with the strategy line. Its day is the panel's title.
 */
function AumRow({
  aum,
  dayId,
  strategyRows,
  unpricedNativeAccounts,
  openItems = 0,
}: Pick<GlancePanelProps, "aum" | "strategyRows" | "unpricedNativeAccounts" | "openItems"> & {
  dayId: string;
}) {
  const incompleteId = useId();
  // 288 S1: a refused AUM prints its caption and never says what a figure leaves out.
  const incomplete = aum === null ? [] : incompleteDays(unpricedNativeAccounts);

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
      className="border-y border-border px-4 py-3"
    >
      <p className={LABEL}>
        <Term k="aum" context="allocation" />
      </p>
      <p
        data-testid="glance-aum"
        aria-describedby={
          aum === null ? undefined : incomplete.length > 0 ? `${dayId} ${incompleteId}` : dayId
        }
        className="font-metric text-fixed-32 font-semibold leading-tight tabular-nums text-text-primary"
      >
        {aum === null ? "—" : formatUsd(aum.usd)}
      </p>
      <div className="max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3">
        {line !== null && (
          <p
            data-testid={aum === null ? "glance-aum-caption" : "glance-aum-line"}
            className="text-explanation text-text-secondary"
          >
            {line}
          </p>
        )}
        {openItems > 0 && (
          <a
            href="#open-items"
            data-testid="glance-open-items"
            className="mt-1 inline-flex min-h-6 items-center text-explanation max-sm:mt-0 text-accent hover:underline"
          >
            {openItems} open {openItems === 1 ? "item" : "items"}
          </a>
        )}
      </div>
      {incomplete.length > 0 && (
        <p
          id={incompleteId}
          data-testid="glance-aum-incomplete"
          className="text-small text-warning"
        >
          <span aria-hidden="true">⚠</span>
          {incomplete.map(({ input, day, labels }) => {
            const id =
              input === "eur_rate" ? "allocation.aum.incomplete" : "allocation.aum.incomplete-btc";
            return (
              <Fragment key={`${input} ${day}`}>
                {" "}
                <DegradeLine id={id} segments={degradeSegments(id, { day, labels })} />
              </Fragment>
            );
          })}
        </p>
      )}
    </div>
  );
}

const TONE_CLASS = { positive: "text-positive", negative: "text-negative" } as const;

export function GlancePanel({
  figures,
  noteBelow,
  aum,
  derivedCurveComputedAt,
  strategyRows,
  unpricedNativeAccounts,
  openItems,
  children,
}: GlancePanelProps) {
  const titleId = useId();
  const { ytd, lastDay, sharpe, sharpeState, sharpeRecord, seriesStartDay, seriesEndDay } = figures;
  const maxDdShown = isImpossibleDrawdown(figures.maxDd12m) ? null : figures.maxDd12m;
  const lastDayTone = signTone(lastDay, 2, 100);
  const ytdTone = signTone(ytd, 1, 100);
  // Two decimals, as the factsheet prints a tail-risk figure.
  const maxDdTone = drawdownTone(maxDdShown, 2, 100);

  // Only a dash with no series behind it points at the note below.
  const noLiveFigures = noteBelow && seriesEndDay === null;
  const noFiguresPointer = (value: number | null, withheld = false) =>
    value === null && noLiveFigures && !withheld ? (
      <span className="sr-only">No live figures yet. See the note below.</span>
    ) : null;

  const sharpeWithheld = sharpeState === "withheld";
  const sharpeContent: ReactNode =
    sharpeRecord === null || (sharpe === null && !sharpeWithheld)
      ? "—"
      : annualizedCell(formatNumber(sharpe, 2), sharpeState, sharpeRecord);

  // Null while the year of the last return is running; "2026" once it is over.
  const ytdYear = endedYear(seriesEndDay);
  const since = seriesStartDay === null ? null : `since ${formatDay(seriesStartDay)}`;
  const day = aum?.asOfDay ?? seriesEndDay;

  return (
    <section aria-labelledby={titleId} className="@container mb-3.5 border border-border bg-surface">
      <div className={cn("grid", children != null && "@4xl:grid-cols-[22rem_minmax(0,1fr)]")}>
        <div className="flex min-w-0 flex-col">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 pb-2 pt-3">
            <h2 id={titleId} className="text-h2 leading-tight font-semibold text-text-primary">
              {day === null ? "Your allocation" : `As of ${formatDay(day)}`}
            </h2>
            {day !== null && derivedCurveComputedAt !== null && (
              <p data-testid="glance-aum-stamp" className="text-micro font-mono text-text-muted">
                Computed {formatDayTime(derivedCurveComputedAt)}
              </p>
            )}
          </div>
          <AumRow
            aum={aum}
            dayId={titleId}
            strategyRows={strategyRows}
            unpricedNativeAccounts={unpricedNativeAccounts}
            openItems={openItems}
          />
          <div
            data-beside={children != null || undefined}
            className="group/figures grid flex-1 grid-cols-2 gap-px bg-border @2xl:grid-cols-4 @4xl:data-beside:grid-cols-1"
          >
            <Cell
              label="Last day"
              testId="glance-last-day"
              value={
                <>
                  {formatSignedPercent(lastDay, 2)}
                  {noFiguresPointer(lastDay)}
                </>
              }
              tone={lastDayTone && TONE_CLASS[lastDayTone]}
              under={seriesEndDay !== null && seriesEndDay !== day ? formatDay(seriesEndDay) : null}
              phoneUnder
            />
            <Cell
              // The factsheet's year rule: "Last year (2026)" once the year of the figure is over.
              label={seriesEndDay && ytdYear ? yearRowLabel(seriesEndDay) : "YTD TWR"}
              term="twr"
              testId="glance-ytd"
              value={
                <>
                  {formatSignedPercent(ytd, 1)}
                  {noFiguresPointer(ytd) ??
                    (ytd === null && <span className="sr-only">{noReturnSr(ytdYear)}</span>)}
                </>
              }
              tone={ytdTone && TONE_CLASS[ytdTone]}
            />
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
              under={sharpe === null ? null : since}
            />
            <Cell
              label="Max drawdown"
              term="max_drawdown"
              termContext="last12m"
              testId="glance-maxdd"
              value={
                <>
                  {formatUnsignedPercent(maxDdShown, 2)}
                  {noFiguresPointer(maxDdShown)}
                </>
              }
              tone={maxDdTone && TONE_CLASS[maxDdTone]}
              under={maxDdShown === null ? null : figures.maxDdWholeRecord ? since : "last 12 months"}
            />
          </div>
        </div>
        {children != null && (
          <div className="min-w-0 border-t border-border @4xl:border-l @4xl:border-t-0">{children}</div>
        )}
      </div>
    </section>
  );
}
