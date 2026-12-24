import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { AllocationDashboardV2 } from "../AllocationDashboardV2";
import { bookGlanceFigures } from "../lib/book-glance";
import { calendarFigures } from "../lib/calendar-figures";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import type { DailyReturn, FactsheetPayload } from "@/lib/factsheet/types";
import { formatSignedPercent, formatUnsignedPercent } from "@/lib/factsheet/display-sign";
import { withheldCellTitle } from "@/lib/figure-gate";
import { FactsheetProvider, useXRange } from "@/app/factsheet/[id]/v2/factsheet-context";
import { FactsheetBody } from "@/app/factsheet/[id]/v2/FactsheetView";

/**
 * Phase 293 plan 05 (PERF-01, SC-1; founder ruling G3). The Overview's glance and the
 * factsheet below it print one book, so every glance figure must be the factsheet's own
 * figure for the same payload. FIND-10: the glance printed +11.46% from a blend weighted by
 * today's holdings while the factsheet printed +80.94% from the stored series.
 *
 * The factsheet builder and `FactsheetBody` are REAL here. With either mocked the glance
 * would read no payload and this gate could not fail. `liveBaselineMetrics` disagrees with
 * the stored series on every figure on purpose.
 */

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/allocations",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/portfolio/InsightStrip", () => ({
  InsightStrip: () => <div data-testid="mock-insight-strip" />,
}));
vi.mock("./AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("../widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
// Pass-through: only the number of calls is read.
vi.mock("../lib/book-glance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/book-glance")>();
  return { ...actual, bookGlanceFigures: vi.fn(actual.bookGlanceFigures) };
});

const lsStore = new Map<string, string>();
// A label names a year once it is over (`endedYear`), so the clock stands still inside the fixtures' year.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
});

beforeEach(() => {
  lsStore.clear();
  vi.mocked(bookGlanceFigures).mockClear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => lsStore.get(k) ?? null,
    setItem: (k: string, v: string) => void lsStore.set(k, v),
    removeItem: (k: string) => void lsStore.delete(k),
    clear: () => lsStore.clear(),
    key: () => null,
    length: 0,
  });
});

vi.setConfig({ testTimeout: 60_000 });

const DAY_MS = 86_400_000;

/** Every calendar day from `from` to `to`, a small deterministic wave, with `shocks` by day. */
function series(from: string, to: string, shocks: Record<string, number> = {}): DailyReturn[] {
  const out: DailyReturn[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let ms = Date.parse(`${from}T00:00:00Z`), i = 0; ms <= end; ms += DAY_MS, i++) {
    const date = new Date(ms).toISOString().slice(0, 10);
    out.push({ date, value: shocks[date] ?? 0.0019 + 0.006 * Math.sin(i * 0.7) });
  }
  return out;
}

// The -40% day is older than the trailing year, so the 12-month drawdown and the whole
// record's drawdown are different figures.
const RETURNS = series("2025-06-01", "2026-12-20", { "2025-08-10": -0.4, "2026-05-05": -0.0837 });

/** An equity curve on the same days, so the S2 table has an AUM to break down. */
const curveOf = (returns: DailyReturn[]) =>
  returns.map((r, i) => ({ date: r.date, value: 10_000 + i }));

const BASELINE = {
  aum: 1,
  ytdTwr: 0.1146,
  sharpe: 9.87,
  maxDd: -0.3333,
  avgRho: 0.2,
  equity: Array.from({ length: 400 }, (_, i) => ({
    date: new Date(Date.parse("2025-01-01T00:00:00Z") + i * DAY_MS).toISOString().slice(0, 10),
    value: 1 + i * 0.001,
  })),
  drawdown: [],
};

