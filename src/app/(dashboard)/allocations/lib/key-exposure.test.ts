/**
 * Phase 292 plan 05 (EXPO-01): the Exposure-by-key rows.
 *
 * The tracer arm runs the real chain, reader -> derive -> per-key rows, over a
 * hand-built fake client, so the `$0` a key read with no positions prints is
 * proven end to end and not by a field this file invented. Every figure is a
 * hand-typed literal; none is computed by the code under test.
 */
import { describe, expect, it, vi } from "vitest";

// queries.ts imports the server-only Supabase clients; the derive under test is
// pure, so both are stubbed to nothing (same scaffolding as
// queries.holdings-per-key.test.ts).
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { fetchLatestHoldingsPerKey } from "@/lib/latest-holdings-per-key";
import { derivePhase07Fields } from "@/lib/queries";
import { exposureSnapshotFromHoldings, longShortOf } from "./exposure-snapshot";
import { keyExposureRows, keyExposureTotals } from "./key-exposure";

type FakeKey = {
  id: string;
  user_id: string;
  exchange: string;
  label: string;
  is_active: boolean;
  sync_status: string | null;
  last_sync_at: string | null;
  disconnected_at: string | null;
  venue_account_id: string | null;
  account_share_kind: string | null;
  account_shared_with_api_key_id: string | null;
};
type FakeHolding = Record<string, unknown> & {
  allocator_id: string;
  api_key_id: string;
  asof: string;
};
type Source = Array<Record<string, unknown>>;

/**
 * A minimal client for the reader: it answers each table from the arrays,
 * honouring eq, order and limit (the same job the reader test's fake does; this
 * file imports no other test file).
 */
function fakeClient(keys: FakeKey[], holdings: FakeHolding[], audit: Source) {
  return {
    from(table: string) {
      const eqs: Array<[string, unknown]> = [];
      let like: { column: string; prefix: string } | null = null;
      let select = "";
      let order: { column: string; ascending: boolean } | null = null;
      let limit: number | null = null;
      const chain = {
        select(c: string) {
          select = c;
          return chain;
        },
        eq(c: string, v: unknown) {
          eqs.push([c, v]);
          return chain;
        },
        like(c: string, pattern: string) {
          like = { column: c, prefix: pattern.replace(/%$/, "") };
          return chain;
        },
        order(c: string, o: { ascending: boolean }) {
          order = { column: c, ascending: o.ascending };
          return chain;
        },
        limit(n: number) {
          limit = n;
          return chain;
        },
        then(resolve: (v: unknown) => void) {
          const source: Source =
            table === "api_keys"
              ? keys
              : table === "audit_log"
                ? audit
                : table === "allocator_holdings"
                  ? holdings
                  : [];
          let rows = source.filter((r) => eqs.every(([c, v]) => r[c] === v));
          if (like) {
            const { column, prefix } = like;
            rows = rows.filter((r) => String(r[column]).startsWith(prefix));
          }
          if (order) {
            const { column, ascending } = order;
            rows = [...rows].sort(
              (a, b) =>
                (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1),
            );
          }
          if (limit !== null) rows = rows.slice(0, limit);
          if (table === "api_keys") {
            const cols = select.split(",").map((c) => c.trim());
            rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
          }
          resolve({ data: rows, error: null });
        },
      };
      return chain;
    },
  } as unknown as Parameters<typeof fetchLatestHoldingsPerKey>[0];
}

const key = (id: string, exchange: string, label: string): FakeKey => ({
  id,
  user_id: "user-1",
  exchange,
  label,
  is_active: true,
  sync_status: "ok",
  last_sync_at: null,
  disconnected_at: null,
  venue_account_id: null,
  account_share_kind: null,
  account_shared_with_api_key_id: null,
});

const holding = (
  api_key_id: string,
  asof: string,
  symbol: string,
  value_usd: number,
  over: Record<string, unknown> = {},
): FakeHolding => ({
  allocator_id: "user-1",
  api_key_id,
  asof,
  updated_at: `${asof}T04:00:00+00:00`,
  symbol,
  quantity: 1,
  mark_price: value_usd,
  value_usd,
  venue: "okx",
  holding_type: "spot",
  side: null,
  entry_price: null,
  unrealized_pnl_usd: null,
  quantity_unit: null,
  ...over,
});

