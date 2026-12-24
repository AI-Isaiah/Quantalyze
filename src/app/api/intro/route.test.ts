import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

/**
 * Tests for POST /api/intro — specifically the Task 7.1a audit emission.
 *
 * Narrow scope: this file focuses on the `intro.send` audit event shape
 * and the non-blocking fire-and-forget contract. The existing intro
 * behaviours (snapshot race, allocator role gate, strategy lookup,
 * email fanout) are exercised elsewhere — we keep the mocks minimal
 * so we only have to update them when the audit emission changes.
 */

// audit.ts imports "server-only" which throws under vitest+jsdom.
vi.mock("server-only", () => ({}));

// audit.ts schedules the RPC via next/server's `after()`. In tests we
// run the callback synchronously so the emission can be observed via
// `STATE.rpcCalls`. In production `after()` defers the work until
// after the response flushes using `waitUntil`.
//
// NOTE: unlike the sibling deletion-request / permissions tests, this
// route ALSO calls `after()` directly (for email fanout at line 256)
// so we cannot rely on audit.ts's `try { after } catch { queueMicrotask }`
// fallback alone — the route itself would throw under vitest without
// this mock.
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>(
    "next/server",
  );
  return {
    ...actual,
    after: (cb: () => void | Promise<void>) => {
      void cb();
    },
  };
});

type ReadError = { code: string; message: string; details?: string } | null;
type Availability = {
  strategy: { data: { status: string } | null; error: ReadError };
  introduced: { data: { id: string }[]; error: ReadError };
  introducedFilters: Record<string, string>;
  held: { data: { strategy_id: string }[]; error: ReadError };
  heldFilter: string[];
};

const STATE = vi.hoisted(() => ({
  authUser: {
    id: "00000000-0000-0000-0000-000000000001",
    email: "alloc@test.sec",
  },
  profileRole: "allocator" as "allocator" | "manager" | "both",
  profileError: null as { code: string; message: string } | null,
  insertedRow: null as { id: string } | null,
  // C-0096: hoisted insert-error toggle for the 23505 → 409 path and the
  // generic insert-error → 500 path.
  insertError: null as {
    code?: string;
    message?: string;
    details?: string;
    hint?: string;
  } | null,
  // The row a 23505 collides with, as the 409 arm reads it back.
  existingRequest: null as { status: string } | null,
  contactInsertPayload: null as Record<string, unknown> | null,
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  adminRpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  // Hoisted controllable snapshot mock so individual tests can opt into the
  // pending-timeout branch without disturbing the default ready path.
  snapshotImpl: null as null | (() => Promise<unknown>),
  // C-0094: hoisted rate-limit toggle so tests can drive 429 without
  // re-mocking the module.
  rateLimitResult: { success: true as boolean, retryAfter: 0 },
  // Phase 194.2 D-03: what `from("investor_attestations")...maybeSingle()` answers.
  // Default is an attested allocator so every pre-existing arm keeps its path.
  attestation: {
    data: { attested_at: "2026-01-01T00:00:00Z" } as { attested_at: string | null } | null,
    error: null as {
      code?: string;
      message: string;
      details?: string;
      hint?: string;
    } | null,
  },
  checkLimitCalls: 0,
  // What the admin client reads inside after(), keyed `<table>:<id>`. Empty by
  // default: no strategy row, so the manager and allocator mails are not reached.
  adminRows: {} as Record<string, unknown>,
  managerIdentity: null as unknown,
  // What the two reads behind "can this strategy be requested" answer.
  availability: null as unknown as Availability,
}));

const sendFounderAlert = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => true),
);
vi.mock("@/lib/founder-alert", () => ({ sendFounderAlert }));

const captureToSentry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry }));

