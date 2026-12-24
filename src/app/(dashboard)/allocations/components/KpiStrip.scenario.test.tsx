import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { KpiStrip } from "./KpiStrip";
import type { KpiStripMetrics } from "./KpiStrip";

/**
 * Phase 170.1 (D-11, UI-SPEC V-2): the element that carries the delta's aria-label and
 * title now holds TWO spans, the signed figure (with the tone class) and the
 * "vs current allocation" suffix (muted, never toned). Tone and figure pins read the first
 * span; the container's own className and textContent also hold the suffix.
 */
const figureOf = (pill: Element): HTMLElement => pill.children[0] as HTMLElement;
const suffixOf = (pill: Element): HTMLElement => pill.children[1] as HTMLElement;

/**
 * Phase 10 / 10-04 — KpiStrip mode="scenario" delta-pill rendering.
 *
 * Spec coverage (per CONTEXT.md D-13 + D-16, UI-SPEC component inventory):
 *   - mode="live" default → identical Phase 09.1 / Phase 07 behavior
 *   - mode="scenario" → primary number is scenarioMetrics value, delta pill
 *     renders below with direction-aware token (text-positive on improvement,
 *     text-negative on regression, text-text-muted under noise floor)
 *   - mode="scenario" + warmingUp=true → delta pills SUPPRESSED (preserves
 *     KpiStrip.warmup.test.tsx Phase 07 D-09 invariants)
 *   - aria contract: each delta pill carries an aria-label with
 *     "improved" / "regressed" / "no change" word
 *   - tooltip on each delta pill contains "Current allocation: " + baseline value
 *   - graceful degradation when scenarioMetrics OR liveMetrics is null
 *
 * Sister suites: KpiStrip.warmup.test.tsx + KpiStrip.test.tsx must continue
 * passing in parallel — this suite ONLY covers the new scenario-mode branch.
 */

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

const LIVE_METRICS: KpiStripMetrics = {
  ...EMPTY_METRICS,
  n: 252,
  twr: 0.15,
  ytd_twr: 0.15,
  cagr: 0.12,
  volatility: 0.22,
  sharpe: 1.2,
  sortino: 1.6,
  max_drawdown: -0.08,
  max_drawdown_12m: -0.08,
  avg_pairwise_correlation: 0.42,
};

const SCENARIO_IMPROVEMENT: KpiStripMetrics = {
  ...EMPTY_METRICS,
  n: 252,
  twr: 0.18,
  ytd_twr: 0.18,
  cagr: 0.14,
  volatility: 0.20,
  sharpe: 1.51, // +0.31 vs live (improvement, up-good)
  sortino: 2.0,
  max_drawdown: -0.04, // +0.04 abs vs live (improvement, down-good)
  max_drawdown_12m: -0.04,
  avg_pairwise_correlation: 0.42,
};

const SCENARIO_REGRESSION: KpiStripMetrics = {
  ...EMPTY_METRICS,
  n: 252,
  twr: 0.13, // -0.02 vs live (regression, up-good)
  ytd_twr: 0.13,
  cagr: 0.10,
  volatility: 0.25,
  sharpe: 1.0,
  sortino: 1.4,
  max_drawdown: -0.10,
  max_drawdown_12m: -0.10,
  avg_pairwise_correlation: 0.42,
};

