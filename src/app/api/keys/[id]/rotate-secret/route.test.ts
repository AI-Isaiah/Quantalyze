/**
 * Phase 164.5.3 / MT5CREDS — PATCH /api/keys/[id]/rotate-secret.
 *
 * D-04's credential-update path: re-validate a NEW MT5 password against the
 * live broker BEFORE ever persisting, and clear the failure state (D-05)
 * ONLY on a validated, persisted success.
 *
 * Threat coverage (cross-link to 164.5.3-04-PLAN <threat_model>):
 *   - T-164.5.3-09 EoP        → admin-client UPDATE is ownership-scoped by an
 *                                explicit filter, pre-verified via a
 *                                user-scoped read
 *   - T-164.5.3-10 Tampering  → the request body can only ever carry
 *                                `new_secret` — no login, no broker server
 *   - T-164.5.3-11 Repudiation→ sync_error/disconnected_at clear ONLY inside
 *                                the same admin-UPDATE call a validated
 *                                success issues
 *   - T-164.5.3-12 Tampering  → venue-identity 23505 answers a distinct 409,
 *                                never the generic write-indeterminate 500
 *   - T-164.5.3-15 Info Disc. → one honest 404 for wrong-owner / unknown id
 *
 * Mock recorder pattern mirrors `strategies/[id]/name/route.test.ts` (the
 * user-scoped builder) and `keys/validate-and-encrypt/route.test.ts` (the
 * admin-client builder + ratelimit `importActual` extension).
 *
 * ⛔ Every credential-shaped value in this file is a synthetic placeholder —
 * never a real MT5 login, broker server, or password (CONTEXT.md's
 * non-negotiable rule; the repo is public and `.planning/` is tracked).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import type { AuthUser } from "@supabase/supabase-js";

const SYNTHETIC_NEW_SECRET = "synthetic-rotated-secret-9f2c";
const SYNTHETIC_LOGIN = "acct-test-0001";
const KEY_ID = "cccccccc-0001-4000-8000-000000000001";

const OWNER: AuthUser = {
  id: "00000000-0000-0000-0000-000000000aaa",
  app_metadata: { provider: "email" },
  user_metadata: {},
  aud: "authenticated",
  created_at: "2026-01-01T00:00:00.000Z",
  email: "owner@quantalyze.test",
  role: "authenticated",
};
const FOREIGN_USER_ID = "00000000-0000-0000-0000-000000000bbb";

interface UpdateQuery {
  payload: Record<string, unknown>;
  filters: Array<{ column: string; value: unknown }>;
  /** `.is()` filters, kept apart so the exact `.eq` pins above stay exact. */
  isFilters: Array<{ column: string; value: unknown }>;
  columns: string | null;
}

interface ReadQuery {
  columns: string | null;
  filters: Array<{ column: string; value: unknown }>;
}

const {
  READ_STATE,
  ADMIN_STATE,
  USER_SCOPED_UPDATE_CALLS,
  mockResilientFetch,
  auditEvents,
  rateLimitResult,
  rateLimitCalls,
  csrfReturn,
} = vi.hoisted(() => ({
  READ_STATE: {
    /** The ownership+venue-shape row `.maybeSingle()` resolves to, or null. */
    row: {
      id: "cccccccc-0001-4000-8000-000000000001",
      user_id: "00000000-0000-0000-0000-000000000aaa",
      exchange: "mt5",
      venue_account_id: null as string | null,
    } as Record<string, unknown> | null,
    error: null as { message: string } | null,
    queries: [] as ReadQuery[],
  },
  ADMIN_STATE: {
    /** The `{ data, error }` the admin UPDATE chain resolves to. */
    result: { data: [{ id: "cccccccc-0001-4000-8000-000000000001" }], error: null } as {
      data: Array<Record<string, unknown>> | null;
      error: { code?: string; message: string } | null;
    },
    /**
     * WR-02 (164.5.3 review) — a per-call SEQUENCE, consumed one shift per
     * admin UPDATE. Empty by default, in which case `.result` above answers
     * EVERY call identically (unchanged pre-existing behaviour). A test that
     * wants the retry attempt to answer DIFFERENTLY from the first (e.g.
     * collide once, then succeed) pushes both outcomes here.
     */
    resultQueue: [] as Array<{
      data: Array<Record<string, unknown>> | null;
      error: { code?: string; message: string } | null;
    }>,
    updates: [] as UpdateQuery[],
    /** When set, `createAdminClient()` THROWS this. */
    factoryError: null as Error | null,
    /**
     * Phase 225 plan 08 — the same-login read (`readLiveSameLoginKeys`) the
     * backfill fence issues. Filtered by the user_id / exchange / venue_account_id
     * filters the route sends, so dropping the owner filter fails a test.
     */
    sameLoginRows: [] as Array<Record<string, unknown>>,
    /** When set, the same-login read resolves with this error. */
    sameLoginError: null as unknown,
    /** The filters of every same-login read. */
    sameLoginReads: [] as Array<Record<string, unknown>>,
  },
  /**
   * MEDIUM (164.5.3 review) — the "source pins" vacuous-test replacement.
   * `@/lib/supabase/server`'s mock now exposes an `update` the pre-existing
   * mock never had, so the ONLY way to prove "the persist write used the
   * ADMIN client, never the user-scoped one" is to make the user-scoped path
   * OBSERVABLE and assert it stayed empty — not `SOURCE.toContain(…)` against
   * a string that survives in a comment.
   */
  USER_SCOPED_UPDATE_CALLS: [] as Array<Record<string, unknown>>,
  mockResilientFetch: vi.fn(),
  auditEvents: [] as Array<{ action: string; entity_type: string; entity_id: string }>,
  rateLimitResult: { success: true as boolean, retryAfter: 0 },
  rateLimitCalls: [] as string[],
  csrfReturn: { value: null as NextResponse | null },
}));

let currentUser: AuthUser | null = OWNER;

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => {
  interface Builder {
    eq(column: string, value: unknown): Builder;
    maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: unknown }>;
  }
  function makeBuilder(columns: string): Builder {
    const query: ReadQuery = { columns, filters: [] };
    const builder: Builder = {
      eq(column: string, value: unknown) {
        query.filters.push({ column, value });
        return builder;
      },
      async maybeSingle() {
        READ_STATE.queries.push({ ...query, filters: [...query.filters] });
        return { data: READ_STATE.row, error: READ_STATE.error };
      },
    };
    return builder;
  }
  // MEDIUM (164.5.3 review) — a user-scoped `.update()` DID NOT EXIST on this
  // mock before. `api_keys` UPDATE is fully REVOKEd from `authenticated`
  // (D-07), so this arm exists ONLY to make that fact assertable: it records
  // the attempt to `USER_SCOPED_UPDATE_CALLS` and answers a 42501-shaped
  // error, mirroring what the REAL client would return — never a silent
  // success a route bug could hide behind.
  interface UpdateBuilder extends PromiseLike<{ data: null; error: unknown }> {
    eq(column: string, value: unknown): UpdateBuilder;
  }
  function makeUpdateBuilder(payload: Record<string, unknown>): UpdateBuilder {
    const builder: UpdateBuilder = {
      eq() {
        return builder;
      },
      then(onfulfilled, onrejected) {
        USER_SCOPED_UPDATE_CALLS.push({ ...payload });
        return Promise.resolve({
          data: null,
          error: { code: "42501", message: "permission denied for table api_keys" },
        }).then(onfulfilled, onrejected);
      },
    };
    return builder;
  }
  return {
    createClient: async () => ({
      auth: {
        getUser: async () => ({ data: { user: currentUser }, error: null }),
      },
      from: (_table: string) => ({
        select: (columns: string) => makeBuilder(columns),
        update: (payload: Record<string, unknown>) => makeUpdateBuilder(payload),
      }),
    }),
  };
});

