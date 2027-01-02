import { describe, it, expect } from "vitest";
import { bookGlanceFigures } from "./book-glance";
import { windowView } from "@/app/factsheet/[id]/v2/basis-context";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import { gateAnnualized, gatedValue } from "@/lib/figure-gate";
import type { DailyPoint } from "@/lib/portfolio-math-utils";

const DAY_MS = 86_400_000;

/** Every calendar day from `from` to `to` inclusive (a 7-day series), with `overrides` by day and 0 elsewhere. */
function calendarSeries(
  from: string,
  to: string,
  overrides: Record<string, number>,
  fill = 0,
): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (
    let ms = Date.parse(`${from}T00:00:00Z`);
    ms <= Date.parse(`${to}T00:00:00Z`);
    ms += DAY_MS
  ) {
    const date = new Date(ms).toISOString().slice(0, 10);
    out.push({ date, value: overrides[date] ?? fill });
  }
  return out;
}

function build(dailyReturns: DailyPoint[]) {
  const payload = buildAllocatorPortfolioFactsheetPayload([], {
    allocatorId: "alloc-glance",
    dailyReturns,
  });
  if (payload === null) throw new Error("the builder returned no payload");
  return payload;
}

describe("bookGlanceFigures", () => {
  it("reads YTD, the gated Sharpe and the trailing-year Max DD off the one payload", () => {
    // 2025-01-01 .. 2026-06-30, a mildly noisy daily series (deterministic).
    const rets = calendarSeries("2025-01-01", "2026-06-30", {}).map((p, i) => ({
      date: p.date,
      value: (i % 7 === 0 ? -0.004 : 0.002) + (i % 11 === 0 ? 0.003 : 0),
    }));
    const payload = build(rets);
    const g = bookGlanceFigures(payload);

    expect(g.ytd).toBe(payload.strategyMetrics.ytd);
    expect(g.ytd).not.toBeNull();
    const state = gateAnnualized(payload.figureRecord!);
    expect(g.sharpeState).toBe(state);
    expect(g.sharpe).toBe(gatedValue(payload.strategyMetrics.sharpe, state));
    expect(g.sharpeRecord).toBe(payload.figureRecord);
    expect(g.seriesEndDay).toBe("2026-06-30");

    // the trailing-365-day index range, found by an independent scan
    const last = payload.dates.length - 1;
    const start = payload.dates.findIndex((d) => d > "2025-06-30");
    expect(start).toBeGreaterThan(0);
    expect(g.maxDd12m).toBe(windowView(payload, start, last).strategyMetrics.max_dd);
  });

  it("pins the cross-language hand literal: 0.10 then 0.05 equals plan 01's two linked contributions", () => {
    // Plan 01's literal: a = 0.10251937963701728, b = 0.05248062036298275, a + b = R = 1.1 * 1.05 - 1.
    const payload = build([
      { date: "2026-01-01", value: 0.1 },
      { date: "2026-01-02", value: 0.05 },
      { date: "2026-01-03", value: 0 },
    ]);
    const g = bookGlanceFigures(payload);
    expect(g.ytd).not.toBeNull();
    const expected = 0.10251937963701728 + 0.05248062036298275;
    expect(Math.abs((g.ytd as number) - expected) / expected).toBeLessThan(1e-12);
  });

  it("takes the trailing year's drawdown, not the whole record's, when the deepest drawdown is older", () => {
    // An old -0.50 day outside the trailing year; inside it +0.10, -0.20, +0.05 and zeros.
    // Trailing-year peak 1.10, trough 1.10 * 0.80 = 0.88: a 20% drawdown, by hand.
    const payload = build(
      calendarSeries("2024-11-01", "2026-06-30", {
        "2024-11-02": -0.5,
        "2025-07-10": 0.1,
        "2025-08-10": -0.2,
        "2025-09-10": 0.05,
      }),
    );
    const g = bookGlanceFigures(payload);
    expect(g.maxDd12m).not.toBeNull();
    expect(Math.abs(g.maxDd12m as number)).toBeCloseTo(0.2, 12);
    // the whole record's drawdown is the old one, so the two cannot be the same read
    expect(Math.abs(payload.strategyMetrics.max_dd)).toBeGreaterThanOrEqual(0.5);
    expect(g.maxDd12m).not.toBe(payload.strategyMetrics.max_dd);
  });

  it("gives YTD null for a series that starts after its year's first session, and still derives Sharpe and Max DD", () => {
    const payload = build(
      calendarSeries("2026-01-05", "2026-04-30", {}).map((p, i) => ({
        date: p.date,
        value: i % 3 === 0 ? -0.003 : 0.002,
      })),
    );
    const g = bookGlanceFigures(payload);
    expect(g.ytd).toBeNull();
    expect(g.maxDd12m).not.toBeNull();
    expect(g.sharpeState).not.toBe("null");
    expect(g.seriesEndDay).toBe("2026-04-30");
  });

  it("gives Max DD 12m null when the trailing year holds fewer than 2 returns", () => {
    // A one-year-plus gap: the last return day has no other return within 365 days of it.
    const early = calendarSeries("2024-01-01", "2024-02-15", {}, 0.001);
    const payload = build([...early, { date: "2026-03-01", value: 0.01 }]);
    const g = bookGlanceFigures(payload);
    expect(g.maxDd12m).toBeNull();
    expect(g.seriesEndDay).toBe("2026-03-01");
  });

  it("gives every figure null and sharpeState 'null' for a null payload", () => {
    for (const none of [null, undefined]) {
      expect(bookGlanceFigures(none)).toEqual({
        ytd: null,
        sharpe: null,
        sharpeState: "null",
        sharpeRecord: null,
        maxDd12m: null,
        maxDdWholeRecord: false,
        lastDay: null,
        seriesStartDay: null,
        seriesEndDay: null,
      });
    }
  });

  it("never returns an ungated Sharpe when the payload has no figure record, and reads a non-finite figure as null", () => {
    const payload = build(
      calendarSeries("2025-01-01", "2025-12-31", {}).map((p, i) => ({
        date: p.date,
        value: i % 3 === 0 ? -0.003 : 0.002,
      })),
    );
    const noRecord = { ...payload, figureRecord: null };
    const g1 = bookGlanceFigures(noRecord);
    expect(g1.sharpe).toBeNull();
    expect(g1.sharpeState).toBe("null");
    expect(g1.sharpeRecord).toBeNull();

    const nan = {
      ...payload,
      strategyMetrics: { ...payload.strategyMetrics, ytd: NaN, sharpe: NaN },
    };
    const g2 = bookGlanceFigures(nan);
    expect(g2.ytd).toBeNull();
    expect(g2.sharpe).toBeNull();
    expect(Number.isNaN(g2.maxDd12m as number)).toBe(false);
  });
});
