import { PERIODS_PER_YEAR_CRYPTO, PERIODS_PER_YEAR_TRADITIONAL } from "./figure-conventions";

/**
 * The MT5 weekend rule (founder, 2026-12-30), the twin of
 * `analytics-service/services/weekend_market.py`, which decides and stores the marker:
 *
 *   - "open": the account traded a market open at weekends. Every row is its own day, risk
 *     annualizes with 365.
 *   - "closed": only markets closed at weekends. A weekend return counts on the next weekday
 *     row ({@link foldWeekends}), risk annualizes with 252.
 *   - "unknown": a traded symbol was not recognised. Rows as they are, 365.
 *   - no marker (null): the figure stays what it was before this rule.
 *
 * RISK and benchmark figures only: returns, CAGR and drawdown never read it. Both twins run
 * `analytics-service/tests/fixtures/weekend_market_cases.json`.
 */
export type WeekendMarket = "open" | "closed" | "unknown";

/** A stored marker, or null for an absent or unrecognised value. */
export function parseWeekendMarket(raw: unknown): WeekendMarket | null {
  return raw === "open" || raw === "closed" || raw === "unknown" ? raw : null;
}

/** The risk clock of a record whose asset class annualizes on `assetPeriods`. */
export function riskClock(
  assetPeriods: number,
  marker: WeekendMarket | null | undefined,
): { periodsPerYear: number; foldWeekends: boolean } {
  if (assetPeriods !== PERIODS_PER_YEAR_TRADITIONAL || marker == null) {
    return { periodsPerYear: assetPeriods, foldWeekends: false };
  }
  if (marker === "closed") return { periodsPerYear: assetPeriods, foldWeekends: true };
  return { periodsPerYear: PERIODS_PER_YEAR_CRYPTO, foldWeekends: false };
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Compound every weekend return into the next weekday row; the result is weekday-only. A
 * weekend after the last weekday row waits for that row and is left out. A non-finite day is a
 * day with no return: on a weekend it is skipped, on a weekday it stays and the weekend before
 * it joins the next weekday that has a return. A weekday with no weekend before it keeps its
 * value exactly. Rows must be sorted by date.
 */
export function foldWeekends<T extends { date: string; value: number }>(rows: readonly T[]): T[] {
  const out: T[] = [];
  let growth: number | null = null;
  for (const row of rows) {
    const finite = Number.isFinite(row.value);
    if (isWeekend(row.date)) {
      if (finite) growth = (growth ?? 1) * (1 + row.value);
      continue;
    }
    if (growth === null || !finite) {
      out.push(row);
      continue;
    }
    out.push({ ...row, value: growth * (1 + row.value) - 1 });
    growth = null;
  }
  return out;
}
