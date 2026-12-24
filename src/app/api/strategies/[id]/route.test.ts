/**
 * Phase 315: PATCH /api/strategies/[id], the save of the edit form.
 *
 * The form used to write from the browser, so -5, 1e30 and 60,000 characters were
 * stored. The server is the control here; the form's own message is a courtesy.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  csrf: null as unknown,
  allowed: true,
  limiterDown: false,
  limiterCalls: 0,
  payload: null as Record<string, unknown> | null,
  filters: {} as Record<string, unknown>,
  result: { data: [] as { id: string }[] | null, error: null as { message: string } | null },
}));

vi.mock("@/lib/csrf", () => ({ assertSameOrigin: () => h.csrf }));
const captureMock = vi.hoisted(() => vi.fn());
const auditMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ logAuditEvent: auditMock }));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: captureMock }));
vi.mock("@/lib/ratelimit", () => ({
  isRateLimitMisconfigured: (rl: { reason?: string }) => rl.reason === "ratelimit_misconfigured",
  mandateAutoSaveLimiter: {},
  checkLimit: async () => {
    h.limiterCalls += 1;
    if (h.limiterDown) return { success: false, retryAfter: 60, reason: "ratelimit_misconfigured" };
    return h.allowed ? { success: true } : { success: false, retryAfter: 7 };
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user } }) },
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        h.payload = payload;
        const chain = {
          eq: (column: string, value: unknown) => {
            h.filters[column] = value;
            return chain;
          },
          select: async () => h.result,
        };
        return chain;
      },
    }),
  }),
}));

import { PATCH } from "./route";

const ID = "cccccccc-0001-4000-8000-000000000001";
const GOOD = {
  description: "A trend follower.",
  leverage_range: "1x - 3x",
  aum: 1_000_000,
  max_capacity: null,
  category_id: null,
  strategy_types: ["Long-Only"],
  subtypes: [],
  markets: ["Spot"],
  supported_exchanges: ["Binance"],
};

const send = (body: unknown, id = ID) =>
  PATCH(
    new NextRequest(`http://localhost/api/strategies/${id}`, {
      method: "PATCH",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

beforeEach(() => {
  h.user = { id: "user-a" };
  h.csrf = null;
  h.allowed = true;
  h.limiterDown = false;
  captureMock.mockClear();
  auditMock.mockClear();
  h.limiterCalls = 0;
  h.payload = null;
  h.filters = {};
  h.result = { data: [{ id: ID }], error: null };
});

describe("PATCH /api/strategies/[id]", () => {
  it("stores the checked fields on the caller's own row", async () => {
    const res = await send(GOOD);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(h.payload).toEqual(GOOD);
    expect(h.filters).toEqual({ id: ID, user_id: "user-a" });
  });

  it.each([
    ["aum", -5],
    ["aum", 1e30],
    ["max_capacity", -1],
    ["description", "x".repeat(5_001)],
    ["leverage_range", "x".repeat(81)],
  ])("refuses %s = %s, names the field and writes nothing", async (field, value) => {
    const res = await send({ ...GOOD, [field]: value });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("STRATEGY_DETAILS_INVALID");
    expect(Object.keys(body.fields)).toEqual([field]);
    expect(h.payload).toBeNull();
    expect(h.limiterCalls).toBe(0);
  });

  it("the limits themselves pass", async () => {
    const edge = {
      ...GOOD,
      aum: 0,
      description: "x".repeat(5_000),
      leverage_range: "x".repeat(80),
    };
    expect((await send(edge)).status).toBe(200);
  });

  it("keeps who restated the AUM and to what, without copying the description", async () => {
    await send(GOOD);
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock.mock.calls[0][1]).toEqual({
      action: "strategy.details_update",
      entity_type: "strategy",
      entity_id: ID,
      metadata: { aum: 1_000_000, max_capacity: null },
    });
    h.result = { data: [], error: null };
    await send(GOOD);
    expect(auditMock).toHaveBeenCalledTimes(1);
  });

  it("never writes a name, a status, an owner or a key, whatever is sent", async () => {
    await send({ ...GOOD, name: "New", status: "published", user_id: "b", api_key_id: "k" });
    expect(h.payload).toEqual(GOOD);
  });

  it("a malformed body or id is refused", async () => {
    expect((await send("{")).status).toBe(400);
    expect((await send({ ...GOOD, markets: "Spot" })).status).toBe(400);
    expect((await send({ ...GOOD, aum: "12" })).status).toBe(400);
    expect((await send(GOOD, "not-a-uuid")).status).toBe(400);
    expect(h.payload).toBeNull();
  });

  it("signed out, cross-origin and rate-limited callers write nothing", async () => {
    h.user = null;
    expect((await send(GOOD)).status).toBe(401);
    h.user = { id: "user-a" };
    h.csrf = NextResponse.json({}, { status: 403 });
    expect((await send(GOOD)).status).toBe(403);
    h.csrf = null;
    h.allowed = false;
    const limited = await send(GOOD);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("7");
    expect(h.payload).toBeNull();
  });

  it("a limiter that is down is our fault: 503, and nothing is written", async () => {
    h.limiterDown = true;
    expect((await send(GOOD)).status).toBe(503);
    expect(h.payload).toBeNull();
  });

  it("a write that matched no row is a 404, not a success", async () => {
    h.result = { data: [], error: null };
    expect((await send(GOOD)).status).toBe(404);
  });

  it("a database error is a 500 that carries none of its text", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.result = { data: null, error: { message: "constraint secret_name" } };
    const res = await send(GOOD);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret_name");
    expect(captureMock).toHaveBeenCalledTimes(1);
  });
});
