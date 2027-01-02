/**
 * Phase 13 / Plan 13-01 / DISCO-01 — StrategyTable Watchlist extension.
 *
 * These tests pin the new Watchlist surface added in Task 3 (the leading
 * star column, the WatchlistTabs scope switch, the EmptyWatchlist gate,
 * and the back-compat behaviour for non-Discovery callers like /browse).
 *
 * The tests are deliberately structural — they assert the right element
 * is in the DOM with the right ARIA contract — rather than re-running
 * the optimistic-fetch flow already covered by StarToggle.test.tsx. The
 * StarToggle child fires fetch on click; we mock it here so the toggle
 * state under test is just StrategyTable's own watchedSet mutation.
 *
 * Plan reference: 13-01-PLAN.md Step 3c (Watchlist surface cases). The
 * suite has since grown to cover Save-preferences re-render (view-mode +
 * hide-examples) and the DISCO-04 sparkline color rule branches; each
 * test names its own anchor.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrategyTable } from "./StrategyTable";
import { EMPTY_ADVANCED_FILTERS, StrategyFilters } from "./StrategyFilters";
import type { Strategy, StrategyAnalytics } from "@/lib/types";
import { installFetchMock, restoreFetchMock } from "@/test/helpers/fetch";

type StrategyWithAnalytics = Strategy & { analytics: StrategyAnalytics };

// --- Fixtures ------------------------------------------------------------

const STRATEGY_ID_A = "11111111-0000-4000-8000-000000000001";
const STRATEGY_ID_B = "11111111-0000-4000-8000-000000000002";
const STRATEGY_ID_C = "11111111-0000-4000-8000-000000000003";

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

const STRATEGIES: StrategyWithAnalytics[] = [
  makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" }),
  makeStrategy({ id: STRATEGY_ID_B, name: "Beta Voyager" }),
  makeStrategy({ id: STRATEGY_ID_C, name: "Gamma Pioneer" }),
];

// --- Module mocks --------------------------------------------------------

// SimulateImpactButton is a leaf with no relevant behaviour for these
// tests but pulls in client-only modules; stub it to keep this suite
// fast and focused on Watchlist surfaces.
vi.mock("@/components/discovery/SimulateImpactButton", () => ({
  SimulateImpactButton: () => null,
}));

// StarToggle's fetch path is exercised exhaustively in StarToggle.test.tsx.
// Stub global fetch via installFetchMock so any internal call here is a
// no-op resolved promise (audit H-0404 + M-0470: typed surface + automatic
// restore replaces the legacy `@ts-expect-error` globalThis.fetch mutation
// that had no afterEach unstub). None of the watchedSet tests assert
// on the mock — they assert on rendered DOM state — so we don't need to
// hold the reference.
beforeEach(() => {
  installFetchMock();
  // CI flake root cause (HANDOVER-CI-FLAKES-2026-05-20 mode B): the
  // "Flip the view radio/toggle to grid" test at line ~340 persists
  // `discovery_view_preferences:u-1:crypto-sma` = `{view:"grid",...}`
  // to the SHARED jsdom localStorage. The DISCO-04 sparkline tests
  // below re-use `userId="u-1"`, `slug="crypto-sma"` — when the file's
  // tests run in CI shard ordering that puts the grid test BEFORE the
  // sparkline test, the userId-mode sparkline render hydrates into the
  // grid view (no <table>, no sparkline cells), the data-testid lookup
  // returns null, and the stroke assertion fails. Local runs were
  // green because the file finished cleanly and vitest tore down jsdom
  // before any next file could observe the leak. Fix: clear shared
  // localStorage between tests so prefs persistence can't carry across.
  try {
    window.localStorage.clear();
  } catch {
    // jsdom may not implement clear in some configurations; non-fatal.
  }
});
afterEach(() => {
  restoreFetchMock();
});

// --- Tests ---------------------------------------------------------------

describe("StrategyTable — Watchlist extension (DISCO-01)", () => {
  it("Case 1: renders WatchlistTabs when userId is provided", () => {
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    const tablist = screen.getByRole("tablist", {
      name: "Strategy list scope",
    });
    expect(tablist).toBeDefined();
    expect(
      within(tablist).getByRole("tab", { name: /^All$/ }),
    ).toBeDefined();
    expect(
      within(tablist).getByRole("tab", { name: /My watchlist/ }),
    ).toBeDefined();
  });

  it("Case 2: does NOT render WatchlistTabs when userId is undefined (back-compat)", () => {
    render(
      <StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />,
    );
    expect(screen.queryByRole("tablist", { name: "Strategy list scope" })).toBeNull();
  });

  it("Case 3: renders the leading star column when userId is provided", () => {
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    // Three rows × one star button per row.
    const stars = screen.getAllByRole("button", {
      name: /to watchlist|from watchlist/,
    });
    expect(stars).toHaveLength(STRATEGIES.length);
  });

  it("Case 4: does NOT render the leading star column when userId is undefined", () => {
    render(
      <StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />,
    );
    expect(
      screen.queryAllByRole("button", { name: /to watchlist|from watchlist/ }),
    ).toHaveLength(0);
  });

  // 50-05 port note: WatchlistTabs now routes through the Radix-backed Tabs
  // primitive, whose Trigger activates on the real pointer sequence
  // `@testing-library/user-event` dispatches (bare `fireEvent.click` does not flip
  // the controlled scope). The scope-switch clicks below therefore use
  // `await user.click(...)`; the test INTENT (switching to My watchlist filters
  // the table) is unchanged.
  it("Case 5: scope='watchlist' with empty initialWatchedSet renders <EmptyWatchlist> and no table", async () => {
    const user = userEvent.setup();
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    // Switch to My watchlist scope.
    await user.click(screen.getByRole("tab", { name: /My watchlist/ }));

    // EmptyWatchlist heading + body are now visible and the table itself
    // is not rendered.
    expect(screen.getByText("Your watchlist is empty")).toBeDefined();
    expect(
      screen.getByText(/Use the star on a strategy in the All tab to add it to your watchlist\./),
    ).toBeDefined();
    // The table contains the strategy name link cells; once empty-watchlist
    // takes over, those links are gone.
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    expect(screen.queryByRole("link", { name: "Alpha Stellar" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Beta Voyager" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Gamma Pioneer" })).toBeNull();
  });

  it("Case 6: scope='watchlist' with initialWatchedSet of 2 strategies renders only those 2", async () => {
    const user = userEvent.setup();
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set([STRATEGY_ID_A, STRATEGY_ID_B])}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /My watchlist/ }));

    // Table is still rendered (watchedSet is non-empty); only the two
    // starred strategies appear.
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    expect(screen.getByRole("link", { name: "Alpha Stellar" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Beta Voyager" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Gamma Pioneer" })).toBeNull();
    // EmptyWatchlist is NOT rendered when the set is non-empty.
    expect(screen.queryByText("Your watchlist is empty")).toBeNull();
  });

  it("Case 7: clicking a star updates watchedSet and increments the count badge", () => {
    // C-0140: assert intent (count badge with the right number), not
    // Tailwind class names. The legacy `.bg-accent.text-white` selector
    // would silently break on a theme refactor — and the inverse (badge
    // gone but classes remain on a dead element) would silently pass.
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );

    // Initially the My watchlist tab carries no badge — WatchlistTabs
    // hides the count span when count === 0.
    expect(screen.queryByTestId("watchlist-count-badge")).toBeNull();

    // Click the first row's star button. The optimistic flip mutates
    // watchedSet.size from 0 → 1 synchronously; the network PUT is
    // a no-op via the installFetchMock helper.
    const firstStar = screen.getAllByRole("button", {
      name: /Add .* to watchlist/,
    })[0];
    fireEvent.click(firstStar);

    // After the click the badge renders inside the My watchlist tab
    // with textContent === "1". Anchoring on data-testid pins the
    // behavioural contract (badge visible AND scoped to the tab) without
    // coupling to any utility-class names.
    const watchTabAfter = screen.getByRole("tab", { name: /My watchlist/ });
    const badge = within(watchTabAfter).getByTestId("watchlist-count-badge");
    expect(badge.textContent).toBe("1");
  });

  // 311 D-15: the badge counted the stored watched ids, so it still said 1 after the only
  // watched strategy was archived and the list under it was empty.
  it("the badge counts what the list shows: not a strategy archived since, in another category, or a hidden example", async () => {
    const user = userEvent.setup();
    const watched = new Set([STRATEGY_ID_A, STRATEGY_ID_B, STRATEGY_ID_C, "in-another-category"]);
    const strategies = [
      STRATEGIES[0],
      { ...STRATEGIES[1], status: "archived" as const },
      { ...STRATEGIES[2], is_example: true },
    ];
    const view = render(
      <StrategyTable strategies={strategies} categorySlug="crypto-sma" userId="u-1" initialWatchedSet={watched} />,
    );
    expect(screen.getByTestId("watchlist-count-badge").textContent).toBe("1");
    await user.click(screen.getByRole("tab", { name: /My watchlist/ }));
    expect(screen.getByRole("link", { name: "Alpha Stellar" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Beta Voyager" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Gamma Pioneer" })).toBeNull();
    view.unmount();

    render(
      <StrategyTable strategies={[]} categorySlug="crypto-sma" userId="u-1" initialWatchedSet={watched} />,
    );
    expect(screen.queryByTestId("watchlist-count-badge")).toBeNull();
  });

  it("Case 8 (back-compat sanity): renders all 3 strategies when userId is undefined", () => {
    // This is the /browse path — no auth, no Watchlist surfaces, and the
    // table should look identical to Sprint 6's contract.
    render(
      <StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />,
    );
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    expect(screen.getByRole("link", { name: "Alpha Stellar" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Beta Voyager" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Gamma Pioneer" })).toBeDefined();
  });

  it("Save view applies the new hide_examples value to the rendered table immediately", async () => {
    // Default DEFAULTS.hide_examples=true, so an example strategy is hidden
    // on first paint. Opening Customize, flipping the toggle off, and
    // clicking Save must reveal the example row without requiring a reload.
    const STRATEGIES_WITH_EXAMPLE: StrategyWithAnalytics[] = [
      makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" }),
      makeStrategy({ id: STRATEGY_ID_B, name: "Beta Voyager" }),
      makeStrategy({
        id: STRATEGY_ID_C,
        name: "Example Demo Strategy",
        is_example: true,
      }),
    ];

    render(
      <StrategyTable
        strategies={STRATEGIES_WITH_EXAMPLE}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );

    // After hydration the example strategy is hidden (hide_examples=true).
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "Example Demo Strategy" })).toBeNull();
    });
    expect(screen.getByRole("link", { name: "Alpha Stellar" })).toBeDefined();

    // Open the Customize drawer.
    fireEvent.click(
      screen.getByRole("button", { name: "Customize discovery view" }),
    );

    // Flip the Hide examples toggle OFF and Save.
    const checkboxes = screen.getAllByRole("checkbox");
    const hideExamplesCheckbox = checkboxes.find(
      (el) => (el as HTMLInputElement).checked,
    );
    expect(hideExamplesCheckbox).toBeDefined();
    fireEvent.click(hideExamplesCheckbox!);

    fireEvent.click(screen.getByRole("button", { name: "Save view" }));

    // The example strategy is now visible without a reload.
    await waitFor(() => {
      // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
      expect(screen.getByRole("link", { name: "Example Demo Strategy" })).toBeDefined();
    });
  });

  it("Save view applies view-mode change to the rendered table immediately", async () => {
    // Locks down the second legacy state slot (viewMode) — a regression
    // dropping setViewMode from handleSavePrefs would be invisible to the
    // hide_examples test alone.
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );

    // Default view is "table" → table element is in DOM.
    await waitFor(() => {
      expect(document.querySelector("table")).not.toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Customize discovery view" }),
    );

    // Flip the view radio/toggle to grid. CustomizeDrawer renders a "Grid"
    // option; click whichever button reads "Grid".
    const gridButton = screen
      .getAllByRole("button")
      .find((b) => /^Grid$/i.test(b.textContent ?? ""));
    expect(gridButton).toBeDefined();
    fireEvent.click(gridButton!);

    fireEvent.click(screen.getByRole("button", { name: "Save view" }));

    // After Save the table element is gone (grid replaces it) without a reload.
    await waitFor(() => {
      expect(document.querySelector("table")).toBeNull();
    });
  });
});

// --- DISCO-04 sparkline color rule -----------------------------------------
//
// Synthetic-fixture component tests covering the three branches of the
// final-value-sign rule (final>0, final<0, final==0). The seed data on
// /discovery/crypto-sma trends positive across all 8 strategies, so these
// fixtures exist specifically to exercise the negative + zero render paths
// in component-level DOM assertions. The Playwright spec at
// e2e/discovery-sparkline-regression.spec.ts covers the live-DOM split-color
// invariant on top of these.
//
// C-0141 + M-0474: the legacy hardcoded `RETURNS_SPARK_TD_INDEX = 8` /
// `DRAWDOWN_SPARK_TD_INDEX = 9` magic numbers reached into the rendered
// table column ordering. A future column reorder, add, or remove in
// StrategyTable.tsx would silently shift the indices — the test would
// read stroke from a non-sparkline cell (path[stroke] returns null) and
// the diagnostic would blame the sparkline color rule instead of column
// drift. We now anchor on data-testid="sparkline-cell-returns" and
// data-testid="sparkline-cell-drawdown" emitted by StrategyTable.tsx so
// the test pins INTENT (the returns sparkline cell), not LAYOUT (column
// index #8). Adding a leading-star column for userId-mode users no
// longer breaks the test either.

function getStrokeOnSparkline(
  testId: "sparkline-cell-returns" | "sparkline-cell-drawdown",
): string | null {
  const cell = screen.queryByTestId(testId);
  if (!cell) return null;
  // Sparkline renders a stroked <path> for the trace. Locate the first
  // path[stroke] under this cell.
  const path = cell.querySelector("path[stroke]");
  return path?.getAttribute("stroke") ?? null;
}

describe("StrategyTable — DISCO-04 sparkline color rule (returns column only)", () => {
  it("renders the returns sparkline with var(--color-accent) when final > 0", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    fixture.analytics.sparkline_returns = [0, 0.05, 0.1];
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);
    expect(getStrokeOnSparkline("sparkline-cell-returns")).toBe(
      "var(--color-accent)",
    );
  });

  it("renders the returns sparkline with var(--color-negative) when final < 0", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    fixture.analytics.sparkline_returns = [0, -0.02, -0.05];
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);
    expect(getStrokeOnSparkline("sparkline-cell-returns")).toBe(
      "var(--color-negative)",
    );
  });

  it("renders the returns sparkline with var(--color-chart-benchmark) when final === 0", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    fixture.analytics.sparkline_returns = [0.01, -0.01, 0];
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);
    expect(getStrokeOnSparkline("sparkline-cell-returns")).toBe(
      "var(--color-chart-benchmark)",
    );
  });

  it("does NOT change the drawdown sparkline color (always var(--color-negative)) — Pitfall 7 invariant", () => {
    // Even when sparkline_returns ends positive (which would tint the
    // returns sparkline accent-green), the drawdown sparkline cell
    // (data-testid="sparkline-cell-drawdown") must still render with
    // the static var(--color-negative) prop. This proves the new
    // sign-driven rule does NOT bleed into the drawdown call site.
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    fixture.analytics.sparkline_returns = [0, 0.05, 0.1]; // ends positive → accent
    fixture.analytics.sparkline_drawdown = [0, -0.1, -0.2, -0.05, 0];
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);
    // Returns sparkline → accent (sign-driven)
    expect(getStrokeOnSparkline("sparkline-cell-returns")).toBe(
      "var(--color-accent)",
    );
    // Drawdown sparkline → static var(--color-negative)
    expect(getStrokeOnSparkline("sparkline-cell-drawdown")).toBe(
      "var(--color-negative)",
    );
  });

  it("sparkline cells stay locatable when the leading-star column is rendered (userId mode)", () => {
    // C-0141 regression guard: adding the leading-star column (userId
    // mode) shifts every subsequent <td> by +1. The legacy hardcoded
    // RETURNS_SPARK_TD_INDEX=8 would read the wrong cell here. The
    // data-testid lookup must continue to find the right sparkline.
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    fixture.analytics.sparkline_returns = [0, 0.05, 0.1];
    render(
      <StrategyTable
        strategies={[fixture]}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    expect(getStrokeOnSparkline("sparkline-cell-returns")).toBe(
      "var(--color-accent)",
    );
  });
});

// --- F9 M-0475/M-0476: prefs mirror is per-scope -----------------------------
//
// The mirror-into-legacy-state effect (StrategyTable.tsx) is gated on
// `prefsHydrated` only, which never re-toggles when useDiscoveryPrefs's key
// flips on a client-side category change — so a REUSED instance keeps the
// previous category's view/sort. The call sites (/discovery/[slug],
// /browse/[slug]) pass `key={(user,)slug}` to force a remount. These tests pin
// the per-mount contract AND the bug-without-remount.
//
// Uses a self-contained in-memory localStorage: the file's shared jsdom storage
// lacks a working setItem in this env (see the try/catch around clear() above).
describe("StrategyTable — prefs mirror per scope (F9 M-0475/M-0476)", () => {
  function makeLocalStorage(): Storage {
    const store = new Map<string, string>();
    return {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
    } as unknown as Storage;
  }

  const PREFS_KEY = "discovery_view_preferences:u-1:equity-sma";
  // Unversioned blob → adopted as v1 by the discovery codec's per-field merge.
  const GRID_PREFS = JSON.stringify({
    view: "grid",
    sort: { key: "sharpe", dir: "desc" },
    hide_examples: true,
  });

  beforeEach(() => {
    Object.defineProperty(window, "localStorage", {
      value: makeLocalStorage(),
      configurable: true,
    });
  });

  it("a fresh mount mirrors ITS scope's persisted prefs (grid)", async () => {
    window.localStorage.setItem(PREFS_KEY, GRID_PREFS);
    render(
      <StrategyTable
        key="u-1:equity-sma"
        strategies={STRATEGIES}
        categorySlug="equity-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    // After hydration the grid view applies for this scope → no <table>.
    await waitFor(() => {
      expect(document.querySelector("table")).toBeNull();
    });
  });

  it("stale on same-instance slug change; a keyed remount adopts the new scope", async () => {
    window.localStorage.setItem(PREFS_KEY, GRID_PREFS);

    const { rerender } = render(
      <StrategyTable
        key="u-1:crypto-sma"
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    await waitFor(() => {
      expect(document.querySelector("table")).not.toBeNull();
    });

    // Navigate to equity-sma WITHOUT remounting (same key) — the bug scenario.
    // useDiscoveryPrefs re-hydrates to grid, but the prefs-mirror effect does
    // NOT re-run, so the legacy view stays table (stale).
    rerender(
      <StrategyTable
        key="u-1:crypto-sma"
        strategies={STRATEGIES}
        categorySlug="equity-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector("table")).not.toBeNull();

    // Remount via the slug-keyed key (the fix) — the mirror re-runs for the new
    // scope and adopts its grid prefs.
    rerender(
      <StrategyTable
        key="u-1:equity-sma"
        strategies={STRATEGIES}
        categorySlug="equity-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    await waitFor(() => {
      expect(document.querySelector("table")).toBeNull();
    });
  });
});

// --- 50-06 STATE-03/04 dense reshape ----------------------------------------
//
// Pins the four reshape behaviors added in Plan 50-06: (a) the sticky header +
// sticky first column class contract; (b) HONEST values — each metric sits in
// its own always-rendered cell (2026-10-13 Phase 170.6.1 D-01 retired the
// priority collapse and its per-row disclosure) and a genuinely-null source
// stays the honest-null em-dash, never a fabricated 0; (c) the table frame carries no
// density control and no data-density (removed in Phase 195 D-07); (d) the WatchlistTabs role=tabpanel
// / aria-labelledby wiring (Plan 50-05 contract) still resolves through the
// reshape. These are structural DOM/ARIA assertions, mirroring the file's style.

describe("StrategyTable — 50-06 dense reshape (STATE-03/04)", () => {
  it("sticky header cells carry `sticky top-0` + an explicit z-index + opaque bg-surface", () => {
    render(<StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />);
    const headerCells = screen.getAllByRole("columnheader");
    // Every <th> in the sticky thead pins to the top with an opaque backing.
    for (const th of headerCells) {
      expect(th.className).toContain("sticky");
      expect(th.className).toContain("top-0");
      expect(th.className).toContain("bg-surface");
      expect(th.className).toMatch(/\bz-\d+\b/);
    }
    // The leading rank ("#") column is now the sticky-left corner — the
    // highest-ranked cell (z-30) that pins left-0.
    const rankHeader = screen.getByRole("columnheader", { name: /Rank/ });
    // 2026-10-09 Phase 170.2 D-05: pinning keys on the table's own width (@3xl)
    expect(rankHeader.className).toContain("@3xl:left-0");
    expect(rankHeader.className).not.toMatch(/(^|\s)left-/);
    expect(rankHeader.className).toContain("z-30");
    // The Strategy identity column stays sticky as the SECOND pinned column
    // (to the right of the rank column, which owns left-0).
    const strategyHeader = screen.getByRole("columnheader", { name: /Strategy/ });
    // 2026-10-09 Phase 170.2 D-05: pinning keys on the table's own width (@3xl)
    // 2026-10-09 Phase 170.2 UI-SPEC P-1 / X-1 / D-06: pinned header at z-30; widths stay natural and offsets follow the measured header widths at runtime
    // 2026-10-14 Phase 170.6.1 D-09: the Strategy column is ALSO pinned below
    // @3xl (bare left-0 + an ungated hairline); the @3xl offset follows rank+star.
    expect(strategyHeader.className).toContain("@3xl:left-(--pin-strategy-left)");
    expect(strategyHeader.className).toMatch(/(^|\s)left-0(\s|$)/);
    expect(strategyHeader.className).toMatch(/(^|\s)border-r(\s|$)/);
    expect(strategyHeader.className).not.toContain("@3xl:border-r");
    // Level with the rank and star headers, above every scrolling header: at
    // z-20 it tied with them and the later cells painted over it (X-1).
    expect(strategyHeader.className).toContain("z-30");
    expect(strategyHeader.className).not.toContain("z-20");
    expect(rankHeader.className).toContain("z-30");
    // Every NON-pinned header stays z-20.
    const cagrHeader = screen.getByRole("columnheader", { name: /CAGR/ });
    expect(cagrHeader.className).toContain("z-20");
    expect(cagrHeader.className).not.toContain("z-30");
    expect(cagrHeader.className).not.toMatch(/left-/);
    // D-06: the rank cell keeps its natural, unconstrained width (no min-w, no
    // arbitrary w-[Npx]); the offsets follow the measured width instead.
    expect(rankHeader.className).toContain("w-14");
    expect(rankHeader.className).toContain("px-2");
    expect(rankHeader.className).not.toMatch(/(^|\s)min-w-/);
    expect(rankHeader.className).not.toMatch(/\bw-\[/);
    // D-06: the Strategy column is content-sized — no width class of any kind.
    expect(strategyHeader.className).not.toMatch(/(^|\s)(min-|max-)?w-/);
  });

  it("with the star column, the star header and cells keep their natural widths and read the measured rank width as their offset (D-06, P-1)", () => {
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    // 2026-10-09 Phase 170.2 UI-SPEC P-1 / X-1 / D-06: pinned header at z-30; widths stay natural and offsets follow the measured header widths at runtime
    const starHeader = screen.getByRole("columnheader", { name: /Watchlist/ });
    expect(starHeader.className).toContain("@3xl:left-(--pin-star-left)");
    expect(starHeader.className).toContain("z-30");
    expect(starHeader.className).toContain("w-11");
    expect(starHeader.className).toContain("px-2");
    expect(starHeader.className).not.toMatch(/(^|\s)min-w-/);
    expect(starHeader.className).not.toMatch(/\bw-\[/);
    expect(starHeader.className).not.toMatch(/(^|\s)left-/);
    // The Strategy header reads the combined offset, with or without a star.
    const strategyHeader = screen.getByRole("columnheader", { name: /Strategy/ });
    expect(strategyHeader.className).toContain("@3xl:left-(--pin-strategy-left)");
    expect(strategyHeader.className).toContain("z-30");
    // Body cells: star cell offset, Strategy cell offset, both behind @3xl:.
    const starCell = screen.getAllByRole("button", { name: /to watchlist|from watchlist/ })[0].closest("td")!;
    expect(starCell.className).toContain("@3xl:left-(--pin-star-left)");
    expect(starCell.className).toContain("w-11");
    expect(starCell.className).toContain("px-2");
    expect(starCell.className).not.toMatch(/(^|\s)min-w-/);
    expect(starCell.className).not.toMatch(/(^|\s)left-/);
    const nameCell = screen.getByRole("link", { name: "Alpha Stellar" }).closest("td")!;
    expect(nameCell.className).toContain("@3xl:left-(--pin-strategy-left)");
    // 2026-10-14 Phase 170.6.1 D-09: pinned below @3xl too, at left-0.
    expect(nameCell.className).toMatch(/(^|\s)left-0(\s|$)/);
  });

  it("the table frame carries the previous fixed offsets as its pre-measure values for both custom properties (jsdom has no layout; the measured values are proven by the e2e)", () => {
    // 2026-10-09 Phase 170.2 UI-SPEC P-1 / X-1 / D-06: pinned header at z-30; widths stay natural and offsets follow the measured header widths at runtime
    const { unmount } = render(
      <StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />,
    );
    let frame = document.querySelector<HTMLElement>("[data-strategy-table]")!;
    expect(frame.style.getPropertyValue("--pin-star-left")).toBe("3.5rem");
    // No star column: the Strategy cell sits right after the rank cell.
    expect(frame.style.getPropertyValue("--pin-strategy-left")).toBe("3.5rem");
    unmount();
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    frame = document.querySelector<HTMLElement>("[data-strategy-table]")!;
    expect(frame.style.getPropertyValue("--pin-star-left")).toBe("3.5rem");
    expect(frame.style.getPropertyValue("--pin-strategy-left")).toBe("6.25rem");
  });

  it("50-REVIEW — sortable headers are keyboard-operable <button>s with aria-sort (WCAG 2.1.1 / 4.1.2)", () => {
    render(<StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />);
    const strategyHeader = screen.getByRole("columnheader", { name: /Strategy/ });
    // Pre-fix this <th> was click-only (no inner control, no aria-sort): not
    // keyboard-operable and the sort state was conveyed only by a visual ↑/↓
    // glyph. The sort control must now be a real <button> (keyboard-operable)
    // and the <th> must expose aria-sort.
    expect(strategyHeader).toHaveAttribute("aria-sort");
    const sortButton = within(strategyHeader).getByRole("button", { name: /Strategy/ });
    // Activating the control (a native button — Enter/Space operable) changes
    // the column's sort state, and aria-sort reflects it for assistive tech.
    fireEvent.click(sortButton);
    expect(strategyHeader.getAttribute("aria-sort")).toMatch(/ascending|descending/);
  });

  it("the sticky first DATA column stays solid bg-surface and does NOT take the translucent row hover (Pitfall 5)", () => {
    render(<StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />);
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    const nameLink = screen.getByRole("link", { name: "Alpha Stellar" });
    const firstCell = nameLink.closest("td");
    expect(firstCell).not.toBeNull();
    expect(firstCell!.className).toContain("sticky");
    // The identity column is the second sticky column (pinned to the right of
    // the leading rank cell, which owns left-0).
    // 2026-10-09 Phase 170.2 D-05: pinning keys on the table's own width (@3xl)
    // 2026-10-09 Phase 170.2 UI-SPEC P-1 / X-1 / D-06: pinned header at z-30; widths stay natural and offsets follow the measured header widths at runtime
    // 2026-10-14 Phase 170.6.1 D-09: the name cell is pinned below @3xl too.
    expect(firstCell!.className).toContain("@3xl:left-(--pin-strategy-left)");
    expect(firstCell!.className).toMatch(/(^|\s)left-0(\s|$)/);
    expect(firstCell!.className).toMatch(/(^|\s)border-r(\s|$)/);
    expect(firstCell!.className).not.toContain("@3xl:border-r");
    expect(firstCell!.className).toContain("bg-surface");
    // The translucent hover lives on the OTHER cells (group-hover:bg-page/50);
    // the sticky first column must not carry it or scrolled cells bleed through.
    expect(firstCell!.className).not.toContain("group-hover:bg-page/50");
    // The leading rank cell is itself sticky at left-0 with the same opaque
    // backing, so it doesn't bleed under horizontal scroll either.
    const rankCell = within(firstCell!.closest("tr")!).getByText(/^#\d+$/).closest("td");
    expect(rankCell!.className).toContain("sticky");
    // 2026-10-09 Phase 170.2 D-05: pinning keys on the table's own width (@3xl)
    expect(rankCell!.className).toContain("@3xl:left-0");
    expect(rankCell!.className).not.toMatch(/(^|\s)left-/);
    // D-06: natural width, no min-w-* and no arbitrary w-[Npx].
    expect(rankCell!.className).toContain("w-14");
    expect(rankCell!.className).toContain("px-2");
    expect(rankCell!.className).not.toMatch(/(^|\s)min-w-/);
    expect(rankCell!.className).not.toMatch(/\bw-\[/);
    expect(rankCell!.className).toContain("bg-surface");
    expect(rankCell!.className).not.toContain("group-hover:bg-page/50");
  });

  // 2026-10-13 Phase 170.6.1 D-01: every column is always rendered; the More disclosure is gone
  // The two tests below used to pin the <details> relocation. They now pin the
  // replacement: each value sits in its own always-rendered cell, once.
  const cellUnderHeader = (label: string): HTMLTableCellElement => {
    const heads = Array.from(
      document.querySelectorAll<HTMLTableCellElement>("thead tr th"),
    );
    // Phase 197 D-05: a header is a label line plus a qualifier line, so match the sort button's
    // accessible name ("Volatility, full record, annualized"), whose first clause is the label.
    const idx = heads.findIndex((th) =>
      (th.querySelector("button")?.getAttribute("aria-label") ?? "").startsWith(`${label},`),
    );
    expect(idx, `header "${label}" must exist`).toBeGreaterThanOrEqual(0);
    return document
      .querySelector("tbody tr")!
      .querySelectorAll<HTMLTableCellElement>(":scope > td")[idx];
  };

  it("the Volatility value renders in its own always-rendered cell, exactly once, with no <details> disclosure", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    // Distinctive volatility so we can prove the cell value is the real one.
    fixture.analytics.volatility = 0.3377;
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);

    // Phase 197 D-05: volatility can never be negative, so it prints without a sign. This pinned
    // the signed form of 0.3377, which read as a gain; the unsigned form is formatPercent(0.3377, 2, { signed: false }).
    const expected = "33.77%";
    // 2026-10-13 Phase 170.6.1 D-01: every column is always rendered; the More disclosure is gone
    expect(screen.getAllByText(expected)).toHaveLength(1);
    expect(cellUnderHeader("Volatility").textContent).toContain(expected);
    expect(document.querySelector("details")).toBeNull();
    expect(screen.queryByText("More")).toBeNull();
  });

  it("a NULL source renders the honest-null em-dash in its own cell — NEVER a fabricated 0 (no-invented-data / T-50-09)", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    // Genuinely-absent volatility AND aum: the honest path must surface "—".
    fixture.analytics.volatility = null as unknown as number;
    fixture.aum = null as unknown as number;
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);

    // 2026-10-13 Phase 170.6.1 D-01: every column is always rendered; the More disclosure is gone
    const volCell = cellUnderHeader("Volatility");
    expect(volCell.textContent).toBe("—");
    // …and crucially NOT a fabricated zero / demo value.
    expect(volCell.textContent).not.toBe("0");
    expect(volCell.textContent).not.toBe("0.00%");
    expect(volCell.textContent).not.toMatch(/\$?0/);

    const aumCell = cellUnderHeader("AUM");
    expect(aumCell.textContent).toBe("—");
    expect(aumCell.textContent).not.toMatch(/\$0/);
    expect(document.querySelector("details")).toBeNull();
  });

  // WHY: Phase 195 D-07 removed the density control. The table is fixed at the
  // comfortable 44px rows, so the frame carries no data-density and no group
  // named "Table density" exists; the table/grid view toggle (a real choice
  // between reading figures and scanning cards) is untouched.
  it("renders no 'Table density' group, no Comfortable/Compact buttons and no data-density; the view toggle stays", async () => {
    const user = userEvent.setup();
    render(<StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />);

    expect(screen.queryByRole("group", { name: "Table density" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Comfortable" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compact" })).toBeNull();

    // The settle marker stays; the density attribute does not exist.
    const tableRoot = document.querySelector("[data-strategy-table]") as HTMLElement;
    expect(tableRoot).not.toBeNull();
    expect(tableRoot.hasAttribute("data-density")).toBe(false);

    // The view toggle still switches table -> grid.
    expect(screen.getByRole("button", { name: "Table view" })).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    expect(document.querySelector("[data-strategy-table]")).toBeNull();
  });

  it("the WatchlistTabs role=tabpanel / aria-labelledby wiring still resolves through the reshape (Plan 50-05 contract)", () => {
    render(
      <StrategyTable
        strategies={STRATEGIES}
        categorySlug="crypto-sma"
        userId="u-1"
        initialWatchedSet={new Set()}
      />,
    );
    const panel = screen.getByRole("tabpanel");
    const labelledBy = panel.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    // The id the panel points at must resolve to a real tab element (the "All"
    // scope tab by default) — proves the trigger↔panel link is intact.
    const labelEl = document.getElementById(labelledBy!);
    expect(labelEl).not.toBeNull();
    expect(labelEl!.getAttribute("role")).toBe("tab");
  });
});

// --- v1.11 rank + percentile encoding ---------------------------------------
//
// The ranking table now carries an explicit encoding: a leading `#n` rank column
// tied to the ACTIVE sort order, and a quiet `Pnn` percentile suffix on the
// sorted column (fed by getPercentiles() via the `percentiles` prop). These
// tests pin the rank re-numbering and the honest-absence rules for the suffix.

/** Full PercentileMap entry (all metric keys required) with per-metric overrides. */
function makePercentiles(
  id: string,
  overrides: Partial<Record<string, number>>,
): Record<string, Record<string, number>> {
  return {
    [id]: {
      cagr: 50,
      sharpe: 50,
      sortino: 50,
      calmar: 50,
      max_drawdown: 50,
      volatility: 50,
      cumulative_return: 50,
      ...overrides,
    },
  };
}

