import { useState, type ReactNode } from "react";
import { DataPanel } from "@/components/ui/DataPanel";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { returnYtd, type KeyNative, type StrategyRow } from "@/lib/aum-breakdown";
import { degradePlainText, degradeSegments } from "@/lib/degrade-warnings";
import { venueLabel } from "@/lib/display-labels";
import { formatEur, formatEurUsdRate, formatUsd, formatUsdPrice } from "@/lib/dollar-validation";
import { endedYear } from "@/lib/ended-year";
import type { KeyContribution } from "@/lib/book-performance";
import type { KeyFeed } from "@/lib/key-feeds";
import type { FailingKeyExit } from "@/lib/queries";
import { formatFixedSigned, roundForDisplay, signTone } from "@/lib/factsheet/display-sign";
import { formatCloseDay, nativeAmount } from "@/lib/factsheet/returns-unit";
import { MIN_PAIRED_OBSERVATIONS } from "@/lib/factsheet/joint";
import { cn, formatDay, formatPercent } from "@/lib/utils";
import { riskShares, type RiskShares } from "../lib/risk-share";

/**
 * Phase 289 plan 06 (BAUM-03, BAUM-05, EXPO-02; 288 S2). "AUM by strategy": one row per key
 * terminal, read from the stored compose payload (never summed from `key_inputs`, 288 R1),
 * and a Total row that is the S1 figure itself.
 *
 * ⛔ The Total's Capital is `aum.usd`, never the sum of the printed rows: the compose
 * asserts the unrounded terminals sum to the curve's last point before it writes the
 * curve, so the rows and the Total agree up to whole-dollar rounding, and the rounding
 * caption names that bound when the printed rows do not add up.
 *
 * The component prints what it is handed. The rows arrive sorted (`buildStrategyRows`).
 * Rendering nothing when there are no rows keeps S2 out of the pre-289 state; the mount
 * also gates on `aum` (S1's caption points at the note instead).
 *
 * Return YTD is a plain time-weighted return, not annualized, so no record-length gate
 * withholds it. Its tone follows the value as ROUNDED to the 1 decimal it prints.
 *
 * A Return YTD dash carries the sr-only reason `NO_RETURN_SR` (q6-copy); a key named in
 * `failing_key_exits` that also holds a terminal (so S3 says nothing of it) gets a muted line
 * under its row, the shipped failing-key sentence for its exit (q9-s2line).
 *
 * Contribution YTD (293 UI-SPEC S2, PERF-01) prints the stored contributions and their sum;
 * nothing here recomputes one. The Total sums every stored entry, keys without a row included
 * (they share one row of their own), because that sum is the book's YTD TWR. No stored list (a
 * payload written before 293): no column (OI-9).
 *
 * Design build step 6 (2026-12-30): one table for capital, risk, return and contribution, in one
 * box. Below its table width every row is a small block with the same figures, never a table
 * that is cut off or scrolls sideways; explicit roles keep it a table for a screen reader,
 * because `display: grid` and `block` drop the native ones.
 */

/** The founder's sr-only reason for a Return YTD dash (q6-copy). */
export const NO_RETURN_SR = "No return to show for this year yet.";

/** The dash reason under a header that names a finished year. */
export const noReturnSr = (year: string | null): string =>
  year === null ? NO_RETURN_SR : `No return to show for ${year}.`;

/** The sr-only reason for a Contribution YTD dash (293 OI-8): the row's return may print. */
const noContributionSr = (year: string | null): string =>
  `No contribution to show for ${year ?? "this year yet"}.`;

/** Whole dollars exactly as `formatUsd` prints them, so the printed rows can be summed honestly. */
const printedDollars = (n: number): number => Number(n.toFixed(0)) + 0;

const toneClass = (v: number | null, dp = 1): string => {
  const tone = signTone(v, dp, 100);
  return tone === "positive" ? "text-positive" : tone === "negative" ? "text-negative" : "";
};

/** A contribution in points: `+3.2 pts`. A value that rounds to zero prints `0.0 pts`. */
const formatPoints = (v: number, suffix = " pts"): string =>
  formatFixedSigned(v, { dp: 1, scale: 100, suffix, plus: true });

