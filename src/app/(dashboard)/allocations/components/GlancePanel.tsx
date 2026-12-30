"use client";

import { Fragment, useId, type ReactNode } from "react";
import type { MyAllocationDashboardPayload, UnpricedNativeAccount } from "@/lib/queries";
import type { PriceInput } from "@/lib/native-price-inputs";
import { degradeSegments } from "@/lib/degrade-warnings";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { formatNumber, formatDay, formatDayTime } from "@/lib/utils";
import { formatUsd } from "@/lib/dollar-validation";
import { Term } from "@/components/ui/Term";
import type { TermContext, TermKey } from "@/lib/glossary";
import { endedYear } from "@/lib/ended-year";
import { yearRowLabel } from "@/app/factsheet/[id]/v2/MetricsColumn";
import { formatCloseDay } from "@/lib/factsheet/returns-unit";
import {
  drawdownTone,
  formatSignedPercent,
  formatUnsignedPercent,
  signTone,
} from "@/lib/factsheet/display-sign";
import { annualizedCell } from "@/components/strategy/annualized-cell";
import type { StrategyRow } from "@/lib/aum-breakdown";
import { holdingsReadDay } from "../lib/book-figures";
import type { BookGlanceFigures } from "../lib/book-glance";
import { noReturnSr } from "./AumByStrategyTable";
import { isImpossibleDrawdown, valueColorClass } from "./KpiStrip";

/**
 * Phase 198 plan 01 (D-06, ROUTE-07, SC-2): the Overview's at-a-glance panel. One
 * data panel (square, hairline, flat; DESIGN.md data density), never cards.
 *
 * Phase 293 plan 05 (PERF-01, G3): Return and Risk are `bookGlanceFigures` of the one
 * `FactsheetPayload` the factsheet below renders, at the factsheet's precision, so the
 * two print the same strings for one payload. Scenario's live strip keeps its own engine.
 *
 * A figure that does not exist prints a dash. 198-UAT-01 (D-10): a cell that prints
 * a value never points at the Overview's missing-data note, because no line of it
 * explains a printed figure. Only when there is no series at all and the note renders
 * below (`noteBelow`), the dash cells carry an sr-only pointer to it: that note is
 * then the only explanation of the dashes (198-14 SFH-01).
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
  /** Read off the `FactsheetPayload` the factsheet below renders. */
  figures: BookGlanceFigures;
  holdingsSummary: Payload["holdingsSummary"];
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
}

/** 288 S4 copy (293 G6). The `Computed` sentence follows it only when there is a stored time. */
const SERIES_CAPTION =
  "Return and risk: one series for your allocation, each strategy weighted by its capital the day before.";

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
 * Phase 289 plan 05 (BAUM-01, EXPO-02; 288 S1). The first row of the glance: one AUM
 * figure, the accepted curve's last point, with its stamp and the strategy line. It
 * sits inside the panel's `@container` host, so the stamp wraps under the figure below
 * `@lg` of the panel's own width and never on a viewport breakpoint.
 */
function AumRow({
  aum,
  derivedCurveComputedAt,
  strategyRows,
  unpricedNativeAccounts,
}: Pick<
  GlancePanelProps,
  "aum" | "derivedCurveComputedAt" | "strategyRows" | "unpricedNativeAccounts"
>) {
  const stampId = useId();
  const incompleteId = useId();
  // 288 S1: a refused AUM prints its caption and never says what a figure leaves out.
  const incomplete = aum === null ? [] : incompleteDays(unpricedNativeAccounts);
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
        aria-describedby={
          stamp === "" ? undefined : incomplete.length > 0 ? `${stampId} ${incompleteId}` : stampId
        }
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
      {incomplete.length > 0 && (
        <p
          id={incompleteId}
          data-testid="glance-aum-incomplete"
          // PLANTED FAULTS, never merge: pale text (axe), no line break (reflow)
          style={{ color: "#d4d4d4", whiteSpace: "nowrap" }}
          className="text-sm text-warning @lg:col-span-2"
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
  holdingsSummary,
  noteBelow,
  aum,
  derivedCurveComputedAt,
  strategyRows,
  unpricedNativeAccounts,
}: GlancePanelProps) {
  const titleId = useId();
  const { ytd, sharpe, sharpeState, sharpeRecord } = figures;
  const maxDdShown = isImpossibleDrawdown(figures.maxDd12m) ? null : figures.maxDd12m;
  const ytdTone = signTone(ytd, 1, 100);
  // Two decimals, as the factsheet prints a tail-risk figure.
  const maxDdTone = drawdownTone(maxDdShown, 2, 100);

  // Only a dash with no series behind it points at the note below.
  const noLiveFigures = noteBelow && figures.seriesEndDay === null;
  const noFiguresPointer = (value: number | null, withheld = false) =>
    value === null && noLiveFigures && !withheld ? (
      <span className="sr-only">No live figures yet. See the note below.</span>
    ) : null;

  const sharpeWithheld = sharpeState === "withheld";
  const sharpeContent: ReactNode =
    sharpeRecord === null || (sharpe === null && !sharpeWithheld)
      ? "—"
      : annualizedCell(formatNumber(sharpe, 2), sharpeState, sharpeRecord);

  // Phase 289 plan 05 (G1): the Strategies cell counts the S2 rows. S2 does not render
  // when AUM is refused, and with no rows to count (the terminals are not known, or
  // there are none) there is nothing to count, so the cell prints a dash (OI-8 interim).
  const strategyCount =
    aum !== null && strategyRows !== null && strategyRows.length > 0
      ? strategyRows.length.toLocaleString("en-US")
      : "—";

  // Null while the year of the last return is running; "2026" once it is over.
  const ytdYear = endedYear(figures.seriesEndDay);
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
          unpricedNativeAccounts={unpricedNativeAccounts}
        />
        <div className="grid grid-cols-1 @lg:grid-cols-3">
          <Group title="Return · USD">
            <Cell
              // The factsheet's year rule: "Last year (2026)" once the year of the figure is over.
              label={figures.seriesEndDay && ytdYear ? yearRowLabel(figures.seriesEndDay) : "YTD TWR"}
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
          </Group>
          <Group title="Risk · USD">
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
                  {formatUnsignedPercent(maxDdShown, 2)}
                  {noFiguresPointer(maxDdShown)}
                </>
              }
              tone={maxDdTone && TONE_CLASS[maxDdTone]}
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
        {SERIES_CAPTION}
        {figures.seriesEndDay !== null &&
          derivedCurveComputedAt !== null &&
          ` Computed ${formatDayTime(derivedCurveComputedAt)}.`}
      </p>
    </section>
  );
}
