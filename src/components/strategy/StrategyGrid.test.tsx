/**
 * Phase 13 / Plan 13-04 / DISCO-04 — StrategyGrid sparkline color rule.
 *
 * Card-view counterpart to the StrategyTable.test.tsx DISCO-04 block.
 * Asserts the sparkline_returns Sparkline at StrategyGrid.tsx:109-114 picks
 * its color via the sparklineColor helper (final-value-sign rule). The
 * card view has no drawdown sparkline, so this file only covers the three
 * branches (final > 0, final < 0, final === 0).
 */

import { describe, it, expect } from "vitest";
import { render, fireEvent, within, screen } from "@testing-library/react";
import { StrategyGrid } from "./StrategyGrid";
import { DISCOVERY_COLUMNS } from "./discovery-columns";
import type { Strategy, StrategyAnalytics } from "@/lib/types";

type StrategyWithAnalytics = Strategy & { analytics: StrategyAnalytics };

const STRATEGY_ID = "22222222-0000-4000-8000-000000000001";

function makeAnalytics(
  overrides?: Partial<StrategyAnalytics>,
): StrategyAnalytics {
  return {
    id: "an-1",
    strategy_id: "s-1",
    computed_at: "2026-01-01T00:00:00Z",
    computing_started_at: null,
    computation_status: "complete",
    computation_error: null,
    benchmark: null,
    cumulative_return: 0.42,
    cagr: 0.18,
    volatility: 0.22,
    sharpe: 1.5,
    sortino: 1.9,
    calmar: 1.1,
    max_drawdown: -0.12,
    max_drawdown_duration_days: 30,
    six_month_return: 0.21,
    sparkline_returns: [0, 1, 2, 3, 4],
    sparkline_drawdown: [0, -0.1, -0.2, -0.05, 0],
    metrics_json: null,
    returns_series: null,
    drawdown_series: null,
    monthly_returns: null,
    daily_returns: null,
    rolling_metrics: null,
    return_quantiles: null,
    trade_metrics: null,
    volume_metrics: null,
    exposure_metrics: null,
    data_quality_flags: null,
    trades_fetched_at: null,
    ...overrides,
  };
}

function makeStrategy(
  overrides: Partial<Strategy> & { id: string; name: string },
): StrategyWithAnalytics {
  return {
    user_id: "u-1",
    category_id: "cat-1",
    api_key_id: null,
    description: null,
    strategy_types: ["Long-Only"],
    subtypes: ["Trend Following"],
    markets: ["Spot"],
    supported_exchanges: ["Binance"],
    leverage_range: null,
    avg_daily_turnover: null,
    aum: 1_000_000,
    max_capacity: 10_000_000,
    start_date: "2024-01-01",
    status: "published",
    is_example: false,
    benchmark: "BTC",
    created_at: "2024-01-01T00:00:00Z",
    ...overrides,
    analytics: makeAnalytics({ strategy_id: overrides.id }),
  };
}

function getCardSparklineStroke(): string | null {
  // The card's sparkline is the only stroked <path> in the card body.
  const path = document.querySelector("path[stroke]");
  return path?.getAttribute("stroke") ?? null;
}

describe("StrategyGrid — DISCO-04 sparkline color rule on grid card", () => {
  it("renders the card sparkline with var(--color-accent) when final > 0", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" });
    fixture.analytics.sparkline_returns = [0, 0.05, 0.1];
    render(<StrategyGrid strategies={[fixture]} />);
    expect(getCardSparklineStroke()).toBe("var(--color-accent)");
  });

  it("renders the card sparkline with var(--color-negative) when final < 0", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" });
    fixture.analytics.sparkline_returns = [0, -0.02, -0.05];
    render(<StrategyGrid strategies={[fixture]} />);
    expect(getCardSparklineStroke()).toBe("var(--color-negative)");
  });

  it("renders the card sparkline with var(--color-chart-benchmark) when final === 0", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" });
    fixture.analytics.sparkline_returns = [0.01, -0.01, 0];
    render(<StrategyGrid strategies={[fixture]} />);
    expect(getCardSparklineStroke()).toBe("var(--color-chart-benchmark)");
  });
});

