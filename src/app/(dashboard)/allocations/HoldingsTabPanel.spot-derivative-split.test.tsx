import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

/**
 * Regression — 2026-05-20 spot/derivative split.
 *
 * Bug shape: a derivative position appeared as a second "holding" row in
 * the Holdings table, alongside spot USDT, with the derivative's notional
 * (CCXT `size_usd`, written to `allocator_holdings.value_usd`) shown as
 * its "value". This conflates two semantics:
 *
 *   - spot.value_usd        = qty × mark_price  → IS the equity contribution
 *   - derivative.value_usd  = size_usd notional → is NOT the equity
 *     contribution; the actual equity contribution is `unrealized_pnl_usd`
 *
 * Result: a leveraged perp swamped the weight denominator and inflated
 * apparent allocation. The equity-curve chart (computed in Python) was
 * always correct — the bug was purely in the dashboard holdings panel.
 *
 * Fix: partition holdingsSummary into spot (→ HoldingsTable) and
 * derivative (→ OpenPositionsTable) at the panel boundary. This test
 * encodes the invariant: a derivative row MUST NOT reach the spot
 * HoldingsTable, and its `unrealized_pnl_usd` MUST be the one surfaced as
 * the equity contribution on OpenPositionsTable.
 *
 * F4b: spot positions now render via the legacy `HoldingsTable` mode (the
 * `holdings` prop, `HoldingRow` shape with `value_usd`) in the secondary
 * "Exchange Positions" section. The panel renders `HoldingsTable` twice —
 * strategy-row mode (Section 1) + legacy spot mode (Section 2) — so the stub
 * picks the `holdings` render.
 */

