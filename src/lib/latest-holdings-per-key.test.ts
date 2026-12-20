/**
 * Phase 167.1.2 plan 15 (item 8, D-16). The pure filter behind Open Positions:
 * each key keeps its rows at its own latest asof. A key closing a position
 * before its latest poll must see that position leave; a key that did not
 * poll on the allocator's latest day must keep its own rows.
 */
import { describe, expect, it, vi } from "vitest";
import {
  cleanEmptyPollDay,
  fetchLatestHoldingsPerKey,
  HOLDINGS_ROW_CAP,
  keyAccountOf,
  KEY_IDENTITY_COLUMNS,
  latestHoldingsPerKey,
  NATIVE_UNPRICED_KIND_PREFIX,
  nativeUnpricedDay,
} from "./latest-holdings-per-key";

type Row = { api_key_id: string; asof: string; symbol: string };
const r = (api_key_id: string, asof: string, symbol: string): Row => ({
  api_key_id,
  asof,
  symbol,
});
const ids = (rows: Row[]) =>
  rows.map((x) => `${x.api_key_id}:${x.asof}:${x.symbol}`);

describe("latestHoldingsPerKey (D-16)", () => {
  it("empty input returns an empty list", () => {
    expect(latestHoldingsPerKey([])).toEqual([]);
  });

  it("one key: only the rows at its latest asof survive", () => {
    const rows = [
      r("key-a", "2026-09-26", "BTC"),
      r("key-a", "2026-09-26", "ETH"),
      r("key-a", "2026-09-27", "ETH"),
    ];
    expect(ids(latestHoldingsPerKey(rows))).toEqual(["key-a:2026-09-27:ETH"]);
  });

  it("several keys: each keeps its own latest asof, not the allocator-wide one", () => {
    const rows = [
      r("key-a", "2026-09-27", "ETH"),
      r("key-a", "2026-09-26", "BTC"),
      r("key-b", "2026-09-25", "SOL"),
      r("key-b", "2026-09-24", "DOGE"),
      r("key-c", "2026-09-20", "XRP"),
    ];
    expect(ids(latestHoldingsPerKey(rows))).toEqual([
      "key-a:2026-09-27:ETH",
      "key-b:2026-09-25:SOL",
      "key-c:2026-09-20:XRP",
    ]);
  });

  it("ascending and descending input give the same rows (ordering is not trusted)", () => {
    const asc = [
      r("key-a", "2026-09-25", "BTC"),
      r("key-b", "2026-09-25", "SOL"),
      r("key-a", "2026-09-26", "ETH"),
      r("key-a", "2026-09-27", "ETH"),
      r("key-a", "2026-09-27", "LINK"),
    ];
    const desc = [...asc].reverse();
    const sorted = (rows: Row[]) => ids(latestHoldingsPerKey(rows)).sort();
    expect(sorted(asc)).toEqual([
      "key-a:2026-09-27:ETH",
      "key-a:2026-09-27:LINK",
      "key-b:2026-09-25:SOL",
    ]);
    expect(sorted(desc)).toEqual(sorted(asc));
  });

  it("every row sharing a key's latest asof is kept, in input order", () => {
    const rows = [
      r("key-a", "2026-09-27", "LINK"),
      r("key-a", "2026-09-26", "BTC"),
      r("key-a", "2026-09-27", "ETH"),
    ];
    expect(ids(latestHoldingsPerKey(rows))).toEqual([
      "key-a:2026-09-27:LINK",
      "key-a:2026-09-27:ETH",
    ]);
  });

  it("extra row fields pass through untouched", () => {
    const rows = [{ api_key_id: "key-a", asof: "2026-09-27", value_usd: 42 }];
    expect(latestHoldingsPerKey(rows)).toEqual(rows);
  });
});

// ---------------------------------------------------------------------------
// fetchLatestHoldingsPerKey: the bounded read. A hand-rolled client answers
// each step from `keys` / `holdings`, honouring eq, order and limit, so the
// arms exercise the real three-step logic. `fail` injects an error into the
// step whose table and select match.
// ---------------------------------------------------------------------------
type HoldingDb = { allocator_id: string; api_key_id: string; asof: string; symbol: string };
type Fail = { table: string; select: string; message: string };
type KeyDb = {
  id: string;
  user_id: string;
  exchange?: string;
  venue_account_id?: string | null;
  venue_server?: string | null;
  account_share_kind?: string | null;
  account_shared_with_api_key_id?: string | null;
};
/** One `allocator.holdings.sync_completed` audit row, as the poll writes it. */
type AuditDb = {
  user_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
  metadata: Record<string, unknown> | null;
  // The fake has no JSON operators: the `metadata->>final_status` filter
  // reads this flattened copy, which `poll()` keeps equal to the metadata's.
  "metadata->>final_status": unknown;
};

/** Every select string the fake saw on `api_keys`, in call order. */
const apiKeySelects: string[] = [];

