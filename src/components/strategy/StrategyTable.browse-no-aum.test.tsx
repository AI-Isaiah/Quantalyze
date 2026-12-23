/**
 * Phase 285.1 plan 02 / D-05 (194 D-22 applied at the page layer) — the public /browse mount
 * renders NO AUM anywhere.
 *
 * WHY. After 285.1 the anonymous rows carry no `aum` (anon holds no SELECT on it). Left alone the
 * table would render a column of dashes under "AUM, stated by manager", which reads as "the
 * manager stated none". So `/browse/[slug]` passes `showAum={false}` and the column, its sort
 * option, its advanced filter and the grid card's figure are ABSENT. It is keyed on the MOUNT, not
 * on missing data: the control arm below mounts the default prop over the same rows and must still
 * show every AUM surface. The Cap (max capacity) figure stays on both mounts (D-02).
 *
 * The rows carry a NON-NULL `aum` on purpose: an AUM render would then show a figure, never a
 * dash, so a leak cannot hide behind the em-dash.
 *
 * `categorySlug="browse-no-aum-spec"` is distinct so the jsdom localStorage prefs key cannot
 * collide with another file's (see StrategyTable.visibility.test.tsx).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StrategyTable } from "./StrategyTable";
import type { Strategy, StrategyAnalytics } from "@/lib/types";
import { installFetchMock, restoreFetchMock } from "@/test/helpers/fetch";
import { keyFor } from "@/lib/discovery-prefs";

type StrategyWithAnalytics = Strategy & { analytics: StrategyAnalytics };

const AUM_FIGURE = "$7.7M";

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
    // Phase 197 plan 03 (CLAR-02, D-03): a CURRENT newest return day by default (yesterday, against
    // the real clock, far inside the 7-day line). The published-only table now judges a row by
    // `series_end`, and a fixture without one is "age unknown": it would lose its `#n` and sort
    // after dated rows, which this file's ordinal and order cases are not about. A test that needs
    // a stale or undated row passes `series_end` explicitly (stale-series.test.tsx owns those).
    series_end: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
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

const ROWS = () => [
  makeStrategy({ id: "33333333-0000-4000-8000-000000000001", name: "Alpha Comet", aum: 7_700_000 }),
  makeStrategy({ id: "33333333-0000-4000-8000-000000000002", name: "Beta Nebula", aum: 7_700_000 }),
];

vi.mock("@/components/discovery/SimulateImpactButton", () => ({
  SimulateImpactButton: () => null,
}));

beforeEach(() => {
  installFetchMock();
  try {
    window.localStorage.clear();
  } catch {
    // non-fatal: jsdom may not implement clear in some configurations.
  }
});

afterEach(() => {
  restoreFetchMock();
});

/** The /browse recipe: exactly what `src/app/browse/[slug]/page.tsx` mounts. */
function mountBrowse() {
  return render(
    <StrategyTable
      strategies={ROWS()}
      categorySlug="browse-no-aum-spec"
      basePath="/browse"
      showAum={false}
    />,
  );
}

/** The default recipe: what /discovery/[slug] mounts at the prop level (control arm). */
function mountDefault() {
  return render(
    <StrategyTable strategies={ROWS()} categorySlug="browse-no-aum-spec" basePath="/discovery" />,
  );
}

function headerNames(): string[] {
  return Array.from(document.querySelectorAll("thead th")).map(
    (th) => th.getAttribute("aria-label") ?? "",
  );
}

function sortOptionValues(): string[] {
  const select = screen.getByLabelText("Sort by") as HTMLSelectElement;
  return Array.from(select.options).map((o) => o.value);
}

function openAllFilters() {
  fireEvent.click(screen.getByRole("button", { name: /All filters/ }));
}

function switchToGrid() {
  fireEvent.click(screen.getByLabelText("Grid view"));
}