function dashboard(
  returns: DailyReturn[],
  over: Partial<MyAllocationDashboardPayload> = {},
): MyAllocationDashboardPayload {
  const curve = curveOf(returns);
  const lastDay = returns[returns.length - 1].date;
  return {
    portfolio: null,
    strategies: [],
    analytics: null,
    apiKeys: [{ id: "key-okx", exchange: "okx", label: "Main", is_active: true }],
    holdingsSummary: [],
    flaggedHoldings: [],
    equityHistoryState: "ready",
    equityDailyPoints: curve,
    equityDailyReturns: returns,
    derivedCurveComputedAt: "2026-12-21T01:55:00Z",
    keyTerminals: [
      {
        apiKeyId: "key-okx",
        levelUsd: curve[curve.length - 1].value,
        pricedThrough: lastDay,
        readingDay: lastDay,
        basis: "account_equity",
      },
    ],
    tinyBaseDays: [],
    activeVenues: ["OKX"],
    snapshotCount: curve.length,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: null,
    hasSyncing: false,
    hasConnectedKeys: true,
    liveBaselineMetrics: BASELINE,
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

/** The factsheet payload for the same series, built independently of the dashboard. */
function build(returns: DailyReturn[]): FactsheetPayload {
  const payload = buildAllocatorPortfolioFactsheetPayload(curveOf(returns), {
    allocatorId: "alloc-1",
    dailyReturns: returns,
  });
  if (payload === null) throw new Error("the builder returned no payload");
  return payload;
}

const EXPECTED = build(RETURNS);

/** The value a KPI strip cell prints. */
function stripValue(term: string): string {
  const label = screen
    .getAllByTestId("factsheet-kpi-label")
    .find((el) => el.querySelector(`[data-term="${term}"]`));
  if (!label) throw new Error(`the KPI strip has no ${term} cell`);
  return (
    label.parentElement!.querySelector('[data-testid="factsheet-kpi-value"]')?.textContent ?? ""
  );
}

/** The value of the factsheet rail's row labelled `label`. */
function railValue(label: string): string {
  const row = [...document.querySelectorAll("tr")].find(
    (tr) => tr.querySelector("td")?.textContent === label,
  );
  if (!row) throw new Error(`the rail has no "${label}" row`);
  return row.querySelectorAll("td")[1].textContent ?? "";
}

function RangeHarness({ range }: { range: readonly [number, number] }) {
  const { setXRange } = useXRange();
  return (
    <button data-testid="zoom" onClick={() => setXRange(range)}>
      zoom
    </button>
  );
}

/** The factsheet's own `Max DD` with its range set to the days after `cutoff`. */
async function factsheetMaxDdAfter(payload: FactsheetPayload, cutoff: string): Promise<string> {
  const last = payload.dates.length - 1;
  const start = payload.dates.findIndex((d) => d > cutoff);
  const { unmount } = render(
    <FactsheetProvider payload={payload} persist={false}>
      <RangeHarness range={[start, last]} />
      <FactsheetBody payload={payload} hideHeader hideFooter />
    </FactsheetProvider>,
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId("zoom"));
  });
  const value = stripValue("max_drawdown");
  unmount();
  return value;
}

const cell = (id: string) => screen.getByTestId(id);