describe("KpiStrip — mode='scenario' delta pills (D-13 + D-16)", () => {
  it("T1: mode='live' default → identical to existing tests, no delta pills", () => {
    const { container } = render(
      <KpiStrip
        analytics={{ ytd_twr: 0.15, sharpe: 1.2, max_drawdown_12m: -0.08 }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
      />,
    );
    // No aria-labels of shape "{label} delta vs current allocation:"
    const deltaNodes = container.querySelectorAll('[aria-label*="delta vs current allocation:"]');
    expect(deltaNodes.length).toBe(0);
  });

  it("T2: mode='scenario' Sharpe improvement → '1.51' primary + '+0.31' delta pill in text-positive", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    expect(screen.getByText("1.51")).toBeTruthy();
    const sharpeDelta = container.querySelector(
      '[aria-label^="Sharpe delta vs current allocation:"]',
    );
    expect(sharpeDelta).not.toBeNull();
    expect(figureOf(sharpeDelta!).textContent).toBe("+0.31");
    expect(figureOf(sharpeDelta!).className).toMatch(/text-positive/);
  });

  // Phase 64 / PRESENT-01 — RETIRED the WR-02 pair ("AUM cell discloses it is
  // the projected enabled-holdings sum" + "live mode does NOT show the
  // disclosure"). The disclosed cell no longer exists: AUM (a position-space
  // dollar figure) is removed from the scenario strip. In its place, a
  // negative pin proves scenario mode renders no AUM cell and no dollar value.
  // Red pre-implementation — the AUM cell and its "$650K" value currently render.
  it("PRESENT-01: scenario mode renders no AUM cell and no dollar-formatted value", () => {
    render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    expect(screen.queryByText("AUM")).toBeNull();
    // No cell renders the projected-AUM disclosure any more, either.
    expect(
      screen.queryByText("Projected — sum of enabled holdings"),
    ).toBeNull();
    const group = screen.getByRole("group", { name: "Allocation KPIs" });
    const valueDivs = Array.from(
      group.querySelectorAll<HTMLDivElement>("div.font-mono"),
    );
    for (const v of valueDivs) {
      expect(v.textContent ?? "").not.toMatch(/\$/);
    }
  });

  it("T3: mode='scenario' Max DD improvement → '-4.00%' primary + positive delta pill (down-good direction)", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    const maxDdDelta = container.querySelector(
      '[aria-label^="Max DD 12m delta vs current allocation:"]',
    );
    expect(maxDdDelta).not.toBeNull();
    // -0.04 - (-0.08) = +0.04, max_drawdown is down-good so positive delta = improvement
    expect(figureOf(maxDdDelta!).className).toMatch(/text-positive/);
    expect(maxDdDelta!.getAttribute("aria-label") ?? "").toMatch(/improved/);
  });

  it("T4: mode='scenario' YTD TWR regression → text-negative token", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_REGRESSION}
        liveMetrics={LIVE_METRICS}
      />,
    );
    const twrDelta = container.querySelector(
      '[aria-label^="YTD TWR delta vs current allocation:"]',
    );
    expect(twrDelta).not.toBeNull();
    expect(figureOf(twrDelta!).className).toMatch(/text-negative/);
    expect(twrDelta!.getAttribute("aria-label") ?? "").toMatch(/regressed/);
  });

  it("T5: mode='scenario' Sharpe noise floor (|Δ| < 0.01) → text-text-muted neutral token", () => {
    const noiseScenario: KpiStripMetrics = {
      ...LIVE_METRICS,
      sharpe: 1.205, // delta = 0.005 < noise floor 0.01
    };
    const noiseLive: KpiStripMetrics = { ...LIVE_METRICS, sharpe: 1.2 };
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={noiseLive}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={noiseScenario}
        liveMetrics={noiseLive}
      />,
    );
    const sharpeDelta = container.querySelector(
      '[aria-label^="Sharpe delta vs current allocation:"]',
    );
    expect(sharpeDelta).not.toBeNull();
    expect(figureOf(sharpeDelta!).className).toMatch(/text-text-muted/);
    expect(sharpeDelta!.getAttribute("aria-label") ?? "").toMatch(/no change/);
  });

  it("T6: mode='scenario' + warmingUp=true → NO delta pills (preserves Phase 07 D-09 warmup gate)", () => {
    const { container } = render(
      <KpiStrip
        analytics={null}
        metrics={EMPTY_METRICS}
        timeframe="ALL"
        snapshotCount={10}
        allKeysStale={false}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    // No delta pills present
    const deltaNodes = container.querySelectorAll('[aria-label*="delta vs current allocation:"]');
    expect(deltaNodes.length).toBe(0);
    // Warmup helper still renders for null cells (proves the warmup branch wins)
    expect(
      screen.getAllByText("Warming up — need 20 more days of synced data.")
        .length,
    ).toBeGreaterThan(0);
    // Em-dash present (cells collapse to em-dash + warmup helper, NOT scenario primary)
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("T7: mode='scenario' + scenarioMetrics=null → no delta pills, graceful degradation", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={null}
        liveMetrics={LIVE_METRICS}
      />,
    );
    const deltaNodes = container.querySelectorAll('[aria-label*="delta vs current allocation:"]');
    expect(deltaNodes.length).toBe(0);
  });

  it("T7b: mode='scenario' + liveMetrics=null → no delta pills, primary still shows scenario value", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={null}
      />,
    );
    const deltaNodes = container.querySelectorAll('[aria-label*="delta vs current allocation:"]');
    expect(deltaNodes.length).toBe(0);
  });

  it("T8: mode='scenario' Sharpe delta pill has 'Current allocation: 1.20' tooltip via title attribute", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    const sharpeDelta = container.querySelector(
      '[aria-label^="Sharpe delta vs current allocation:"]',
    );
    expect(sharpeDelta).not.toBeNull();
    const title = sharpeDelta!.getAttribute("title") ?? "";
    expect(title).toMatch(/^Current allocation: /);
    expect(title).toMatch(/1\.20/);
  });

  it("T9: aria contract — improvement pill aria-label contains 'improved'", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    const sharpeDelta = container.querySelector(
      '[aria-label^="Sharpe delta vs current allocation:"]',
    );
    expect(sharpeDelta!.getAttribute("aria-label") ?? "").toMatch(/improved/);
  });

  // ---------------------------------------------------------------------------
  // M-0083 — live-mode isolation. T1 asserts "no delta pills" in live mode but
  // never passes scenarioMetrics, so it can't prove the live render is immune
  // to stray scenario props. This case renders mode="live" (default) WHILE
  // passing scenarioMetrics + liveMetrics; the primary number must remain the
  // LIVE value (Sharpe 1.20 from analytics), never the scenario value (1.51).
  // A regression that let scenarioActive leak when mode !== "scenario" would
  // surface here.
  // ---------------------------------------------------------------------------
  it("M-0083: live mode ignores scenarioMetrics — Sharpe primary stays 1.20, never the scenario 1.51", () => {
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        // mode omitted → defaults to "live". Scenario props are deliberately
        // passed to prove they do NOT bleed into the live render.
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    // Live Sharpe (analytics.sharpe = 1.2 → "1.20") is shown.
    expect(screen.getByText("1.20")).toBeTruthy();
    // The scenario Sharpe (1.51) must NOT appear anywhere.
    expect(screen.queryByText("1.51")).toBeNull();
    // And no delta pills render in live mode.
    const deltaNodes = container.querySelectorAll('[aria-label*="delta vs current allocation:"]');
    expect(deltaNodes.length).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // M-0084 — noise-floor coverage beyond Sharpe. T5 only pins the Sharpe
  // noise floor. Max DD and YTD TWR each carry their own KPI_NOISE_FLOOR entry
  // (0.01). A regression that hardcoded the Sharpe threshold for every metric
  // (or dropped a per-metric entry so it fell to the 0.01 default with the
  // wrong direction) would ship green. These cases pin the neutral
  // (text-text-muted / "no change") banding for a sub-floor delta on each.
  // ---------------------------------------------------------------------------
  it("M-0084: Max DD sub-noise-floor delta (|Δ| < 0.01) → text-text-muted 'no change'", () => {
    const noiseLive: KpiStripMetrics = { ...LIVE_METRICS, max_drawdown: -0.08 };
    const noiseScenario: KpiStripMetrics = {
      ...LIVE_METRICS,
      max_drawdown: -0.085, // delta = -0.085 - (-0.08) = -0.005, abs < 0.01
      max_drawdown_12m: -0.085,
    };
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={noiseLive}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={noiseScenario}
        liveMetrics={noiseLive}
      />,
    );
    const maxDdDelta = container.querySelector(
      '[aria-label^="Max DD 12m delta vs current allocation:"]',
    );
    expect(maxDdDelta).not.toBeNull();
    expect(figureOf(maxDdDelta!).className).toMatch(/text-text-muted/);
    expect(maxDdDelta!.getAttribute("aria-label") ?? "").toMatch(/no change/);
  });

  it("M-0084: YTD TWR sub-noise-floor delta (|Δ| < 0.01) → text-text-muted 'no change'", () => {
    const noiseLive: KpiStripMetrics = { ...LIVE_METRICS, twr: 0.15 };
    const noiseScenario: KpiStripMetrics = {
      ...LIVE_METRICS,
      twr: 0.155, // delta = 0.005, abs < 0.01
      ytd_twr: 0.155,
    };
    const { container } = render(
      <KpiStrip
        analytics={{
          ytd_twr: 0.15,
          sharpe: 1.2,
          max_drawdown_12m: -0.08,
          avg_correlation: 0.42,
        }}
        metrics={noiseLive}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={noiseScenario}
        liveMetrics={noiseLive}
      />,
    );
    const twrDelta = container.querySelector('[aria-label^="YTD TWR delta vs current allocation:"]');
    expect(twrDelta).not.toBeNull();
    expect(figureOf(twrDelta!).className).toMatch(/text-text-muted/);
    expect(twrDelta!.getAttribute("aria-label") ?? "").toMatch(/no change/);
  });

  it("T10: scenario mode does NOT regress KpiStrip.warmup.test.tsx Test B (snapshotCount=10 default warm-up)", () => {
    // Reproduce KpiStrip.warmup.test.tsx Test B but with mode='scenario' set
    // to prove the warmup branch wins regardless of mode.
    render(
      <KpiStrip
        analytics={null}
        metrics={EMPTY_METRICS}
        timeframe="ALL"
        snapshotCount={10}
        allKeysStale={false}
        mode="scenario"
        scenarioMetrics={null}
        liveMetrics={null}
      />,
    );
    expect(
      screen.getAllByText("Warming up — need 20 more days of synced data.")
        .length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });
});

