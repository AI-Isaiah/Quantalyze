import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Task 7.1a added a `logAuditEvent` call to the route. audit.ts imports
// "server-only" which throws under vitest+jsdom — neuter it.
vi.mock("server-only", () => ({}));

/**
 * Tests for the GDPR Art. 17 deletion-request intake.
 *
 * The route now (PR 2 + PR 3):
 *   1. Rejects requests without a same-origin Origin/Referer header (CSRF).
 *   2. Rejects unauthenticated callers with 401.
 *   3. Applies a per-user Upstash rate limit (5/min). Falls open in tests
 *      because no UPSTASH_REDIS_REST_URL is set, so we don't have to mock
 *      the limiter directly — we exercise the real graceful-degradation
 *      path that ships to local dev.
 *   4. Dedups against the open `data_deletion_requests` row of the same user
 *      (`completed_at` and `rejected_at` both NULL). If one exists,
 *      returns 200 with the EXISTING row's id and never inserts a new row
 *      and never raises a duplicate founder alert.
 *
 * The tests assert (4) by recording every `.from(...).insert(...)` call on
 * the supabase stub. Test 1 ("first POST") must call insert once. Test 2
 * ("second POST while one is open") must call insert ZERO additional
 * times — i.e. the existing row short-circuits the insert path.
 */

function makeRequest(
  headers: Record<string, string> = { origin: "http://localhost:3000" },
): NextRequest {
  return new NextRequest("http://localhost:3000/api/account/deletion-request", {
    method: "POST",
    headers,
  });
}

const authUser = vi.hoisted(() => ({
  id: "00000000-0000-0000-0000-000000000001",
  email: "investor@example.com",
}));

type DeletionRow = {
  id: string;
  user_id: string;
  requested_at: string;
  completed_at: string | null;
  rejected_at?: string | null;
};

const supabaseState = vi.hoisted(
  (): {
    rows: Array<{
      id: string;
      user_id: string;
      requested_at: string;
      completed_at: string | null;
      rejected_at?: string | null;
    }>;
    insertCalls: number;
    selectCalls: number;
    rpcCalls: Array<{ name: string; args: Record<string, unknown> }>;
    // OPS-06: when true the service-role audit RPC throws a transient network
    // error, which `emitAsUser()` swallows — the fire-and-forget contract.
    auditRpcThrows: boolean;
    // A request that another tab files between this one's look and its insert.
    filedMeanwhile: DeletionRow | null;
  } => ({
    rows: [],
    insertCalls: 0,
    selectCalls: 0,
    rpcCalls: [],
    auditRpcThrows: false,
    filedMeanwhile: null,
  }),
);

vi.mock("@/lib/supabase/server", () => {
  // Reset to the live state object on every fresh import. The closures below
  // read `supabaseState` so each test sees its mutations between calls.
  return {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: authUser },
          error: null,
        }),
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        supabaseState.rpcCalls.push({ name, args });
        return { data: null, error: null };
      },
      from: () => {
        const builder = {
          // SELECT path used by the dedup probe
          _filters: {
            user_id: undefined as string | undefined,
            since: undefined as string | undefined,
            nullFields: [] as string[],
          },
          select() {
            supabaseState.selectCalls += 1;
            return builder;
          },
          eq(field: string, value: string) {
            if (field === "user_id") builder._filters.user_id = value;
            return builder;
          },
          is(field: string) {
            builder._filters.nullFields.push(field);
            return builder;
          },
          gte(_field: string, value: string) {
            builder._filters.since = value;
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            return builder;
          },
          async maybeSingle() {
            const { user_id, since, nullFields } = builder._filters;
            const match = supabaseState.rows
              .filter(
                (r) =>
                  r.user_id === user_id &&
                  nullFields.every((f) => (r[f as keyof typeof r] ?? null) === null) &&
                  (!since || r.requested_at >= since),
              )
              .sort((a, b) =>
                a.requested_at < b.requested_at ? 1 : -1,
              )[0];
            return { data: match ?? null, error: null };
          },
        };
        return builder;
      },
    }),
  };
});

