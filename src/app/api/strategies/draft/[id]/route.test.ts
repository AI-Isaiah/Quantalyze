import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * audit-2026-05-07 C-0115 — route-level coverage for the wizard-draft
 * /api/strategies/draft/[id] handlers.
 *
 * The route handles GET (resume a draft) and DELETE (user-initiated
 * "Delete draft" from the wizard chrome). Both are user-scoped and
 * inline-auth'd (not via withAuth) because they need the dynamic [id]
 * param off the App Router ctx.
 *
 * Pre-fix this route had ZERO co-located tests. A regression that broke
 * any of the following four guarantees would land silently:
 *   1. DELETE rejects a wrong-origin request with 403 (CSRF defense).
 *   2. Both verbs return 401 when the caller is unauthenticated.
 *   3. Both verbs return 404 (NOT 401/500) when the row exists but is
 *      not owned by the caller — RLS hides the row, and the route MUST
 *      surface that as "Draft not found" rather than leaking ownership
 *      info via a different status.
 *   4. Both verbs return 200 on the owner happy path.
 *
 * Test 3 (the not-owned case) deliberately models RLS: the user-scoped
 * Supabase client returns `data=null` when the .eq("user_id", userId)
 * filter excludes the row. That is the only signal the route gets that
 * the caller is not the owner — there is no distinct "not yours"
 * branch.
 */

vi.mock("server-only", () => ({}));

const STATE = vi.hoisted(() => ({
  // Auth: null means unauthenticated; otherwise the user id.
  user: null as { id: string } | null,
  // Strategy lookup result. null models RLS-hidden or absent row.
  draftError: null as { message: string; code: string } | null,
  draftRow: null as
    | { id: string; user_id: string; source: string; status: string; api_key_id: string | null; created_at?: string }
    | null,
  // Captured DELETE filter chain (so we can confirm user_id scoping).
  strategiesDeleteCalls: [] as Array<{ column: string; value: unknown }>,
  // M-0347: captured delete_api_key_if_unreferenced RPC invocations. The
  // route's api_keys cleanup is now ONE atomic RPC (single-statement
  // check+delete) instead of a count-then-delete TOCTOU.
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  // Rows the RPC reports deleted: 1 = orphan key revoked, 0 = still
  // referenced (kept). The route audits a revoke ONLY when this is > 0.
  apiKeyRevokeResult: 1 as number,
  // H-0314 (fail-safe): inject an RPC error. The route must treat any RPC
  // failure as "cannot prove the key is orphaned" → skip + warn + still 200,
  // never emit a revoke audit on an unproven delete.
  apiKeyRevokeError: null as { message: string } | null,
  // 294: the holdings rows of the draft's key, and a failed read of them.
  holdings: [] as Array<{ id: string; api_key_id: string }>,
  holdingsError: null as { message: string } | null,
  // 294: the draft's key with its age, and a failed read of it.
  keys: [] as Array<{ id: string; created_at: string }>,
  keysError: null as { message: string } | null,
  // postgrest-js answers an empty 404 with `{ data: null, error: null }`.
  keysAnswerEmpty: false,
  // Captured audit emissions.
  auditCalls: [] as Array<{ action: string; entity_id: unknown }>,
  // 297 DOLLARREAD: the select string the GET issued, and the gated aum answer. `undefined`
  // means "answer the draft's own id with GATED_AUM"; a Map or null overrides it.
  getSelectColumns: null as string | null,
  gatedAnswer: undefined as Map<string, number | null> | null | undefined,
  gatedCalls: [] as Array<{ ids: readonly string[] }>,
}));

// 297 DOLLARREAD: the owner's figure comes from the gated read, never the table select.
vi.mock("@/lib/dollar-figures", () => ({
  readViewerAum: async (_client: unknown, ids: readonly string[]) => {
    STATE.gatedCalls.push({ ids });
    if (STATE.gatedAnswer !== undefined) return STATE.gatedAnswer;
    return new Map(ids.map((id) => [id, 4_200_000] as [string, number | null]));
  },
}));

