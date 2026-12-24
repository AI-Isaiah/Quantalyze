import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import { bookPeriodReturn } from "./lib/book-period-return";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import type { DailyReturn, FactsheetPayload } from "@/lib/factsheet/types";

/**
 * Phase 293 (PERF-01). The return beside the Overview's equity curve is a return, so money
 * moved in or out is not part of it. It used to divide the last account level by the first:
 * a deposit read as a gain, a withdrawal as a loss, and the YTD TWR above it disagreed.
 *
 * The chart, the factsheet builder and the factsheet body are REAL here. The expected
 * figures are compounded by hand from the fixture's daily returns, never by the app.
 */

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/allocations",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/portfolio/InsightStrip", () => ({ InsightStrip: () => null }));
vi.mock("./components/AlertBanner", () => ({ AlertBanner: () => null }));
// A label names a year once it is over (`endedYear`), so the clock stands still inside the fixtures' year.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
});

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  });
});

vi.setConfig({ testTimeout: 60_000 });

const DAY_MS = 86_400_000;
const LAST = "2026-12-20";
/** One deposit and one withdrawal. The withdrawal is inside every window, the deposit in all but 1M. */
const FLOWS: Record<string, number> = { "2026-11-10": 5_000, "2026-12-05": -4_000 };
const NO_PERIOD_RETURN = "No return to show for this period.";

function series(from: string): DailyReturn[] {
  const out: DailyReturn[] = [];
  for (let ms = Date.parse(`${from}T00:00:00Z`), i = 0; ms <= Date.parse(`${LAST}T00:00:00Z`); ms += DAY_MS, i++) {
    out.push({
      date: new Date(ms).toISOString().slice(0, 10),
      value: 0.0012 + 0.006 * Math.sin(i * 0.7),
    });
  }
  return out;
}

/**
 * The account level after each day: the day's return on yesterday's level, then the day's
 * flow. As in the stored book, the curve starts one day before the first return: that day
 * has a level and nothing to compare it with.
 */