function fakeClient(
  keys: KeyDb[],
  holdings: HoldingDb[],
  fail?: Fail,
  audit: AuditDb[] = [],
  derived: Array<Record<string, unknown>> = [],
) {
  return {
    from(table: string) {
      const eqs: Array<[string, unknown]> = [];
      let likePrefix: { column: string; prefix: string } | null = null;
      let select = "";
      let order: { column: string; ascending: boolean } | null = null;
      let limit: number | null = null;
      const chain = {
        select(c: string) {
          select = c;
          if (table === "api_keys") apiKeySelects.push(c);
          return chain;
        },
        eq(c: string, v: unknown) {
          eqs.push([c, v]);
          return chain;
        },
        like(c: string, pattern: string) {
          likePrefix = { column: c, prefix: pattern.replace(/%$/, "") };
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
          if (fail && fail.table === table && fail.select === select) {
            resolve({ data: null, error: { message: fail.message } });
            return;
          }
          const source = (
            table === "api_keys"
              ? keys
              : table === "audit_log"
                ? audit
                : table === "allocator_equity_derived"
                  ? derived
                  : holdings
          ) as Array<Record<string, unknown>>;
          let rows = source.filter((r) => eqs.every(([c, v]) => r[c] === v));
          if (likePrefix) {
            const { column, prefix } = likePrefix;
            rows = rows.filter((r) => String(r[column]).startsWith(prefix));
          }
          if (order) {
            const { column, ascending } = order;
            rows = [...rows].sort(
              (a, b) =>
                (String(a[column]) < String(b[column]) ? -1 : 1) *
                (ascending ? 1 : -1),
            );
          }
          if (limit !== null) rows = rows.slice(0, limit);
          // PostgREST returns only the selected columns. Projecting the key
          // rows makes a column dropped from the select observable: the
          // reader then sees `undefined`, as it would against the database.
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

/** A poll's success event for `keyId` (user-1), as `_emit_audit` records it. */
function poll(
  keyId: string,
  createdAt: string,
  metadata: Record<string, unknown> | null,
): AuditDb {
  return {
    user_id: "user-1",
    action: "allocator.holdings.sync_completed",
    entity_type: "api_key",
    entity_id: keyId,
    created_at: createdAt,
    metadata,
    "metadata->>final_status":
      metadata && typeof metadata.final_status === "string"
        ? metadata.final_status
        : null,
  };
}

const h = (api_key_id: string, asof: string, symbol: string): HoldingDb => ({
  allocator_id: "user-1",
  api_key_id,
  asof,
  symbol,
});
const COLS = "api_key_id, asof, symbol";
const KEY_SELECT =
  "id, exchange, venue_account_id, venue_server, account_share_kind, account_shared_with_api_key_id";

describe("fetchLatestHoldingsPerKey (D-16, bounded read)", () => {
  it("returns each key's rows at its own latest asof, from an ascending table", async () => {
    const client = fakeClient(
      [
        { id: "key-a", user_id: "user-1" },
        { id: "key-b", user_id: "user-1" },
      ],
      [
        h("key-a", "2026-09-25", "BTC"),
        h("key-a", "2026-09-27", "ETH"),
        h("key-b", "2026-09-24", "SOL"),
        h("key-b", "2026-09-26", "XRP"),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.error).toBeNull();
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-a:2026-09-27:ETH",
      "key-b:2026-09-26:XRP",
    ]);
  });

  it("a key with no holdings contributes nothing and is not an error", async () => {
    const client = fakeClient(
      [
        { id: "key-a", user_id: "user-1" },
        { id: "key-empty", user_id: "user-1" },
      ],
      [h("key-a", "2026-09-27", "ETH")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.error).toBeNull();
    expect(ids(res.data as Row[])).toEqual(["key-a:2026-09-27:ETH"]);
  });

  it("no keys at all is an empty book, not an error", async () => {
    const res = await fetchLatestHoldingsPerKey(fakeClient([], []), "user-1", COLS);
    expect(res).toEqual({ data: [], error: null, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] });
  });

  it("another user's keys and rows are never read", async () => {
    const client = fakeClient(
      [
        { id: "key-a", user_id: "user-1" },
        { id: "key-x", user_id: "user-2" },
      ],
      [
        h("key-a", "2026-09-27", "ETH"),
        { allocator_id: "user-2", api_key_id: "key-x", asof: "2026-09-27", symbol: "BTC" },
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-a:2026-09-27:ETH"]);
  });

  it.each([
    ["the key id read", "api_keys", KEY_SELECT],
    ["a poll-outcome read", "audit_log", "metadata"],
    ["a latest-asof read", "allocator_holdings", "asof"],
    ["a rows read", "allocator_holdings", COLS],
  ])("an error in %s is returned as error, with no partial data", async (_label, table, select) => {
    const client = fakeClient(
      [{ id: "key-a", user_id: "user-1" }],
      [h("key-a", "2026-09-27", "ETH")],
      { table, select, message: "rls denied" },
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual({ data: null, error: { message: "rls denied" }, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] });
  });

  it("a per-key rows read that reaches the row cap returns a named error, never a partial list", async () => {
    const atCap = Array.from({ length: HOLDINGS_ROW_CAP }, (_, i) =>
      h("key-a", "2026-09-27", `SYM${i}`),
    );
    const client = fakeClient([{ id: "key-a", user_id: "user-1" }], atCap);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toBeNull();
    expect(res.error?.message).toBe(
      "allocator_holdings per-key read reached the row cap",
    );
  });

  it("one row under the cap is still returned whole", async () => {
    const underCap = Array.from({ length: HOLDINGS_ROW_CAP - 1 }, (_, i) =>
      h("key-a", "2026-09-27", `SYM${i}`),
    );
    const client = fakeClient([{ id: "key-a", user_id: "user-1" }], underCap);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.error).toBeNull();
    expect(res.data).toHaveLength(HOLDINGS_ROW_CAP - 1);
  });

  it("a key id read that reaches the row cap returns a named error", async () => {
    const keys = Array.from({ length: HOLDINGS_ROW_CAP }, (_, i) => ({
      id: `key-${i}`,
      user_id: "user-1",
    }));
    const res = await fetchLatestHoldingsPerKey(fakeClient(keys, []), "user-1", COLS);
    expect(res).toEqual({
      data: null,
      error: { message: "api_keys id read reached the row cap" },
      partialReads: [],
      accountByKey: {},
      markerReadError: null,
      emptyReadKeyIds: [],
    });
  });
});

// ---------------------------------------------------------------------------
// Review C4 SFH-C4-02 (and the WR-02 not-worse arm). A clean poll that read
// NOTHING writes no holdings row, so the key's latest asof stays on the day
// before its last position closed. The poll's own record of that outcome is
// its `allocator.holdings.sync_completed` audit event (final_status, row_count,
// asof), the same evidence the daily refresh reads (`_polled_empty_since`).
// ---------------------------------------------------------------------------
describe("fetchLatestHoldingsPerKey: a later clean poll supersedes older rows (SFH-C4-02)", () => {
  const deribit = [{ id: "key-d", user_id: "user-1", exchange: "deribit" }];
  const expired = [
    h("key-d", "2026-09-26", "BTC-26SEP26-60000-C"),
    h("key-d", "2026-09-26", "ETH-26SEP26-3000-P"),
  ];

  it("a clean, empty poll after the key's latest rows leaves the key with no current rows", async () => {
    const client = fakeClient(deribit, expired, undefined, [
      poll("key-d", "2026-09-27T04:00:05+00:00", {
        final_status: "complete",
        row_count: 0,
        asof: "2026-09-27",
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual({ data: [], error: null, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: ["key-d"] });
  });

  it("the newest clean poll decides: an empty poll before a later poll with rows does not hide them", async () => {
    const client = fakeClient(
      deribit,
      [...expired, h("key-d", "2026-09-28", "BTC-PERPETUAL")],
      undefined,
      [
        poll("key-d", "2026-09-27T04:00:05+00:00", {
          final_status: "complete",
          row_count: 0,
          asof: "2026-09-27",
        }),
        poll("key-d", "2026-09-28T04:00:05+00:00", {
          final_status: "complete",
          row_count: 1,
          asof: "2026-09-28",
        }),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-d:2026-09-28:BTC-PERPETUAL"]);
  });

  it.each([
    [
      "a poll with warnings (a read failed, so empty proves nothing)",
      { final_status: "complete_with_warnings", row_count: 0, asof: "2026-09-27" },
    ],
    [
      "an event written before the poll recorded its day (no asof)",
      { final_status: "complete", row_count: 0 },
    ],
    // (the "poll on the rows' own day" row moved to the D-02 describe below: a
    // clean EMPTY poll on the rows' own day now hides the key when it is the
    // key's newest poll)
    [
      "a malformed row_count",
      { final_status: "complete", row_count: "0", asof: "2026-09-27" },
    ],
    ["no metadata at all", null],
  ])("%s keeps the key's latest rows", async (_label, metadata) => {
    const client = fakeClient(deribit, expired, undefined, [
      poll("key-d", "2026-09-27T04:00:05+00:00", metadata),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-d:2026-09-26:BTC-26SEP26-60000-C",
      "key-d:2026-09-26:ETH-26SEP26-3000-P",
    ]);
  });

  it("WR-02 not-worse: a clean poll that wrote rows the key no longer owns does not bring back its older rows", async () => {
    // The unique index has no api_key_id, so another key's upsert on the same
    // (venue, symbol, asof) relabels this key's only row of the day. The key's
    // latest asof falls back a day; its poll record says it read on the later day.
    const client = fakeClient(
      [{ id: "key-a", user_id: "user-1", exchange: "binance" }],
      [h("key-a", "2026-09-26", "BTC"), h("key-a", "2026-09-26", "SOL")],
      undefined,
      [
        poll("key-a", "2026-09-27T04:00:05+00:00", {
          final_status: "complete",
          row_count: 1,
          asof: "2026-09-27",
        }),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual({ data: [], error: null, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] });
  });

  it("another user's poll events are never read", async () => {
    const foreign = {
      ...poll("key-d", "2026-09-27T04:00:05+00:00", {
        final_status: "complete",
        row_count: 0,
        asof: "2026-09-27",
      }),
      user_id: "user-2",
    };
    const client = fakeClient(deribit, expired, undefined, [foreign]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toHaveLength(2);
  });
});


// ---------------------------------------------------------------------------
// Phase 167.1.2.1.2 plan 01 (D-02, SC-2). The strict `>` of SFH-C4-02 leaves a
// position closed and polled empty on the SAME UTC day showing until tomorrow
// (persist_allocator_holdings only upserts, so the morning's rows stay). D-02
// hides the key's rows on a day when a clean poll read nothing on the rows' own
// day AND that poll is the key's newest poll of ANY outcome. Display only.
// ---------------------------------------------------------------------------
describe("cleanEmptyPollDay (D-02)", () => {
  it("reads the day from a clean poll that read zero rows", () => {
    // WHY: row_count 0 is the poll's own record that it read nothing.
    expect(
      cleanEmptyPollDay({ final_status: "complete", row_count: 0, asof: "2026-10-10" }),
    ).toBe("2026-10-10");
  });

  it.each([
    ["a non-empty clean poll", { final_status: "complete", row_count: 1, asof: "2026-10-10" }],
    ["a poll with warnings (a read failed, so empty proves nothing)", { final_status: "complete_with_warnings", row_count: 0, asof: "2026-10-10" }],
    ["a string row_count", { final_status: "complete", row_count: "0", asof: "2026-10-10" }],
    ["a fractional row_count", { final_status: "complete", row_count: 0.5, asof: "2026-10-10" }],
    ["a missing asof", { final_status: "complete", row_count: 0 }],
    ["a non-ISO asof", { final_status: "complete", row_count: 0, asof: "Oct 10" }],
    ["null", null],
    ["an array", [{ final_status: "complete", row_count: 0, asof: "2026-10-10" }]],
    ["a string", "complete"],
  ])("is null for %s", (_label, metadata) => {
    // WHY: each guard stops a malformed or weaker event from hiding a key's rows.
    expect(cleanEmptyPollDay(metadata)).toBeNull();
  });
});

describe("fetchLatestHoldingsPerKey: a same-day clean empty newest poll hides the key (D-02)", () => {
  const D = "2026-10-10";
  const deribit = [{ id: "key-d", user_id: "user-1", exchange: "deribit" }];
  const morningRows = [h("key-d", D, "BTC-PERP"), h("key-d", D, "ETH-PERP")];
  // `asof: null` builds an event with no recorded day (a default parameter would
  // swallow `undefined`).
  const cleanRc = (createdAt: string, rowCount: unknown, asof: string | null = D) =>
    poll("key-d", createdAt, {
      final_status: "complete",
      row_count: rowCount,
      ...(asof === null ? {} : { asof }),
    });
  // `emptyReadKeyIds` is the display read signal (292-05): the keys whose newest clean poll
  // at their account's newest day read zero rows.
  const EMPTY = (emptyReadKeyIds: string[]) => ({
    data: [],
    error: null,
    partialReads: [],
    accountByKey: {},
    markerReadError: null,
    emptyReadKeyIds,
  });

  it("Case A: a clean poll with rows, then a LATER clean empty poll on the same day, hides the key", async () => {
    // WHY: a closed position must stop showing the day it is polled empty, not tomorrow.
    const client = fakeClient(deribit, morningRows, undefined, [
      cleanRc("2026-10-10T04:00:05+00:00", 2),
      cleanRc("2026-10-10T11:00:00+00:00", 0),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual(EMPTY(["key-d"]));
  });

  it("Case A2: the same-day clean empty poll as the key's only event hides it too", async () => {
    // WHY: the rule is about the newest poll, not about an earlier non-empty one existing.
    const client = fakeClient(deribit, morningRows, undefined, [
      cleanRc("2026-10-10T04:00:05+00:00", 0),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual(EMPTY(["key-d"]));
  });

  it("Case B: a non-empty clean poll on the rows' day keeps the rows (the strict rule is unchanged)", async () => {
    // WHY: row_count above 0 means the poll read the key and wrote its rows.
    const client = fakeClient(deribit, morningRows, undefined, [
      cleanRc("2026-10-10T04:00:05+00:00", 2),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-d:2026-10-10:BTC-PERP",
      "key-d:2026-10-10:ETH-PERP",
    ]);
  });

  it("Case C: a clean empty poll followed by a LATER warnings poll keeps the rows (second condition)", async () => {
    // WHY: the later warnings poll may have written spot rows; the newest poll of any
    // outcome is not clean, so nothing proves the key is empty.
    const client = fakeClient(deribit, morningRows, undefined, [
      cleanRc("2026-10-10T04:00:05+00:00", 0),
      poll("key-d", "2026-10-10T11:00:00+00:00", {
        final_status: "complete_with_warnings",
        row_count: 2,
        asof: D,
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-d:2026-10-10:BTC-PERP",
      "key-d:2026-10-10:ETH-PERP",
    ]);
    expect(res.partialReads).toEqual([{ api_key_id: "key-d", asof: D }]);
  });

  it("Case D: a warnings poll that read zero rows keeps the rows", async () => {
    // WHY: with warnings a read failed, so what it did not write proves nothing.
    const client = fakeClient(deribit, morningRows, undefined, [
      poll("key-d", "2026-10-10T11:00:00+00:00", {
        final_status: "complete_with_warnings",
        row_count: 0,
        asof: D,
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toHaveLength(2);
  });

  it.each([
    ["no recorded day", () => cleanRc("2026-10-10T11:00:00+00:00", 0, null)],
    ["a string row_count", () => cleanRc("2026-10-10T11:00:00+00:00", "0")],
    ["a fractional row_count", () => cleanRc("2026-10-10T11:00:00+00:00", 0.5)],
  ])("Case E: a clean poll with %s is no evidence and keeps the rows", async (_label, make) => {
    // WHY: a malformed or undated event binds to no rows (the guards cleanPollDay already has).
    const client = fakeClient(deribit, morningRows, undefined, [make()]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toHaveLength(2);
  });

  it("Case F: a clean empty poll dated BEFORE the rows keeps them", async () => {
    // WHY: the empty read is older than the rows, so the rows are newer evidence.
    const client = fakeClient(deribit, morningRows, undefined, [
      cleanRc("2026-10-09T04:00:05+00:00", 0, "2026-10-09"),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toHaveLength(2);
  });

  it("Case G: an unpriced marker dated after the rows still wins first, with its own day", async () => {
    // WHY: the order of the branches is the contract. If D-02 ran first the emptied key
    // would sit at day D and its same-account sibling's rows at D would survive; the
    // marker's later day (D+1) must supersede them.
    const sameAcct = (id: string) => ({
      id,
      user_id: "user-1",
      exchange: "mt5",
      venue_account_id: "acct-1",
    });
    const client = fakeClient(
      [sameAcct("key-a"), sameAcct("key-b")],
      [h("key-a", D, "ACCOUNT-a"), h("key-b", D, "ACCOUNT-b")],
      undefined,
      [poll("key-a", "2026-10-10T11:00:00+00:00", { final_status: "complete", row_count: 0, asof: D })],
      [record("key-a", "2026-10-11")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual(EMPTY([]));
  });

  it("Case H: another user's clean empty poll for the same key id is never read", async () => {
    // WHY: the audit read filters user_id; a foreign tenant must not hide this user's rows.
    const foreign = { ...cleanRc("2026-10-10T11:00:00+00:00", 0), user_id: "user-2" };
    const client = fakeClient(deribit, morningRows, undefined, [foreign]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toHaveLength(2);
  });

  it("Case I: on one account, the emptied key contributes nothing and does not hold back its sibling", async () => {
    // WHY: the emptied key still enters the account grouping at day D with no rows (as the
    // SQL twin's key_day does), the same shape the SFH-C4-02 branch produces.
    const sameAcct = (id: string) => ({
      id,
      user_id: "user-1",
      exchange: "binance",
      venue_account_id: "acct-1",
    });
    const client = fakeClient(
      [sameAcct("key-a"), sameAcct("key-b")],
      [h("key-a", D, "BTC"), h("key-b", D, "ETH")],
      undefined,
      [
        poll("key-a", "2026-10-10T11:00:00+00:00", {
          final_status: "complete",
          row_count: 0,
          asof: D,
        }),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-b:2026-10-10:ETH"]);
    expect(res.accountByKey).toEqual({ "key-b": "account:key-a" });
  });

  it("Case I2: on one account, the emptied key's day D supersedes a sibling whose rows are a day older", async () => {
    // WHY: the emptied key keeps its own day D in the account grouping (as the SQL twin's
    // key_day does), so the account's newest day is D and the sibling's D-1 rows must drop
    // out. If the emptied key lost its day, the sibling's D-1 rows would survive here while
    // the server still counted them, and every book-mode commit would be refused stale.
    const sameAcct = (id: string) => ({
      id,
      user_id: "user-1",
      exchange: "binance",
      venue_account_id: "acct-1",
    });
    const client = fakeClient(
      [sameAcct("key-a"), sameAcct("key-b")],
      [h("key-a", D, "BTC"), h("key-b", "2026-10-09", "ETH")],
      undefined,
      [
        poll("key-a", "2026-10-10T11:00:00+00:00", {
          final_status: "complete",
          row_count: 0,
          asof: D,
        }),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual(EMPTY(["key-a"]));
  });

  it("only the emptied key is hidden: another key's rows are untouched", async () => {
    // WHY: the hide is per key; a quiet or non-empty neighbour keeps its book.
    const client = fakeClient(
      [...deribit, { id: "key-o", user_id: "user-1", exchange: "okx" }],
      [...morningRows, h("key-o", D, "SOL-PERP")],
      undefined,
      [cleanRc("2026-10-10T11:00:00+00:00", 0)],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-o:2026-10-10:SOL-PERP"]);
  });
});


// ---------------------------------------------------------------------------
// Review C4 SFH-C4-01. Keys that read ONE exchange account (the D-09 account
// identity, `accountIdentityTokens`) are one reading of that account. Only the
// keys holding the account's newest reading contribute rows, so a departed
// key's last poll cannot stand in for a position a live key on the same
// account has since closed.
// ---------------------------------------------------------------------------
describe("fetchLatestHoldingsPerKey: one exchange account, one reading (SFH-C4-01)", () => {
  const departed = {
    id: "key-old",
    user_id: "user-1",
    exchange: "binance",
    venue_account_id: "acct-1",
  };
  const live = {
    id: "key-new",
    user_id: "user-1",
    exchange: "Binance",
    venue_account_id: "acct-1",
  };

  it("a live key's newer reading supersedes a departed key's older rows on the same account", async () => {
    const client = fakeClient(
      [departed, live],
      [h("key-old", "2026-08-31", "BTC-PERP"), h("key-new", "2026-09-29", "ETH-PERP")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-new:2026-09-29:ETH-PERP"]);
  });

  it("a live key whose newest clean poll read nothing supersedes them too", async () => {
    const client = fakeClient(
      [departed, live],
      [h("key-old", "2026-08-31", "BTC-PERP"), h("key-new", "2026-09-20", "ETH-PERP")],
      undefined,
      [
        poll("key-new", "2026-09-29T04:00:05+00:00", {
          final_status: "complete",
          row_count: 0,
          asof: "2026-09-29",
        }),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual({ data: [], error: null, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: ["key-new"] });
  });

  it("a live key that never wrote a row but polled clean and empty supersedes them too", async () => {
    const client = fakeClient(
      [departed, live],
      [h("key-old", "2026-08-31", "BTC-PERP")],
      undefined,
      [
        poll("key-new", "2026-09-29T04:00:05+00:00", {
          final_status: "complete",
          row_count: 0,
          asof: "2026-09-29",
        }),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual({ data: [], error: null, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: ["key-new"] });
  });

  it("a marker link joins the account when the marked key has no venue id of its own", async () => {
    const marked = {
      id: "key-new",
      user_id: "user-1",
      exchange: "binance",
      venue_account_id: null,
      account_share_kind: "duplicate",
      account_shared_with_api_key_id: "key-old",
    };
    const client = fakeClient(
      [departed, marked],
      [h("key-old", "2026-08-31", "BTC-PERP"), h("key-new", "2026-09-29", "ETH-PERP")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-new:2026-09-29:ETH-PERP"]);
  });

  it("a live key that never polled leaves the departed key's rows standing", async () => {
    const client = fakeClient([departed, live], [h("key-old", "2026-08-31", "BTC-PERP")]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-old:2026-08-31:BTC-PERP"]);
  });

  it("a key whose last reading is OLDER than the departed key's does not supersede it", async () => {
    const client = fakeClient(
      [departed, live],
      [h("key-old", "2026-08-31", "BTC-PERP"), h("key-new", "2026-08-15", "ETH-PERP")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-old:2026-08-31:BTC-PERP"]);
  });

  it("keys on DIFFERENT accounts each keep their own latest rows", async () => {
    const other = { ...live, venue_account_id: "acct-2" };
    const client = fakeClient(
      [departed, other],
      [h("key-old", "2026-08-31", "BTC-PERP"), h("key-new", "2026-09-29", "ETH-PERP")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-new:2026-09-29:ETH-PERP",
      "key-old:2026-08-31:BTC-PERP",
    ]);
  });

  it("keys with no known account identity are each their own account", async () => {
    const client = fakeClient(
      [
        { id: "key-a", user_id: "user-1", exchange: "binance", venue_account_id: null },
        { id: "key-b", user_id: "user-1", exchange: "binance", venue_account_id: null },
      ],
      [h("key-a", "2026-08-31", "BTC-PERP"), h("key-b", "2026-09-29", "ETH-PERP")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-a:2026-08-31:BTC-PERP",
      "key-b:2026-09-29:ETH-PERP",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Phase 170.4 plan 11 (D-10). The read keeps EVERY tied key (the Scenario
// fingerprint's row set, which the commit RPC recomputes) and names the account
// token each contributing key was grouped by, so a dollar total can apply
// `oneKeyPerAccountDay` with the same identity.
// ---------------------------------------------------------------------------
describe("fetchLatestHoldingsPerKey: accountByKey (170.4 plan 11, D-10)", () => {
  const sameAccount = (id: string) => ({
    id,
    user_id: "user-1",
    exchange: "binance",
    venue_account_id: "acct-1",
  });

  it("two tied keys of one account are BOTH returned and share one account token", async () => {
    const client = fakeClient(
      [
        sameAccount("key-a"),
        sameAccount("key-b"),
        { id: "key-c", user_id: "user-1", exchange: "binance", venue_account_id: null },
      ],
      [
        h("key-a", "2026-10-11", "BTC"),
        h("key-b", "2026-10-11", "BTC"),
        h("key-c", "2026-10-11", "ETH"),
      ],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.error).toBeNull();
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-a:2026-10-11:BTC",
      "key-b:2026-10-11:BTC",
      "key-c:2026-10-11:ETH",
    ]);
    expect(res.accountByKey).toEqual({
      "key-a": "account:key-a",
      "key-b": "account:key-a",
      "key-c": "key:key-c",
    });
  });

  it("only contributing keys are named: a superseded key is absent", async () => {
    const client = fakeClient(
      [sameAccount("key-old"), sameAccount("key-new")],
      [h("key-old", "2026-08-31", "BTC-PERP"), h("key-new", "2026-09-29", "ETH-PERP")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-new:2026-09-29:ETH-PERP"]);
    expect(res.accountByKey).toEqual({ "key-new": "account:key-new" });
  });
});

// ---------------------------------------------------------------------------
// Phase 225 CONN-03 (CONTEXT Q6, plan 15). One login on two set servers is two
// accounts. The identity input is only as good as the select that feeds it:
// a mock that returns every column would pass with `venue_server` dropped from
// the select, so the fake above projects api_keys rows to the selected columns.
// ---------------------------------------------------------------------------
describe("the account identity carries venue_server (225 CONN-03, CONTEXT Q6)", () => {
  const mt5 = (id: string, venue_server: string | null) => ({
    id,
    user_id: "user-1",
    exchange: "mt5",
    venue_account_id: "L1",
    venue_server,
  });

  it("keyAccountOf puts two servers of one login in two accounts and a no-server key beside them in its own key:<id>", () => {
    const base = { exchange: "mt5", venue_account_id: "L1", account_share_kind: null, account_shared_with_api_key_id: null };
    const of = keyAccountOf([
      { id: "k-a", venue_server: "srv-a", ...base },
      { id: "k-b", venue_server: "srv-b", ...base },
      { id: "k-c", venue_server: null, ...base },
    ]);
    expect(of("k-a")).toBe("account:k-a");
    expect(of("k-b")).toBe("account:k-b");
    expect(of("k-c")).toBe("key:k-c");
  });

  it("keyAccountOf throws HoldingsIdentityError for a key absent from keys and keeps key:<id> for a key in keys it cannot place (HOLD-01)", () => {
    const base = { exchange: "mt5", venue_account_id: "L1", account_share_kind: null, account_shared_with_api_key_id: null };
    const of = keyAccountOf([
      { id: "k-a", venue_server: "srv-a", ...base },
      { id: "k-b", venue_server: "srv-b", ...base },
      { id: "k-c", venue_server: null, ...base },
    ]);
    // In keys, identity cannot place it: legitimate own account.
    expect(of("k-c")).toBe("key:k-c");
    expect(of("k-a")).toBe("account:k-a");
    // Absent from keys: the identity read is incomplete, so fail loud.
    // Asserted by name, never by importing the class (a pre-fix run must fail on behaviour).
    let thrown: unknown = null;
    try {
      of("absent");
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ name: "HoldingsIdentityError" });
  });

  it("fetchLatestHoldingsPerKey's api_keys select names venue_server", async () => {
    apiKeySelects.length = 0;
    await fetchLatestHoldingsPerKey(fakeClient([mt5("k-a", "srv-a")], []), "user-1", COLS);
    expect(apiKeySelects).toHaveLength(1);
    expect(apiKeySelects[0]).toBe(KEY_IDENTITY_COLUMNS);
    expect(apiKeySelects[0].split(",").map((c) => c.trim())).toContain("venue_server");
  });

  it("a key read that projects rows to the selected columns still splits two servers of one login", async () => {
    const client = fakeClient(
      [mt5("k-a", "srv-a"), mt5("k-b", "srv-b")],
      [h("k-a", "2026-10-11", "BTC"), h("k-b", "2026-10-11", "ETH")],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.error).toBeNull();
    expect(res.accountByKey).toEqual({ "k-a": "account:k-a", "k-b": "account:k-b" });
  });
});

// ---------------------------------------------------------------------------
// Review C4 round 2 WR-R2-03 / SFH-R2-02. A key whose rows came from a poll
// that could not read its open positions (`complete_with_warnings` on the
// rows' own day) is named in `partialReads`, with the rows' day. The flag follows the poll
// that WROTE the rows the read returns, never the key's current status: a
// failed poll records `sync_failed` and writes nothing, so the rows and their
// poll's record both stay, and so must the flag.
// ---------------------------------------------------------------------------
describe("fetchLatestHoldingsPerKey: the poll that wrote the rows could not read positions (WR-R2-03)", () => {
  const binance = [{ id: "key-b", user_id: "user-1", exchange: "binance" }];
  const spotOnly = [h("key-b", "2026-09-05", "USDT"), h("key-b", "2026-09-05", "BTC")];
  const partial = poll("key-b", "2026-09-05T04:00:05+00:00", {
    final_status: "complete_with_warnings",
    row_count: 2,
    asof: "2026-09-05",
  });
  const failed = (createdAt: string): AuditDb => ({
    ...poll("key-b", createdAt, { error_kind: "rate_limit", sanitized_message: "429" }),
    action: "allocator.holdings.sync_failed",
  });

  it("a partial poll names the key", async () => {
    const client = fakeClient(binance, spotOnly, undefined, [partial]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.error).toBeNull();
    expect(res.partialReads).toEqual([{ api_key_id: "key-b", asof: "2026-09-05" }]);
  });

  it("a partial poll, then a failed poll: the rows stay and so does the flag", async () => {
    const client = fakeClient(binance, spotOnly, undefined, [
      partial,
      failed("2026-09-06T04:00:05+00:00"),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[]).sort()).toEqual([
      "key-b:2026-09-05:BTC",
      "key-b:2026-09-05:USDT",
    ]);
    expect(res.partialReads).toEqual([{ api_key_id: "key-b", asof: "2026-09-05" }]);
  });

  it("a later clean poll on the same day read the positions: no flag", async () => {
    const client = fakeClient(binance, [...spotOnly, h("key-b", "2026-09-05", "BTC-PERP")], undefined, [
      partial,
      poll("key-b", "2026-09-05T11:00:00+00:00", {
        final_status: "complete",
        row_count: 3,
        asof: "2026-09-05",
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.partialReads).toEqual([]);
  });

  it("a later clean poll on a later day: no flag", async () => {
    const client = fakeClient(binance, [...spotOnly, h("key-b", "2026-09-06", "BTC-PERP")], undefined, [
      partial,
      poll("key-b", "2026-09-06T04:00:05+00:00", {
        final_status: "complete",
        row_count: 1,
        asof: "2026-09-06",
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-b:2026-09-06:BTC-PERP"]);
    expect(res.partialReads).toEqual([]);
  });

  it("a partial poll on a day other than the rows' day did not write them: no flag", async () => {
    // A partial poll that read no spot row either writes nothing, so the key's
    // rows are still an older, complete poll's.
    const client = fakeClient(binance, spotOnly, undefined, [
      poll("key-b", "2026-09-06T04:00:05+00:00", {
        final_status: "complete_with_warnings",
        row_count: 0,
        asof: "2026-09-06",
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toHaveLength(2);
    expect(res.partialReads).toEqual([]);
  });

  it("a partial event with no recorded day is no evidence: no flag", async () => {
    const client = fakeClient(binance, spotOnly, undefined, [
      poll("key-b", "2026-09-05T04:00:05+00:00", {
        final_status: "complete_with_warnings",
        row_count: 2,
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.partialReads).toEqual([]);
  });

  it("a partial key whose account a newer reading superseded contributes no rows and no flag", async () => {
    const client = fakeClient(
      [
        { id: "key-b", user_id: "user-1", exchange: "binance", venue_account_id: "acct-1" },
        { id: "key-n", user_id: "user-1", exchange: "binance", venue_account_id: "acct-1" },
      ],
      [...spotOnly, h("key-n", "2026-09-07", "ETH-PERP")],
      undefined,
      [partial],
    );
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(ids(res.data as Row[])).toEqual(["key-n:2026-09-07:ETH-PERP"]);
    expect(res.partialReads).toEqual([]);
  });

  it("another user's partial event is never read", async () => {
    const client = fakeClient(binance, spotOnly, undefined, [{ ...partial, user_id: "user-2" }]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.partialReads).toEqual([]);
  });

  it("an error returns no flags", async () => {
    const client = fakeClient(binance, spotOnly, {
      table: "allocator_holdings",
      select: COLS,
      message: "rls denied",
    }, [partial]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual({ data: null, error: { message: "rls denied" }, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] });
  });
});

// ---------------------------------------------------------------------------
// 164.6.6.2.1 CR-01: a poll that left a native-unit account unpriced.
// ---------------------------------------------------------------------------
describe("nativeUnpricedDay (CR-01)", () => {
  it("reads the day from a payload flagged native_unpriced", () => {
    expect(nativeUnpricedDay({ native_unpriced: true, asof: "2026-10-10" })).toBe("2026-10-10");
  });

  it.each([
    ["no flag", { asof: "2026-10-10" }],
    ["flag false", { asof: "2026-10-10", native_unpriced: false }],
    ["flag as a string", { asof: "2026-10-10", native_unpriced: "true" }],
    ["flag without a day", { native_unpriced: true }],
    ["flag with a malformed day", { asof: "Oct 10", native_unpriced: true }],
    ["null payload", null],
    ["a non-object", "native_unpriced"],
  ])("is null for %s", (_label, payload) => {
    expect(nativeUnpricedDay(payload)).toBeNull();
  });

  it("uses the kind prefix the Python poll writes (pinned across runtimes)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const py = readFileSync(
      join(process.cwd(), "analytics-service/services/allocator_positions.py"),
      "utf8",
    );
    expect(py).toContain(`NATIVE_UNPRICED_KIND_PREFIX = "${NATIVE_UNPRICED_KIND_PREFIX}"`);
  });
});

const record = (keyId: string, asof: string, extra: Record<string, unknown> = {}) => ({
  allocator_id: "user-1",
  kind: `${NATIVE_UNPRICED_KIND_PREFIX}${keyId}`,
  payload: { native_unpriced: true, asof, ...extra },
});

describe("fetchLatestHoldingsPerKey: a native key the newest poll left unpriced (CR-01)", () => {
  const btc = [{ id: "key-btc", user_id: "user-1", exchange: "mt5" }];
  const priced = [h("key-btc", "2026-10-09", "ACCOUNT-0123abcd")];

  it("contributes nothing once the poll's record is dated after its rows", async () => {
    const client = fakeClient(btc, priced, undefined, [], [record("key-btc", "2026-10-10")]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res).toEqual({ data: [], error: null, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] });
  });

  it("keeps the rows when the record is of the rows' own day", async () => {
    const client = fakeClient(btc, priced, undefined, [], [record("key-btc", "2026-10-09")]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toEqual(priced);
  });

  it("ignores another key's record", async () => {
    const client = fakeClient(btc, priced, undefined, [], [record("key-other", "2026-10-10")]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toEqual(priced);
  });

  it("a forged audit event is no evidence: the same event shapes the poll once wrote change nothing", async () => {
    // log_audit_event lets the owner insert any action/entity/metadata for their own key.
    const client = fakeClient(btc, priced, undefined, [
      poll("key-btc", "2026-10-10T04:00:05+00:00", {
        final_status: "complete_with_warnings",
        row_count: 0,
        asof: "2026-10-10",
        native_unpriced: true,
      }),
    ]);
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.data).toEqual(priced);
  });

  it("a failed record read keeps the key's rows (no worse than before) and is logged, not swallowed", async () => {
    const client = fakeClient(
      btc,
      priced,
      { table: "allocator_equity_derived", select: "payload", message: "derived read down" },
      [],
      [record("key-btc", "2026-10-10")],
    );
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await fetchLatestHoldingsPerKey(client, "user-1", COLS);
    expect(res.error).toBeNull();
    expect(res.data).toEqual(priced);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining("native-unpriced record read failed"),
      "derived read down",
    );
    err.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Phase 170.4 plan 12 (D-08, D-10, T-170.4-31). The scenario commit's server AUM
// is PERSISTED, so it rests on rows and markers only. `{ auditEvidence: false }` reads
// no audit row at all, by choice (the poll events have been service-written since
// migration 20261014120100): no clean-poll supersession, no partial-read day.
// ---------------------------------------------------------------------------
describe("fetchLatestHoldingsPerKey: { auditEvidence: false } (170.4 plan 12)", () => {
  const deribit = [{ id: "key-d", user_id: "user-1", exchange: "deribit" }];
  const rows = [h("key-d", "2026-10-10", "BTC-PERP")];
  const cleanEmptyPoll = poll("key-d", "2026-10-11T04:00:05+00:00", {
    final_status: "complete",
    row_count: 0,
    asof: "2026-10-11",
  });
  const withTableLog = (client: ReturnType<typeof fakeClient>) => {
    const tables: string[] = [];
    const wrapped = {
      from: (t: string) => {
        tables.push(t);
        return (client as unknown as { from: (t: string) => unknown }).from(t);
      },
    } as unknown as ReturnType<typeof fakeClient>;
    return { wrapped, tables };
  };

  it("issues no audit_log read at all", async () => {
    const { wrapped, tables } = withTableLog(fakeClient(deribit, rows, undefined, [cleanEmptyPoll]));
    await fetchLatestHoldingsPerKey(wrapped, "user-1", COLS, { auditEvidence: false });
    expect(tables).not.toContain("audit_log");
    expect(tables).toEqual(expect.arrayContaining(["api_keys", "allocator_holdings", "allocator_equity_derived"]));
  });

  it("KNOWN LIMIT: a newer clean empty poll supersedes the key's rows on the dashboard (default) and cannot in the commit's mode", async () => {
    const dashboard = await fetchLatestHoldingsPerKey(
      fakeClient(deribit, rows, undefined, [cleanEmptyPoll]),
      "user-1",
      COLS,
    );
    expect(dashboard.data).toEqual([]);
    const commit = await fetchLatestHoldingsPerKey(
      fakeClient(deribit, rows, undefined, [cleanEmptyPoll]),
      "user-1",
      COLS,
      { auditEvidence: false },
    );
    expect(ids(commit.data as Row[])).toEqual(["key-d:2026-10-10:BTC-PERP"]);
  });

  it("KNOWN LIMIT, same day (D-02): a clean empty poll on the rows' own day hides the key on the dashboard and cannot in the commit's mode", async () => {
    // WHY: the display may supersede, the persisted figure may not, and D-02 widened the
    // display side to the rows' own day. The commit's mode reads no audit evidence, so the
    // same key keeps its rows there until its next written rows.
    const sameDayEmptyPoll = poll("key-d", "2026-10-10T11:00:00+00:00", {
      final_status: "complete",
      row_count: 0,
      asof: "2026-10-10",
    });
    // The commit's mode is asserted first: it holds on today's code and with D-02 alike,
    // so a red run of the next assertion is the dashboard half alone.
    const commit = await fetchLatestHoldingsPerKey(
      fakeClient(deribit, rows, undefined, [sameDayEmptyPoll]),
      "user-1",
      COLS,
      { auditEvidence: false },
    );
    expect(ids(commit.data as Row[])).toEqual(["key-d:2026-10-10:BTC-PERP"]);
    const dashboard = await fetchLatestHoldingsPerKey(
      fakeClient(deribit, rows, undefined, [sameDayEmptyPoll]),
      "user-1",
      COLS,
    );
    expect(dashboard.data).toEqual([]);
  });

  it("names no partial read even when a partial poll event wrote the rows' day", async () => {
    const partialPoll = poll("key-d", "2026-10-10T04:00:05+00:00", {
      final_status: "complete_with_warnings",
      row_count: 1,
      asof: "2026-10-10",
    });
    const dashboard = await fetchLatestHoldingsPerKey(
      fakeClient(deribit, rows, undefined, [partialPoll]),
      "user-1",
      COLS,
    );
    expect(dashboard.partialReads).toEqual([{ api_key_id: "key-d", asof: "2026-10-10" }]);
    const commit = await fetchLatestHoldingsPerKey(
      fakeClient(deribit, rows, undefined, [partialPoll]),
      "user-1",
      COLS,
      { auditEvidence: false },
    );
    expect(commit.partialReads).toEqual([]);
    expect(commit.data).toEqual(rows);
  });

  it("still drops a native-unpriced key (service-written evidence) and keeps accountByKey", async () => {
    const res = await fetchLatestHoldingsPerKey(
      fakeClient(
        [
          { id: "key-btc", user_id: "user-1", exchange: "mt5" },
          { id: "key-d", user_id: "user-1", exchange: "deribit" },
        ],
        [h("key-btc", "2026-10-09", "ACCOUNT-0123abcd"), h("key-d", "2026-10-10", "BTC-PERP")],
        undefined,
        [],
        [record("key-btc", "2026-10-10")],
      ),
      "user-1",
      COLS,
      { auditEvidence: false },
    );
    expect(ids(res.data as Row[])).toEqual(["key-d:2026-10-10:BTC-PERP"]);
    expect(res.accountByKey).toEqual({ "key-d": "key:key-d" });
  });

  it("a failed marker read is surfaced as markerReadError and the rows are kept", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await fetchLatestHoldingsPerKey(
      fakeClient(
        deribit,
        rows,
        { table: "allocator_equity_derived", select: "payload", message: "derived read down" },
        [],
        [record("key-d", "2026-10-11")],
      ),
      "user-1",
      COLS,
      { auditEvidence: false },
    );
    expect(res.error).toBeNull();
    expect(res.markerReadError).toBe("derived read down");
    expect(res.data).toEqual(rows);
    err.mockRestore();
  });

  it("markerReadError is null when every marker read succeeded", async () => {
    const res = await fetchLatestHoldingsPerKey(fakeClient(deribit, rows), "user-1", COLS);
    expect(res.markerReadError).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Phase 235 HOLD-04 (server half, reader level). Every arm above fails the WHOLE
// `allocator_equity_derived` table, so every key's marker read fails together and
// an aggregation that only looked at the first key would pass. These arms fail
// ONE key's marker read while its sibling's succeeds, in both orders that matter.
// ---------------------------------------------------------------------------
describe("Phase 235 HOLD-04: one key's failed marker read in a multi-key book", () => {
  /**
   * Wraps `client` so the `allocator_equity_derived` read whose `kind` filter names one
   * of `failingKeyIds` resolves `{ data: null, error }`; every other read is delegated.
   * `failedKinds` records which marker kinds were actually failed, so an arm can prove
   * the wrapper hit exactly the intended key and not the whole table.
   */
  const failMarkerReadFor = (
    client: ReturnType<typeof fakeClient>,
    failingKeyIds: string[],
    message: string,
  ) => {
    const failingKinds = new Set(failingKeyIds.map((id) => `${NATIVE_UNPRICED_KIND_PREFIX}${id}`));
    const failedKinds: string[] = [];
    type Inner = {
      select: (c: string) => unknown;
      eq: (c: string, v: unknown) => unknown;
      limit: (n: number) => unknown;
      then: (resolve: (v: unknown) => void) => void;
    };
    const wrapped = {
      from: (table: string) => {
        const inner = (client as unknown as { from: (t: string) => Inner }).from(table);
        if (table !== "allocator_equity_derived") return inner;
        let kind: string | null = null;
        const chain = {
          select(c: string) {
            inner.select(c);
            return chain;
          },
          eq(c: string, v: unknown) {
            if (c === "kind") kind = String(v);
            inner.eq(c, v);
            return chain;
          },
          limit(n: number) {
            inner.limit(n);
            return chain;
          },
          then(resolve: (v: unknown) => void) {
            if (kind !== null && failingKinds.has(kind)) {
              failedKinds.push(kind);
              resolve({ data: null, error: { message } });
              return;
            }
            inner.then(resolve);
          },
        };
        return chain;
      },
    } as unknown as ReturnType<typeof fakeClient>;
    return { wrapped, failedKinds };
  };

  it("a LATER key's failed marker read still raises markerReadError, else the dashboard shows stale rows silently", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { wrapped, failedKinds } = failMarkerReadFor(
        fakeClient(
          [
            { id: "key-a", user_id: "user-1" },
            { id: "key-b", user_id: "user-1" },
          ],
          [h("key-a", "2026-10-10", "BTC-PERP"), h("key-b", "2026-10-10", "ETH-PERP")],
        ),
        ["key-b"],
        "second key marker read down",
      );
      const res = await fetchLatestHoldingsPerKey(wrapped, "user-1", COLS);
      // The wrapper failed the SECOND key's marker only; the first key read fine.
      expect(failedKinds).toEqual([`${NATIVE_UNPRICED_KIND_PREFIX}key-b`]);
      expect(res.error).toBeNull();
      expect(res.markerReadError).toBe("second key marker read down");
      expect(ids(res.data as Row[]).sort()).toEqual([
        "key-a:2026-10-10:BTC-PERP",
        "key-b:2026-10-10:ETH-PERP",
      ]);
    } finally {
      err.mockRestore();
    }
  });

  it("a zero-row key's failed marker read after a healthy key is not lost, else the dashboard shows stale rows silently", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { wrapped, failedKinds } = failMarkerReadFor(
        fakeClient(
          [
            { id: "key-a", user_id: "user-1" },
            { id: "key-empty", user_id: "user-1" },
          ],
          [h("key-a", "2026-10-10", "BTC-PERP")],
        ),
        ["key-empty"],
        "zero-row key marker read down",
      );
      const res = await fetchLatestHoldingsPerKey(wrapped, "user-1", COLS);
      expect(failedKinds).toEqual([`${NATIVE_UNPRICED_KIND_PREFIX}key-empty`]);
      expect(res.error).toBeNull();
      expect(res.markerReadError).toBe("zero-row key marker read down");
      expect(ids(res.data as Row[])).toEqual(["key-a:2026-10-10:BTC-PERP"]);
    } finally {
      err.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// Phase 292 plan 05 (EXPO-01, CONTEXT "$0 or —"). `emptyReadKeyIds` is the
// per-key display signal behind the Exposure-by-key table's `$0`: a key whose
// newest clean poll, at its account's newest reading day, read exactly zero
// rows. It reuses the evidence the reader already holds; it adds no read.
// Display only: the scenario mode ({ auditEvidence: false }) carries none.
// ---------------------------------------------------------------------------
describe("fetchLatestHoldingsPerKey: emptyReadKeyIds (292-05, EXPO-01)", () => {
  const D = "2026-10-10";
  const PREV = "2026-10-09";
  const cleanPoll = (keyId: string, createdAt: string, rowCount: number, asof: string) =>
    poll(keyId, createdAt, { final_status: "complete", row_count: rowCount, asof });
  const worldKeys = [
    { id: "key-A", user_id: "user-1", exchange: "deribit" },
    { id: "key-B", user_id: "user-1", exchange: "okx" },
    { id: "key-C", user_id: "user-1", exchange: "mt5" },
    { id: "key-D", user_id: "user-1", exchange: "binance" },
  ];
  const worldRows = [
    h("key-A", D, "BTC-PERP"),
    h("key-B", PREV, "ETH-PERP"),
    h("key-C", PREV, "ACCOUNT-0123abcd"),
    h("key-D", D, "SOL-PERP"),
  ];
  const worldAudit = [
    // A: a same-day clean empty poll, the key's newest poll of any outcome.
    cleanPoll("key-A", "2026-10-10T11:00:00+00:00", 0, D),
    // B: a LATER clean poll that read 3 rows (another key's upsert took them).
    cleanPoll("key-B", "2026-10-10T04:00:05+00:00", 3, D),
  ];
  const worldDerived = [record("key-C", D)];

  it("only a clean poll that read zero rows is an empty read", async () => {
    const res = await fetchLatestHoldingsPerKey(
      fakeClient(worldKeys, worldRows, undefined, worldAudit, worldDerived),
      "user-1",
      COLS,
    );
    expect(res.error).toBeNull();
    // Only key-D's rows contribute: A is read empty, B's rows are not what it
    // holds now, C is unpriced. Of the three, only A was READ and found empty.
    expect(ids(res.data as Row[])).toEqual(["key-D:2026-10-10:SOL-PERP"]);
    expect(res.emptyReadKeyIds).toEqual(["key-A"]);
  });

  it("a later clean poll that read zero rows is an empty read", async () => {
    const res = await fetchLatestHoldingsPerKey(
      fakeClient(
        [{ id: "key-E", user_id: "user-1", exchange: "okx" }],
        [],
        undefined,
        [cleanPoll("key-E", "2026-10-10T04:00:05+00:00", 0, D)],
      ),
      "user-1",
      COLS,
    );
    expect(res.data).toEqual([]);
    expect(res.emptyReadKeyIds).toEqual(["key-E"]);
  });

  it("a superseded key is not an empty read", async () => {
    // key-old and key-new read ONE account. key-old's same-day clean empty poll
    // is dated PREV; key-new read the account a day later with rows. The
    // account's newest reading is key-new's, so key-old's emptiness is stale.
    const account = (id: string) => ({
      id,
      user_id: "user-1",
      exchange: "binance",
      venue_account_id: "acct-1",
    });
    const res = await fetchLatestHoldingsPerKey(
      fakeClient(
        [account("key-old"), account("key-new")],
        [h("key-old", PREV, "BTC"), h("key-new", D, "ETH")],
        undefined,
        [cleanPoll("key-old", "2026-10-09T11:00:00+00:00", 0, PREV)],
      ),
      "user-1",
      COLS,
    );
    expect(ids(res.data as Row[])).toEqual(["key-new:2026-10-10:ETH"]);
    expect(res.emptyReadKeyIds).toEqual([]);
  });

  it("a clean empty poll followed by a later poll with warnings is not an empty read", async () => {
    // Case C of D-02: the later poll may have written spot rows, so nothing
    // proves the key is empty. The key keeps its rows and is not listed.
    const res = await fetchLatestHoldingsPerKey(
      fakeClient(
        [{ id: "key-d", user_id: "user-1", exchange: "deribit" }],
        [h("key-d", D, "BTC-PERP")],
        undefined,
        [
          cleanPoll("key-d", "2026-10-10T04:00:05+00:00", 0, D),
          poll("key-d", "2026-10-10T11:00:00+00:00", {
            final_status: "complete_with_warnings",
            row_count: 1,
            asof: D,
          }),
        ],
      ),
      "user-1",
      COLS,
    );
    expect(res.data).toHaveLength(1);
    expect(res.emptyReadKeyIds).toEqual([]);
  });

  it("the scenario mode returns no empty-read keys", async () => {
    // The persisted figure rests on rows and markers only (170.4 plan 12): the
    // world that names key-A above names nobody when no audit evidence is read.
    const scenario = await fetchLatestHoldingsPerKey(
      fakeClient(
        [...worldKeys, { id: "key-E", user_id: "user-1", exchange: "okx" }],
        worldRows,
        undefined,
        [...worldAudit, cleanPoll("key-E", "2026-10-10T04:00:05+00:00", 0, D)],
        worldDerived,
      ),
      "user-1",
      COLS,
      { auditEvidence: false },
    );
    expect(scenario.error).toBeNull();
    expect(scenario.emptyReadKeyIds).toEqual([]);
    // Without the opt-out the same world names both keys read empty.
    const dashboard = await fetchLatestHoldingsPerKey(
      fakeClient(
        [...worldKeys, { id: "key-E", user_id: "user-1", exchange: "okx" }],
        worldRows,
        undefined,
        [...worldAudit, cleanPoll("key-E", "2026-10-10T04:00:05+00:00", 0, D)],
        worldDerived,
      ),
      "user-1",
      COLS,
    );
    expect([...dashboard.emptyReadKeyIds].sort()).toEqual(["key-A", "key-E"]);
  });
});