describe("/browse mount (showAum false): no AUM in any form (D-05)", () => {
  it("the table has no AUM column header and no AUM figure in any row", () => {
    mountBrowse();
    expect(headerNames().filter((n) => /AUM/i.test(n))).toEqual([]);
    expect(document.querySelector("tbody")?.textContent ?? "").not.toContain(AUM_FIGURE);
    // The table still rendered its rows: this is the column that went, not the table.
    expect(screen.getAllByRole("link", { name: "Alpha Comet" }).length).toBeGreaterThan(0);
  });

  it("the row has exactly one cell fewer than the header-aligned default", () => {
    const browse = mountBrowse();
    const browseCells = browse.container.querySelectorAll("tbody tr:first-child td").length;
    const browseHeads = browse.container.querySelectorAll("thead th").length;
    browse.unmount();
    const dflt = mountDefault();
    const dfltCells = dflt.container.querySelectorAll("tbody tr:first-child td").length;
    const dfltHeads = dflt.container.querySelectorAll("thead th").length;
    expect(browseCells).toBe(dfltCells - 1);
    expect(browseHeads).toBe(dfltHeads - 1);
    // Header and row stay aligned: a data cell under a wrong heading would be a worse defect.
    expect(browseCells).toBe(browseHeads);
  });

  it("the Sort by menu has no AUM option", () => {
    mountBrowse();
    expect(sortOptionValues()).not.toContain("aum");
    expect(sortOptionValues()).toContain("sharpe");
  });

  it("the advanced filters have no AUM range input, and keep Max Capacity", () => {
    mountBrowse();
    openAllFilters();
    expect(screen.queryByText("AUM ($)")).toBeNull();
    expect(screen.getByText("Max Capacity ($)")).toBeInTheDocument();
  });

  it("the grid cards show no AUM label or figure, and keep Cap", () => {
    mountBrowse();
    switchToGrid();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Cap");
    expect(text).not.toContain(AUM_FIGURE);
    expect(text).not.toMatch(/\bAUM\b/);
  });
});

describe("default mount (no showAum): every AUM surface still renders (control)", () => {
  it("the table keeps the AUM header and the figure", () => {
    mountDefault();
    expect(headerNames()).toContain("AUM, stated by manager");
    expect(document.querySelector("tbody")?.textContent ?? "").toContain(AUM_FIGURE);
  });

  it("the Sort by menu keeps the AUM option and the filters keep the AUM range input", () => {
    mountDefault();
    expect(sortOptionValues()).toContain("aum");
    openAllFilters();
    expect(screen.getByText("AUM ($)")).toBeInTheDocument();
  });

  it("the grid cards keep the AUM figure", () => {
    mountDefault();
    switchToGrid();
    expect(document.body.textContent ?? "").toContain(AUM_FIGURE);
  });
});

// 297 WR-01: Discovery passes `showAum={false}` for a viewer not admitted to AUM, and unlike /browse
// it has a userId, saved prefs and a Customize drawer. A stored `aum` sort must not survive there.
describe("signed-in mount with showAum false and a stored aum sort (297 WR-01)", () => {
  const SLUG = "browse-no-aum-stored-sort";

  function signedInRows() {
    // No `aum` on any row (the gated lane returns none), so an `aum` sort ties every row and the
    // list would stay in read order. Read order is Low Sharpe, High Sharpe; the default sort
    // (Sharpe, high to low) puts High Sharpe first.
    const low = makeStrategy({ id: "44444444-0000-4000-8000-000000000001", name: "Low Sharpe", aum: null });
    low.analytics = makeAnalytics({ strategy_id: low.id, sharpe: 0.5 });
    const high = makeStrategy({ id: "44444444-0000-4000-8000-000000000002", name: "High Sharpe", aum: null });
    high.analytics = makeAnalytics({ strategy_id: high.id, sharpe: 2.5 });
    return [low, high];
  }

  function mountSignedIn() {
    window.localStorage.setItem(
      keyFor("u-1", SLUG),
      JSON.stringify({ view: "table", sort: { key: "aum", dir: "desc" }, hide_examples: false, version: 1 }),
    );
    return render(
      <StrategyTable strategies={signedInRows()} categorySlug={SLUG} basePath="/discovery" userId="u-1" showAum={false} />,
    );
  }

  it("falls back to the default sort instead of sorting by the hidden AUM column", () => {
    mountSignedIn();
    const select = screen.getByLabelText("Sort by") as HTMLSelectElement;
    expect(select.value).toBe("sharpe");
    const names = Array.from(document.querySelectorAll("tbody tr"))
      .map((tr) => tr.textContent ?? "")
      .filter((t) => /Sharpe/.test(t))
      .map((t) => (t.includes("High Sharpe") ? "High" : "Low"));
    expect(names).toEqual(["High", "Low"]);
  });

  it("the Customize drawer opens on a sort the menu offers, and offers no AUM", () => {
    mountSignedIn();
    fireEvent.click(screen.getByRole("button", { name: /Customize/ }));
    const drawerSort = screen.getByLabelText("Default sort key") as HTMLSelectElement;
    expect(drawerSort.value).toBe("sharpe");
    expect(Array.from(drawerSort.options).map((o) => o.value)).not.toContain("aum");
  });
});
