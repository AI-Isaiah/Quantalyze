import { useId } from "react";
import { ResponsiveTable } from "@/components/ResponsiveTable";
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
import { formatDay, formatPercent } from "@/lib/utils";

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
 * Founder rulings 2026-12-21 (plan 289-13): a Return YTD dash carries the sr-only reason
 * `NO_RETURN_SR` (q6-copy); the Total row's Priced through cell prints the S1 as-of day
 * (q7-asof); a key named in `failing_key_exits` that also holds a terminal (so S3 says nothing
 * of it) gets a muted line under its row, the shipped failing-key sentence for its exit
 * (q9-s2line, no new copy).
 *
 * Contribution YTD (293 UI-SPEC S2, PERF-01) prints the stored contributions and their sum;
 * nothing here recomputes one. The Total sums every stored entry, keys without a row included,
 * because that sum is the book's YTD TWR. No stored list (a payload written before 293): no
 * column (OI-9).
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

const toneClass = (v: number | null): string => {
  const tone = signTone(v, 1, 100);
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
  native: KeyNative | undefined,
): string {
  const parts = [venueLabel(key.exchange)];
  const unit = key.account_currency?.trim();
  if (unit) parts.push(unit);
  // An account whose currency changed since the last compose keeps the plain line.
  if (native !== undefined && native.unit === unit) parts.push(nativeSegment(native));
  if (feeds !== undefined && feeds.length > 0) {
    parts.push(`feeds ${feeds.map(feedName).join(", ")}`);
  }
  return parts.join(" · ");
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
  // A dash is colourless and carries the founder's sr-only reason (q6-copy).
  if (value === null) {
    return (
      <>
        —<span className="sr-only">{noReturnSr(year)}</span>
      </>
    );
  }
  return (
    <>
      <span data-testid="aum-return-ytd" className={toneClass(value)}>
        {formatPercent(value, 1)}
      </span>
      {fromDay !== null && (
        <span
          data-testid="aum-return-from"
          className="block text-caption font-sans font-normal text-text-muted"
        >
          from {formatDay(fromDay)}
        </span>
      )}
    </>
  );
}

