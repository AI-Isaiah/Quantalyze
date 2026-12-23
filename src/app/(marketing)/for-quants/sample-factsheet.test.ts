import { describe, expect, it } from "vitest";
import { SAMPLE_CURVE, SAMPLE_METRICS } from "./sample-factsheet";

/**
 * Phase 314 D-04. The sample printed +158.4% over a curve that ended at +68%, and a 14.2%
 * drawdown the curve never had. The expected values were computed once, outside this repo,
 * from the 30 curve values typed in sample-factsheet.ts (Python `statistics`), so a wrong
 * formula or an edited curve fails here.
 */
describe("the /for-quants sample factsheet", () => {
  it("every printed figure follows from the curve drawn under it", () => {
    expect(SAMPLE_CURVE).toHaveLength(30);
    expect(Object.fromEntries(SAMPLE_METRICS.map((m) => [m.label, m.value]))).toEqual({
      CAGR: "+15.3%",
      Sharpe: "1.27",
      Sortino: "2.42",
      "Max drawdown": "-10.32%",
      Volatility: "11.8%",
      "Cumulative return": "+41.0%",
    });
  });

  it("puts no adjective beside a figure", () => {
    expect(SAMPLE_METRICS.filter((m) => m.qualifier)).toEqual([]);
  });
});
