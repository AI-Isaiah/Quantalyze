/**
 * Phase 289 plan 09 (EXPO-02, BAUM-01; T-289-27, T-289-28). One base per stored or
 * audited size.
 *
 * An Add allocation commit (`sizing_base: "allocation_aum"`) has its audit row sized
 * `percent_allocated x AUM / 100`, on the AUM the flow divided by: the caller's own
 * stored curve's last point, read server-side, never the holdings sum. When that AUM
 * is a dash the route refuses 422 BEFORE the commit RPC. A request without the field
 * (the Scenario composer) takes the shipped holdings-equity path, byte for byte.
 *
 * Every dollar figure is hand-typed, not computed by the code under test:
 *   holdings (equity basis) = 60,000 (one key, one spot BTC row)
 *   the stored curve's last point = 100,000
 *   a 25% add: 25% x 100,000 = 25,000 (the typed amount); 25% x 60,000 = 15,000 (the wrong base)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/analytics/onboarding-funnel", () => ({
  stampOutcomeMarker: vi.fn(async () => undefined),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { getUserById: vi.fn(), updateUserById: vi.fn() } },
    from: () => {
      throw new Error("[test] route should not touch admin.from()");
    },
  }),
}));

const MOCK_USER = { id: "alloc-A" } as unknown as import("@supabase/supabase-js").User;
vi.mock("@/lib/api/withAllocatorAuth", () => ({
  withAllocatorAuth:
    (h: (req: NextRequest, user: typeof MOCK_USER) => unknown) => (req: NextRequest) =>
      h(req, MOCK_USER),
}));

type Row = Record<string, unknown>;
type KeyFx = {
  id: string;
  exchange: string;
  is_active?: boolean;
  sync_status?: string | null;
  disconnected_at?: string | null;
  venue_account_id?: string | null;
  account_share_kind?: string | null;
  account_shared_with_api_key_id?: string | null;
};
type HoldingFx = {
  api_key_id: string;
  venue: string;
  symbol: string;
  holding_type: string;
  value_usd: number;
  unrealized_pnl_usd?: number | null;
  asof: string;
  updated_at: string;
};

let keysFixture: KeyFx[] = [];
let holdingsFixture: HoldingFx[] = [];
let derivedFixture: Row[] = [];
let forgedAuditFixture: Row[] = [];
let holdingsError: { message: string } | null = null;
let keysError: { message: string } | null = null;
let derivedError: { message: string } | null = null;
const tablesRead: string[] = [];
const holdingsSelects: unknown[] = [];

/** A thenable query that honours eq / like / order / limit over `source`. */
function query(
  source: Row[],
  error: { message: string } | null,
  selectLog?: unknown[],
) {
  const eqs: Array<[string, unknown]> = [];
  const ins: Array<[string, unknown[]]> = [];
  let like: { column: string; prefix: string } | null = null;
  let order: { column: string; ascending: boolean } | null = null;
  let limit: number | null = null;
  let singleMode = false;
  const chain = {
    select: (cols?: unknown) => {
      selectLog?.push(cols);
      return chain;
    },
    eq: (c: string, v: unknown) => {
      eqs.push([c, v]);
      return chain;
    },
    in: (c: string, values: unknown[]) => {
      ins.push([c, values]);
      return chain;
    },
    like: (c: string, pattern: string) => {
      like = { column: c, prefix: pattern.replace(/%$/, "") };
      return chain;
    },
    order: (c: string, o: { ascending: boolean }) => {
      order = { column: c, ascending: o.ascending };
      return chain;
    },
    limit: (n: number) => {
      limit = n;
      return chain;
    },
    maybeSingle: () => {
      singleMode = true;
      return chain;
    },
    then: (resolve: (v: unknown) => void) => {
      if (error) return resolve({ data: null, error });
      let rows = source.filter(
        (r) => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c])),
      );
      if (like) {
        const { column, prefix } = like;
        rows = rows.filter((r) => String(r[column]).startsWith(prefix));
      }
      if (order) {
        const { column, ascending } = order;
        rows = [...rows].sort(
          (a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1),
        );
      }
      if (limit !== null) rows = rows.slice(0, limit);
      return resolve({ data: singleMode ? (rows[0] ?? null) : rows, error: null });
    },
  };
  return chain;
}

const mockRpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: vi.fn((table: string) => {
      tablesRead.push(table);
      if (table === "api_keys") {
        return query(
          keysFixture.map((k) => ({ user_id: "alloc-A", ...k })),
          keysError,
        );
      }
      if (table === "allocator_holdings") {
        return query(
          holdingsFixture.map((h) => ({ allocator_id: "alloc-A", ...h })),
          holdingsError,
          holdingsSelects,
        );
      }
      if (table === "allocator_equity_derived") {
        return query(
          derivedFixture.map((d) => ({ allocator_id: "alloc-A", ...d })),
          derivedError,
        );
      }
      if (table === "audit_log") return query(forgedAuditFixture, null);
      return query([], null);
    }),
    rpc: mockRpc,
  }),
}));

