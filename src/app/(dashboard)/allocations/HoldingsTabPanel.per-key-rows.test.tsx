import {
  afterEach,
  beforeEach,
  describe,
  it,
  expect,
  vi,
  type MockInstance,
} from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

/**
 * Phase 170.4 D-08 ("One Key is One Strategy"). Plan 07 made the payload one
 * row per key: two keys that each hold BTC are two rows, and their dollars sum.
 * The tables must keep them two rows too. Before this plan a row's id was the
 * venue:symbol:type ref alone, so the two BTC rows shared a React key and one
 * note-expansion state, and neither named the key it came from.
 *
 * Hand-typed fixture (no figure is computed by the code under test):
 *   key-a Binance "Main":  spot BTC 40000, BTC-PERP long  30000 notional, +1200 P&L
 *   key-b Binance "Hedge": spot BTC 25000, BTC-PERP short 10000 notional,  -300 P&L
 */

// The Optimizer mounts the shared PortfolioOptimizer via next/dynamic; no
// portfolios here, so it never mounts, but the stub keeps the import cheap.
vi.mock("@/components/portfolio/PortfolioOptimizer", () => ({
  default: () => <div data-testid="portfolio-optimizer-mock" />,
}));

// The unmatched-flag list (292-06 arm) mounts a banner that reads the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { HoldingsTabPanel } from "./HoldingsTabPanel";
import { EMPTY_EXPOSURE } from "./lib/exposure-props";
import { UNTRUSTED_KEY_SET_NOUN } from "@/lib/closed-sets";

const spot = (api_key_id: string, value_usd: number) => ({
  symbol: "BTC",
  quantity: 1,
  mark_price_usd: value_usd,
  value_usd,
  venue: "binance",
  holding_type: "spot" as const,
  api_key_id,
  side: "flat" as const,
  entry_price: null,
  unrealized_pnl_usd: null,
});

const perp = (
  api_key_id: string,
  side: "long" | "short",
  value_usd: number,
  unrealized_pnl_usd: number,
) => ({
  symbol: "BTC-PERP",
  quantity: 1,
  mark_price_usd: 100,
  value_usd,
  venue: "binance",
  holding_type: "derivative" as const,
  api_key_id,
  side,
  entry_price: 90,
  unrealized_pnl_usd,
});

const KEYS = [
  { id: "key-a", sync_status: "complete", exchange: "binance", label: "Main" },
  { id: "key-b", sync_status: "complete", exchange: "binance", label: "Hedge" },
];

/** Fields a test adds to the panel's payload (292-06: the departed keys' rows, flags). */
type PayloadExtra = { departedHoldings?: unknown[]; flaggedHoldings?: unknown[] };

function payload(holdingsSummary: unknown[], apiKeys: unknown[] = KEYS, extra: PayloadExtra = {}) {
  return {
    portfolio: null,
    analytics: null,
    apiKeys,
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    outcomes: [],
    holdingsSummary,
    departedHoldings: extra.departedHoldings,
    snapshotCount: 30,
    allKeysStale: false,
    lastSyncAt: null,
    hasSyncing: false,
    equityDailyPoints: [],
    activeVenues: [],
    flaggedHoldings: extra.flaggedHoldings ?? [],
    matchDecisionsByHoldingRef: {},
    strategies: [],
    exposure: EMPTY_EXPOSURE,
  };
}

const TWO_KEY_BOOK = [
  spot("key-a", 40_000),
  spot("key-b", 25_000),
  perp("key-a", "long", 30_000, 1_200),
  perp("key-b", "short", 10_000, -300),
];

function renderPanel(book: unknown[], apiKeys?: unknown[], extra?: PayloadExtra) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return render(<HoldingsTabPanel {...(payload(book, apiKeys, extra) as any)} />);
}

function section(heading: string): HTMLElement {
  return screen
    .getByRole("heading", { name: heading })
    .closest("section") as HTMLElement;
}

function bodyRows(root: HTMLElement): HTMLElement[] {
  return within(root)
    .getAllByRole("row")
    .filter((r) => r.closest("tbody") !== null);
}

/** The body row whose key caption reads `caption`. Departed rows render after
 *  live ones (292-06), so a row is found by its key and never by position. */
function rowOfKey(root: HTMLElement, caption: string): HTMLElement {
  const row = bodyRows(root).find(
    (r) => within(r).queryByTestId("holding-key-label")?.textContent === caption,
  );
  if (row === undefined) throw new Error(`no row captioned ${caption}`);
  return row;
}

