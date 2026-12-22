import type { DailyPrice } from "./types";
import btcDaily from "./data/btc-daily.json";
import spxDaily from "./data/spx-daily.json";
import ethDaily from "./data/eth-daily.json";
import gldDaily from "./data/gld-daily.json";
import iefDaily from "./data/ief-daily.json";

/**
 * Bundled benchmark price series. Sourced from Yahoo Finance daily closes,
 * covering 2023-04-26 onwards: the plain `close`, not `adjclose`, so IEF carries
 * no dividend adjustment. BTC here is only a fallback behind `benchmark_prices`.
 *
 * SPX, ETH, GLD and IEF have no live feed (Phase 169.5). Extend the last three with
 * `node scripts/refresh-factsheet-prices.mjs` (SPX: see that function). `staleBenchmarkFiles` tells the
 * flag-monitor cron, and through it the founder, when that is overdue.
 */
export const BTC_DAILY: DailyPrice[] = btcDaily as DailyPrice[];
export const SPX_DAILY: DailyPrice[] = spxDaily as DailyPrice[];
export const ETH_DAILY: DailyPrice[] = ethDaily as DailyPrice[];
export const GLD_DAILY: DailyPrice[] = gldDaily as DailyPrice[];
export const IEF_DAILY: DailyPrice[] = iefDaily as DailyPrice[];

export const BENCH_START = BTC_DAILY[0]?.date ?? null;
export const BENCH_END = BTC_DAILY[BTC_DAILY.length - 1]?.date ?? null;

/** A file whose last close is more than this many days old needs a refresh (Phase 308). */
export const BENCHMARK_FILE_MAX_AGE_DAYS = 35;

/**
 * The files past the limit, and the oldest last close among them; null when none is. SPX is
 * left out while the Phase 155.2 freeze holds it at May 2026: it feeds a comparator that MT5
 * factsheets show, so the refresh the alert asks for is not allowed yet.
 */
export function staleBenchmarkFiles(
  now: Date,
): { files: Array<"eth" | "gld" | "ief">; oldest: string } | null {
  const oldestAllowed = new Date(now.getTime() - BENCHMARK_FILE_MAX_AGE_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const stale = (
    [
      ["eth", ETH_DAILY],
      ["gld", GLD_DAILY],
      ["ief", IEF_DAILY],
    ] as const
  )
    .map(([file, prices]) => ({ file, last: prices[prices.length - 1].date }))
    .filter(({ last }) => last < oldestAllowed);
  if (stale.length === 0) return null;
  return { files: stale.map((s) => s.file), oldest: stale.map((s) => s.last).sort()[0] };
}
