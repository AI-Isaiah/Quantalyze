import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { createPostgrestPages } from "@/test/helpers/postgrest-pages";

/**
 * audit-2026-05-07 C-0041 — defense-in-depth CSRF guard on a GET that
 * exposes allocator PII (display_name, email, company). Sibling
 * /api/admin/match/{decisions,kill-switch,send-intro,recompute} POST/DELETE
 * handlers all run assertSameOrigin. The GET here was the outlier: a
 * stolen-session or token-replay probe from an off-origin context could
 * read the entire allocator roster. The check now runs BEFORE auth so a
 * cross-origin probe doesn't even reach the admin-gate (also avoids the
 * timing oracle of "auth gate slow vs CSRF gate fast").
 */

vi.mock("server-only", () => ({}));

const userState = vi.hoisted<{ current: { id: string } | null }>(() => ({
  current: null,
}));
const adminFlag = vi.hoisted(() => ({ isAdmin: false }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: userState.current },
        error: null,
      }),
    },
  }),
}));

vi.mock("@/lib/admin", () => ({
  isAdminUser: async () => adminFlag.isAdmin,
}));

// Phase 277: the route pages its reads, so the admin client is the cap-honouring PostgREST double
// (`createPostgrestPages`), which answers at most `maxRows` per response like the real server.
// The default answers every table empty; a test installs its own seeds through `adminHolder`.
const adminHolder = vi.hoisted(() => ({ client: null as unknown }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => adminHolder.client,
}));

function makeReq(headers: Record<string, string>): NextRequest {
  return new NextRequest("http://localhost:3000/api/admin/match/allocators", {
    method: "GET",
    headers,
  });
}

describe("GET /api/admin/match/allocators — C-0041 same-origin guard", () => {
  beforeEach(() => {
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    adminHolder.client = createPostgrestPages({ tables: {} }).client;
    vi.resetModules();
  });

  it("rejects requests missing Origin and Referer with 403 (pre-fix: leaked PII)", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeReq({}));
    // Pre-fix: handler ran auth + returned the allocator list to anyone
    // whose session cookie was replayed. Post-fix: CSRF gate runs first
    // and rejects on missing Origin/Referer.
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/Origin|Referer/i);
  });

  it("rejects requests with an off-origin Origin header with 403", async () => {
    const { GET } = await import("./route");
    const res = await GET(
      makeReq({ origin: "https://evil.example.com" }),
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/not allowed/i);
  });

  it("passes the CSRF gate when the Origin matches the allowlist (sanity)", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeReq({ origin: "http://localhost:3000" }));
    // After the CSRF gate passes, the handler runs auth + DB. The mocked
    // admin returns an empty profile set → 200 with `allocators: []`.
    expect(res.status).toBe(200);
    // Block D / P1947: the success body carries allocator PII (display_name,
    // email, company) + per-allocator triage metadata — must be private,
    // no-store so a shared cache cannot leak it cross-admin/cross-tenant.
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body).toEqual({ allocators: [] });
  });
});

/**
 * M-0273 (testgap API2) — triage scoring + schema-error coverage.
 *
 * The triage score (needs_attention +100, is_stale +50, zero_decisions +25,
 * filter_relaxed +30) and the score-tie tiebreaker by computed_at determine
 * the ordering of the founder's daily admin-queue worklist. The scoring lives
 * 100% inside the route handler, so a subtle change (e.g. flipping the 14-day
 * threshold) would silently re-order the queue with no test failing. These
 * tests pin each rank rule + the empty short-circuit + the PGRST205 503 hint.
 *
 * Uses vi.resetModules() + vi.doMock so each test installs an admin client
 * that returns exactly the profiles / batches / decisions rows it needs.
 */
type AdminFixture = {
  profiles?:
    | { data: Array<Record<string, unknown>> | null; error: { code?: string; message?: string } | null }
    | undefined;
  batches?: Array<Record<string, unknown>>;
  prefs?: Array<Record<string, unknown>>;
  intros?: Array<Record<string, unknown>>;
};