// 297 review M3: an owner-arm EMPTY answer must reach Sentry, held alive through hold-capture.
const sentry = vi.hoisted(() => ({
  captureToSentry: vi.fn(),
  holdCapture: vi.fn(),
}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: sentry.captureToSentry }));
vi.mock("@/lib/hold-capture", () => ({ holdCapture: sentry.holdCapture }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: STATE.user },
        error: null,
      }),
    },
    // M-0347: the api_keys cleanup now goes through a single atomic RPC.
    // The route must NOT touch from("api_keys") any more — the throw on an
    // unexpected table below doubles as a guard proving that.
    rpc: (fn: string, args: Record<string, unknown>) => {
      STATE.rpcCalls.push({ fn, args });
      return Promise.resolve({
        data: STATE.apiKeyRevokeError ? null : STATE.apiKeyRevokeResult,
        error: STATE.apiKeyRevokeError,
      });
    },
    from: (table: string) => {
      if (table === "strategies") {
        // The route uses two chains:
        //   .select(...).eq().eq().maybeSingle()   (GET, DELETE preflight)
        //   .delete().eq().eq().eq().eq()           (DELETE)
        const buildSelectChain = () => ({
          eq: (_column: string, _value: unknown) => buildSelectChain(),
          maybeSingle: async () => ({ data: STATE.draftRow, error: STATE.draftError }),
        });
        const buildDeleteChain = () => ({
          eq: (column: string, value: unknown) => {
            STATE.strategiesDeleteCalls.push({ column, value });
            // Last .eq() in the route's delete chain is awaited and
            // must resolve to { error: null }. Each intermediate .eq()
            // must keep returning a chainable thenable.
            return Object.assign(buildDeleteChain(), {
              then: (resolve: (v: { error: null }) => void) =>
                resolve({ error: null }),
            });
          },
        });
        return {
          select: (columns?: string) => {
            STATE.getSelectColumns = columns ?? null;
            return buildSelectChain();
          },
          delete: () => buildDeleteChain(),
        };
      }
      if (table === "allocator_holdings") {
        let rows = STATE.holdings;
        const chain = {
          select: () => chain,
          eq: (column: "api_key_id", value: string) => {
            rows = rows.filter((r) => r[column] === value);
            return chain;
          },
          limit: async (n: number) =>
            STATE.holdingsError
              ? { data: null, error: STATE.holdingsError }
              : { data: rows.slice(0, n), error: null },
        };
        return chain;
      }
      if (table === "api_keys") {
        // As PostgREST: the filters run in the database, on instants.
        let rows = STATE.keys;
        const chain = {
          select: () => chain,
          eq: (column: "id", value: string) => {
            rows = rows.filter((r) => r[column] === value);
            return chain;
          },
          lt: (column: "created_at", value: string) => {
            rows = rows.filter((r) => Date.parse(r[column]) < Date.parse(value));
            return chain;
          },
          limit: async (n: number) =>
            STATE.keysError || STATE.keysAnswerEmpty
              ? { data: null, error: STATE.keysError }
              : { data: rows.slice(0, n), error: null },
        };
        return chain;
      }
      throw new Error(`unexpected from(${table})`);
    },
  }),
}));

// 294 KEYREMOVAL: the recompute after a swept key.
const recompose = vi.hoisted(() => ({ recomposeSweptBooks: vi.fn(async () => {}) }));
vi.mock("@/lib/recompose-swept-books", () => recompose);
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => "admin-client" }));

vi.mock("@/lib/ratelimit", () => ({
  userActionLimiter: {},
  checkLimit: vi.fn(async () => ({ success: true })),
}));

vi.mock("@/lib/audit", () => ({
  logAuditEvent: (
    _client: unknown,
    event: { action: string; entity_id: unknown },
  ) => {
    STATE.auditCalls.push({ action: event.action, entity_id: event.entity_id });
  },
}));

const DRAFT_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const API_KEY_ID = "44444444-4444-4444-8444-444444444444";

const VALID_ORIGIN = { origin: "http://localhost:3000" };

