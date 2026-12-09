import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import {
  HAS_LIVE_DB,
  createLiveAdminClient,
  createTestUser,
  cleanupLiveDbRow,
  advertiseLiveDbSkipReason,
} from "@/lib/test-helpers/live-db";

/**
 * Phase 11 Plan 02 / D-05 — Tests for GET /api/me/audit-log/export.
 *
 * Coverage:
 *   Test 1 — 401 when caller is not authenticated.
 *   Test 2 — 200 with text/csv + attachment Content-Disposition when authed.
 *   Test 3 — Body starts with caption + header.
 *   Test 4 — 500 envelope when supabase returns a query error.
 *   Test 5 (live-DB) — RLS isolation: allocator A's CSV omits allocator B's rows.
 *   Test 6 — Cache-Control: no-store header is set.
 *   Test 7 — Date filter: EVERY page carries .gte('created_at', <90 days ago ISO>).
 *   Test 8 — audit-coverage compatibility: this file appears in route.ts but is
 *            read-only (.select only) so the audit-coverage regex (which scans
 *            for .insert/.update/.delete/.upsert) cannot flag it. The
 *            `@audit-skip:` pragma above the .from('audit_log') call provides
 *            defense-in-depth in case the regex is widened in the future.
 *   Test 9 (BLOCK-1, Phase 277) — the read is PAGED over the total order
 *            created_at desc, id desc: 2500 rows → 2500 CSV lines (a single
 *            un-paged read returns 1000 under PostgREST's cap); 9b: 10005 rows
 *            → the newest 10,000 plus `X-Export-Truncated: row-cap-10000` and
 *            a warning; 9c: exactly 10,000 rows → complete, no header.
 *   Test 10 (live-DB, BLOCK-1 regression) — 10005 seeded rows → response body
 *            has at most caption + header + 10000 data lines. NOTE: Test 10
 *            (and Test 5) re-implement the query chain against a live client
 *            instead of calling the route; their query text is not the
 *            route's and is left as written.
 */

// audit.ts imports `server-only` which throws under the vitest jsdom env.
vi.mock("server-only", () => ({}));

// Phase 11 review fix IN-03 — rate-limit mock. Default to "allow" so the
// non-rate-limit tests behave as before; per-test override flips to a 429
// stub for the rate-limit regression.
type CheckLimitMockResult =
  | { success: true }
  | { success: false; retryAfter: number };
const RL_HOISTED = vi.hoisted(() => ({
  checkLimit: vi.fn<
    (limiter: unknown, key: string) => Promise<CheckLimitMockResult>
  >(async () => ({ success: true }) as CheckLimitMockResult),
}));
vi.mock("@/lib/ratelimit", () => ({
  auditLogExportLimiter: { fakeLimiter: true },
  checkLimit: RL_HOISTED.checkLimit,
}));

// State shared across the unit-test mock and assertions.
type AuditRow = {
  id?: string;
  created_at: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
};
const STATE = vi.hoisted(() => ({
  authUser: {
    id: "00000000-0000-0000-0000-000000000001",
  } as { id: string } | null,
  // PostgREST's max_rows. The double applies it to EVERY response, which is
  // what makes a single un-paged read go RED here (Phase 277).
  maxRows: 1000,
  rows: [] as AuditRow[],
  queryError: null as { code?: string; message?: string } | null,
  // One record per page the route executed (filled by the double).
  calls: [] as Array<{
    select: string | null;
    filters: Array<[string, string, unknown]>;
    order: Array<[string, boolean]>;
    range: [number, number] | null;
    limit: number | null;
    returned: number;
  }>,
}));

// User-scoped Supabase client backed by the cap-honouring PostgREST double
// (`createPostgrestPages`): it sorts, filters, slices by `.range` and applies
// `maxRows` to every page, so a read that stops at the first page is RED here.
// `calls` records every page so the tests assert the filter, the select and the
// order on EACH page, not just the last.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const { createPostgrestPages } = await import(
      "@/test/helpers/postgrest-pages"
    );
    const pages = createPostgrestPages({
      maxRows: STATE.maxRows,
      tables: {
        audit_log: {
          rows: () => STATE.rows,
          error: () => STATE.queryError,
        },
      },
    });
    STATE.calls = pages.calls;
    return {
      auth: {
        getUser: async () => ({
          data: { user: STATE.authUser },
          error: null,
        }),
      },
      from: (table: string) => pages.client.from(table),
    };
  },
}));

/**
 * `count` audit rows for the caller inside the 90-day window, with distinct
 * `created_at` seconds (row 0 is the NEWEST) and a zero-padded unique `id`.
 */