describe("GET /api/admin/match/allocators — M-0273 triage scoring", () => {
  beforeEach(() => {
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    vi.resetModules();
  });

  /**
   * Install an admin client whose per-table responses match the fixture. The client is the
   * cap-honouring double, so these arms also run through the paged reads the route now issues.
   */
  function mockAdminClient(fx: AdminFixture): void {
    const profileError = fx.profiles?.error ?? null;
    const pages = createPostgrestPages({
      tables: {
        profiles: {
          rows: fx.profiles?.data ?? [],
          error: () => profileError,
        },
        match_batches: { rows: fx.batches ?? [] },
        allocator_preferences: { rows: fx.prefs ?? [] },
        // The route filters `decision = sent_as_intro`, which the double applies to plain columns.
        match_decisions: {
          rows: (fx.intros ?? []).map((row) => ({ decision: "sent_as_intro", ...row })),
        },
      },
    });
    adminHolder.client = pages.client;
  }

  function okReq(): NextRequest {
    return makeReq({ origin: "http://localhost:3000" });
  }

  const ALLOC_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const ALLOC_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  function profile(id: string): Record<string, unknown> {
    return {
      id,
      display_name: `Alloc ${id.slice(0, 4)}`,
      company: "Co",
      email: `${id.slice(0, 4)}@x.test`,
      role: "allocator",
      preferences_updated_at: null,
    };
  }

  it("short-circuits to { allocators: [] } when no allocator profiles exist", async () => {
    mockAdminClient({ profiles: { data: [], error: null } });
    const { GET } = await import("./route");
    const res = await GET(okReq());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ allocators: [] });
  });

  it("sets needs_attention=true (score>=100) when candidate_count>0 AND no intro in >14 days", async () => {
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    mockAdminClient({
      profiles: { data: [profile(ALLOC_A)], error: null },
      // fresh batch (not stale): computed just now, has candidates.
      batches: [
        {
          id: "batch-1",
          allocator_id: ALLOC_A,
          computed_at: new Date().toISOString(),
          mode: "auto",
          candidate_count: 3,
          filter_relaxed: false,
        },
      ],
      intros: [{ allocator_id: ALLOC_A, created_at: old }],
    });
    const { GET } = await import("./route");
    const res = await GET(okReq());
    const body = await res.json();
    const a = body.allocators[0];
    expect(a.needs_attention).toBe(true);
    expect(a.triage_score).toBeGreaterThanOrEqual(100);
    expect(a.is_stale).toBe(false);
    expect(a.zero_decisions).toBe(false);
  });

  it("adds +50 when the latest batch is stale (>48h since recompute)", async () => {
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    const staleBatchAt = new Date(Date.now() - 72 * 3_600_000).toISOString();
    mockAdminClient({
      profiles: { data: [profile(ALLOC_A)], error: null },
      batches: [
        {
          id: "batch-1",
          allocator_id: ALLOC_A,
          computed_at: staleBatchAt,
          mode: "auto",
          candidate_count: 3,
          filter_relaxed: false,
        },
      ],
      intros: [{ allocator_id: ALLOC_A, created_at: old }],
    });
    const { GET } = await import("./route");
    const res = await GET(okReq());
    const a = (await res.json()).allocators[0];
    expect(a.is_stale).toBe(true);
    // needs_attention (100) + is_stale (50) = 150.
    expect(a.triage_score).toBe(150);
  });

  it("adds +30 when the latest batch has filter_relaxed=true", async () => {
    const recent = new Date(Date.now() - 5 * 86_400_000).toISOString();
    mockAdminClient({
      profiles: { data: [profile(ALLOC_A)], error: null },
      batches: [
        {
          id: "batch-1",
          allocator_id: ALLOC_A,
          computed_at: new Date().toISOString(),
          mode: "auto",
          candidate_count: 3,
          filter_relaxed: true,
        },
      ],
      // recent intro (<14d) so needs_attention stays false → isolate the +30.
      intros: [{ allocator_id: ALLOC_A, created_at: recent }],
    });
    const { GET } = await import("./route");
    const res = await GET(okReq());
    const a = (await res.json()).allocators[0];
    expect(a.needs_attention).toBe(false);
    expect(a.is_stale).toBe(false);
    expect(a.zero_decisions).toBe(false);
    // filter_relaxed (+30) only.
    expect(a.triage_score).toBe(30);
  });

  it("scores zero_decisions (+25) when an allocator has never received an intro", async () => {
    mockAdminClient({
      profiles: { data: [profile(ALLOC_A)], error: null },
      // no batch → needs_attention false (batch===undefined); no intro → zero_decisions.
      batches: [],
      intros: [],
    });
    const { GET } = await import("./route");
    const res = await GET(okReq());
    const a = (await res.json()).allocators[0];
    expect(a.zero_decisions).toBe(true);
    expect(a.days_since_last_intro).toBeNull();
    expect(a.triage_score).toBe(25);
  });

  it("breaks a triage_score tie by computed_at descending (more-recent batch first)", async () => {
    // Both allocators score identically (is_stale +50 + zero_decisions +25
    // = 75; candidate_count 0 → needs_attention false). The tiebreaker must
    // rank the allocator with the more-recent batch first. Both batches are
    // >48h old so both are stale; only the computed_at recency differs.
    const older = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const newer = new Date(Date.now() - 3 * 86_400_000).toISOString();
    mockAdminClient({
      profiles: { data: [profile(ALLOC_A), profile(ALLOC_B)], error: null },
      batches: [
        {
          id: "batch-a",
          allocator_id: ALLOC_A,
          computed_at: older,
          mode: "auto",
          candidate_count: 0,
          filter_relaxed: false,
        },
        {
          id: "batch-b",
          allocator_id: ALLOC_B,
          computed_at: newer,
          mode: "auto",
          candidate_count: 0,
          filter_relaxed: false,
        },
      ],
      intros: [],
    });
    const { GET } = await import("./route");
    const res = await GET(okReq());
    const allocators = (await res.json()).allocators as Array<{
      id: string;
      triage_score: number;
    }>;
    // Same score (both stale+zero_decisions) → tiebreaker by recency.
    expect(allocators[0].triage_score).toBe(allocators[1].triage_score);
    expect(allocators[0].id).toBe(ALLOC_B); // newer computed_at ranks first
    expect(allocators[1].id).toBe(ALLOC_A);
  });

  it("returns 503 with the migration-011 hint when the profiles select returns PGRST205", async () => {
    mockAdminClient({
      profiles: {
        data: null,
        error: { code: "PGRST205", message: "schema cache miss" },
      },
    });
    const { GET } = await import("./route");
    const res = await GET(okReq());
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toMatch(/migration 011/i);
  });
});

