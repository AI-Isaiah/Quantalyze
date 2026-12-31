import { describe, it, expect } from "vitest";
import { buildFactsheetPayload } from "./build-payload";
import type { BuildFactsheetOpts } from "./build-payload";
import { rollingSharpe, rollingSortino, rollingVol } from "./rolling";
import type { DailyReturn, FactsheetPayload } from "./types";
import { windowView } from "@/app/factsheet/[id]/v2/basis-context";

/**
 * Phase 169.1 plan 06 (D-33, D-39, D-36) — the rolling statistics run over the
 * days the engine runs them over.
 *
 * `compute_all_metrics` computes its rolling Sharpe on
 * `_rolling_basis = stat_returns if day_basis == "active" else returns`, and its
 * rolling volatility and rolling Sortino on `returns`, the stored rows. Until this
 * plan the browser ran all three over every present day, so under the active basis
 * the rolling Sharpe was diluted by the zero days the headline Sharpe excludes, and
 * the two disagreed at a full-length window.
 *
 * Every expected value is computed here from the rolling functions and from
 * `compute()` with NO conventions over a series built in this file, never from
 * `metricsBasisSeries`, the helper under test.
 */

const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const START = "2024-01-01";

const STRATEGY = {
  id: "s-169-1-06-rolling",
  name: "Rolling Basis Fixture",
  types: ["quant"],
  markets: ["crypto"],
  computedAt: "2026-10-01T00:00:00Z",
  trustTier: null,
  assetClass: "crypto",
  ingestSource: "csv" as const,
};

const value = (i: number) => 0.0011 + Math.sin(i * 0.37) * 0.011 + Math.cos(i * 0.11) * 0.005;

function build(rows: DailyReturn[], opts: Partial<BuildFactsheetOpts> = {}): FactsheetPayload {
  const p = buildFactsheetPayload(STRATEGY, rows, opts as BuildFactsheetOpts);
  if (!p) throw new Error("fixture must build a payload");
  return p;
}

/** `n` consecutive calendar days; `zeroAt` days carry a 0 return. */
function dailyRows(n: number, zeroAt: (i: number) => boolean = () => false): DailyReturn[] {
  return Array.from({ length: n }, (_, i) => ({ date: addDays(START, i), value: zeroAt(i) ? 0 : value(i) }));
}

/** 200 present days; one calendar day is ABSENT before each of the observations 30, 38, ..., 182. */
const GAP_BEFORE = new Set(Array.from({ length: 20 }, (_, k) => 30 + 8 * k));
function gappedRows(): DailyReturn[] {
  const out: DailyReturn[] = [];
  let offset = 0;
  for (let i = 0; i < 200; i++) {
    if (GAP_BEFORE.has(i)) offset += 1;
    out.push({ date: addDays(START, i + offset), value: value(i) });
  }
  return out;
}

