import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

/**
 * Phase 198 plan 11 (C5, SC-2) and 289-10 (G2, EXPO-02): the Holdings
 * "Positions" header and the Overview's glance read ONE payload. The header
 * names the section and its read day; it prints NO holdings-sum figure, because
 * the holdings sum is not the book's capital (the glance's AUM row is). The
 * unreported-derivative caption is still one string in one place (OI-1).
 */

vi.mock("@/components/portfolio/PortfolioOptimizer", () => ({
  default: () => <div data-testid="portfolio-optimizer-mock" />,
}));

import { HoldingsTabPanel } from "./HoldingsTabPanel";
import { GlancePanel } from "./components/GlancePanel";
import { bookGlanceFigures } from "./lib/book-glance";
import { EMPTY_EXPOSURE } from "./lib/exposure-props";

const spot = (symbol: string, value_usd: number, asof?: string) => ({
  symbol,
  quantity: 1,
  mark_price_usd: value_usd,
  value_usd,
  venue: "binance",
  holding_type: "spot" as const,
  api_key_id: "key-a",
  side: "flat" as const,
  entry_price: null,
  unrealized_pnl_usd: null,
  ...(asof ? { asof } : {}),
});

const perp = (
  symbol: string,
  unrealized_pnl_usd: number | null,
  asof?: string,
) => ({
  symbol,
  quantity: 1,
  mark_price_usd: 100,
  value_usd: 30_000,
  venue: "binance",
  holding_type: "derivative" as const,
  api_key_id: "key-a",
  side: "long" as const,
  entry_price: 90,
  unrealized_pnl_usd,
  ...(asof ? { asof } : {}),
});

const KEYS = [
  { id: "key-a", sync_status: "complete", exchange: "binance", label: "Main" },
];

function payload(holdingsSummary: unknown[]) {
  return {
    portfolio: null,
    analytics: null,
    apiKeys: KEYS,
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    outcomes: [],
    holdingsSummary,
    snapshotCount: 30,
    allKeysStale: false,
    lastSyncAt: null,
    hasSyncing: false,
    equityDailyPoints: [],
    activeVenues: [],
    flaggedHoldings: [],
    matchDecisionsByHoldingRef: {},
    strategies: [],
    liveBaselineMetrics: null,
    exposure: EMPTY_EXPOSURE,
  };
}

/** Renders the Holdings panel and the glance from the SAME payload object. */
function renderBoth(holdingsSummary: unknown[]) {
  const p = payload(holdingsSummary);
  render(
    <>
      <GlancePanel
        figures={bookGlanceFigures(null)}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        holdingsSummary={p.holdingsSummary as any}
        noteBelow={false}
        aum={null}
        derivedCurveComputedAt={null}
        strategyRows={null}
        unpricedNativeAccounts={[]}
      />
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <HoldingsTabPanel {...(p as any)} />
    </>,
  );
  const glance = (id: string) => screen.getByTestId(id);
  const positions = () =>
    document.querySelector("section#positions") as HTMLElement;
  return { glance, positions };
}

const BOOK = [
  spot("BTC", 40_000, "2026-11-07"),
  spot("ETH", 2_500, "2026-11-06"),
  perp("BTC-PERP", 1_200, "2026-11-07"),
];

const HEADER = "positions-header";
/** The header row's text with runs of ordinary spaces collapsed; NBSPs (formatDay's) are kept. */
const headerText = () =>
  (screen.getByTestId(HEADER).textContent ?? "").replace(/ +/g, " ").trim();

describe("Positions header: the section and its read day, never a holdings sum (289 G2)", () => {
  it("tracer: reads 'Positions · read {day}' with formatDay's string, and no 'Allocation equity' anywhere in the section", () => {
    const { positions } = renderBoth(BOOK);
    expect(headerText()).toBe("Positions · read Nov\u00a07,\u00a02026");
    expect(screen.getByTestId("positions-read-day").textContent).toContain("read Nov\u00a07,\u00a02026");
    expect(positions().textContent).not.toMatch(/Allocation equity/);
    expect(screen.queryByTestId("glance-book-equity")).toBeNull();
  });

  it("prints no holdings-sum figure: neither the all-rows sum nor the spot-only sum appears in the header", () => {
    // WHY: the header used to print the holdings sum ($43,700 here) as capital (EXPO-02).
    renderBoth(BOOK);
    const text = screen.getByTestId(HEADER).textContent ?? "";
    expect(text).not.toContain("$");
    expect(text).not.toContain("43,700");
    expect(text).not.toContain("42,500");
  });

  it("the glance's Positions count equals the position rows the section lists", () => {
    const { glance, positions } = renderBoth(BOOK);
    const rows = within(positions())
      .getAllByRole("row")
      .filter((r) => r.closest("tbody") !== null);
    expect(rows).toHaveLength(3);
    expect(glance("glance-positions").textContent).toBe(String(rows.length));
  });

  it("states the unreported-derivative caption in the Positions header only, plural (289 G1, OI-1)", () => {
    renderBoth([spot("BTC", 40_000), perp("A-PERP", null), perp("B-PERP", null)]);
    const line = "Excludes 2 derivative positions with no reported P&L.";
    expect(screen.getByTestId("positions-unreported-caption").textContent).toBe(line);
    expect(screen.getByRole("region", { name: "Allocation at a glance" }).textContent).not.toContain("Excludes");
  });

  it("keeps the singular for one derivative", () => {
    renderBoth([spot("BTC", 40_000), perp("A-PERP", null)]);
    const line = "Excludes 1 derivative position with no reported P&L.";
    expect(screen.getByTestId("positions-unreported-caption").textContent).toBe(line);
    expect(screen.getByRole("region", { name: "Allocation at a glance" }).textContent).not.toContain("Excludes");
  });

  it("shows no caption when every derivative reports its P&L", () => {
    renderBoth(BOOK);
    expect(screen.queryByTestId("positions-unreported-caption")).toBeNull();
  });

  it("with no read day the header reads 'Positions' alone, never an invented day", () => {
    renderBoth([spot("BTC", 40_000), spot("ETH", 2_500), perp("BTC-PERP", 1_200)]);
    expect(headerText()).toBe("Positions");
    expect(screen.queryByTestId("positions-read-day")).toBeNull();
  });

  it("an empty book reads 'Positions' alone, never a $0 or a dash figure", () => {
    renderBoth([]);
    expect(headerText()).toBe("Positions");
    expect(screen.getByTestId(HEADER).textContent).not.toMatch(/\$|—/);
  });
});