/**
 * Phase 277 (DEBT-04) — the roster past PostgREST's 1000-row cap.
 *
 * PostgREST answers HTTP 200 with `error: null` and at most `max_rows` rows whatever the client
 * asked for. Before this phase the route read every allocator and every retained batch, preference
 * and intro with one unbounded select each, so past 1000 allocators the roster silently lost
 * allocators, and past ~143 allocators (7 retained batches each) the batch read silently lost the
 * NEWEST batches of the allocators it dropped. The client here is the cap-honouring double, so
 * these arms are RED against the unbounded reads.
 */
// 1500 allocators x 7 batches (and 18000 intros in one arm) are filtered through the double in
// memory: well under a second alone, but past the 5 s default when the whole suite loads the CPU.
describe("GET /api/admin/match/allocators — Phase 277 past the 1000-row cap", { timeout: 60_000 }, () => {
  const ALLOCATORS = 1500;
  const BATCHES_EACH = 7;
  const SELECT_BATCHES = "id, allocator_id, computed_at, mode, candidate_count, filter_relaxed";
  const DAY_MS = 86_400_000;

  const idOf = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

  beforeEach(() => {
    userState.current = { id: "admin-1" };
    adminFlag.isAdmin = true;
    vi.resetModules();
  });

  function seedLarge(
    extra: {
      batchError?: { call: number; error: unknown };
      prefsError?: { call: number; error: unknown };
      introsError?: { call: number; error: unknown };
      introsPerAllocator?: number;
    } = {},
  ) {
    const now = Date.now();
    const profiles = Array.from({ length: ALLOCATORS }, (_, i) => ({
      id: idOf(i),
      display_name: `A${i}`,
      company: "Co",
      email: `a${i}@x.test`,
      role: i % 2 === 0 ? "allocator" : "both",
      preferences_updated_at: null,
    }));
    // Seed oldest-batch-first so the NEWEST batch of the last allocator is the last seeded row
    // (the 10,500th). An unpaged read that keeps the first 1000 rows by recency drops allocators.
    const batches: Array<Record<string, unknown>> = [];
    for (let j = BATCHES_EACH - 1; j >= 0; j -= 1) {
      for (let i = 0; i < ALLOCATORS; i += 1) {
        batches.push({
          id: `batch-${i}-${j}`,
          allocator_id: idOf(i),
          // j = 0 is the newest. Allocators differ by minutes so recency alone never ties.
          computed_at: new Date(now - j * DAY_MS - i * 60_000).toISOString(),
          mode: "auto",
          candidate_count: 1,
          filter_relaxed: false,
        });
      }
    }
    const prefs = profiles.map((p, i) => ({
      user_id: p.id,
      mandate_archetype: `arch-${i}`,
      founder_notes: i % 3 === 0 ? "note" : null,
    }));
    const introsEach = extra.introsPerAllocator ?? 1;
    const intros: Array<Record<string, unknown>> = [];
    for (let k = 0; k < introsEach; k += 1) {
      for (let i = 0; i < ALLOCATORS; i += 1) {
        intros.push({
          id: `intro-${i}-${k}`,
          decision: "sent_as_intro",
          allocator_id: idOf(i),
          // k = 0 is the newest intro: (i % 20) whole days plus an hour, so floor() is i % 20.
          created_at: new Date(now - (i % 20) * DAY_MS - 3_600_000 - k * 30 * DAY_MS).toISOString(),
        });
      }
    }
    const pages = createPostgrestPages({
      maxRows: 1000,
      tables: {
        profiles: { rows: profiles },
        match_batches: {
          rows: batches,
          ...(extra.batchError ? { errorOnCall: extra.batchError } : {}),
        },
        allocator_preferences: {
          rows: prefs,
          ...(extra.prefsError ? { errorOnCall: extra.prefsError } : {}),
        },
        match_decisions: {
          rows: intros,
          ...(extra.introsError ? { errorOnCall: extra.introsError } : {}),
        },
      },
    });
    adminHolder.client = pages.client;
    return pages;
  }

  type RosterRow = {
    id: string;
    mandate_archetype: string | null;
    has_founder_notes: boolean;
    days_since_last_intro: number | null;
    latest_batch: { id: string; computed_at: string } | null;
  };

  async function getRoster(): Promise<{
    status: number;
    body: { allocators: RosterRow[]; error?: string };
  }> {
    const { GET } = await import("./route");
    const res = await GET(makeReq({ origin: "http://localhost:3000" }));
    return { status: res.status, body: await res.json() };
  }

  it("lists all 1500 allocators, each with its true latest batch, preferences and latest intro", async () => {
    seedLarge();
    const { status, body } = await getRoster();
    expect(status).toBe(200);
    expect(body.allocators).toHaveLength(ALLOCATORS);
    const byId = new Map(body.allocators.map((a) => [a.id, a]));
    expect(byId.size).toBe(ALLOCATORS);
    for (let i = 0; i < ALLOCATORS; i += 1) {
      const a = byId.get(idOf(i));
      expect(a, `allocator ${i} is on the roster`).toBeDefined();
      // The newest of the 7 retained batches, never an older one and never none.
      expect(a?.latest_batch?.id).toBe(`batch-${i}-0`);
      expect(a?.mandate_archetype).toBe(`arch-${i}`);
      expect(a?.has_founder_notes).toBe(i % 3 === 0);
      expect(a?.days_since_last_intro).toBe(i % 20);
    }
  });

  it("reads each dependent table in chunks of at most 100 allocator ids, covering every allocator, and pages inside a chunk", async () => {
    // 12 intros each: one 100-id chunk holds 1200 intro rows, past the 1000-row cap on its own.
    const pages = seedLarge({ introsPerAllocator: 12 });
    const { status, body } = await getRoster();
    expect(status).toBe(200);
    expect(body.allocators).toHaveLength(ALLOCATORS);

    for (const [table, column] of [
      ["match_batches", "allocator_id"],
      ["allocator_preferences", "user_id"],
      ["match_decisions", "allocator_id"],
    ] as const) {
      const calls = pages.calls.filter((c) => c.table === table);
      const seen = new Set<string>();
      for (const call of calls) {
        const inFilters = call.filters.filter(([op, col]) => op === "in" && col === column);
        expect(inFilters, `${table}: one ${column} in-filter per page`).toHaveLength(1);
        const ids = inFilters[0][2] as string[];
        expect(ids.length).toBeLessThanOrEqual(100);
        for (const id of ids) seen.add(id);
      }
      expect(seen.size, `${table}: every allocator id is read`).toBe(ALLOCATORS);
    }

    // A 100-id chunk holds 1200 intro rows, which the server cuts at 1000: a second page was
    // needed, and the offset advanced by the rows actually returned.
    const decisionPages = pages.calls.filter((c) => c.table === "match_decisions");
    expect(decisionPages.some((c) => c.range !== null && c.range[0] === 1000)).toBe(true);
    // The latest intro per allocator is still the newest one (k = 0), not an older page-2 row.
    const byId = new Map(body.allocators.map((a) => [a.id, a]));
    expect(byId.get(idOf(7))?.days_since_last_intro).toBe(7);
  });

  it("keeps each select string, the existing filters and the recency order on every page", async () => {
    const pages = seedLarge();
    await getRoster();

    const profileCalls = pages.calls.filter((c) => c.table === "profiles");
    expect(profileCalls.length).toBeGreaterThan(1);
    for (const call of profileCalls) {
      expect(call.select).toBe("id, display_name, company, email, role, preferences_updated_at");
      expect(call.filters).toContainEqual(["in", "role", ["allocator", "both"]]);
      expect(call.order).toEqual([["id", true]]);
    }
    const batchCalls = pages.calls.filter((c) => c.table === "match_batches");
    expect(batchCalls.length).toBeGreaterThan(1);
    for (const call of batchCalls) {
      expect(call.select).toBe(SELECT_BATCHES);
      expect(call.order).toEqual([
        ["computed_at", false],
        ["id", false],
      ]);
    }
    const decisionCalls = pages.calls.filter((c) => c.table === "match_decisions");
    expect(decisionCalls.length).toBeGreaterThan(1);
    for (const call of decisionCalls) {
      expect(call.select).toBe("allocator_id, created_at");
      expect(call.filters).toContainEqual(["eq", "decision", "sent_as_intro"]);
      expect(call.order).toEqual([
        ["created_at", false],
        ["id", false],
      ]);
    }
    const prefCalls = pages.calls.filter((c) => c.table === "allocator_preferences");
    expect(prefCalls.length).toBeGreaterThan(1);
    for (const call of prefCalls) {
      expect(call.select).toBe("user_id, mandate_archetype, founder_notes");
    }
  });

  it("answers 503 with the migration hint when a match_batches page fails with PGRST205", async () => {
    seedLarge({
      batchError: { call: 2, error: { code: "PGRST205", message: "schema cache miss" } },
    });
    const { status, body } = await getRoster();
    expect(status).toBe(503);
    expect(body.error).toMatch(/migration 011/i);
  });

  it("answers 500 'Failed to load match data' when a later match_batches page fails, never a partial roster", async () => {
    // Call 1 is the first chunk's first page; call 2 is its terminating page.
    seedLarge({ batchError: { call: 2, error: { code: "57014", message: "statement timeout" } } });
    const { status, body } = await getRoster();
    expect(status).toBe(500);
    expect(body.error).toBe("Failed to load match data");
  });

  it.each([
    ["allocator_preferences", "prefsError"],
    ["match_decisions", "introsError"],
  ] as const)(
    "answers 500 'Failed to load match data', not a 200 with null fields, when a %s page fails (no raw DB text in the body)",
    async (_table, key) => {
      seedLarge({
        [key]: { call: 1, error: { code: "57014", message: "statement timeout SECRET-DB-TEXT" } },
      });
      const { status, body } = await getRoster();
      expect(status).toBe(500);
      expect(body.error).toBe("Failed to load match data");
      expect(JSON.stringify(body)).not.toContain("SECRET-DB-TEXT");
    },
  );

  it("answers 500 'Failed to load allocators' when a profiles page fails with a non-schema error", async () => {
    adminHolder.client = createPostgrestPages({
      tables: {
        profiles: { rows: [], error: () => ({ code: "57014", message: "statement timeout" }) },
      },
    }).client;
    const { status, body } = await getRoster();
    expect(status).toBe(500);
    expect(body.error).toBe("Failed to load allocators");
  });
});