const cleanEmptyPoll = (keyId: string, asof: string) => ({
  user_id: "user-1",
  action: "allocator.holdings.sync_completed",
  entity_type: "api_key",
  entity_id: keyId,
  created_at: `${asof}T04:00:05+00:00`,
  metadata: { final_status: "complete", row_count: 0, asof },
  "metadata->>final_status": "complete",
});

describe("keyExposureRows: the read signal reaches the rows (EXPO-01 tracer)", () => {
  it("an empty-read live key is a $0 row through the read and the derive", async () => {
    const keys = [key("key-L", "okx", "Main"), key("key-Z", "bybit", "Hedge")];
    const read = await fetchLatestHoldingsPerKey(
      fakeClient(
        keys,
        [holding("key-L", "2026-10-10", "BTC", 40000)],
        [cleanEmptyPoll("key-Z", "2026-10-10")],
      ),
      "user-1",
      "*",
    );
    expect(read.error).toBeNull();

    const derived = derivePhase07Fields(
      keys,
      (read.data ?? []) as Parameters<typeof derivePhase07Fields>[1],
      null,
      read.partialReads,
      read.accountByKey,
      read.emptyReadKeyIds,
    );

    const rows = keyExposureRows({
      holdings: derived.holdingsSummary,
      apiKeys: keys,
      emptyReadKeyIds: derived.emptyReadKeyIds ?? [],
    });
    expect(rows).toEqual([
      {
        apiKeyId: "key-Z",
        label: "Bybit — Hedge",
        venue: "bybit",
        gross: 0,
        net: 0,
        long: 0,
        short: 0,
        cash: null,
        read: "empty",
      },
      {
        apiKeyId: "key-L",
        label: "OKX — Main",
        venue: "okx",
        gross: 40000,
        net: 40000,
        long: 40000,
        short: 0,
        cash: null,
        read: "rows",
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: each column sums to the combined card, through one long/short rule.
// Integer-dollar fixtures, so equality is exact (exact toBe, no tolerance).
// ---------------------------------------------------------------------------
type HoldingsArg = Parameters<typeof keyExposureRows>[0]["holdings"][number];
type ApiKeysArg = Parameters<typeof keyExposureRows>[0]["apiKeys"][number];

const exp = (
  api_key_id: string,
  venue: string,
  symbol: string,
  value_usd: number,
  over: Partial<HoldingsArg> = {},
): HoldingsArg => ({
  api_key_id,
  venue,
  symbol,
  holding_type: "derivative",
  side: "long",
  value_usd,
  asof: "2026-10-10",
  ...over,
});

const apiKey = (
  id: string,
  exchange: string,
  label: string | null,
  over: Partial<ApiKeysArg> = {},
): ApiKeysArg => ({
  id,
  exchange,
  label,
  is_active: true,
  sync_status: "ok",
  disconnected_at: null,
  ...over,
});

// X: a long spot, a long perp and a USDT cash row. Y: a short and a long perp,
// no cash. M: an MT5 account's single ACCOUNT row (a number the Holdings table
// already prints).
const BOOK: HoldingsArg[] = [
  exp("key-X", "okx", "BTC", 400000, { holding_type: "spot", side: null }),
  exp("key-X", "okx", "ETH-PERP", 100000),
  exp("key-X", "okx", "USDT", 50000, { holding_type: "spot", side: null }),
  exp("key-M", "mt5", "ACCOUNT-0123abcd", 880000, { holding_type: "spot", side: null }),
  exp("key-Y", "bybit", "SOL-PERP", 300000, { side: "short" }),
  exp("key-Y", "bybit", "BTC-PERP", 200000),
];
const BOOK_KEYS: ApiKeysArg[] = [
  apiKey("key-X", "okx", "Main"),
  apiKey("key-Y", "bybit", "Hedge"),
  apiKey("key-M", "mt5", "EUR account"),
];

describe("keyExposureRows: each column sums to the combined card (T-292-17)", () => {
  it("each column's sum equals the combined card", () => {
    const rows = keyExposureRows({ holdings: BOOK, apiKeys: BOOK_KEYS, emptyReadKeyIds: [] });
    const card = exposureSnapshotFromHoldings(BOOK)!;
    const sum = (pick: (r: (typeof rows)[number]) => number | null) =>
      rows.reduce((a, r) => a + (pick(r) ?? 0), 0);
    // Hand-typed: gross 400000+100000+300000+200000+880000.
    expect(card.totalGrossUsd).toBe(1880000);
    expect(sum((r) => r.gross)).toBe(1880000);
    expect(sum((r) => r.gross)).toBe(card.totalGrossUsd);
    // Net: 400000+100000-300000+200000+880000.
    expect(sum((r) => r.net)).toBe(1280000);
    expect(sum((r) => r.net)).toBe(card.totalNetUsd);
    expect(sum((r) => r.long)).toBe(1580000);
    expect(sum((r) => r.long)).toBe(longShortOf(card).long);
    expect(sum((r) => r.short)).toBe(300000);
    expect(sum((r) => r.short)).toBe(longShortOf(card).short);
    // Cash: only X holds a cash row, so Y and M print no amount (null).
    expect(sum((r) => r.cash)).toBe(50000);
    expect(sum((r) => r.cash)).toBe(card.cashUsd);
  });

  it("each key's own cells are the card's rule over that key's rows", () => {
    const rows = keyExposureRows({ holdings: BOOK, apiKeys: BOOK_KEYS, emptyReadKeyIds: [] });
    // Sorted by label: Bybit — Hedge, MT5 — EUR account, OKX — Main.
    expect(rows.map((r) => [r.apiKeyId, r.gross, r.net, r.long, r.short, r.cash])).toEqual([
      ["key-Y", 500000, -100000, 200000, 300000, null],
      ["key-M", 880000, 880000, 880000, 0, null],
      ["key-X", 500000, 500000, 500000, 0, 50000],
    ]);
  });

  it("a key with no cash row prints no Cash", () => {
    const rows = keyExposureRows({ holdings: BOOK, apiKeys: BOOK_KEYS, emptyReadKeyIds: [] });
    const y = rows.find((r) => r.apiKeyId === "key-Y")!;
    expect(y.cash).toBeNull();
    expect(exposureSnapshotFromHoldings(BOOK)!.cashUsd).toBe(50000);
  });

  it("a cash-only key is a row with zero exposure and its cash", () => {
    const rows = keyExposureRows({
      holdings: [exp("key-X", "okx", "USDT", 70000, { holding_type: "spot", side: null })],
      apiKeys: [apiKey("key-X", "okx", "Main")],
      emptyReadKeyIds: [],
    });
    expect(rows).toEqual([
      {
        apiKeyId: "key-X",
        label: "OKX — Main",
        venue: "okx",
        gross: 0,
        net: 0,
        long: 0,
        short: 0,
        cash: 70000,
        read: "rows",
      },
    ]);
  });

  it("an MT5 key's Gross cell is its Holdings row", () => {
    // 155.2: the per-key cell of an MT5 key prints the value of its single
    // ACCOUNT row, a number already in the Holdings table and the card.
    const rows = keyExposureRows({ holdings: BOOK, apiKeys: BOOK_KEYS, emptyReadKeyIds: [] });
    const mt5 = rows.find((r) => r.apiKeyId === "key-M")!;
    expect(mt5.gross).toBe(880000);
    expect(mt5.gross).toBe(BOOK.find((h) => h.symbol === "ACCOUNT-0123abcd")!.value_usd);
  });

  it("a Deribit key's rows are a normal row", () => {
    // C-1: the poll reads Deribit derivative positions, so the key prints them.
    const rows = keyExposureRows({
      holdings: [exp("key-D", "deribit", "BTC-PERP", 125000)],
      apiKeys: [apiKey("key-D", "deribit", "Options")],
      emptyReadKeyIds: [],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      apiKeyId: "key-D",
      label: "Deribit — Options",
      venue: "deribit",
      gross: 125000,
      net: 125000,
      long: 125000,
      short: 0,
      read: "rows",
    });
  });

  it("several keys: the rows sort by key label ascending", () => {
    const rows = keyExposureRows({
      holdings: [exp("k3", "okx", "BTC-PERP", 1), exp("k1", "binance", "BTC-PERP", 1), exp("k2", "bybit", "BTC-PERP", 1)],
      apiKeys: [apiKey("k3", "okx", "A"), apiKey("k1", "binance", "A"), apiKey("k2", "bybit", "A")],
      emptyReadKeyIds: [],
    });
    expect(rows.map((r) => r.label)).toEqual(["Binance — A", "Bybit — A", "OKX — A"]);
  });

  it("a departed key has no row", () => {
    // A revoked key read empty must not appear, with the toggle on or off.
    const revoked = apiKey("key-R", "okx", "Old", { sync_status: "revoked" });
    const inactive = apiKey("key-I", "okx", "Idle", { is_active: false });
    const rows = keyExposureRows({
      holdings: [exp("key-X", "okx", "BTC-PERP", 100)],
      apiKeys: [apiKey("key-X", "okx", "Main"), revoked, inactive],
      emptyReadKeyIds: ["key-R", "key-I"],
    });
    expect(rows.map((r) => r.apiKeyId)).toEqual(["key-X"]);
  });

  it("an empty-read key that also holds rows is one row, from its rows", () => {
    const rows = keyExposureRows({
      holdings: [exp("key-X", "okx", "BTC-PERP", 100)],
      apiKeys: [apiKey("key-X", "okx", "Main")],
      emptyReadKeyIds: ["key-X"],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].read).toBe("rows");
    expect(rows[0].gross).toBe(100);
  });

  it("the Key label is never a raw key id", () => {
    // A live key absent from apiKeys still has a row (or the columns stop
    // summing to the card), with a null label.
    const rows = keyExposureRows({
      holdings: [exp("key-X", "okx", "BTC-PERP", 100), exp("key-ghost-9f3c", "okx", "ETH-PERP", 50)],
      apiKeys: [apiKey("key-X", "okx", "Main")],
      emptyReadKeyIds: [],
    });
    expect(rows.map((r) => [r.apiKeyId, r.label])).toEqual([
      ["key-X", "OKX — Main"],
      ["key-ghost-9f3c", null],
    ]);
    expect(rows.reduce((a, r) => a + r.gross, 0)).toBe(150);
    for (const r of rows) expect(r.label ?? "").not.toContain("ghost");
  });

  it("a null-label row sorts after every labelled row, then by key id", () => {
    const rows = keyExposureRows({
      holdings: [exp("zz", "okx", "BTC-PERP", 1), exp("aa", "okx", "BTC-PERP", 1), exp("key-X", "okx", "BTC-PERP", 1)],
      apiKeys: [apiKey("key-X", "okx", "Main")],
      emptyReadKeyIds: [],
    });
    expect(rows.map((r) => r.apiKeyId)).toEqual(["key-X", "aa", "zz"]);
  });
});

describe("keyExposureTotals", () => {
  it("is the card's own figures, never a re-sum", () => {
    const card = exposureSnapshotFromHoldings(BOOK);
    expect(keyExposureTotals(card)).toEqual({
      gross: 1880000,
      net: 1280000,
      long: 1580000,
      short: 300000,
      cash: 50000,
    });
  });

  it("keyExposureTotals(null) is the zero-position book", () => {
    expect(keyExposureTotals(null)).toEqual({ gross: 0, net: 0, long: 0, short: 0, cash: null });
  });
});

describe("longShortOf", () => {
  it("long is the positive signed values, short the magnitude of the negative ones", () => {
    const card = exposureSnapshotFromHoldings(BOOK)!;
    expect(longShortOf(card)).toEqual({ long: 1580000, short: 300000 });
  });
});
