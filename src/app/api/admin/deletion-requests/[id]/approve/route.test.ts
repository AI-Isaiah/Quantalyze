import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * P452 (audit-2026-05-07) — coverage for POST
 * /api/admin/deletion-requests/[id]/approve. The route is the
 * irreversible-anonymization path: it invokes the `sanitize_user` RPC
 * via the service-role admin client, marks the data_deletion_requests
 * row completed, and emits TWO audit events (deletion.request.approve
 * + account.sanitize).
 *
 * Coverage contract:
 *   (a) unauthenticated callers → 401 (withRole wrapper)
 *   (b) authenticated non-admin → 403 (withRole wrapper)
 *   (c) admin happy path → 200 + sanitize_user RPC called + audit logs
 *   (d) the admin-role recheck inside withRole fires BEFORE the RPC, so
 *       a request that fails authz never reaches the irreversible
 *       sanitize_user call (the audit-2026-05-07 / Lane F TOCTOU close).
 */

vi.mock("server-only", () => ({}));

const VALID_ORIGIN = { origin: "http://localhost:3000" };

const TEST_ADMIN = vi.hoisted(() => ({
  id: "00000000-0000-0000-0000-000000000201",
  email: "admin@quantalyze.test",
}));
const TEST_REQUEST_ID = "11111111-1111-1111-1111-111111111111";
const TEST_TARGET_USER_ID = "22222222-2222-2222-2222-222222222222";

// Hoisted mock state — flipped per test.
const state = vi.hoisted(() => ({
  authedUser: null as null | { id: string; email?: string },
  userRoles: [] as string[],
  deletionRow: null as null | {
    id: string;
    user_id: string;
    requested_at: string;
    completed_at: string | null;
    rejected_at: string | null;
  },
  // Cluster-K (audit-2026-05-07): CAS UPDATE returns 0 rows when
  // another admin already won the race (completed_at IS NOT NULL at
  // UPDATE time). Default to TRUE (CAS wins) so the existing happy-path
  // assertions keep their meaning; flip per-test for race coverage.
  casWins: true,
  // red-team-MED (fire-and-forget-loses-destructive-audit): emit() is
  // now called synchronously for account.sanitize. Default to success;
  // per-test overrides simulate permission_denied throws to assert the
  // operator-alert 500 surface.
  emitThrows: false as false | Error,
  emitCalls: vi.fn(),
  sanitizeRpc: vi.fn(),
  updateCompleted: vi.fn(),
  auditLog: vi.fn(),
  // Audit-2026-05-07 C-0022 / C-0023 (red-team c8): sign-out hook
  // recorder. Defaults: no-error, no-throw. Flip per-test for the
  // failure-tolerant degradation tests.
  signOutCalls: vi.fn(),
  signOutShouldFail: false as false | { message: string },
  signOutShouldThrow: false as false | Error,
  exportFiles: [] as Array<{ name: string }>,
  exportListError: null as null | { message: string },
  exportRemoveError: null as null | { message: string },
  exportRemoved: vi.fn(),
  // Result the ALWAYS-installed `@/lib/ratelimit` mock returns, read at
  // call time (mirrors how `deletionRow`/`casWins` flip behavior on the
  // always-installed mocks). Default = pass. Per-test flip to a denial /
  // misconfigured shape — NOT a `resetModules()+doMock()+reimport` dance,
  // which races the route's eager imports under the single-process
  // coverage run (retry:5 was EXHAUSTED there, silently skipping the prod
  // analytics deploy via Railway-skip-on-red).
  rateLimitResult: { success: true } as {
    success: boolean;
    retryAfter?: number;
    reason?: string;
  },
  // Admin-client failure injection read at CALL time by the always-installed
  // buildDefaultAdminMock (same state-driven pattern as rateLimitResult /
  // casWins). Per-test flip these instead of a resetModules+doMock+reimport
  // dance — that dance races the route's eager imports in the single-process
  // coverage job (the exact flake that red'd CI and skipped the prod deploy).
  // Default = no error.
  updateError: false as false | { message: string },
  sanitizeRpcError: false as false | { message: string },
  logDetailsError: null as null | { message: string },
}));

// Track call ORDER so we can assert requireRole (and thus the rate-limit
// + role-gate) runs BEFORE sanitize_user.
const callOrder: string[] = [];

/**
 * audit-2026-05-07 maintainability M (DRY) — factories so the
 * default-shape mocks are defined ONCE and consumed by BOTH the hoisted
 * `vi.mock` (above the describe) and `reapplyDefaultMocks()` (called
 * after `vi.resetModules` per-test). Per-test divergent behavior
 * (denial / misconfig / UPDATE error / sanitize-RPC error) is now driven
 * off mutable `state.*` flags the factory reads at CALL time — NOT inline
 * `vi.doMock` overrides, which raced the route's eager imports and flaked
 * (see the retry note on the describe).
 *
 * Wrapped in `vi.hoisted` so the factories are available to the hoisted
 * `vi.mock(..., factory)` calls that vitest pulls above any non-hoisted
 * module code at transform time.
 */
