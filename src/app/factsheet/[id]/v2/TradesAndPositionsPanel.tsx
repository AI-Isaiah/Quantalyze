"use client";

import type { ReactNode } from "react";
import { formatUsd, formatUsdSigned } from "@/lib/dollar-validation";
import type { TradeDollarFigures, TradeMixCounts, TradeStats } from "@/lib/factsheet/types";
import { formatDay } from "@/lib/utils";
import { FULL_HISTORY_NOTE, ScopeNote } from "./AnalyticalPanels";
import { BaseLeverageNote, useWindowedView } from "./basis-context";
import { usePayload } from "./factsheet-context";
import { intl, pct, ratio, signed } from "./format";

/**
 * Phase 283 (UPKP-02, UI-SPEC "Section: Trades & positions") - the body of the "Trades & positions"
 * section inside Advanced: the Trade statistics figure, in four groups, each figure printed once.
 * Plan 283-07 adds the Trade mix figure after it: two or four fill buckets, counts only.
 *
 * WHICH GATES APPLY, AND WHICH DO NOT. Every figure here is a count or a per-trade ratio, not an
 * annualized figure, so the record gate (194 D-15, `ANNUALIZED_KEYS` and the annualized joint
 * figures) does not apply to it, exactly as beta and correlation take none (CONTEXT, "Clarified
 * 2026-12-09 at plan check"). This file therefore reads no record verdict: a record under the
 * minimum shows every trade figure unchanged. It does not invent a gate. What applies instead:
 *
 *   - the unit views: the panel reads the payload the page is showing (`usePayload`), and the USD
 *     view's payload carries the same `tradeStats`, so the Units toggle never moves a figure;
 *   - the dollar gate (194 D-22, founder ruling 2026-12-09): the Dollar figures group prints the
 *     gated line, and no dollar digit, when the per-viewer strip left `dollars: "gated"`;
 *   - a figure that is null prints an uncoloured dash, never a guessed value.
 *
 * No value takes a tone: the sign character carries the meaning, and a sign is not a loss.
 */

type StatKey = Exclude<
  keyof TradeStats,
  "dollars" | "trade_mix" | "trade_mix_approximation" | "first_fill_at" | "last_fill_at"
>;
type Format = (v: number | null) => string;

const pct1: Format = (v) => pct(v, 1);
const ratio1: Format = (v) => ratio(v, 1);

type Row<K extends string> = { label: string; key: K; format: Format };

const GROUPS: { title: string; sayWhyName: string; rows: Row<StatKey>[] }[] = [
  {
    title: "Trades",
    sayWhyName: "Trades",
    rows: [
      { label: "Total trades", key: "total_positions", format: intl },
      { label: "Long trades", key: "long_count", format: intl },
      { label: "Short trades", key: "short_count", format: intl },
      { label: "Winning trades", key: "winners_count", format: intl },
      { label: "Losing trades", key: "losers_count", format: intl },
      // Unsigned: a rate cannot be negative (DESIGN.md 197 D-05). Named apart from the daily
      // "Win Rate (days)" so the census counter sees no repeat.
      { label: "Trade win rate", key: "win_rate", format: pct1 },
    ],
  },
  {
    title: "Positions",
    sayWhyName: "Positions",
    rows: [
      { label: "Open positions", key: "open_positions", format: intl },
      { label: "Closed positions", key: "closed_positions", format: intl },
      { label: "Avg duration (days)", key: "avg_duration_days", format: ratio1 },
    ],
  },
  {
    title: "Risk-reward",
    sayWhyName: "Risk-reward",
    rows: [
      { label: "Risk-reward ratio", key: "risk_reward_ratio", format: (v) => ratio(v) },
      { label: "Weighted risk-reward ratio", key: "weighted_risk_reward_ratio", format: (v) => signed(v) },
      // "Trade profit factor" is the per-trade one; the glossary `profit_factor` is the daily one,
      // so no label here is wrapped in `Term`.
      { label: "Trade profit factor", key: "profit_factor", format: (v) => ratio(v) },
      { label: "Payoff ratio", key: "payoff_ratio", format: (v) => ratio(v) },
      { label: "Long profit factor", key: "profit_factor_long", format: (v) => ratio(v) },
      { label: "Short profit factor", key: "profit_factor_short", format: (v) => ratio(v) },
      { label: "System quality number (SQN)", key: "sqn", format: (v) => signed(v) },
    ],
  },
];

