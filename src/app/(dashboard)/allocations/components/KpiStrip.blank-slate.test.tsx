import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { KpiStrip } from "./KpiStrip";
import type { KpiStripMetrics } from "./KpiStrip";

/**
 * Phase 282 COPY-01 — a Scenario that holds no strategy says so in every blend
 * tile, in place of a live-book figure, a warm-up countdown or a tone.
 *
 * The composer computes the predicate (engineSet.strategies.length === 0) and
 * hands it down as `blankSlate`; KpiStrip never re-derives it. The warm-up gate
 * reads the LIVE book's drawn days, so the day count cannot be the trigger.
 */

const BLANK_SLATE_COPY = "Add strategies to the scenario first.";
const WARMUP_COPY_20 = "Warming up — need 20 more days of synced data.";
const STALE_COPY = "Last sync stale — awaiting next update";
const AVG_RHO_PENDING = "Requires per-holding correlation data (pending)";

const EMPTY_METRICS: KpiStripMetrics = {
  n: 0,
  twr: null,
  ytd_twr: null,
  cagr: null,
  volatility: null,
  sharpe: null,
  sortino: null,
  max_drawdown: null,
  max_drawdown_12m: null,
  max_dd_days: null,
  correlation_matrix: null,
  avg_pairwise_correlation: null,
  equity_curve: [],
  effective_start: null,
  effective_end: null,
};

// A live book that has figures of its own: none of them may read as the scenario's.
const LIVE_METRICS: KpiStripMetrics = {
  ...EMPTY_METRICS,
  n: 120,
  twr: 0.18,
  ytd_twr: 0.18,
  sharpe: 1.5,
  max_drawdown: -0.12,
  max_drawdown_12m: -0.12,
  avg_pairwise_correlation: 0.4,
};

// The blend the engine returns for an empty set can still carry numbers if a caller
// feeds it some; the strip must not print them while `blankSlate` is set.
const SCENARIO_METRICS: KpiStripMetrics = {
  ...EMPTY_METRICS,
  n: 120,
  twr: 0.5,
  ytd_twr: 0.5,
  sharpe: 3.2,
  max_drawdown: -0.3,
  max_drawdown_12m: -0.3,
  avg_pairwise_correlation: 0.9,
};

describe("KpiStrip — blank-slate Scenario (COPY-01)", () => {
  it("blank slate: all four tiles read — with the add-strategies sub-line, no delta pill, no warm-up", () => {
    const { container } = render(
      <KpiStrip
        analytics={{}}
        metrics={LIVE_METRICS}
        mode="scenario"
        blankSlate
        scenarioMetrics={SCENARIO_METRICS}
        liveMetrics={LIVE_METRICS}
        snapshotCount={10}
      />,
    );
    expect(screen.getAllByText(BLANK_SLATE_COPY)).toHaveLength(4);
    expect(screen.getAllByText("—")).toHaveLength(4);
    expect(screen.queryByText(/Warming up/)).toBeNull();
    expect(screen.queryByText(/vs current allocation/)).toBeNull();
    // No live-book or scenario figure leaks into the tiles.
    for (const figure of ["18.00%", "+18.0%", "50.00%", "1.50", "3.20", "-12.00%", "0.40", "0.90"]) {
      expect(container.textContent).not.toContain(figure);
    }
  });

  it("blank slate outranks stale: every cell carries the blank-slate line, not the stale line", () => {
    render(
      <KpiStrip
        analytics={{}}
        metrics={EMPTY_METRICS}
        mode="scenario"
        blankSlate
        scenarioMetrics={EMPTY_METRICS}
        liveMetrics={LIVE_METRICS}
        allKeysStale
      />,
    );
    expect(screen.getAllByText(BLANK_SLATE_COPY)).toHaveLength(4);
    expect(screen.queryByText(STALE_COPY)).toBeNull();
  });

  it("blank slate outranks warm-up and the Avg |ρ| pending line", () => {
    render(
      <KpiStrip
        analytics={{}}
        metrics={EMPTY_METRICS}
        mode="scenario"
        blankSlate
        scenarioMetrics={EMPTY_METRICS}
        liveMetrics={EMPTY_METRICS}
        snapshotCount={10}
      />,
    );
    expect(screen.getAllByText(BLANK_SLATE_COPY)).toHaveLength(4);
    expect(screen.queryByText(/Warming up/)).toBeNull();
    expect(screen.queryByText(AVG_RHO_PENDING)).toBeNull();
  });

  it("strategies but under 30 days keeps the warm-up line: the day count alone never makes a blank slate", () => {
    render(
      <KpiStrip
        analytics={{}}
        metrics={EMPTY_METRICS}
        mode="scenario"
        blankSlate={false}
        scenarioMetrics={EMPTY_METRICS}
        liveMetrics={EMPTY_METRICS}
        snapshotCount={10}
      />,
    );
    expect(screen.getAllByText(WARMUP_COPY_20).length).toBeGreaterThan(0);
    expect(screen.queryByText(BLANK_SLATE_COPY)).toBeNull();
  });

  it("live mode ignores blankSlate: the render is the one the same props without it give", () => {
    const withFlag = render(
      <KpiStrip analytics={{}} metrics={LIVE_METRICS} blankSlate snapshotCount={60} />,
    );
    const flagged = withFlag.container.innerHTML;
    withFlag.unmount();
    const without = render(
      <KpiStrip analytics={{}} metrics={LIVE_METRICS} snapshotCount={60} />,
    );
    expect(flagged).toBe(without.container.innerHTML);
    expect(screen.queryByText(BLANK_SLATE_COPY)).toBeNull();
  });

  it("no tone on a blank slate: no value carries the positive or negative class", () => {
    const { container } = render(
      <KpiStrip
        analytics={{}}
        metrics={{ ...LIVE_METRICS, max_drawdown: -0.4 }}
        mode="scenario"
        blankSlate
        scenarioMetrics={{ ...SCENARIO_METRICS, sharpe: 9.9 }}
        liveMetrics={{ ...LIVE_METRICS, max_drawdown: -0.4 }}
        snapshotCount={60}
      />,
    );
    expect(container.querySelector(".text-positive")).toBeNull();
    expect(container.querySelector(".text-negative")).toBeNull();
  });
});
