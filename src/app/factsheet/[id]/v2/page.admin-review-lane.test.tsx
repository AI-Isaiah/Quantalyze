/** @vitest-environment jsdom */
/**
 * 311 D-08: an admin can open the factsheet of a strategy that waits for review.
 *
 * WHY. The review card's "View factsheet" answered 404, so the admin approved a
 * strategy without seeing the page it would publish. The exception must stay narrow,
 * and each way it could widen is pinned here:
 *   - who: only a user `isAdminUser` accepts, asked for the SESSION user, before any
 *     service-role read. Everyone else gets the same 404 as for an id that does not exist.
 *   - what: only `pending_review`, the admin queue's own membership. A draft, a private
 *     contribution and an archived strategy stay a 404 for an admin too.
 *   - where to: the shared id-keyed cache is neither read nor written. An entry built on
 *     this lane would be served to anonymous readers.
 *
 * The fakes FILTER (status, owner, RLS), unlike the recording stubs in
 * page.owner-lane.test.tsx, and the real `isAdminUser` and visibility helpers run, so a
 * dropped predicate changes what a viewer gets, not only what was called.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn(), shouldCaptureNow: () => false }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound() called");
  },
}));
vi.mock("next/cache", () => ({
  unstable_cache: vi.fn((fn: (...args: unknown[]) => unknown) => fn),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/queries", () => ({ readPublicVerificationSignals: async () => new Map() }));

import FactsheetV2Page, { generateMetadata } from "./page";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const STRATEGY_ID = "44444444-4444-4444-8444-444444444444";
const OWNER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const OTHER = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;

const DAILY = [0.01, -0.02, 0.015, 0.005, -0.01, 0.02, -0.005, 0.03, -0.015, 0.01].map((value, i) => ({
  date: `2025-08-${String(i + 1).padStart(2, "0")}`,
  value,
}));

function strategy(status: string, computation_status = "complete"): Row {
  return {
    id: STRATEGY_ID,
    user_id: OWNER,
    name: "Waiting Alpha",
    codename: null,
    disclosure_tier: "exploratory",
    status,
    markets: ["BTC"],
    strategy_types: ["options"],
    description: null,
    subtypes: [],
    supported_exchanges: ["deribit"],
    leverage_range: null,
    aum: null,
    max_capacity: null,
    avg_daily_turnover: null,
    start_date: null,
    benchmark: null,
    asset_class: "crypto",
    returns_denominator_config: null,
    capital_ownership: null,
    source: "csv",
    api_key_id: null,
    strategy_analytics: {
      daily_returns: DAILY,
      returns_series: null,
      computed_at: "2026-07-01T00:00:00.000Z",
      data_quality_flags: {},
      metrics_json_by_basis: null,
      computation_status,
    },
  };
}

const state = {
  viewer: null as string | null,
  strategies: [] as Row[],
  /** Service-role clients built, with whether the admin flag had been read by then. */
  adminReadProfile: false,
  serviceRoleBeforeAdminCheck: false,
};

/** One table read that applies its filters; `visible` is the RLS policy (or everything). */
function query(rows: Row[], visible: (r: Row) => boolean) {
  let hits = rows.filter(visible);
  const one = () => Promise.resolve({ data: hits[0] ?? null, error: null });
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    in: () => chain,
    eq: (col: string, val: unknown) => {
      hits = hits.filter((r) => r[col] === val);
      return chain;
    },
    or: (filter: string) => {
      const owner = /user_id\.eq\.([0-9a-f-]+)$/.exec(filter)?.[1];
      hits = hits.filter((r) => r.status === "published" || r.user_id === owner);
      return chain;
    },
    maybeSingle: one,
    single: one,
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: hits, error: null }).then(ok),
  };
  return chain;
}

const PROFILES: Row[] = [ADMIN, OTHER, OWNER].map((id) => ({
  id,
  // An approved allocator, so the allocator actions would show if the lane let them.
  role: "both",
  allocator_status: "verified",
  manager_status: "verified",
  is_admin: id === ADMIN,
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  state.viewer = null;
  state.strategies = [strategy("pending_review")];
  state.adminReadProfile = false;
  state.serviceRoleBeforeAdminCheck = false;
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: state.viewer ? { id: state.viewer } : null }, error: null }),
    },
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      if (table === "strategies") {
        return query(state.strategies, (r) => r.status === "published" || r.user_id === state.viewer);
      }
      if (table === "profiles") {
        state.adminReadProfile = true;
        return query(PROFILES, () => true);
      }
      if (table === "investor_attestations") {
        return query([{ user_id: state.viewer, attested_at: "2026-01-01T00:00:00Z" }], () => true);
      }
      return query([], () => true);
    },
  } as never);
  vi.mocked(createAdminClient).mockImplementation(() => {
    if (!state.adminReadProfile) state.serviceRoleBeforeAdminCheck = true;
    return {
      from: (table: string) => query(table === "strategies" ? state.strategies : [], () => true),
    } as never;
  });
});