const DOLLAR_ROWS: Row<keyof TradeDollarFigures>[] = [
  { label: "Gross volume", key: "gross_volume_usd", format: formatUsd },
  { label: "Mean trade size", key: "mean_trade_size_usd", format: formatUsd },
  { label: "Daily turnover", key: "mean_daily_turnover_usd", format: formatUsd },
  { label: "Monthly turnover", key: "mean_monthly_turnover_usd", format: formatUsd },
  { label: "Expectancy per trade", key: "expectancy", format: formatUsdSigned },
];

const GATED_LINE = "Dollar figures are shown to allocators and to the strategy's manager.";

const isNumber = (v: number | null): v is number => v !== null && Number.isFinite(v);

function GroupHeading({ children }: { children: string }) {
  return (
    <h4 className="mb-2 border-b border-border pb-1 font-mono text-micro uppercase tracking-[0.18em] text-text-muted">
      {children}
    </h4>
  );
}

function SayWhy({ testId, children }: { testId?: string; children: string }) {
  return (
    <p data-testid={testId} className="text-micro text-text-muted">
      {children}
    </p>
  );
}

function StatRows({ rows }: { rows: { label: string; text: string }[] }) {
  return (
    <dl>
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex items-baseline justify-between gap-3 border-b border-border/30 py-1 last:border-0"
        >
          <dt className="font-mono text-micro uppercase tracking-[0.18em] text-text-muted">{row.label}</dt>
          <dd className="text-small font-semibold font-mono tabular-nums text-text-primary">{row.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One group: its rows, or the one line saying why there are none (every cell null). */
function Group({
  title,
  sayWhyName,
  values,
  children,
}: {
  title: string;
  sayWhyName: string;
  values: (number | null)[];
  children: ReactNode;
}) {
  return (
    <div>
      <GroupHeading>{title}</GroupHeading>
      {values.some(isNumber) ? children : <SayWhy testId="trade-group-say-why">{`${sayWhyName} figures are not computed for this strategy.`}</SayWhy>}
    </div>
  );
}

function DollarGroup({ dollars }: { dollars: TradeDollarFigures | "gated" }) {
  // State precedence (UI-SPEC): absent -> gated -> populated. An object with no figure is absent;
  // "gated" is the per-viewer strip's verdict that figures exist and this viewer may not see them.
  if (dollars === "gated") {
    return (
      <div>
        <GroupHeading>Dollar figures</GroupHeading>
        <SayWhy testId="dollar-gate-line">{GATED_LINE}</SayWhy>
      </div>
    );
  }
  return (
    <Group
      title="Dollar figures"
      sayWhyName="Dollar"
      values={DOLLAR_ROWS.map((r) => dollars[r.key])}
    >
      <StatRows rows={DOLLAR_ROWS.map((r) => ({ label: r.label, text: r.format(dollars[r.key]) }))} />
    </Group>
  );
}

function TradeStatisticsFigure() {
  const payload = usePayload();
  // The figure is whole-record: while a range is selected it says so, as the heatmaps and the
  // Calmar-by-year table do (the neighbouring idiom).
  const selected = useWindowedView(payload).scope.kind === "selected";
  const stats = payload.tradeStats;
  const sayWhy =
    stats === undefined
      ? payload.dataQuality?.positionMetricsFailed === true
        ? "Trade metrics could not be computed on the last run."
        : "Trade metrics are not computed for this strategy."
      : stats.total_positions === 0
        ? "No trades are recorded for this strategy."
        : null;
  return (
    <figure className="@container flex flex-col gap-2">
      <header>
        {selected ? (
          <div className="flex items-baseline gap-2">
            <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">Trade statistics</h3>
            <ScopeNote text={FULL_HISTORY_NOTE} />
          </div>
        ) : (
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">Trade statistics</h3>
        )}
        <p className="text-micro text-text-muted">
          {/* Phase 308: the fills can start after the record does and end before it, so the line names both days. */}
          {stats?.first_fill_at && stats.last_fill_at
            ? `Computed from the strategy's trades from ${formatDay(stats.first_fill_at)} through ${formatDay(stats.last_fill_at)}.`
            : "Computed from the strategy's stored trades."}
        </p>
      </header>
      {stats === undefined || sayWhy !== null ? (
        <SayWhy testId="trades-say-why">{sayWhy ?? ""}</SayWhy>
      ) : (
        <div className="mt-2 grid grid-cols-1 gap-x-12 gap-y-6 @2xl:grid-cols-2">
          {GROUPS.map((group) => (
            <Group
              key={group.title}
              title={group.title}
              sayWhyName={group.sayWhyName}
              values={group.rows.map((r) => stats[r.key])}
            >
              <StatRows rows={group.rows.map((r) => ({ label: r.label, text: r.format(stats[r.key]) }))} />
            </Group>
          ))}
          <DollarGroup dollars={stats.dollars} />
        </div>
      )}
      <BaseLeverageNote payload={payload} label="Trade figures shown at base 1× leverage" />
    </figure>
  );
}

type MixBucket = { key: keyof TradeMixCounts; label: string; side: "long" | "short" };

const TWO_BUCKETS: MixBucket[] = [
  { key: "long", label: "Long entries", side: "long" },
  { key: "short", label: "Short entries", side: "short" },
];
const FOUR_BUCKETS: MixBucket[] = [
  { key: "long_maker", label: "Long maker", side: "long" },
  { key: "long_taker", label: "Long taker", side: "long" },
  { key: "short_maker", label: "Short maker", side: "short" },
  { key: "short_taker", label: "Short taker", side: "short" },
];
const MAKER_TAKER_KEYS: (keyof TradeMixCounts)[] = ["long_maker", "long_taker", "short_maker", "short_taker"];

const MIX_APPROXIMATION_NOTE =
  "Approximate: each fill is assigned to long or short by its side, so a buy that closes a short counts as a long entry.";
const MIX_SAY_WHY = "Trade mix isn't available for this strategy: no fills are counted by side.";

const fillsText = (count: number) => `(${intl(count)} ${count === 1 ? "fill" : "fills"})`;

/**
 * UI-SPEC "Figure 2 - Trade mix". Reads bucket COUNTS only: `TradeMixCounts` carries no notional
 * (the plan 283-02 parser never reads one), so no per-bucket dollar figure can reach the DOM.
 * Share = bucket count / total of the rendered buckets; a total of 0 prints the say-why line in
 * place of the rows, never a `NaN%` share.
 */
function TradeMixFigure({ mix, approximate }: { mix: TradeMixCounts | null; approximate: boolean }) {
  const fourBuckets = mix !== null && MAKER_TAKER_KEYS.some((k) => mix[k] !== undefined);
  const buckets = fourBuckets ? FOUR_BUCKETS : TWO_BUCKETS;
  const counts = buckets.map((b) => mix?.[b.key] ?? 0);
  const total = counts.reduce((a, c) => a + c, 0);
  return (
    <figure className="@container flex flex-col gap-2">
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">Trade mix</h3>
        <p className="text-micro text-text-muted">
          {fourBuckets ? "Share of fills by side, maker and taker." : "Share of fills by side."}
        </p>
        {approximate ? <p className="text-caption text-text-muted">{MIX_APPROXIMATION_NOTE}</p> : null}
      </header>
      {total > 0 ? (
        <dl className="space-y-2">
          {buckets.map((b, i) => {
            const share = counts[i] / total;
            return (
              <div
                key={b.key}
                className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 @md:grid-cols-[8rem_1fr_8rem]"
              >
                <dt className="font-mono text-micro uppercase tracking-[0.18em] text-text-muted">{b.label}</dt>
                <div
                  role="presentation"
                  aria-hidden="true"
                  className="col-span-2 row-start-2 h-4 bg-track @md:col-span-1 @md:col-start-2 @md:row-start-1"
                >
                  <div
                    className="h-full"
                    style={{
                      width: `${share * 100}%`,
                      background: b.side === "long" ? "var(--color-accent)" : "var(--color-text-muted)",
                    }}
                  />
                </div>
                <dd className="text-right @md:col-start-3 @md:row-start-1">
                  <span className="text-small font-semibold font-mono tabular-nums text-text-primary">
                    {pct(share, 1)}
                  </span>{" "}
                  <span className="text-micro text-text-muted">{fillsText(counts[i])}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <SayWhy testId="trade-mix-say-why">{MIX_SAY_WHY}</SayWhy>
      )}
    </figure>
  );
}

export function TradesAndPositionsPanel() {
  const stats = usePayload().tradeStats;
  // The panel-level line (no stats, or no trades) wins: no Trade mix figure beside it.
  const showMix = stats !== undefined && stats.total_positions !== 0;
  return (
    <>
      <TradeStatisticsFigure />
      {showMix ? <TradeMixFigure mix={stats.trade_mix} approximate={stats.trade_mix_approximation} /> : null}
    </>
  );
}