describe("the glance prints the factsheet's own figures (293 PERF-01, SC-1, G3)", () => {
  it("YTD TWR is the factsheet's year-to-date return, and the S2 Total prints the same digits", () => {
    const { ytd } = EXPECTED.strategyMetrics;
    // The two engines disagree by tens of points, or this arm could not fail.
    expect(Math.abs((ytd as number) - BASELINE.ytdTwr)).toBeGreaterThan(0.3);

    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    expect(cell("glance-ytd").textContent, "glance-ytd").toBe(formatSignedPercent(ytd, 1));
    expect(cell("glance-ytd").className).toContain("text-positive");
    expect(railValue("Year-to-date")).toBe(formatSignedPercent(ytd, 2));
    expect(
      screen.getByTestId("aum-total-row").querySelector('[data-testid="aum-return-ytd"]')
        ?.textContent,
    ).toBe(cell("glance-ytd").textContent);
  });

  it("Sharpe is the KPI strip's Sharpe, byte for byte", () => {
    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    expect(cell("glance-sharpe").textContent).toMatch(/^\d+\.\d\d$/);
    expect(cell("glance-sharpe").textContent).toBe(stripValue("sharpe"));
  });

  it("Max DD 12m is the strip's Max DD with the factsheet's range set to the trailing 365 days", async () => {
    // Last return day 2026-12-20 minus 365 days.
    const trailingYear = await factsheetMaxDdAfter(EXPECTED, "2025-12-20");
    // The whole record holds the older -40% day, so a glance reading it would differ.
    expect(trailingYear).not.toBe(formatUnsignedPercent(EXPECTED.strategyMetrics.max_dd, 2));

    render(<AllocationDashboardV2 {...dashboard(RETURNS)} />);
    expect(cell("glance-maxdd").textContent, "Max DD string").toBe(trailingYear);
    expect(cell("glance-maxdd").className).toContain("text-negative");
    expect(cell("glance-maxdd").className).not.toContain("text-positive");
  });

  it("a trailing year that opens on a loss counts it, in the glance and in the factsheet's range (review WR-01)", async () => {
    // The trailing year's first day is 2025-12-21, a -10% day. By hand, from its opening level:
    // 0.90, then 0.90 * 1.05 = 0.945, then 0.945 * 0.98 = 0.9261, so -10.00%. From the first
    // day's close it would read 0.98 - 1 = -2.00%.
    const opensOnLoss = series("2025-06-01", "2026-12-20").map(({ date }) => ({
      date,
      value: { "2025-12-21": -0.1, "2026-02-01": 0.05, "2026-03-01": -0.02 }[date] ?? 0,
    }));
    expect(await factsheetMaxDdAfter(build(opensOnLoss), "2025-12-20")).toBe("-10.00%");
    render(<AllocationDashboardV2 {...dashboard(opensOnLoss)} />);
    expect(cell("glance-maxdd").textContent).toBe("-10.00%");
  });

  it("with no live baseline the three figures still print: the per-key blank rule does not govern them", () => {
    render(
      <AllocationDashboardV2
        {...dashboard(RETURNS, { liveBaselineMetrics: null as never })}
      />,
    );
    expect(cell("glance-ytd").textContent).toBe(
      formatSignedPercent(EXPECTED.strategyMetrics.ytd, 1),
    );
    expect(cell("glance-sharpe").textContent).toBe(stripValue("sharpe"));
    expect(cell("glance-maxdd").textContent).toMatch(/^-\d+\.\d\d%$/);
  });

  it("with every key stale the glance prints what the factsheet below it prints (OI-11), through its last return day (OI-14)", () => {
    render(<AllocationDashboardV2 {...dashboard(RETURNS, { allKeysStale: true })} />);
    expect(screen.getByTestId("dashboard-staleness-banner")).toBeInTheDocument();
    expect(cell("glance-ytd").textContent).toBe(
      formatSignedPercent(EXPECTED.strategyMetrics.ytd, 1),
    );
    expect(cell("glance-sharpe").textContent).toBe(stripValue("sharpe"));
    expect(cell("glance-maxdd").textContent).toMatch(/^-\d+\.\d\d%$/);
    expect(
      screen.getByRole("region", { name: "Allocation at a glance" }).textContent,
    ).toContain("Figures through Dec\u00a020,\u00a02026");
  });

  it("derives the figures once per payload: a re-render with the same payload adds no call", () => {
    const props = dashboard(RETURNS);
    const { rerender } = render(<AllocationDashboardV2 {...props} />);
    const calls = vi.mocked(bookGlanceFigures).mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    rerender(<AllocationDashboardV2 {...props} />);
    expect(vi.mocked(bookGlanceFigures).mock.calls.length).toBe(calls);
  });
});

// ---------------------------------------------------------------------------
// UI-SPEC section S4, the glance's states. A figure the factsheet cannot print is a
// colourless dash here too, and a figure it can print is never blanked beside it.
// ---------------------------------------------------------------------------

const CELLS = ["glance-ytd", "glance-sharpe", "glance-maxdd"] as const;
const POINTER = "No live figures yet. See the note below.";
const NO_YTD = "—No return to show for this year yet.";

function expectNoTone(id: string) {
  expect(cell(id).className, id).not.toMatch(/text-(positive|negative)/);
}

