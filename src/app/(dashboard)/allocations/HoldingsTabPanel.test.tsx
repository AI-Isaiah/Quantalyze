import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

/**
 * v0.15.7.0 / F4b — HoldingsTabPanel revoked-status join (regression coverage
 * for the deleted T12b that lived in AllocationDashboard.revoked-holdings.test.tsx).
 *
 * Contract under test: HoldingsTabPanel joins `props.apiKeys`
 * (api_key.id → sync_status) onto `props.holdingsSummary` (api_key_id) so each
 * spot position carries the correct `source_key_sync_status`. F4b moved spot
 * positions to the secondary "Positions" section, rendered via the
 * legacy `HoldingsTable` mode (the `holdings` prop), so the resolved status now
 * lives on `HoldingRow.source_key_sync_status` rather than the design-mode
 * `revokedStatusByHoldingId` map. The join must:
 *
 *   1. Resolve `revoked` for a holding whose api_key_id points to a
 *      revoked apiKey row.
 *   2. Resolve `complete` for a holding whose api_key_id points to a
 *      complete apiKey row.
 *   3. Default to `unknown` when api_key_id is null OR the FK doesn't
 *      resolve (defensive — RESTRICT FK should prevent the latter).
 *
 * The panel now renders `HoldingsTable` twice — once in strategy-row mode
 * (Section 1, `strategyRows`) and once in legacy mode (Section 2, `holdings`).
 * The stub serializes whichever prop is present so the test can pick the
 * legacy (`holdings`) render and assert the per-holding sync status.
 */

vi.mock("./components/HoldingsTable", () => ({
  HoldingsTable: (props: {
    strategyRows?: unknown[];
    holdings?: { id: string; source_key_sync_status: string }[];
  }) =>
    props.holdings ? (
      <div
        data-testid="holdings-table-legacy"
        data-holdings={JSON.stringify(props.holdings)}
      />
    ) : (
      <div data-testid="holdings-table-strategies" />
    ),
}));

// Phase 100 / 100-04 — the OptimizerPanel mounts the shared PortfolioOptimizer
// via next/dynamic (it calls useRouter). Stub it to a marker so the panel
// renders without the app-router context; the wave-2 wiring under test is the
// SECTION placement + honest-empty + the suggestedIds cross-link, none of which
// depend on the shared component's internals.
vi.mock("@/components/portfolio/PortfolioOptimizer", () => ({
  default: () => <div data-testid="portfolio-optimizer-mock" />,
}));

import { HoldingsTabPanel } from "./HoldingsTabPanel";
import { EMPTY_EXPOSURE } from "./lib/exposure-props";
import { buildHoldingRef } from "./lib/holding-outcome-adapter";

const REVOKED_HOLDING = {
  symbol: "BTC",
  quantity: 1.5,
  mark_price_usd: 60_000,
  value_usd: 90_000,
  venue: "binance",
  holding_type: "spot" as const,
  api_key_id: "key-revoked",
};

const ACTIVE_HOLDING = {
  symbol: "ETH",
  quantity: 10,
  mark_price_usd: 3000,
  value_usd: 30_000,
  venue: "coinbase",
  holding_type: "spot" as const,
  api_key_id: "key-complete",
};

const ORPHAN_HOLDING = {
  symbol: "SOL",
  quantity: 100,
  mark_price_usd: 100,
  value_usd: 10_000,
  venue: "kraken",
  holding_type: "spot" as const,
  api_key_id: null,
};

const STUB_PAYLOAD = {
  portfolio: null,
  analytics: null,
  apiKeys: [
    {
      id: "key-revoked",
      sync_status: "revoked",
      exchange: "binance",
      label: "BNB key",
    },
    {
      id: "key-complete",
      sync_status: "complete",
      exchange: "coinbase",
      label: "CB key",
    },
  ],
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  outcomes: [],
  holdingsSummary: [REVOKED_HOLDING, ACTIVE_HOLDING, ORPHAN_HOLDING],
  snapshotCount: 30,
  allKeysStale: false,
  lastSyncAt: null,
  hasSyncing: false,
  equityDailyPoints: [],
  activeVenues: [],
  flaggedHoldings: [],
  matchDecisionsByHoldingRef: {},
  strategies: [],
  exposure: EMPTY_EXPOSURE,
};

