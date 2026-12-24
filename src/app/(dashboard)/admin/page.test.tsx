/**
 * SFH-170-03 — a failed admin queue read must not render as an empty queue.
 *
 * Before the fix, `pendingStrategies.data ?? []` turned any PostgREST failure
 * (embed drift, a renamed FK, a timeout) into `[]`, and the Strategy Review tab
 * read "All caught up. No strategies pending review." while strategies sat in
 * `pending_review`. The page now reads each query's `error`, logs it with the
 * query name, and throws so `./error.tsx` renders the load-error state.
 *
 * Phase 277 (DEBT-04) — each queue also renders EVERY pending row. PostgREST answers HTTP 200 with
 * `error: null` and at most `max_rows` rows, so an unbounded read cut a long queue silently. The
 * admin client here is the cap-honouring double (`createPostgrestPages`), so the queue tests below
 * are RED against the unbounded reads.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { createPostgrestPages, type PostgrestCall } from "@/test/helpers/postgrest-pages";

type Seeds = {
  strategies: Array<Record<string, unknown>>;
  profiles: Array<Record<string, unknown>>;
  contact_requests: Array<Record<string, unknown>>;
  api_keys?: Array<Record<string, unknown>>;
};

const state = vi.hoisted(() => ({
  failing: null as string | null,
  failingOnCall: null as { table: string; call: number } | null,
  seeds: { strategies: [], profiles: [], contact_requests: [] } as unknown as Seeds,
  client: null as unknown,
  tabs: null as null | {
    introRequests: Array<Record<string, unknown>>;
    pendingStrategies: Array<Record<string, unknown>>;
    pendingAllocators: Array<Record<string, unknown>>;
    pendingManagers: Array<Record<string, unknown>>;
  },
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`unexpected redirect to ${to}`);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "admin-1" } }, error: null }),
    },
  })),
}));

// The tab shell is a client component with its own suite; this file only
// needs the page's own heading and the props it hands the shell, so the shell
// renders as an inert stub that records them.
vi.mock("@/components/admin/AdminTabs", () => ({
  AdminTabs: (props: NonNullable<typeof state.tabs>) => {
    state.tabs = props;
    return null;
  },
}));

vi.mock("@/lib/admin", () => ({
  isAdminUser: vi.fn(async () => true),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => state.client,
}));

import AdminPage from "./page";
import { isAdminUser } from "@/lib/admin";
import { redirect } from "next/navigation";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

const MAX_ROWS = 1000;
const PENDING = 1500;
const MINUTE = 60_000;

/** Build the double. A table named in `failing` answers a PostgREST error on every read. */
function installClient(seeds: Seeds): { calls: PostgrestCall[] } {
  state.seeds = seeds;
  const failingError = { code: "PGRST200", message: "embed not found" };
  const pages = createPostgrestPages({
    maxRows: MAX_ROWS,
    tables: {
      contact_requests: {
        rows: () => state.seeds.contact_requests,
        error: () => (state.failing === "contact_requests" ? failingError : null),
      },
      strategies: {
        rows: () => state.seeds.strategies,
        error: () => (state.failing === "strategies" ? failingError : null),
        ...(state.failingOnCall?.table === "strategies"
          ? { errorOnCall: { call: state.failingOnCall.call, error: failingError } }
          : {}),
      },
      profiles: {
        rows: () => state.seeds.profiles,
        error: () => (state.failing === "profiles" ? failingError : null),
      },
      api_keys: {
        rows: () => state.seeds.api_keys ?? [],
        error: () => (state.failing === "api_keys" ? failingError : null),
      },
    },
  });
  state.client = pages.client;
  return pages;
}

const idOf = (prefix: string, i: number): string =>
  `${prefix}-0000-4000-8000-${String(i).padStart(12, "0")}`;

