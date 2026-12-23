/**
 * Phase 305: GET /api/strategies/[id]/sync-status. The analytics row is read on the
 * service-role client, so the ownership read is the only thing that keeps one user's
 * error text from another. The doubles below evaluate the filters the route applied
 * against seeded rows, so a dropped filter changes the ANSWER, as it would in Postgres.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const OWNER = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const MINE = "11111111-1111-4111-8111-111111111111";
const THEIRS = "22222222-2222-4222-8222-222222222222";
const MISSING = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;
type DbError = { code: string; message: string };

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  tables: {} as Record<string, Record<string, unknown>[]>,
  errors: {} as Record<string, { code: string; message: string } | undefined>,
  reads: [] as Array<{ client: string; table: string; columns: string; filters: [string, unknown][] }>,
  limitKeys: [] as string[],
  limit: { success: true } as Record<string, unknown>,
  capture: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: state.capture }));

/** Answers the seeded row that matches every filter, with the selected columns AND an extra one. */
function client(name: string) {
  return {
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: (table: string) => ({
      select: (columns: string) => {
        const read = { client: name, table, columns, filters: [] as [string, unknown][] };
        state.reads.push(read);
        const chain = {
          eq: (col: string, val: unknown) => {
            read.filters.push([col, val]);
            return chain;
          },
          maybeSingle: async () => {
            const error = state.errors[`${name}:${table}`];
            if (error) return { data: null, error };
            const row = state.tables[table].find((r) => read.filters.every(([c, v]) => r[c] === v));
            return { data: row ?? null, error: null };
          },
        };
        return chain;
      },
    }),
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client("user") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client("admin") }));
vi.mock("@/lib/ratelimit", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/ratelimit")>()),
  checkLimit: async (_limiter: unknown, key: string) => {
    state.limitKeys.push(key);
    return state.limit;
  },
}));

import { GET } from "./route";

const analytics = (strategy_id: string, over: Row = {}): Row => ({
  strategy_id,
  computation_status: "failed",
  computation_error: `reason for ${strategy_id}`,
  computed_at: "2026-08-04T11:39:35.342759+00:00",
  computation_error_job_id: "6f1c2d3e-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
  computation_error_source: "must not leave the server",
  ...over,
});

async function get(id: string) {
  const res = await GET(new NextRequest(`http://localhost/api/strategies/${id}/sync-status`), {
    params: Promise.resolve({ id }),
  });
  return {
    status: res.status,
    text: await res.text(),
    cache: res.headers.get("Cache-Control"),
    retryAfter: res.headers.get("Retry-After"),
  };
}

const DB_ERROR: DbError = { code: "57014", message: "raw database text" };

beforeEach(() => {
  state.user = { id: OWNER };
  state.tables = {
    // Theirs is PUBLISHED: RLS would let the caller read it, so user_id must be in the query.
    strategies: [
      { id: MINE, user_id: OWNER, status: "draft" },
      { id: THEIRS, user_id: OTHER, status: "published" },
    ],
    strategy_analytics: [analytics(MINE), analytics(THEIRS)],
  };
  state.errors = {};
  state.reads = [];
  state.limitKeys = [];
  state.limit = { success: true };
  state.capture.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/strategies/[id]/sync-status", () => {
  it("answers the owner exactly the four fields, and nothing else", async () => {
    const res = await get(MINE);
    expect(res.status).toBe(200);
    expect(res.cache).toBe("private, no-store");
    expect(JSON.parse(res.text)).toEqual({
      row: {
        computation_status: "failed",
        computation_error: `reason for ${MINE}`,
        computed_at: "2026-08-04T11:39:35.342759+00:00",
        computation_error_job_id: "6f1c2d3e-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
      },
    });
  });

  it("checks ownership on the user's client by id AND user_id, then reads the four columns on the service-role client", async () => {
    await get(MINE);
    expect(state.reads).toEqual([
      { client: "user", table: "strategies", columns: "id", filters: [["id", MINE], ["user_id", OWNER]] },
      {
        client: "admin",
        table: "strategy_analytics",
        columns: "computation_status, computation_error, computed_at, computation_error_job_id",
        filters: [["strategy_id", MINE]],
      },
    ]);
  });

  it("answers another user's strategy and a missing one with the identical 404, without reading analytics", async () => {
    const theirs = await get(THEIRS);
    const missing = await get(MISSING);
    expect(theirs.status).toBe(404);
    expect(theirs).toEqual(missing);
    expect(theirs.cache).toBe("private, no-store");
    expect(state.reads.filter((r) => r.client === "admin")).toEqual([]);
  });

  it("no analytics row yet is a 200 with a null row", async () => {
    state.tables.strategy_analytics = [];
    const res = await get(MINE);
    expect([res.status, JSON.parse(res.text)]).toEqual([200, { row: null }]);
  });

  it.each([
    ["ownership", "user:strategies"],
    ["status", "admin:strategy_analytics"],
  ])("a failed %s read is a 500 with no database text, never a 404 or a null row", async (stage, key) => {
    state.errors[key] = DB_ERROR;
    const res = await get(MINE);
    expect([res.status, res.text]).toEqual([500, JSON.stringify({ error: "Lookup failed" })]);
    expect(res.cache).toBe("private, no-store");
    expect(state.capture.mock.calls).toEqual([
      [expect.any(Error), { tags: { route: "api/strategies/sync-status", stage, code: "57014" } }],
    ]);
  });

  it("signed out is a 401 with no read", async () => {
    state.user = null;
    const res = await get(MINE);
    expect(res.status).toBe(401);
    expect(res.cache).toBe("private, no-store");
    expect(state.reads).toEqual([]);
  });

  it("a malformed id is a 400 before the limiter and any read", async () => {
    const res = await get("not-a-uuid");
    expect(res.status).toBe(400);
    expect(res.cache).toBe("private, no-store");
    expect(state.limitKeys).toEqual([]);
    expect(state.reads).toEqual([]);
  });

  it("is limited per user and strategy, in a bucket apart from sync-progress", async () => {
    state.limit = { success: false, retryAfter: 42 };
    const res = await get(MINE);
    expect([res.status, res.retryAfter, res.cache]).toEqual([429, "42", "private, no-store"]);
    expect(state.limitKeys).toEqual([`sync-status:${OWNER}:${MINE}`]);
    expect(state.reads).toEqual([]);
  });

  it("a broken limiter store does not stop the owner's read, which would end a running sync as failed", async () => {
    state.limit = { success: false, retryAfter: 60, reason: "ratelimit_misconfigured" };
    const res = await get(MINE);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).row.computation_status).toBe("failed");
  });
});