function ContributionCell({ value, year }: { value: number | null; year: string | null }) {
  if (value === null) {
    return (
      <>
        —<span className="sr-only">{noContributionSr(year)}</span>
      </>
    );
  }
  return (
    <span data-testid="aum-contribution-ytd" className={toneClass(value)}>
      {formatPoints(value)}
    </span>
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
      className="mt-1 text-caption text-text-muted"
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
}) {
  const headingId = useId();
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
  const departedContribution = sumOf(contributions.filter((c) => !rowIds.has(c.apiKeyId)));
  const showDeparted = roundForDisplay(departedContribution, 1, 100) !== 0;

  const share = (capital: number): string =>
    aum.usd > 0 ? formatPercent(capital / aum.usd, 1, { signed: false }) : "—";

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

  return (
    <section
      aria-labelledby={headingId}
      className="mt-8"
      data-testid="aum-by-strategy"
    >
      <h2
        id={headingId}
        className="text-sm font-semibold uppercase tracking-wider text-text-primary"
      >
        AUM by strategy
      </h2>
      <div className="mt-2 border border-border bg-surface">
        <ResponsiveTable label="AUM by strategy">
          <table className="w-full text-sm" data-table="aum-by-strategy">
            <thead>
              <tr className="border-b border-border text-left text-micro font-mono font-semibold uppercase tracking-[0.14em] text-text-muted">
                <th scope="col" className="px-4 py-3 font-semibold">
                  Strategy
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  Capital
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  Share of AUM
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  Return {year ?? "YTD"}
                </th>
                {hasContributionColumn && (
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Contribution {year ?? "YTD"}
                  </th>
                )}
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  Priced through
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const ytd = returnYtd(perKeyReturnsByApiKeyId[r.apiKeyId] ?? [], aum.asOfDay);
                return (
                  <tr
                    key={r.apiKeyId}
                    className="border-b border-border/50 last:border-0"
                    data-testid="aum-strategy-row"
                    data-api-key-id={r.apiKeyId}
                  >
                    <td className="px-4 py-3 align-top">
                      <div className="font-semibold text-text-primary">{r.label}</div>
                      {keyById.has(r.apiKeyId) && (
                        <div
                          data-testid="aum-strategy-line2"
                          className="mt-0.5 text-caption text-text-secondary"
                        >
                          {keyLine2(
                            keyById.get(r.apiKeyId) as KeyLineSource,
                            keyFeedsByApiKeyId[r.apiKeyId],
                            r.native,
                          )}
                        </div>
                      )}
                      {failingExitLine(exitById.get(r.apiKeyId), r.label)}
                      {r.incompleteDay !== null && (
                        <DegradeLine
                          id="allocation.aum-by-strategy.not-priced"
                          segments={degradeSegments("allocation.aum-by-strategy.not-priced", {
                            day: r.incompleteDay,
                          })}
                          element="p"
                          className="mt-1 text-caption text-warning"
                        />
                      )}
                      {r.basis === "wallet_only" && r.readingDay !== null && (
                        <DegradeLine
                          id="allocation.aum-by-strategy.wallet-only"
                          segments={degradeSegments("allocation.aum-by-strategy.wallet-only", {
                            day: r.readingDay,
                          })}
                          element="p"
                          className="mt-1 text-caption text-warning"
                        />
                      )}
                    </td>
                    <td className="px-4 py-3 text-right align-top font-mono tabular-nums text-text-primary">
                      {r.capitalUsd === null ? (
                        <>
                          —
                          {r.incompleteDay !== null && (
                            <span className="sr-only">
                              {degradePlainText(
                                degradeSegments("allocation.aum-by-strategy.not-priced", {
                                  day: r.incompleteDay,
                                }),
                              )}
                            </span>
                          )}
                        </>
                      ) : (
                        formatUsd(r.capitalUsd)
                      )}
                    </td>
                    <td className="px-4 py-3 text-right align-top font-mono tabular-nums text-text-primary">
                      {r.capitalUsd === null ? "—" : share(r.capitalUsd)}
                    </td>
                    <td className="px-4 py-3 text-right align-top font-mono tabular-nums text-text-primary">
                      <ReturnYtdCell value={ytd?.value ?? null} fromDay={ytd?.fromDay ?? null} year={year} />
                    </td>
                    {hasContributionColumn && (
                      <td className="px-4 py-3 text-right align-top font-mono tabular-nums text-text-primary">
                        <ContributionCell value={contributionById.get(r.apiKeyId) ?? null} year={year} />
                      </td>
                    )}
                    <td className="px-4 py-3 text-right align-top font-mono tabular-nums text-text-primary">
                      {r.pricedThrough === null ? "—" : formatDay(r.pricedThrough)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-border" data-testid="aum-total-row">
                <th
                  scope="row"
                  className="px-4 py-3 text-left text-sm font-semibold text-text-primary"
                >
                  {totalLabel}
                </th>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-text-primary">
                  {formatUsd(aum.usd)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-text-primary">
                  {formatPercent(1, 1, { signed: false })}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-text-primary">
                  <ReturnYtdCell value={totalYtdTwr} fromDay={null} year={year} />
                </td>
                {hasContributionColumn && (
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-text-primary">
                    <ContributionCell value={totalContribution} year={year} />
                  </td>
                )}
                <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-text-primary">
                  {formatDay(aum.asOfDay)}
                </td>
              </tr>
            </tfoot>
          </table>
        </ResponsiveTable>
      </div>
      {showDeparted && (
        <p data-testid="aum-departed-caption" className="mt-4 text-caption text-text-muted">
          Includes{" "}
          <span className="font-mono tabular-nums">{formatPoints(departedContribution, "")}</span>{" "}
          pts from keys no longer in your allocation.
        </p>
      )}
      {roundingCaption !== null && (
        <p
          data-testid="aum-rounding-caption"
          className={`${showDeparted ? "mt-1" : "mt-4"} text-caption text-text-muted`}
        >
          {roundingCaption}
        </p>
      )}
    </section>
  );
}