describe("StrategyGrid — TYPE-02 tile-name truncation recovery", () => {
  it("recovers the full strategy name via title= on the truncated tile heading (real name, never a fabricated placeholder)", () => {
    const longName = "A Very Long Strategy Name That Truncates On The Tile";
    const fixture = makeStrategy({ id: STRATEGY_ID, name: longName });
    render(<StrategyGrid strategies={[fixture]} />);
    // The tile heading stays single-line (`truncate min-w-0`); title= recovers
    // the full real name on hover / for assistive tech — never a fabricated
    // stand-in (no-invented-data / STATE-02). Mirrors CompareTable.test.tsx
    // Test 3 for the sibling table surface.
    const h3 = document.querySelector("h3");
    expect(h3).not.toBeNull();
    expect(h3!.getAttribute("title")).toBe(longName);
    expect(h3!.className).toContain("truncate");
    expect(h3!.textContent).toContain(longName);
  });
});

describe("StrategyGrid - Verified badge follows the public trust signal (Phase 170.6.1.1, census G)", () => {
  /**
   * `getStrategiesByCategory` stops returning `api_key_id` once anon cannot
   * read it, so a public row has the key ABSENT (not null). The badge must
   * come from `trust_tier`, which `get_published_trust_signals` supplies.
   */
  function publicRow(trustTier: Strategy["trust_tier"]): StrategyWithAnalytics {
    const row = makeStrategy({
      id: STRATEGY_ID,
      name: "Alpha Card",
      trust_tier: trustTier,
    }) as Partial<StrategyWithAnalytics>;
    delete row.api_key_id;
    return row as StrategyWithAnalytics;
  }

  it("says API verified for trust_tier api_verified with api_key_id absent", () => {
    const row = publicRow("api_verified");
    expect("api_key_id" in row).toBe(false);
    const { container } = render(
      <StrategyGrid strategies={[row]} />,
    );
    expect(container.textContent).toContain("API verified");
  });

  it("says the source is unavailable for a row with api_key_id set and no trust tier (the key is not a trust claim)", () => {
    const row = makeStrategy({
      id: STRATEGY_ID,
      name: "Alpha Card",
      api_key_id: "key-1",
    });
    const { container } = render(
      <StrategyGrid strategies={[row]} />,
    );
    expect(container.textContent).not.toMatch(/verified/i);
    expect(container.textContent).toContain("Source unavailable");
  });

  it("says Composite for a record joined from several keys, and claims no verification", () => {
    const row = publicRow(null);
    const { container } = render(
      <StrategyGrid strategies={[{ ...row, analytics: { ...row.analytics, is_composite: true } }]} />,
    );
    expect(container.textContent).toContain("Composite");
    expect(container.textContent).not.toMatch(/Source unavailable|verified/i);
  });
});