vi.mock("@/lib/supabase/server", () => {
  return {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: STATE.authUser },
          error: null,
        }),
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        STATE.rpcCalls.push({ name, args });
        return { data: null, error: null };
      },
      from: (table: string) => {
        if (table === "profiles") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: STATE.profileError ? null : { role: STATE.profileRole },
                  error: STATE.profileError,
                }),
              }),
            }),
          };
        }
        if (table === "investor_attestations") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => STATE.attestation,
              }),
            }),
          };
        }
        if (table === "portfolio_strategies") {
          return {
            select: () => ({
              eq: (...filter: string[]) => {
                STATE.availability.heldFilter = filter;
                return { limit: async () => STATE.availability.held };
              },
            }),
          };
        }
        if (table === "contact_requests") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: STATE.existingRequest, error: null }),
                }),
              }),
            }),
          };
        }
        throw new Error(`unexpected from(${table})`);
      },
    }),
  };
});

function introducedQuery() {
  const query = {
    eq: (col: string, value: string) => {
      STATE.availability.introducedFilters[col] = value;
      return query;
    },
    neq: (col: string, value: string) => {
      STATE.availability.introducedFilters[`not ${col}`] = value;
      return query;
    },
    limit: async () => STATE.availability.introduced,
  };
  return query;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      STATE.adminRpcCalls.push({ name, args });
      return { data: null, error: null };
    },
    from: (table: string) => ({
      insert: (payload: Record<string, unknown>) => {
        if (table !== "contact_requests") throw new Error(`unexpected insert(${table})`);
        STATE.contactInsertPayload = payload;
        return {
          select: () => ({
            single: async () => ({
              data: STATE.insertError ? null : STATE.insertedRow,
              error: STATE.insertError,
            }),
          }),
        };
      },
      select: () => table === "match_decisions" ? introducedQuery() : ({
        eq: (_col: string, id: string) => ({
          maybeSingle: async () => STATE.availability.strategy,
          single: async () => ({
            data: STATE.adminRows[`${table}:${id}`] ?? null,
            error: null,
          }),
        }),
      }),
      update: () => ({
        eq: async () => ({ data: null, error: null }),
      }),
    }),
  }),
}));

const TEST_CORRELATION_ID = "ccccccc3-cccc-4ccc-8ccc-cccccccccccc";
vi.mock("@/lib/correlation-id", () => ({
  getCorrelationId: vi.fn(async () => TEST_CORRELATION_ID),
  CORRELATION_HEADER: "x-correlation-id",
}));

vi.mock("@/lib/ratelimit", () => ({
  userActionLimiter: null,
  checkLimit: async () => {
    STATE.checkLimitCalls += 1;
    return STATE.rateLimitResult;
  },
}));

vi.mock("@/lib/analytics/usage-events", () => ({
  trackUsageEventServer: async () => undefined,
}));

// Snapshot helper — STATE.snapshotImpl lets individual tests swap the
// resolution behavior. Default is a fast ready snapshot so the existing
// audit-emission tests keep going through the simple path.
const DEFAULT_SNAPSHOT = {
  sharpe: null,
  max_drawdown: null,
  concentration: null,
  top_3_strategies: [],
  bottom_3_strategies: [],
  alerts_last_7d: 0,
};
vi.mock("@/lib/intro/snapshot", () => ({
  computePortfolioSnapshot: () =>
    STATE.snapshotImpl
      ? STATE.snapshotImpl()
      : Promise.resolve(DEFAULT_SNAPSHOT),
}));

vi.mock("@/lib/email", () => ({
  notifyManagerIntroRequest: vi.fn(),
  notifyAllocatorOfIntroRequest: vi.fn(),
}));

vi.mock("@/lib/manager-identity", () => ({
  loadManagerIdentity: async () => STATE.managerIdentity,
}));

function makeRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost:3000/api/intro", {
    method: "POST",
    headers: { origin: "http://localhost:3000", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function drainAuditMicrotasks() {
  // logAuditEvent schedules via queueMicrotask; three ticks is enough.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

// UUIDs with proper RFC 4122 version (4) + variant (8|9|a|b) nibbles so
// Zod v4's strict uuid() validator accepts them.
const STRAT_ID = "11111111-1111-4111-8111-111111111111";
const CONTACT_ROW_ID = "22222222-2222-4222-8222-222222222222";
const REPLACEMENT_ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  STATE.profileRole = "allocator";
  STATE.profileError = null;
  STATE.insertedRow = { id: CONTACT_ROW_ID };
  STATE.insertError = null;
  STATE.contactInsertPayload = null;
  STATE.rpcCalls = [];
  STATE.adminRpcCalls = [];
  STATE.snapshotImpl = null;
  STATE.rateLimitResult = { success: true, retryAfter: 0 };
  STATE.attestation = {
    data: { attested_at: "2026-01-01T00:00:00Z" },
    error: null,
  };
  STATE.checkLimitCalls = 0;
  STATE.adminRows = {};
  STATE.managerIdentity = null;
  STATE.availability = {
    strategy: { data: { status: "published" }, error: null },
    introduced: { data: [], error: null },
    introducedFilters: {},
    held: { data: [{ strategy_id: REPLACEMENT_ID }], error: null },
    heldFilter: [],
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/intro — audit-log emission (Task 7.1a)", () => {
  it("emits intro.send via log_audit_event RPC on successful insert", async () => {
    const { POST } = await import("./route");

    const res = await POST(
      makeRequest({
        strategy_id: STRAT_ID,
        source: "direct",
        message: "hi",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    await drainAuditMicrotasks();

    const auditCall = STATE.rpcCalls.find(
      (c) => c.name === "log_audit_event",
    );
    expect(auditCall).toBeDefined();
    expect(auditCall!.args).toMatchObject({
      p_action: "intro.send",
      p_entity_type: "contact_request",
      p_entity_id: CONTACT_ROW_ID,
    });
    expect(auditCall!.args.p_metadata).toMatchObject({
      source: "direct",
      strategy_id: STRAT_ID,
      replacement_for: null,
    });
  });

  it("captures replacement_for in metadata when the source is 'bridge'", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      makeRequest({
        strategy_id: STRAT_ID,
        source: "bridge",
        replacement_for: REPLACEMENT_ID,
      }),
    );
    expect(res.status).toBe(200);
    await drainAuditMicrotasks();

    const auditCall = STATE.rpcCalls.find(
      (c) => c.name === "log_audit_event",
    );
    expect(auditCall).toBeDefined();
    expect(auditCall!.args.p_metadata).toMatchObject({
      source: "bridge",
      strategy_id: STRAT_ID,
      replacement_for: REPLACEMENT_ID,
    });
  });

  it("does NOT emit the audit event when the allocator role check rejects", async () => {
    STATE.profileRole = "manager"; // not allocator → 403, no audit
    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(403);

    await drainAuditMicrotasks();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });

  it("threads correlation_id into compute_intro_snapshot p_metadata when snapshot times out (Phase 18 Bug #1 follow-up)", async () => {
    // Force the snapshot race into the 'pending' branch by handing back a
    // promise that never resolves; the 2s timer wins. fake timers let us
    // jump past the budget without actually sleeping.
    vi.useFakeTimers();
    STATE.snapshotImpl = () => new Promise(() => {});

    try {
      const { POST } = await import("./route");
      const promise = POST(makeRequest({ strategy_id: STRAT_ID }));
      // Advance past the 2s budget so the timeout resolves first.
      await vi.advanceTimersByTimeAsync(2100);
      const res = await promise;
      expect(res.status).toBe(200);
    } finally {
      vi.useRealTimers();
    }

    // Without the route's getCorrelationId() thread, p_metadata would only
    // contain contact_request_id and this matcher would fail.
    const enqueueCall = STATE.adminRpcCalls.find(
      (c) => c.name === "enqueue_compute_job",
    );
    expect(enqueueCall).toBeDefined();
    expect(enqueueCall!.args).toMatchObject({
      p_kind: "compute_intro_snapshot",
      p_metadata: {
        contact_request_id: CONTACT_ROW_ID,
        correlation_id: TEST_CORRELATION_ID,
      },
    });
  });

  it("fails with 500 and emits no audit when the insert returns null id", async () => {
    STATE.insertedRow = null;
    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    // The invariant Task 7.1a locks: every 200 from this route implies
    // an audit row exists. A null id with no error violates that (the
    // row we would audit doesn't come back), so the route now surfaces
    // a 500 rather than silently 200 without a forensic trail.
    expect(res.status).toBe(500);

    await drainAuditMicrotasks();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });
});

// ─── C-0094: CSRF + rate-limit upstream guards ─────────────────────────
// The audit-emission tests above stub checkLimit to success and supply a
// same-origin header. Two upstream guards fire before the audit emission
// AND before the contact_requests insert:
//   (1) assertSameOrigin rejects cross-origin POSTs with 403,
//   (2) checkLimit's 429 path returns Retry-After.
// A regression that drops either guard would silently let cross-origin
// or unrate-limited traffic reach the contact_requests insert path.
// These tests pin the contract — they fail without the guards in place.
describe("POST /api/intro — which strategies can be requested (Phase 305)", () => {
  async function post(extra: Record<string, unknown> = {}) {
    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID, ...extra }));
    return { status: res.status, body: await res.json() };
  }

  it("answers an unpublished strategy exactly like one that does not exist, and does nothing", async () => {
    // WHY: two different answers would let a caller test whether an id exists,
    // and an accepted request mails the strategy's name.
    STATE.availability.strategy.data = { status: "draft" };
    const unpublished = await post();
    STATE.availability.strategy.data = null;
    const missing = await post();

    expect(unpublished).toEqual({
      status: 404,
      body: { error: "This strategy is not available for an introduction." },
    });
    expect(missing).toEqual(unpublished);
    expect(STATE.contactInsertPayload).toBeNull();
    expect(sendFounderAlert).not.toHaveBeenCalled();
    // The guesses are rate-limited.
    expect(STATE.checkLimitCalls).toBe(2);
  });

  it("accepts an unpublished strategy the founder introduced to this allocator", async () => {
    STATE.availability.strategy.data = { status: "draft" };
    STATE.availability.introduced.data = [{ id: "decision-1" }];
    expect((await post()).status).toBe(200);
    // The introduction must be for this allocator and this strategy, and made by
    // somebody else: the holding route writes the same decision in their own name.
    expect(STATE.availability.introducedFilters).toEqual({
      allocator_id: STATE.authUser.id,
      strategy_id: STRAT_ID,
      decision: "sent_as_intro",
      "not decided_by": STATE.authUser.id,
    });
    expect(STATE.contactInsertPayload).not.toBeNull();
  });

  it("refuses a replaced strategy the caller does not hold with the same answer", async () => {
    // WHY: the column is a foreign key, so the insert itself would tell an
    // existing id (200) from a missing one (500).
    STATE.availability.held.data = [];
    expect(await post({ replacement_for: REPLACEMENT_ID })).toEqual({
      status: 404,
      body: { error: "This strategy is not available for an introduction." },
    });
    expect(STATE.availability.heldFilter).toEqual(["strategy_id", REPLACEMENT_ID]);
    expect(STATE.contactInsertPayload).toBeNull();
  });

  it("refuses an account that is not approved before anything else", async () => {
    // WHY: the admin client skips the row policy, so this gate is the only one.
    const { assertProfileApproved } = await import("@/lib/api/approval-gate");
    vi.mocked(assertProfileApproved).mockResolvedValueOnce(
      NextResponse.json({ error: "Account pending approval" }, { status: 403 }),
    );
    expect((await post()).status).toBe(403);
    expect(STATE.contactInsertPayload).toBeNull();
    expect(STATE.checkLimitCalls).toBe(0);
  });

  it.each(["strategy", "introduced", "held"] as const)(
    "fails closed and reports when the %s read fails",
    async (which) => {
      STATE.availability[which].error = {
        code: "57014",
        message: "statement timeout",
        details: "DETAILS-SENTINEL",
      };
      expect((await post({ replacement_for: REPLACEMENT_ID })).status).toBe(500);
      expect(STATE.contactInsertPayload).toBeNull();
      expect(captureToSentry).toHaveBeenCalledTimes(1);
      const [err, ctx] = captureToSentry.mock.calls[0];
      expect(ctx.tags.stage).toBe("availability-read");
      expect(`${err.message}${JSON.stringify(err)}`).not.toContain("DETAILS-SENTINEL");
    },
  );

  it("takes the requester from the session, not from the body", async () => {
    // WHY: the insert runs on the admin client, so no row policy would stop a
    // request written in another allocator's name.
    const { POST } = await import("./route");
    const res = await POST(
      makeRequest({ strategy_id: STRAT_ID, allocator_id: REPLACEMENT_ID, status: "accepted" }),
    );
    expect(res.status).toBe(200);
    expect(STATE.contactInsertPayload).toMatchObject({ allocator_id: STATE.authUser.id });
    expect(STATE.contactInsertPayload).not.toHaveProperty("status");
  });
});

