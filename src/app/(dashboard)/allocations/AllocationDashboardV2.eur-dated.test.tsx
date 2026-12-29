import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

// ---------------------------------------------------------------------------
// Phase 291 FXCONVERT plan 09 (R-8, UI-SPEC OI-10). A euro key is priced at an
// ECB fixing, so no sentence on the My allocation page may tell its owner that a
// BTC close is missing, and one sentence names the euro key with the fixing it
// waits for. The pin reads every degrade sentence, not one note's test id, so it
// holds whichever element states the incomplete day. A BTC key in the same render
// is the control that the assertion can see the text at all.
// ---------------------------------------------------------------------------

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

const DAY = "2026-10-08";
const EUR_LABEL = "MT5 euro account";
const BTC_LABEL = "BTC desk";

const props = {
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
  },
  apiKeys: [],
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
  ],
  flaggedHoldings: [],
  // A ready, trustworthy curve ending on the incomplete day, so an AUM read off
  // its last point is a figure and not a refusal.
  equityHistoryState: "ready",
  equityDailyPoints: [
    { date: "2026-10-07", value: 99_000 },
    { date: DAY, value: 100_000 },
  ],
  activeVenues: [],
  snapshotCount: 0,
  allocator_id: "alloc-1",
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  allKeysStale: false,
  lastSyncAt: "2026-10-08T11:00:00Z",
  hasSyncing: false,
  unpricedNativeAccounts: [
    { apiKeyId: "id-eur", label: EUR_LABEL, day: DAY, kind: "dated", input: "eur_rate" },
    { apiKeyId: "id-btc", label: BTC_LABEL, day: DAY, kind: "dated", input: "btc_close" },
  ],
} as unknown as MyAllocationDashboardPayload;

describe("AllocationDashboardV2: a euro key is never told a BTC close is missing (291 R-8)", () => {
  it("the euro key is named once with its ECB fixing and no sentence says 'no BTC close', while the BTC key's sentence still does", () => {
    render(<AllocationDashboardV2 {...props} />);
    const sentences = Array.from(document.querySelectorAll("[data-degrade-id]")).map(
      (n) => n.textContent ?? "",
    );
    expect(sentences.filter((t) => t.includes(BTC_LABEL) && t.includes("BTC close"))).not.toEqual([]);
    expect(sentences.filter((t) => t.includes(EUR_LABEL) && t.includes("no BTC close"))).toEqual([]);
    // A missing euro day is named, once, with the price it waits for (FX-06).
    const euro = sentences.filter((t) => t.includes(EUR_LABEL));
    expect(euro).toHaveLength(1);
    expect(euro[0]).toContain("no ECB fixing from that day");
  });
});