describe("StrategyTable — v1.11 rank + percentile encoding", () => {
  it("renders a #n rank column tied to the active sort order and re-numbers when it changes", async () => {
    const user = userEvent.setup();
    const a = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    const b = makeStrategy({ id: STRATEGY_ID_B, name: "Beta Voyager" });
    const c = makeStrategy({ id: STRATEGY_ID_C, name: "Gamma Pioneer" });
    a.analytics.cagr = 0.1;
    b.analytics.cagr = 0.3;
    c.analytics.cagr = 0.2;
    render(<StrategyTable strategies={[a, b, c]} categorySlug="crypto-sma" />);

    // Sort by CAGR (a fresh column → descending): Beta(30%) #1, Gamma(20%) #2,
    // Alpha(10%) #3 — rank 1 is the top of the current sort.
    const cagrHeader = screen.getByRole("columnheader", { name: /CAGR/ });
    await user.click(within(cagrHeader).getByRole("button"));
    let rows = Array.from(document.querySelectorAll("tbody tr"));
    expect(rows[0].textContent).toContain("#1");
    expect(rows[0].textContent).toContain("Beta Voyager");
    expect(rows[2].textContent).toContain("#3");
    expect(rows[2].textContent).toContain("Alpha Stellar");

    // Toggle CAGR ascending → the order (and thus the ranks) invert: #1 = Alpha.
    await user.click(within(cagrHeader).getByRole("button"));
    rows = Array.from(document.querySelectorAll("tbody tr"));
    expect(rows[0].textContent).toContain("#1");
    expect(rows[0].textContent).toContain("Alpha Stellar");
  });

  it("appends the category-scoped percentile suffix on the ACTIVE sort column when percentiles are provided", async () => {
    const user = userEvent.setup();
    const percentiles = makePercentiles(STRATEGY_ID_A, { cagr: 82 });
    render(
      <StrategyTable
        strategies={[makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" })]}
        categorySlug="crypto-sma"
        percentiles={percentiles}
      />,
    );
    // Make CAGR the sorted column; its cell gains the quiet P82 suffix.
    const cagrHeader = screen.getByRole("columnheader", { name: /CAGR/ });
    await user.click(within(cagrHeader).getByRole("button"));

    const suffix = screen.getByText("P82");
    expect(suffix).toBeDefined();
    // The suffix rides the CAGR value cell (+18.00% from the fixture), proving it
    // is scoped to the ACTIVE sort column, not sprayed across every metric.
    expect(suffix.closest("td")?.textContent).toContain("+18.00%");
  });

  it("renders NO percentile suffix when percentiles are unavailable (honest absence, no fabricated rank)", () => {
    render(
      <StrategyTable
        strategies={[makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" })]}
        categorySlug="crypto-sma"
      />,
    );
    expect(screen.queryByText(/^P\d+$/)).toBeNull();
  });

  it("renders NO percentile suffix when the sorted column has no percentile metric (e.g. Strategy name)", async () => {
    const user = userEvent.setup();
    const percentiles = makePercentiles(STRATEGY_ID_A, { cagr: 82 });
    render(
      <StrategyTable
        strategies={[makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" })]}
        categorySlug="crypto-sma"
        percentiles={percentiles}
      />,
    );
    // Sort by the Strategy-name column — it has no percentile mapping, so NO
    // suffix renders anywhere (and none leaks from another column).
    const nameHeader = screen.getByRole("columnheader", { name: /Strategy/ });
    await user.click(within(nameHeader).getByRole("button"));
    expect(screen.queryByText(/^P\d+$/)).toBeNull();
  });
});

// --- v1.11 sign-restricted cell color policy --------------------------------
//
// Founder decision (audit finding 2): color is restricted to sign-carrying
// cells. Return/PnL keep the positive/negative tint (finite values only);
// magnitude columns (CAGR, Sharpe) render neutral ink; Max DD is red ONLY when
// finitely negative — never a blanket red column; and a non-finite "—" cell is
// never tinted.

describe("StrategyTable — v1.11 sign-restricted color policy", () => {
  it("sign-tints the return cell but renders CAGR + Sharpe in neutral ink", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    fixture.analytics.cumulative_return = 0.42; // +42.00%
    fixture.analytics.cagr = 0.18; // +18.00%
    fixture.analytics.sharpe = 1.5; // 1.50
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);
    const td = (t: string) => screen.getByText(t).closest("td")!;
    // Return carries a sign → positive token.
    expect(td("+42.00%").className).toContain("text-positive");
    // CAGR + Sharpe are magnitudes → neutral ink, never sign-tinted.
    expect(td("+18.00%").className).toContain("text-text-primary");
    expect(td("+18.00%").className).not.toMatch(/text-(positive|negative)/);
    expect(td("1.50").className).toContain("text-text-primary");
    expect(td("1.50").className).not.toMatch(/text-(positive|negative)/);
  });

  it("Max DD is red only for a finite negative value; a 0 value renders neutral (no blanket red column)", () => {
    const neg = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    neg.analytics.max_drawdown = -0.12;
    const { unmount } = render(
      <StrategyTable strategies={[neg]} categorySlug="crypto-sma" />,
    );
    expect(screen.getByText("-12.00%").closest("td")!.className).toContain(
      "text-negative",
    );
    unmount();

    const zero = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    zero.analytics.max_drawdown = 0;
    render(<StrategyTable strategies={[zero]} categorySlug="crypto-sma" />);
    // Phase 170.6 D-02: a rounded zero prints unsigned. This pinned "+0.00%".
    const cell = screen.getByText("0.00%").closest("td")!;
    expect(cell.className).toContain("text-text-primary");
    expect(cell.className).not.toContain("text-negative");
  });

  it("never sign-tints a non-finite '—' cell", () => {
    const fixture = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    fixture.analytics.cumulative_return = null as unknown as number;
    render(<StrategyTable strategies={[fixture]} categorySlug="crypto-sma" />);
    // The Return cell itself, not the first "—" on the page: the Track cell of a row with no
    // series dates is also an em dash (Phase 197 D-05).
    const cell = metricCell("Return");
    expect(cell.textContent?.trim()).toBe("—");
    expect(cell.className).not.toContain("text-positive");
    expect(cell.className).not.toContain("text-negative");
  });
});

// --- Phase 159 (159-03 / RANK-02) projection-shape render guard -------------
//
// Threat T-159-10: an over-narrow projection is a SILENT visual regression —
// no crash, no type error, just blank sparklines and a permanently-"Syncing"
// chip. The other pins for this work assert the `.select()` STRING; this one
// asserts the CONSEQUENCE, by rendering a row carrying ONLY the columns
// `getStrategiesByCategory` actually projects.
//
// The key list below is not invented: it is the shape MEASURED coming back
// from the TEST project through the ANONYMOUS key on 2026-08-21 —
//   cagr, calmar, sharpe, volatility, computed_at, three_month, max_drawdown,
//   six_month_return, cumulative_return, sparkline_returns,
//   computation_status, sparkline_drawdown
// — with `metrics_json`, `daily_returns` and `data_quality_flags` ABSENT
// (not null: absent). Every other StrategyAnalytics field is deliberately
// left off so this fixture cannot pass by borrowing a column the projection
// no longer fetches.
function makeProjectedRow(id: string, name: string): StrategyWithAnalytics {
  const base = makeStrategy({ id, name });
  const projectedAnalytics = {
    computed_at: "2026-01-01T00:00:00Z",
    computation_status: "complete",
    cumulative_return: 0.42,
    cagr: 0.18,
    sharpe: 1.5,
    calmar: 1.1,
    max_drawdown: -0.12,
    volatility: 0.22,
    six_month_return: 0.21,
    sparkline_returns: [0, 0.05, 0.1],
    sparkline_drawdown: [0, -0.1, -0.2, -0.05, 0],
    three_month: 0.09,
  };
  return {
    ...base,
    // Cast mirrors production: PostgREST returns exactly the projected keys,
    // and queries.ts hands that partial row through as StrategyAnalytics.
    analytics: projectedAnalytics as unknown as StrategyAnalytics,
  };
}

describe("StrategyTable — renders correctly on the RANK-02 projected row shape", () => {
  it("still draws BOTH sparklines when metrics_json/daily_returns are absent", () => {
    render(
      <StrategyTable
        strategies={[makeProjectedRow(STRATEGY_ID_A, "Alpha Stellar")]}
        categorySlug="crypto-sma"
      />,
    );
    // A blank sparkline is the exact failure T-159-10 describes, and it is
    // invisible to a type checker.
    expect(getStrokeOnSparkline("sparkline-cell-returns")).toBe(
      "var(--color-accent)",
    );
    expect(getStrokeOnSparkline("sparkline-cell-drawdown")).not.toBeNull();
  });

  it("renders real metric values, not em-dashes, for every projected KPI", () => {
    render(
      <StrategyTable
        strategies={[makeProjectedRow(STRATEGY_ID_A, "Alpha Stellar")]}
        categorySlug="crypto-sma"
      />,
    );
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    expect(screen.getByRole("link", { name: "Alpha Stellar" })).toBeInTheDocument();
    // Each of these is a rendered cell fed by ONE projected column. Drop that
    // column from the projection and the cell degrades to "—" — the quiet
    // failure mode, since nothing throws. Asserted by VALUE for that reason.
    expect(screen.getByText("1.50")).toBeInTheDocument(); // sharpe
    expect(screen.getByText("+42.00%")).toBeInTheDocument(); // cumulative_return
    expect(screen.getByText("+18.00%")).toBeInTheDocument(); // cagr
    expect(screen.getByText("-12.00%")).toBeInTheDocument(); // max_drawdown
  });
});

// --- Phase 159 (159-03 / RANK-02) 3M advanced-filter, BOTH row shapes --------
//
// RANK-02 changed the 3M filter to `s.analytics.three_month ?? mj?.three_month`:
// the aliased JSONB key FIRST (the anon list read projects
// `three_month:metrics_json->three_month` so the whole blob never reaches an
// anonymous reader), the `metrics_json` blob as FALLBACK (the owner-scoped
// `getMyStrategies` keeps its wildcard embed under the D-02 exemption and so
// carries the blob, not the alias). Two surfaces, one expression, and each half
// is load-bearing for exactly one of them:
//   * revert to blob-only  → /browse + /discovery show an EMPTY table whenever
//     a 3M range is set;
//   * drop the fallback    → /my-strategies empties instead.
// Neither half had a test. Both failures are SILENT — `matchesRange` coerces a
// missing value to 0 (`value ?? 0`), so a broken read does not throw, it just
// filters the row on a fabricated zero.
//
// ⭐ THAT COERCION IS WHY BOTH ARMS BELOW ARE NEEDED, and why the "dropped"
// arm's range is bounded ABOVE rather than below. Each arm is red under a
// different failure, and neither is satisfiable by the 0 a broken read yields:
//   KEEP arm, range 5–15%: the real 9% is inside it, the fabricated 0% is not.
//   DROP arm, range ≤5%:   the real 9% is outside it, the fabricated 0% is IN.
// A "dropped by a range above the value" arm would have been vacuous — 0 fails
// it for the same reason the real value does.

/** Anon/list shape: the aliased key ONLY, `metrics_json` absent (not null). */
function makeAliasOnlyRow(id: string, name: string): StrategyWithAnalytics {
  const base = makeStrategy({ id, name });
  const { metrics_json: _dropped, ...withoutBlob } = base.analytics;
  return {
    ...base,
    analytics: { ...withoutBlob, three_month: 0.09 } as unknown as StrategyAnalytics,
  };
}

/** Owner shape: the `metrics_json` blob ONLY, no alias key. */
function makeBlobOnlyRow(id: string, name: string): StrategyWithAnalytics {
  const base = makeStrategy({ id, name });
  return {
    ...base,
    analytics: makeAnalytics({
      strategy_id: id,
      metrics_json: { three_month: 0.09 },
    }),
  };
}

/** Open "All filters", type a 3M range, Apply. The filter has no prop seam —
 *  `advancedFilters` is StrategyTable's own state — so it is driven through the
 *  real UI, which also pins the StrategyFilters → StrategyTable handoff. */
async function applyThreeMonthRange(from: string, to: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /All filters/i }));
  // RangeInput renders a bare <span> label, not a <label for>, so scope to the
  // row by its text and take its two number inputs positionally (from, to).
  const row = screen.getByText("3M %").parentElement!;
  const [fromInput, toInput] = within(row).getAllByRole("spinbutton");
  if (from !== "") fireEvent.change(fromInput!, { target: { value: from } });
  if (to !== "") fireEvent.change(toInput!, { target: { value: to } });
  await user.click(screen.getByRole("button", { name: /Apply filters/i }));
}

describe("StrategyTable — RANK-02 3M filter reads the alias AND the blob", () => {
  const rows = () => [
    makeAliasOnlyRow(STRATEGY_ID_A, "Alias Only Row"),
    makeBlobOnlyRow(STRATEGY_ID_B, "Blob Only Row"),
  ];

  it("KEEPS both row shapes when the range brackets their real 3M value", async () => {
    render(<StrategyTable strategies={rows()} categorySlug="crypto-sma" />);
    await applyThreeMonthRange("5", "15");

    // 0.09 → 9%, inside 5–15. A row whose 3M read broke reads as 0% and is
    // dropped here, so each expectation names the branch it guards.
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    expect(
      screen.queryByRole("link", { name: "Alias Only Row" }),
      "the aliased three_month key must be read (anon /browse + /discovery)",
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Blob Only Row" }),
      "the metrics_json fallback must be read (owner /my-strategies)",
    ).toBeInTheDocument();
  });

  it("DROPS both row shapes when the range excludes their real 3M value", async () => {
    render(<StrategyTable strategies={rows()} categorySlug="crypto-sma" />);
    await applyThreeMonthRange("", "5");

    // 9% > 5%, so both go. A broken read (0%) would satisfy `to: 5` and SURVIVE
    // — which is what makes this arm a real detector and not a restatement of
    // the arm above.
    // 2026-09-28 AD-13: name links are per-word spans, so getByText(name) no longer matches.
    expect(screen.queryByRole("link", { name: "Alias Only Row" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Blob Only Row" })).not.toBeInTheDocument();
  });
});

describe("StrategyTable — N-TABLE sticky header and whole words (170-10)", () => {
  it("isolates the table so its sticky header z-index stays local", () => {
    // WHY: the sticky th z-20/z-30 painted over the Sort selects. isolate
    // keeps that stacking context inside the table (N-TABLE).
    render(<StrategyTable strategies={STRATEGIES} categorySlug="crypto-sma" />);
    const root = document.querySelector("[data-strategy-table]");
    expect(root).not.toBeNull();
    expect(root!.className.split(/\s+/)).toContain("isolate");
  });

  it("keeps the name link's text equal to the name, each word nowrap", () => {
    // WHY: a hyphenated word must not break at the hyphen (AD-13), and
    // textContent must stay equal to the name (PC-5 / noteOf).
    const name = "Alpha Long-Short Beta";
    render(
      <StrategyTable
        strategies={[
          makeStrategy({
            id: STRATEGY_ID_A,
            name,
            strategy_types: ["Long-Short"],
          }),
        ]}
        categorySlug="crypto-sma"
      />,
    );
    const link = screen.getByRole("link", { name });
    expect(link.textContent).toBe(name);
    expect(
      [...link.querySelectorAll("span")].map((span) => ({
        text: span.textContent,
        nowrap: span.className.split(/\s+/).includes("whitespace-nowrap"),
      })),
    ).toEqual([
      { text: "Alpha", nowrap: true },
      { text: "Long-Short", nowrap: true },
      { text: "Beta", nowrap: true },
    ]);
  });

  it("wraps the tag row and keeps each tag badge on one line", () => {
    // WHY: tags move whole to the next line, the same rule as /strategies (l).
    render(
      <StrategyTable
        strategies={[
          makeStrategy({
            id: STRATEGY_ID_A,
            name: "Alpha Stellar",
            strategy_types: ["Long-Short", "Market Neutral"],
          }),
        ]}
        categorySlug="crypto-sma"
      />,
    );
    const nameCell = screen.getByRole("link", { name: "Alpha Stellar" }).closest("td")!;
    const badges = ["Long-Short", "Market Neutral"].map((label) =>
      within(nameCell).getByText(label),
    );
    const tagRow = badges[0].parentElement!;
    expect(badges[1].parentElement).toBe(tagRow);
    expect(tagRow.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["flex", "flex-wrap", "gap-1"]),
    );
    for (const badge of badges) {
      expect(badge.className.split(/\s+/)).toContain("whitespace-nowrap");
    }
  });

  it("sticks the filter bar under the 48px mobile top bar, and at the top from md", () => {
    // WHY: MobileTopBar is h-12 sticky z-20 below md. A bare top-0 bar
    // slides under it and the Sort selects stop receiving clicks (N-TABLE).
    render(
      <StrategyFilters
        search=""
        onSearchChange={() => {}}
        showExamples
        onToggleExamples={() => {}}
        sortKey="sharpe"
        onSortKeyChange={() => {}}
        sortDir="desc"
        onSortDirChange={() => {}}
        viewMode="table"
        onViewModeChange={() => {}}
        advancedFilters={EMPTY_ADVANCED_FILTERS}
        onAdvancedFiltersChange={() => {}}
      />,
    );
    const sort = screen.getByRole("combobox", { name: "Sort by" });
    const bar = sort.closest(".sticky") as HTMLElement | null;
    expect(bar).not.toBeNull();
    const tokens = bar!.className.split(/\s+/);
    expect(tokens).toContain("top-12");
    expect(tokens).toContain("lg:top-0");
    expect(tokens).not.toContain("top-0");
  });
});

// 2026-10-09 Phase 170.2 D-05: pinning keys on the table's own width (@3xl).
//
// WHY a source-reading test: the render fixtures above draw the header and the
// data rows but never the placeholder (Founder-Pin / Reserved) rows, so a pinned
// placeholder cell could regain a viewport-independent offset unseen. On a phone
// the name cell stack (rank + star + Strategy) is as wide as the scroller and
// leaves 0 px for Return %, CAGR and Sharpe; every horizontal offset must sit
// behind `@3xl:` so below the table's own 48rem nothing is pinned.
// 2026-10-14 Phase 170.6.1 D-09 (supersedes D-03, reverses 170.2 D-05 for ONE
// column): the Strategy column alone also pins below `@3xl`, at a bare `left-0`
// with an ungated hairline, so every row stays identifiable while the table
// scrolls. Rank and star stay gated. The census below pins exactly that split.
describe("StrategyTable — container-gated pinning (170.2 D-05, 170.6.1 D-09)", () => {
  // Every pinned class string in the source, comments excluded. Each of the three
  // pinned columns (rank, star, Strategy) appears as a header cell, a data-row
  // cell and a placeholder-row cell: nine strings.
  const pinnedStrings = (): string[] => {
    const src = readFileSync(
      join(process.cwd(), "src/components/strategy/StrategyTable.tsx"),
      "utf8",
    );
    const offsetToken =
      /\S*\bleft-(?:0|14|\[6\.25rem\]|\(--pin-(?:star|strategy)-left\))\S*/g;
    const tokens: string[] = [];
    for (const line of src.split("\n")) {
      const t = line.trim();
      // Comments may name the offsets; only class strings are contracted.
      if (t.startsWith("//") || t.startsWith("*") || t.startsWith("{/*")) continue;
      // 2026-10-10 Phase 170.7-02 (D-06): the manager note row's block is
      // `sticky left-0 w-[100cqw]` on purpose, at EVERY width: a sentence-length
      // note must stay in view at any scrollLeft. It is not one of the three
      // pinned columns this census contracts, so it is excluded here by its
      // unmistakable `w-[100cqw]` and pinned separately by the next test, which
      // requires exactly one such line, inside the note row. The census was not
      // loosened for any other `left-0`.
      if (t.includes("sticky left-0 w-[100cqw]")) continue;
      // Drop the string / JSX delimiters the \S* run drags along (`"`, backtick, `}`).
      for (const m of line.matchAll(offsetToken)) tokens.push(m[0].replace(/["'`}{,;]+$/g, ""));
    }
    return tokens;
  };

  it("every sticky horizontal offset is behind @3xl:, except the Strategy column's own left-0 (D-09)", () => {
    const tokens = pinnedStrings();
    // Floor against vacuity: rank, star and Strategy, each as header, data row
    // and placeholder row. 2026-10-09 (170.2-08): the Strategy header's two
    // star / no-star arms became ONE string because --pin-strategy-left already
    // accounts for the star column, so the count is the nine cells, not twelve.
    expect(tokens.length).toBeGreaterThanOrEqual(9);
    const bare = tokens.filter((tok) => !tok.includes("@3xl:left-"));
    // D-09: exactly three bare left-0 tokens (Strategy header, data cell,
    // placeholder cell), and nothing else un-gated: a rank or star cell that lost
    // its @3xl: gate would add a fourth and fail here.
    expect(bare, `un-gated pinned offsets: ${bare.join(", ")}`).toEqual([
      "left-0",
      "left-0",
      "left-0",
    ]);
    // Each bare left-0 sits on a Strategy-column string, i.e. on the same line as
    // the Strategy offset variable, never on a rank or star cell.
    const src = readFileSync(
      join(process.cwd(), "src/components/strategy/StrategyTable.tsx"),
      "utf8",
    );
    const bareLines = src
      .split("\n")
      .filter(
        (l) =>
          !l.trim().startsWith("//") &&
          !l.includes("sticky left-0 w-[100cqw]") &&
          /(^|[\s"'`])left-0(?=[\s"'`]|$)/.test(l),
      );
    expect(bareLines).toHaveLength(3);
    for (const l of bareLines) {
      expect(l, "a bare left-0 outside the Strategy column").toContain(
        "@3xl:left-(--pin-strategy-left)",
      );
    }
  });

  it("a row note ends before the scroll fade, so its text and links are never washed out", () => {
    const src = readFileSync(
      join(process.cwd(), "src/components/strategy/StrategyTable.tsx"),
      "utf8",
    );
    const note = src.split("\n").find((l) => l.includes("sticky left-0 w-[100cqw]"))!;
    const fade = src.split("\n").find((l) => l.includes("bg-gradient-to-l"))!;
    expect(Number(/ pr-(\d+)/.exec(note)![1])).toBeGreaterThanOrEqual(
      Number(/ w-(\d+)/.exec(fade)![1]),
    );
  });

  it("the one un-gated left-0 in the source is the note row's region-wide block (170.7-02)", () => {
    const src = readFileSync(
      join(process.cwd(), "src/components/strategy/StrategyTable.tsx"),
      "utf8",
    );
    const lines = src
      .split("\n")
      .filter((l) => l.includes("sticky left-0 w-[100cqw]"));
    expect(lines).toHaveLength(1);
    // And it sits after the note row's own opening tag, never in a column cell.
    const noteRowAt = src.indexOf('data-testid="strategy-row-note"');
    expect(noteRowAt).toBeGreaterThan(-1);
    expect(src.indexOf("sticky left-0 w-[100cqw]")).toBeGreaterThan(noteRowAt);
  });

  it("rank cells pin at 0; star and Strategy cells read the measured offsets, in the header, the data row AND the placeholder row", () => {
    // 2026-10-09 Phase 170.2 UI-SPEC P-1 / X-1 / D-06: pinned header at z-30; widths stay natural and offsets follow the measured header widths at runtime
    // The render fixtures never draw the placeholder (Founder-Pin / Reserved)
    // rows, so a fixed offset left on one placeholder cell would put its star or
    // name cell off the header cell's edge unseen. Three of each, exactly.
    const tokens = pinnedStrings();
    const count = (want: string) => tokens.filter((t) => t === want).length;
    // Phase 197 / ROUTE-05: six, not three. The three rank cells keep their default `@3xl:left-0`
    // literal (their `selectable` twin reads `@3xl:left-(--pin-rank-left)`, which this census does
    // not match), and the opt-in select column adds its own three at left-0 (header, data row,
    // placeholder row). A non-`selectable` mount renders only the first three.
    expect(count("@3xl:left-0")).toBe(6);
    expect(count("@3xl:left-(--pin-star-left)")).toBe(3);
    expect(count("@3xl:left-(--pin-strategy-left)")).toBe(3);
    // 170.6.1 D-09: plus the Strategy column's three bare left-0 tokens.
    expect(count("left-0")).toBe(3);
    // Nothing else (no fixed 14 / 6.25rem survives next to the variables).
    expect(tokens.length).toBe(15);
  });

  it("the placeholder star and Strategy cells carry the same widths and offsets as the data row", () => {
    const src = readFileSync(
      join(process.cwd(), "src/components/strategy/StrategyTable.tsx"),
      "utf8",
    );
    const placeholderSrc = src.slice(src.indexOf("placeholders.map("));
    expect(placeholderSrc.length).toBeGreaterThan(0);
    // Rank, star: same width and padding as the data row, subtle background.
    expect(placeholderSrc).toContain(
      "sticky @3xl:left-0 z-10 w-14 bg-surface-subtle px-2",
    );
    expect(placeholderSrc).toContain(
      "sticky @3xl:left-(--pin-star-left) z-10 w-11 bg-surface-subtle px-2",
    );
    expect(placeholderSrc).toContain(
      "sticky left-0 z-10 bg-surface-subtle px-4 py-3 border-r border-border @3xl:left-(--pin-strategy-left)",
    );
    // The data row's counterparts, with the surface background.
    expect(src).toContain("sticky @3xl:left-0 z-10 w-14 bg-surface px-2");
    expect(src).toContain(
      "sticky @3xl:left-(--pin-star-left) z-10 w-11 bg-surface px-2",
    );
    // 170.6.1 D-09: the data cell also caps its width below @3xl (max-w-[60cqw],
    // lifted at @3xl), so a long name or badge row cannot make the pinned cell as
    // wide as the region.
    expect(src).toContain(
      "sticky left-0 z-10 max-w-[60cqw] bg-surface px-4 py-3 border-r border-border @3xl:left-(--pin-strategy-left) @3xl:max-w-none",
    );
    // D-06: no min-w-* and no arbitrary w-[Npx] on any rank / star cell.
    expect(src).not.toMatch(/left-0 [^"`]*\bmin-w-/);
    expect(src).not.toMatch(/left-\(--pin-star-left\) [^"`]*\b(min-w-|w-\[)/);
  });
});

/**
 * Phase 164.6.6.2.1 plan 16 (D-05, D-12, UI-SPEC D) — the compact `in BTC` chip.
 * A native-unit strategy is labelled on every StrategyTable mount so a BTC
 * return is never read as a USD one. The chip is the FIRST child of the badge
 * row (before the type Badges), never on the name Link row, and a USD row's
 * name-cell DOM is byte-identical to the build before the chip existed.
 */
describe("StrategyTable — native-unit chip (164.6.6.2.1 D-05)", () => {
  function renderOne(nativeUnit: unknown) {
    const s = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" });
    s.analytics = makeAnalytics({
      strategy_id: STRATEGY_ID_A,
      native_unit: nativeUnit as string | null,
    });
    render(<StrategyTable strategies={[s]} categorySlug="crypto-sma" />);
    const nameCell = screen.getByRole("link", { name: "Alpha Stellar" }).closest("td")!;
    const badgeRow = nameCell.querySelector("div.flex.flex-wrap.gap-1") as HTMLElement;
    return { nameCell, badgeRow };
  }

  it("a BTC row renders exactly one chip, first in the badge row, with the contracted text, name and title", () => {
    const { nameCell, badgeRow } = renderOne("BTC");
    const chips = nameCell.querySelectorAll("[data-returns-unit]");
    expect(chips).toHaveLength(1);
    const chip = chips[0] as HTMLElement;
    expect(chip.getAttribute("data-returns-unit")).toBe("BTC");
    expect(chip.textContent).toBe("Returns in BTC");
    expect(chip.querySelector(".sr-only")?.textContent).toBe("Returns ");
    expect(chip.getAttribute("title")).toBe("Returns on this row are in BTC, not USD.");
    // First child of the badge row, before the first type Badge...
    expect(badgeRow.firstElementChild).toBe(chip);
    expect(badgeRow.children[1]?.textContent).toBe("Long-Only");
    // ...and never on the name Link row.
    const linkRow = nameCell.firstElementChild as HTMLElement;
    expect(linkRow.querySelector("[data-returns-unit]")).toBeNull();
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["lower-case", "btc"],
    ["markup", "<b>X</b>"],
    ["non-string", 5],
  ])("a %s native_unit renders no chip", (_label, value) => {
    const { nameCell } = renderOne(value);
    expect(nameCell.querySelector("[data-returns-unit]")).toBeNull();
    expect(nameCell.textContent).not.toMatch(/in BTC|in X/);
  });

  it("a USD row's name cell (link row and badge row) is byte-identical to the pre-change snapshot", () => {
    const { nameCell, badgeRow } = renderOne(null);
    // Pre-change literals, captured from the build BEFORE the chip existed.
    // (The status line below the badge row carries a clock-dependent
    // "Synced Nd ago", so only the two structural rows are pinned.)
    expect((nameCell.firstElementChild as HTMLElement).outerHTML).toBe(
      '<div class="flex flex-wrap items-center gap-x-2.5"><a class="font-medium text-text-primary hover:text-accent transition-colors" href="/factsheet/11111111-0000-4000-8000-000000000001?from=discovery&amp;cat=crypto-sma"><div class="contents"><span class="whitespace-nowrap">Alpha</span> <span class="whitespace-nowrap">Stellar</span></div></a><span class="inline-flex items-center gap-1.5 whitespace-nowrap text-caption text-text-secondary">Source unavailable</span></div>',
    );
    expect(badgeRow.outerHTML).toBe(
      '<div class="flex flex-wrap gap-1"><span class="inline-flex items-center rounded-sm px-2 py-0.5 text-fixed-11 font-medium uppercase tracking-wide bg-badge-directional/10 text-badge-directional whitespace-nowrap">Long-Only</span></div>',
    );
  });
});

describe("StrategyTable - Verified check follows the public trust signal (Phase 170.6.1.1, census G)", () => {
  const CHECK = '[title="Verified via exchange API"]';

  function renderRow(overrides: Partial<Strategy>, dropKey = false) {
    const row = makeStrategy({
      id: STRATEGY_ID_A,
      name: "Alpha Stellar",
      ...overrides,
    }) as Partial<StrategyWithAnalytics>;
    // Public /browse rows (getStrategiesByCategory) carry NO api_key_id key
    // once anon cannot read it; the owner's rows (getMyStrategies) still do.
    if (dropKey) delete row.api_key_id;
    return render(
      <StrategyTable
        strategies={[row as StrategyWithAnalytics]}
        categorySlug="crypto-sma"
      />,
    );
  }

  it("shows the check for trust_tier api_verified on a public row with api_key_id absent", () => {
    const { container } = renderRow({ trust_tier: "api_verified" }, true);
    expect(container.querySelector(CHECK)).not.toBeNull();
  });

  it("a linked key alone is no proof: no check, and the row says that the source is unavailable", () => {
    const { container } = renderRow({ api_key_id: "key-1" });
    expect(container.querySelector(CHECK)).toBeNull();
    expect(container.querySelector("tbody")!.textContent).toContain("Source unavailable");
  });

  it.each([
    ["api_verified", "API verified"],
    ["csv_uploaded", "CSV uploaded, not verified"],
  ] as const)("a %s row says so in words", (tier, words) => {
    const { container } = renderRow({ trust_tier: tier }, true);
    expect(container.querySelector("tbody")!.textContent).toContain(words);
  });

  it("an own record joined from several keys says Composite, without the check; a stored tier still wins", () => {
    const own = (trust_tier: Strategy["trust_tier"]) =>
      render(
        <StrategyTable
          strategies={[
            { ...makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar", status: "private", trust_tier }),
              analytics: makeAnalytics({ is_composite: true }) } as StrategyWithAnalytics,
          ]}
          categorySlug="crypto-sma"
          visibility="owner-all-statuses"
        />,
      ).container.querySelector("tbody")!;
    const joined = own(null);
    expect(joined.textContent).toContain("Composite");
    expect(joined.textContent).not.toMatch(/Source unavailable|API verified/);
    expect(joined.querySelector(CHECK)).toBeNull();
    expect(own("csv_uploaded").textContent).toContain("CSV uploaded, not verified");
  });

  it("an own row without figures claims no verification yet, and keeps the CSV caveat", () => {
    const own = (trust_tier: Strategy["trust_tier"]) =>
      render(
        <StrategyTable
          strategies={[
            { ...makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar", status: "draft", trust_tier }),
              analytics: makeAnalytics({ computation_status: "pending" }) } as StrategyWithAnalytics,
          ]}
          categorySlug="crypto-sma"
          visibility="owner-all-statuses"
        />,
      ).container.querySelector("tbody")!;
    expect(own("api_verified").textContent).not.toMatch(/API verified|Source unavailable/);
    expect(own("csv_uploaded").textContent).toContain("CSV uploaded, not verified");
  });

  it("shows no check for a row with neither a verified tier nor a key", () => {
    const { container } = renderRow({ trust_tier: "csv_uploaded" }, true);
    expect(container.querySelector(CHECK)).toBeNull();
  });
});

// --- Phase 194 plan 06 (D-15): the CAGR cell is gated by the row's TOTAL record ---

/** One named column's cell on the single rendered data row. */
function metricCell(label: string): HTMLElement {
  const headers = Array.from(document.querySelectorAll("thead th"));
  // Phase 197 D-05: a header's text is now label + qualifier ("Returnfullrecord·notann." once spaces
  // are stripped), so a label matches by prefix. "Return" is the FIRST header starting with it, the
  // full-record Return, because Track precedes it and the 6-month one is "Returnlast6months".
  const idx = headers.findIndex((th) => th.textContent?.replace(/\s+/g, "").startsWith(label));
  if (idx < 0) throw new Error(`no header named ${label}`);
  const row = document.querySelector("tbody tr") as HTMLElement;
  return row.querySelectorAll("td")[idx] as HTMLElement;
}

/** A published row whose record is given by the three D-15 scalars and its asset class. */
function recordRow(opts: {
  assetClass: "crypto" | "traditional";
  start: string;
  end: string;
  observations?: number | null;
  analytics?: Partial<StrategyAnalytics>;
}): StrategyWithAnalytics {
  const s = makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar", asset_class: opts.assetClass });
  s.analytics = makeAnalytics({
    strategy_id: STRATEGY_ID_A,
    series_start: opts.start,
    series_end: opts.end,
    record_observations: opts.observations ?? null,
    ...opts.analytics,
  });
  return s;
}

describe("StrategyTable - the CAGR cell follows D-15's total record (phase 194 plan 06)", () => {
  it("a crypto row spanning 89 days is withheld: a toneless dash whose reason is in title and sr-only text", () => {
    render(
      <StrategyTable
        strategies={[recordRow({ assetClass: "crypto", start: "2026-01-01", end: "2026-03-30" })]}
        categorySlug="crypto-sma"
      />,
    );
    const cell = metricCell("CAGR");
    expect(cell.textContent).toContain("—");
    expect(cell.textContent).not.toContain("18.00%");
    expect(cell.className).toContain("text-text-muted");
    expect(cell.className).not.toContain("text-text-primary");
    const reason = "Withheld until the record reaches 90 days (89 days so far).";
    expect(cell.querySelector(`[title="${reason}"]`)).not.toBeNull();
    expect(cell.querySelector(".sr-only")?.textContent).toBe(reason);
  });

  it("a crypto row with 89 calendar days is withheld whatever its stored count: the crypto bound is days, so the asset class must reach the gate", () => {
    // 89 observations pass a non-crypto row's 60-observation bound; only the
    // strategy's asset_class makes this row crypto and so withholds it.
    render(
      <StrategyTable
        strategies={[
          recordRow({ assetClass: "crypto", start: "2026-01-01", end: "2026-03-30", observations: 89 }),
        ]}
        categorySlug="crypto-sma"
      />,
    );
    expect(metricCell("CAGR").textContent).toContain("89 days so far");
    expect(metricCell("CAGR").textContent).not.toContain("18.00%");
  });

  it("a crypto row spanning 90 days shows its Sortino, named, in the place of the CAGR, with the <1y marker and its reason", () => {
    render(
      <StrategyTable
        strategies={[recordRow({ assetClass: "crypto", start: "2026-01-01", end: "2026-03-31" })]}
        categorySlug="crypto-sma"
      />,
    );
    const cell = metricCell("CAGR");
    expect(cell.textContent).toMatch(/^Sortino1\.90/);
    expect(cell.textContent).not.toContain("18.00%");
    const marker = cell.querySelector('[title^="Annualized from"]') as HTMLElement;
    expect(marker.textContent).toContain("<1y");
    expect(marker.getAttribute("title")).toBe("Annualized from 90 days of record, under one year.");
    expect(marker.querySelector(".sr-only")?.textContent).toContain("Annualized from 90 days of record");
  });

  it("a non-crypto row with 59 observations is withheld, with 60 (spanning 84 days) it shows <1y", () => {
    const { unmount } = render(
      <StrategyTable
        strategies={[
          recordRow({ assetClass: "traditional", start: "2026-01-01", end: "2026-03-26", observations: 59 }),
        ]}
        categorySlug="crypto-sma"
      />,
    );
    expect(metricCell("CAGR").textContent).toContain("—");
    expect(metricCell("CAGR").textContent).toContain("Withheld until the record reaches 60 trading days (59 so far).");
    unmount();
    render(
      <StrategyTable
        strategies={[
          recordRow({ assetClass: "traditional", start: "2026-01-01", end: "2026-03-26", observations: 60 }),
        ]}
        categorySlug="crypto-sma"
      />,
    );
    expect(metricCell("CAGR").textContent).toContain("Sortino1.90");
    expect(metricCell("CAGR").textContent).toContain("<1y");
  });

  it("the CAGR starts at 365 covered days, and a shorter record sorts behind it whatever its yearly rate", () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    // Both ends count, so a record from 364 days ago to today covers 365 days.
    const at = (id: string, name: string, first: number, cagr: number) => ({
      ...recordRow({ assetClass: "crypto", start: daysAgo(first), end: daysAgo(0), analytics: { cagr } }),
      id,
      name,
    });
    render(
      <StrategyTable
        strategies={[at(STRATEGY_ID_A, "Short", 363, 0.9), at(STRATEGY_ID_B, "Year", 364, 0.05)]}
        categorySlug="crypto-sma"
      />,
    );
    fireEvent.click(within(screen.getByRole("columnheader", { name: /CAGR/ })).getByRole("button"));
    const [first, second] = Array.from(document.querySelectorAll("tbody tr")).map((tr) => tr.textContent ?? "");
    expect(first).toContain("Year");
    expect(first).toContain("+5.00%");
    expect(second).toContain("Sortino1.90");
    expect(second).not.toContain("90.00%");
  });

  it("a non-crypto row with no stored count and 89 days is withheld (the interim fallback)", () => {
    render(
      <StrategyTable
        strategies={[recordRow({ assetClass: "traditional", start: "2026-01-01", end: "2026-03-30" })]}
        categorySlug="crypto-sma"
      />,
    );
    expect(metricCell("CAGR").textContent).toContain("—");
    expect(metricCell("CAGR").textContent).toContain("89 days so far");
  });

  it("Return %, Max DD and 6 Month on a withheld row keep their stored values", () => {
    render(
      <StrategyTable
        strategies={[recordRow({ assetClass: "crypto", start: "2026-01-01", end: "2026-03-30" })]}
        categorySlug="crypto-sma"
      />,
    );
    expect(metricCell("Return").textContent).toContain("42.00%");
    expect(metricCell("MaxDD").textContent).toContain("12.00%");
    expect(metricCell("Returnlast6months").textContent).toContain("21.00%");
  });

  it("a record of a year or more carries no marker, and a row with no record scalars shows its stored value", () => {
    const { unmount } = render(
      <StrategyTable
        strategies={[recordRow({ assetClass: "crypto", start: "2025-01-01", end: "2026-03-31" })]}
        categorySlug="crypto-sma"
      />,
    );
    expect(metricCell("CAGR").textContent).toBe("+18.00%");
    unmount();
    render(
      <StrategyTable
        strategies={[makeStrategy({ id: STRATEGY_ID_A, name: "Alpha Stellar" })]}
        categorySlug="crypto-sma"
      />,
    );
    expect(metricCell("CAGR").textContent).toBe("+18.00%");
  });
});

// --- Phase 194 plan 06 (D-09): missing sorts last, never matches a filter, the list says how many ---

/** A published row with an explicit Sharpe. `withheld` puts it on a 30-day crypto record (D-15). */
function sharpeRow(
  id: string,
  name: string,
  sharpe: number | null,
  withheld = false,
): StrategyWithAnalytics {
  const s = makeStrategy({ id, name, asset_class: "crypto" });
  s.analytics = makeAnalytics({
    strategy_id: id,
    sharpe,
    ...(withheld
      ? { series_start: "2026-03-02", series_end: "2026-03-31", record_observations: 30 }
      : { series_start: "2024-01-01", series_end: "2026-03-31", record_observations: 800 }),
  });
  return s;
}

const SHARPE_ROWS = () => [
  sharpeRow("22222222-0000-4000-8000-00000000000a", "Rowa", 1.2),
  sharpeRow("22222222-0000-4000-8000-00000000000b", "Rowb", null),
  sharpeRow("22222222-0000-4000-8000-00000000000c", "Rowc", -0.4),
  sharpeRow("22222222-0000-4000-8000-00000000000d", "Rowd", 2.5, true),
];

function rowOrder(): string[] {
  return Array.from(document.querySelectorAll("tbody tr td a[href^='/factsheet/']")).map(
    (a) => a.textContent?.trim() ?? "",
  );
}

async function applyRange(label: string, from: string, to: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /All filters/i }));
  // The label text also names a table header, so take the one whose row holds the two inputs.
  const row = screen
    .getAllByText(label)
    // The label may be a Term trigger (Form A) inside the label span, so climb to the row.
    .map((el) => el.closest("div"))
    .find((p) => p !== null && within(p).queryAllByRole("spinbutton").length === 2)!;
  const [fromInput, toInput] = within(row).getAllByRole("spinbutton");
  if (from !== "") fireEvent.change(fromInput!, { target: { value: from } });
  if (to !== "") fireEvent.change(toInput!, { target: { value: to } });
  await user.click(screen.getByRole("button", { name: /Apply filters/i }));
}

/** Click a column header until it is sorted in `dir` (a new column starts descending, a repeat click flips). */
async function sortColumn(name: RegExp, dir: "ascending" | "descending") {
  const user = userEvent.setup();
  const button = screen.getByRole("button", { name });
  for (let i = 0; i < 3; i += 1) {
    if (button.closest("th")?.getAttribute("aria-sort") === dir) return;
    await user.click(button);
  }
  throw new Error(`could not sort ${name} ${dir}`);
}

describe("StrategyTable - D-09 missing figures sort last and never match a filter (phase 194 plan 06)", () => {
  it("sorts null and withheld Sharpe after every finite value in BOTH directions, keeping their prior order", async () => {
    render(<StrategyTable strategies={SHARPE_ROWS()} categorySlug="crypto-sma" />);
    await sortColumn(/^Sharpe/, "descending");
    expect(rowOrder()).toEqual(["Rowa", "Rowc", "Rowb", "Rowd"]);
    await sortColumn(/^Sharpe/, "ascending");
    // A zero substitution would file the two missing rows between -0.4 and 1.2.
    expect(rowOrder()).toEqual(["Rowc", "Rowa", "Rowb", "Rowd"]);
  });

  it("a Sharpe filter containing 0 still excludes the null row and the withheld row, and the line names them", async () => {
    render(<StrategyTable strategies={SHARPE_ROWS()} categorySlug="crypto-sma" />);
    await applyRange("Sharpe", "-1", "1");
    expect(rowOrder()).toEqual(["Rowc"]);
    // Rowa is out of range by VALUE (1.2 > 1) and is not counted: only the two missing rows are.
    expect(screen.getByTestId("figures-not-shown").textContent).toBe(
      "Not shown: 2 strategies with no figure for Sharpe.",
    );
    expect(screen.getByTestId("figures-not-shown")).toHaveAttribute("role", "status");
    expect(screen.getByTestId("figures-not-shown")).toHaveAttribute("aria-live", "polite");
  });

  it("reads '1 strategy' at one, and the line is absent at zero", async () => {
    const rows = [
      sharpeRow("22222222-0000-4000-8000-00000000000a", "Rowa", 1.2),
      sharpeRow("22222222-0000-4000-8000-00000000000b", "Rowb", null),
    ];
    const { unmount } = render(<StrategyTable strategies={rows} categorySlug="crypto-sma" />);
    expect(screen.queryByTestId("figures-not-shown")).toBeNull();
    await applyRange("Sharpe", "0", "2");
    expect(screen.getByTestId("figures-not-shown").textContent).toBe(
      "Not shown: 1 strategy with no figure for Sharpe.",
    );
    unmount();
    render(
      <StrategyTable
        strategies={[sharpeRow("22222222-0000-4000-8000-00000000000a", "Rowa", 1.2)]}
        categorySlug="crypto-sma"
      />,
    );
    await applyRange("Sharpe", "5", "9");
    expect(screen.queryByTestId("figures-not-shown")).toBeNull();
  });

  it("a filter that empties the table shows the empty message with the line beneath it", async () => {
    render(<StrategyTable strategies={SHARPE_ROWS()} categorySlug="crypto-sma" />);
    await applyRange("Sharpe", "5", "9");
    const empty = screen.getByText(/No strategies match your filters\./).closest("td")!;
    expect(empty.textContent).toContain("Not shown: 2 strategies with no figure for Sharpe.");
    expect(document.querySelectorAll('[data-testid="figures-not-shown"]')).toHaveLength(1);
  });

  it("Min Track Record reads the record's own span: start_date plays no part and a row with no record is named", async () => {
    // start_date is filled by nothing in production, so the old filter emptied every list.
    const rows = SHARPE_ROWS().map((s) => ({ ...s, start_date: null }));
    rows[1]!.analytics = makeAnalytics({ strategy_id: rows[1]!.id, series_start: null, series_end: null });
    render(<StrategyTable strategies={rows} categorySlug="crypto-sma" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /All Filters/i }));
    await user.selectOptions(screen.getByLabelText("Minimum track record"), "365");
    await user.click(screen.getByRole("button", { name: /Apply filters/i }));
    // Rowd has 30 days (out by value), Rowb has no record (missing).
    expect(rowOrder().sort()).toEqual(["Rowa", "Rowc"]);
    expect(screen.getByTestId("figures-not-shown").textContent).toBe(
      "Not shown: 1 strategy with no figure for Track.",
    );
  });

  it("a missing AUM never matches an AUM range and sorts last, not as zero", async () => {
    const withAum = (id: string, name: string, aum: number | null) => {
      const s = makeStrategy({ id, name, aum });
      s.analytics = makeAnalytics({ strategy_id: id });
      return s;
    };
    const rows = [
      withAum("22222222-0000-4000-8000-00000000000a", "Rowa", 5_000_000),
      withAum("22222222-0000-4000-8000-00000000000b", "Rowb", null),
      withAum("22222222-0000-4000-8000-00000000000c", "Rowc", 1_000_000),
    ];
    const { unmount } = render(<StrategyTable strategies={rows} categorySlug="crypto-sma" />);
    await sortColumn(/^AUM/, "descending");
    expect(rowOrder()).toEqual(["Rowa", "Rowc", "Rowb"]);
    await sortColumn(/^AUM/, "ascending");
    expect(rowOrder()).toEqual(["Rowc", "Rowa", "Rowb"]);
    unmount();
    render(<StrategyTable strategies={rows} categorySlug="crypto-sma" />);
    await applyRange("AUM ($)", "0", "10000000");
    expect(rowOrder()).toEqual(["Rowa", "Rowc"]);
    expect(screen.getByTestId("figures-not-shown").textContent).toBe(
      "Not shown: 1 strategy with no figure for AUM.",
    );
  });

  it("grid mode obeys the same missing-last rule", async () => {
    const user = userEvent.setup();
    render(<StrategyTable strategies={SHARPE_ROWS()} categorySlug="crypto-sma" />);
    await user.click(screen.getByRole("button", { name: /Grid view/i }));
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "sharpe" } });
    fireEvent.change(screen.getByLabelText("Sort direction"), { target: { value: "asc" } });
    const names = () =>
      Array.from(document.querySelectorAll("a"))
        .map((a) => a.textContent ?? "")
        .filter((t) => /Row[abcd]/.test(t));
    const asc = names();
    expect(asc[0]).toContain("Rowc");
    expect(asc[1]).toContain("Rowa");
    fireEvent.change(screen.getByLabelText("Sort direction"), { target: { value: "desc" } });
    const desc = names();
    expect(desc[0]).toContain("Rowa");
    expect(desc[1]).toContain("Rowc");
  });

  it("the withheld Sharpe and Volatility cells print a toneless dash while the same row's Return %, Max DD and 6 Month keep their values", () => {
    render(<StrategyTable strategies={[SHARPE_ROWS()[3]]} categorySlug="crypto-sma" />);
    for (const label of ["Sharpe", "Volatility"]) {
      const cell = metricCell(label);
      expect(cell.textContent).toContain("—");
      expect(cell.textContent).toContain("Withheld until the record reaches 90 days (30 days so far).");
      expect(cell.className).toContain("text-text-muted");
    }
    expect(metricCell("Return").textContent).toContain("42.00%");
    expect(metricCell("MaxDD").textContent).toContain("12.00%");
    expect(metricCell("Returnlast6months").textContent).toContain("21.00%");
  });
});