/** Newest first means the HIGHEST index is the newest row. */
const createdAt = (i: number): string => new Date(Date.UTC(2026, 0, 1) + i * MINUTE).toISOString();

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  state.failing = null;
  state.failingOnCall = null;
  state.tabs = null;
  installClient({ strategies: [], profiles: [], contact_requests: [] });
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe("AdminPage queue reads", () => {
  it("throws, and logs the query name, when the pending-strategies query fails", async () => {
    state.failing = "strategies";
    await expect(AdminPage()).rejects.toThrow(/pendingStrategies query failed/);
    expect(errorSpy).toHaveBeenCalledWith(
      "[admin] pendingStrategies query failed",
      { code: "PGRST200", message: "embed not found" },
    );
  });

  it("throws when a sibling query (contact_requests) fails", async () => {
    state.failing = "contact_requests";
    await expect(AdminPage()).rejects.toThrow(/introRequests query failed/);
  });

  it("keeps the queue when the account look-up fails, and marks the check as missing (D-54)", async () => {
    state.failing = "api_keys";
    state.seeds.strategies = [
      { id: "s1", user_id: "me", status: "pending_review", created_at: createdAt(1), api_key_id: "k1", strategy_keys: [] },
      { id: "s2", user_id: "me", status: "pending_review", source: "csv", created_at: createdAt(0), api_key_id: null, strategy_keys: [] },
    ];
    render(await AdminPage());
    const rows = state.tabs!.pendingStrategies;
    expect(rows.map((r) => [r.id, r.account_note])).toEqual([["s1", null], ["s2", undefined]]);
    expect(errorSpy).toHaveBeenCalledWith("[admin] accountKeys query failed:", expect.anything());
  });

  it("notes another user of the same account, and hands no key id to the client (D-54)", async () => {
    const key = (id: string, user_id: string, extra = {}) => ({
      id, user_id, exchange: "okx", venue_account_id: "1", venue_server: null, account_shared_with_api_key_id: null,
      deleted_at: null, profiles: { display_name: `Name ${user_id}`, email: `${user_id}@example.test` }, ...extra,
    });
    const pages = installClient({
      strategies: [
        { id: "s1", user_id: "me", status: "pending_review", created_at: createdAt(2), api_key_id: "k1", strategy_keys: [] },
        { id: "s2", user_id: "me", status: "pending_review", created_at: createdAt(1), api_key_id: null, strategy_keys: [{ api_key_id: "k1" }] },
        { id: "s3", user_id: "me", status: "pending_review", source: "csv", created_at: createdAt(0), api_key_id: null, strategy_keys: [] },
        { id: "s4", user_id: "me", status: "pending_review", source: "wizard", created_at: createdAt(-1), api_key_id: null, strategy_keys: [] },
      ],
      profiles: [],
      contact_requests: [],
      api_keys: [key("k1", "me"), key("k2", "other"), key("k3", "gone", { deleted_at: createdAt(0) })],
    });
    render(await AdminPage());
    // The double answers whole rows, so the columns the note needs are pinned here.
    const selected = (table: string) => pages.calls.find((c) => c.table === table)?.select ?? "";
    expect(selected("strategies")).toMatch(/api_key_id, strategy_keys\(api_key_id\)/);
    for (const column of ["venue_account_id", "venue_server", "account_shared_with_api_key_id", "deleted_at"]) {
      expect(selected("api_keys")).toContain(column);
    }
    const rows = state.tabs!.pendingStrategies;
    const others = ["Name other"];
    expect(rows.map((r) => r.account_note)).toEqual([
      { others, unknown: false },
      { others, unknown: false },
      undefined,
      { others: [], unknown: true },
    ]);
    // No key id, account number, other user's id or e-mail.
    expect(JSON.stringify(rows)).not.toMatch(/k1|k2|venue|"other"|example\.test/);
  });

  it("renders when every query succeeds", async () => {
    await expect(AdminPage()).resolves.toBeTruthy();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  // D-06 (Phase 170.1.1): PageHeader titles are sentence case (DESIGN.md Voice).
  // A string name is a case-sensitive exact match, so "Admin Dashboard" fails.
  it("renders the heading in sentence case", async () => {
    render(await AdminPage());
    expect(
      screen.getByRole("heading", { level: 1, name: "Admin dashboard" }),
    ).toBeTruthy();
  });

  // Phase 199 CD-03 / T-199-28: a non-admin is bounced to the role home, which
  // never sends them back here (/home and this guard share isAdminUser).
  it("bounces a non-admin to the role home, not to Discovery", async () => {
    vi.mocked(isAdminUser).mockResolvedValueOnce(false);
    vi.mocked(redirect).mockImplementationOnce(((to: string) => {
      throw new Error(`REDIRECT:${to}`);
    }) as never);
    await expect(AdminPage()).rejects.toThrow(`REDIRECT:${ROLE_HOME_ROUTE}`);
  });
});

describe("AdminPage queues past the 1000-row cap (Phase 277)", () => {
  function pendingStrategies(count: number): Array<Record<string, unknown>> {
    const rows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < count; i += 1) {
      rows.push({ id: idOf("aaaaaaaa", i), name: `S${i}`, status: "pending_review", created_at: createdAt(i) });
    }
    // Decoys the status filter must exclude, interleaved by recency with the pending rows.
    rows.push({ id: idOf("bbbbbbbb", 0), name: "Draft", status: "draft", created_at: createdAt(count + 5) });
    rows.push({ id: idOf("bbbbbbbb", 1), name: "Published", status: "published", created_at: createdAt(count + 6) });
    return rows;
  }

  function profiles(count: number): Array<Record<string, unknown>> {
    const rows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < count; i += 1) {
      rows.push({
        id: idOf("cccccccc", i),
        display_name: `Alloc ${i}`,
        role: "allocator",
        allocator_status: i % 2 === 0 ? "newbie" : "pending",
        manager_status: "approved",
        created_at: createdAt(i),
      });
      rows.push({
        id: idOf("dddddddd", i),
        display_name: `Mgr ${i}`,
        role: "manager",
        allocator_status: "approved",
        manager_status: i % 2 === 0 ? "newbie" : "pending",
        created_at: createdAt(i),
      });
    }
    // Decoys: an approved allocator and an approved manager, both newer than every pending row.
    rows.push({
      id: idOf("eeeeeeee", 0),
      role: "allocator",
      allocator_status: "approved",
      manager_status: "approved",
      created_at: createdAt(count + 5),
    });
    rows.push({
      id: idOf("eeeeeeee", 1),
      role: "manager",
      allocator_status: "approved",
      manager_status: "approved",
      created_at: createdAt(count + 6),
    });
    return rows;
  }

  function assertNewestFirst(rows: Array<Record<string, unknown>>): void {
    const stamps = rows.map((r) => String(r.created_at));
    const sorted = [...stamps].sort().reverse();
    expect(stamps).toEqual(sorted);
  }

  it("hands the review list all 1500 pending_review strategies, newest first", async () => {
    installClient({ strategies: pendingStrategies(PENDING), profiles: [], contact_requests: [] });
    render(await AdminPage());
    const rows = state.tabs!.pendingStrategies;
    expect(rows).toHaveLength(PENDING);
    expect(new Set(rows.map((r) => r.id)).size).toBe(PENDING);
    expect(rows.every((r) => r.status === "pending_review")).toBe(true);
    assertNewestFirst(rows);
    expect(rows[0].id).toBe(idOf("aaaaaaaa", PENDING - 1));
  });

  it("hands the allocator and manager queues all 1500 pending profiles each, newest first", async () => {
    installClient({ strategies: [], profiles: profiles(PENDING), contact_requests: [] });
    render(await AdminPage());
    const allocators = state.tabs!.pendingAllocators;
    const managers = state.tabs!.pendingManagers;
    expect(allocators).toHaveLength(PENDING);
    expect(managers).toHaveLength(PENDING);
    expect(allocators.every((r) => r.role === "allocator")).toBe(true);
    expect(managers.every((r) => r.role === "manager")).toBe(true);
    assertNewestFirst(allocators);
    assertNewestFirst(managers);
    expect(allocators[0].id).toBe(idOf("cccccccc", PENDING - 1));
    expect(managers[0].id).toBe(idOf("dddddddd", PENDING - 1));
  });

  it("carries the select string, the status/role filters and the total order on every page", async () => {
    const pages = installClient({
      strategies: pendingStrategies(PENDING),
      profiles: profiles(PENDING),
      contact_requests: [],
    });
    render(await AdminPage());

    const strategyCalls = pages.calls.filter((c) => c.table === "strategies");
    expect(strategyCalls.length).toBeGreaterThan(1);
    for (const call of strategyCalls) {
      expect(call.select).toMatch(/^id, name, status, source, strategy_types, created_at, user_id, asset_class, review_version,/);
      expect(call.filters).toContainEqual(["eq", "status", "pending_review"]);
      expect(call.order).toEqual([
        ["created_at", false],
        ["id", false],
      ]);
      expect(call.range).not.toBeNull();
    }

    const profileCalls = pages.calls.filter((c) => c.table === "profiles");
    const allocatorCalls = profileCalls.filter((c) => c.select?.includes("allocator_status"));
    const managerCalls = profileCalls.filter((c) => c.select?.includes("manager_status"));
    expect(allocatorCalls.length).toBeGreaterThan(1);
    expect(managerCalls.length).toBeGreaterThan(1);
    for (const call of allocatorCalls) {
      expect(call.filters).toContainEqual(["in", "allocator_status", ["newbie", "pending"]]);
      expect(call.filters).toContainEqual(["in", "role", ["allocator", "both"]]);
      expect(call.order).toEqual([
        ["created_at", false],
        ["id", false],
      ]);
    }
    for (const call of managerCalls) {
      expect(call.filters).toContainEqual(["in", "manager_status", ["newbie", "pending"]]);
      expect(call.filters).toContainEqual(["in", "role", ["manager", "both"]]);
      expect(call.order).toEqual([
        ["created_at", false],
        ["id", false],
      ]);
    }
  });

  it("leaves the intro-requests read as the top-50 it is by design", async () => {
    const contactRequests = Array.from({ length: 80 }, (_, i) => ({
      id: idOf("ffffffff", i),
      status: "pending",
      created_at: createdAt(i),
    }));
    const pages = installClient({ strategies: [], profiles: [], contact_requests: contactRequests });
    render(await AdminPage());
    const calls = pages.calls.filter((c) => c.table === "contact_requests");
    expect(calls).toHaveLength(1);
    expect(calls[0].limit).toBe(50);
    expect(calls[0].range).toBeNull();
    expect(state.tabs!.introRequests).toHaveLength(50);
  });

  it("throws, never renders a partial queue, when a later strategies page fails", async () => {
    // Call 1 is page 1 (1000 rows), call 2 is page 2 (500 rows): the failure is mid-queue.
    state.failingOnCall = { table: "strategies", call: 2 };
    installClient({ strategies: pendingStrategies(PENDING), profiles: [], contact_requests: [] });
    await expect(AdminPage()).rejects.toThrow(/pendingStrategies query failed/);
    expect(errorSpy).toHaveBeenCalledWith("[admin] pendingStrategies query failed", {
      code: "PGRST200",
      message: "embed not found",
    });
  });
});