describe("POST /api/intro — C-0094 CSRF + rate-limit upstream guards", () => {
  it("returns 403 with NO contact_requests insert when the Origin is cross-origin", async () => {
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost:3000/api/intro", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        "content-type": "application/json",
      },
      body: JSON.stringify({ strategy_id: STRAT_ID }),
    });
    const res = await POST(req);
    expect(res.status).toBe(403);

    await drainAuditMicrotasks();
    // Insert never ran (guard fires before the from('contact_requests') call).
    expect(STATE.contactInsertPayload).toBeNull();
    // No audit row.
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });

  it("returns 429 with Retry-After and no audit when rate-limited", async () => {
    STATE.rateLimitResult = { success: false, retryAfter: 42 };

    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");

    await drainAuditMicrotasks();
    // No insert, no audit on the rate-limited path.
    expect(STATE.contactInsertPayload).toBeNull();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });
});

// ─── C-0096: contact_requests error-envelope contract ──────────────────
// The route emits three error envelopes on the contact_requests insert
// path:
//   - 23505 (unique-violation) → 409 "Already requested"
//   - generic insert error     → 500 "Failed to create request"
//   - Zod parse failure on missing strategy_id → 400 "Invalid request body"
// Each must NOT emit the intro.send audit row (the row we would audit
// either doesn't exist or wasn't supposed to be created).
describe("POST /api/intro — C-0096 contact_requests error envelopes", () => {
  it("maps Postgres 23505 (unique violation) to 409 with no audit", async () => {
    STATE.insertError = { code: "23505", message: "duplicate key" };

    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/already requested/i);

    await drainAuditMicrotasks();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });

  it.each([["declined"], ["pending"], [null]])(
    "the 409 says where the existing request stands (%s)",
    async (status) => {
      STATE.insertError = { code: "23505", message: "duplicate key" };
      STATE.existingRequest = status ? { status } : null;
      try {
        const { POST } = await import("./route");
        const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
        expect(res.status).toBe(409);
        expect((await res.json()).status).toBe(status);
      } finally {
        STATE.existingRequest = null;
      }
    },
  );

  it("maps a generic insert error to 500 with no audit", async () => {
    STATE.insertError = { code: "P0001", message: "internal db error" };

    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toMatch(/failed to create request/i);

    await drainAuditMicrotasks();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });

  it("names and captures a policy refusal (42501) on the insert: 403 insert_policy_refused, never a silent 500", async () => {
    // WHY: the policy is a further copy of the route's own checks. If the copies
    // ever disagree, the refusal must be visible and actionable, not an
    // unexplained generic 500 that nobody records.
    STATE.insertError = { code: "42501", message: "row-level security refusal" };

    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("insert_policy_refused");
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    expect(captureToSentry.mock.calls[0][1].tags).toMatchObject({
      area: "intro",
      stage: "insert-policy-refused",
    });

    await drainAuditMicrotasks();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });

  it("captures an unclassified insert error to Sentry while keeping the 500 response", async () => {
    STATE.insertError = { code: "P0001", message: "internal db error" };

    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(500);
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    expect(captureToSentry.mock.calls[0][1].tags).toMatchObject({
      area: "intro",
      stage: "insert",
    });
  });

  it.each([
    ["policy refusal", { code: "42501", message: "row-level security refusal" }],
    ["generic insert error", { code: "P0001", message: "internal db error" }],
  ])(
    "reports a reduced error for a %s: the code survives, details and hint never leave the app",
    async (_label, base) => {
      // WHY: a PostgREST `details` is a failing-row dump and `hint` can echo
      // values. Row values must not leave the app through error reporting, so
      // the captured payload may carry the code and message and nothing else.
      STATE.insertError = {
        ...base,
        details: "DETAILS-SENTINEL-row-values",
        hint: "HINT-SENTINEL-row-values",
      };

      const { POST } = await import("./route");
      await POST(makeRequest({ strategy_id: STRAT_ID }));
      expect(captureToSentry).toHaveBeenCalledTimes(1);
      const captured = captureToSentry.mock.calls[0][0];
      const rendered = `${JSON.stringify(captured)} ${String(captured)} ${captured?.message}`;
      expect(rendered).not.toContain("DETAILS-SENTINEL");
      expect(rendered).not.toContain("HINT-SENTINEL");
      expect(rendered).toContain(base.code);
    },
  );

  it("does not report a duplicate request (23505) as an error", async () => {
    STATE.insertError = { code: "23505", message: "duplicate key" };

    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(409);
    expect(captureToSentry).not.toHaveBeenCalled();
  });

  it("returns 400 when strategy_id is missing from the body", async () => {
    const { POST } = await import("./route");
    const res = await POST(makeRequest({})); // no strategy_id
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/invalid request body/i);

    await drainAuditMicrotasks();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
  });
});

