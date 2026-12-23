import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

// queries.ts is server-only; the mount arms below render the dashboard, which imports it.
vi.mock("server-only", () => ({}));

import { AllocationDashboardV2 } from "../AllocationDashboardV2";
import { AumByStrategyTable } from "./AumByStrategyTable";
import type { StrategyRow } from "@/lib/aum-breakdown";
import type { KeyContribution } from "@/lib/book-performance";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { bookGlanceFigures } from "../lib/book-glance";

// ---------------------------------------------------------------------------
// Phase 293 plan 09 (PERF-01; 293 UI-SPEC S2). "Contribution YTD": each strategy's stored
// share of the allocation's YTD return, in points. An allocator reads the column as an
// explanation of the YTD TWR above it, so the Total must be the whole stored sum and a
// figure that does not exist must be a dash, never a zero.
// ---------------------------------------------------------------------------

vi.mock("@/components/portfolio/InsightStrip", () => ({
  InsightStrip: () => <div data-testid="mock-insight-strip" />,
}));
vi.mock("./AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("../widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
vi.mock("@/app/factsheet/[id]/v2/factsheet-context", () => ({
  FactsheetProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({
  FactsheetBody: () => <div data-testid="mock-factsheet-body" />,
}));

// The hand literal of plan 01: the book returned 10% then 5%, so 1.10 * 1.05 - 1 = 0.155.
// Key a earned the whole first day and key b the whole second one. Linked (Carino), a day's
// factor is [ln(1+r)/r] / [ln(1.155)/0.155]:
//   a = 0.155 * ln(1.10) / ln(1.155) = 0.102519...
//   b = 0.155 * ln(1.05) / ln(1.155) = 0.052480...
const YTD = 0.155;
const A = 0.10251937963701728;
const B = 0.05248062036298275;

const AUM = { usd: 1_250_000, asOfDay: "2027-03-15" };

function row(over: Partial<StrategyRow> & { apiKeyId: string }): StrategyRow {
  return {
    label: over.apiKeyId,
    capitalUsd: 625_000,
    pricedThrough: "2027-03-15",
    readingDay: "2027-03-15",
    basis: "account_equity",
    incompleteDay: null,
    ...over,
  };
}

const ROWS = [row({ apiKeyId: "a" }), row({ apiKeyId: "b" })];

function renderTable(
  keyContributions: KeyContribution[] | null,
  { rows = ROWS, ytd = YTD, aum = AUM }: { rows?: StrategyRow[]; ytd?: number | null; aum?: typeof AUM } = {},
) {
  return render(
    <AumByStrategyTable
      aum={aum}
      rows={rows}
      perKeyReturnsByApiKeyId={{}}
      totalYtdTwr={ytd}
      keyContributions={keyContributions}
    />,
  );
}

const headers = () => screen.getAllByRole("columnheader").map((h) => h.textContent).join(" | ");
const FIVE_COLUMNS = "Strategy | Capital | Share of AUM | Return YTD | Priced through";
const SIX_COLUMNS = "Strategy | Capital | Share of AUM | Return YTD | Contribution YTD | Priced through";
const contributionCells = () =>
  screen.getAllByTestId("aum-strategy-row").map((r) => within(r).getAllByRole("cell")[4]);
const totalCells = () => within(screen.getByTestId("aum-total-row")).getAllByRole("cell");
const totalContribution = () => totalCells()[3];

// 1.10 * 1.05 * 1.00 - 1 = 0.155 year to date.
const BOOK_RETURNS = [
  { date: "2027-01-01", value: 0.1 },
  { date: "2027-01-02", value: 0.05 },
  { date: "2027-03-15", value: 0 },
];

function mountPayload(over: Partial<MyAllocationDashboardPayload> = {}): MyAllocationDashboardPayload {
  const terminal = (apiKeyId: string, levelUsd: number) => ({
    apiKeyId,
    levelUsd,
    pricedThrough: "2027-03-15",
    readingDay: "2027-03-15",
    basis: "account_equity",
  });
  return {
    portfolio: {
      id: "p1",
      user_id: "u1",
      name: "Test Portfolio",
      description: null,
      created_at: "2023-01-01T00:00:00Z",
      is_test: false,
    },
    strategies: [],
    analytics: null,
    apiKeys: [
      { id: "a", exchange: "okx", label: "Main", is_active: true },
      { id: "b", exchange: "binance", label: "Spot", is_active: true },
    ],
    holdingsSummary: [],
    flaggedHoldings: [],
    equityDailyPoints: [
      { date: "2027-03-14", value: 1_250_000 },
      { date: "2027-03-15", value: 1_250_000 },
    ],
    activeVenues: [],
    snapshotCount: 0,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: "2027-03-16T01:00:00Z",
    hasSyncing: false,
    hasConnectedKeys: true,
    equityHistoryState: "ready",
    equityDailyReturns: BOOK_RETURNS,
    liveBaselineMetrics: null,
    derivedCurveComputedAt: "2027-03-16T01:52:00Z",
    keyTerminals: [terminal("a", 850_000), terminal("b", 400_000)],
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

describe("293-09 S2: Contribution YTD (PERF-01)", () => {
  afterEach(() => cleanup());

  it("tracer: each strategy's stored contribution in points, between Return YTD and Priced through, and the Total prints the YTD TWR's digits", () => {
    renderTable([
      { apiKeyId: "b", contributionYtd: B },
      { apiKeyId: "a", contributionYtd: A },
    ]);
    expect(headers()).toBe(SIX_COLUMNS);
    // Matched by key, not by position: the stored list is in the other order.
    expect(contributionCells().map((c) => c.textContent)).toEqual(["+10.3 pts", "+5.2 pts"]);
    for (const cell of contributionCells()) {
      expect(cell.querySelector("span")).toHaveClass("text-positive");
    }
    expect(totalContribution().textContent).toBe("+15.5 pts");
    expect(totalContribution()).toHaveClass("font-semibold");
    expect(totalCells()[2].textContent).toBe("+15.5%");
  });

  it("a key with no row stays in the Total: the Total contribution is the YTD TWR, not the sum of the rows shown", () => {
    // b's 0.05248... split between b and a key that has left the allocation. Rows alone: 14.3.
    const departed = 0.01248062036298275;
    const list = [
      { apiKeyId: "a", contributionYtd: A },
      { apiKeyId: "b", contributionYtd: 0.04 },
      { apiKeyId: "gone", contributionYtd: departed },
    ];
    expect(Math.abs(A + 0.04 + departed - YTD)).toBeLessThan(1e-12);
    renderTable(list);
    expect(screen.getAllByTestId("aum-strategy-row")).toHaveLength(2);
    expect(totalContribution().textContent).toBe("+15.5 pts");
    expect(totalCells()[2].textContent).toBe("+15.5%");
  });

  it("the dashboard hands the stored contributions to the table, and their sum is the glance's own YTD TWR", () => {
    const keyContributions = [
      { apiKeyId: "a", contributionYtd: A },
      { apiKeyId: "b", contributionYtd: B },
    ];
    const glance = bookGlanceFigures(
      buildAllocatorPortfolioFactsheetPayload([], {
        allocatorId: "alloc-1",
        portfolioName: null,
        computedAt: "2027-03-16T01:52:00Z",
        dailyReturns: BOOK_RETURNS,
      }),
    );
    expect(Math.abs(A + B - (glance.ytd as number))).toBeLessThan(1e-12);

    render(<AllocationDashboardV2 {...mountPayload({ keyContributions })} />);
    expect(headers()).toBe(SIX_COLUMNS);
    expect(contributionCells().map((c) => c.textContent)).toEqual(["+10.3 pts", "+5.2 pts"]);
    expect(totalContribution().textContent).toBe("+15.5 pts");
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+15.5%");
  });

  it("a payload without the field keeps the five-column table on the dashboard", () => {
    render(<AllocationDashboardV2 {...mountPayload()} />);
    expect(headers()).toBe(FIVE_COLUMNS);
  });
});
