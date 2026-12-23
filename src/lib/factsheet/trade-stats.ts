import type { TradeDollarFigures, TradeMixCounts, TradeStats } from "./types";

/**
 * Phase 283 (UPKP-02, T-283-03 / T-283-05) - the allowlist parser of
 * `strategy_analytics.trade_metrics`.
 *
 * The column is an untrusted JSONB blob written by an analytics process, possibly a legacy one,
 * and the payload built from it is serialised into the page for every viewer of the lane. So the
 * parser NAMES what crosses the boundary and nothing else does:
 *
 *   - per-trade P&L (`realized_pnl_per_trade`, audit H-0737) and every per-bucket
 *     `total_notional` (an AUM proxy, 194 D-22) are never read;
 *   - each figure is kept only as a finite number; the counts only when also non-negative;
 *     `win_rate` only inside [0, 1] (verification V-1: the producer emits a fraction, rounded to
 *     four places, and `format.ts` `pct` scales by 100, so a stored 60 would print 6000%);
 *   - the blob is never cast (`as TradeMetrics`) and never spread.
 *
 * Pure and React-free, so the same module can serve the server build and a client test.
 *
 * ## Expectancy and the returns unit (V-1)
 *
 * Expectancy is computed from `realized_pnl`, which the producer derives as
 * `(exit_avg - entry_avg) * total_entry_qty - total_fees` and documents as dollar sums. That is
 * quote-currency dollars for a USD-returns record. For a native-unit (coin-margined) record the
 * formula has no inverse-contract handling and sums fees in whatever currency they were charged,
 * so the figure's unit is unknown. Uncomputable means null, never a guessed unit: with a native
 * `returnsUnit` the parser reads `expectancy` as null. Open for Phase 286 WRITERS, whose writer
 * must state the P&L unit.
 */

/** Counts: a finite, non-negative number. */
const COUNT_KEYS = [
  "total_positions",
  "long_count",
  "short_count",
  "winners_count",
  "losers_count",
  "open_positions",
  "closed_positions",
] as const;

/** Per-trade and per-position ratios: any finite number (a ratio, a duration, a signed SQN). */
const RATIO_KEYS = [
  "avg_duration_days",
  "risk_reward_ratio",
  "weighted_risk_reward_ratio",
  "profit_factor",
  "payoff_ratio",
  "profit_factor_long",
  "profit_factor_short",
  "sqn",
] as const;

const DOLLAR_KEYS = [
  "gross_volume_usd",
  "mean_trade_size_usd",
  "mean_daily_turnover_usd",
  "mean_monthly_turnover_usd",
  "expectancy",
] as const;

const MIX_BUCKETS = ["long", "short", "long_maker", "long_taker", "short_maker", "short_taker"] as const;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parseTradeStats(raw: unknown, flags: unknown, returnsUnit: string | null): TradeStats | null {
  if (!isPlainObject(raw)) return null;

  const dropped: string[] = [];
  /** A present, non-null value that failed its check is a malformed persist; an absent or null one is a fact. */
  const read = (key: string, ok: (v: number) => boolean): number | null => {
    const v = raw[key];
    if (v === undefined || v === null) return null;
    if (isFiniteNumber(v) && ok(v)) return v;
    dropped.push(key);
    return null;
  };

  const out = {} as Record<string, number | null>;
  for (const key of COUNT_KEYS) out[key] = read(key, (v) => v >= 0);
  for (const key of RATIO_KEYS) out[key] = read(key, () => true);
  const winRate = read("win_rate", (v) => v >= 0 && v <= 1);

  const dollarValues = {} as Record<string, number | null>;
  for (const key of DOLLAR_KEYS) dollarValues[key] = read(key, () => true);
  // V-1: the P&L unit of a native-unit record is unverified, so its expectancy is not a dollar figure.
  if (returnsUnit !== null) dollarValues.expectancy = null;
  const dollars = dollarValues as unknown as TradeDollarFigures;

  const tradeMix = parseTradeMix(raw.trade_mix, dropped);

  /** Phase 308: a fill instant, kept only as a string that parses as a date. */
  const readInstant = (key: string): string | null => {
    const v = raw[key];
    if (v === undefined || v === null) return null;
    if (typeof v === "string" && !Number.isNaN(Date.parse(v))) return v;
    dropped.push(key);
    return null;
  };
  const firstFillAt = readInstant("first_fill_at");
  const lastFillAt = readInstant("last_fill_at");

  if (dropped.length > 0) {
    console.warn("[factsheet] parseTradeStats - dropped malformed trade_metrics keys", { dropped });
  }

  return {
    ...(out as Pick<TradeStats, (typeof COUNT_KEYS)[number] | (typeof RATIO_KEYS)[number]>),
    win_rate: winRate,
    dollars,
    trade_mix: tradeMix,
    trade_mix_approximation: isPlainObject(flags) && flags.trade_mix_approximation === true,
    first_fill_at: firstFillAt,
    last_fill_at: lastFillAt,
  };
}

/** The bucket COUNTS only; `total_notional` and `avg_holding_period_hours` are never read. */
function parseTradeMix(raw: unknown, dropped: string[]): TradeMixCounts | null {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) {
    dropped.push("trade_mix");
    return null;
  }
  const counts: TradeMixCounts = {};
  for (const bucket of MIX_BUCKETS) {
    const entry = raw[bucket];
    if (entry === undefined || entry === null) continue;
    const count = isPlainObject(entry) ? entry.count : undefined;
    if (isFiniteNumber(count) && count >= 0) counts[bucket] = count;
    else dropped.push(`trade_mix.${bucket}`);
  }
  return Object.keys(counts).length > 0 ? counts : null;
}