describe("POST /api/intro — the route enforces the accredited-investor attestation (Phase 194.2 D-03, closes 196 R2-02)", () => {
  // WHY: the attestation was a UI-only gate (/discovery's layout, the factsheet
  // affordances), so a direct POST from an approved allocator who never attested
  // went straight to a contact_requests insert and a manager's inbox. The check
  // must come BEFORE the limiter (a refused click spends no token) and fail
  // closed when the read itself fails.
  async function expectNoSideEffects() {
    await drainAuditMicrotasks();
    expect(STATE.contactInsertPayload).toBeNull();
    expect(
      STATE.rpcCalls.filter((c) => c.name === "log_audit_event"),
    ).toHaveLength(0);
    expect(STATE.checkLimitCalls).toBe(0);
  }

  it.each([
    ["no attestation row", null],
    ["a row with a null attested_at", { attested_at: null }],
  ])("refuses an approved allocator with %s: 403 attestation_required, nothing inserted, no token spent", async (_label, data) => {
    STATE.attestation = { data, error: null };
    const { POST } = await import("./route");
    const res = await POST(
      makeRequest({ strategy_id: STRAT_ID, source: "bridge", replacement_for: REPLACEMENT_ID }),
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("attestation_required");
    expect(typeof body.error).toBe("string");
    await expectNoSideEffects();
    expect(captureToSentry).not.toHaveBeenCalled();
  });

  it("refuses BEFORE the body parse: an unattested caller with a malformed body gets the attestation refusal, not a 400", async () => {
    STATE.attestation = { data: null, error: null };
    const { POST } = await import("./route");
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("attestation_required");
  });

  it("an attested allocator reaches the existing flow (200, insert, audit, one limiter token)", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      makeRequest({ strategy_id: STRAT_ID, source: "bridge", replacement_for: REPLACEMENT_ID }),
    );
    expect(res.status).toBe(200);
    expect(STATE.contactInsertPayload).not.toBeNull();
    expect(STATE.checkLimitCalls).toBe(1);
  });

  it("reports a reduced error when the attestation read fails: code kept, details and hint never leave the app", async () => {
    // WHY: same class as the insert path — row values must not leave the app
    // through error reporting.
    STATE.attestation = {
      data: null,
      error: {
        code: "XX000",
        message: "boom",
        details: "DETAILS-SENTINEL-row-values",
        hint: "HINT-SENTINEL-row-values",
      },
    };
    const { POST } = await import("./route");
    await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    const captured = captureToSentry.mock.calls[0][0];
    const rendered = `${JSON.stringify(captured)} ${String(captured)} ${captured?.message}`;
    expect(rendered).not.toContain("DETAILS-SENTINEL");
    expect(rendered).not.toContain("HINT-SENTINEL");
    expect(rendered).toContain("XX000");
  });

  it("fails closed when the attestation read errors: 500 attestation_check_failed, reported once, nothing inserted, no token spent", async () => {
    STATE.attestation = { data: null, error: { message: "boom" } };
    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe("attestation_check_failed");
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    expect(captureToSentry.mock.calls[0][1].tags).toMatchObject({
      area: "intro",
      stage: "attestation-read",
    });
    await expectNoSideEffects();
  });

  it("311: a failed role read is a reported 503, not 'Only allocators'", async () => {
    STATE.profileError = { code: "57014", message: "canceling statement due to statement timeout" };
    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(503);
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    await expectNoSideEffects();
  });

  it("non-allocator callers keep their existing 403 body with no code field", async () => {
    STATE.profileRole = "manager";
    STATE.attestation = { data: null, error: null };
    const { POST } = await import("./route");
    const res = await POST(makeRequest({ strategy_id: STRAT_ID }));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Only allocators can request introductions");
    expect(body).not.toHaveProperty("code");
  });
});

