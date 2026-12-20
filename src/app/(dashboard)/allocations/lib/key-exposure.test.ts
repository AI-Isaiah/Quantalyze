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
import { keyExposureRows } from "./key-exposure";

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