// -----------------------------------------------------------------------------
// Phase 170.1 plan 03 (D-11, R-4, UI-SPEC V-2) — every scenario KPI delta names its
// baseline. The founder saw "+0.04" with nothing saying "against what" on PROD
// (2026-09-27). The suffix is a SIBLING span so the tone stays on the figure alone.
// -----------------------------------------------------------------------------
describe("KpiStrip — scenario delta names its baseline (170.1-03)", () => {
  const ANALYTICS = { ytd_twr: 0.15, sharpe: 1.2, max_drawdown_12m: -0.08, avg_correlation: 0.42 };

  function scenarioPill(scenarioMetrics: KpiStripMetrics, label: string) {
    const { container } = render(
      <KpiStrip
        analytics={ANALYTICS}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={scenarioMetrics}
        liveMetrics={LIVE_METRICS}
      />,
    );
    const pill = container.querySelector(`[aria-label^="${label} delta vs current allocation:"]`);
    if (!pill) throw new Error(`no delta line for ${label}`);
    return pill as HTMLElement;
  }

  it("a finite delta renders the toned signed figure and a muted, untoned 'vs current allocation' sibling", () => {
    const pill = scenarioPill(SCENARIO_IMPROVEMENT, "Sharpe");
    expect(pill.children.length).toBe(2);
    expect(figureOf(pill).textContent).toBe("+0.31");
    expect(figureOf(pill).className).toMatch(/text-positive/);
    expect(figureOf(pill).className).toMatch(/whitespace-nowrap/);
    expect(suffixOf(pill).textContent).toBe("vs current allocation");
    expect(suffixOf(pill).className).toMatch(/text-text-muted/);
    expect(suffixOf(pill).className).not.toMatch(/text-positive|text-negative/);
    expect(suffixOf(pill).className).toMatch(/whitespace-nowrap/);
    // The container wraps (flex-wrap) so only the suffix may drop to its own line at 390 px,
    // and it carries no tone of its own.
    expect(pill.className).toMatch(/\bflex\b/);
    expect(pill.className).toMatch(/flex-wrap/);
    expect(pill.className).not.toMatch(/text-positive|text-negative/);
  });

  it("a regression keeps its tone on the figure while the suffix stays muted", () => {
    const pill = scenarioPill(SCENARIO_REGRESSION, "YTD TWR");
    expect(figureOf(pill).className).toMatch(/text-negative/);
    expect(suffixOf(pill).className).toMatch(/text-text-muted/);
    expect(suffixOf(pill).className).not.toMatch(/text-negative/);
  });

  it("an uncomputable delta prints the dash and still carries 'vs current allocation', so no dash is unlabelled", () => {
    const pill = scenarioPill({ ...SCENARIO_IMPROVEMENT, sharpe: null }, "Sharpe");
    expect(figureOf(pill).textContent).toBe("—");
    expect(suffixOf(pill).textContent).toBe("vs current allocation");
    expect(pill.getAttribute("aria-label")).toBe("Sharpe delta vs current allocation: — (not available)");
  });

  it("aria-label reads '{label} delta vs current allocation: {delta} ({sign})' and the title 'Current allocation: {live value}'", () => {
    const pill = scenarioPill(SCENARIO_IMPROVEMENT, "Sharpe");
    expect(pill.getAttribute("aria-label")).toBe("Sharpe delta vs current allocation: +0.31 (improved)");
    expect(pill.getAttribute("title")).toBe("Current allocation: 1.20");
    expect(pill.getAttribute("title")).not.toMatch(/Live/);
  });

  it("warm-up, live mode and a missing baseline render no suffix at all", () => {
    const warm = render(
      <KpiStrip
        analytics={null}
        metrics={EMPTY_METRICS}
        timeframe="ALL"
        snapshotCount={10}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={LIVE_METRICS}
      />,
    );
    expect(warm.container.textContent).not.toContain("vs current allocation");
    warm.unmount();

    const live = render(
      <KpiStrip analytics={ANALYTICS} metrics={LIVE_METRICS} timeframe="ALL" snapshotCount={30} />,
    );
    expect(live.container.textContent).not.toContain("vs current allocation");
    live.unmount();

    const noBaseline = render(
      <KpiStrip
        analytics={ANALYTICS}
        metrics={LIVE_METRICS}
        timeframe="ALL"
        snapshotCount={30}
        mode="scenario"
        scenarioMetrics={SCENARIO_IMPROVEMENT}
        liveMetrics={null}
      />,
    );
    expect(noBaseline.container.textContent).not.toContain("vs current allocation");
  });
});

