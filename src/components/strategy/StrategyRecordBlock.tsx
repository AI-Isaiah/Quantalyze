import type { ReactNode } from "react";
import Link from "next/link";
import { NowrapWords } from "@/components/ui/NowrapWords";
import { Sparkline } from "@/components/charts/Sparkline";
import { sparklineColor } from "@/lib/sparkline-color";
import { TRUST_TIER_TOKENS } from "@/lib/design-tokens/trust-tier";
import { signTone } from "@/lib/factsheet/display-sign";
import { parseReturnsUnit } from "@/lib/factsheet/returns-unit";
import { SIX_MONTH_WINDOW_DAYS } from "@/lib/factsheet/compute";
import {
  gateAnnualized,
  gatedValue,
  isUnderOneYear,
  trackMonths,
  windowNeedsTitle,
  withheldCellTitle,
  withheldReason,
} from "@/lib/figure-gate";
import type { ListSeriesVerdictResult } from "@/lib/freshness";
import { termLabel } from "@/lib/glossary";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/utils";
import { annualizedCell, rowRecord } from "./annualized-cell";
import { DISCOVERY_COLUMNS, type DiscoveryColumn } from "./discovery-columns";
import { ReturnsUnitChip } from "./ReturnsUnitChip";
import { SharedAccountNote } from "./SharedAccountNote";
import { StaleSeriesChip, notRankedReason } from "./StaleSeriesChip";
import type { StrategyWithAnalytics } from "./StrategyTable";
import { SyncBadge } from "./SyncBadge";
import { UnitSwitchChip } from "./UnitSwitchChip";
import { VerifiedCheck } from "./VerifiedCheck";

/** The word a figure carries in the block, from the table's own column map. */
function labelOf(key: DiscoveryColumn["key"]): string {
  const col = DISCOVERY_COLUMNS.find((c) => c.key === key);
  if (!col) throw new Error(`discovery-columns has no entry for ${key}`);
  return col.blockLabel ?? col.label;
}

/** Where records are compared, only a loss is red (founder, 2026-12-30, choice 4). */
function returnInk(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "text-text-muted";
  return signTone(value, 2, 100) === "negative" ? "text-negative" : "text-text-primary";
}

function ink(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? "text-text-muted" : "text-text-primary";
}

function Figure({ label, tone, children }: { label: string; tone: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-micro font-mono uppercase tracking-[0.14em] text-text-muted">{label}</dt>
      <dd className={`whitespace-nowrap font-metric text-small tabular-nums ${tone}`}>{children}</dd>
    </div>
  );
}

/**
 * One strategy in a list on a phone: name, source, curve and every figure of the table row, with
 * nothing to scroll sideways for. The table draws the same row from 640 px up, and both read their
 * figures through the same gate, so the two cannot disagree. It carries no rank and no health score.
 */