function makeGetReq(id = DRAFT_ID): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/strategies/draft/${id}`,
    { method: "GET", headers: VALID_ORIGIN },
  );
}

function makeDeleteReq(id = DRAFT_ID, origin = "http://localhost:3000"): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/strategies/draft/${id}`,
    { method: "DELETE", headers: { origin } },
  );
}

function makeCtx(id = DRAFT_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  STATE.user = null;
  STATE.draftError = null;
  STATE.draftRow = null;
  STATE.strategiesDeleteCalls = [];
  STATE.rpcCalls = [];
  STATE.apiKeyRevokeResult = 1;
  STATE.apiKeyRevokeError = null;
  STATE.holdings = [];
  STATE.holdingsError = null;
  STATE.keys = [];
  STATE.keysError = null;
  STATE.keysAnswerEmpty = false;
  STATE.auditCalls = [];
  STATE.getSelectColumns = null;
  STATE.gatedAnswer = undefined;
  STATE.gatedCalls = [];
  recompose.recomposeSweptBooks.mockClear();
  sentry.captureToSentry.mockReset();
  sentry.holdCapture.mockReset();
});

describe("DELETE /api/strategies/draft/[id] — CSRF defense (C-0115)", () => {
  it("returns 403 when the Origin header is from an unallowed host", async () => {
    // Authenticate + provision a real draft so we know the 403 is from
    // assertSameOrigin, not the auth / lookup branches downstream.
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: null,
    };

    const { DELETE } = await import("./route");
    const res = await DELETE(
      makeDeleteReq(DRAFT_ID, "https://evil.example.com"),
      makeCtx(),
    );

    expect(res.status).toBe(403);
    const body = await res.json();
    // CSRF responses use a stable shape — assert the error key is set.
    expect(body.error).toBeTruthy();

    // The DB delete chain must NOT have executed.
    expect(STATE.strategiesDeleteCalls.length).toBe(0);
    expect(STATE.auditCalls.length).toBe(0);
  });
});

describe("/api/strategies/draft/[id] — 401 unauthenticated (C-0115)", () => {
  it("GET returns 401 when the caller is unauthenticated", async () => {
    STATE.user = null;

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Unauthorized");
  });

  it("DELETE returns 401 when the caller is unauthenticated", async () => {
    STATE.user = null;

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(401);
    // No delete + no audit on the unauthenticated path.
    expect(STATE.strategiesDeleteCalls.length).toBe(0);
    expect(STATE.auditCalls.length).toBe(0);
  });
});

describe("/api/strategies/draft/[id] — 404 when not owned by caller (C-0115)", () => {
  // RLS hides the row from a user-scoped client when the
  // .eq("user_id", userId) filter excludes it. The route surfaces that
  // as "Draft not found" (404) — NOT a distinct 403, to avoid leaking
  // whether the draft id exists for someone else.
  it("GET returns 404 when the row is not owned by the caller", async () => {
    STATE.user = { id: OTHER_USER_ID };
    // draftRow stays null — that's what the user-scoped client returns
    // when RLS + .eq("user_id", OTHER_USER_ID) hides the row.
    STATE.draftRow = null;

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("Draft not found");
  });

  it("DELETE returns 404 when the row is not owned by the caller", async () => {
    STATE.user = { id: OTHER_USER_ID };
    STATE.draftRow = null;

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("Draft not found");
    // Critical: no DB mutation, no audit emission — a non-owner must
    // never trigger the strategies-delete or audit side effects.
    expect(STATE.strategiesDeleteCalls.length).toBe(0);
    expect(STATE.auditCalls.length).toBe(0);
  });
});

// The wizard takes a 404 for "finished in another tab": it drops its state and leaves. A read that merely failed must
// not look like that, because the draft and its key are still there.
describe("/api/strategies/draft/[id] — a failed draft read on DELETE is a 500, never a 404 (294)", () => {
  it("answers 500, deletes nothing and reports it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    STATE.user = { id: OWNER_ID };
    STATE.draftError = { message: "statement timeout", code: "57014" };

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("draft_lookup_failed");
    expect(STATE.strategiesDeleteCalls.length).toBe(0);
    expect(sentry.captureToSentry).toHaveBeenCalledTimes(1);
  });
});