const open = () => FactsheetV2Page({ params: Promise.resolve({ id: STRATEGY_ID }) });

/** The props of the first element in the tree that carries `prop`. */
function propsWith(node: unknown, prop: string): Row | null {
  if (node == null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = propsWith(child, prop);
      if (hit) return hit;
    }
    return null;
  }
  const props = (node as { props?: Row }).props;
  if (!props) return null;
  return props[prop] != null ? props : propsWith(props.children, prop);
}

describe("an admin opens a strategy that waits for review", () => {
  beforeEach(() => {
    state.viewer = ADMIN;
  });

  it("gets the real factsheet, under a notice that it is not published", async () => {
    const tree = await open();
    const view = propsWith(tree, "payload");
    expect((view?.payload as Row).strategyName).toBe("Waiting Alpha");
    expect(view?.viewerNotice).toBe("admin_review");
  });

  it("never reads or writes the shared public cache", async () => {
    await open();
    expect(vi.mocked(unstable_cache)).not.toHaveBeenCalled();
    // And nothing it built is there for the next reader of the same id.
    state.viewer = null;
    await expect(open()).rejects.toThrow(/notFound/);
    expect(vi.mocked(unstable_cache)).not.toHaveBeenCalled();
  });

  it("builds no service-role client before the admin check has run", async () => {
    await open();
    expect(vi.mocked(createAdminClient)).toHaveBeenCalled();
    expect(state.serviceRoleBeforeAdminCheck).toBe(false);
  });

  it("is offered no link or action that would fail on an unpublished strategy", async () => {
    const tree = await open();
    expect(propsWith(tree, "payload")?.recipientShare).toBe(true);
    expect(propsWith(tree, "payload")?.ownerShare).toBeUndefined();
    expect(propsWith(tree, "viewer")?.viewer).toMatchObject({
      isOwner: false,
      canAllocate: false,
      needsAttestation: false,
    });
  });

  it("stays out of search engines and link previews", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ id: STRATEGY_ID }) });
    expect(meta.robots).toBe("noindex");
    expect(JSON.stringify(meta)).not.toContain("Waiting Alpha");
  });

  it("not built yet: the notice and the neutral placeholder, still outside the cache", async () => {
    state.strategies = [strategy("pending_review", "computing")];
    state.strategies[0].strategy_analytics = null;
    const { container } = render((await open()) as ReactElement);
    expect(container.querySelector('[role="note"]')?.textContent).toContain("Waiting for review");
    expect(vi.mocked(unstable_cache)).not.toHaveBeenCalled();
  });

  it.each(["draft", "private", "archived"])("a %s strategy stays a 404", async (status) => {
    state.strategies = [strategy(status)];
    await expect(open()).rejects.toThrow(/notFound/);
  });
});

describe("everyone else keeps what they had", () => {
  it.each([
    ["another signed-in user", OTHER],
    ["a visitor", null],
  ])("%s gets the same 404 as for an id that does not exist, and no service-role read", async (_who, id) => {
    state.viewer = id;
    const waiting = await open().catch((e: Error) => e.message);
    state.strategies = [];
    const missing = await open().catch((e: Error) => e.message);
    expect(waiting).toBe("notFound() called");
    expect(waiting).toBe(missing);
    expect(vi.mocked(createAdminClient)).not.toHaveBeenCalled();
    expect(vi.mocked(unstable_cache)).not.toHaveBeenCalled();
  });

  it("the owner keeps the owner lane, also when the owner is an admin", async () => {
    state.strategies = [{ ...strategy("pending_review"), user_id: ADMIN }];
    state.viewer = ADMIN;
    expect(propsWith(await open(), "payload")?.viewerNotice).toBe("owner_unpublished");
    state.strategies = [strategy("pending_review")];
    state.viewer = OWNER;
    expect(propsWith(await open(), "payload")?.viewerNotice).toBe("owner_unpublished");
  });

  it("an admin reads a published strategy on the public, cached lane", async () => {
    state.strategies = [strategy("published")];
    state.viewer = ADMIN;
    expect(propsWith(await open(), "payload")?.viewerNotice).toBeUndefined();
    expect(vi.mocked(unstable_cache)).toHaveBeenCalledTimes(1);
  });
});