// NEW-C10-01: route now imports createAdminClient for logAuditEventAsUser.
// Stub it with the same rpc surface as the user client so audit calls
// (log_audit_event_service) are recorded in supabaseState.rpcCalls.
//
// OPS-06 (Phase 163): promoted from an inline arrow to a hoisted vi.fn so a
// test can make the CONSTRUCTOR throw the way the real one does on a missing
// SUPABASE_SERVICE_ROLE_KEY. An inline double that can only succeed cannot
// express the fault this route was fixed for.
const createAdminClientMock = vi.hoisted(() =>
  vi.fn(() => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      supabaseState.rpcCalls.push({ name, args });
      if (name === "log_audit_event_service" && supabaseState.auditRpcThrows) {
        throw new TypeError("fetch failed");
      }
      return { data: null, error: null };
    },
    // INSERT path used after dedup says "go". As in the database, one open request per account.
    from: () => ({
      insert: (payload: { user_id: string }) => {
        supabaseState.insertCalls += 1;
        if (supabaseState.filedMeanwhile) supabaseState.rows.push(supabaseState.filedMeanwhile);
        const open = supabaseState.rows.some(
          (r) => r.user_id === payload.user_id && !r.completed_at && !r.rejected_at,
        );
        const row: DeletionRow = {
          id: `req-${supabaseState.rows.length + 1}`,
          user_id: payload.user_id,
          requested_at: new Date().toISOString(),
          completed_at: null,
        };
        if (!open) supabaseState.rows.push(row);
        return {
          select: () => ({
            single: async () =>
              open
                ? { data: null, error: { code: "23505", message: "data_deletion_requests_one_open" } }
                : { data: row, error: null },
          }),
        };
      },
    }),
  })),
);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: createAdminClientMock,
}));

// The founder alert is stubbed here; src/lib/founder-alert.test.ts drives the
// real helper through this route.
const sendFounderAlertMock = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/founder-alert", () => ({
  sendFounderAlert: sendFounderAlertMock,
}));

// after() needs a request scope; run the callback at once.
vi.mock("next/server", async () => ({
  ...(await vi.importActual<typeof import("next/server")>("next/server")),
  after: (callback: () => unknown) => {
    void callback();
  },
}));

