import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

// queries.ts is server-only; the mount arm below renders the dashboard, which imports it.
vi.mock("server-only", () => ({}));

import { AllocationDashboardV2 } from "../AllocationDashboardV2";
import { StrategyBreakdownTable } from "./StrategyBreakdownTable";
import type { StrategyRow } from "@/lib/aum-breakdown";
import { formatDay } from "@/lib/utils";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

// ---------------------------------------------------------------------------
// Phase 289 plan 06 (BAUM-03, BAUM-05, EXPO-02; 288 S2). "AUM by strategy": one row
// per key terminal under the glance, a Total row that is the S1 figure and never the
// sum of the printed rows. Expected day strings are built with `formatDay`, which
// joins its parts with U+00A0.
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
vi.mock("@/lib/factsheet/allocator-portfolio-payload", () => ({
  buildAllocatorPortfolioFactsheetPayload: () => null,
}));

function row(over: Partial<StrategyRow> & { apiKeyId: string; label: string }): StrategyRow {
  return {
    capitalUsd: 0,
    pricedThrough: "2027-03-15",
    readingDay: "2027-03-15",
    basis: "account_equity",
    incompleteDay: null,
    ...over,
  };
}

const AUM = { usd: 1_250_000, asOfDay: "2027-03-15" };

function renderTable(
  rows: StrategyRow[],
  aum: { usd: number; asOfDay: string } = AUM,
) {
  return render(<StrategyBreakdownTable aum={aum} rows={rows} />);
}

describe("289-06 S2: the breakdown table (BAUM-03, EXPO-02)", () => {
  afterEach(() => cleanup());

  it("tracer: one row per terminal, largest capital first, with the Total as the S1 figure", () => {
    // Rows are handed over in the wrong order on purpose: the table sorts nothing itself
    // other than what `buildStrategyRows` already sorted, so the order here is the
    // reader's. The tracer feeds them sorted and pins what each cell prints.
    renderTable([
      row({ apiKeyId: "a", label: "OKX — Main", capitalUsd: 600_000, pricedThrough: "2027-03-15" }),
      row({ apiKeyId: "b", label: "Binance — Spot", capitalUsd: 400_000, pricedThrough: "2027-03-14" }),
      row({ apiKeyId: "c", label: "Bybit — Perp", capitalUsd: 250_000, pricedThrough: "2027-03-13" }),
    ]);
    const heading = screen.getByRole("heading", { level: 2, name: "AUM by strategy" });
    expect(heading).toBeInTheDocument();

    const table = screen.getByRole("table");
    const bodyRows = within(table).getAllByTestId("aum-strategy-row");
    expect(bodyRows).toHaveLength(3);
    const cells = bodyRows.map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
    expect(cells.map((c) => c[1])).toEqual(["$600,000", "$400,000", "$250,000"]);
    expect(cells.map((c) => c[2])).toEqual(["48.0%", "32.0%", "20.0%"]);
    expect(cells.map((c) => c[3])).toEqual([
      formatDay("2027-03-15"),
      formatDay("2027-03-14"),
      formatDay("2027-03-13"),
    ]);

    const total = within(table).getByTestId("aum-total-row");
    expect(within(total).getByRole("rowheader").textContent).toBe("Total");
    const totalCells = within(total).getAllByRole("cell").map((c) => c.textContent);
    expect(totalCells[0]).toBe("$1,250,000");
    expect(totalCells[1]).toBe("100.0%");
  });

  it("the Total is S1, not the printed rows' sum (T-289-14)", () => {
    // 333333.4 + 333333.3 + 333333.3 = 1,000,000 unrounded; each row prints $333,333, so the
    // PRINTED rows sum to $999,999. The Total must read the S1 figure.
    renderTable(
      [
        row({ apiKeyId: "a", label: "A", capitalUsd: 333_333.4 }),
        row({ apiKeyId: "b", label: "B", capitalUsd: 333_333.3 }),
        row({ apiKeyId: "c", label: "C", capitalUsd: 333_333.3 }),
      ],
      { usd: 1_000_000, asOfDay: "2027-03-15" },
    );
    const bodyRows = screen.getAllByTestId("aum-strategy-row");
    for (const r of bodyRows) {
      expect(within(r).getAllByRole("cell")[1].textContent).toBe("$333,333");
    }
    const totalCells = within(screen.getByTestId("aum-total-row"))
      .getAllByRole("cell")
      .map((c) => c.textContent);
    expect(totalCells[0]).toBe("$1,000,000");
  });

  it("is not rendered when there are no rows to show", () => {
    const { container } = renderTable([]);
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("heading", { name: "AUM by strategy" })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The mount: S2 sits directly under MissingDataMessage and renders only when there is
// an AUM figure and rows to show.
// ---------------------------------------------------------------------------

function mountPayload(over: Partial<MyAllocationDashboardPayload> = {}): MyAllocationDashboardPayload {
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
    analytics: { total_aum: 100_000 } as never,
    apiKeys: [
      { id: "key-okx", exchange: "okx", label: "Main", is_active: true },
      { id: "key-bin", exchange: "binance", label: "Spot", is_active: true },
    ] as never,
    holdingsSummary: [],
    flaggedHoldings: [],
    equityDailyPoints: [
      { date: "2027-03-14", value: 1_200_000 },
      { date: "2027-03-15", value: 1_250_000 },
    ],
    activeVenues: [],
    snapshotCount: 0,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: "2026-05-28T11:00:00Z",
    hasSyncing: false,
    hasConnectedKeys: true,
    equityHistoryState: "ready",
    liveBaselineMetrics: {
      aum: 999_999_999,
      ytdTwr: 0.0421,
      sharpe: 1.37,
      maxDd: -0.068,
      avgRho: 0.2,
      equity: [],
      drawdown: [],
    },
    derivedCurveComputedAt: "2027-03-16T01:52:00Z",
    keyTerminals: [
      {
        apiKeyId: "key-okx",
        levelUsd: 850_000,
        pricedThrough: "2027-03-15",
        readingDay: "2027-03-15",
        basis: "account_equity",
      },
      {
        apiKeyId: "key-bin",
        levelUsd: 400_000,
        pricedThrough: "2027-03-15",
        readingDay: "2027-03-15",
        basis: "account_equity",
      },
    ] as never,
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

describe("289-06 S2: the mount under the glance (BAUM-03)", () => {
  afterEach(() => cleanup());

  it("renders the section from the payload's terminals, below the glance", () => {
    render(<AllocationDashboardV2 {...mountPayload()} />);
    const glance = screen.getByRole("region", { name: "Allocation at a glance" });
    const heading = screen.getByRole("heading", { level: 2, name: "AUM by strategy" });
    expect(glance.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const table = screen.getByRole("table");
    const total = within(table).getByTestId("aum-total-row");
    expect(within(total).getAllByRole("cell")[0].textContent).toBe("$1,250,000");
  });

  it("renders nothing when the curve is refused (S1 is a dash, the table is not rendered)", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({ equityHistoryState: "rebuilding", equityDailyPoints: [] })}
      />,
    );
    expect(screen.queryByRole("heading", { name: "AUM by strategy" })).toBeNull();
  });

  it("renders nothing when the payload carries no terminals (written before 289)", () => {
    render(<AllocationDashboardV2 {...mountPayload({ keyTerminals: null })} />);
    expect(screen.queryByRole("heading", { name: "AUM by strategy" })).toBeNull();
  });
});
