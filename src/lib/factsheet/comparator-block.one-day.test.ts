import { describe, it, expect } from "vitest";
import { buildComparatorBlock } from "./comparator-block";
import { alignCoveredReturns, CALENDAR_7D, COMPARATOR_CALENDARS } from "./align";
import { compute, cumEq } from "./compute";
import { rollingVol } from "./rolling";
import type { DailyPrice } from "./types";

/**
 * VROB-03 (Phase 283, plan 08, CONTEXT clarification 2026-12-09): the benchmark's OWN per-day
 * statistics are built from exactly-one-day returns, its level figures from every covered
 * close. A seven-day comparator (BTC) with a missing stored close must not count the two-day
 * move bridged across it as one day's return; a Monday-to-Friday comparator (SPX) keeps its
 * own figures exactly, because its calendar has no holiday list and a gap may be a real
 * one-trading-day move.
 */

const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const days = (a: string, n: number) => Array.from({ length: n }, (_, i) => addDays(a, i));

const DATES = days("2024-01-01", 40); // 2024-01-01 .. 2024-02-09
const STRAT = DATES.map((_, i) => ((i % 7) - 3) / 200);
const MISSING = "2024-01-10";

/**
 * Closes on every day from 2023-12-31 to 2024-02-09 except 2024-01-10. Day i carries
 * 100 + i, every fifth day 3 lower (so one-day moves carry both signs), and close(2024-01-11)
 * is forced below close(2024-01-09) so the bridged move is a clear negative outlier.
 */
function closeOn(date: string): number {
  const i = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse("2023-12-31T00:00:00Z")) / DAY);
  if (date === "2024-01-11") return 100;
  return 100 + i - (i % 5 === 0 ? 3 : 0);
}
const STORED: DailyPrice[] = days("2023-12-31", 41)
  .filter((d) => d !== MISSING)
  .map((date) => ({ date, close: closeOn(date) }));

/** The oracle: the one-day returns, derived from the closes, never from the function under test. */
function oneDayOracle() {
  const have = new Set(STORED.map((p) => p.date));
  const rets: number[] = [];
  const dates: string[] = [];
  for (const t of DATES) {
    const prev = addDays(t, -1);
    if (have.has(t) && have.has(prev)) {
      rets.push(closeOn(t) / closeOn(prev) - 1);
      dates.push(t);
    }
  }
  return { rets, dates };
}

function build(rollWindowDays = 5) {
  const a = alignCoveredReturns(STORED, [], DATES, CALENDAR_7D);
  const b = buildComparatorBlock(
    "BTC-USD", "BTC", a, STRAT, cumEq(STRAT), DATES, 0.2, rollWindowDays, 60, 365, 365,
  );
  return { a, b };
}

describe("VROB-03 (283): the bridged 2024-01-09 to 2024-01-11 move no longer enters the benchmark's own statistics", () => {
  const oracle = oneDayOracle();
  const oracleSummary = compute(oracle.rets, oracle.dates, 0, 365);

  it("fixture self-check: the bridged move changes the figures and the vol-match label, so every arm can tell the two apart", () => {
    const { a } = build();
    const allRets = a.returns.filter((r): r is number => r != null);
    const allDates = DATES.filter((_, i) => a.returns[i] != null);
    expect(oracle.rets.length).toBe(allRets.length - 1); // only the bridged value is excluded
    const withBridge = compute(allRets, allDates, 0, 365);
    expect(withBridge.ann_vol).not.toBeCloseTo(oracleSummary.ann_vol, 4);
    expect((0.2 / withBridge.ann_vol).toFixed(2)).not.toBe((0.2 / oracleSummary.ann_vol).toFixed(2));
  });

  it("summary: annualized volatility, Sharpe and win rate come from the one-day returns", () => {
    const { b } = build();
    expect(b.summary!.ann_vol).toBeCloseTo(oracleSummary.ann_vol, 12);
    expect(b.summary!.sharpe).toBeCloseTo(oracleSummary.sharpe, 12);
    expect(b.summary!.win_rate).toBeCloseTo(oracleSummary.win_rate, 12);
  });

  it("level: the cumulative return and the cumulative curve still compound every covered value, the close ratio", () => {
    const { b } = build();
    const ratio = closeOn("2024-02-09") / closeOn("2023-12-31");
    expect(b.summary!.cum_ret).toBeCloseTo(ratio - 1, 12);
    expect(b.cumulative![b.cumulative!.length - 1]).toBeCloseTo(ratio, 12);
  });

  it("rolling: the window holding the bridged move counts only its one-day members; the bridged index has no value", () => {
    const { b } = build(5);
    const iBridged = DATES.indexOf("2024-01-11");
    const iNext = DATES.indexOf("2024-01-12");
    expect(b.rollingVol![iBridged]).toBeNull();
    const w = oracle.rets.filter((_, j) => oracle.dates[j] >= "2024-01-08" && oracle.dates[j] <= "2024-01-12");
    expect(w).toHaveLength(3); // 01-08, 01-09, 01-12
    const want = rollingVol(w, w.length, 365)[w.length - 1];
    expect(want).not.toBeNull();
    expect(b.rollingVol![iNext]).toBeCloseTo(want as number, 12);
  });

  it("vol-match: the scale is the strategy vol over the one-day annualized vol", () => {
    const { b } = build();
    expect(b.volMatchedLabel).toBe(`BTC × ${(0.2 / oracleSummary.ann_vol).toFixed(2)}`);
  });
});

describe("VROB-03 (283): a Monday-to-Friday comparator's own figures are exactly as before", () => {
  it("SPX with two market holidays: dailyReturns is the alignment's series and the summary is compute over every covered value", () => {
    const spxDays = days("2024-01-02", 59).filter((d) => {
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
      return wd !== 0 && wd !== 6 && d !== "2024-01-15" && d !== "2024-02-19";
    });
    const stored = spxDays.map((date, i) => ({ date, close: 4700 + 11 * i + (i % 3 === 0 ? -17 : 5) }));
    const dates = days("2024-01-03", 58); // 2024-01-03 .. 2024-02-29
    const strat = dates.map((_, i) => ((i % 5) - 2) / 300);
    const a = alignCoveredReturns(stored, [], dates, COMPARATOR_CALENDARS.spx);
    const b = buildComparatorBlock("S&P 500", "SPX", a, strat, cumEq(strat), dates, 0.2, 5, 10, 252, 252);

    expect(b.dailyReturns).toEqual(a.returns);
    const covered = a.returns.map((r, i) => (r == null ? null : i)).filter((i): i is number => i != null);
    const coveredRets = covered.map((i) => a.returns[i] as number);
    const coveredDates = covered.map((i) => dates[i]);
    const head = compute(coveredRets, coveredDates, 0, 252);
    expect(b.summary!.ann_vol).toBe(head.ann_vol);
    expect(b.summary!.sharpe).toBe(head.sharpe);
  });
});