vi.mock("@/lib/supabase/admin", () => {
  interface Builder extends PromiseLike<{ data: unknown; error: unknown }> {
    eq(column: string, value: unknown): Builder;
    is(column: string, value: unknown): Builder;
    select(columns: string): Builder;
  }
  function makeBuilder(payload: Record<string, unknown>): Builder {
    const filters: Array<{ column: string; value: unknown }> = [];
    const isFilters: Array<{ column: string; value: unknown }> = [];
    let columns: string | null = null;
    const builder: Builder = {
      eq(column: string, value: unknown) {
        filters.push({ column, value });
        return builder;
      },
      is(column: string, value: unknown) {
        isFilters.push({ column, value });
        return builder;
      },
      select(cols: string) {
        columns = cols;
        return builder;
      },
      then(onfulfilled, onrejected) {
        ADMIN_STATE.updates.push({
          payload: { ...payload },
          filters: [...filters],
          isFilters: [...isFilters],
          columns,
        });
        const outcome =
          ADMIN_STATE.resultQueue.length > 0
            ? ADMIN_STATE.resultQueue.shift()!
            : ADMIN_STATE.result;
        return Promise.resolve(outcome).then(onfulfilled, onrejected);
      },
    };
    return builder;
  }
  return {
    createAdminClient: () => {
      if (ADMIN_STATE.factoryError) throw ADMIN_STATE.factoryError;
      return {
        from: (_table: string) => ({
          update: (payload: Record<string, unknown>) => makeBuilder(payload),
          // Phase 225 plan 08 — `readLiveSameLoginKeys`'s chain, awaited.
          select: (_cols?: string) => {
            const filters: Record<string, unknown> = {};
            const read = {
              eq: (col: string, val: unknown) => {
                filters[col] = val;
                return read;
              },
              is: (col: string, val: unknown) => {
                filters[`${col}:is`] = val;
                return read;
              },
              order: (_col: string) => read,
              then: (
                resolve: (v: unknown) => unknown,
                reject: (e: unknown) => unknown,
              ) => {
                ADMIN_STATE.sameLoginReads.push({ ...filters });
                const result = ADMIN_STATE.sameLoginError
                  ? { data: null, error: ADMIN_STATE.sameLoginError }
                  : {
                      data: ADMIN_STATE.sameLoginRows.filter((row) =>
                        (["user_id", "exchange", "venue_account_id"] as const).every(
                          (col) => !(col in filters) || row[col] === filters[col],
                        ),
                      ),
                      error: null,
                    };
                return Promise.resolve(result).then(resolve, reject);
              },
            };
            return read;
          },
        }),
      };
    },
  };
});

// EXTENDED, NOT REPLACED (mirrors keys/validate-and-encrypt/route.test.ts):
// the pure builder helpers come from `importActual` so this mock cannot drift
// from the real 503-vs-429 decision.
vi.mock("@/lib/ratelimit", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/ratelimit")>();
  return {
    userActionLimiter: null,
    checkLimit: async (_limiter: unknown, key: string) => {
      rateLimitCalls.push(key);
      if (rateLimitResult.success) return { success: true };
      return { success: false, retryAfter: rateLimitResult.retryAfter };
    },
    rateLimitDenyJson: actual.rateLimitDenyJson,
    isRateLimitMisconfigured: actual.isRateLimitMisconfigured,
  };
});

// EXTENDED, NOT REPLACED: SEAM_BUDGETS/SEAM_ROUTE_BUDGETS/CircuitOpenError/
// SeamBodyReadError all stay the REAL exports — only `resilientFetch` itself
// is replaced, so task 1's seam-registration assertions read the real table.
vi.mock("@/lib/resilient-fetch", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/resilient-fetch")>();
  return {
    ...actual,
    resilientFetch: mockResilientFetch,
  };
});

vi.mock("@/lib/audit", () => ({
  logAuditEvent: (
    _client: unknown,
    event: { action: string; entity_type: string; entity_id: string },
  ) => {
    auditEvents.push({
      action: event.action,
      entity_type: event.entity_type,
      entity_id: event.entity_id,
    });
  },
}));

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

vi.mock("@/lib/csrf", () => ({
  assertSameOrigin: () => csrfReturn.value,
}));

const INBOUND_CORRELATION_ID = "rotate-secret:11111111-1111-4111-8111-111111111111";
vi.mock("next/headers", () => ({
  headers: async () => new Map([["x-correlation-id", INBOUND_CORRELATION_ID]]),
}));

import { PATCH, maxDuration } from "./route";
import { captureToSentry } from "@/lib/sentry-capture";

