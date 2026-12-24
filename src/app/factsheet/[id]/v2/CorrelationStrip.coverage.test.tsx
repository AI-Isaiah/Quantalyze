/** @vitest-environment jsdom */
/**
 * Phase 308 TRUEPANELS: a correlation says how many days it rests on, and there is none
 * on fewer than ten.
 *
 * Why this matters: on 2026-12-22 a published factsheet printed "+0.87" against gold from
 * FIVE common days, because the price file had ended in May, and nothing on the page said so.
 * An investor reads that as a property of the strategy.
 */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import { MIN_PAIRED_OBSERVATIONS } from "@/lib/factsheet/joint";
import type { DailyPrice, FactsheetPayload } from "@/lib/factsheet/types";

vi.mock("@/hooks/useBreakpoint", () => ({
  useBreakpoint: vi.fn(() => "desktop" as const),
}));

import { FactsheetProvider } from "./factsheet-context";
import { CorrelationsMatrixPanel, CorrelationStripPanel } from "./DistributionPanels";

const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const DATES = Array.from({ length: 40 }, (_, i) => addDays("2025-01-01", i));

/** A strategy with BTC closes on its first `closes` days: `closes - 1` paired days. */
function payloadWithBtc(closes: number, opts: { returnsUnit?: string } = {}): FactsheetPayload {
  const prices: DailyPrice[] = DATES.slice(0, closes).map((date, i) => ({ date, close: 100 + 3 * Math.sin(i) }));
  const p = buildFactsheetPayload(
    {
      id: "s-308",
      name: "Coverage Fixture",
      types: ["quant"],
      markets: ["crypto"],
      computedAt: "2026-12-22T00:00:00Z",
      trustTier: null,
      assetClass: "crypto",
      ingestSource: "csv" as const,
    },
    DATES.map((date, i) => ({ date, value: 0.01 * Math.sin(i * 1.1) })),
    { ...opts, benchmarkPrices: { prices, through: prices.at(-1)?.date ?? null, dropped: [] } },
  );
  if (!p) throw new Error("fixture must build");
  return p;
}

const textOf = (payload: FactsheetPayload, panel: React.ReactElement) => {
  const { container, unmount } = render(
    <FactsheetProvider payload={payload} persist={false}>
      {panel}
    </FactsheetProvider>,
  );
  const texts = [...container.querySelectorAll("svg text, dd")].map((t) => (t.textContent ?? "").replace(/\u00a0/g, " "));
  unmount();
  return texts;
};
const btcRow = (p: FactsheetPayload) => p.correlations.find((r) => r.name === "BTC")!;

describe("the ten-day floor", () => {
  it("nine paired days: no number in the payload, the strip or the matrix, and the strip says nine", () => {
    const p = payloadWithBtc(MIN_PAIRED_OBSERVATIONS);
    expect(btcRow(p)).toEqual({ name: "BTC", rho: NaN, paired: 9, through: DATES[9] });
    const col = p.correlationMatrix.labels.indexOf("BTC");
    expect(p.correlationMatrix.matrix[0][col]).toBeNaN();
    expect(p.correlationMatrix.matrix[col][0]).toBeNaN();

    const strip = textOf(p, <CorrelationStripPanel />);
    expect(strip[strip.indexOf("BTC") + 1]).toBe("—");
    expect(strip).toContain("9 days through Jan 10, 2025");
    expect(textOf(p, <CorrelationsMatrixPanel />)).toContain("—");
  });

  it("ten paired days: the number is back in both", () => {
    const p = payloadWithBtc(MIN_PAIRED_OBSERVATIONS + 1);
    expect(btcRow(p).paired).toBe(10);
    expect(btcRow(p).rho).not.toBeNaN();
    expect(p.correlationMatrix.matrix[0][p.correlationMatrix.labels.indexOf("BTC")]).toBe(btcRow(p).rho);
    expect(textOf(p, <CorrelationStripPanel />)).toContain("10 days through Jan 11, 2025");
  });
});

describe("each row's coverage", () => {
  it("every row names its own days and last price day", () => {
    const p = payloadWithBtc(40);
    const strip = textOf(p, <CorrelationStripPanel />);
    expect(strip.filter((t) => / (days|sessions) through \w{3} \d+, 2025$/.test(t))).toHaveLength(p.correlations.length);
    // 28 weekdays from 1 January to 7 February, less three closed days: 1, 9 (day of mourning) and 20 January.
    expect(strip).toContain("25 sessions through Feb 7, 2025");
    // The strategy ends on Sunday 9 February 2025: weekday markets end on the Friday before.
    expect(p.correlations.map((r) => r.through)).toEqual([
      "2025-02-09",
      "2025-02-09",
      "2025-02-07",
      "2025-02-07",
      "2025-02-07",
    ]);
  });

  it("a benchmark with no price says so", () => {
    expect(textOf(payloadWithBtc(0), <CorrelationStripPanel />)).toContain("no prices");
  });

  it("the BTC row withheld for its unit names no days: none were measured", () => {
    const strip = textOf(payloadWithBtc(40, { returnsUnit: "BTC" }), <CorrelationStripPanel />);
    expect(strip.filter((t) => / (days|sessions) through /.test(t))).toHaveLength(4);
  });
});
