import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { DailyReturn, FactsheetPayload } from "@/lib/factsheet/types";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import { BENCHMARK_ROLLING_WINDOW_DAYS } from "@/lib/min-history";
import { CHART_CONFIGS, ROLLING_CORR_CONFIG } from "./chart-configs";
import { FactsheetProvider } from "./factsheet-context";
import { BasisProvider } from "./basis-context";
import { TimeSeriesChart } from "./TimeSeriesChart";

/**
 * Phase 283 plan 05 (UPKP-02): the Rolling correlation with BTC chart is pinned to the BTC block.
 * The intent: the Exposure & benchmark greeks panel names BTC in its title, so the line must be
 * BTC's whatever the Performance comparator picker holds; and the chart must live outside
 * CHART_CONFIGS, or Performance would draw it a second time. Pre-fix there is no such config.
 */

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
    clear: () => undefined,
    key: () => null,
    length: 0,
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0, top: 0, right: 880, bottom: 280, width: 880, height: 280, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const N = 160;
const START = Date.parse("2025-03-15T00:00:00Z");
const SERIES: DailyReturn[] = Array.from({ length: N }, (_, i) => ({
  date: new Date(START + i * 86_400_000).toISOString().slice(0, 10),
  value: Math.round((Math.sin(i * 0.9) * 0.02 + ((i % 4) - 1.5) * 0.003) * 1e6) / 1e6,
}));

function payloadWith(active: FactsheetPayload["activeComparator"]): FactsheetPayload {
  const p = buildFactsheetPayload(
    {
      id: "s-283-05-pin", name: "Pin Fixture", types: ["quant"], markets: ["crypto"],
      computedAt: "2025-09-01T00:00:00Z", trustTier: null, assetClass: "crypto", description: "fixture",
      subtypes: ["basis_trade"], supportedExchanges: ["deribit"], leverageRange: "0-3x",
      aum: 1_000_000, maxCapacity: 5_000_000, avgDailyTurnover: 250_000, startDate: SERIES[0].date,
      benchmark: "BTC", ingestSource: "csv" as const,
    },
    SERIES,
  )!;
  return { ...p, activeComparator: active };
}

function mount(payload: FactsheetPayload, config = ROLLING_CORR_CONFIG) {
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <BasisProvider>
        <TimeSeriesChart config={config} />
      </BasisProvider>
    </FactsheetProvider>,
  );
}

const ACCENT = 'path[stroke="var(--color-accent)"]';
const label = (c: HTMLElement) => c.querySelector('[role="img"]')?.getAttribute("aria-label") ?? "";

describe("283-05 ROLLING_CORR_CONFIG", () => {
  it("carries the UI-SPEC title and subtitle from BENCHMARK_ROLLING_WINDOW_DAYS, and is not in CHART_CONFIGS", () => {
    expect(BENCHMARK_ROLLING_WINDOW_DAYS).toBe(90);
    expect(ROLLING_CORR_CONFIG.title).toBe("Rolling correlation (90d) with BTC");
    expect(ROLLING_CORR_CONFIG.subtitle).toBe(
      "Pearson correlation of daily returns with BTC over a rolling 90-day window · first 90d are warmup",
    );
    expect(ROLLING_CORR_CONFIG.warmup).toBe(BENCHMARK_ROLLING_WINDOW_DAYS);
    expect(ROLLING_CORR_CONFIG.pinComparator).toBe("btc");
    expect(CHART_CONFIGS.some((c) => c.key === "rollingCorr")).toBe(false);
    expect(CHART_CONFIGS.includes(ROLLING_CORR_CONFIG)).toBe(false);
  });
});

describe("283-05 TimeSeriesChart pinComparator", () => {
  it("draws the BTC rollingCorr series while the picker holds SPX, and names BTC not SPX", () => {
    const p = payloadWith("spx");
    expect(p.comparators.btc.rollingCorr?.some((v) => v != null)).toBe(true);
    const { container } = mount(p);
    expect(container.querySelectorAll(ACCENT).length).toBeGreaterThan(0);
    expect(label(container)).toContain("BTC");
    expect(label(container)).not.toContain("S&P");
  });

  it("still draws the BTC series with the picker on none", () => {
    const { container } = mount(payloadWith("none"));
    expect(container.querySelectorAll(ACCENT).length).toBeGreaterThan(0);
    expect(label(container)).toContain("BTC");
  });

  it("an unpinned config still follows the picker: rolling beta on none draws no comparator line", () => {
    const beta = CHART_CONFIGS.find((c) => c.key === "rollingBeta")!;
    expect(beta.pinComparator).toBeUndefined();
    const none = mount(payloadWith("none"), beta);
    expect(none.container.querySelectorAll(ACCENT).length).toBe(0);
    cleanup();
    const spx = mount(payloadWith("spx"), beta);
    expect(label(spx.container)).not.toContain("BTC");
  });
});