vi.mock("@/lib/ratelimit", () => ({
  userActionLimiter: {},
  checkLimit: vi.fn(async () => ({ success: true })),
  isRateLimitMisconfigured: vi.fn(() => false),
}));
vi.mock("@/lib/audit", () => ({ emit: vi.fn(async () => {}) }));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

import { POST } from "./route";
import { emit } from "@/lib/audit";


function mkReq(body: unknown) {
  return new NextRequest(new URL("http://localhost/api/allocator/scenario/commit"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function okRpc() {
  mockRpc.mockResolvedValueOnce({
    data: {
      ok: true,
      recorded: [
        { index: 0, match_decision_id: "md-1", bridge_outcome_id: "bo-1", kind: "voluntary_add" },
      ],
    },
    error: null,
  });
}

function auditMeta(call = 0): Record<string, unknown> {
  const calls = (emit as unknown as { mock: { calls: unknown[][] } }).mock.calls as Array<
    [unknown, { metadata: Record<string, unknown> }]
  >;
  return calls[call][1].metadata;
}

const STRATEGY_ID = "11111111-2222-4333-8444-555555555555";
const ADD_25 = {
  kind: "voluntary_add" as const,
  strategy_id: STRATEGY_ID,
  percent_allocated: 25,
  size_at_decision_usd: 25000,
  effective_date: "2026-12-01",
};
const REMOVE_BTC = {
  kind: "voluntary_remove" as const,
  holding_ref: "holding:binance:BTC:spot",
  size_at_decision_usd: 1,
  rejection_reason: "underperforming_peers" as const,
};

/** A stored v2 curve row the dashboard reader accepts; the last point is `last`. */
function derivedRow(last: number, over: Record<string, unknown> = {}): Row {
  return {
    kind: "equity_curve",
    payload: {
      version: 2,
      is_trustworthy: true,
      curve: [
        { date: "2026-12-18", equity_usd: last - 2000 },
        { date: "2026-12-19", equity_usd: last },
      ],
      returns: [
        { date: "2026-12-18", r: 0.001 },
        { date: "2026-12-19", r: 0.002 },
      ],
      ...over,
    },
  };
}

/** One live key on a known account, holdings summing to 60,000 and a curve ending at 100,000. */
function readyBook() {
  keysFixture = [
    {
      id: "key-a",
      exchange: "binance",
      is_active: true,
      sync_status: "ok",
      disconnected_at: null,
      venue_account_id: "acct-1",
    },
  ];
  holdingsFixture = [
    {
      api_key_id: "key-a",
      venue: "binance",
      symbol: "BTC",
      holding_type: "spot",
      value_usd: 60000,
      asof: "2026-12-19",
      updated_at: "2026-12-19T04:00:00+00:00",
    },
  ];
  derivedFixture = [derivedRow(100000)];
}

beforeEach(() => {
  vi.clearAllMocks();
  keysFixture = [];
  holdingsFixture = [];
  derivedFixture = [];
  forgedAuditFixture = [];
  holdingsError = null;
  keysError = null;
  derivedError = null;
  tablesRead.length = 0;
  holdingsSelects.length = 0;
  mockRpc.mockReset();
});

describe("289-09 one base: an Add allocation audit row is sized on the curve's last point", () => {
  it("records 25,000 (the typed amount) on server_allocation_aum, never 15,000 (25% of the 60,000 holdings sum)", async () => {
    readyBook();
    okRpc();
    const res = await POST(mkReq({ diffs: [ADD_25], sizing_base: "allocation_aum" }));
    expect(res.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(auditMeta()._size_source).toBe("server_allocation_aum");
    expect(auditMeta().size_at_decision_usd).toBe(25000);
    // The typed amount is recorded beside it and agrees.
    expect(auditMeta().size_at_decision_usd_client).toBe(25000);
  });

  it("does not forward sizing_base to the RPC (the RPC's percent_allocated is authoritative and unchanged)", async () => {
    readyBook();
    okRpc();
    await POST(mkReq({ diffs: [ADD_25], sizing_base: "allocation_aum" }));
    const args = mockRpc.mock.calls[0][1] as { p_diffs: Array<Record<string, unknown>> };
    expect(args.p_diffs[0].percent_allocated).toBe(25);
    expect(JSON.stringify(args)).not.toContain("sizing_base");
  });

  it("reads the caller's OWN curve row only: another allocator's row is never the AUM (T-289-28)", async () => {
    readyBook();
    // Served first, so a read that forgot `.eq("allocator_id", user.id)` would take it.
    derivedFixture = [{ ...derivedRow(999999), allocator_id: "alloc-B" }, ...derivedFixture];
    okRpc();
    const res = await POST(mkReq({ diffs: [ADD_25], sizing_base: "allocation_aum" }));
    expect(res.status).toBe(200);
    expect(auditMeta().size_at_decision_usd).toBe(25000);
  });
});

describe("289-09 refusal: AUM is a dash, so the route refuses 422 before the RPC", () => {
  const AUM_DASH_CASES: Array<[string, () => void]> = [
    ["the caller has no stored curve row", () => { derivedFixture = []; }],
    [
      "the stored curve is not trustworthy",
      () => { derivedFixture = [derivedRow(100000, { is_trustworthy: false })]; },
    ],
    [
      "the book is not ready (a live ccxt key whose account is not yet known)",
      () => { keysFixture[0].venue_account_id = null; },
    ],
    ["the curve read errors", () => { derivedError = { message: "boom" }; }],
    ["the keys read errors", () => { keysError = { message: "boom" }; }],
  ];

  it.each(AUM_DASH_CASES)("when %s", async (_why, arrange) => {
    readyBook();
    arrange();
    okRpc();
    const res = await POST(mkReq({ diffs: [ADD_25], sizing_base: "allocation_aum" }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe("AUM unavailable");
    // The refusal is BEFORE the commit RPC: nothing was recorded.
    expect(mockRpc).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("a keyed request is never told 'Nothing was recorded' (it may retry a send that landed), an unkeyed one still is (WR-04)", async () => {
    readyBook();
    derivedFixture = [];
    const keyed = await POST(
      new NextRequest(new URL("http://localhost/api/allocator/scenario/commit"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": "0123456789abcdef-retry-key",
        },
        body: JSON.stringify({ diffs: [ADD_25], sizing_base: "allocation_aum" }),
      }),
    );
    expect(keyed.status).toBe(422);
    expect((await keyed.json()).detail).not.toMatch(/nothing was recorded/i);
    const unkeyed = await POST(mkReq({ diffs: [ADD_25], sizing_base: "allocation_aum" }));
    expect(unkeyed.status).toBe(422);
    expect((await unkeyed.json()).detail).toMatch(/nothing was recorded/i);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("the flow maps exactly the string the route answers (one literal on both sides)", async () => {
    const { readFileSync } = await import("node:fs");
    const flow = readFileSync(
      "src/app/(dashboard)/allocations/components/AddAllocationFlow.tsx",
      "utf8",
    );
    const route = readFileSync("src/app/api/allocator/scenario/commit/route.ts", "utf8");
    expect(route).toContain('"AUM unavailable"');
    expect(flow).toContain('"AUM unavailable"');
  });
});

describe("289-09 closed scope: sizing_base belongs to voluntary_add only", () => {
  it("a voluntary_remove with sizing_base is a 400 before the RPC", async () => {
    readyBook();
    okRpc();
    const res = await POST(mkReq({ diffs: [REMOVE_BTC], sizing_base: "allocation_aum" }));
    expect(res.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("a batch mixing an add and a remove with sizing_base is a 400 before the RPC", async () => {
    readyBook();
    okRpc();
    const res = await POST(
      mkReq({ diffs: [ADD_25, REMOVE_BTC], sizing_base: "allocation_aum" }),
    );
    expect(res.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("any value but the one literal is refused by the schema (a closed set, never a number)", async () => {
    readyBook();
    okRpc();
    for (const bad of ["holdings", "", 100000, null]) {
      const res = await POST(mkReq({ diffs: [ADD_25], sizing_base: bad }));
      expect(res.status).toBe(400);
    }
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe("289-09 unchanged: a request without sizing_base takes the shipped holdings-equity path", () => {
  it("sizes 25% of the 60,000 holdings equity under server_aum, with a curve present", async () => {
    readyBook();
    okRpc();
    const res = await POST(mkReq({ diffs: [ADD_25] }));
    expect(res.status).toBe(200);
    expect(auditMeta()._size_source).toBe("server_aum");
    expect(auditMeta().size_at_decision_usd).toBe(15000);
  });

  it("still commits with no curve at all (the manual-AUM path of Phase 151 is not refused)", async () => {
    readyBook();
    derivedFixture = [];
    holdingsFixture = [];
    okRpc();
    const res = await POST(mkReq({ diffs: [ADD_25], manual_aum_usd: 80000 }));
    expect(res.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(auditMeta()._size_source).toBe("client_manual_aum");
    // 25% x 80,000, the client-asserted figure under its own sentinel.
    expect(auditMeta().size_at_decision_usd).toBe(20000);
  });
});