/**
 * Phase 289 plan 07 (BAUM-03; 288 S2 Strategy cell, line 2): the venue, the key's account
 * unit (`api_keys.account_currency`, UI-SPEC OI-9), then `feeds {strategy name}` for a key
 * linked to a strategy. A nameless composite feed (a strategy that is not the owner's, or
 * one whose embed is gone) prints `feeds a composite strategy` (288), the name part being
 * `a composite strategy`; a nameless single link reads
 * `Unnamed strategy`, the fallback Profile's key card prints. Profile's rule applies: every
 * feed is named whatever its status. Several feeds are joined with a comma in the order
 * handed over (`sortFeeds`; interim, plan 289-13). A key whose feeds are unknown (the read
 * failed, so the key is absent from the map) prints no feeds part, never "feeds nothing".
 */
function feedName(feed: KeyFeed): string {
  if (feed.name !== null && feed.name.trim() !== "") return feed.name;
  return feed.kind === "composite" ? "a composite strategy" : "Unnamed strategy";
}

/** 291 S2: a non-USD key's own amount and the dated rate behind its Capital (DESIGN.md Numbers Contract). */
function nativeSegment({ unit, level, rateUsd, rateDay }: KeyNative): string {
  const day = formatCloseDay(rateDay);
  return unit === "EUR"
    ? `${formatEur(level)} at ${formatEurUsdRate(rateUsd)}, ECB fixing of ${day}`
    : `${nativeAmount(level, unit)} at ${formatUsdPrice(rateUsd)}, daily BTC close of ${day}`;
}

export type KeyLineSource = { id: string; exchange: string; account_currency?: string | null };

function keyLine2(
  key: KeyLineSource,
  feeds: ReadonlyArray<KeyFeed> | undefined,
): string {
  const parts = [venueLabel(key.exchange)];
  const unit = key.account_currency?.trim();
  if (unit) parts.push(unit);
  if (feeds !== undefined && feeds.length > 0) {
    parts.push(`feeds ${feeds.map(feedName).join(", ")}`);
  }
  return parts.join(" · ");
}

/** A dash is colourless and carries its reason for a screen reader. */
function Dash({ reason }: { reason: string }) {
  return (
    <>
      —<span className="sr-only">{reason}</span>
    </>
  );
}

function ReturnYtdCell({
  value,
  fromDay,
  year,
}: {
  value: number | null;
  fromDay: string | null;
  year: string | null;
}) {
  if (value === null) return <Dash reason={noReturnSr(year)} />;
  return (
    <>
      <span data-testid="aum-return-ytd" className={toneClass(value)}>
        {formatPercent(value, 1)}
      </span>
      {fromDay !== null && (
        <span
          data-testid="aum-return-from"
          className="block text-explanation font-sans font-normal text-text-muted"
        >
          from {formatDay(fromDay)}
        </span>
      )}
    </>
  );
}

function LastDayCell({ value, day }: { value: number | null; day: string }) {
  if (value === null) return <Dash reason={`No return to show for ${formatDay(day)}.`} />;
  return <span className={toneClass(value, 2)}>{formatPercent(value, 2)}</span>;
}

/** The figure with a thin bar under it, so the shares compare at a glance. */
function ShareCell({ value }: { value: number }) {
  return (
    <>
      {formatPercent(value, 1, { signed: false })}
      <span aria-hidden="true" className="mt-1 block h-1 bg-border/60">
        <span
          className="block h-full bg-text-muted"
          style={{ width: `${Math.min(Math.max(value, 0), 1) * 100}%` }}
        />
      </span>
    </>
  );
}

const RISK_DASH = {
  "few-days": "Too few shared days of returns yet.",
  "below-zero": "Not measured while an account is below zero.",
  "no-movement": "Together the returns did not move, so there is no risk to share.",
} as const;

/** One bar of the contribution steps, in points: it starts where the bar above it ended. */
type Step = { start: number; end: number };