describe("the glance's states read as the factsheet's do (293 UI-SPEC S4)", () => {
  it("rebuilding: three colourless dashes, each pointing at the missing-data note below", () => {
    render(
      <AllocationDashboardV2 {...dashboard(RETURNS, { equityHistoryState: "rebuilding" })} />,
    );
    expect(screen.getByTestId("overview-missing-data")).toBeInTheDocument();
    for (const id of CELLS) {
      expect(cell(id).textContent, id).toBe(`—${POINTER}`);
      expectNoTone(id);
    }
    // The row keeps a compute time while the page withholds its series: no "Computed" under dashes.
    expect(
      screen.getByRole("region", { name: "Allocation at a glance" }).textContent,
    ).not.toContain("Computed");
  });

  it("warm-up (one return): dashes, and the pointer only when a note renders below", () => {
    const one = RETURNS.slice(-1);
    const { unmount } = render(<AllocationDashboardV2 {...dashboard(one)} />);
    expect(screen.queryByTestId("overview-missing-data")).toBeNull();
    expect(cell("glance-ytd").textContent).toBe(NO_YTD);
    for (const id of CELLS.slice(1)) expect(cell(id).textContent, id).toBe("—");
    unmount();

    const gap = {
      apiKeyIds: ["key-okx"],
      cause: "not_syncing",
      firstMissingDay: "2026-10-03",
      ranges: [{ from: "2026-10-03", to: "2026-10-11" }],
    };
    render(<AllocationDashboardV2 {...dashboard(one, { keyDataGaps: [gap] as never })} />);
    expect(screen.getByTestId("overview-missing-data")).toBeInTheDocument();
    for (const id of CELLS) expect(cell(id).textContent, id).toBe(`—${POINTER}`);
  });

  it("a record under the KPI gate: Sharpe is withheld with its reason, YTD TWR and Max DD 12m print", () => {
    const short = series("2026-01-01", "2026-03-01", { "2026-02-01": -0.05 });
    const expected = build(short);
    render(<AllocationDashboardV2 {...dashboard(short)} />);
    const reason = withheldCellTitle(expected.figureRecord!);
    expect(cell("glance-sharpe").querySelector("[title]")?.getAttribute("title")).toBe(reason);
    expect(cell("glance-sharpe").textContent).toBe(`—${reason}`);
    expectNoTone("glance-sharpe");
    expect(stripValue("sharpe")).toBe("—");
    expect(cell("glance-ytd").textContent).toBe(
      formatSignedPercent(expected.strategyMetrics.ytd, 1),
    );
    // The whole record is inside the trailing year, so the strip's own cell is the figure.
    expect(cell("glance-maxdd").textContent).toBe(stripValue("max_drawdown"));
    expect(cell("glance-maxdd").textContent).toMatch(/^-\d/);
  });

  it("a trailing year with one return: Max DD 12m is a colourless dash", () => {
    const gapped = [
      ...series("2024-01-01", "2024-04-30"),
      { date: "2026-03-01", value: 0.01 },
    ];
    render(<AllocationDashboardV2 {...dashboard(gapped)} />);
    expect(cell("glance-maxdd").textContent).toBe("—");
    expectNoTone("glance-maxdd");
    // The year holds the one +1% return, so its figure still prints.
    expect(cell("glance-ytd").textContent).toBe("+1.0%");
  });

  it("a series that starts after its year's first session: YTD TWR is a dash in the glance and the rail, the others print", () => {
    const midYear = series("2026-03-10", "2026-12-20");
    render(<AllocationDashboardV2 {...dashboard(midYear)} />);
    expect(cell("glance-ytd").textContent).toBe(NO_YTD);
    expectNoTone("glance-ytd");
    expect(railValue("Year-to-date")).toBe("—");
    expect(cell("glance-sharpe").textContent).toMatch(/^-?\d+\.\d\d/);
    expect(cell("glance-maxdd").textContent).toBe(stripValue("max_drawdown"));
  });

  it("a figure that prints as zero is neutral: no green gain and no red loss the reader cannot see", () => {
    // +0.04% then -0.004%: neither is zero, and each rounds to zero where it is printed.
    const flat = series("2025-06-01", "2026-12-20").map(({ date }) => ({
      date,
      value: date === "2026-05-04" ? 0.0004 : date === "2026-05-05" ? -0.00004 : 0,
    }));
    render(<AllocationDashboardV2 {...dashboard(flat)} />);
    for (const [id, zero] of [["glance-ytd", "0.0%"], ["glance-maxdd", "0.00%"]]) {
      expect(cell(id).textContent, id).toBe(zero);
      expectNoTone(id);
    }
  });
});

// Scenario's strip names the same two periods, so one record prints one figure on both pages.
it("Scenario's year to date and 12-month drawdown are the glance's for the same record", () => {
  const glance = bookGlanceFigures(EXPECTED);
  const strip = calendarFigures(RETURNS);
  expect(glance.ytd).toEqual(expect.any(Number));
  expect(strip.ytd_twr).toBe(glance.ytd);
  expect(glance.maxDd12m).toEqual(expect.any(Number));
  expect(strip.max_drawdown_12m).toBe(glance.maxDd12m);
});