describe("POST /api/account/deletion-request", () => {
  beforeEach(() => {
    supabaseState.rows = [];
    supabaseState.insertCalls = 0;
    supabaseState.selectCalls = 0;
    supabaseState.rpcCalls = [];
    supabaseState.auditRpcThrows = false;
    supabaseState.filedMeanwhile = null;
    createAdminClientMock.mockClear();
    sendFounderAlertMock.mockClear();
  });

  /**
   * Drain the microtask queue. logAuditEvent schedules its RPC via
   * queueMicrotask (so the caller doesn't wait), which means the RPC
   * only fires after the route handler's returned Promise settles and
   * the current task yields. Awaiting three resolved promises is enough
   * to let both the microtask AND the inner `await client.rpc(...)` land.
   */
  async function drainAuditMicrotasks() {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }

  it("inserts on the first request and returns the new row", async () => {
    const { POST } = await import("./route");
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.request_id).toBe("req-1");
    expect(supabaseState.insertCalls).toBe(1);
    expect(supabaseState.rows).toHaveLength(1);
  });

  // C-0019 (audit-2026-05-07): the response envelope now carries a typed
  // `idempotent` boolean so clients can distinguish first-create from
  // dedup-hit without sniffing the optional `message` field.
  describe("C-0019 — typed idempotent flag on response envelope", () => {
    it("first-create response carries idempotent:false (no message field)", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest());
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({
        ok: true,
        request_id: "req-1",
        idempotent: false,
      });
      // The legacy discriminator `message` MUST be absent on first-create
      // so clients that incorrectly branched on it observe the change.
      expect(body.message).toBeUndefined();
    });

    it("dedup-hit response carries idempotent:true alongside the legacy message", async () => {
      const { POST } = await import("./route");
      const first = await POST(makeRequest());
      expect(first.status).toBe(200);
      const firstBody = await first.json();
      expect(firstBody.idempotent).toBe(false);

      const second = await POST(makeRequest());
      expect(second.status).toBe(200);
      const secondBody = await second.json();
      expect(secondBody).toMatchObject({
        ok: true,
        request_id: "req-1", // same row, not a new insert
        idempotent: true,
        message: "Deletion request already pending",
      });
    });
  });

  it("records a new request made within 24h of a rejection", async () => {
    supabaseState.rows.push({
      id: "req-rejected",
      user_id: authUser.id,
      requested_at: new Date(Date.now() - 3_600_000).toISOString(),
      completed_at: null,
      rejected_at: new Date(Date.now() - 60_000).toISOString(),
    });
    const { POST } = await import("./route");
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ request_id: "req-2", idempotent: false });
    expect(supabaseState.insertCalls).toBe(1);
  });

  it("dedups a second POST while the first is open without inserting again", async () => {
    const { POST } = await import("./route");

    // First call inserts.
    const firstRes = await POST(makeRequest());
    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json();
    expect(firstBody.request_id).toBe("req-1");
    expect(supabaseState.insertCalls).toBe(1);

    // Second call must short-circuit on the existing pending row.
    const secondRes = await POST(makeRequest());
    expect(secondRes.status).toBe(200);
    const secondBody = await secondRes.json();
    expect(secondBody.ok).toBe(true);
    expect(secondBody.request_id).toBe("req-1"); // same row, not req-2
    expect(secondBody.message).toBe("Deletion request already pending");

    // No new insert; no new row.
    expect(supabaseState.insertCalls).toBe(1);
    expect(supabaseState.rows).toHaveLength(1);
  });

  it("returns an open request that is weeks old, with no second row and no second alert", async () => {
    const requested_at = new Date(Date.now() - 20 * 86_400_000).toISOString();
    supabaseState.rows.push({ id: "req-old", user_id: authUser.id, requested_at, completed_at: null });
    const { POST } = await import("./route");
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, request_id: "req-old", requested_at, idempotent: true });
    expect(supabaseState.insertCalls).toBe(0);
    expect(sendFounderAlertMock).not.toHaveBeenCalled();
  });

  it("gives the other tab's request back when both are sent at once", async () => {
    supabaseState.filedMeanwhile = {
      id: "req-other-tab",
      user_id: authUser.id,
      requested_at: new Date().toISOString(),
      completed_at: null,
    };
    const { POST } = await import("./route");
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, request_id: "req-other-tab", idempotent: true });
    expect(supabaseState.insertCalls).toBe(1);
    expect(sendFounderAlertMock).not.toHaveBeenCalled();
  });

  it("inserts again once the previous row is marked completed", async () => {
    const { POST } = await import("./route");
    await POST(makeRequest()); // creates req-1
    expect(supabaseState.insertCalls).toBe(1);

    // Mark the existing row as completed (simulating the founder finishing
    // the manual deletion). The next POST should NOT see it as pending and
    // therefore should write a brand new row.
    supabaseState.rows[0].completed_at = new Date().toISOString();

    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.request_id).toBe("req-2");
    expect(supabaseState.insertCalls).toBe(2);
    expect(supabaseState.rows).toHaveLength(2);
  });

  it("alerts the founder once, with the new row's id, and not again on the dedup path", async () => {
    const { POST } = await import("./route");

    await POST(makeRequest());
    expect(sendFounderAlertMock.mock.calls).toEqual([
      [{ kind: "deletion_request", id: "req-1" }],
    ]);

    await POST(makeRequest());
    expect(sendFounderAlertMock).toHaveBeenCalledTimes(1);
  });

  // PR 3 — CSRF Origin/Referer integration coverage. Each rejection asserts
  // that no insert call was made, proving the CSRF check fires before any
  // Supabase work. The unit tests for the helper itself live in
  // src/lib/csrf.test.ts.
  describe("CSRF Origin/Referer enforcement", () => {
    it("returns 403 when no Origin or Referer header is present", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest({}));
      expect(res.status).toBe(403);
      expect(supabaseState.insertCalls).toBe(0);
      expect(supabaseState.selectCalls).toBe(0);
    });

    it("returns 403 when Origin host is not in allowlist", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({ origin: "https://evil.example.com" }),
      );
      expect(res.status).toBe(403);
      expect(supabaseState.insertCalls).toBe(0);
      expect(supabaseState.selectCalls).toBe(0);
    });

    it("proceeds past CSRF check with a valid Origin", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest({ origin: "http://localhost:3000" }));
      expect(res.status).toBe(200);
      expect(supabaseState.insertCalls).toBe(1);
    });
  });

  // Sprint 6 Task 7.1a — audit log pilot. The 3 pilot events are fire-and-
  // forget (queueMicrotask-scheduled) so they do NOT block the response, but
  // they MUST still fire on the happy path.
  //
  // NEW-C10-01 (audit-2026-05-26): route now uses logAuditEventAsUser (service-
  // role, JWT-immune) so the RPC is log_audit_event_service, not log_audit_event.
  // The p_user_id param carries the acting user's id for forensic attribution.
  describe("audit-log emission (Task 7.1a)", () => {
    it("emits deletion.request.create via log_audit_event_service RPC after insert", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest());
      expect(res.status).toBe(200);

      // The audit RPC is scheduled via queueMicrotask — drain so it fires
      // before we assert on supabaseState.rpcCalls.
      await drainAuditMicrotasks();

      const auditCall = supabaseState.rpcCalls.find(
        (c) => c.name === "log_audit_event_service",
      );
      expect(auditCall).toBeDefined();
      expect(auditCall!.args).toMatchObject({
        p_user_id: authUser.id,
        p_action: "deletion.request.create",
        p_entity_type: "data_deletion_request",
        p_entity_id: "req-1",
      });
      expect(auditCall!.args.p_metadata).toMatchObject({
        requested_at: expect.any(String),
      });
    });

    it("does NOT emit the audit event when the dedup path short-circuits", async () => {
      const { POST } = await import("./route");

      // First POST inserts + emits.
      const first = await POST(makeRequest());
      expect(first.status).toBe(200);
      await drainAuditMicrotasks();
      expect(
        supabaseState.rpcCalls.filter((c) => c.name === "log_audit_event_service"),
      ).toHaveLength(1);

      // Second POST hits the dedup branch — no new insert, no new audit.
      const second = await POST(makeRequest());
      expect(second.status).toBe(200);
      const secondBody = await second.json();
      expect(secondBody.request_id).toBe("req-1");
      await drainAuditMicrotasks();

      // Still only one audit emission.
      expect(
        supabaseState.rpcCalls.filter((c) => c.name === "log_audit_event_service"),
      ).toHaveLength(1);
    });
  });

  /**
   * OPS-06 (Phase 163) — THE ADMIN CLIENT IS CONSTRUCTED BEFORE THE INSERT.
   *
   * `createAdminClient()` throws synchronously when SUPABASE_SERVICE_ROLE_KEY
   * is absent, and a call argument is evaluated BEFORE the call — so building
   * it inside `logAuditEventAsUser(...)` at the emit site put the throw AFTER
   * the GDPR Art. 17 intake row had landed. The caller got a 500 for an erasure
   * request that is on file and whose 30-day SLA clock is already running.
   *
   * ⭐ RED DEMO (run 2026-08-26, restored after):
   *   Neuter: in route.ts, delete `const admin = createAdminClient()` from
   *   above the `.from("data_deletion_requests").insert(...)` call and pass
   *   `createAdminClient()` inline at the `logAuditEventAsUser(...)` emit site
   *   again — i.e. put the construction back below the commit.
   *   Observed: "throws BEFORE the intake row is INSERTed" FAILS on
   *   `expect(supabaseState.insertCalls).toBe(0)` — received 1. The row landed
   *   and the request still threw, which is the shipped bug reproduced.
   *   Restored: hoist re-added, case green.
   */
  describe("[OPS-06] a missing service-role key fails LOUD and PRE-COMMIT", () => {
    it("throws BEFORE the intake row is INSERTed — nothing lands, so the 500 is honest", async () => {
      createAdminClientMock.mockImplementationOnce(() => {
        throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for admin operations");
      });

      const { POST } = await import("./route");

      // The route deliberately has no try/catch around the constructor: an
      // uncaught throw in a route handler IS the Next.js 500. What the fix
      // changes is WHEN it fires, not how loud it is.
      await expect(POST(makeRequest())).rejects.toThrow(
        /Missing SUPABASE_SERVICE_ROLE_KEY/,
      );

      // The load-bearing assertion. Pre-fix this was 1: the INSERT had already
      // committed when the constructor threw.
      expect(supabaseState.insertCalls).toBe(0);
      expect(supabaseState.rows).toHaveLength(0);
      // ...and no audit row either, which is consistent: nothing happened.
      expect(
        supabaseState.rpcCalls.filter((c) => c.name === "log_audit_event_service"),
      ).toHaveLength(0);
    });

    it("the dedup short-circuit never reaches the constructor (no row to commit, no client to build)", async () => {
      // Ordering evidence, not decoration: it proves the hoist landed BELOW the
      // idempotency branch. Had it been lifted to the top of the handler, a
      // missing key would have started 500ing repeat clicks that used to 200.
      const { POST } = await import("./route");
      const first = await POST(makeRequest());
      expect(first.status).toBe(200);
      expect(createAdminClientMock).toHaveBeenCalledTimes(1);

      const second = await POST(makeRequest());
      expect(second.status).toBe(200);
      expect((await second.json()).idempotent).toBe(true);
      expect(createAdminClientMock).toHaveBeenCalledTimes(1);
    });

    it("a FAILING audit emission still returns the same 200 — the response is not hostage to the forensic row", async () => {
      // The other half of the contract. The hoist must not convert a
      // fire-and-forget emission failure into a user-visible error: the row is
      // committed and telling the user otherwise would roll back nothing.
      supabaseState.auditRpcThrows = true;

      const { POST } = await import("./route");
      const res = await POST(makeRequest());

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({ ok: true, request_id: "req-1", idempotent: false });
      expect(supabaseState.insertCalls).toBe(1);

      await drainAuditMicrotasks();
      // The emission was ATTEMPTED (and threw inside the swallowing path).
      expect(
        supabaseState.rpcCalls.filter((c) => c.name === "log_audit_event_service"),
      ).toHaveLength(1);
    });
  });
});