function levels(returns: DailyReturn[]) {
  let level = 10_000;
  const dayBefore = new Date(Date.parse(`${returns[0].date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  return [
    { date: dayBefore, value: level },
    ...returns.map((r) => {
      level = level * (1 + r.value) + (FLOWS[r.date] ?? 0);
      return { date: r.date, value: level };
    }),
  ];
}

/** The hand oracle: the compounded returns of the days in `[from, to]`. */
function byHand(returns: DailyReturn[], from: string, to = LAST): number {
  return returns.filter((r) => r.date >= from && r.date <= to).reduce((c, r) => c * (1 + r.value), 1) - 1;
}

const print = (v: number, dp: number) =>
  `${Number((v * 100).toFixed(dp)) > 0 ? "+" : ""}${(v * 100).toFixed(dp)}%`;

function dashboard(returns: DailyReturn[]): MyAllocationDashboardPayload {
  const curve = levels(returns);
  return {
    portfolio: null,
    strategies: [],
    analytics: null,
    apiKeys: [{ id: "key-okx", exchange: "okx", label: "Main", is_active: true }],
    holdingsSummary: [],
    flaggedHoldings: [],
    equityHistoryState: "ready",
    equityCurveSource: "derived",
    equityDailyPoints: curve,
    equityDailyReturns: returns,
    derivedCurveComputedAt: "2026-12-21T01:55:00Z",
    tinyBaseDays: [],
    activeVenues: ["OKX"],
    snapshotCount: curve.length,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: null,
    hasSyncing: false,
    hasConnectedKeys: true,
  } as unknown as MyAllocationDashboardPayload;
}

function build(returns: DailyReturn[]): FactsheetPayload {
  const payload = buildAllocatorPortfolioFactsheetPayload(levels(returns), {
    allocatorId: "alloc-1",
    dailyReturns: returns,
  });
  if (payload === null) throw new Error("the builder returned no payload");
  return payload;
}

/** What the chart's header prints for `period`, without the period's own label. */
function chipFor(period: string): string {
  fireEvent.click(screen.getByRole("tab", { name: period }));
  return (screen.getByLabelText(`Return over ${period}`).textContent ?? "").replace(period, "");
}

/** The value of the factsheet rail's row labelled `label`. */
function railValue(label: string): string {
  const row = [...document.querySelectorAll("tr")].find((tr) => tr.querySelector("td")?.textContent === label);
  if (!row) throw new Error(`the rail has no "${label}" row`);
  return row.querySelectorAll("td")[1].textContent ?? "";
}

describe("the return beside the equity curve ignores deposits and withdrawals", () => {
  const RETURNS = series("2025-06-01");

  it("the fixture can tell the two apart: the account level alone gives another figure in every window", () => {
    const curve = levels(RETURNS);
    const level = (day: string) => curve.find((p) => p.date === day)!.value;
    for (const [before, from] of [
      ["2025-12-31", "2026-01-01"],
      ["2026-11-20", "2026-11-21"],
    ]) {
      expect(Math.abs(level(LAST) / level(before) - 1 - byHand(RETURNS, from))).toBeGreaterThan(0.05);
    }
  });

  it("each period prints the compounded daily returns, and the digits the factsheet prints for that period", () => {
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    // The windows' first days: the day after the last day minus 30, 91, 182 and 365 days.
    expect(chipFor("1M")).toBe(print(byHand(RETURNS, "2026-11-21"), 2));
    expect(chipFor("3M")).toBe(print(byHand(RETURNS, "2026-09-21"), 2));
    expect(chipFor("6M")).toBe(print(byHand(RETURNS, "2026-06-22"), 2));
    expect(chipFor("1Y")).toBe(print(byHand(RETURNS, "2025-12-21"), 2));
    expect(chipFor("YTD")).toBe(print(byHand(RETURNS, "2026-01-01"), 2));
    expect(chipFor("ALL")).toBe(print(byHand(RETURNS, "2025-06-01"), 2));

    expect(chipFor("3M")).toBe(railValue("3 Month"));
    expect(chipFor("6M")).toBe(railValue("6 Month"));
    expect(chipFor("1Y")).toBe(railValue("1 Year"));
    expect(chipFor("YTD")).toBe(railValue("Year-to-date"));
    expect(chipFor("ALL")).toBe(railValue("Since Inception"));
  });

  it("YTD agrees with the YTD TWR in the glance above it", () => {
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    const ytd = byHand(RETURNS, "2026-01-01");
    expect(screen.getByTestId("glance-ytd").textContent).toContain(print(ytd, 1));
    expect(chipFor("YTD")).toBe(print(ytd, 2));
  });

  it("the custom picker's default range is the whole curve, so it prints what ALL prints", () => {
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    fireEvent.click(screen.getByRole("tab", { name: "CUSTOM" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const chip = (screen.getByLabelText("Return over CUSTOM").textContent ?? "").replace("CUSTOM", "");
    expect(chip).toBe(print(byHand(RETURNS, "2025-06-01"), 2));
  });

  it("a record that starts after the period does: a dash with its reason, never a part-period figure", () => {
    const short = series("2026-09-15");
    render(<AllocationDashboardV2 {...dashboard(short)} />);
    expect(chipFor("YTD")).toBe(`—${NO_PERIOD_RETURN}`);
    expect(chipFor("6M")).toBe(`—${NO_PERIOD_RETURN}`);
    expect(chipFor("3M")).toBe(print(byHand(short, "2026-09-21"), 2));
    expect(chipFor("ALL")).toBe(print(byHand(short, "2026-09-15"), 2));
  });
});

describe("bookPeriodReturn", () => {
  const RETURNS = series("2025-06-01");
  const payload = build(RETURNS);

  it("a custom range compounds both of its end days", () => {
    const range = { start: "2026-11-01", end: "2026-11-30" };
    expect(bookPeriodReturn(payload, "CUSTOM", range)).toBeCloseTo(byHand(RETURNS, range.start, range.end), 12);
  });

  it("a range of one day is that day's return, never a dash", () => {
    const day = { start: LAST, end: LAST };
    expect(bookPeriodReturn(payload, "CUSTOM", day)).toBeCloseTo(RETURNS[RETURNS.length - 1].value, 12);
  });

  it("null without a payload, without a range, for a range outside the record, and under 1M of record", () => {
    expect(bookPeriodReturn(null, "ALL", null)).toBeNull();
    expect(bookPeriodReturn(payload, "CUSTOM", null)).toBeNull();
    expect(bookPeriodReturn(payload, "CUSTOM", { start: "2027-01-01", end: "2027-01-31" })).toBeNull();
    expect(bookPeriodReturn(payload, "CUSTOM", { start: "2025-05-01", end: "2025-06-30" })).toBeNull();
    expect(bookPeriodReturn(build(series("2026-12-01")), "1M", null)).toBeNull();
  });
});