// Both child components stubbed so we can inspect the props each receives
// without depending on their internal rendering. Props are serialized to
// JSON on a data attribute and read back in the assertions.
vi.mock("./components/HoldingsTable", () => ({
  HoldingsTable: (props: {
    strategyRows?: unknown[];
    holdings?: Array<{ symbol: string; value_usd: number }>;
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

vi.mock("./components/OpenPositionsTable", () => ({
  OpenPositionsTable: (props: {
    rows?: Array<{
      symbol: string;
      notional_usd: number;
      unrealized_pnl_usd: number | null;
      side: string;
    }>;
  }) => (
    <div
      data-testid="open-positions-table-stub"
      data-rows={JSON.stringify(props.rows ?? [])}
    />
  ),
}));

import { HoldingsTabPanel } from "./HoldingsTabPanel";
import { EMPTY_EXPOSURE } from "./lib/exposure-props";

const SPOT_USDT = {
  symbol: "USDT",
  quantity: 1_000,
  mark_price_usd: 1,
  value_usd: 1_000,
  venue: "binance",
  holding_type: "spot" as const,
  api_key_id: "key-1",
  side: "flat" as const,
  entry_price: null,
  unrealized_pnl_usd: null,
};

/** A leveraged perp: 500k notional, but only +250 USD unrealized PnL. */
const PERP_ETH = {
  symbol: "ETHUSDT",
  quantity: 200,
  mark_price_usd: 2_500,
  value_usd: 500_000, // notional — MUST NOT be the equity contribution
  venue: "binance",
  holding_type: "derivative" as const,
  api_key_id: "key-1",
  side: "long" as const,
  entry_price: 2_498.75,
  unrealized_pnl_usd: 250,
};

const PAYLOAD = {
  portfolio: null,
  analytics: null,
  apiKeys: [
    { id: "key-1", sync_status: "complete", exchange: "binance", label: "BNB" },
  ],
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  outcomes: [],
  holdingsSummary: [SPOT_USDT, PERP_ETH],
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

function renderAndReadProps() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { container } = render(<HoldingsTabPanel {...(PAYLOAD as any)} />);
  const holdingsStub = container.querySelector(
    "[data-testid='holdings-table-legacy']",
  );
  const positionsStub = container.querySelector(
    "[data-testid='open-positions-table-stub']",
  );
  expect(holdingsStub).not.toBeNull();
  expect(positionsStub).not.toBeNull();
  const holdingsRows = JSON.parse(
    holdingsStub!.getAttribute("data-holdings") ?? "[]",
  ) as Array<{ symbol: string; value_usd: number }>;
  const positionRows = JSON.parse(
    positionsStub!.getAttribute("data-rows") ?? "[]",
  ) as Array<{
    symbol: string;
    notional_usd: number;
    unrealized_pnl_usd: number | null;
    side: string;
  }>;
  return { holdingsRows, positionRows };
}

describe("HoldingsTabPanel — spot vs derivative split (2026-05-20 regression)", () => {
  it("Holdings table receives ONLY spot rows", () => {
    const { holdingsRows } = renderAndReadProps();
    expect(holdingsRows.map((r) => r.symbol)).toEqual(["USDT"]);
  });

  it("derivative's notional (500k) MUST NOT appear in the Holdings table", () => {
    const { holdingsRows } = renderAndReadProps();
    // Pre-fix: a row with value_usd=500_000 would be present here, swamping
    // the spot row's weight. Post-fix: derivatives are partitioned out.
    expect(holdingsRows.find((r) => r.value_usd === 500_000)).toBeUndefined();
    expect(holdingsRows.find((r) => r.symbol === "ETHUSDT")).toBeUndefined();
  });

  it("Open Positions table receives the derivative row with notional + unrealized PnL", () => {
    const { positionRows } = renderAndReadProps();
    expect(positionRows).toHaveLength(1);
    expect(positionRows[0].symbol).toBe("ETHUSDT");
    expect(positionRows[0].side).toBe("long");
    // Notional surfaces as exposure (clearly labeled in the UI), NOT
    // equity. The 500k must be visible in the position row.
    expect(positionRows[0].notional_usd).toBe(500_000);
    // Unrealized PnL — the actual equity contribution — must be forwarded.
    expect(positionRows[0].unrealized_pnl_usd).toBe(250);
  });

  it("Open Positions table does NOT receive spot rows", () => {
    const { positionRows } = renderAndReadProps();
    expect(positionRows.find((r) => r.symbol === "USDT")).toBeUndefined();
  });
});

/**
 * Review round 2 WR-05 (silent-failure-hunter) — the panel used to map a key
 * MISSING from `apiKeys` and a key PRESENT with a null status to the same
 * "unknown", which the tables read as trusted. The composer names the first
 * as "from keys with an unknown sync status", so the tab must be able to tell
 * them apart. A present-but-null key stays trusted and unflagged.
 */
describe("HoldingsTabPanel — a key missing from apiKeys is flagged, a present null status is not (167.1 review round 2 WR-05)", () => {
  it("sets source_key_missing only on rows whose key is absent from apiKeys, on both tables", () => {
    const payload = {
      ...PAYLOAD,
      apiKeys: [
        { id: "key-1", sync_status: null, exchange: "binance", label: "BNB" },
      ],
      holdingsSummary: [
        SPOT_USDT,
        { ...SPOT_USDT, symbol: "BTC", api_key_id: "key-missing" },
        PERP_ETH,
        { ...PERP_ETH, symbol: "SOLUSDT", api_key_id: "key-missing" },
      ],
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { container } = render(<HoldingsTabPanel {...(payload as any)} />);
    type Row = { symbol: string; source_key_sync_status: string; source_key_missing?: boolean };
    const holdingsRows = JSON.parse(
      container.querySelector("[data-testid='holdings-table-legacy']")!.getAttribute("data-holdings") ?? "[]",
    ) as Row[];
    const positionRows = JSON.parse(
      container.querySelector("[data-testid='open-positions-table-stub']")!.getAttribute("data-rows") ?? "[]",
    ) as Row[];
    const flags = (rows: Row[]) =>
      Object.fromEntries(rows.map((r) => [r.symbol, r.source_key_missing === true]));
    expect(flags(holdingsRows)).toEqual({ USDT: false, BTC: true });
    expect(flags(positionRows)).toEqual({ ETHUSDT: false, SOLUSDT: true });
    // The present-but-null key keeps its trusted "unknown" status.
    expect(holdingsRows.find((r) => r.symbol === "USDT")?.source_key_sync_status).toBe("unknown");
  });
});


/**
 * Phase 292 KEYHOLDINGS plan 02 (FX-04). An OKX coin-margined (inverse) swap
 * stores its quantity in the contract currency (BTC), and the Open Positions
 * table prints that quantity with its unit. The panel is the only place the
 * stored `quantity_unit` can reach the table, so the mapper must carry it.
 */
describe("HoldingsTabPanel — the stored quantity unit reaches Open Positions (292 FX-04)", () => {
  it("an OKX inverse swap row carries quantity_unit BTC onto its Open Positions row", () => {
    const payload = {
      ...PAYLOAD,
      apiKeys: [{ id: "key-1", sync_status: "complete", exchange: "okx", label: "OKX" }],
      holdingsSummary: [
        {
          symbol: "BTC-USD-SWAP",
          quantity: 0.002,
          quantity_unit: "BTC",
          mark_price_usd: 100_000,
          value_usd: 200,
          venue: "okx",
          holding_type: "derivative" as const,
          api_key_id: "key-1",
          side: "long" as const,
          entry_price: 99_000,
          unrealized_pnl_usd: 2,
        },
      ],
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { container } = render(<HoldingsTabPanel {...(payload as any)} />);
    const rows = JSON.parse(
      container
        .querySelector("[data-testid='open-positions-table-stub']")!
        .getAttribute("data-rows") ?? "[]",
    ) as Array<{ symbol: string; quantity: number; quantity_unit?: string | null }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe(0.002);
    expect(rows[0].quantity_unit).toBe("BTC");
  });

  it("a derivative row with no stored unit carries null, never a unit read from its symbol", () => {
    const { positionRows } = renderAndReadProps();
    expect(positionRows).toHaveLength(1);
    expect((positionRows[0] as { quantity_unit?: string | null }).quantity_unit).toBeNull();
  });
});