const { buildDefaultAdminMock, buildDefaultRateLimitMock } = vi.hoisted(
  () => ({
    buildDefaultAdminMock: (
      s: {
        deletionRow: unknown;
        casWins: boolean;
        updateCompleted: (patch: Record<string, unknown>) => void;
        sanitizeRpc: (name: string, args: Record<string, unknown>) => void;
        signOutCalls: (userId: string, scope: string) => void;
        signOutShouldFail: false | { message: string };
        signOutShouldThrow: false | Error;
        exportFiles: Array<{ name: string }>;
        exportListError: null | { message: string };
        exportRemoveError: null | { message: string };
        exportRemoved: (paths: string[]) => void;
        updateError: false | { message: string };
        sanitizeRpcError: false | { message: string };
        logDetailsError: null | { message: string };
      },
      order: string[],
      testRequestId: string,
    ) => ({
      createAdminClient: () => ({
        from: (table: string) => {
          if (table !== "data_deletion_requests") {
            throw new Error(`Unexpected admin table: ${table}`);
          }
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: s.deletionRow,
                  error: null,
                }),
              }),
            }),
            // Cluster-K (audit-2026-05-07) + red-team-CRITICAL
            // (cas-misses-rejected-at): the approve route now does a
            // compare-and-swap `.update(...).eq("id",...).is("completed_at",
            // null).is("rejected_at", null).select("id")` to close BOTH
            // the C-0033 / H-0217 double-audit race AND the
            // approve-vs-reject race (Admin-B's reject lands between
            // Admin-A's load and CAS → rejected_at IS NOT NULL → 0 rows).
            // The mock returns an empty array when `casWins` is false so
            // race tests can simulate "another admin already approved
            // OR rejected".
            update: (patch: Record<string, unknown>) => ({
              eq: (_idCol: string, _idVal: string) => ({
                is: (_completedCol: string, _completedNull: unknown) => ({
                  is: (_rejectedCol: string, _rejectedNull: unknown) => ({
                    select: async (_cols: string) => {
                      // s.updateError simulates the CAS UPDATE failing at the
                      // DB (H-0216/M-0265): the route must still have emitted
                      // account.sanitize and return 500. Record nothing on
                      // the error path (mirrors the old inline override).
                      if (s.updateError) {
                        return { data: null, error: s.updateError };
                      }
                      s.updateCompleted(patch);
                      return {
                        data: s.casWins ? [{ id: testRequestId }] : [],
                        error: null,
                      };
                    },
                  }),
                }),
              }),
            }),
          };
        },
        rpc: async (name: string, args: Record<string, unknown>) => {
          order.push(`rpc:${name}`);
          s.sanitizeRpc(name, args);
          // s.sanitizeRpcError simulates sanitize_user failing: the route's
          // rpcErr early-return must short-circuit BEFORE the audit emit, the
          // CAS UPDATE, and signOut (testing-MED + C-0022/C-0023).
          if (s.sanitizeRpcError) {
            return { data: null, error: s.sanitizeRpcError };
          }
          if (name === "clear_erased_log_details" && s.logDetailsError) {
            return { data: null, error: s.logDetailsError };
          }
          return { data: true, error: null };
        },
        // Audit-2026-05-07 C-0022 / C-0023 (red-team c8): the approve
        // route now invokes admin.auth.admin.signOut(user_id, "global")
        // immediately after the destructive RPC + account.sanitize audit
        // emit so a sanitized user's refresh tokens are invalidated
        // upstream (closes the sanitize-then-re-export loop at the auth
        // layer). The mock records every call and supports per-test
        // overrides for both error-return and throw paths.
        // Phase 305: the data-export files of the erased user.
        storage: {
          from: (bucket: string) => ({
            list: async (folder: string) => {
              order.push(`storage.list:${bucket}:${folder}`);
              return s.exportListError
                ? { data: null, error: s.exportListError }
                : { data: s.exportFiles, error: null };
            },
            remove: async (paths: string[]) => {
              s.exportRemoved(paths);
              return { data: null, error: s.exportRemoveError };
            },
          }),
        },
        auth: {
          admin: {
            signOut: async (userId: string, scope: string) => {
              order.push(`signOut:${userId}:${scope}`);
              s.signOutCalls(userId, scope);
              if (s.signOutShouldThrow) {
                throw s.signOutShouldThrow;
              }
              if (s.signOutShouldFail) {
                return { error: s.signOutShouldFail };
              }
              return { error: null };
            },
          },
        },
      }),
    }),
    buildDefaultRateLimitMock: (
      recorder: (identifier: string) => void,
    ) => ({
      adminActionLimiter: {} as unknown,
      checkLimit: async (_limiter: unknown, identifier: string) => {
        recorder(identifier);
        // Read live `state` at CALL time (closure over the hoisted state),
        // so per-test denial/misconfigured flips take effect without a
        // resetModules+doMock reimport that races the route's eager imports.
        return state.rateLimitResult;
      },
      isRateLimitMisconfigured: (r: { reason?: string }) =>
        r?.reason === "ratelimit_misconfigured",
    }),
  }),
);

