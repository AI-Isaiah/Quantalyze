import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

/**
 * audit-2026-05-07 P444 — route-level coverage for the RFC 7235 split
 * between 401 (unauthenticated) and 403 (authenticated-but-not-admin).
 *
 * Pre-fix: BOTH branches returned 403 + "Unauthorized" — that test would
 * have asserted 401 and failed on the unauthenticated path. Post-fix
 * the route returns 401 when `auth.getUser()` resolves to a null user
 * and 403 when the user lacks the admin role.
 */

vi.mock("server-only", () => ({}));

const VALID_ORIGIN = { origin: "http://localhost:3000" };

const userState = vi.hoisted<{ current: { id: string } | null }>(() => ({
  current: null,
}));

const adminFlag = vi.hoisted(() => ({ isAdmin: false }));

const insertState = vi.hoisted<{
  row: Record<string, unknown> | null;
  error: { code: string } | null;
}>(() => ({ row: null, error: null }));


// M-0276: rows returned by the DELETE .match().select() — empty array models
// a no-op un-decide (nothing matched the composite filter).
const deleteState = vi.hoisted<{
  rows: Array<{ id: string }>;
  filters: Array<Record<string, unknown>>;
  error: { message: string } | null;
}>(() => ({
  rows: [],
  filters: [],
  error: null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: userState.current },
        error: null,
      }),
    },
    rpc: async () => ({ data: null, error: null }),
    from: () => ({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: { id: "row-id" }, error: null }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/admin", () => ({
  isAdminUser: async () => adminFlag.isAdmin,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        insertState.row = row;
        return {
          select: () => ({
            single: async () => ({
              data: insertState.error ? null : { id: "row-id" },
              error: insertState.error,
            }),
          }),
        };
      },
      delete: () => ({
        match: (filter: Record<string, unknown>) => {
          deleteState.filters.push(filter);
          return Object.assign(Promise.resolve({ error: deleteState.error }), {
            select: async () => ({ data: deleteState.rows, error: null }),
          });
        },
      }),
    }),
  }),
}));

// B15b: spy on checkLimit so the validate-before-limit ordering of the
// params-only DELETE (which the body-marker grep test in limiter-ordering.test.ts
// cannot cover) has a real regression guard. Returns success by default so the
// existing happy-path tests are unaffected.
const rlState = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/ratelimit", () => ({
  adminActionLimiter: { __mock: "adminActionLimiter" },
  checkLimit: async () => {
    rlState.calls += 1;
    return { success: true, retryAfter: 0 };
  },
  rateLimitDenyJson: () =>
    NextResponse.json({ error: "Too many requests" }, { status: 429 }),
}));

function makePostReq(): NextRequest {
  return new NextRequest("http://localhost:3000/api/admin/match/decisions", {
    method: "POST",
    headers: VALID_ORIGIN,
    body: JSON.stringify({
      allocator_id: "alloc-1",
      strategy_id: "strat-1",
      decision: "thumbs_up",
    }),
  });
}

function makeDeleteReq(): NextRequest {
  return new NextRequest(
    "http://localhost:3000/api/admin/match/decisions?allocator_id=alloc-1&strategy_id=strat-1&decision=thumbs_up",
    {
      method: "DELETE",
      headers: VALID_ORIGIN,
    },
  );
}