describe("HoldingsTabPanel, each key's position is its own named row (D-08)", () => {
  let errorSpy: MockInstance<typeof console.error>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // HoldingNoteRow reads its note on mount; nothing is saved here.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })),
    );
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("shows two BTC rows on Holdings and two BTC-PERP rows on Open Positions, each captioned with its key", () => {
    renderPanel(TWO_KEY_BOOK);

    const holdings = bodyRows(section("Holdings"));
    expect(holdings).toHaveLength(2);
    const holdingCaptions = within(section("Holdings"))
      .getAllByTestId("holding-key-label")
      .map((el) => el.textContent);
    expect(holdingCaptions).toEqual(["Binance — Main", "Binance — Hedge"]);

    const positions = bodyRows(section("Open Positions"));
    expect(positions).toHaveLength(2);
    const positionCaptions = within(section("Open Positions"))
      .getAllByTestId("holding-key-label")
      .map((el) => el.textContent);
    expect(positionCaptions).toEqual(["Binance — Main", "Binance — Hedge"]);
  });

  it("gives the two keys' rows distinct React keys (no duplicate-key warning)", () => {
    renderPanel(TWO_KEY_BOOK);
    const duplicateKeyWarnings = errorSpy.mock.calls.filter((call) =>
      call.some(
        (arg: unknown) =>
          typeof arg === "string" &&
          arg.includes("children with the same key"),
      ),
    );
    expect(duplicateKeyWarnings).toEqual([]);
  });

  it("expands the note of one BTC row without expanding the other", () => {
    renderPanel(TWO_KEY_BOOK);
    const noteButtons = within(section("Holdings")).getAllByRole("button", {
      name: "Add note for BTC spot",
    });
    expect(noteButtons).toHaveLength(2);
    fireEvent.click(noteButtons[0]);
    expect(noteButtons[0].getAttribute("aria-expanded")).toBe("true");
    expect(noteButtons[1].getAttribute("aria-expanded")).toBe("false");
    // Exactly one note sub-row opened, directly under the clicked row.
    expect(document.querySelectorAll("[id^='note-row-']")).toHaveLength(1);
  });

  it("sums both keys' unrealized P&L in the Open Positions footer", () => {
    renderPanel(TWO_KEY_BOOK);
    // +1200 (key-a) and -300 (key-b) = +900.
    expect(
      within(section("Open Positions")).getByText("+$900.00"),
    ).toBeTruthy();
  });

  it("shows no caption, and never a raw key id, for a row whose key is not in the key list", () => {
    renderPanel(
      [spot("key-gone", 7_000), perp("key-gone", "long", 3_000, 50)],
      KEYS,
    );
    expect(bodyRows(section("Holdings"))).toHaveLength(1);
    expect(bodyRows(section("Open Positions"))).toHaveLength(1);
    expect(screen.queryAllByTestId("holding-key-label")).toHaveLength(0);
    expect(document.body.textContent).not.toContain("key-gone");
  });
  // 167.1.1 D-02 (K1). A soft-disconnected key's dollars are disclosed exactly
  // like an untrusted key's: one chip, struck-through figures, filtered and
  // counted by the toggle. Fixture is hand-typed; key-a is disconnected, key-b
  // is a connected "complete" control in the same render.
  describe("167.1.1 D-02: a soft-disconnected key on the Holdings tab", () => {
    const DISCONNECTED_KEYS = [
      {
        id: "key-a",
        sync_status: "complete",
        exchange: "binance",
        label: "Main",
        disconnected_at: "2026-10-01T00:00:00Z",
      },
      {
        id: "key-b",
        sync_status: "complete",
        exchange: "binance",
        label: "Hedge",
        disconnected_at: null,
      },
    ];
    // Since EXPO-04 (292-04) the read keeps a departed key's rows out of
    // `holdingsSummary`: key-a's disconnected row arrives in `departedHoldings`,
    // and only the connected key-b's row is in the live book.
    const BOOK = [spot("key-b", 25_000)];
    const DEPARTED = [spot("key-a", 40_000)];

    it("chips the disconnected key's row once and strikes its figures; the connected row has neither", () => {
      renderPanel(BOOK, DISCONNECTED_KEYS, { departedHoldings: DEPARTED });
      const disconnectedRow = rowOfKey(section("Holdings"), "Binance — Main");
      const connectedRow = rowOfKey(section("Holdings"), "Binance — Hedge");
      expect(disconnectedRow.getAttribute("data-departed")).toBe("true");
      expect(connectedRow.hasAttribute("data-departed")).toBe(false);
      expect(within(disconnectedRow).getAllByText("Key disconnected")).toHaveLength(1);
      expect(within(disconnectedRow).getByText("$40,000").className).toContain(
        "line-through",
      );
      expect(within(connectedRow).queryByText("Key disconnected")).toBeNull();
      expect(within(connectedRow).getByText("$25,000").className).not.toContain(
        "line-through",
      );
    });

    it("hides the disconnected row with the toggle off and counts it in the footer (singular)", () => {
      renderPanel(BOOK, DISCONNECTED_KEYS, { departedHoldings: DEPARTED });
      fireEvent.click(
        screen.getByLabelText("Show holdings from keys needing attention"),
      );
      expect(bodyRows(section("Holdings"))).toHaveLength(1);
      expect(
        within(bodyRows(section("Holdings"))[0]).getByTestId("holding-key-label")
          .textContent,
      ).toBe("Binance — Hedge");
      expect(
        within(section("Holdings")).getByText(
          /1 holding hidden from keys needing attention/,
        ),
      ).toBeTruthy();
    });
  });
  // 292-06 (EXPO-04). A departed key's rows are shown under the toggle, flagged
  // and dated like any shown row, and every site that follows the toggle reads
  // the one predicate (D-16).
  describe("292-06: a departed key's rows under the toggle", () => {
    const DEPARTED_KEYS = [
      { id: "key-a", sync_status: "complete", exchange: "binance", label: "Main" },
      { id: "key-d", sync_status: "revoked", exchange: "binance", label: "Old" },
    ];
    const LIVE = [spot("key-a", 40_000)];
    const DEPARTED_SPOT = { ...spot("key-d", 25_000), symbol: "ETH", asof: "2026-08-04" };
    const DEPARTED_PERP = {
      ...perp("key-d", "short", 10_000, -300),
      symbol: "ETH-PERP",
      asof: "2026-08-04",
    };
    const ETH_FLAG = {
      venue: "binance",
      symbol: "ETH",
      holding_type: "spot",
      value_usd: 25_000,
      top_candidate_strategy_id: "cand-eth",
      top_candidate_name: "Cand ETH",
      top_candidate_composite: 70,
      breach_reasons: ["max_weight"],
    };
    const ETH_ROW = 'holding:binance:ETH:spot#key-d';
    const rowEl = (id: string) =>
      document.querySelector(`[data-position-row="${id}"]`) as HTMLElement | null;
    const showToggle = () =>
      screen.getByLabelText(`Show holdings from ${UNTRUSTED_KEY_SET_NOUN}`);

    it("a flag on a departed row marks it while shown and moves to the list when hidden", () => {
      renderPanel(LIVE, DEPARTED_KEYS, {
        departedHoldings: [DEPARTED_SPOT],
        flaggedHoldings: [ETH_FLAG],
      });
      // Shown: the row carries the chip and the action, and no list is mounted.
      const row = rowEl(ETH_ROW) as HTMLElement;
      expect(within(row).getByText("Flagged")).toBeTruthy();
      expect(screen.queryByText("Candidate Strategy")).toBeNull();

      // Hidden: the row leaves the table and the flag is carried by the list,
      // never dropped.
      fireEvent.click(showToggle());
      expect(rowEl(ETH_ROW)).toBeNull();
      const list = screen.getByText("Candidate Strategy").closest("table") as HTMLElement;
      expect(within(list).getByText("ETH")).toBeTruthy();
    });

    it("every shown departed row is dated", () => {
      renderPanel(LIVE, DEPARTED_KEYS, {
        departedHoldings: [DEPARTED_SPOT, DEPARTED_PERP],
      });
      expect(
        screen.getAllByTestId("holdings-read-day-note").map((n) => n.textContent),
      ).toEqual(["Spot holdings from the Binance key Old are as last read on Aug\u00a04,\u00a02026: ETH."]);
      expect(
        screen.getAllByTestId("open-positions-read-day-note").map((n) => n.textContent),
      ).toEqual(["Positions from the Binance key Old are as last read on Aug\u00a04,\u00a02026: ETH-PERP."]);

      // With the toggle off no table shows them, so no note names them.
      fireEvent.click(showToggle());
      expect(screen.queryAllByTestId("holdings-read-day-note")).toHaveLength(0);
      expect(screen.queryAllByTestId("open-positions-read-day-note")).toHaveLength(0);
    });

    it("the toggle hides and counts a departed Open Positions row with the spot row", () => {
      renderPanel(LIVE, DEPARTED_KEYS, {
        departedHoldings: [DEPARTED_SPOT, DEPARTED_PERP],
      });
      expect(bodyRows(section("Open Positions"))).toHaveLength(1);
      fireEvent.click(showToggle());
      // Neither table lists its departed row, and each says it hid one.
      expect(bodyRows(section("Holdings"))).toHaveLength(1);
      expect(within(section("Holdings")).getByText(/1 holding hidden from/)).toBeTruthy();
      expect(within(section("Open Positions")).queryAllByRole("row", { name: /ETH-PERP/ })).toHaveLength(0);
      expect(within(section("Open Positions")).getByText(/1 holding hidden from/)).toBeTruthy();
    });
  });
});