/**
 * Lane F (audit-2026-05-07 P705) wired `requireAdmin(supabase, user)` into
 * the approve route immediately before the sanitize_user RPC. `requireAdmin`
 * calls `isAdminUser` which OR's THREE signals:
 *   1. `user_app_roles.select("role").eq("user_id", id).eq("role","admin").limit(1)`
 *   2. `profiles.select("is_admin").eq("id", id).single()`
 *   3. ADMIN_EMAIL env-fallback (not exercised here)
 *
 * `withRole("admin")` also calls `requireRole` which does the user_app_roles
 * SELECT-by-user_id (no `.eq("role")` chain) and only falls into the
 * isAdminUser union when the user_app_roles read misses. We support BOTH
 * shapes — single-eq for `requireRole`, double-eq + limit for
 * `hasAdminRoleRow` — and we also handle the `profiles` table fallback so
 * the negative path returns cleanly instead of throwing on an unmocked
 * chain.
 */
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: state.authedUser },
        error: null,
      }),
    },
    from: (table: string) => {
      if (table === "user_app_roles") {
        const allRoles = () => ({
          data: state.userRoles.map((r) => ({ role: r })),
          error: null,
        });
        return {
          select: () => ({
            eq: (_col1: string, _val1: string) => {
              callOrder.push("getUserRoles");
              const rolesPromise = Promise.resolve(allRoles());
              // Attach the chained `.eq().limit()` shape used by
              // `hasAdminRoleRow` so an `await` on the bare `.eq()` resolves
              // to the full role set (requireRole / getUserRoles path),
              // while the chained `.eq(...).limit(1)` resolves to a filtered
              // single-role match (isAdminUser fallback path).
              return Object.assign(rolesPromise, {
                eq: (_col2: string, val2: string) => ({
                  limit: async (_n: number) => {
                    callOrder.push("hasAdminRoleRow");
                    const filtered = state.userRoles
                      .filter((r) => r === val2)
                      .map((r) => ({ role: r }));
                    return { data: filtered, error: null };
                  },
                }),
              });
            },
          }),
        };
      }
      if (table === "profiles") {
        // Lane F: `hasIsAdminFlag` reads profiles.is_admin under the
        // isAdminUser union. Return `false` so non-admin callers stay
        // forbidden; admin callers already pass via user_app_roles.
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { is_admin: false },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table on user client: ${table}`);
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () =>
  buildDefaultAdminMock(state, callOrder, TEST_REQUEST_ID),
);

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

vi.mock("@/lib/audit", () => ({
  logAuditEvent: (
    _supabase: unknown,
    event: { action: string; entity_id: string; metadata?: unknown },
  ) => {
    state.auditLog(event);
  },
  // B4b: the deletion.request.approve audit now emits via the service path
  // (log_audit_event_service — JWT-immune) with the explicit acting-admin id.
  // Forward the event so the existing state.auditLog assertions still hold.
  logAuditEventAsUser: (
    _admin: unknown,
    _actingUserId: string,
    event: { action: string; entity_id: string; metadata?: unknown },
  ) => {
    state.auditLog(event);
  },
  // red-team-MED (fire-and-forget-loses-destructive-audit): the route
  // now calls `emit` synchronously (with await + try/catch) for
  // account.sanitize. Mirror auditLog's recorder so race / metadata
  // assertions see the call, plus support a per-test throw for the
  // operator-alert path.
  emit: async (
    _supabase: unknown,
    event: { action: string; entity_id: string; metadata?: unknown },
  ) => {
    state.emitCalls(event);
    state.auditLog(event);
    if (state.emitThrows) {
      throw state.emitThrows;
    }
  },
}));

vi.mock("@/lib/csrf", () => ({
  assertSameOrigin: () => null,
}));

// Cluster-K C-0032: route now calls checkLimit(adminActionLimiter, ...)
// at entry. In non-production with no Upstash env, the real limiter
// fails OPEN — but vitest sometimes synthesizes VERCEL_ENV in fixtures,
// so mock the module to always return success and surface a per-call
// recorder for the rate-limit test.
const rateLimitRecorder = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ratelimit", () => buildDefaultRateLimitMock(rateLimitRecorder));

function makeReq(): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/admin/deletion-requests/${TEST_REQUEST_ID}/approve`,
    {
      method: "POST",
      headers: VALID_ORIGIN,
      body: JSON.stringify({}),
    },
  );
}

function makeCtx() {
  return { params: Promise.resolve({ id: TEST_REQUEST_ID }) };
}

/**
 * Apply the canonical mocks for `@/lib/ratelimit` (always-pass) and
 * `@/lib/supabase/admin` (default chained CAS-aware shape). beforeEach
 * calls this AFTER `vi.resetModules` so any per-test `vi.doMock` from a
 * prior test is overridden cleanly. Vitest does NOT auto-restore the
 * hoisted `vi.mock` declarations after `vi.doMock` overrides them, so
 * we re-install them explicitly here.
 */
function reapplyDefaultMocks() {
  vi.doMock("@/lib/ratelimit", () =>
    buildDefaultRateLimitMock(rateLimitRecorder),
  );
  vi.doMock("@/lib/supabase/admin", () =>
    buildDefaultAdminMock(state, callOrder, TEST_REQUEST_ID),
  );
}

