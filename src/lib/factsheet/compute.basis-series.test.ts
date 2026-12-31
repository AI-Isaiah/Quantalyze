import { describe, it, expect } from "vitest";
import { metricsBasisSeries } from "./compute";

/**
 * Phase 169.1 plan 06 (D-33, D-36) — `metricsBasisSeries` is the ONE place the series
 * behind the headline risk statistics (and the rolling Sharpe) is chosen. It mirrors the
 * engine: `stat_returns` under the active basis, the stored rows otherwise.
 */
const RETS = [0.012, -0.004, 0.007, 0, -0.011, 0.003, 0.009, -0.006, 0.002, 0.015, -0.008, 0.004];
const ACTIVE = RETS.filter((r) => r !== 0);

describe("metricsBasisSeries", () => {
  it("on the calendar basis, and with no conventions: rets itself with identity positions", () => {
    for (const c of [undefined, {}, { dayBasis: "calendar" as const }]) {
      const b = metricsBasisSeries(RETS, c);
      expect(b.returns).toBe(RETS);
      expect(b.positions).toEqual(RETS.map((_, i) => i));
    }
  });

  it("on the active basis: the non-zero finite returns, a zero day null", () => {
    const b = metricsBasisSeries(RETS, { dayBasis: "active" });
    expect(b.returns).toEqual(ACTIVE);
    expect(b.positions[3]).toBeNull();
  });
});