describe("/api/strategies/draft/[id] — a failed gated aum read is a 500, never a draft with an empty figure (297)", () => {
  const ownerDraft = () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };
  };

  it("a null (failed) gated read answers 500 draft_lookup_failed with no-store and no draft body", async () => {
    ownerDraft();
    STATE.gatedAnswer = null;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "draft_lookup_failed" });
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("an answer without the draft's id answers 500 draft_lookup_failed too (the owner arm answers every status)", async () => {
    ownerDraft();
    STATE.gatedAnswer = new Map();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "draft_lookup_failed" });
    errSpy.mockRestore();
  });

  it("an answer without the draft's id is captured to Sentry as owner-empty and held; a failed read is not double-reported here", async () => {
    ownerDraft();
    STATE.gatedAnswer = new Map();
    const chain = Promise.resolve();
    sentry.captureToSentry.mockReturnValue(chain);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { GET } = await import("./route");
    await GET(makeGetReq(), makeCtx());

    expect(sentry.captureToSentry).toHaveBeenCalledTimes(1);
    const [err, opts] = sentry.captureToSentry.mock.calls[0];
    expect((err as Error).message).toBe("owner-arm dollar read returned no row");
    expect(opts.tags).toEqual({ op: "readViewerAum", arm: "owner-empty" });
    expect(opts.extra).toEqual({ id: DRAFT_ID });
    expect(sentry.holdCapture).toHaveBeenCalledWith(chain);

    // A null answer is a failed read: readViewerAum reported it itself, so the route adds nothing.
    sentry.captureToSentry.mockClear();
    sentry.holdCapture.mockClear();
    STATE.gatedAnswer = null;
    await GET(makeGetReq(), makeCtx());
    expect(sentry.captureToSentry).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("the 404 cases make no gated read", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = null;
    const { GET } = await import("./route");
    expect((await GET(makeGetReq(), makeCtx())).status).toBe(404);

    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "csv",
      status: "published",
      api_key_id: null,
    };
    expect((await GET(makeGetReq(), makeCtx())).status).toBe(404);

    expect(STATE.gatedCalls).toEqual([]);
  });
});

describe("/api/strategies/draft/[id] — 200 happy path for the owner (C-0115)", () => {
  it("GET returns 200 + draft body for the owner", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.draft).toBeDefined();
    expect(body.draft.id).toBe(DRAFT_ID);
    expect(body.draft.user_id).toBe(OWNER_ID);
    expect(body.draft.source).toBe("wizard");
    expect(body.draft.status).toBe("draft");
  });

  it("GET selects no aum column and serves the owner's figure through the gated read", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(200);
    // Once the grant on strategies.aum narrows, a select naming it answers 42501 on the whole read.
    expect(STATE.getSelectColumns).not.toBeNull();
    expect(STATE.getSelectColumns!.split(/[\s,]+/)).not.toContain("aum");
    expect(STATE.gatedCalls).toEqual([{ ids: [DRAFT_ID] }]);
    const body = await res.json();
    expect(body.draft.aum).toBe(4_200_000);
  });

  it("GET carries a stored NULL aum through as null (the owner may see it and it is empty)", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };
    STATE.gatedAnswer = new Map([[DRAFT_ID, null]]);

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(200);
    expect((await res.json()).draft.aum).toBeNull();
  });

  it("DELETE returns 200 + emits strategy.delete audit for the owner", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      // No linked api_key — keeps this test focused on the strategy
      // delete + audit. The api_keys cleanup branch is route-internal
      // and not part of the C-0115 contract.
      api_key_id: null,
    };

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deleted).toBe(true);

    // The strategies DELETE chain must have re-applied all four
    // filters (id + user_id + source + status) — the TOCTOU defense.
    const deleteColumns = STATE.strategiesDeleteCalls.map((c) => c.column);
    expect(deleteColumns).toContain("id");
    expect(deleteColumns).toContain("user_id");
    expect(deleteColumns).toContain("source");
    expect(deleteColumns).toContain("status");

    // Audit emission lands on the strategy.delete action with the
    // correct entity id — the forensic trail Sprint 6 Task 7.1b pins.
    expect(STATE.auditCalls.length).toBeGreaterThanOrEqual(1);
    const strategyDeleteAudit = STATE.auditCalls.find(
      (c) => c.action === "strategy.delete",
    );
    expect(strategyDeleteAudit).toBeDefined();
    expect(strategyDeleteAudit!.entity_id).toBe(DRAFT_ID);
  });
});

