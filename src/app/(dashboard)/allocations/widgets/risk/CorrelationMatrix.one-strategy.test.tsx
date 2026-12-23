import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { pearson } from "@/lib/return-stats";
import { CorrelationMatrix } from "./CorrelationMatrix";
import type { TimeframeKey } from "../../lib/types";

// ---------------------------------------------------------------------------
// Phase 293 FQ-2 - an allocation with one strategy has no pair to correlate.
//
// Why this matters: a lone 1.00 with no words reads as a broken matrix. The
// caption says when correlations appear, and the number of days it gives has to
// be the one `pearson` enforces, or it promises a figure the matrix then dashes.
// ---------------------------------------------------------------------------

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

afterEach(cleanup);

const base = { timeframe: "1YTD" as TimeframeKey, width: 0, height: 0 };

const strategy = (id: string, seed: number) => ({
  strategy_id: id,
  alias: `Binance — ${id}`,
  strategy: {
    strategy_analytics: {
      daily_returns: Array.from({ length: 12 }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, "0")}`,
        value: Math.sin(i * seed) / 50,
      })),
    },
  },
});

const draw = (strategies: ReturnType<typeof strategy>[]) =>
  render(<CorrelationMatrix data={{ strategies }} {...base} />).container;

const caption = () => screen.queryByText(/^Correlations appear once/);

describe("CorrelationMatrix - one strategy (FQ-2)", () => {
  it("draws the 1x1 matrix: its label on both axes and the diagonal 1.00", () => {
    draw([strategy("Main", 1)]);
    expect(screen.getAllByText("Binance — Main")).toHaveLength(2);
    expect(screen.getAllByTestId("corr-cell").map((c) => c.textContent)).toEqual(["1.00"]);
  });

  it("the caption under it gives the overlap that pearson enforces", () => {
    draw([strategy("Main", 1)]);
    const floor = Number(caption()?.textContent?.match(/at least (\d+) overlapping/)?.[1]);
    const a = Array.from({ length: floor }, (_, i) => i);
    expect(pearson(a, a)).toBeCloseTo(1, 10);
    expect(pearson(a.slice(1), a.slice(1))).toBeNull();
  });

  it("the caption reads as the spec words it, inside the widget", () => {
    draw([strategy("Main", 1)]);
    expect(caption()?.textContent).toBe(
      "Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.",
    );
    expect(screen.getByTestId("correlation-matrix").contains(caption())).toBe(true);
  });

  it("two strategies: no caption", () => {
    draw([strategy("Main", 1), strategy("Hedge", 2)]);
    expect(screen.getAllByTestId("corr-cell")).toHaveLength(4);
    expect(caption()).toBeNull();
  });

  it("a second strategy that has no returns yet: no caption, because the allocation already holds two", () => {
    render(
      <CorrelationMatrix
        data={{
          strategies: [strategy("Main", 1)],
          decompositionExcluded: { noReturns: ["Binance — Hedge"] },
        }}
        {...base}
      />,
    );
    expect(screen.getAllByTestId("corr-cell")).toHaveLength(1);
    expect(caption()).toBeNull();
  });

  it("no strategy: the shipped empty line, and no caption", () => {
    expect(draw([]).textContent).toBe("No correlation data available");
  });
});
