import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";

import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import { ratio } from "@/app/factsheet/[id]/v2/format";
import type { DailyReturn } from "@/lib/factsheet/types";

/**
 * Phase 293 plan 04 (PERF-03, PERF-02). The Overview factsheet's compute stamp is the
 * book's own compute time, never the moment the page loaded, and so is the glance caption's
 * (plan 06); a missing time is never filled from the clock. Its risk figures ride the
 * clock the stored legs give. The builder and `FactsheetBody` are REAL here: a mocked
 * builder could not catch a dashboard that passes it the wrong value.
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
vi.mock("./components/AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("./widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));

const lsStore = new Map<string, string>();
beforeEach(() => {
  lsStore.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => lsStore.get(k) ?? null,
    setItem: (k: string, v: string) => void lsStore.set(k, v),
    removeItem: (k: string) => void lsStore.delete(k),
    clear: () => lsStore.clear(),
    key: () => null,
    length: 0,
  });
});
afterEach(() => {
  vi.useRealTimers();
});

vi.setConfig({ testTimeout: 60_000 });

// 400 consecutive days of returns ending 2026-12-20: over a year, so no figure is withheld.
const START = Date.parse("2025-11-16T00:00:00Z");
const RETURNS: DailyReturn[] = Array.from({ length: 400 }, (_, i) => ({
  date: new Date(START + i * 86_400_000).toISOString().slice(0, 10),
  value: 0.0012 + 0.006 * Math.sin(i * 0.7),
}));
const CURVE = RETURNS.map((r, i) => ({ date: r.date, value: 10_000 + i }));

const COMPUTED_AT = "2026-12-21T01:55:00Z";
const COMPUTED_DAY = "Dec\u00a021,\u00a02026";
// The portfolio-analytics time: a different job's clock, which must never reach the stamp.
const ANALYTICS_AT = "2026-11-02T03:00:00Z";

function payload(extra: Partial<MyAllocationDashboardPayload>): MyAllocationDashboardPayload {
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
    analytics: { total_aum: 100_000, computed_at: ANALYTICS_AT, attribution_breakdown: null },
    apiKeys: [],
    holdingsSummary: [],
    flaggedHoldings: [],
    equityHistoryState: "ready",
    equityDailyPoints: CURVE,
    equityDailyReturns: RETURNS,
    derivedCurveComputedAt: COMPUTED_AT,
    activeVenues: ["MT5"],
    snapshotCount: CURVE.length,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: null,
    hasSyncing: false,
    hasConnectedKeys: true,
    ...extra,
  } as unknown as MyAllocationDashboardPayload;
}

/** What the allocation factsheet's `Computed` row prints; null when the row is left out. */
function computedRow(container: HTMLElement): string | null {
  const term = (name: string) =>
    Array.from(container.querySelectorAll("dt")).find((el) => el.textContent?.trim() === name);
  expect(term("Risk-free rate"), "the panel that holds the row did not render").toBeTruthy();
  return term("Computed")?.nextElementSibling?.textContent ?? null;
}

/** The value in the KPI strip's `Sharpe` cell. */
function stripSharpe(container: HTMLElement): string {
  const label = Array.from(
    container.querySelectorAll<HTMLElement>('[data-testid="factsheet-kpi-label"]'),
  ).find((el) => el.querySelector('[data-term="sharpe"]'));
  expect(label, "KPI strip has no Sharpe cell").toBeTruthy();
  return (
    label!.parentElement!.querySelector('[data-testid="factsheet-kpi-value"]')?.textContent ?? ""
  );
}

describe("Overview factsheet stamp: the book's compute time, never the load time (293 PERF-03)", () => {
  it("with the clock on another day and no compute time, that day appears nowhere", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2031-07-04T12:00:00Z"));
    const { container } = render(
      <AllocationDashboardV2 {...payload({ derivedCurveComputedAt: null })} />,
    );
    expect(computedRow(container)).toBeNull();
    const caption = screen.getByText(/^Return and risk:/).textContent;
    expect(caption, "glance caption").not.toContain("2031");
    expect(caption, "glance caption").not.toContain("Computed");
    const text = (container.textContent ?? "").replaceAll("\u00a0", " ");
    expect(text).not.toContain("Jul 4, 2031");
    expect(text).not.toContain("2031-07-04");
  });

  it("prints the stored curve's compute day, not the portfolio-analytics time", () => {
    const { container } = render(<AllocationDashboardV2 {...payload({})} />);
    expect(computedRow(container)).toBe(COMPUTED_DAY);
  });

  it("leaves the row out when there is no compute time, even with an analytics time present", () => {
    const { container } = render(
      <AllocationDashboardV2 {...payload({ derivedCurveComputedAt: null })} />,
    );
    expect(computedRow(container)).toBeNull();
  });
});

describe("Overview factsheet risk clock: the dashboard hands the leg-derived class to the builder (293 PERF-02)", () => {
  const sharpeOf = (assetClass: "crypto" | "traditional") =>
    ratio(
      buildAllocatorPortfolioFactsheetPayload(CURVE, {
        allocatorId: "alloc-1",
        dailyReturns: RETURNS,
        assetClass,
      })!.strategyMetrics.sharpe,
    );

  it("a traditional book prints the 252 Sharpe", () => {
    // The fixture must separate the two clocks, or this arm could not fail.
    expect(sharpeOf("traditional")).not.toBe(sharpeOf("crypto"));
    const { container } = render(
      <AllocationDashboardV2 {...payload({ bookAssetClass: "traditional" })} />,
    );
    expect(stripSharpe(container)).toBe(sharpeOf("traditional"));
  });

  it("a traditional book marked open prints the 365 Sharpe: its MT5 account trades at weekends", () => {
    const { container } = render(
      <AllocationDashboardV2 {...payload({ bookAssetClass: "traditional", bookWeekendMarket: "open" })} />,
    );
    expect(stripSharpe(container)).toBe(sharpeOf("crypto"));
  });

  it("a payload with no class prints the 365 Sharpe", () => {
    const { container } = render(<AllocationDashboardV2 {...payload({})} />);
    expect(stripSharpe(container)).toBe(sharpeOf("crypto"));
  });
});