// ============================================================
// H-0312 / M-0347 — DELETE api_keys conditional cleanup via the atomic
// delete_api_key_if_unreferenced RPC.
//
// The DELETE handler revokes the linked api_keys row ONLY when no other
// strategy references it. This is now ONE atomic statement inside the RPC
// (DELETE ... WHERE id=$1 AND user_id=auth.uid() AND NOT EXISTS(strategies
// referencing it)) — closing the prior count-then-delete TOCTOU where a
// concurrent wizard re-attaching the key between the count and the delete
// got its fresh strategy's key revoked. The route reads the RPC's deleted-
// row count: >0 ⇒ revoked (audit it); 0 ⇒ still referenced (keep, no audit).
// A regression that audited a non-revoke, kept a referenced-key path racy,
// or 500'd on an RPC error would each break a contract these tests pin.
// ============================================================
describe("DELETE /api/strategies/draft/[id] — api_keys cleanup via atomic RPC (H-0312 / M-0347)", () => {
  it("calls delete_api_key_if_unreferenced and audits the revoke when the RPC reports a deletion", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };
    STATE.apiKeyRevokeResult = 1; // RPC: orphan key revoked

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(200);
    expect((await res.json()).deleted).toBe(true);

    // The atomic RPC fired with the linked key id — NOT a count-then-delete.
    expect(STATE.rpcCalls).toContainEqual({
      fn: "delete_api_key_if_unreferenced",
      args: { p_api_key_id: API_KEY_ID },
    });
    // The forensic record shows the cascade revoke (RPC returned > 0).
    const revokeAudit = STATE.auditCalls.find(
      (c) => c.action === "api_key.revoke",
    );
    expect(revokeAudit).toBeDefined();
    expect(revokeAudit!.entity_id).toBe(API_KEY_ID);
    // 294: the RPC queues no recompute, and a book with no live key left gets no daily one.
    expect(recompose.recomposeSweptBooks).toHaveBeenCalledExactlyOnceWith("admin-client", {
      startedAt: expect.any(Date),
      userId: OWNER_ID,
    });
  });

  it("does NOT audit a revoke when the RPC reports 0 deletions (key still referenced)", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };
    STATE.apiKeyRevokeResult = 0; // RPC: a sibling strategy references the key

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(200);
    expect((await res.json()).deleted).toBe(true);

    expect(recompose.recomposeSweptBooks).not.toHaveBeenCalled();
    // The RPC was still consulted (atomic check), but it deleted nothing —
    // the shared key survives (the NOT EXISTS guard) and no revoke is audited.
    expect(STATE.rpcCalls).toContainEqual({
      fn: "delete_api_key_if_unreferenced",
      args: { p_api_key_id: API_KEY_ID },
    });
    const revokeAudit = STATE.auditCalls.find(
      (c) => c.action === "api_key.revoke",
    );
    expect(revokeAudit).toBeUndefined();
  });

  it.each([
    ["the key has holdings (a connected account the draft was set up on)", null],
    ["the holdings check failed", { message: "read blew up" }],
  ])("294: deletes the draft and leaves the key alone when %s", async (_name, holdingsError) => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };
    STATE.holdings = [{ id: "h1", api_key_id: API_KEY_ID }];
    STATE.holdingsError = holdingsError;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(200);
    expect(STATE.rpcCalls).toEqual([]);
    expect(STATE.auditCalls.map((c) => c.action)).toEqual(["strategy.delete"]);
    expect(recompose.recomposeSweptBooks).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it.each([
    ["the key was connected before the draft", "2026-10-01T09:59:59Z", null, false],
    ["the age check failed", "2026-10-01T10:00:00Z", { message: "read blew up" }, false],
    ["the key was created with the draft", "2026-10-01T10:00:00Z", null, true],
  ])("294: %s (created %s)", async (_name, keyCreatedAt, keysError, removed) => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
      created_at: "2026-10-01T10:00:00Z",
    };
    STATE.keys = [{ id: API_KEY_ID, created_at: keyCreatedAt }];
    STATE.keysError = keysError;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    expect(res.status).toBe(200);
    expect(STATE.rpcCalls.map((c) => c.fn)).toEqual(removed ? ["delete_api_key_if_unreferenced"] : []);
    expect(STATE.auditCalls.map((c) => c.action)).toEqual(
      removed ? ["strategy.delete", "api_key.revoke"] : ["strategy.delete"],
    );
    // A failed check leaves the key live and no later sweep looks at it, so it is reported.
    expect(sentry.captureToSentry).toHaveBeenCalledTimes(keysError ? 1 : 0);
    warnSpy.mockRestore();
  });

  it("treats an RPC failure as non-fatal — 200, no revoke audit (H-0314 fail-safe)", async () => {
    // The atomic RPC unifies what used to be two failure modes (an errored
    // ref-count AND an errored delete) into one: any RPC error means "cannot
    // prove the key is orphaned". The route must skip + warn + still 200 (the
    // strategy row is already gone), and must NEVER emit a revoke audit on an
    // unproven delete — revoking a possibly-shared key would NULL a sibling's
    // credentials via ON DELETE SET NULL. Without the fail-safe this fails.
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
    };
    STATE.apiKeyRevokeError = { message: "rpc blew up" };
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());

    // The strategy row is already gone — the request still succeeds.
    expect(res.status).toBe(200);
    expect((await res.json()).deleted).toBe(true);
    // The RPC was attempted...
    expect(STATE.rpcCalls).toContainEqual({
      fn: "delete_api_key_if_unreferenced",
      args: { p_api_key_id: API_KEY_ID },
    });
    // ...but failed, so NO revoke audit — nothing was provably revoked.
    const revokeAudit = STATE.auditCalls.find(
      (c) => c.action === "api_key.revoke",
    );
    expect(revokeAudit).toBeUndefined();
    // The key stays live and no later sweep looks at it, so the failure is reported.
    expect(sentry.captureToSentry).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it("294: keeps the key when a check answers with neither rows nor an error", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "draft",
      api_key_id: API_KEY_ID,
      created_at: "2026-10-01T10:00:00Z",
    };
    STATE.keysAnswerEmpty = true;
    const { DELETE } = await import("./route");
    const res = await DELETE(makeDeleteReq(), makeCtx());
    expect(res.status).toBe(200);
    expect(STATE.rpcCalls).toEqual([]);
  });
});

// ============================================================
// H-0318 — GET source/status filter: a non-wizard or non-draft row must
// 404 ("Not a wizard draft"), so the wizard's Resume banner can never be
// fed a pending_review / approved / legacy-draft strategy and clobber a
// published one. The route's GET does the source/status check AFTER the
// ownership lookup, in-handler (route.ts:79-81).
// ============================================================
describe("GET /api/strategies/draft/[id] — source/status fence (H-0318)", () => {
  it("returns 404 'Not a wizard draft' when the row is status='pending_review'", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "wizard",
      status: "pending_review", // promoted past draft
      api_key_id: null,
    };

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Not a wizard draft");
  });

  it("returns 404 'Not a wizard draft' when the row's source is not 'wizard' (legacy draft)", async () => {
    STATE.user = { id: OWNER_ID };
    STATE.draftRow = {
      id: DRAFT_ID,
      user_id: OWNER_ID,
      source: "manual", // legacy / non-wizard origin
      status: "draft",
      api_key_id: null,
    };

    const { GET } = await import("./route");
    const res = await GET(makeGetReq(), makeCtx());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Not a wizard draft");
  });
});