function renderPanel() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { container } = render(<HoldingsTabPanel {...(STUB_PAYLOAD as any)} />);
  const stub = container.querySelector("[data-testid='holdings-table-legacy']");
  expect(stub).not.toBeNull();
  const raw = stub!.getAttribute("data-holdings");
  const rows = JSON.parse(raw ?? "[]") as {
    id: string;
    source_key_sync_status: string;
  }[];
  // Build ref → source_key_sync_status for the assertions.
  const map: Record<string, string> = {};
  for (const r of rows) map[r.id] = r.source_key_sync_status;
  return map;
}

describe("HoldingsTabPanel — source_key_sync_status join (T12b regression)", () => {
  it("revoked apiKey → 'revoked' on the spot holding row", () => {
    const map = renderPanel();
    const ref = `${buildHoldingRef(REVOKED_HOLDING)}#${REVOKED_HOLDING.api_key_id}`;
    expect(map[ref]).toBe("revoked");
  });

  it("complete apiKey → 'complete' on the spot holding row", () => {
    const map = renderPanel();
    const ref = `${buildHoldingRef(ACTIVE_HOLDING)}#${ACTIVE_HOLDING.api_key_id}`;
    expect(map[ref]).toBe("complete");
  });

  it("holding with null api_key_id → 'unknown' (defensive default)", () => {
    const map = renderPanel();
    const ref = `${buildHoldingRef(ORPHAN_HOLDING)}#${ORPHAN_HOLDING.api_key_id}`;
    expect(map[ref]).toBe("unknown");
  });
});

// ── Phase 100 / 100-04 (PI-04 + PI-05) — Watchlist & Optimizer + Notes
//    sections mount BELOW the Phase-99 exposure trio. ──────────────────────────
const P100_BASE = {
  portfolio: null,
  analytics: null,
  apiKeys: [],
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  outcomes: [],
  holdingsSummary: [],
  snapshotCount: 0,
  allKeysStale: false,
  lastSyncAt: null,
  hasSyncing: false,
  equityDailyPoints: [],
  activeVenues: [],
  flaggedHoldings: [],
  matchDecisionsByHoldingRef: {},
  strategies: [],
  mandate: null,
  exposure: EMPTY_EXPOSURE,
};

const EMPTY_OPTIMIZER = {
  portfolios: [],
  defaultPortfolioId: null,
  initialSuggestions: null,
  computedAt: null,
  computationStatus: null,
};

function makeFavorite(id: string, name: string) {
  return {
    strategy_id: id,
    name,
    slug: name.toLowerCase(),
    trust_tier: null,
    created_at: "2026-07-01T00:00:00.000Z",
  };
}

function makeSuggestion(id: string) {
  return {
    strategy_id: id,
    strategy_name: id,
    corr_with_portfolio: 0.1,
    sharpe_lift: 0.2,
    dd_improvement: 0.3,
    score: 0.9,
  };
}

function renderP100(props: Record<string, unknown>) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return render(<HoldingsTabPanel {...(props as any)} />);
}