describe("POST /api/admin/match/decisions — 401 vs 403 (P444)", () => {
  beforeEach(() => {
    userState.current = null;
    adminFlag.isAdmin = false;
    vi.resetModules();
  });

  it("returns 401 when unauthenticated (pre-fix returned 403)", async () => {
    userState.current = null;
    const { POST } = await import("./route");
    const res = await POST(makePostReq());
    // RFC 7235: unauthenticated MUST be 401. Pre-fix this was 403 because
    // the route ran isAdminUser(supabase, null) which returns false,
    // landing on the single 403 branch.
    expect(res.status).toBe(401);
  });

  it("returns 403 when authenticated but not admin", async () => {
    userState.current = { id: "user-1" };
    adminFlag.isAdmin = false;
    const { POST } = await import("./route");
    const res = await POST(makePostReq());
    expect(res.status).toBe(403);
  });

  it("does not return 401 when caller IS an admin (sanity)", async () => {
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    const { POST } = await import("./route");
    const res = await POST(makePostReq());
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("writes a kind the database accepts for a decision that names no original", async () => {
    // WHY: match_decisions_kind_bridge_recommended_v2 refuses bridge_recommended without
    // exactly one original strategy or holding, so every keep, skip and snooze failed.
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    const { POST } = await import("./route");
    expect((await POST(makePostReq())).status).toBe(200);
    expect(insertState.row).toMatchObject({ decision: "thumbs_up", kind: "voluntary_add" });
    expect(insertState.row).not.toHaveProperty("original_strategy_id");
    expect(insertState.row).not.toHaveProperty("original_holding_ref");
  });

  it.each([
    ["a new keep", null],
    ["a keep that is already stored", { code: "23505" }],
  ])("%s replaces the founder's skip", async (_label, insertError) => {
    // WHY: the match engine leaves out any strategy with a thumbs_down, so a kept
    // strategy with an old skip would disappear at the next recompute.
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    insertState.error = insertError;
    deleteState.filters = [];
    try {
      const { POST } = await import("./route");
      expect((await POST(makePostReq())).status).toBe(200);
      expect(deleteState.filters).toEqual([
        {
          allocator_id: "alloc-1",
          strategy_id: "strat-1",
          decision: "thumbs_down",
          kind: "voluntary_add",
        },
      ]);

      deleteState.error = { message: "timeout" };
      expect((await POST(makePostReq())).status).toBe(500);
    } finally {
      insertState.error = null;
      deleteState.error = null;
    }
  });
});

describe("POST /api/admin/match/decisions — canonical error shape (C-0043)", () => {
  beforeEach(() => {
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    vi.resetModules();
  });

  it("returns canonical { error: string } shape for invalid decision value", async () => {
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost:3000/api/admin/match/decisions", {
      method: "POST",
      headers: VALID_ORIGIN,
      body: JSON.stringify({
        allocator_id: "alloc-1",
        strategy_id: "strat-1",
        decision: "thumbs_sideways",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = (await res.json()) as Record<string, unknown>;
    // C-0043: canonical shape is flat `{ error: string }` — NOT the
    // legacy/mixed `{ error, fields: { name: string[] } }` shape. Assert
    // both directions so regressions surface either way.
    expect(typeof json.error).toBe("string");
    expect(json.error).toContain("decision");
    expect(json).not.toHaveProperty("fields");
    expect(Object.keys(json)).toEqual(["error"]);
  });
});

describe("DELETE /api/admin/match/decisions — 401 vs 403 (P444)", () => {
  beforeEach(() => {
    userState.current = null;
    adminFlag.isAdmin = false;
    vi.resetModules();
  });

  it("returns 401 when unauthenticated (pre-fix returned 403)", async () => {
    userState.current = null;
    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq());
    expect(res.status).toBe(401);
  });

  it("returns 403 when authenticated but not admin", async () => {
    userState.current = { id: "user-1" };
    adminFlag.isAdmin = false;
    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq());
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/admin/match/decisions — M-0276 no-op vs match", () => {
  beforeEach(() => {
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    deleteState.rows = [];
    vi.resetModules();
  });

  it("M-0276: a DELETE matching zero rows returns 404, not a misleading 200", async () => {
    // No decision matched the (allocator_id, strategy_id, decision) tuple.
    deleteState.rows = [];
    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq());
    // Pre-fix this returned { success: true } (200) for a no-op un-decide —
    // the founder believed they removed a decision that never existed.
    expect(res.status).toBe(404);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.error).toBe("No matching decision to delete");
  });

  it("a DELETE that removes a real decision still returns 200 success", async () => {
    deleteState.rows = [{ id: "dec-1" }];
    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq());
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toMatchObject({ success: true });
  });
});

describe("DELETE /api/admin/match/decisions — B15b validate-before-limit", () => {
  beforeEach(() => {
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    deleteState.rows = [{ id: "dec-1" }];
    rlState.calls = 0;
    vi.resetModules();
  });

  it("missing searchParam → 400 and checkLimit is NOT called (no token burned)", async () => {
    // B15b moved the DELETE limiter BELOW the URL-param validation. A request
    // with no query params fails the `allocator_id is required` 400 before the
    // limiter runs. The body-marker grep ordering test cannot cover a params-
    // only method (no req.json/safeParse marker), so this co-located spy is the
    // regression guard: reverting the limiter above the param checks makes
    // rlState.calls === 1 and fails this test.
    const { DELETE } = await import("./route");
    const req = new NextRequest(
      "http://localhost:3000/api/admin/match/decisions",
      { method: "DELETE", headers: VALID_ORIGIN },
    );
    const res = await DELETE(req);
    expect(res.status).toBe(400);
    expect(rlState.calls).toBe(0);
  });

  it("valid DELETE consumes exactly one token (the limiter still fires after validation)", async () => {
    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq());
    expect(res.status).toBe(200);
    expect(rlState.calls).toBe(1);
  });
});