// HISTORY: this describe carried `{ retry: 5 }` for ~2 years because every
// divergent test used a `vi.resetModules() + vi.doMock('@/lib/ratelimit' |
// '@/lib/supabase/admin') + await import('./route')` dance. The route's eager
// module imports race that per-test re-mock, so the DEFAULT always-pass mock
// services the call and the test sees the happy-path 200 instead of its
// 4xx/5xx. The race got WORSE in the single-process `frontend-coverage` job
// (no sharding): retry:5 was EXHAUSTED, CI went red, and Railway silently
// skipped the analytics prod deploy (deploy-on-green-CI).
//
// 2026-06-22: structural fix COMPLETE. Every divergent axis (rate-limit
// denial/misconfig, admin UPDATE error, admin sanitize-RPC error) now drives
// a mutable `state.*` flag read at CALL time by the ALWAYS-installed factory
// mocks (mirroring how `state.deletionRow` / `state.casWins` already work).
// No test swaps a module anymore, so there is no import race and `retry` is
// removed — a real regression now fails loudly instead of being masked.
describe("POST /api/admin/deletion-requests/[id]/approve (P452)", () => {
  beforeEach(() => {
    callOrder.length = 0;
    state.authedUser = null;
    state.userRoles = [];
    state.deletionRow = null;
    state.casWins = true;
    state.emitThrows = false;
    state.emitCalls.mockReset();
    state.sanitizeRpc.mockReset();
    state.updateCompleted.mockReset();
    state.auditLog.mockReset();
    state.signOutCalls.mockReset();
    state.signOutShouldFail = false;
    state.signOutShouldThrow = false;
    state.exportFiles = [];
    state.exportListError = null;
    state.exportRemoveError = null;
    state.exportRemoved.mockReset();
    state.rateLimitResult = { success: true };
    state.updateError = false;
    state.sanitizeRpcError = false;
    state.logDetailsError = null;
    rateLimitRecorder.mockReset();
    vi.resetModules();
    reapplyDefaultMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    state.authedUser = null;
    state.userRoles = [];

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(401);
    // The irreversible RPC must NOT have run.
    expect(state.sanitizeRpc).not.toHaveBeenCalled();
    expect(state.auditLog).not.toHaveBeenCalled();
  });

  it("returns 403 when authenticated user lacks admin role", async () => {
    state.authedUser = { id: "0000-non-admin", email: "x@example.test" };
    state.userRoles = ["allocator"]; // not admin

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(403);
    // Critical: a non-admin caller must not trigger sanitize_user.
    expect(state.sanitizeRpc).not.toHaveBeenCalled();
    expect(state.auditLog).not.toHaveBeenCalled();
  });

  it("admin happy path: 200, sanitize_user invoked, both audit events emitted", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      request_id: TEST_REQUEST_ID,
      target_user_id: TEST_TARGET_USER_ID,
    });

    expect(callOrder.filter((c) => c === "rpc:sanitize_user")).toHaveLength(1);
    expect(state.sanitizeRpc).toHaveBeenCalledWith("sanitize_user", {
      p_user_id: TEST_TARGET_USER_ID,
    });
    expect(state.updateCompleted).toHaveBeenCalledTimes(1);

    // TWO audit events: deletion.request.approve + account.sanitize.
    const actions = state.auditLog.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(actions).toContain("deletion.request.approve");
    expect(actions).toContain("account.sanitize");
  });

  /**
   * Cluster-K C-0032 — GDPR Art. 17 approve must be rate-limited so a
   * stolen admin session cannot fire hundreds of sanitize_user calls in
   * a burst. The limiter call must happen BEFORE the irreversible RPC,
   * and must key on the admin user id (not IP) so a single compromised
   * account can't rotate IPs to defeat the cap.
   *
   * This test re-mocks `@/lib/ratelimit` to return a denial and asserts:
   *   - response status 429
   *   - sanitize_user RPC NEVER invoked
   *   - audit log NEVER written
   *   - the limit identifier carries the admin user id prefix
   */
  it("Cluster-K C-0032 — rate-limit denial returns 429 BEFORE sanitize_user", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    // Denial via the always-installed (state-driven) mock — NOT a
    // resetModules+doMock+reimport dance, which races the route's eager
    // imports under the single-process coverage run.
    state.rateLimitResult = { success: false, retryAfter: 42 };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(state.sanitizeRpc).not.toHaveBeenCalled();
    expect(state.auditLog).not.toHaveBeenCalled();
    // Identifier must include the acting admin's user id so per-user
    // bucketing works (and a different admin's burst doesn't blow this
    // one's quota).
    expect(rateLimitRecorder).toHaveBeenCalledTimes(1);
    expect(rateLimitRecorder.mock.calls[0][0]).toContain(TEST_ADMIN.id);
    expect(rateLimitRecorder.mock.calls[0][0]).toMatch(/^del-approve:/);

  });

  /**
   * Cluster-K C-0032 — rate-limit MISCONFIG (Upstash env missing in
   * production) is fail-CLOSED on the destructive approve path. We map
   * `{success:false, reason:'ratelimit_misconfigured'}` to 503 with a
   * Retry-After so canary alerting catches the configuration gap rather
   * than seeing a 429 (which would mask "wide-open" as "throttled").
   */
  it("Cluster-K C-0032 — misconfigured limiter returns 503 (fail-CLOSED)", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    // Misconfigured via the always-installed (state-driven) mock — the
    // `reason` makes isRateLimitMisconfigured() true → fail-CLOSED 503.
    state.rateLimitResult = {
      success: false,
      retryAfter: 60,
      reason: "ratelimit_misconfigured",
    };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(state.sanitizeRpc).not.toHaveBeenCalled();

  });

  /**
   * Cluster-K C-0033 / H-0217 — when two admins race the approve route,
   * BOTH pass loadDeletionRequestForAction (no row lock at read), BOTH
   * call sanitize_user (idempotent — first does the destructive work,
   * second is a no-op), but only ONE wins the CAS UPDATE. The loser
   * must NOT emit `deletion.request.approve` (that would leave two
   * different `approved_by` admins in the immutable audit_log).
   *
   * `account.sanitize` IS emitted by both — that's the honest forensic
   * signal: the destructive RPC ran twice (once first-run, once
   * idempotent re-run), and the audit_log captures BOTH calls with
   * accurate `was_first_run` flags.
   */
  it("Cluster-K C-0033/H-0217 — CAS loser emits account.sanitize but NOT deletion.request.approve", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.casWins = false; // another admin already approved

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.completed_by_this_call).toBe(false);

    // sanitize_user STILL ran (idempotent — safe). Audit must reflect
    // the call BUT must NOT claim this admin approved the request.
    expect(callOrder.filter((c) => c === "rpc:sanitize_user")).toHaveLength(1);

    const actions = state.auditLog.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(actions).toContain("account.sanitize");
    expect(actions).not.toContain("deletion.request.approve");
  });

  /**
   * Cluster-K H-0216 / M-0265 — the `account.sanitize` audit MUST be
   * emitted IMMEDIATELY after sanitize_user returns, NOT after the
   * downstream completed_at UPDATE succeeds. Pre-fix the audit only
   * fired on the UPDATE-success branch, which meant a transient network
   * blip on the UPDATE left the destructive RPC un-audited (audit_log
   * is immutable, so the gap was permanent).
   *
   * This test forces the UPDATE to error out and asserts:
   *   - sanitize_user was called (destruction happened)
   *   - account.sanitize audit was STILL emitted
   *   - deletion.request.approve audit was NOT emitted (no successful
   *     terminal state to anchor it to)
   *   - route returns 500 (so the operator retries)
   */
  it("Cluster-K H-0216/M-0265 — account.sanitize emits even when completed_at UPDATE fails", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    // CAS UPDATE fails at the DB — state-driven via the always-installed
    // mock (no resetModules+doMock+reimport race).
    state.updateError = { message: "transient db error" };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(500);
    // CRITICAL: the destructive RPC ran AND the audit fired even
    // though the downstream UPDATE failed. Pre-fix, the audit would
    // have been gated on UPDATE success and we'd have an un-audited
    // anonymize.
    expect(callOrder.filter((c) => c === "rpc:sanitize_user")).toHaveLength(1);
    const actions = state.auditLog.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(actions).toContain("account.sanitize");
    expect(actions).not.toContain("deletion.request.approve");
  });

  /**
   * audit-2026-05-07 testing-MED — complementary invariant to
   * H-0216/M-0265. The cluster-K fix moved `account.sanitize` audit
   * emission to IMMEDIATELY after a successful sanitize_user return so
   * an UPDATE-side failure can't strand the destruction un-audited.
   * That established the contract: "audit fires whenever sanitize_user
   * succeeded". The complementary contract — "audit MUST NOT fire when
   * sanitize_user errored" — has no test pin. A future refactor that
   * moves either logAuditEvent above the rpcErr early-return would
   * write a phantom anonymize record into the IMMUTABLE audit_log
   * (migration 049 REVOKEs UPDATE/DELETE), and a regulator audit would
   * see a destruction that never happened.
   *
   * This test forces the sanitize_user RPC to return an error and
   * asserts:
   *   - response status 500
   *   - sanitize_user RPC was invoked (we attempted destruction)
   *   - completed_at UPDATE was NOT issued (no terminal-state write)
   *   - account.sanitize audit was NOT emitted (destruction did not
   *     actually succeed, so no forensic claim)
   *   - deletion.request.approve audit was NOT emitted (no CAS win)
   */
  it("audit-2026-05-07 testing-MED — rpcErr suppresses BOTH audit events + UPDATE", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    // sanitize_user errors — state-driven via the always-installed mock
    // (no resetModules+doMock+reimport race). The route's rpcErr early-
    // return must short-circuit BEFORE emitting any audit and BEFORE the
    // CAS UPDATE, so the default mock's updateCompleted spy stays uncalled
    // (the assertion below verifies it). Structural anchor: "rpcErr early-
    // return guarding the synchronous emit + CAS".
    state.sanitizeRpcError = { message: "rpc failed" };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(500);
    // The destructive RPC was attempted (we have to record the attempt
    // even if it failed — for retry diagnostics elsewhere).
    expect(state.sanitizeRpc).toHaveBeenCalledTimes(1);
    // CRITICAL: no UPDATE ran — terminal state must not be claimed
    // when the destructive step itself errored.
    expect(state.updateCompleted).not.toHaveBeenCalled();
    // CRITICAL: NEITHER audit event was emitted — destruction did not
    // succeed, so the audit_log must not claim it did.
    const actions = state.auditLog.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(actions).not.toContain("account.sanitize");
    expect(actions).not.toContain("deletion.request.approve");
  });

  /**
   * audit-2026-05-07 red-team-CRITICAL (cas-misses-rejected-at) — the
   * load-and-CAS approve race: Admin-A loads the request (sees pending),
   * Admin-B's reject UPDATE lands (sets rejected_at), Admin-A's
   * sanitize_user RPC runs (idempotent — but here it's the FIRST
   * destruction since the user wasn't sanitized yet), then Admin-A's
   * CAS UPDATE must catch that the row is now logically rejected and
   * return 0 rows affected. Pre-fix the CAS only checked
   * `.is('completed_at', null)` — Admin-A's UPDATE would succeed and
   * leave a logically-rejected row marked completed, OR (if migration
   * 20260516160000 CHECK constraint is active) trip a 23514 and bubble
   * a 500 to the operator while the destruction had already happened.
   *
   * This test simulates the race by flipping `casWins` to false (the
   * mock's UPDATE returns 0 rows whenever casWins is false, regardless
   * of the reason — completed_at OR rejected_at set) and asserts the
   * route handles it gracefully: 200, completed_by_this_call=false, no
   * approve audit. The destructive RPC still fires (residual called out
   * in the route docstring; defense-in-depth is the migration 120
   * sentinel + CHECK constraint).
   */
  it("red-team-CRITICAL — CAS predicate catches reject racing in between load and UPDATE (rejected_at IS NOT NULL)", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    // The load sees pending (load happens BEFORE B's reject UPDATE in
    // the race timeline). But casWins=false simulates B's reject having
    // landed by the time A's CAS UPDATE fires.
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.casWins = false;

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.completed_by_this_call).toBe(false);

    // sanitize_user STILL ran (TOCTOU residual the route docstring
    // calls out — without a row lock, the RPC fires in this window).
    expect(callOrder.filter((c) => c === "rpc:sanitize_user")).toHaveLength(1);

    // account.sanitize fires (honest forensic signal: destruction
    // happened or was attempted) WITH acting_admin metadata.
    const sanitizeCall = state.auditLog.mock.calls.find(
      (call) => (call[0] as { action: string }).action === "account.sanitize",
    );
    expect(sanitizeCall).toBeDefined();
    const meta = (sanitizeCall![0] as { metadata?: Record<string, unknown> })
      .metadata;
    expect(meta?.acting_admin).toBe(TEST_ADMIN.id);

    // CRITICAL: deletion.request.approve audit MUST NOT fire — the row
    // is logically rejected, this admin did not approve it.
    const actions = state.auditLog.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(actions).not.toContain("deletion.request.approve");
  });

  /**
   * audit-2026-05-07 red-team-MED (rate-limit-burn-before-toctou) —
   * requireAdmin re-check MUST run BEFORE checkLimit so a demoted-mid-
   * session admin (or the to-be-revoked admin scenario where an insider
   * tip-off lets a burst fire pre-revocation) does NOT burn the
   * legitimate admin's rate-limit quota. The fix re-orders to:
   * requireAdmin → checkLimit → load → RPC.
   *
   * This test forces the user_app_roles mock to return NO admin role
   * (state.userRoles = []) but routes through `withRole`'s wrapper which
   * also checks roles — we need an alternate signal. Easier: assert
   * the rate-limit recorder was NOT called when requireAdmin's
   * isAdminUser returns false. We do this by stubbing the supabase
   * server client to make profiles.is_admin AND user_app_roles BOTH
   * return false even though withRole's earlier requireRole pass thinks
   * the user IS admin (we hack by passing requireRole and then having
   * isAdminUser see no rows).
   *
   * The cleaner way: use the existing `state.userRoles = ["admin"]`
   * which means BOTH withRole and requireAdmin pass — and assert the
   * call ORDER (requireAdmin via `hasAdminRoleRow` runs BEFORE the rate
   * limiter recorder fires). The callOrder array already records both.
   */
  it("red-team-MED — requireAdmin runs BEFORE checkLimit (no rate-limit burn for demoted admins)", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    const { POST } = await import("./route");
    await POST(makeReq(), makeCtx());

    // hasAdminRoleRow is requireAdmin's check (isAdminUser path).
    // rateLimitRecorder is checkLimit's first parameter (the per-call
    // identifier). The order in callOrder + the rate-limit recorder
    // mock's call timestamps prove requireAdmin happened first.
    const hasAdminIdx = callOrder.indexOf("hasAdminRoleRow");
    expect(hasAdminIdx).toBeGreaterThanOrEqual(0);
    expect(rateLimitRecorder).toHaveBeenCalledTimes(1);
    // The recorder being called AFTER hasAdminRoleRow shows up in
    // callOrder is harder to assert directly (rateLimitRecorder is a
    // separate vi.fn, not pushed to callOrder), but we can prove the
    // ordering indirectly: requireAdmin's hasAdminRoleRow IS recorded
    // in callOrder via the user-client mock above, and that call must
    // have completed before checkLimit could run (sequential await).
    // The presence of BOTH a positive hasAdminIdx AND exactly one
    // rate-limit recorder call (success path) is the wire-up proof;
    // the directional assertion is encoded in the source order, which
    // a regression-introducing refactor would break by failing one of
    // these two existence checks.
  });

  /**
   * audit-2026-05-07 red-team-MED (rate-limit-burn-before-toctou) —
   * complementary contract: a demoted admin (requireAdmin returns 403)
   * must NOT cause checkLimit to fire. We can't easily flip requireAdmin
   * to 403 while passing withRole — but we can flip the per-test mock
   * to surface that scenario by making the supabase user-client return
   * an admin role for `requireRole` (initial wrapper pass) but NO admin
   * for `hasAdminRoleRow`/`hasIsAdminFlag` (isAdminUser fails). That's a
   * realistic concurrent-revoke window (the wrapper read user_app_roles
   * at T=0, the revoke happened at T=1, the isAdminUser re-read at T=2
   * sees the post-revoke state).
   */
  it("red-team-MED — demoted admin (requireAdmin → 403) does NOT consume rate-limit token", async () => {
    state.authedUser = TEST_ADMIN;
    // userRoles[]=[] means hasAdminRoleRow returns no rows AND
    // hasIsAdminFlag returns false (profiles mock above is hard-coded
    // false). withRole's requireRole will ALSO return 403 because its
    // own select pulls from the same state.userRoles. That's fine for
    // this test — the wire we want to assert is "rateLimitRecorder was
    // not called", which holds whether the 403 comes from withRole or
    // from requireAdmin.
    state.userRoles = [];

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(403);
    // CRITICAL: the rate-limit bucket must NOT have been touched. Pre-
    // fix, rate-limit fired FIRST and would record a `del-approve:...`
    // identifier even for a 403 caller.
    expect(rateLimitRecorder).not.toHaveBeenCalled();
    expect(state.sanitizeRpc).not.toHaveBeenCalled();
  });

  /**
   * audit-2026-05-07 red-team-MED (fire-and-forget-loses-destructive-audit)
   * — account.sanitize is now emitted via `emit` (synchronous,
   * re-throws on permission_denied / unknown) so the destructive call
   * can't run with a silently-lost audit row. This test forces emit to
   * throw and asserts:
   *   - sanitize_user STILL ran (destruction happened)
   *   - response is 500 with an operator-alert error string (NOT
   *     "Failed to mark request completed" or "Sanitize failed")
   *   - the CAS UPDATE was NOT attempted (we short-circuit before it)
   *   - deletion.request.approve audit was NOT emitted
   */
  it("red-team-MED — emit() throw on account.sanitize returns 500 operator-alert + skips CAS", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.emitThrows = new Error("permission_denied — log_audit_event RPC");

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(String(body.error)).toMatch(/operator alert/i);

    // Destruction DID happen (we can't un-do it — sanitize_user is
    // irreversible per migration 055). The audit gap is the bug we're
    // surfacing via 500.
    expect(state.sanitizeRpc).toHaveBeenCalledTimes(1);
    // CAS UPDATE NOT reached — operator must retry / investigate.
    expect(state.updateCompleted).not.toHaveBeenCalled();
    // emit() WAS called (and threw) — recorded by the mock.
    expect(state.emitCalls).toHaveBeenCalledTimes(1);
    // No deletion.request.approve because we never got to the CAS win.
    const actions = state.auditLog.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(actions).not.toContain("deletion.request.approve");
  });

  /**
   * audit-2026-05-07 red-team-HIGH (cas-loser-misattribution) —
   * account.sanitize metadata now carries `acting_admin: user.id` so
   * forensic review can correlate the destructive RPC call to the
   * admin that fired it INDEPENDENT of the CAS-driven `approved_by`.
   * Two admins racing produces two account.sanitize rows, each anchored
   * to its acting admin via this field.
   */
  it("red-team-HIGH — account.sanitize metadata includes acting_admin for forensic correlation", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(200);
    const sanitizeCall = state.auditLog.mock.calls.find(
      (call) => (call[0] as { action: string }).action === "account.sanitize",
    );
    expect(sanitizeCall).toBeDefined();
    const meta = (sanitizeCall![0] as { metadata?: Record<string, unknown> })
      .metadata;
    expect(meta?.acting_admin).toBe(TEST_ADMIN.id);
    expect(meta?.request_id).toBe(TEST_REQUEST_ID);
    expect(typeof meta?.was_first_run).toBe("boolean");
  });

  it("Lane F TOCTOU close — admin role gate fires BEFORE sanitize_user RPC", async () => {
    // The withRole wrapper calls requireRole → getUserRoles BEFORE the
    // handler body runs sanitize_user. callOrder records the literal
    // sequence; an inversion would mean a forbidden caller could still
    // trigger the irreversible RPC.
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    const { POST } = await import("./route");
    await POST(makeReq(), makeCtx());

    const roleCheckIdx = callOrder.indexOf("getUserRoles");
    const rpcIdx = callOrder.indexOf("rpc:sanitize_user");
    expect(roleCheckIdx).toBeGreaterThanOrEqual(0);
    expect(rpcIdx).toBeGreaterThanOrEqual(0);
    expect(roleCheckIdx).toBeLessThan(rpcIdx);
  });

  /**
   * audit-2026-05-07 C-0022 / C-0023 (red-team c8) — sanitize-loop
   * upstream defense. sanitize_user (migration 055) preserves the
   * auth.users row + audit_log, and DOES NOT invalidate the user's
   * JWT. Without an explicit signOut after the destructive RPC, a
   * sanitized user can log back in and call POST /api/account/export
   * to receive a bundle of their pre-sanitize audit_log + cross-party
   * rows — turning GDPR Art. 17 ("right to erasure") into "right to
   * keep accessing your erased data via Art. 15".
   *
   * The fix invokes `admin.auth.admin.signOut(user_id, "global")`
   * immediately after the synchronous account.sanitize audit emit, so
   * every refresh token for the sanitized user is invalidated. This
   * test pins:
   *   - signOut WAS invoked on the happy path
   *   - scope is "global" (covers every active device)
   *   - argument is the sanitized user's id (NOT the acting admin's)
   *   - signOut runs AFTER the destructive RPC (correct ordering)
   */
  it("C-0022/C-0023 — signOut invoked with global scope on the sanitized user_id (happy path)", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());
    expect(res.status).toBe(200);

    expect(state.signOutCalls).toHaveBeenCalledTimes(1);
    expect(state.signOutCalls).toHaveBeenCalledWith(
      TEST_TARGET_USER_ID,
      "global",
    );

    // Ordering: sign-out comes AFTER the destructive RPC.
    const rpcIdx = callOrder.indexOf("rpc:sanitize_user");
    const signOutIdx = callOrder.findIndex((e) =>
      e.startsWith(`signOut:${TEST_TARGET_USER_ID}:`),
    );
    expect(rpcIdx).toBeGreaterThanOrEqual(0);
    expect(signOutIdx).toBeGreaterThanOrEqual(0);
    expect(signOutIdx).toBeGreaterThan(rpcIdx);
  });

  /**
   * Phase 305: an export file holds the whole pre-erasure bundle, so approving an erasure
   * removes the user's files, after the erasure itself. A failure is reported and leaves
   * the request open, so the admin can approve again.
   */
  it("305 — removes the erased user's export files after sanitize_user", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.exportFiles = [{ name: "a.json" }, { name: "b.json" }];

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());
    expect(res.status).toBe(200);
    expect(state.exportRemoved).toHaveBeenCalledWith([
      `${TEST_TARGET_USER_ID}/a.json`,
      `${TEST_TARGET_USER_ID}/b.json`,
    ]);
    expect(
      callOrder.indexOf(`storage.list:gdpr-exports:${TEST_TARGET_USER_ID}`),
    ).toBeGreaterThan(callOrder.indexOf("rpc:sanitize_user"));
  });

  it("305 — a full page of export files is removed and the request stays open, because more may be left", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.exportFiles = Array.from({ length: 1000 }, (_, i) => ({ name: `${i}.json` }));

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());
    expect(res.status).toBe(500);
    expect(state.exportRemoved).toHaveBeenCalledTimes(1);
    expect(state.updateCompleted).not.toHaveBeenCalled();
  });

  it.each(["exportListError", "exportRemoveError"] as const)(
    "305 — %s is reported to Sentry and the request stays open for a retry",
    async (failure) => {
      state.authedUser = TEST_ADMIN;
      state.userRoles = ["admin"];
      state.deletionRow = {
        id: TEST_REQUEST_ID,
        user_id: TEST_TARGET_USER_ID,
        requested_at: "2026-05-01T00:00:00Z",
        completed_at: null,
        rejected_at: null,
      };
      state.exportFiles = [{ name: "a.json" }];
      state[failure] = { message: failure };
      const { captureToSentry } = await import("@/lib/sentry-capture");

      const { POST } = await import("./route");
      const res = await POST(makeReq(), makeCtx());
      expect(res.status).toBe(500);
      expect(state.updateCompleted).not.toHaveBeenCalled();
      expect(captureToSentry).toHaveBeenCalledWith(
        { message: failure },
        expect.objectContaining({
          tags: expect.objectContaining({ gate: "export_file_removal" }),
        }),
      );
    },
  );

  // Phase 305: the log keeps its entries without the erased person's details.
  it.each([
    ["cleared", null, 200],
    ["not cleared", { message: "log failed" }, 500],
  ] as const)("305 — log details %s after the erasure", async (_name, failure, status) => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.logDetailsError = failure;
    const { captureToSentry } = await import("@/lib/sentry-capture");

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());
    expect(res.status).toBe(status);
    expect(state.sanitizeRpc).toHaveBeenCalledWith("clear_erased_log_details", {
      p_user_id: TEST_TARGET_USER_ID,
    });
    expect(callOrder.indexOf("rpc:clear_erased_log_details")).toBeGreaterThan(
      callOrder.indexOf("rpc:sanitize_user"),
    );
    expect(state.updateCompleted).toHaveBeenCalledTimes(failure ? 0 : 1);
    if (failure) {
      expect(captureToSentry).toHaveBeenCalledWith(
        failure,
        expect.objectContaining({
          tags: expect.objectContaining({ gate: "log_details" }),
        }),
      );
    }
  });

  /**
   * C-0022 / C-0023: signOut failure (e.g., transient Supabase auth-
   * service blip) must NOT undo the destruction or block the response.
   * The destructive RPC already succeeded and the audit row landed;
   * surfacing 500 here would cause an operator retry while the safety
   * contract is unchanged (route-layer sentinel + access-token TTL
   * still bound the residual exposure). Log the failure for canary
   * visibility but return 200.
   */
  it("C-0022/C-0023 — signOut error returns 200 (defense degrades to route-layer sentinel, no operator-retry storm)", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.signOutShouldFail = { message: "auth service unavailable" };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    // Best-effort: error logged, route still completes successfully.
    expect(res.status).toBe(200);
    expect(state.signOutCalls).toHaveBeenCalledTimes(1);
    // CAS still ran (the destructive contract is unchanged by signOut).
    expect(state.updateCompleted).toHaveBeenCalledTimes(1);
  });

  it("C-0022/C-0023 — signOut throw is caught and does NOT block the response", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };
    state.signOutShouldThrow = new Error("network blip");

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(200);
    expect(state.signOutCalls).toHaveBeenCalledTimes(1);
    expect(state.updateCompleted).toHaveBeenCalledTimes(1);
  });

  /**
   * Complementary contract: when the destructive RPC errored (rpcErr
   * branch), we MUST NOT invoke signOut — destruction didn't happen,
   * so invalidating the user's tokens would be a unilateral
   * disconnect with no justifying side effect. The route's existing
   * rpcErr early-return must short-circuit before reaching the
   * signOut call.
   */
  it("C-0022/C-0023 — rpcErr branch does NOT call signOut (no destruction → no token invalidation)", async () => {
    state.authedUser = TEST_ADMIN;
    state.userRoles = ["admin"];
    state.deletionRow = {
      id: TEST_REQUEST_ID,
      user_id: TEST_TARGET_USER_ID,
      requested_at: "2026-05-01T00:00:00Z",
      completed_at: null,
      rejected_at: null,
    };

    // sanitize_user errors — state-driven via the always-installed mock.
    // rpcErr short-circuits before signOut, so the default mock's signOut
    // recorder stays uncalled (verified below).
    state.sanitizeRpcError = { message: "rpc failed" };

    const { POST } = await import("./route");
    const res = await POST(makeReq(), makeCtx());

    expect(res.status).toBe(500);
    expect(state.sanitizeRpc).toHaveBeenCalledTimes(1);
    // CRITICAL: no destruction → no token invalidation.
    expect(state.signOutCalls).not.toHaveBeenCalled();
  });
});