const relClose = (a: number, b: number, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

describe("the rolling Sharpe runs on the headline's day basis (D-33)", () => {
  // 200 days; the 74 odd days 1..147 are zero, so exactly 126 are non-zero and the last is non-zero.
  const ZERO = (i: number) => i % 2 === 1 && i <= 147;

  it("active basis: at the last date it equals the headline Sharpe (a 126-day window over the 126 active days); a zero day is null", () => {
    const p = build(dailyRows(200, ZERO), { dayBasis: "active" } as Partial<BuildFactsheetOpts>);
    expect(p.strategyReturns.filter((r) => r !== 0).length).toBe(126);
    expect(p.rollingWindow.window).toBe(126);
    expect(p.strategyRollingSharpe.length).toBe(p.dates.length);

    const last = p.strategyRollingSharpe[p.dates.length - 1];
    expect(typeof last).toBe("number");
    expect(Number.isFinite(p.strategyMetrics.sharpe)).toBe(true);
    expect(relClose(last as number, p.strategyMetrics.sharpe), `${last} vs ${p.strategyMetrics.sharpe}`).toBe(true);
    p.strategyReturns.forEach((r, i) => {
      if (r === 0) expect(p.strategyRollingSharpe[i], `day ${i}`).toBeNull();
    });
  });
});

describe("where the engine's `returns` is every given day, the rolling statistics are unchanged (D-36, D-39)", () => {
  const same = (p: FactsheetPayload, which: ("vol" | "sharpe" | "sortino")[]) => {
    const w = p.rollingWindow.window;
    const ppy = p.periodsPerYear!;
    const r = p.strategyReturns;
    if (which.includes("vol")) expect(p.strategyRollingVol).toEqual(rollingVol(r, w, ppy));
    if (which.includes("sharpe")) expect(p.strategyRollingSharpe).toEqual(rollingSharpe(r, w, ppy));
    if (which.includes("sortino")) expect(p.strategyRollingSortino).toEqual(rollingSortino(r, w, ppy));
  };

  it("active basis: the rolling volatility and Sortino are those of ALL the payload's returns (the engine feeds them `returns`, not `stat_returns`)", () => {
    const p = build(dailyRows(200, (i) => i % 2 === 1 && i <= 147), { dayBasis: "active" } as Partial<BuildFactsheetOpts>);
    same(p, ["vol", "sortino"]);
  });

  it("no conventions: all three are byte-identical to the rolling functions over the payload's returns", () => {
    same(build(dailyRows(200, (i) => i % 5 === 0)), ["vol", "sharpe", "sortino"]);
  });

  it("interior gaps, a composite's and a single key's alike: all three over the days that have a return (309: a day between two keys is not a 0% day)", () => {
    const composite = { dataQuality: { composite: true } } as Partial<BuildFactsheetOpts>;
    same(build(gappedRows(), composite), ["vol", "sharpe", "sortino"]);
    same(build(gappedRows(), { ...composite, dayBasis: "active" } as Partial<BuildFactsheetOpts>), ["vol", "sortino"]);
    same(build(gappedRows()), ["vol", "sharpe", "sortino"]);
  });
});

describe("a basis series shorter than the picked window (recorded behaviour, D-33)", () => {
  it("an active payload with 140 days of which 20 are non-zero: the rolling Sharpe is all null and rollingWindow is unchanged", () => {
    const p = build(dailyRows(140, (i) => i % 7 !== 6), { dayBasis: "active" } as Partial<BuildFactsheetOpts>);
    expect(p.strategyReturns.filter((r) => r !== 0).length).toBe(20);
    // window / label / enough are unchanged (D-14 is additive); the key added by 194 D-11 /
    // D-15 is the verdict: a 139-day crypto record clears 90 days, and a 126-row window
    // covers 126 days, under a year, so it is drawn with the short note.
    expect(p.rollingWindow).toEqual({
      window: 126,
      label: "6mo",
      enough: true,
      annualization: { state: "short", days: 126, cause: null },
    });
    expect(p.strategyRollingSharpe.length).toBe(140);
    expect(p.strategyRollingSharpe.every((v) => v === null)).toBe(true);
  });
});

/**
 * Phase 309 — the wizard says of a gap between two keys: "Your composite shows this as a break,
 * not zero returns." By hand, returns +2%, -1%, +2%, -1% with seven days between the keys: mean
 * 0.005, sample variance 4 * 0.015^2 / 3 = 0.0003, so volatility = sqrt(0.0003 * 365) = 0.330908
 * and Sharpe = 1.825 / 0.330908 = 5.515131; downside = sqrt(0.0002 / 4 * 365), so Sortino =
 * 13.509256. `test_composite_headline_parity.py` pins the same numbers on the stored row. With
 * seven 0% days added the volatility would read 0.187544.
 */
describe("a composite's days between two keys are not zero returns (309)", () => {
  it("volatility, Sharpe and Sortino run over the four days a key traded", () => {
    const rows = [
      { date: "2024-01-01", value: 0.02 },
      { date: "2024-01-02", value: -0.01 },
      { date: "2024-01-10", value: 0.02 },
      { date: "2024-01-11", value: -0.01 },
    ];
    const p = build(rows, {
      dataQuality: { composite: true },
      missingSegments: [{ start: "2024-01-03", end: "2024-01-09", days: 7, kind: "gap" }],
    } as Partial<BuildFactsheetOpts>);
    expect(p.periodsPerYear).toBe(365);
    for (const m of [p.strategyMetrics, windowView(p, 0, 3).strategyMetrics]) {
      expect(m.ann_vol).toBeCloseTo(0.330908, 6);
      expect(m.sharpe).toBeCloseTo(5.515131, 5);
      expect(m.sortino).toBeCloseTo(13.509256, 5);
      // Down on 2 January, back up on the 10th.
      expect(m.longest_dd).toBe(8);
    }
  });

  it("the 1y lines start again 60 returns after a gap of a year, on a composite only", () => {
    const rows = [
      ...dailyRows(396),
      ...Array.from({ length: 70 }, (_, i) => ({ date: addDays(START, 766 + i), value: value(i) })),
    ];
    const gap = { start: addDays(START, 396), end: addDays(START, 765), days: 370, kind: "gap" as const };
    const lines = (dataQuality?: { composite: true }) => {
      const p = build(rows, { ...(dataQuality ? { dataQuality } : {}), missingSegments: [gap] } as Partial<BuildFactsheetOpts>);
      return [p.strategyRollingVol1y!, p.strategyRollingSharpe1y!, p.strategyRollingSortino1y!];
    };
    for (const line of lines({ composite: true })) {
      expect(line[395]).not.toBeNull();
      expect(line.slice(396, 455).every((v) => v === null)).toBe(true);
      expect(line[455]).not.toBeNull();
    }
    for (const line of lines()) expect(line[430]).not.toBeNull();
  });

  it("no 1y window is offered when a gap leaves no day with 60 returns in its year", () => {
    const rows = [
      ...dailyRows(30),
      ...Array.from({ length: 32 }, (_, i) => ({ date: addDays(START, 366 + i), value: value(i) })),
    ];
    const missingSegments = [{ start: addDays(START, 30), end: addDays(START, 365), days: 336, kind: "gap" as const }];
    const p = build(rows, { dataQuality: { composite: true }, missingSegments } as Partial<BuildFactsheetOpts>);
    expect([p.rollingWindow1y, p.strategyRollingVol1y, p.strategyRollingSharpe1y, p.strategyRollingSortino1y]).toEqual([null, null, null, null]);
    // A single key keeps the window it had.
    expect(build(rows, { missingSegments } as Partial<BuildFactsheetOpts>).rollingWindow1y).not.toBeNull();
  });

  it("a single key's own missing days are chart markers only: no figure moves", () => {
    const rows = gappedRows();
    const gapSpans = rows.slice(1).flatMap((r, i) =>
      r.date > addDays(rows[i].date, 1) ? [{ start: addDays(rows[i].date, 1), end: addDays(r.date, -1) }] : [],
    );
    expect(gapSpans.length).toBe(20);
    const bundle = (spans: typeof gapSpans, rest: object = {}) =>
      build(rows, { mtmSeries: { dailyReturns: rows, gapSpans: spans }, ...rest } as Partial<BuildFactsheetOpts>)
        .seriesByBasis!.mark_to_market!;
    const marked = bundle(gapSpans);
    const plain = bundle([]);
    expect(marked.strategyMetrics).toEqual(plain.strategyMetrics);
    expect(marked.comparators).toEqual(plain.comparators);
    // The same spans on a composite do count.
    const composite = bundle(gapSpans, { dataQuality: { composite: true } });
    expect(composite.strategyMetrics.longest_dd).toBeGreaterThan(plain.strategyMetrics.longest_dd);
  });
});