// 311 (walk problem 4): the cell labelled YTD TWR printed the whole-period return
// (+22.17 % where the factsheet's year-to-date was +14.77 %).
describe("KpiStrip — 311 a cell that names a period never prints another period's figure", () => {
  const daily = [
    { date: "2025-11-18", value: 0.01 },
    { date: "2026-12-22", value: 0.01 },
  ];
  const strip = (over: Partial<KpiStripMetrics>) =>
    render(
      <KpiStrip
        analytics={{}}
        metrics={EMPTY_METRICS}
        mode="scenario"
        liveMetrics={null}
        scenarioMetrics={{
          ...EMPTY_METRICS,
          n: 400,
          twr: 0.2217,
          max_drawdown: -0.2797,
          portfolio_daily_returns: daily,
          ...over,
        }}
      />,
    ).container;

  it("prints the year-to-date and 12-month figures, not the whole-period ones", () => {
    const text = strip({ ytd_twr: 0.1477, max_drawdown_12m: -0.1234 }).textContent ?? "";
    expect(text).toContain("+14.77%");
    expect(text).toContain("-12.34%");
    expect(text).not.toContain("22.17");
    expect(text).not.toContain("27.97");
  });

  it("the drawdown's label and caption state the period it covers", () => {
    const short = strip({
      max_drawdown_12m: -0.03,
      max_drawdown_since: "2026-09-01",
      last_day: "2026-12-21",
    });
    expect(short.textContent).toContain("worst peak-to-trough, Sep\u00a01,\u00a02026 to Dec\u00a021,\u00a02026");
    expect(short.textContent).not.toMatch(/12m|12 months/);
    const full = strip({ max_drawdown_12m: -0.03, last_day: "2026-06-30" }).textContent;
    expect(full).toContain("Max DD 12m");
    expect(full).toContain("worst peak-to-trough in the 12 months to Jun\u00a030,\u00a02026");
  });

  it("without a year-to-date it prints a dash and the reason, never the whole-period return", () => {
    const text = strip({ ytd_twr: null, max_drawdown_12m: null }).textContent ?? "";
    expect(text).not.toContain("22.17");
    expect(text).not.toContain("27.97");
    expect(text).toContain("Not available: the window starts after January 1.");
  });
});