describe("HoldingsTabPanel — Watchlist/Optimizer + Notes (100-04 wiring)", () => {
  it("mounts Positions → Exposure → Outcomes → Watchlist & Optimizer → Notes in order", () => {
    // WHY (198 D-02): "what do I hold?" is the Holdings question, so Positions
    // sits second, right under Strategies, and nothing was deleted: the retired
    // Outcomes tab's content has its own section after Exposure.
    const { container } = renderP100({
      ...P100_BASE,
      favorites: [],
      optimizer: EMPTY_OPTIMIZER,
      note: { initialContent: "", initialLastSavedAt: null },
    });
    const panel = container.querySelector('[data-tab-panel="holdings"]')!;
    const sectionHeadings = Array.from(panel.children)
      .filter((el) => el.tagName === "SECTION")
      .map((s) => s.querySelector("h2")?.textContent)
      .filter((t): t is string => typeof t === "string");
    expect(sectionHeadings).toEqual([
      "Positions",
      "Exposure",
      "Outcomes",
      "Watchlist & Optimizer",
      "Notes", // DashboardNoteCard owns its own h2
    ]);
    // Notes is the last landmark; no element is still called "Exchange Positions".
    const sections = Array.from(panel.children).filter((el) => el.tagName === "SECTION");
    expect(sections[sections.length - 1].getAttribute("aria-label")).toBe("Notes");
    expect(container.textContent ?? "").not.toContain("Exchange Positions");
    // Strategies (the first child) comes before Positions.
    expect(panel.children[0].tagName).not.toBe("SECTION");

    // Both new sections are real aria landmarks. (Matched via getAttribute — a
    // literal `&` in a CSS attribute selector trips jsdom's selector parser.)
    const sectionLabels = Array.from(container.querySelectorAll("section")).map(
      (s) => s.getAttribute("aria-label"),
    );
    expect(sectionLabels).toContain("Watchlist & Optimizer");
    expect(sectionLabels).toContain("Notes");
  });

  it("SC-4: the Phase-99 Exposure section is unchanged and still precedes the new sections", () => {
    const { container } = renderP100({
      ...P100_BASE,
      favorites: [],
      optimizer: EMPTY_OPTIMIZER,
      note: { initialContent: "", initialLastSavedAt: null },
    });
    const exposure = container.querySelector('section[aria-label="Exposure"]');
    expect(exposure).not.toBeNull();
    // Its heading is a top-level h2 "Exposure" (the page's h1 is "My allocation").
    expect(exposure!.querySelector("h2")?.textContent).toBe("Exposure");
  });

  it("the Holdings tab's headings never skip a level below the page h1 (axe heading-order)", () => {
    // WHY: PR #1564 e2e-seeded failed axe `heading-order` because the first
    // heading after the h1 was an h3 and the Exposure cards were h4 under it.
    // Every section heading is an h2 and every nested heading is at most one
    // level deeper than the heading before it.
    const { container } = renderP100({
      ...P100_BASE,
      favorites: [],
      optimizer: EMPTY_OPTIMIZER,
      note: { initialContent: "", initialLastSavedAt: null },
    });
    const panel = container.querySelector('[data-tab-panel="holdings"]')!;
    const levels = Array.from(panel.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((h) =>
      Number(h.tagName.slice(1)),
    );
    expect(levels.length).toBeGreaterThan(5);
    // The page h1 sits above the panel, so the first heading must be an h2.
    expect(levels[0]).toBe(2);
    levels.forEach((lvl, i) => {
      const prev = i === 0 ? 1 : levels[i - 1];
      expect(lvl, `heading #${i} jumps h${prev} -> h${lvl}`).toBeLessThanOrEqual(prev + 1);
    });
    // Every section heading the panel owns is an h2.
    const h2Text = Array.from(panel.querySelectorAll("h2")).map((h) => h.textContent);
    for (const t of ["Positions", "Exposure", "Outcomes", "Watchlist & Optimizer", "Notes"]) {
      expect(h2Text, `${t} is an h2`).toContain(t);
    }
  });

  it("renders honest-empty states for all three sections with zero fabricated rows", () => {
    const { container, getByPlaceholderText } = renderP100({
      ...P100_BASE,
      favorites: [],
      optimizer: EMPTY_OPTIMIZER,
      note: { initialContent: "", initialLastSavedAt: null },
    });
    const text = container.textContent ?? "";
    // Watchlist honest-empty.
    expect(text).toContain("No strategies on your watchlist yet.");
    // Optimizer 0-portfolio honest gate (copy updated in Phase 116-02 — the
    // remedy now deep-links the allocator connect-exchange path instead of the
    // manager-only /portfolios dead-end; ADDALLOC-04).
    expect(text).toContain("Simulate Impact needs a live allocation");
    // Notes: placeholder present, no rendered preview (empty content).
    expect(
      getByPlaceholderText(/Add a private note about your allocation — markdown supported/i),
    ).toBeTruthy();
    // Zero favorites rows fabricated (the watchlist table only renders with rows).
    expect(
      container.querySelector('[data-testid="watchlist-name"]'),
    ).toBeNull();
    // No suggested chip when there is nothing to cross-link.
    expect(container.querySelector('[data-testid="suggested-chip"]')).toBeNull();
  });

  it("cross-links suggestedIds: a favorite present in optimizer.initialSuggestions gets a Suggested chip", () => {
    const { container } = renderP100({
      ...P100_BASE,
      favorites: [makeFavorite("s-alpha", "Alpha"), makeFavorite("s-beta", "Beta")],
      optimizer: {
        portfolios: [{ id: "p1", name: "Core", created_at: "2026-06-01T00:00:00.000Z" }],
        defaultPortfolioId: "p1",
        // Only Alpha is a live optimizer suggestion → only Alpha is "Suggested".
        initialSuggestions: [makeSuggestion("s-alpha")],
        computedAt: "2026-07-01T00:00:00.000Z",
        computationStatus: "complete" as const,
      },
      note: { initialContent: "", initialLastSavedAt: null },
    });
    const chips = container.querySelectorAll('[data-testid="suggested-chip"]');
    expect(chips.length).toBe(1);
  });

  it("empty optimizer.initialSuggestions → no Suggested chips (honest, [] cross-link)", () => {
    const { container } = renderP100({
      ...P100_BASE,
      favorites: [makeFavorite("s-alpha", "Alpha")],
      optimizer: EMPTY_OPTIMIZER,
      note: { initialContent: "", initialLastSavedAt: null },
    });
    expect(container.querySelector('[data-testid="suggested-chip"]')).toBeNull();
  });
});

// Phase 170.2 (SC-1, UI-SPEC H-1, H-2) — a cheap class guard; the seeded
// SC1-HOLDINGS e2e is the proof. `grid` with no template declares an implicit
// `auto` track, which sizes to the widest table's MIN-CONTENT, so each
// ResponsiveTable scroller grows with its table and #main-content scrolls
// sideways instead. RESEARCH measured that fixing only the root leaves the
// nested section grids blowing out, so all four carry `grid-cols-1`
// (`minmax(0, 1fr)`). Notes is not a grid and stays as it was.
describe("HoldingsTabPanel — grid tracks have a zero minimum (SC-1 H-1, H-2)", () => {
  function renderEmpty() {
    return renderP100({
      ...P100_BASE,
      favorites: [],
      optimizer: EMPTY_OPTIMIZER,
      note: { initialContent: "", initialLastSavedAt: null },
    });
  }
  const classesOf = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

  it("the root panel grid declares grid-cols-1", () => {
    const { container } = renderEmpty();
    const root = container.querySelector('[data-tab-panel="holdings"]');
    expect(root).not.toBeNull();
    expect(classesOf(root)).toContain("grid");
    expect(classesOf(root)).toContain("grid-cols-1");
  });

  it.each(["Exposure", "Watchlist & Optimizer"])(
    "the %s section grid declares grid-cols-1",
    (label) => {
      const { container } = renderEmpty();
      // getAttribute match: a literal `&` in a CSS attribute selector trips jsdom.
      const section = Array.from(container.querySelectorAll("section")).find(
        (s) => s.getAttribute("aria-label") === label,
      );
      expect(section, `${label} section missing`).toBeDefined();
      expect(classesOf(section!)).toContain("grid");
      expect(classesOf(section!)).toContain("grid-cols-1");
    },
  );

  it.each(["Positions", "Outcomes"])("the %s section grid declares grid-cols-1", (heading) => {
    const { container } = renderEmpty();
    const section = Array.from(container.querySelectorAll("section")).find(
      (s) => s.querySelector("h2")?.textContent === heading,
    );
    expect(section, `${heading} section missing`).toBeDefined();
    expect(classesOf(section!)).toContain("grid");
    expect(classesOf(section!)).toContain("grid-cols-1");
  });

  it("the Positions and Outcomes sections are landmarks labelled by their own headings", () => {
    // WHY (198 D-02): the legacy ?tab=outcomes alias scrolls to #outcomes, and
    // a screen reader reaches each section by its name.
    const { container } = renderEmpty();
    for (const [id, heading, headingId] of [
      ["positions", "Positions", "holdings-positions-heading"],
      ["outcomes", "Outcomes", "holdings-outcomes-heading"],
    ]) {
      const section = container.querySelector(`section#${id}`);
      expect(section, `#${id} missing`).not.toBeNull();
      expect(section!.getAttribute("aria-labelledby")).toBe(headingId);
      const h = container.querySelector(`#${headingId}`);
      expect(h?.textContent).toBe(heading);
    }
    // The retired Outcomes tab's content is inside the section, with its own empty state.
    expect(
      container.querySelector('section#outcomes [data-tab-panel="outcomes"]'),
    ).not.toBeNull();
  });

  it("the Notes section is untouched (no grid)", () => {
    const { container } = renderEmpty();
    const notes = Array.from(container.querySelectorAll("section")).find(
      (s) => s.getAttribute("aria-label") === "Notes",
    );
    expect(notes).toBeDefined();
    expect(classesOf(notes!)).not.toContain("grid");
  });
});