describe("POST /api/intro — the notices an introduction request sends", () => {
  const MANAGER_ID = "44444444-4444-4444-8444-444444444444";

  async function drainAfter() {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  // Every name differs from every id, so a swapped argument cannot pass.
  function seedStrategy() {
    STATE.adminRows = {
      [`strategies:${STRAT_ID}`]: {
        id: STRAT_ID,
        name: "Aurora Basis",
        user_id: MANAGER_ID,
        disclosure_tier: "institutional",
      },
      [`profiles:${STATE.authUser.id}`]: {
        display_name: "Harbor Capital",
        company: null,
      },
      [`profiles:${MANAGER_ID}`]: { email: "manager@test.sec" },
    };
    STATE.managerIdentity = { display_name: "Identity sentinel" };
  }

  it("the manager and the allocator mails keep their arguments", async () => {
    seedStrategy();
    const email = await import("@/lib/email");
    const { POST } = await import("./route");
    await POST(makeRequest({ strategy_id: STRAT_ID }));
    await drainAfter();

    expect(vi.mocked(email.notifyManagerIntroRequest).mock.calls).toStrictEqual([
      ["manager@test.sec", "Harbor Capital", "Aurora Basis"],
    ]);
    expect(
      vi.mocked(email.notifyAllocatorOfIntroRequest).mock.calls,
    ).toStrictEqual([
      [
        "alloc@test.sec",
        "Aurora Basis",
        STRAT_ID,
        { display_name: "Identity sentinel" },
      ],
    ]);
  });

  it("an introduction request raises intro_request with the request row's id", async () => {
    seedStrategy();
    const { POST } = await import("./route");
    await POST(makeRequest({ strategy_id: STRAT_ID, message: "private words" }));
    await drainAfter();

    // Strict and whole: an extra key would be a leak to a third party.
    expect(sendFounderAlert.mock.calls).toStrictEqual([
      [{ kind: "intro_request", id: CONTACT_ROW_ID }],
    ]);
  });

  it("the alert goes out even when the strategy row is not found", async () => {
    const { POST } = await import("./route");
    await POST(makeRequest({ strategy_id: STRAT_ID }));
    await drainAfter();

    expect(sendFounderAlert.mock.calls).toStrictEqual([
      [{ kind: "intro_request", id: CONTACT_ROW_ID }],
    ]);
  });
});