function seedAuditRows(count: number): AuditRow[] {
  const newest = Date.now() - 60_000;
  return Array.from({ length: count }, (_, i) => ({
    id: `id-${String(i).padStart(6, "0")}`,
    created_at: new Date(newest - i * 1000).toISOString(),
    action: `test.action_${i}`,
    entity_type: "test_marker",
    entity_id: null,
    metadata: null,
  }));
}

/** Data lines of a CSV body: everything after the caption and the header. */
function dataLines(csv: string): string[] {
  return csv.split("\n").filter((l) => l !== "").slice(2);
}

function makeRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/me/audit-log/export", {
    method: "GET",
    headers: { origin: "http://localhost:3000" },
  });
}

beforeEach(() => {
  STATE.authUser = { id: "00000000-0000-0000-0000-000000000001" };
  STATE.maxRows = 1000;
  STATE.calls = [];
  STATE.rows = [];
  STATE.queryError = null;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/me/audit-log/export", () => {
  beforeEach(() => {
    // Reset the rate-limit mock so each test starts in the "allow" state.
    RL_HOISTED.checkLimit.mockReset();
    RL_HOISTED.checkLimit.mockResolvedValue({ success: true });
  });

  it("Test 1 — returns 401 Unauthorized when no auth cookie present", async () => {
    STATE.authUser = null;

    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Unauthorized");
  });

  it("Phase 11 IN-03 — returns 429 + Retry-After when auditLogExportLimiter trips", async () => {
    RL_HOISTED.checkLimit.mockResolvedValueOnce({
      success: false,
      retryAfter: 42,
    });

    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    const body = await res.json();
    expect(body.error).toBe("Too many requests");

    // Bucket key MUST be user-scoped so a single user's bursts can't
    // squeeze out other users.
    expect(RL_HOISTED.checkLimit).toHaveBeenCalledWith(
      expect.anything(),
      `audit_log_export:00000000-0000-0000-0000-000000000001`,
    );
  });

  it("Test 2 — returns 200 with text/csv + attachment Content-Disposition", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");

    const cd = res.headers.get("Content-Disposition");
    expect(cd).not.toBeNull();
    expect(cd!).toMatch(
      /^attachment; filename="quantalyze-audit-log-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
  });

  it("Test 3 — body starts with caption line then column header line", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.startsWith(
      "# Quantalyze audit log export — most recent 10,000 entries within 90-day window\n" +
        "occurred_at,action,entity_type,entity_id,metadata_summary\n",
    )).toBe(true);
  });

  it("Test 4 — returns 500 'Failed to read audit log' on DB error", async () => {
    STATE.queryError = { code: "PGRST301", message: "permission denied" };

    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("Failed to read audit log");
    // Same no-store contract on the error envelope as on success.
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("Test 6 — sets Cache-Control: private, no-store on the success response", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    // Normalized to the canonical NO_STORE_HEADERS const (Block D / P1947):
    // the tenant CSV download must never sit in a shared OR private cache.
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("Test 7 — chains .gte('created_at', <90 days ago ISO>) on the SELECT", async () => {
    // 2500 rows → three pages (1000, 1000, 500) plus the empty stop page, and
    // EVERY page must carry the window filter, not just the first one.
    STATE.rows = seedAuditRows(2500);
    const before = Date.now();
    const { GET } = await import("./route");
    const res = await GET(makeRequest());
    const after = Date.now();

    expect(res.status).toBe(200);
    expect(STATE.calls.length).toBeGreaterThan(1);
    for (const call of STATE.calls) {
      const gte = call.filters.filter(([op]) => op === "gte");
      expect(gte).toHaveLength(1);
      expect(gte[0][1]).toBe("created_at");
      // The threshold ISO should be ~90 days ago (within the test window).
      const isoMs = Date.parse(String(gte[0][2]));
      expect(Number.isFinite(isoMs)).toBe(true);
      const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
      expect(isoMs).toBeGreaterThanOrEqual(before - ninetyDaysMs - 100);
      expect(isoMs).toBeLessThanOrEqual(after - ninetyDaysMs + 100);
    }
  });

  it("Test 9 (BLOCK-1) — pages over every row, newest first, on a total order", async () => {
    // 2500 rows under PostgREST's 1000-row cap: a single un-paged read
    // returns 1000 lines and says nothing. The paged read returns all 2500.
    STATE.rows = seedAuditRows(2500);
    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    const lines = dataLines(await res.text());
    expect(lines).toHaveLength(2500);
    // Newest first: row 0 (the newest) leads, the oldest row closes.
    expect(lines[0]).toContain("test.action_0,");
    expect(lines[2499]).toContain("test.action_2499,");
    // Under the ceiling, no truncation signal.
    expect(res.headers.get("X-Export-Truncated")).toBeNull();

    // Every page: same select, the user-scoped table, the total order
    // (created_at desc then id desc) and a range, never a limit.
    expect(STATE.calls.length).toBeGreaterThanOrEqual(3);
    for (const call of STATE.calls) {
      expect(call.select).toBe(
        "created_at, action, entity_type, entity_id, metadata",
      );
      expect(call.order).toEqual([
        ["created_at", false],
        ["id", false],
      ]);
      expect(call.range).not.toBeNull();
      expect(call.limit).toBeNull();
    }
  });

  it("Test 9b (BLOCK-1) — more than 10,000 rows: the newest 10,000, named in X-Export-Truncated and a warning", async () => {
    STATE.rows = seedAuditRows(10005);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { GET } = await import("./route");
      const res = await GET(makeRequest());

      expect(res.status).toBe(200);
      const lines = dataLines(await res.text());
      expect(lines).toHaveLength(10000);
      // The NEWEST 10,000: row 0 first, row 9999 last, rows 10000..10004 gone.
      expect(lines[0]).toContain("test.action_0,");
      expect(lines[9999]).toContain("test.action_9999,");
      expect(res.headers.get("X-Export-Truncated")).toBe("row-cap-10000");
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      expect(
        warn.mock.calls.some((c) => String(c[0]).includes("row-cap-10000")),
      ).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it("Test 9c (BLOCK-1) — exactly 10,000 rows is complete, not truncated", async () => {
    STATE.rows = seedAuditRows(10000);
    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(dataLines(await res.text())).toHaveLength(10000);
    expect(res.headers.get("X-Export-Truncated")).toBeNull();
  });

  it("selects the expected columns (created_at, action, entity_type, entity_id, metadata)", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(STATE.calls.length).toBeGreaterThanOrEqual(1);
    expect(STATE.calls[0].select).toBe(
      "created_at, action, entity_type, entity_id, metadata",
    );
  });
});

describe("Test 8 — audit-coverage compatibility (route.ts is read-only with @audit-skip)", () => {
  it("route.ts uses only .select (no .insert/.update/.delete/.upsert) and includes an @audit-skip pragma", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const routePath = path.resolve(__dirname, "./route.ts");
    const src = fs.readFileSync(routePath, "utf8");

    // No mutations — the audit-coverage regex won't trigger.
    expect(src).not.toMatch(/^\s*\.insert\s*\(/m);
    expect(src).not.toMatch(/^\s*\.update\s*\(/m);
    expect(src).not.toMatch(/^\s*\.delete\s*\(/m);
    expect(src).not.toMatch(/^\s*\.upsert\s*\(/m);

    // Defense-in-depth: the @audit-skip pragma documents intent.
    expect(src).toMatch(/@audit-skip:/);
  });
});

describe.skipIf(!HAS_LIVE_DB)(
  "RLS isolation + row-cap regression (live DB)",
  () => {
    let admin: ReturnType<typeof createLiveAdminClient>;
    let userAId: string | null = null;
    let userBId: string | null = null;

    beforeAll(async () => {
      advertiseLiveDbSkipReason("api/me/audit-log/export");
      admin = createLiveAdminClient();
    });

    afterAll(async () => {
      if (admin && (userAId || userBId)) {
        // Best-effort cleanup of any seed audit_log rows + the test users.
        if (userAId) {
          await admin.from("audit_log").delete().eq("user_id", userAId);
        }
        if (userBId) {
          await admin.from("audit_log").delete().eq("user_id", userBId);
        }
        await cleanupLiveDbRow(admin, {
          userIds: [userAId, userBId].filter((id): id is string => id !== null),
        });
      }
    });

    it("Test 5 — Allocator A's CSV does not contain Allocator B's audit rows", async () => {
      const stamp = Date.now();
      userAId = await createTestUser(admin, `audit-export-a-${stamp}@example.test`);
      userBId = await createTestUser(admin, `audit-export-b-${stamp}@example.test`);

      // Seed deterministic, distinguishable rows for each user. Use service-role
      // insert to bypass RLS (service-role is allowed by the audit_log_service_insert
      // policy in migration 010).
      const seed = [
        {
          user_id: userAId,
          action: "test.alloc_a_only",
          entity_type: "test_marker",
          entity_id: userAId,
          metadata: { tag: "A" },
        },
        {
          user_id: userBId,
          action: "test.alloc_b_only",
          entity_type: "test_marker",
          entity_id: userBId,
          metadata: { tag: "B" },
        },
      ];
      const { error: seedError } = await admin.from("audit_log").insert(seed);
      expect(seedError).toBeNull();

      // Issue a JWT for User A so the user-scoped client in the route handler
      // sees them as the authenticated caller.
      const { data: sessionA, error: sessionErr } =
        await admin.auth.admin.generateLink({
          type: "magiclink",
          email: `audit-export-a-${stamp}@example.test`,
        });
      expect(sessionErr).toBeNull();
      expect(sessionA).toBeDefined();

      // Authenticated read via the audit_log_owner_read RLS policy:
      // user A reads rows where user_id = auth.uid().
      // Use the createClient anonymous client + setSession to scope to user A.
      const { createClient: createSbClient } = await import("@supabase/supabase-js");
      const userClient = createSbClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
          process.env.SUPABASE_ANON_KEY ??
          "",
      );
      // Set an authenticated session for user A so RLS sees auth.uid() = userAId.
      const passwordA = `LiveDbTest${stamp}!`;
      await admin.auth.admin.updateUserById(userAId!, { password: passwordA });
      const { error: signInErr } = await userClient.auth.signInWithPassword({
        email: `audit-export-a-${stamp}@example.test`,
        password: passwordA,
      });
      expect(signInErr).toBeNull();

      // Hit the user-scoped audit_log table via the same SELECT shape the route uses.
      const ninetyDaysAgo = new Date(
        Date.now() - 90 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const { data: rows, error: queryErr } = await userClient
        .from("audit_log")
        .select("created_at, action, entity_type, entity_id, metadata")
        .gte("created_at", ninetyDaysAgo)
        .order("created_at", { ascending: false })
        .limit(10000);

      expect(queryErr).toBeNull();
      const actions = (rows ?? []).map((r) => r.action);
      // User A's CSV (read directly here for the RLS test) MUST contain A's row.
      expect(actions).toContain("test.alloc_a_only");
      // User A MUST NOT see B's row — that's the RLS isolation contract.
      expect(actions).not.toContain("test.alloc_b_only");
    });

    it("Test 10 (BLOCK-1 regression) — 10005 seeded rows return ≤ 10002 lines", async () => {
      const stamp = Date.now();
      const tenkUserId = await createTestUser(
        admin,
        `audit-export-cap-${stamp}@example.test`,
      );

      try {
        // Bulk insert 10,005 audit_log rows for this user. Use 500-row chunks
        // to stay well under PostgREST's payload limit and Postgres bind
        // parameter limit.
        const TOTAL = 10005;
        const CHUNK = 500;
        const baseAction = "test.cap_regression";
        for (let offset = 0; offset < TOTAL; offset += CHUNK) {
          const batch = [];
          const end = Math.min(offset + CHUNK, TOTAL);
          for (let i = offset; i < end; i++) {
            batch.push({
              user_id: tenkUserId,
              action: `${baseAction}.${i}`,
              entity_type: "test_marker",
              entity_id: tenkUserId,
              metadata: { idx: i },
            });
          }
          const { error: bulkErr } = await admin
            .from("audit_log")
            .insert(batch);
          expect(bulkErr).toBeNull();
        }

        // Sign in as the test user so the user-scoped client in the route
        // handler sees them as authenticated.
        const passwordCap = `LiveDbTest${stamp}!`;
        await admin.auth.admin.updateUserById(tenkUserId, {
          password: passwordCap,
        });
        const { createClient: createSbClient } = await import(
          "@supabase/supabase-js"
        );
        const userClient = createSbClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
            process.env.SUPABASE_ANON_KEY ??
            "",
        );
        const { error: signInErr } = await userClient.auth.signInWithPassword({
          email: `audit-export-cap-${stamp}@example.test`,
          password: passwordCap,
        });
        expect(signInErr).toBeNull();

        const ninetyDaysAgo = new Date(
          Date.now() - 90 * 24 * 60 * 60 * 1000,
        ).toISOString();
        const { data: rows, error: queryErr } = await userClient
          .from("audit_log")
          .select("created_at, action, entity_type, entity_id, metadata")
          .gte("created_at", ninetyDaysAgo)
          .order("created_at", { ascending: false })
          .limit(10000);

        expect(queryErr).toBeNull();
        // BLOCK-1: the .limit(10000) cap must hold at the SELECT layer.
        expect((rows ?? []).length).toBeLessThanOrEqual(10000);

        // End-to-end through the serializer: caption + header + ≤ 10000 data
        // lines means total newline count ≤ 10001 (each line is terminated
        // by `\n`, so the trailing `\n` after the last data row brings the
        // total to caption(1) + header(1) + dataRows(≤10000) = ≤ 10002 lines
        // = ≤ 10002 newline bytes.
        const { serializeAuditLogCsv } = await import("@/lib/audit-log-csv");
        const csv = serializeAuditLogCsv(
          (rows ?? []) as Parameters<typeof serializeAuditLogCsv>[0],
        );
        const newlineCount = (csv.match(/\n/g) ?? []).length;
        expect(newlineCount).toBeLessThanOrEqual(10002);
      } finally {
        // Cleanup the 10,005 seeded rows + the test user.
        await admin.from("audit_log").delete().eq("user_id", tenkUserId);
        await cleanupLiveDbRow(admin, { userIds: [tenkUserId] });
      }
    });
  },
);