describe("StrategyGrid - a stated small-balance day covers the card's series (Phase 302)", () => {
  const dayAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

  it("the badge and the chip read the last covered day, not the last return row", () => {
    const row = makeStrategy({ id: STRATEGY_ID, name: "Small Balance" });
    row.analytics.trades_fetched_at = new Date().toISOString();
    row.analytics.series_end = dayAgo(30);
    const { container, rerender } = render(<StrategyGrid strategies={[row]} />);
    expect(container.textContent).toContain("Track record ends 30d ago");
    row.analytics.covered_through = dayAgo(1);
    rerender(<StrategyGrid strategies={[{ ...row }]} />);
    expect(container.textContent).not.toMatch(/(Track record|Data) ends/);
    row.analytics.covered_through = dayAgo(9);
    rerender(
      <StrategyGrid
        strategies={[{ ...row }]}
        seriesVerdicts={new Map([[STRATEGY_ID, { verdict: "stale", ageDays: 9, thresholdDays: 7 }]])}
      />,
    );
    expect(container.textContent).toContain("Data ends 9d ago");
    expect(container.textContent).not.toContain("Track record ends");
    const day = new Date(`${dayAgo(9)}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
    });
    // The product's date helper joins its parts with no-break spaces.
    expect(container.textContent?.replace(/\u00a0/g, " ")).toContain(`Data from ${day}`);
  });
});

describe("StrategyGrid - the card names the key's venue (Phase 170.6.1 DISCOVERYPHONE, SC-2, D-05, O-2)", () => {
  /**
   * The grid is the Discovery table's other view mode (D-06), fed by the same
   * `getStrategiesByCategory` rows, so the same defect lives here: a card read
   * "Bybit" from `supported_exchanges` while its connected key sits on OKX.
   * A recent `trades_fetched_at` lets the badge render its `current` state.
   */
  function venueCard(
    exchanges: string[],
    tradeVenues?: readonly string[],
    tradeVenuesUnavailable?: boolean,
  ): StrategyWithAnalytics & {
    tradeVenues?: readonly string[];
    tradeVenuesUnavailable?: boolean;
  } {
    const row = makeStrategy({
      id: STRATEGY_ID,
      name: "Venue Card",
      supported_exchanges: exchanges,
    });
    row.analytics.trades_fetched_at = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    return { ...row, tradeVenues, tradeVenuesUnavailable };
  }

  function badgeOf(container: HTMLElement): HTMLElement {
    const badge = container.querySelector<HTMLElement>("span[title*='rades']");
    if (!badge) throw new Error("no SyncBadge on the card");
    return badge;
  }

  it("a card listed as Bybit whose key is on OKX reads OKX and says it is listed as Bybit", () => {
    const { container } = render(
      <StrategyGrid strategies={[venueCard(["bybit"], ["okx"])]} />,
    );
    const badge = badgeOf(container);
    expect(badge.querySelector("span.font-medium")?.textContent).toBe("OKX");
    expect(badge.getAttribute("title")).toContain("Listed as Bybit; trades come from OKX");
  });

  it("a card with no venues keeps its listed exchange and makes no mismatch claim", () => {
    const { container } = render(
      <StrategyGrid strategies={[venueCard(["bybit"])]} />,
    );
    const badge = badgeOf(container);
    expect(badge.querySelector("span.font-medium")?.textContent).toBe("Bybit");
    expect(badge.querySelector("[data-venue-unavailable]")).toBeNull();
    expect(badge.getAttribute("title")).not.toContain("Listed as");
  });

  it("a card marked tradeVenuesUnavailable shows a muted 'Venue unavailable', never its listed Bybit, and no venue claim (D-10, review WR-01)", () => {
    const { container } = render(
      <StrategyGrid
        strategies={[venueCard(["bybit"], undefined, true)]}
      />,
    );
    const badge = badgeOf(container);
    const placeholder = badge.querySelector("[data-venue-unavailable]");
    expect(placeholder?.firstChild?.textContent).toBe("Venue unavailable");
    expect(badge.textContent?.split("Venue unavailable").length).toBe(2);
    // The placeholder is not the real label's font-medium span.
    expect(badge.querySelector("span.font-medium")).toBeNull();
    expect(badge.textContent).not.toContain("Bybit");
    const title = badge.getAttribute("title") ?? "";
    expect(title).toContain("Trades last fetched");
    expect(title).not.toContain("from the exchange");
    expect(title).not.toContain("Bybit");
    expect(title).not.toContain("Listed as");
  });

  it("a listed deribit, with no venues, renders Deribit (O-2: display names, not the raw code)", () => {
    const { container } = render(
      <StrategyGrid strategies={[venueCard(["deribit"])]} />,
    );
    expect(badgeOf(container).querySelector("span.font-medium")?.textContent).toBe("Deribit");
  });
});

describe("StrategyGrid - footer labels read the table's column map (Phase 197 D-05, U-07)", () => {
  // WHY: the grid is the same list's other view. If its footer said "Return" while the table
  // said "Return, full record, not annualized", an allocator switching views would read two
  // different claims about one figure. Both read DISCOVERY_COLUMNS, and the literal strings are
  // pinned here so a changed map entry fails by name instead of silently moving both views.
  it("labels the two footer figures with their period, and ann. only on the annualized one", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" });
    const { container } = render(<StrategyGrid strategies={[fixture]} />);
    const labels = Array.from(container.querySelectorAll("span.text-text-muted")).map((n) => n.textContent ?? "");
    expect(labels).toContain("Return \u00b7 full record ");
    expect(labels).toContain("CAGR \u00b7 full record \u00b7 ann. ");
  });

  it("builds those labels from the map entries, not from a second copy", () => {
    const ret = DISCOVERY_COLUMNS.find((c) => c.key === "cumulative_return")!;
    const cagr = DISCOVERY_COLUMNS.find((c) => c.key === "cagr")!;
    const fixture = makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" });
    const { container } = render(<StrategyGrid strategies={[fixture]} />);
    const text = container.textContent ?? "";
    expect(text).toContain(`${ret.label} \u00b7 ${ret.period}`);
    expect(ret.annualized).toBe(false);
    expect(text).toContain(`${cagr.label} \u00b7 ${cagr.period} \u00b7 ann.`);
    expect(cagr.annualized).toBe(true);
  });

  it("stacks the two footer items at 375px", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" });
    const { container } = render(<StrategyGrid strategies={[fixture]} />);
    const footer = container.querySelector("div.border-t.border-border.pt-2\\.5");
    expect(footer?.className).toContain("max-[375px]:flex-col");
  });
});

// Phase 201 plan 16 (D-01, D-19): the card's AUM label sits INSIDE the card's factsheet link. A Form A
// `Term` is a tab stop, and a focusable inside a link is the nesting UI-SPEC Interaction contract 1
// forbids. So the label shows the registry definition on hover through a Tooltip and adds no tab stop.
// The definition is typed by hand: a registry edit must change it here too.
describe("StrategyGrid - the AUM label opens its definition without nesting a tab stop in the card link", () => {
  it("hover or focus shows the registry's discovery AUM definition", async () => {
    render(<StrategyGrid strategies={[makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" })]} />);
    fireEvent.focus(screen.getByText("AUM"));
    const tip = await within(document.body).findByRole("tooltip");
    expect(tip.textContent).toBe(
      "Assets under management as the manager states it. It is not measured from the exchange.",
    );
  });

  it("adds no [data-term] and no tab stop inside the card's link", () => {
    const { container } = render(
      <StrategyGrid strategies={[makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" })]} />,
    );
    const link = container.querySelector("a")!;
    expect(link.querySelector("[data-term]")).toBeNull();
    expect(link.querySelector('[tabindex="0"]')).toBeNull();
    // Non-vacuity: the label is there, inside that link.
    expect(within(link).getByText("AUM")).toBeTruthy();
  });
});

// Phase 238 / NEVERCOMPUTED (FACT-03, UI-SPEC Test Contract 9, D7) — the card's HealthScore pill
// folds `computed_at` into a freshness component. A never-computed row has no compute time, so
// that component must score 0 (the same as an unreadable date), never fresh and never even the
// 25 an ancient compute earns. The pill reads out its score in its own title.
describe("StrategyGrid - NEVERCOMPUTED: a never-computed card never scores fresh on its health pill", () => {
  function healthOf(computedAt: string | null): number {
    const fixture = makeStrategy({ id: STRATEGY_ID, name: "Alpha Card" });
    fixture.analytics.computed_at = computedAt;
    const { container, unmount } = render(<StrategyGrid strategies={[fixture]} />);
    const pill = container.querySelector("[title^='Health score:']");
    if (!pill) throw new Error("no HealthScore pill on the card");
    const score = Number(/Health score: (\d+)\/100/.exec(pill.getAttribute("title") ?? "")?.[1]);
    unmount();
    expect(Number.isFinite(score)).toBe(true);
    return score;
  }

  it("scores a null computed_at below a fresh compute AND below a 400-day-old one", () => {
    const never = healthOf(null);
    const fresh = healthOf(new Date(Date.now() - 60 * 60 * 1000).toISOString());
    const ancient = healthOf(new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString());
    // Non-vacuity: the two dated rows differ, so the freshness component is live on this card.
    expect(fresh).toBeGreaterThan(ancient);
    // Never-computed is the worst freshness, not "fresh" and not "old but real".
    expect(never).toBeLessThan(ancient);
    expect(never).toBeLessThan(fresh);
  });
});