function ContributionCell({
  value,
  year,
  step,
  scale,
  total = false,
}: {
  value: number | null;
  year: string | null;
  step: Step | undefined;
  /** The lowest and highest point any step reaches, zero included. */
  scale: Step;
  total?: boolean;
}) {
  if (value === null || step === undefined) return <Dash reason={noContributionSr(year)} />;
  const range = scale.end - scale.start;
  const at = (v: number) => (range > 0 ? ((v - scale.start) / range) * 100 : 0);
  const left = at(Math.min(step.start, step.end));
  const tone = signTone(value, 1, 100);
  return (
    <span className="flex items-center gap-3">
      <span aria-hidden="true" className="relative h-2.5 min-w-0 flex-1">
        <span className="absolute -inset-y-1 w-px bg-border" style={{ left: `${at(0)}%` }} />
        <span
          data-testid="aum-contribution-bar"
          data-end={step.end}
          className={cn(
            "absolute inset-y-0 min-w-px",
            total
              ? "bg-text-primary"
              : tone === "positive"
                ? "bg-positive"
                : tone === "negative"
                  ? "bg-negative"
                  : "bg-text-muted",
          )}
          style={{ left: `${left}%`, width: `${at(Math.max(step.start, step.end)) - left}%` }}
        />
      </span>
      <span data-testid="aum-contribution-ytd" className={cn("min-w-[9ch] whitespace-nowrap text-right", toneClass(value))}>
        {formatPoints(value)}
      </span>
    </span>
  );
}

const ROW =
  "grid grid-cols-3 gap-x-4 gap-y-2 border-b border-border/50 px-4 py-3 @2xl:table-row";
const NAME = "min-w-0 wrap-anywhere align-top @2xl:table-cell @2xl:py-3 @2xl:pl-4 @2xl:pr-2";
const FIGURE =
  "min-w-0 align-top font-mono tabular-nums text-text-primary @2xl:table-cell @2xl:px-2 @2xl:py-3 @2xl:text-right";
const HEAD = "px-2 py-2 text-right font-semibold";

/** One figure. In the stacked rows its column name stands above it; the header row has it otherwise. */
function Figure({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <td role="cell" className={cn(FIGURE, className)}>
      <span
        aria-hidden="true"
        data-stacked-label={label}
        className="block text-micro font-normal uppercase tracking-[0.14em] text-text-muted before:content-[attr(data-stacked-label)] @2xl:hidden"
      />
      {children}
    </td>
  );
}

/**
 * q9-s2line: the shipped failing-key sentence for a key that holds a terminal, muted, under its
 * row. An undated exit prints nothing: the sentence needs a day, and a key with no return day
 * holds no terminal (so it is S3's, not S2's).
 */
function failingExitLine(exit: FailingKeyExit | undefined, label: string) {
  if (exit === undefined || exit.day === null) return null;
  const id =
    exit.reason === "sync_failing"
      ? "allocation.failing-key-sync-failing"
      : "allocation.failing-key-read-incomplete";
  return (
    <DegradeLine
      id={id}
      segments={degradeSegments(id, { labels: [label], day: exit.day })}
      element="p"
      className="mt-1 text-explanation text-text-muted"
    />
  );
}

