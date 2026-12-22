import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import type { RecomputeNoteLine } from "@/lib/recompute-state";

/**
 * Phase 294 KEYREMOVAL (KEY-01, UI-SPEC S8.4). An allocator who just removed a key reads,
 * above the glance panel, that the figures below do not include that change yet. Each arm
 * fails if the note is not mounted, sits below the figures it dates, or shows with nothing
 * pending.
 */

vi.mock("@/components/portfolio/InsightStrip", () => ({
  InsightStrip: () => <div data-testid="mock-insight-strip" />,
}));
vi.mock("./components/AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("./widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
vi.mock("@/app/factsheet/[id]/v2/factsheet-context", () => ({
  FactsheetProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({
  FactsheetBody: () => <div data-testid="mock-factsheet-body" />,
}));
vi.mock("@/lib/factsheet/allocator-portfolio-payload", () => ({
  buildAllocatorPortfolioFactsheetPayload: () => null,
}));

const baseProps = {
  portfolio: {
    id: "p1",
    user_id: "u1",
    name: "Test Portfolio",
    description: null,
    created_at: "2023-01-01T00:00:00Z",
    is_test: false,
  },
  strategies: [],
  analytics: {
    total_aum: 100_000,
    return_ytd: 0.1,
    return_mtd: 0.01,
    portfolio_sharpe: 1.2,
    portfolio_max_drawdown: -0.05,
    portfolio_volatility: 0.15,
    avg_pairwise_correlation: 0.25,
    attribution_breakdown: null,
  } as never,
  apiKeys: [
    {
      id: "k1",
      exchange: "okx",
      is_active: true,
      sync_status: "complete",
      last_sync_at: "2026-05-28T11:00:00Z",
      sync_error: null,
      disconnected_at: null,
      label: "OKX Key",
    },
  ] as never,
  holdingsSummary: [
    {
      symbol: "BTC",
      quantity: 1,
      mark_price_usd: 50_000,
      value_usd: 50_000,
      venue: "okx",
      holding_type: "spot",
      api_key_id: "k1",
      side: null,
      entry_price: null,
      unrealized_pnl_usd: null,
    },
  ] as never,
  flaggedHoldings: [],
  equityDailyPoints: [],
  activeVenues: [],
  snapshotCount: 0,
  allocator_id: "alloc-1",
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  allKeysStale: false,
  lastSyncAt: "2026-05-28T11:00:00Z",
  hasSyncing: false,
} as unknown as MyAllocationDashboardPayload;

const LINE: RecomputeNoteLine = {
  keyId: "k1",
  keyLabel: "OKX Key",
  action: "disconnected",
  changedAt: "2026-10-01T11:00:00+00:00",
  state: "pending",
  figuresComputedAt: "2026-09-30T00:45:00+00:00",
  scheduleTimeUtc: "00:40",
  nextRunDay: "2026-10-03",
};

describe("AllocationDashboardV2: the pending-recompute note sits above the glance panel (S8.4)", () => {
  it("one pending line: the note precedes the glance figures in document order", () => {
    render(<AllocationDashboardV2 {...baseProps} equityHistoryState="ready" recomputeNotes={[LINE]} />);
    const note = screen.getByTestId("recompute-note");
    expect(note.textContent).toContain("after OKX Key was disconnected");
    const glance = screen.getByTestId("glance-ytd").closest("section") as HTMLElement;
    expect(glance.contains(note)).toBe(false);
    expect(note.compareDocumentPosition(glance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["null (the read failed)", { recomputeNotes: null }],
    ["an empty list", { recomputeNotes: [] }],
    ["absent from the payload", {}],
  ])("recomputeNotes %s: no note, and the glance panel still renders", (_, extra) => {
    render(<AllocationDashboardV2 {...baseProps} equityHistoryState="ready" {...extra} />);
    expect(screen.getByTestId("glance-ytd")).toBeTruthy();
    expect(screen.queryByTestId("recompute-note")).toBeNull();
  });
});