function makeReq(body: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000/api/keys/${KEY_ID}/rotate-secret`, {
    method: "PATCH",
    headers: new Headers({
      "content-type": "application/json",
      origin: "http://localhost:3000",
    }),
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function makeCtx(id: string = KEY_ID): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

/** A seam response that resolves like `resilientFetch`'s real Response. */
function seamResponse(ok: boolean, status: number, body: unknown) {
  return { ok, status, json: async () => body };
}

const SEAM_SUCCESS_BODY = {
  api_key_encrypted: "synthetic-ciphertext-blob-1",
  api_secret_encrypted: null,
  passphrase_encrypted: null,
  dek_encrypted: "synthetic-dek-1",
  nonce: "synthetic-nonce-1",
  kek_version: 1,
  venue_account_id: SYNTHETIC_LOGIN,
};

beforeEach(() => {
  currentUser = OWNER;
  READ_STATE.row = {
    id: KEY_ID,
    user_id: OWNER.id,
    exchange: "mt5",
    venue_account_id: null,
    // 167.1.2 C4 review CR-01: the liveness fields the pre-read now selects. A
    // revoked-but-connected key: this write returns it to live.
    disconnected_at: null,
    is_active: true,
    deleted_at: null,
  };
  READ_STATE.error = null;
  READ_STATE.queries = [];
  ADMIN_STATE.result = { data: [{ id: KEY_ID }], error: null };
  ADMIN_STATE.resultQueue = [];
  ADMIN_STATE.updates = [];
  ADMIN_STATE.factoryError = null;
  ADMIN_STATE.sameLoginRows = [];
  ADMIN_STATE.sameLoginError = null;
  ADMIN_STATE.sameLoginReads = [];
  USER_SCOPED_UPDATE_CALLS.length = 0;
  mockResilientFetch.mockReset();
  mockResilientFetch.mockResolvedValue(seamResponse(true, 200, SEAM_SUCCESS_BODY));
  auditEvents.length = 0;
  rateLimitResult.success = true;
  rateLimitResult.retryAfter = 0;
  rateLimitCalls.length = 0;
  csrfReturn.value = null;
});

describe("PATCH /api/keys/[id]/rotate-secret — the defended stack", () => {
  it("returns 403 and touches nothing when assertSameOrigin rejects", async () => {
    csrfReturn.value = NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(403);
    expect(READ_STATE.queries).toHaveLength(0);
    expect(mockResilientFetch).not.toHaveBeenCalled();
  });

  it("returns 401 when there is no session", async () => {
    currentUser = null;
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code?: string; error?: string };
    expect(body).toEqual({ code: "DASHBOARD_SIGNED_OUT", error: "unauthorized" });
  });

  it("returns 400 on a malformed id without touching the DB", async () => {
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx("not-a-uuid"));
    expect(res.status).toBe(400);
    expect(READ_STATE.queries).toHaveLength(0);
    expect(mockResilientFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing key", {}],
    ["a non-string", { new_secret: 42 }],
    ["null", { new_secret: null }],
    ["whitespace only", { new_secret: "   " }],
  ])("rejects %s with 400 NEW_SECRET_REQUIRED, no read, no seam call", async (_label, body) => {
    const res = await PATCH(makeReq(body), makeCtx());
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      code: "NEW_SECRET_REQUIRED",
      error: "invalid secret",
    });
    expect(READ_STATE.queries).toHaveLength(0);
    expect(mockResilientFetch).not.toHaveBeenCalled();
  });

  it("D-03: the request body type carries no field for a login or broker server", () => {
    // Static proof, not a runtime one — a body with extra fields would simply
    // have them ignored, which does not prove the TYPE never names them.
    const src = readFileSync(join(process.cwd(), "src/app/api/keys/[id]/rotate-secret/route.ts"), "utf8");
    expect(src).toMatch(/interface RotateSecretBody \{\s*new_secret\?: unknown;\s*\}/);
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — ownership + venue gate (never a live probe on a shape the route refuses)", () => {
  it("returns ONE honest 404 for a foreign owner — never distinguishing", async () => {
    READ_STATE.row = { id: KEY_ID, user_id: FOREIGN_USER_ID, exchange: "mt5", venue_account_id: null };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ code: "DASHBOARD_ROW_STALE", error: "key not found" });
    expect(mockResilientFetch).not.toHaveBeenCalled();
    expect(ADMIN_STATE.updates).toHaveLength(0);
  });

  it("returns the BYTE-IDENTICAL 404 for an unknown id", async () => {
    READ_STATE.row = null;
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ code: "DASHBOARD_ROW_STALE", error: "key not found" });
    expect(mockResilientFetch).not.toHaveBeenCalled();
  });

  it("answers 400 KEY_UPDATE_UNSUPPORTED_VENUE for a non-MT5 key BEFORE any rate limit or seam call", async () => {
    READ_STATE.row = { id: KEY_ID, user_id: OWNER.id, exchange: "binance", venue_account_id: null };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      code: "KEY_UPDATE_UNSUPPORTED_VENUE",
      error: "Only MT5 keys support password rotation.",
    });
    expect(rateLimitCalls).toHaveLength(0);
    expect(mockResilientFetch).not.toHaveBeenCalled();
    expect(ADMIN_STATE.updates).toHaveLength(0);
  });

  it("answers 409 for a deleted (tombstoned) key BEFORE any rate limit, seam call or write (294 C6)", async () => {
    READ_STATE.row = {
      ...READ_STATE.row,
      is_active: false,
      disconnected_at: "2026-12-20T10:00:00Z",
      deleted_at: "2026-12-20T10:00:00Z",
    };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      code: "DASHBOARD_ROW_STALE",
      error: "This key was deleted and its credentials were removed.",
    });
    expect(mockResilientFetch).not.toHaveBeenCalled();
    expect(rateLimitCalls).toEqual([]);
    expect(ADMIN_STATE.updates).toEqual([]);
    // The row double answers whatever it holds, so pin that the column is asked
    // for: without it the real read returns no `deleted_at` and the arm is dead.
    const columns = (READ_STATE.queries[0]?.columns ?? "").split(",").map((c) => c.trim());
    expect(columns).toContain("deleted_at");
  });

  it("scopes the rate-limit key to keys-rotate-secret:{user.id}, AFTER ownership validation", async () => {
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(rateLimitCalls).toEqual([`keys-rotate-secret:${OWNER.id}`]);
  });

  it("returns 429 with Retry-After when the limiter is exhausted, never reaching the seam", async () => {
    rateLimitResult.success = false;
    rateLimitResult.retryAfter = 30;
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(mockResilientFetch).not.toHaveBeenCalled();
  });

  it("CR-03: the 429 body carries code:RATE_LIMITED, not a bare {error} the dialog cannot classify", async () => {
    rateLimitResult.success = false;
    rateLimitResult.retryAfter = 30;
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toEqual({
      code: "RATE_LIMITED",
      error: "Too many requests",
    });
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — the happy path end-to-end", () => {
  it("issues the admin UPDATE with the exact ciphertext + status-clear payload and WHERE filters, then 200s", async () => {
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });

    expect(ADMIN_STATE.updates).toHaveLength(1);
    const update = ADMIN_STATE.updates[0];
    expect(update.filters).toEqual([
      { column: "id", value: KEY_ID },
      { column: "user_id", value: OWNER.id },
      { column: "exchange", value: "mt5" },
    ]);
    expect(update.columns).toBe("id");
    expect(update.payload).toEqual({
      api_key_encrypted: SEAM_SUCCESS_BODY.api_key_encrypted,
      api_secret_encrypted: SEAM_SUCCESS_BODY.api_secret_encrypted,
      passphrase_encrypted: SEAM_SUCCESS_BODY.passphrase_encrypted,
      dek_encrypted: SEAM_SUCCESS_BODY.dek_encrypted,
      nonce: SEAM_SUCCESS_BODY.nonce,
      kek_version: SEAM_SUCCESS_BODY.kek_version,
      sync_error: null,
      // CR-01: the third field `reconnect_allocator_api_key` clears — restores
      // fan-out eligibility, not just visibility.
      sync_status: "idle",
      // Phase 167.1.2 plan 09: a revoked key comes back to live through this
      // update, so the departed-history choice made while it was revoked is
      // reset to the default rule here, as reconnect_allocator_api_key does.
      history_inclusion: null,
      // WR-03: disconnected_at is NEVER touched — every writer of it at HEAD
      // is the user-initiated Disconnect button, so clearing it here would
      // silently reconnect a deliberately parked key.
      // Pre-read venue_account_id was NULL — backfilled from the seam response.
      venue_account_id: SYNTHETIC_LOGIN,
    });
    expect(USER_SCOPED_UPDATE_CALLS).toHaveLength(0);
  });

  it("does NOT overwrite an existing venue_account_id", async () => {
    READ_STATE.row = { id: KEY_ID, user_id: OWNER.id, exchange: "mt5", venue_account_id: "already-set-acct" };
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(ADMIN_STATE.updates).toHaveLength(1);
    expect(ADMIN_STATE.updates[0].payload).not.toHaveProperty("venue_account_id");
  });

  it("audits a successful rotation as api_key.rotate_secret", async () => {
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(auditEvents).toEqual([
      { action: "api_key.rotate_secret", entity_type: "api_key", entity_id: KEY_ID },
    ]);
  });

  it("calls resilientFetch with the keys-rotate-secret budget key and retriesOverride:0", async () => {
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(mockResilientFetch).toHaveBeenCalledTimes(1);
    const [budgetKey, path, init] = mockResilientFetch.mock.calls[0];
    expect(budgetKey).toBe("keys-rotate-secret");
    expect(path).toBe(`/internal/keys/${KEY_ID}/rotate-secret`);
    expect(init).toMatchObject({ method: "POST", retriesOverride: 0 });
  });

  // 164.5.3 review follow-up — the OWNER-SCOPING half of the seam's
  // defense-in-depth. `rotate_key_secret` accepts `user_id` as an OPTIONAL
  // field and, when present, filters its row load by it so a mismatched owner
  // 404s BEFORE any decrypt. Because the field is optional on the Python side,
  // dropping it here would NOT fail anything over there — the endpoint would
  // simply revert to its unscoped behaviour and every Python test would stay
  // green. This route is the seam's only caller, so THIS assertion is the only
  // thing standing between that hardening and silent inertness.
  // ⛔ It is not the primary control: ownership is proven by the user-scoped
  // pre-read and re-asserted by the admin UPDATE's own `.eq("user_id", ...)`.
  it("forwards the session user_id so the seam's owner scope is not inert", async () => {
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(mockResilientFetch).toHaveBeenCalledTimes(1);
    const [, , init] = mockResilientFetch.mock.calls[0];
    const sent = JSON.parse(String((init as { body: string }).body)) as Record<
      string,
      unknown
    >;
    expect(sent.user_id).toBe(OWNER.id);
    // The password still rides the body — pinned here so a future "stop
    // sending secrets to the seam" refactor cannot quietly break rotation.
    expect(sent.new_secret).toBe(SYNTHETIC_NEW_SECRET);
    // ⛔ D-03: the login and broker server are NEVER sent. The seam derives
    // both by decrypting the row's own ciphertext. A body that carried them
    // would make the account identity caller-controlled, which is exactly
    // what Delete + Add Key exists for.
    expect(sent).not.toHaveProperty("venue_account_id");
    expect(sent).not.toHaveProperty("broker_server");
  });

  it("D-08: forwards a space-bearing new password to the seam byte-equal, never trimmed", async () => {
    const padded = " Synth Rot Pw "; // fabricated
    await PATCH(makeReq({ new_secret: padded }), makeCtx());
    expect(mockResilientFetch).toHaveBeenCalledTimes(1);
    const [, , init] = mockResilientFetch.mock.calls[0];
    const sent = JSON.parse(String((init as { body: string }).body)) as Record<
      string,
      unknown
    >;
    expect(
      sent.new_secret,
      "the broker compares the investor password byte-for-byte, so a trim here " +
        "would store a password the user never chose; D-08 (Phase 164.6.6) says " +
        "no path trims it, and the wizard path now agrees with this one",
    ).toBe(padded);
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — seam registration (D-04)", () => {
  it("SEAM_BUDGETS declares keys-rotate-secret at 120s against the mt5-gateway dependency", async () => {
    const { SEAM_BUDGETS } = await import("@/lib/resilient-fetch");
    expect(SEAM_BUDGETS["keys-rotate-secret"]).toMatchObject({
      timeoutMs: 120_000,
      dependencies: ["mt5-gateway"],
    });
  });

  it("SEAM_ROUTE_BUDGETS declares this route at 300s with one keys-rotate-secret call", async () => {
    const { SEAM_ROUTE_BUDGETS } = await import("@/lib/resilient-fetch");
    expect(SEAM_ROUTE_BUDGETS["src/app/api/keys/[id]/rotate-secret/route.ts"]).toEqual({
      expectedMaxDurationS: 300,
      budgets: [{ key: "keys-rotate-secret", calls: 1 }],
    });
  });

  it("the route exports maxDuration=300, matching SEAM_ROUTE_BUDGETS", () => {
    expect(maxDuration).toBe(300);
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — validation failure renders through ErrorEnvelope (D-04)", () => {
  it("an MT5_MASTER_PASSWORD seam failure answers the ErrorEnvelope contract at 400, persist step never reached", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 400, {
        detail: "MT5 master password detected — an investor login is required.",
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(400);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope).toMatchObject({
      ok: false,
      code: "KEY_MT5_MASTER_PASSWORD",
      correlation_id: expect.any(String),
    });
    expect(typeof envelope.human_message).toBe("string");
    expect((envelope.human_message as string).length).toBeGreaterThan(0);
    expect(Array.isArray(envelope.debug_context)).toBe(true);
    // D-04: nothing is persisted on a failed validation.
    expect(ADMIN_STATE.updates).toHaveLength(0);
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — WR-01: the seam's machine code reaches the classifier", () => {
  it("a Python-side RATE_LIMITED (the per-key rotation throttle, distinct from this route's own limiter) answers KEY_RATE_LIMIT at 503", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 429, {
        detail: {
          code: "RATE_LIMITED",
          detail: "Too many secret-rotation attempts for this key. Try again in a moment.",
          retryable: true,
          retry_after: 60,
        },
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(503);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_RATE_LIMIT");
    expect(ADMIN_STATE.updates).toHaveLength(0);
  });

  it("KEK_UNAVAILABLE answers SEAM_MISCONFIGURED at 500, not the terminal UNKNOWN", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 500, {
        detail: {
          code: "KEK_UNAVAILABLE",
          detail: "Credential encryption is not configured. This needs an operator, not a retry.",
          retryable: false,
          dependency: "kek",
        },
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("SEAM_MISCONFIGURED");
  });

  it("[212-04 / SC3] a bare upstream 401 (our service key refused, no seam code) answers SEAM_MISCONFIGURED at 500 and writes no row", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 401, { detail: "Unauthorized" }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("SEAM_MISCONFIGURED");
    expect(envelope.code).not.toBe("UNKNOWN");
    expect(ADMIN_STATE.updates).toHaveLength(0);
  });

  // ⭐ 212 review WR-04 — the INTERNAL-TOKEN hop. `/internal/*` skips the
  // service-key middleware, and a mismatched `X-Internal-Token` answers a bare 403
  // with no log line and no capture at the source, so this route's own capture is
  // the ONLY page a stale `INTERNAL_API_TOKEN` can raise. Before 212-04 it paged
  // through the UNKNOWN terminal; the bare-403 branch moved it off that terminal.
  it("[212 WR-04] a bare upstream 403 (stale INTERNAL_API_TOKEN) answers SEAM_MISCONFIGURED AND IS captured", async () => {
    vi.mocked(captureToSentry).mockClear();
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 403, { detail: "Forbidden" }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    expect(((await res.json()) as Record<string, unknown>).code).toBe("SEAM_MISCONFIGURED");
    expect(ADMIN_STATE.updates).toHaveLength(0);
    expect(
      vi.mocked(captureToSentry),
      "a stale INTERNAL_API_TOKEN raised no page: SEAM_MISCONFIGURED left OUR_DEFECT_KEY_ERROR_CODES",
    ).toHaveBeenCalledTimes(1);
    const [, options] = vi.mocked(captureToSentry).mock.calls[0];
    expect(options.tags.surface).toBe("keys-rotate-secret");
    expect(options.secrets).toContain(SYNTHETIC_NEW_SECRET);
  });

  it("MT5_GATEWAY_UNCONFIGURED answers SEAM_INTERNAL_FAULT at 500, not the terminal UNKNOWN", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 500, {
        detail: {
          code: "MT5_GATEWAY_UNCONFIGURED",
          detail: "The MetaTrader gateway is not configured. This needs an operator, not a retry.",
          retryable: false,
          dependency: "mt5-gateway",
        },
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("SEAM_INTERNAL_FAULT");
  });

  it("a body with no code (the flat AUTH_FAILED_DETAIL shape) still falls through to the substring cascade unharmed", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 400, {
        detail: "Authentication failed. Check your API key and secret.",
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(400);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_AUTH_FAILED");
  });

  /**
   * ⭐ 164.5.4-02 / D-03 — THE DECRYPT FAILURE, END TO END, ON THE ENVELOPE THE
   * BROWSER ACTUALLY RECEIVES.
   *
   * This is deliberately NOT a second copy of the unit cases in
   * `src/lib/wizardErrors.test.ts`. Those pin the TABLE (the verdict row and
   * the derived `recoverable`); this one pins the WIRING — that this route
   * extracts the machine code from the real seam body shape, attaches it to
   * the thrown Error, and renders the result through `buildEnvelope`. The two
   * can be true separately and the founder still sees the wrong card, which is
   * exactly the state this phase found: the table half was missing while the
   * wiring half had shipped at 164.5.3.
   *
   * ⛔ OBSERVED RED UNDER A NEUTER OF ITS OWN SUBJECT: with the `seamCode`
   * assignment removed from the throw site, this case falls to the pre-164.5.3
   * `UNKNOWN` terminal. Restored byte-identically from a `cp` backup verified
   * with `cmp` — never `git checkout --`.
   */
  it("D-03: a KEY_UNDECRYPTABLE seam failure renders the reconnect remedy with NO Retry, and persists nothing", async () => {
    mockResilientFetch.mockResolvedValue(
      // The real emitter's shape and its byte-identical `detail` sentence:
      // `rotate_key_secret` (analytics-service/routers/internal.py) raising
      // when `decrypt_credentials` fails on the stored row.
      seamResponse(false, 500, {
        detail: {
          code: "KEY_UNDECRYPTABLE",
          detail:
            "This stored key could not be decrypted. It must be reconnected.",
          retryable: false,
          dependency: "kek",
        },
      }),
    );

    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);

    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_MUST_BE_RECONNECTED");
    expect(
      envelope.code,
      "the decrypt failure reached the browser as the terminal that admits " +
        "knowing nothing, for a fault the service had classified precisely",
    ).not.toBe("UNKNOWN");

    // ⭐ THE FOUNDER-VISIBLE HALF. `recoverable` is what `ErrorEnvelope` reads
    // to decide whether a Retry control renders at all, so this — not the copy
    // — is the assertion that a retry is no longer on offer.
    expect(
      envelope.recoverable,
      "a Retry was rendered against a stored copy that will read identically " +
        "on every attempt: this endpoint decrypts the stored row on every " +
        "call, before it touches the password the founder just typed",
    ).toBe(false);

    // And the copy names the action that CAN succeed.
    const prose = [
      envelope.human_message as string,
      envelope.cause as string,
      ...((envelope.debug_context as string[]) ?? []),
    ]
      .join(" ")
      .toLowerCase();
    expect(prose).toContain("connect this account again");
    expect(
      prose,
      "the card tells the founder to try again while offering no control to " +
        "do it with — the two halves of this fix have to agree",
    ).not.toMatch(/try again/);

    // D-04: a failed validation mutates nothing.
    expect(ADMIN_STATE.updates).toHaveLength(0);
  });
});