export function AumByStrategyTable({
  aum,
  rows,
  perKeyReturnsByApiKeyId,
  totalYtdTwr,
  apiKeys = [],
  keyFeedsByApiKeyId = {},
  failingKeyExits = [],
  keyContributions = null,
  totalLastDay = null,
  children,
}: {
  aum: { usd: number; asOfDay: string };
  rows: StrategyRow[];
  perKeyReturnsByApiKeyId: Readonly<Record<string, ReadonlyArray<{ date: string; value: number }>>>;
  /** The value the glance's YTD TWR cell reads (null when it prints a dash). */
  totalYtdTwr: number | null;
  /** The payload's keys: the venue and unit of line 2. A key absent here prints no line 2. */
  apiKeys?: ReadonlyArray<KeyLineSource>;
  /** The payload's key-to-strategy names; `{}` when the read failed. */
  keyFeedsByApiKeyId?: Readonly<Record<string, ReadonlyArray<KeyFeed>>>;
  /**
   * The failing-key exits the missing-data message does not already name (the caller
   * filters, as for S3). A dated exit for a key with a row here prints its shipped sentence.
   */
  failingKeyExits?: ReadonlyArray<FailingKeyExit>;
  /** The stored per-key YTD contributions; null when the payload carries none. */
  keyContributions?: ReadonlyArray<KeyContribution> | null;
  /** The allocation's return on the AUM day alone, or null when it has none for that day. */
  totalLastDay?: number | null;
  /** What belongs under the rows in the same box: the accounts not in AUM. */
  children?: ReactNode;
}) {
  const [showHeld, setShowHeld] = useState(false);
  if (rows.length === 0) return null;
  // Every figure below is for the calendar year of the AUM day; once that year is over, the
  // headers name it.
  const year = endedYear(aum.asOfDay);
  const keyById = new Map(apiKeys.map((k) => [k.id, k]));
  const exitById = new Map(failingKeyExits.map((e) => [e.apiKeyId, e]));

  const hasContributionColumn = keyContributions !== null;
  // One gate (OI-17): no YTD TWR on the glance, no contribution to it anywhere here.
  const contributions = totalYtdTwr === null ? [] : (keyContributions ?? []);
  const contributionById = new Map(contributions.map((c) => [c.apiKeyId, c.contributionYtd]));
  const sumOf = (list: ReadonlyArray<KeyContribution>) =>
    list.reduce((acc, c) => acc + c.contributionYtd, 0);
  const totalContribution = contributions.length > 0 ? sumOf(contributions) : null;
  // What the Total counts and no row shows, so the rows and the caption reach the Total.
  const rowIds = new Set(rows.map((r) => r.apiKeyId));
  const otherContribution = sumOf(contributions.filter((c) => !rowIds.has(c.apiKeyId)));
  const showOther = roundForDisplay(otherContribution, 1, 100) !== 0;

  // Each step starts where the one above it ended, so the last one ends at the Total.
  const steps = new Map<string, Step>();
  let reached = 0;
  for (const r of rows) {
    const value = contributionById.get(r.apiKeyId);
    if (value === undefined) continue;
    steps.set(r.apiKeyId, { start: reached, end: reached + value });
    reached += value;
  }
  const otherStep = { start: reached, end: reached + otherContribution };
  const totalStep = { start: 0, end: totalContribution ?? 0 };
  const ends = [0, totalStep.end, ...[...steps.values()].map((s) => s.end)];
  const scale = { start: Math.min(...ends), end: Math.max(...ends) };

  const risk = riskShares(rows, perKeyReturnsByApiKeyId);
  const share = (capital: number) => (aum.usd > 0 ? capital / aum.usd : null);

  // A key's native amount only when it is in the account's current currency.
  const heldAs = (r: StrategyRow) =>
    r.native !== undefined && r.native.unit === keyById.get(r.apiKeyId)?.account_currency?.trim()
      ? nativeSegment(r.native)
      : null;
  const anyHeldAs = rows.some((r) => heldAs(r) !== null);

  const withCapital = rows.filter((r) => r.capitalUsd !== null);
  const m = withCapital.length;
  const n = rows.length;
  const totalLabel =
    m === n ? "Total" : `Total · ${m} of ${n} strategies have a capital figure`;

  // The caption renders only when the PRINTED rows do not add up to the PRINTED total.
  const printedRowsSum = withCapital.reduce((acc, r) => acc + printedDollars(r.capitalUsd as number), 0);
  const roundingCaption =
    m > 0 && printedRowsSum !== printedDollars(aum.usd)
      ? `Rows are rounded to whole dollars; their sum can differ from the total by at most ${formatUsd(Math.ceil(m / 2))}.`
      : null;

  const returnLabel = `Return ${year ?? "YTD"}`;
  const contributionLabel = `Contribution ${year ?? "YTD"}`;

  return (
    <DataPanel
      title="AUM by strategy"
      headingLevel={2}
      section
      sentence={riskSentence(rows, risk, aum.usd)}
      // The two shares stand in each block below.
      phoneSentence={null}
      actions={
        anyHeldAs && (
          <button
            type="button"
            aria-expanded={showHeld}
            onClick={() => setShowHeld((v) => !v)}
            className="inline-flex min-h-6 items-center text-small text-accent hover:underline"
          >
            {showHeld ? "Hide held as" : "Held as"}
          </button>
        )
      }
      flush
      className="@container mb-3.5"
      data-testid="aum-by-strategy"
    >
      <table
        role="table"
        aria-label="AUM by strategy"
        className="block w-full text-small @2xl:table"
        data-table="aum-by-strategy"
      >
        <thead role="rowgroup" className="sr-only @2xl:not-sr-only @2xl:table-header-group">
          <tr
            role="row"
            className="border-b border-border text-left align-bottom text-micro font-mono font-semibold uppercase tracking-[0.14em] text-text-muted"
          >
            <th role="columnheader" scope="col" className="py-2 pl-4 pr-2 font-semibold">
              Strategy
            </th>
            <th role="columnheader" scope="col" className={HEAD}>
              AUM
            </th>
            <th role="columnheader" scope="col" className={HEAD}>
              Share of AUM
            </th>
            <th role="columnheader" scope="col" className={HEAD}>
              Share of risk
            </th>
            <th role="columnheader" scope="col" className={HEAD}>
              Last day
            </th>
            <th role="columnheader" scope="col" className={HEAD}>
              {returnLabel}
            </th>
            {hasContributionColumn && (
              <th role="columnheader" scope="col" className="w-44 py-2 pl-2 pr-4 text-right font-semibold @4xl:w-60">
                {contributionLabel}
              </th>
            )}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block @2xl:table-row-group">
          {rows.map((r) => {
            const returns = perKeyReturnsByApiKeyId[r.apiKeyId] ?? [];
            const ytd = returnYtd(returns, aum.asOfDay);
            const lastDay = returns.find((p) => p.date === aum.asOfDay)?.value;
            const aumShare = r.capitalUsd === null ? null : share(r.capitalUsd);
            const riskShare = risk.byKey.get(r.apiKeyId);
            const held = showHeld ? heldAs(r) : null;
            const notPriced =
              r.incompleteDay === null
                ? "No capital figure yet."
                : degradePlainText(
                    degradeSegments("allocation.aum-by-strategy.not-priced", { day: r.incompleteDay }),
                  );
            return (
              <tr
                role="row"
                key={r.apiKeyId}
                className={ROW}
                data-testid="aum-strategy-row"
                data-api-key-id={r.apiKeyId}
              >
                <td role="cell" className={cn(NAME, "col-span-2")}>
                  <div className="font-semibold text-text-primary">{r.label}</div>
                  {keyById.has(r.apiKeyId) && (
                    <div
                      data-testid="aum-strategy-line2"
                      className="mt-0.5 text-explanation text-text-secondary"
                    >
                      {keyLine2(
                        keyById.get(r.apiKeyId) as KeyLineSource,
                        keyFeedsByApiKeyId[r.apiKeyId],
                      )}
                    </div>
                  )}
                  {held !== null && (
                    <p data-testid="aum-held-as" className="mt-0.5 text-explanation text-text-secondary">
                      {held}
                    </p>
                  )}
                  {r.pricedThrough !== null && r.pricedThrough !== aum.asOfDay && (
                    <p data-testid="aum-priced-through" className="mt-0.5 text-explanation text-text-secondary">
                      Priced through {formatDay(r.pricedThrough)}
                    </p>
                  )}
                  {failingExitLine(exitById.get(r.apiKeyId), r.label)}
                  {r.incompleteDay !== null && (
                    <DegradeLine
                      id="allocation.aum-by-strategy.not-priced"
                      segments={degradeSegments("allocation.aum-by-strategy.not-priced", {
                        day: r.incompleteDay,
                      })}
                      element="p"
                      className="mt-1 text-explanation text-warning"
                    />
                  )}
                  {r.basis === "wallet_only" && r.readingDay !== null && (
                    <DegradeLine
                      id="allocation.aum-by-strategy.wallet-only"
                      segments={degradeSegments("allocation.aum-by-strategy.wallet-only", {
                        day: r.readingDay,
                      })}
                      element="p"
                      className="mt-1 text-explanation text-warning"
                    />
                  )}
                </td>
                <Figure label="AUM" className="text-right">
                  {r.capitalUsd === null ? <Dash reason={notPriced} /> : formatUsd(r.capitalUsd)}
                </Figure>
                <Figure label="Share of AUM">
                  {aumShare === null ? (
                    <Dash reason={r.capitalUsd === null ? notPriced : "The allocation has no capital."} />
                  ) : (
                    <ShareCell value={aumShare} />
                  )}
                </Figure>
                <Figure label="Share of risk">
                  {riskShare !== undefined ? (
                    <ShareCell value={riskShare} />
                  ) : (
                    <Dash
                      reason={
                        r.capitalUsd === null
                          ? notPriced
                          : risk.unmeasured !== null && !risk.noReturns.includes(r.label)
                            ? RISK_DASH[risk.unmeasured]
                            : "No daily returns yet."
                      }
                    />
                  )}
                </Figure>
                <Figure label="Last day">
                  <LastDayCell
                    value={lastDay !== undefined && Number.isFinite(lastDay) ? lastDay : null}
                    day={aum.asOfDay}
                  />
                </Figure>
                <Figure label={returnLabel}>
                  <ReturnYtdCell value={ytd?.value ?? null} fromDay={ytd?.fromDay ?? null} year={year} />
                </Figure>
                {hasContributionColumn && (
                  <Figure label={contributionLabel} className="col-span-2 @2xl:pr-4">
                    <ContributionCell
                      value={contributionById.get(r.apiKeyId) ?? null}
                      year={year}
                      step={steps.get(r.apiKeyId)}
                      scale={scale}
                    />
                  </Figure>
                )}
              </tr>
            );
          })}
          {showOther && (
            <tr role="row" className={ROW} data-testid="aum-other-row">
              <td role="cell" colSpan={6} className={cn(NAME, "text-text-secondary")}>
                Accounts not in today&apos;s AUM
              </td>
              <Figure label={contributionLabel} className="col-span-2 @2xl:pr-4">
                <ContributionCell value={otherContribution} year={year} step={otherStep} scale={scale} />
              </Figure>
            </tr>
          )}
        </tbody>
        <tfoot role="rowgroup" className="block font-semibold @2xl:table-footer-group">
          <tr role="row" className={cn(ROW, "border-b-0 border-t border-t-border")} data-testid="aum-total-row">
            <th role="rowheader" scope="row" className={cn(NAME, "col-span-2 text-left font-semibold text-text-primary")}>
              {totalLabel}
            </th>
            <Figure label="AUM" className="text-right">
              {formatUsd(aum.usd)}
            </Figure>
            <Figure label="Share of AUM">{formatPercent(1, 1, { signed: false })}</Figure>
            <Figure label="Share of risk">
              {risk.byKey.size > 0 ? (
                formatPercent(1, 1, { signed: false })
              ) : (
                <Dash
                  reason={risk.unmeasured === null ? "No daily returns yet." : RISK_DASH[risk.unmeasured]}
                />
              )}
            </Figure>
            <Figure label="Last day">
              <LastDayCell value={totalLastDay} day={aum.asOfDay} />
            </Figure>
            <Figure label={returnLabel}>
              <ReturnYtdCell value={totalYtdTwr} fromDay={null} year={year} />
            </Figure>
            {hasContributionColumn && (
              <Figure label={contributionLabel} className="col-span-2 @2xl:pr-4">
                <ContributionCell value={totalContribution} year={year} step={totalStep} scale={scale} total />
              </Figure>
            )}
          </tr>
        </tfoot>
      </table>
      {(risk.unmeasured !== null || risk.noReturns.length > 0 || roundingCaption !== null) && (
        <div className="space-y-1 border-t border-border px-4 py-2 text-explanation text-text-muted">
          {risk.unmeasured === "few-days" && (
            <DegradeLine
              id="allocation.risk.few-shared-days"
              segments={degradeSegments("allocation.risk.few-shared-days", {
                days: MIN_PAIRED_OBSERVATIONS,
              })}
              element="p"
            />
          )}
          {risk.unmeasured === "below-zero" && (
            <p>The share of risk is not measured while an account is below zero.</p>
          )}
          {risk.unmeasured === "no-movement" && (
            <p>Together these returns did not move, so there is no risk to share.</p>
          )}
          {risk.noReturns.length > 0 && (
            <DegradeLine
              id="allocation.risk.no-returns-excluded"
              segments={degradeSegments("allocation.risk.no-returns-excluded", {
                labels: risk.noReturns,
              })}
              element="p"
            />
          )}
          {roundingCaption !== null && <p data-testid="aum-rounding-caption">{roundingCaption}</p>}
        </div>
      )}
      {children}
    </DataPanel>
  );
}

/**
 * The strategy with the largest share of the risk, beside its share of AUM. Needs two to compare,
 * and a share for every row: with one unmeasured the two percentages have different bases.
 */
function riskSentence(rows: StrategyRow[], risk: RiskShares, aumUsd: number): ReactNode {
  const measured = rows.filter((r) => (risk.byKey.get(r.apiKeyId) ?? 0) > 0);
  if (risk.byKey.size < rows.length || measured.length < 2 || !(aumUsd > 0)) return null;
  const riskOf = (r: StrategyRow) => risk.byKey.get(r.apiKeyId) as number;
  const top = measured.reduce((a, b) => (riskOf(b) > riskOf(a) ? b : a));
  const whole = (v: number) => (
    <strong className="font-semibold text-text-primary">{formatPercent(v, 0, { signed: false })}</strong>
  );
  return (
    <>
      <span className="wrap-anywhere">{top.label}</span> carries {whole(riskOf(top))} of the risk on{" "}
      {whole((top.capitalUsd as number) / aumUsd)} of AUM.
    </>
  );
}
