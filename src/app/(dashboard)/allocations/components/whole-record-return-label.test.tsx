import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

import { computeScenario, buildDateMapCache, type ComputedMetrics } from "@/lib/scenario";
import { liveBaselineMetricsFromPerKeyDailies } from "@/lib/queries";
import { GlancePanel } from "./GlancePanel";

/**
 * The first return of the glance covers the WHOLE record. It read
 * "YTD TWR", which is false for every record that began before this year. The words change here;
 * the figure must not, so it is pinned: +10% on 3 Nov 2025 and -5% on 2 Feb 2026 make
 * 1.10 x 0.95 = +4.50%. The year to date alone would be -5.00%.
 */

afterEach(cleanup);

const MOVES: Record<string, number> = { "2025-11-03": 0.1, "2026-02-02": -0.05 };
const RECORD = Array.from({ length: 120 }, (_, i) => {
  const date = new Date(Date.UTC(2025, 10, 1 + i)).toISOString().slice(0, 10);
  return { date, value: MOVES[date] ?? 0 };
});
const LEG = { id: "k", name: "K", daily_returns: RECORD, asset_class: "crypto" };
const strategies = [LEG] as unknown as Parameters<typeof computeScenario>[0];
const METRICS: ComputedMetrics = computeScenario(
  strategies,
  { selected: { k: true }, weights: { k: 1 }, startDates: {}, leverage: {} } as Parameters<typeof computeScenario>[1],
  buildDateMapCache(strategies),
  365,
);

describe("the glance's return", () => {
  const glance = (returnSince: string | null | undefined, twr: number | null = METRICS.twr) =>
    render(
      <GlancePanel
        liveBaselineMetrics={{
          aum: 1_000,
          ytdTwr: twr,
          sharpe: null,
          maxDd: null,
          avgRho: null,
          // The first drawn day belongs to an older key that counts for nothing.
          equity: [{ date: "2023-03-01", value: 1 }],
          drawdown: [],
          returnSince,
        }}
        holdingsSummary={[]}
        allKeysStale={false}
        noteBelow={false}
        aum={null}
        derivedCurveComputedAt={null}
        strategyRows={null}
      />,
    );
  const cell = () => screen.getByTestId("glance-ytd").parentElement!.textContent!.replace(/\u00a0/g, " ");

  it("names the whole record and its first day, and keeps its figure", () => {
    glance("2025-11-01");
    expect(cell()).toBe("Cumulative Return+4.50%since Nov 1, 2025");
    expect(document.body.textContent).not.toMatch(/YTD|year-to-date/i);
  });

  it("prints no day without a record or without a figure", () => {
    glance(undefined);
    expect(cell()).toBe("Cumulative Return+4.50%");
    cleanup();
    glance("2025-11-01", null);
    expect(cell()).toBe("Cumulative Return—");
  });
});

describe("the day the live return starts", () => {
  const flat = (first: string) =>
    Array.from({ length: 20 }, (_, i) => ({
      date: new Date(Date.parse(`${first}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
      value: 0.01,
    }));
  const holding = {
    symbol: "USDT", venue: "okx", holding_type: "spot", value_usd: 1_000, unrealized_pnl_usd: null, api_key_id: "funded",
  };
  const live = (tiny: Record<string, string[]> = {}) =>
    liveBaselineMetricsFromPerKeyDailies(
      [holding] as unknown as Parameters<typeof liveBaselineMetricsFromPerKeyDailies>[0],
      { empty: flat("2023-03-01"), funded: flat("2026-02-01") },
      tiny,
    );

  it("is the first day of a key that counts, not of an older one with no weight", () => {
    // The return is the funded key's alone, 1.01^20 - 1, so it starts where that key starts.
    expect(live().ytdTwr).toBeCloseTo(1.01 ** 20 - 1, 4);
    expect(live().returnSince).toBe("2026-02-01");
  });

  it("skips a day the key sits out", () => {
    expect(live({ funded: ["2026-02-01"] }).returnSince).toBe("2026-02-02");
  });
});