/**
 * 164.6.5 review round 2 / R2-SFH-10 — THE THIRD KEY ROUTE PAGES ITS OWN DEFECTS.
 *
 * `create-with-key` and `composite/add-key` capture every verdict in
 * `OUR_DEFECT_KEY_ERROR_CODES` (their `[164.6.5 WR-06]` twins). This route
 * classified the same verdicts and sent them only to `console.error`, while
 * the comment beside `_validate_mt5_key_probe`'s `logger.error` in
 * `analytics-service/routers/exchange.py` said "the Next-side key routes also
 * page it". A wedged terminal reached through THIS route is the same shared
 * terminal, and its card makes the same "ours to fix" promise.
 *
 * The negative case is the anti-vacuity half: a caller-fault verdict must NOT
 * page, so a catch that captured everything would fail here.
 */
describe("PATCH /api/keys/[id]/rotate-secret — 164.6.5 R2-SFH-10: our-defect verdicts page Sentry, like the two sibling key routes", () => {
  beforeEach(() => {
    vi.mocked(captureToSentry).mockClear();
  });

  it("[164.6.5 R2-SFH-10] a wedged MT5 terminal answers KEY_MT5_TERMINAL_UNRESPONSIVE/500 AND IS captured — it is our terminal", async () => {
    mockResilientFetch.mockResolvedValue(
      // The real emitter's shape: `_validate_mt5_key_probe`'s
      // `is_ipc_transport_fault` arm in analytics-service/routers/exchange.py.
      seamResponse(false, 500, {
        detail: {
          code: "MT5_TERMINAL_UNRESPONSIVE",
          detail:
            "The MetaTrader terminal we use to check this key stopped answering. " +
            "This is ours to fix: an immediate retry will not help, but a later " +
            "attempt can succeed.",
          retryable: false,
          dependency: "mt5-gateway",
        },
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_MT5_TERMINAL_UNRESPONSIVE");
    // D-04: a failed validation mutates nothing.
    expect(ADMIN_STATE.updates).toHaveLength(0);

    expect(
      vi.mocked(captureToSentry),
      "nothing was captured — this route classified our own terminal's wedge and told only console.error",
    ).toHaveBeenCalledTimes(1);
    const [err, options] = vi.mocked(captureToSentry).mock.calls[0];
    expect(err).toBeInstanceOf(Error);
    expect(options.tags.surface).toBe("keys-rotate-secret");
    expect(options.tags.step).toBe("unclassified-key-error");
    expect(options.extra?.exchange).toBe("mt5");
    // The per-request secret is named, so the capture chokepoint can redact it.
    expect(options.secrets).toContain(SYNTHETIC_NEW_SECRET);
  });

  /**
   * 164.6.6.3.2 D-07 — an unset validation gateway pages from THIS route too.
   * The sibling D-31 case (`MT5_GATEWAY_UNCONFIGURED`, the trade-disabled
   * terminal) is a different fault with a different code and is untouched; this
   * is the endpoint / server-list / timeout-chain class. The emitter's shape is
   * the nested envelope `service_error` produces.
   */
  it("[164.6.6.3.2 D-07] an unconfigured validation gateway answers KEY_MT5_VALIDATION_UNCONFIGURED/500 AND IS captured", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 500, {
        detail: {
          code: "MT5_VALIDATION_UNCONFIGURED",
          detail:
            "The MetaTrader validation gateway is not set up. This needs an operator, not a retry.",
          retryable: false,
          dependency: "mt5-gateway",
        },
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_MT5_VALIDATION_UNCONFIGURED");
    expect(envelope.code).not.toBe("UNKNOWN");
    expect(envelope.code).not.toBe("SEAM_INTERNAL_FAULT");
    // D-04: a failed validation mutates nothing.
    expect(ADMIN_STATE.updates).toHaveLength(0);

    expect(
      vi.mocked(captureToSentry),
      "nothing was captured — an unset validation gateway reached this route and told only console.error",
    ).toHaveBeenCalledTimes(1);
    const [err, options] = vi.mocked(captureToSentry).mock.calls[0];
    expect(err).toBeInstanceOf(Error);
    expect(options.tags.surface).toBe("keys-rotate-secret");
    expect(options.tags.step).toBe("unclassified-key-error");
  });

  /**
   * 164.6.6.3.2 D-02 — NO-PAGE TWIN. The busy refusal is the flat 424 body
   * (`VenueTransientHTTPException`), not the nested envelope. Contention is not
   * our defect.
   */
  it("[164.6.6.3.2 D-02] a busy MT5 terminal answers KEY_MT5_TERMINAL_BUSY/424 and is NOT captured", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 424, {
        detail:
          "Our MetaTrader connection was busy and could not take this check yet. Try again in a minute.",
        code: "MT5_TERMINAL_BUSY",
        recoverable: true,
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(424);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_MT5_TERMINAL_BUSY");
    expect(envelope.code).not.toBe("UNKNOWN");
    // D-04: a failed validation mutates nothing.
    expect(ADMIN_STATE.updates).toHaveLength(0);
    // The capture is lazy on the other two routes; here it is awaited inline by
    // the time the response is built, so a synchronous read is the whole check.
    await new Promise((r) => setTimeout(r, 0));
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });

  /**
   * Phase 225 (SIGNINREFUSED) — `rotate_key_secret` runs the same probe, which answers the
   * flat 424 `MT5_SIGN_IN_REFUSED` for a login-stage -6 (the broker answered and refused).
   * Not captured (a refused credential is not our defect) and nothing is mutated.
   */
  it("[225] a login-stage MT5 -6 answers KEY_MT5_SIGN_IN_REFUSED/424, not UNKNOWN, and is NOT captured", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 424, {
        detail:
          "Your broker answered and refused this sign-in. Check the account number, the investor password and the server name.",
        code: "MT5_SIGN_IN_REFUSED",
        recoverable: false,
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(424);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_MT5_SIGN_IN_REFUSED");
    expect(envelope.code).not.toBe("UNKNOWN");
    expect(ADMIN_STATE.updates).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });

  /**
   * Phase 218 (SELFHEAL) — the BUSY twin's sibling. `rotate_key_secret` runs the same
   * `_validate_mt5_key_probe`, whose owed gate answers the flat 424 `MT5_TERMINAL_NOT_READY`
   * after an unhealed inline scrub. The Python scrub pages per cause, so no Next-side capture.
   */
  it("[218] a not-ready MT5 terminal answers KEY_MT5_TERMINAL_NOT_READY/424 and is NOT captured", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 424, {
        detail:
          "Our MetaTrader terminal could not be made ready for this check. Try again in a minute.",
        code: "MT5_TERMINAL_NOT_READY",
        recoverable: true,
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(424);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_MT5_TERMINAL_NOT_READY");
    expect(envelope.code).not.toBe("UNKNOWN");
    // D-04: a failed validation mutates nothing.
    expect(ADMIN_STATE.updates).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });

  it("a caller-fault verdict (KEY_AUTH_FAILED) is NOT captured — the predicate is the our-defect set, not every failure", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 400, {
        detail: "Authentication failed. Check your API key and secret.",
      }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(400);
    const envelope = (await res.json()) as Record<string, unknown>;
    expect(envelope.code).toBe("KEY_AUTH_FAILED");
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — D-05 / CR-01: clear the failure state ONLY on a validated success", () => {
  it("a FAILED validation never invokes the admin UPDATE — the DB-level status fields are untouched by construction", async () => {
    mockResilientFetch.mockResolvedValue(
      seamResponse(false, 400, { detail: "Authentication failed. Check your API key and secret." }),
    );
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(400);
    // The strongest available proof that nothing was cleared: this route
    // never issues a write on the failure path, so sync_error/sync_status
    // cannot have moved regardless of what they held before this request.
    expect(ADMIN_STATE.updates).toHaveLength(0);
  });

  it("a SUCCESSFUL validation clears sync_error AND restores sync_status='idle' in the SAME statement as the ciphertext write (CR-01)", async () => {
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(ADMIN_STATE.updates).toHaveLength(1);
    expect(ADMIN_STATE.updates[0].payload).toMatchObject({
      sync_error: null,
      sync_status: "idle",
      api_key_encrypted: SEAM_SUCCESS_BODY.api_key_encrypted,
    });
    // WR-03: disconnected_at is never part of the payload at all — asserted
    // as an absence, not merely an unmatched-object omission (toMatchObject
    // above would pass even if the key were present with a different value).
    // The pre-read SELECTs disconnected_at (167.1.2 C4 review CR-01) only to
    // decide whether this write returns the key to live; it is never written,
    // so a deliberately-disconnected row cannot be silently reconnected by a
    // password fix.
    expect(ADMIN_STATE.updates[0].payload).not.toHaveProperty("disconnected_at");
  });

  it("resets history_inclusion to NULL when the write returns a revoked key to live, so a choice made while it was revoked never carries over to its next departure (167.1.2 plan 09)", async () => {
    // COMMENT ON COLUMN api_keys.history_inclusion binds EVERY path that returns
    // a departed key to live. A revoked key (disconnected_at NULL, active)
    // returns here (sync_status 'idle'), not through
    // reconnect_allocator_api_key, so without the reset an 'include' chosen
    // for one revocation silently applied to the next.
    READ_STATE.row = { ...READ_STATE.row!, disconnected_at: null, is_active: true };
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(ADMIN_STATE.updates).toHaveLength(1);
    expect(ADMIN_STATE.updates[0].payload).toHaveProperty("history_inclusion", null);
    expect(ADMIN_STATE.updates[0].payload).toMatchObject({ sync_status: "idle" });
  });

  it("KEEPS the owner's history choice when the key stays disconnected: the payload carries no history_inclusion (167.1.2 C4 review CR-01)", async () => {
    // "Update password" also shows on a DISCONNECTED MT5 card, and this route
    // never clears disconnected_at (WR-03). The key is still departed after
    // the write, so the owner's include/exclude choice for it still applies.
    // Writing NULL here reverted it to the default rule with no word to the
    // owner, and changed the book on the next unrelated recompose.
    READ_STATE.row = {
      ...READ_STATE.row!,
      disconnected_at: "2026-09-20T10:00:00.000Z",
      is_active: true,
    };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(200);
    expect(ADMIN_STATE.updates).toHaveLength(1);
    expect(ADMIN_STATE.updates[0].payload).not.toHaveProperty("history_inclusion");
    // The password fix and the status clear still land; the key stays parked.
    expect(ADMIN_STATE.updates[0].payload).toMatchObject({
      sync_error: null,
      sync_status: "idle",
      api_key_encrypted: SEAM_SUCCESS_BODY.api_key_encrypted,
    });
    expect(ADMIN_STATE.updates[0].payload).not.toHaveProperty("disconnected_at");
  });

  it("KEEPS the owner's history choice on an INACTIVE key: is_active=false stays departed after the write (167.1.2 C4 review CR-01)", async () => {
    // Mirrors isLiveKey (src/lib/departed-history.ts): active AND not revoked
    // AND not disconnected. This route never restores is_active, so an
    // inactive key is still departed after it.
    READ_STATE.row = { ...READ_STATE.row!, disconnected_at: null, is_active: false };
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(ADMIN_STATE.updates).toHaveLength(1);
    expect(ADMIN_STATE.updates[0].payload).not.toHaveProperty("history_inclusion");
  });

  it("the ownership pre-read selects the liveness fields the reset decision reads", async () => {
    await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    const columns = (READ_STATE.queries[0]?.columns ?? "").split(",").map((c) => c.trim());
    expect(columns).toEqual(expect.arrayContaining(["disconnected_at", "is_active"]));
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — the venue-identity 23505 backstop (Pitfall 1 / WR-02)", () => {
  const VENUE_IDENTITY_23505 = {
    data: null,
    error: {
      code: "23505",
      message:
        'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
    },
  };

  it("answers a distinct 409 KEY_VENUE_ALREADY_CONNECTED when the RETRY also collides, never the generic write-indeterminate arm", async () => {
    // Static `.result` (not a queue) answers BOTH the initial attempt and the
    // retry identically — the second collision case WR-02's fix documents.
    ADMIN_STATE.result = VENUE_IDENTITY_23505;
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      code: "KEY_VENUE_ALREADY_CONNECTED",
      error: "You already have a connected key for this account.",
    });
    // Both the backfill attempt and the no-backfill retry were tried.
    expect(ADMIN_STATE.updates).toHaveLength(2);
    expect(ADMIN_STATE.updates[0].payload).toHaveProperty("venue_account_id", SYNTHETIC_LOGIN);
    expect(ADMIN_STATE.updates[1].payload).not.toHaveProperty("venue_account_id");
  });

  it("WR-02: retries WITHOUT venue_account_id on a first-attempt collision, and the password fix + status clear still land", async () => {
    ADMIN_STATE.resultQueue = [
      VENUE_IDENTITY_23505,
      { data: [{ id: KEY_ID }], error: null },
    ];
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });

    expect(ADMIN_STATE.updates).toHaveLength(2);
    // Attempt 1: the backfill, which collided.
    expect(ADMIN_STATE.updates[0].payload).toMatchObject({
      venue_account_id: SYNTHETIC_LOGIN,
      sync_error: null,
      sync_status: "idle",
    });
    // Attempt 2 (the retry): SAME ciphertext + status clear, no
    // venue_account_id — the correction was not discarded by the collision.
    expect(ADMIN_STATE.updates[1].payload).not.toHaveProperty("venue_account_id");
    expect(ADMIN_STATE.updates[1].payload).toMatchObject({
      api_key_encrypted: SEAM_SUCCESS_BODY.api_key_encrypted,
      sync_error: null,
      sync_status: "idle",
      history_inclusion: null,
    });
  });

  it("does NOT retry when the row already had a venue_account_id (nothing to drop)", async () => {
    READ_STATE.row = {
      id: KEY_ID,
      user_id: OWNER.id,
      exchange: "mt5",
      venue_account_id: "already-set-acct",
    };
    ADMIN_STATE.result = VENUE_IDENTITY_23505;
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(409);
    // A single attempt — retrying an identical payload could only reproduce
    // the same collision, so the route does not waste a round trip on it.
    expect(ADMIN_STATE.updates).toHaveLength(1);
  });

  it("a DIFFERENT 23505 (unrelated constraint) falls through to the generic write-indeterminate 500, no retry", async () => {
    ADMIN_STATE.result = {
      data: null,
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "some_other_constraint"',
      },
    };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      code: "DASHBOARD_WRITE_INDETERMINATE",
      error: "internal error",
    });
    expect(ADMIN_STATE.updates).toHaveLength(1);
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — Phase 225 plan 08: the login backfill is fenced against a same-owner holder (CONN-03)", () => {
  function sameLoginKey(overrides: Record<string, unknown> = {}) {
    return {
      id: "dddddddd-0001-4000-8000-000000000001",
      user_id: OWNER.id,
      exchange: "mt5",
      venue_account_id: SYNTHETIC_LOGIN,
      venue_server: "metaquotes-demo",
      is_active: true,
      sync_status: null,
      disconnected_at: null,
      account_shared_with_api_key_id: null,
      account_share_kind: null,
      ...overrides,
    };
  }

  it("does NOT backfill the login when another live key of the same owner already reads it on a stored server, and attempts the update once", async () => {
    ADMIN_STATE.sameLoginRows = [sameLoginKey()];
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());

    expect(res.status).toBe(200);
    expect(ADMIN_STATE.updates).toHaveLength(1);
    expect(ADMIN_STATE.updates[0].payload).not.toHaveProperty("venue_account_id");
    // The password fix and the status clear still land.
    expect(ADMIN_STATE.updates[0].payload).toMatchObject({
      api_key_encrypted: SEAM_SUCCESS_BODY.api_key_encrypted,
      sync_error: null,
      sync_status: "idle",
    });
    expect(ADMIN_STATE.sameLoginReads).toHaveLength(1);
    expect(ADMIN_STATE.sameLoginReads[0]).toMatchObject({
      user_id: OWNER.id,
      exchange: "mt5",
      venue_account_id: SYNTHETIC_LOGIN,
    });
  });

  it("backfills exactly as before when no same-owner key reads that login", async () => {
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());

    expect(res.status).toBe(200);
    expect(ADMIN_STATE.updates).toHaveLength(1);
    expect(ADMIN_STATE.updates[0].payload).toHaveProperty("venue_account_id", SYNTHETIC_LOGIN);
  });

  it("ignores ANOTHER owner's key on that login: the backfill proceeds", async () => {
    ADMIN_STATE.sameLoginRows = [sameLoginKey({ user_id: FOREIGN_USER_ID })];
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());

    expect(res.status).toBe(200);
    expect(ADMIN_STATE.updates[0].payload).toHaveProperty("venue_account_id", SYNTHETIC_LOGIN);
  });

  // 225 PR-2 review SF-M1 / IN-11 (orchestrator decision 2): INVERTED from "a
  // read error keeps today's attempt-then-retry path". Once the server-aware
  // index ships it no longer refuses a second holder, so this read is the only
  // guard and a fault must fail closed, before the write.
  it("a read error FAILS CLOSED: 503 before any UPDATE, captured to Sentry, with neither the login nor the secret in any sink", async () => {
    ADMIN_STATE.sameLoginError = {
      message: `permission denied for login ${SYNTHETIC_LOGIN} secret ${SYNTHETIC_NEW_SECRET}`,
      code: "42501",
    };
    vi.mocked(captureToSentry).mockClear();
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());

    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe("UNKNOWN");
    expect(text).not.toContain(SYNTHETIC_LOGIN);
    expect(text).not.toContain(SYNTHETIC_NEW_SECRET);
    // Nothing was written: the password correction is retried as a whole.
    expect(ADMIN_STATE.updates).toHaveLength(0);
    expect(vi.mocked(captureToSentry)).toHaveBeenCalledTimes(1);
    const [, options] = vi.mocked(captureToSentry).mock.calls[0];
    expect(options.tags?.step).toBe("holder-read");
    expect(options.secrets).toEqual(
      expect.arrayContaining([SYNTHETIC_LOGIN, SYNTHETIC_NEW_SECRET]),
    );
    expect(consoleErr).toHaveBeenCalled();
    const logged = JSON.stringify(consoleErr.mock.calls);
    expect(logged).not.toContain(SYNTHETIC_LOGIN);
    expect(logged).not.toContain(SYNTHETIC_NEW_SECRET);
    consoleErr.mockRestore();
  });

  it("does not read at all when the row already has a login (nothing to backfill)", async () => {
    READ_STATE.row = {
      id: KEY_ID,
      user_id: OWNER.id,
      exchange: "mt5",
      venue_account_id: "already-set-acct",
    };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());

    expect(res.status).toBe(200);
    expect(ADMIN_STATE.sameLoginReads).toEqual([]);
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — write-outcome honesty", () => {
  it("zero updated rows after a validated seam success answers DASHBOARD_WRITE_INDETERMINATE, never a silent 200", async () => {
    ADMIN_STATE.result = { data: [], error: null };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      code: "DASHBOARD_WRITE_INDETERMINATE",
      error: "internal error",
    });
  });

  it("a genuine transport/DB fault on the UPDATE answers its own distinct 500", async () => {
    ADMIN_STATE.result = { data: null, error: { message: "db down" } };
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      code: "DASHBOARD_WRITE_INDETERMINATE",
      error: "internal error",
    });
  });

  it("createAdminClient() throwing (no service credential) answers SEAM_MISCONFIGURED at 503", async () => {
    ADMIN_STATE.factoryError = new Error("Missing SUPABASE_SERVICE_ROLE_KEY for admin operations");
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({
      code: "SEAM_MISCONFIGURED",
      error: "Service credential unavailable",
    });
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — MEDIUM: the body-parse catch never leaks a secret fragment", () => {
  it("a malformed body carrying a synthetic secret does not reach console.error, even as a fragment", async () => {
    // Mirrors the review's own measured repro shape and RE-VERIFIED it on
    // node v25.8.1 before writing this test:
    //   JSON.parse('[{"new_secret":"synthetic-leaky-secret-QZ9X4K"},]')
    //   throws `Unexpected token ']', ...""},]" is not valid JSON` — a
    // FRAGMENT of the secret's tail, and the FULL raw body is measurably NOT
    // a substring of that message (so a `scrubSeamError(err, [rawBody])`
    // fix — the naive reading of the review's first suggested remedy — would
    // NOT have caught this; only dropping the message entirely does).
    const SYNTHETIC_LEAKY_SECRET = "synthetic-leaky-secret-QZ9X4K";
    const malformed = `[{"new_secret":"${SYNTHETIC_LEAKY_SECRET}"},]`;
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await PATCH(makeReq(malformed), makeCtx());
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      code: "DASHBOARD_REQUEST_INVALID",
      error: "invalid json",
    });

    const logged = consoleErr.mock.calls
      .map((args) => args.map((a) => String(a)).join(" "))
      .join("\n");
    expect(logged).toContain("body parse failed");
    // The error's TYPE — the fix's entire replacement for the message — is
    // still logged, so this pins "no leak", not "no diagnosis at all".
    expect(logged).toContain("SyntaxError");
    expect(logged).not.toContain(SYNTHETIC_LEAKY_SECRET);
    expect(logged).not.toContain(SYNTHETIC_LEAKY_SECRET.slice(-6));
    consoleErr.mockRestore();
  });
});