export function StrategyRecordBlock({
  strategy: s,
  href,
  displayed,
  seriesVerdict,
  showAum,
  sharedNames,
  controls,
  action,
}: {
  strategy: StrategyWithAnalytics;
  href: string;
  /** The table's own verdict: may this row show its figures? */
  displayed: boolean;
  seriesVerdict: ListSeriesVerdictResult | null;
  showAum: boolean;
  sharedNames: readonly string[];
  /** Star and compare checkbox, beside the name. */
  controls?: ReactNode;
  /** The row action, under the figures. */
  action?: ReactNode;
}) {
  const a = s.analytics;
  const record = rowRecord(s);
  const gate = gateAnnualized(record);
  const months = record.unreadable ? null : trackMonths(record.spanDays);
  const sharpe = gatedValue(a.sharpe, gate);
  const volatility = gatedValue(a.volatility, gate);
  const underOneYear = isUnderOneYear(record);
  const cagr = gatedValue(a.cagr, gate);
  const sortino = gatedValue(a.sortino, gate);
  const curve = a.sparkline_returns ?? [];

  // A touch screen has no hover, so the reason of a dash is a visible sentence here.
  const reasons: string[] = [];
  if (!displayed) {
    reasons.push("No current figures for this strategy.");
  } else {
    if (gate === "withheld") {
      // An options book withholds every figure, not only the annualized ones.
      reasons.push(record.withheldBy ? withheldCellTitle(record) : withheldReason("record", record));
    }
    if (a.six_month_return == null && record.spanDays != null && record.spanDays < SIX_MONTH_WINDOW_DAYS) {
      reasons.push(windowNeedsTitle("6m"));
    }
    if (gate !== "withheld") {
      const missing = [sharpe == null && "Sharpe", underOneYear && sortino == null && "Sortino"].filter(Boolean);
      if (missing.length > 0) reasons.push(`${missing.join(" and ")} could not be computed for this record.`);
    }
    const notRanked = seriesVerdict && notRankedReason(seriesVerdict.verdict, seriesVerdict.thresholdDays);
    if (notRanked) reasons.push(notRanked);
  }
  if (showAum && s.aum == null) reasons.push("The manager has stated no AUM.");

  // Null also when the read of the source failed, so the words claim nothing about the manager.
  const source = s.trust_tier ? TRUST_TIER_TOKENS[s.trust_tier].label : "Source unavailable";

  return (
    <li className="border-b border-border px-4 pb-3 pt-1 last:border-0">
      <div className="flex items-center gap-2">
        <Link
          href={href}
          className="flex min-h-11 min-w-0 flex-1 items-center py-1.5 text-body font-semibold text-text-primary transition-colors hover:text-accent"
        >
          <span className="min-w-0">
            <NowrapWords text={s.name} breakOverlong />
          </span>
        </Link>
        {controls && <div className="-mr-3.5 flex shrink-0 items-center">{controls}</div>}
      </div>
      <div className="-mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-text-secondary">
        <span className="inline-flex items-center gap-1.5">
          {s.trust_tier === "api_verified" && <VerifiedCheck />}
          {[s.is_example ? "Example" : null, source, ...s.strategy_types].filter(Boolean).join(" \u00b7 ")}
        </span>
        <ReturnsUnitChip unit={a.unit_switch_coin ? null : parseReturnsUnit(a.native_unit)} variant="compact" />
        <UnitSwitchChip
          coin={a.unit_switch_coin}
          lastUsdDay={a.unit_switch_last_usd_day}
          firstCoinDay={a.unit_switch_first_coin_day}
        />
        {seriesVerdict && (
          <StaleSeriesChip
            verdict={seriesVerdict.verdict}
            seriesEnd={a.covered_through ?? a.series_end}
            ageDays={seriesVerdict.ageDays}
            thresholdDays={seriesVerdict.thresholdDays}
          />
        )}
        {/* The table's own rule: an example, or a row without figures, claims no sync. */}
        {displayed && !s.is_example && (
          <SyncBadge
            computedAt={a.computed_at}
            seriesEnd={a.series_end ?? null}
            coveredThrough={a.covered_through}
            tradesFetchedAt={a.trades_fetched_at ?? null}
            tradeFetchVenue={null}
            exchange={s.supported_exchanges?.[0]}
            tradeVenues={s.tradeVenues ?? null}
            listedExchanges={s.supported_exchanges ?? null}
            tradeVenuesUnavailable={s.tradeVenuesUnavailable ?? false}
            className="basis-full"
          />
        )}
      </div>
      <SharedAccountNote names={sharedNames} />
      <Sparkline
        data={curve}
        color={sparklineColor(curve)}
        width={324}
        height={44}
        className="mt-2 h-auto w-full overflow-visible"
        data-testid="sparkline-returns"
      />
      <dl className="mt-2 grid grid-cols-[1fr_1.15fr_1fr_0.75fr] gap-x-2 gap-y-2 @max-[20rem]:grid-cols-3">
        <Figure label={labelOf("cumulative_return")} tone={returnInk(a.cumulative_return)}>
          {formatPercent(a.cumulative_return)}
        </Figure>
        <Figure label={labelOf("max_drawdown")} tone={ink(a.max_drawdown)}>
          {formatPercent(a.max_drawdown)}
        </Figure>
        <Figure label={labelOf("sharpe")} tone={ink(sharpe)}>
          {annualizedCell(formatNumber(sharpe), gate, record)}
        </Figure>
        <Figure label={labelOf("track")} tone={months == null ? "text-text-muted" : "text-text-primary"}>
          {months == null ? "\u2014" : `${months} mo`}
        </Figure>
        <Figure label={labelOf("six_month_return")} tone={returnInk(a.six_month_return)}>
          {formatPercent(a.six_month_return)}
        </Figure>
        <Figure label={labelOf("volatility")} tone={ink(volatility)}>
          {annualizedCell(formatPercent(volatility, 2, { signed: false }), gate, record)}
        </Figure>
        {underOneYear ? (
          <Figure label={termLabel("sortino")} tone={ink(sortino)}>
            {annualizedCell(formatNumber(sortino), gate, record)}
          </Figure>
        ) : (
          <Figure label={labelOf("cagr")} tone={returnInk(cagr)}>
            {annualizedCell(formatPercent(cagr), gate, record)}
          </Figure>
        )}
        {showAum && (
          <Figure label={labelOf("aum")} tone={ink(s.aum)}>
            {formatCurrency(s.aum)}
          </Figure>
        )}
      </dl>
      {reasons.length > 0 && <p className="mt-2 text-caption text-text-secondary">{reasons.join(" ")}</p>}
      {/* A small button with a 44 px touch area, so it does not weigh more than the figures. */}
      {action && (
        <div className="mt-2.5 [&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-y-2.5 [&_button]:after:inset-x-0">
          {action}
        </div>
      )}
    </li>
  );
}
