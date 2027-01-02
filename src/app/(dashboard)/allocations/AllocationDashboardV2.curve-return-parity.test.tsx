import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { renderWithFactsheet as render } from "./render-with-factsheet.test-utils";

import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import { bookPeriodCurve, bookPeriodReturn } from "./lib/book-period-return";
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

function series(from: string, to = LAST): DailyReturn[] {
  const out: DailyReturn[] = [];
  for (let ms = Date.parse(`${from}T00:00:00Z`), i = 0; ms <= Date.parse(`${to}T00:00:00Z`); ms += DAY_MS, i++) {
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

const tab = (period: string) => screen.getByRole("tab", { name: new RegExp(`^${period}`) });

/** What `period`'s button prints. */
const buttonFor = (period: string) => (tab(period).textContent ?? "").replace(period, "");

/** What stands at the end of the drawn curve once `period` is chosen. */
function curveEndFor(period: string): string {
  fireEvent.click(tab(period));
  return screen.getByTestId("equity-chart-end").textContent ?? "";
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

  it("each button prints the compounded daily returns, and the curve ends on the same figure", () => {
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    // The windows' first days: the day after the last day minus 30, 91, 182 and 365 days.
    for (const [period, from] of [
      ["1M", "2026-11-21"],
      ["3M", "2026-09-21"],
      ["6M", "2026-06-22"],
      ["1Y", "2025-12-21"],
      ["YTD", "2026-01-01"],
      ["All", "2025-06-01"],
    ]) {
      const expected = print(byHand(RETURNS, from), 1);
      expect(buttonFor(period), period).toBe(expected);
      expect(curveEndFor(period), period).toBe(expected);
    }
  });

  it("the year is one figure in the panel, the button, the table's total and, once chosen, the curve's end", () => {
    const props = dashboard(RETURNS);
    render(
      <AllocationDashboardV2
        {...props}
        keyTerminals={[{ apiKeyId: "key-okx", levelUsd: 1, pricedThrough: LAST, readingDay: LAST, basis: "account_equity" }] as never}
      />,
    );
    const ytd = print(byHand(RETURNS, "2026-01-01"), 1);
    expect(screen.getByTestId("glance-ytd").textContent).toBe(ytd);
    expect(buttonFor("YTD")).toBe(ytd);
    expect(curveEndFor("YTD")).toBe(ytd);
    expect(
      screen.getByTestId("aum-total-row").querySelector('[data-testid="aum-return-ytd"]')?.textContent,
    ).toBe(ytd);
    expect(railValue("Year-to-date")).toBe(print(byHand(RETURNS, "2026-01-01"), 2));
    expect(screen.getByTestId("equity-curve-range").textContent).toBe(
      "Jan\u00a01,\u00a02026 \u2013 Dec\u00a020,\u00a02026",
    );
  });

  it("a record that does not cover the year opens on all of it, and the year is a dash with its reason", () => {
    const short = series("2026-09-15");
    render(<AllocationDashboardV2 {...dashboard(short)} />);
    expect(tab("All")).toHaveAttribute("aria-selected", "true");
    expect(buttonFor("YTD")).toBe(`—${NO_PERIOD_RETURN}`);
    expect(buttonFor("6M")).toBe(`—${NO_PERIOD_RETURN}`);
    expect(buttonFor("3M")).toBe(print(byHand(short, "2026-09-21"), 1));
    expect(buttonFor("All")).toBe(print(byHand(short, "2026-09-15"), 1));
    // Chosen anyway, the curve shows what there is and claims no figure for the year.
    fireEvent.click(tab("YTD"));
    expect(screen.queryByTestId("equity-chart-end")).toBeNull();
    expect(screen.getByTestId("equity-curve-range").textContent).toContain("Sep\u00a015,\u00a02026");
  });

  it("the custom picker's default range is the whole curve, so it prints what All prints", () => {
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    expect(buttonFor("Custom")).toBe("dates");
    fireEvent.click(tab("Custom"));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(buttonFor("Custom")).toBe(print(byHand(RETURNS, "2025-06-01"), 1));
    expect(screen.getByTestId("equity-chart-end").textContent).toBe(buttonFor("All"));
  });

  it("a book that compounded to six digits keeps an axis one can read, and no label touches the end value", () => {
    const steep = RETURNS.map((r) => ({ ...r, value: r.value + 0.02 }));
    render(<AllocationDashboardV2 {...dashboard(steep)} />);
    const end = screen.getByTestId("equity-chart-end");
    // A label the end value would touch stays as an empty text.
    const axis = [...end.closest("svg")!.querySelectorAll("text")].filter(
      (t) => t.textContent !== "" && t.getAttribute("x") === end.getAttribute("x"),
    );
    expect(end.textContent).toMatch(/^\+\d{6}/);
    const ys = axis.map((t) => Number(t.getAttribute("y"))).sort((a, b) => a - b);
    expect(ys.length).toBeGreaterThan(3);
    for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(12);
  });

  it("opens without Bitcoin, and draws it only when asked", () => {
    const prices = levels(RETURNS).map((p) => ({ date: p.date, close: p.value }));
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} btcBenchmarkPrices={{ prices, through: LAST, dropped: [] }} />);
    const chart = within(screen.getByTestId("overview-equity-curve"));
    expect(chart.queryByText("BTC")).toBeNull();
    fireEvent.click(chart.getByRole("checkbox", { name: "Compare with BTC" }));
    expect(chart.getByText("BTC")).toBeInTheDocument();
  });

  it("says so when the BTC prices cannot be read, and takes the BTC legend away with them", () => {
    const prices = levels(RETURNS).map((p) => ({ date: p.date, close: p.value }));
    const { rerender } = render(
      <AllocationDashboardV2 {...dashboard(RETURNS)} btcBenchmarkPrices={{ prices, through: LAST, dropped: [] }} />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Compare with BTC" }));
    rerender(<AllocationDashboardV2 {...dashboard(RETURNS)} btcBenchmarkPrices={{ unavailable: true }} />);
    const chart = within(screen.getByTestId("overview-equity-curve"));
    expect(chart.queryByRole("checkbox")).toBeNull();
    expect(chart.queryByText("BTC")).toBeNull();
    expect(chart.getByText("No BTC prices to compare with right now.")).toBeInTheDocument();
  });

  it("a chosen range without a return day says that, never that the data is still warming up", () => {
    // On New Year's Day the year to date holds one day, and the record ends before it.
    vi.setSystemTime(new Date("2027-01-01T12:00:00Z"));
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    fireEvent.click(tab("Custom"));
    fireEvent.click(screen.getByRole("button", { name: "Year to date" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText("No return days in this range.")).toBeInTheDocument();
    expect(screen.queryByText("Equity data warming up")).toBeNull();
    expect(buttonFor("Custom")).toBe(`—${NO_PERIOD_RETURN}`);
  });
});

describe("the period the curve opens on", () => {
  const open = (returns: DailyReturn[]) => {
    vi.setSystemTime(new Date(`${returns[returns.length - 1].date}T12:00:00Z`));
    render(<AllocationDashboardV2 {...dashboard(returns)} />);
  };
  /** The button in use, its figure and the end of the drawn curve belong to one period. */
  const expectDrawn = (period: string, returns: DailyReturn[], from: string) => {
    const figure = print(byHand(returns, from, returns[returns.length - 1].date), 1);
    expect(within(screen.getByRole("tablist", { name: "Period" })).getAllByRole("tab", { selected: true })).toEqual([tab(period)]);
    expect(buttonFor(period)).toBe(figure);
    expect(screen.getByTestId("equity-chart-end").textContent).toBe(figure);
  };

  // Twelve months are 365 days, the last one included.
  it.each([
    ["the last 12 months on 2 January", series("2025-06-01", "2027-01-02"), "1Y", "2026-01-03"],
    ["the last 12 months in the middle of a year", series("2025-06-01", "2026-07-15"), "1Y", "2025-07-16"],
    ["all of a record under 12 months, also when it covers the year", series("2026-10-01", "2027-01-02"), "All", "2026-10-01"],
  ])("%s", (_name, returns, period, from) => {
    open(returns);
    expectDrawn(period, returns, from);
  });

  it("the reader's own choice wins over it", () => {
    const returns = series("2025-06-01", "2027-01-02");
    open(returns);
    fireEvent.click(tab("YTD"));
    expectDrawn("YTD", returns, "2027-01-01");
  });
});

describe("bookPeriodCurve", () => {
  const RETURNS = series("2025-06-01");
  const payload = build(RETURNS);

  it.each(["1M", "3M", "6M", "YTD", "1Y", "ALL"] as const)("%s ends exactly on that period's return", (period) => {
    const curve = bookPeriodCurve(payload, period, null);
    expect(curve[0].value).toBe(1);
    expect(curve[curve.length - 1].value - 1).toBeCloseTo(bookPeriodReturn(payload, period, null)!, 12);
  });

  it("starts at zero on the day before the period, so the first day's own return is on the curve", () => {
    const curve = bookPeriodCurve(payload, "YTD", null);
    expect(curve[0].date).toBe("2025-12-31");
    expect(curve[1]).toEqual({ date: "2026-01-01", value: 1 + RETURNS.find((r) => r.date === "2026-01-01")!.value });
  });

  it("a custom range holds both of its end days; no payload and a range outside the record draw nothing", () => {
    const range = { start: "2026-11-01", end: "2026-11-30" };
    const curve = bookPeriodCurve(payload, "CUSTOM", range);
    expect([curve[0].date, curve[curve.length - 1].date]).toEqual(["2026-10-31", "2026-11-30"]);
    expect(curve[curve.length - 1].value - 1).toBeCloseTo(byHand(RETURNS, range.start, range.end), 12);
    expect(bookPeriodCurve(null, "ALL", null)).toEqual([]);
    expect(bookPeriodCurve(payload, "CUSTOM", { start: "2027-01-01", end: "2027-01-31" })).toEqual([]);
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