describe("PATCH /api/keys/[id]/rotate-secret — source pins", () => {
  const SOURCE = readFileSync(
    join(process.cwd(), "src/app/api/keys/[id]/rotate-secret/route.ts"),
    "utf8",
  );

  it("anti-vacuity: the source really loaded", () => {
    expect(SOURCE.length).toBeGreaterThan(500);
    expect(SOURCE).toContain("export async function PATCH");
  });

  it("never imports classifyKeyValidationError's substring cascade as a hand-rolled copy", () => {
    expect(SOURCE).toContain("classifyKeyValidationError");
    // A hand-rolled cascade would re-introduce the exact drift class
    // classifyKeyValidationError exists to close.
    expect(SOURCE).not.toMatch(/lower\.includes\(/);
  });

  it("uses the admin client for the persist write, never the user-scoped client (BEHAVIOURAL)", async () => {
    // MEDIUM (164.5.3 review) — `SOURCE.toContain("createAdminClient()")`
    // passes against a COMMENT mentioning that string; swapping the persist
    // call to the user-scoped `createClient()` would leave this test green.
    // Drive the real handler instead: the mock harness distinguishes
    // ADMIN_STATE (this file's admin builder) from USER_SCOPED_UPDATE_CALLS
    // (a NEW capability on the user-scoped mock, added for this fix, that
    // did not exist before — the persist write had no user-scoped `.update`
    // to even call by accident until now). Assert the write landed on the
    // former and never touched the latter.
    const res = await PATCH(makeReq({ new_secret: SYNTHETIC_NEW_SECRET }), makeCtx());
    expect(res.status).toBe(200);
    expect(ADMIN_STATE.updates.length).toBeGreaterThan(0);
    expect(USER_SCOPED_UPDATE_CALLS).toHaveLength(0);
  });

  it("stamps NO_STORE_HEADERS on every response arm", () => {
    const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const responses = (CODE.match(/NextResponse\.json\(/g) ?? []).length;
    const stamps = (CODE.match(/NO_STORE_HEADERS/g) ?? []).length;
    expect(responses).toBeGreaterThan(0);
    expect(stamps).toBeGreaterThanOrEqual(responses);
  });
});
