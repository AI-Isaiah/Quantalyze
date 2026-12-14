/**
 * Phase 283 (UPKP-02, T-283-11 / T-283-12) - the per-viewer dollar gate in `withViewerAum`.
 *
 * Founder ruling 2026-12-09 ("Allocators + own manager"): gross volume, mean trade size, daily
 * and monthly dollar turnover, expectancy and the USD exposure points are an AUM proxy under
 * 194 D-22. A viewer who may not see AUM gets a per-request COPY without them, on the native
 * payload and on `usdView.payload` alike, while the ABSENCE verdict survives so the panel can
 * still tell "not stored" or "could not be read" from "shown to allocators only". The cached
 * object is shared across viewers and must never be mutated.
 *
 * All figures are synthetic and chosen to be unmistakable in a JSON dump.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn(), shouldCaptureNow: vi.fn(() => true) }));

import { canViewAum, withViewerAum } from "./viewer-aum";
import { captureToSentry } from "@/lib/sentry-capture";
import type { FactsheetPayload } from "./types";

const GROSS_VOLUME = 987_654_321.5;
const MEAN_TRADE = 123_456.25;
const DAILY_TURNOVER = 7_654_321.75;
const MONTHLY_TURNOVER = 55_443_322.125;
const EXPECTANCY = 4_321.0625;
const EXPOSURE_GROSS = 3_141_592.5;
const EXPOSURE_NET = 2_718_281.25;
const DOLLAR_VALUES = [GROSS_VOLUME, MEAN_TRADE, DAILY_TURNOVER, MONTHLY_TURNOVER, EXPECTANCY];
const EXPOSURE_VALUES = [EXPOSURE_GROSS, EXPOSURE_NET];

type Overrides = {
  dollars?: unknown;
  exposure?: unknown;
  usdView?: boolean;
};

function build(o: Overrides = {}): FactsheetPayload {
  const dollars =
    "dollars" in o
      ? o.dollars
      : {
          gross_volume_usd: GROSS_VOLUME,
          mean_trade_size_usd: MEAN_TRADE,
          mean_daily_turnover_usd: DAILY_TURNOVER,
          mean_monthly_turnover_usd: MONTHLY_TURNOVER,
          expectancy: EXPECTANCY,
        };
  const exposure =
    "exposure" in o
      ? o.exposure
      : { state: "present", points: [{ date: "2026-01-02", gross: EXPOSURE_GROSS, net: EXPOSURE_NET }] };
  const base = {
    strategyId: "51a10001-0000-4000-8000-0000000000f4",
    ingestSource: "api",
    aum: 4_200_000,
    maxCapacity: 9_000_000,
    tradeStats: { total_positions: 42, win_rate: 0.55, profit_factor: 1.7, dollars, trade_mix: null },
    panelSeries: {
      exposure,
      turnover: { state: "present", points: [{ date: "2026-01-02", value: 0.031 }] },
      turnoverApproximation: "no_linked_api_key",
    },
  };
  const payload = o.usdView ? { ...structuredClone(base), usdView: { payload: structuredClone(base) } } : base;
  return payload as unknown as FactsheetPayload;
}

const ALL_NULL_DOLLARS = {
  gross_volume_usd: null,
  mean_trade_size_usd: null,
  mean_daily_turnover_usd: null,
  mean_monthly_turnover_usd: null,
  expectancy: null,
};

describe("withViewerAum - the dollar gate (founder ruling 2026-12-09, allocators and own manager)", () => {
  it("a viewer who may see AUM gets the SAME reference back", () => {
    const p = build({ usdView: true });
    expect(withViewerAum(p, true)).toBe(p);
  });

  it("dollars present: tradeStats.dollars becomes 'gated' and every other tradeStats field is kept", () => {
    const p = build();
    const out = withViewerAum(p, false);
    expect(out.tradeStats?.dollars).toBe("gated");
    const { dollars: _kept, ...restIn } = p.tradeStats as unknown as Record<string, unknown>;
    const { dollars: _gated, ...restOut } = out.tradeStats as unknown as Record<string, unknown>;
    expect(restOut).toEqual(restIn);
  });

  it("a single finite dollar field is enough to gate the group", () => {
    const only = { ...ALL_NULL_DOLLARS, expectancy: EXPECTANCY };
    expect(withViewerAum(build({ dollars: only }), false).tradeStats?.dollars).toBe("gated");
  });

  it("dollars absent (every field null) is kept, so the panel reads 'not stored', never 'gated'", () => {
    const out = withViewerAum(build({ dollars: ALL_NULL_DOLLARS }), false);
    expect(out.tradeStats?.dollars).toEqual(ALL_NULL_DOLLARS);
  });

  it("an already gated group stays gated", () => {
    expect(withViewerAum(build({ dollars: "gated" }), false).tradeStats?.dollars).toBe("gated");
  });

  it("exposure present: becomes { state: 'gated' } with no points", () => {
    const out = withViewerAum(build(), false);
    expect(out.panelSeries?.exposure).toEqual({ state: "gated" });
  });

  it("exposure absent and read_failed keep their verdict (UI-SPEC State precedence)", () => {
    const absent = { state: "absent", cause: "not_stored" };
    expect(withViewerAum(build({ exposure: absent }), false).panelSeries?.exposure).toEqual(absent);
    const failed = { state: "read_failed" };
    expect(withViewerAum(build({ exposure: failed }), false).panelSeries?.exposure).toEqual(failed);
  });

  it("turnover (a percent of NAV, a ratio) and its approximation flag are never touched", () => {
    const p = build();
    const out = withViewerAum(p, false);
    expect(out.panelSeries?.turnover).toEqual(p.panelSeries?.turnover);
    expect(out.panelSeries?.turnoverApproximation).toBe("no_linked_api_key");
  });

  it("counts and ratios in tradeStats survive", () => {
    const out = withViewerAum(build(), false);
    expect(out.tradeStats?.total_positions).toBe(42);
    expect(out.tradeStats?.win_rate).toBe(0.55);
    expect(out.tradeStats?.profit_factor).toBe(1.7);
  });

  it("both payloads: the USD view's payload is stripped too, and aum / maxCapacity are still nulled on both", () => {
    const out = withViewerAum(build({ usdView: true }), false);
    const usd = out.usdView?.payload as FactsheetPayload;
    for (const p of [out, usd]) {
      expect(p.tradeStats?.dollars).toBe("gated");
      expect(p.panelSeries?.exposure).toEqual({ state: "gated" });
      expect(p.aum).toBeNull();
      expect(p.maxCapacity).toBeNull();
    }
  });

  it("does not mutate the shared cached object", () => {
    const p = build({ usdView: true });
    const before = structuredClone(p);
    withViewerAum(p, false);
    expect(p).toEqual(before);
    expect(p.tradeStats).toEqual(before.tradeStats);
    expect(p.panelSeries).toEqual(before.panelSeries);
  });

  it("no leak: no dollar figure and no exposure number survives in the serialised payload", () => {
    const json = JSON.stringify(withViewerAum(build({ usdView: true }), false));
    for (const v of [...DOLLAR_VALUES, ...EXPOSURE_VALUES]) {
      expect(json, `the value ${v} leaked`).not.toContain(String(v));
    }
  });
});

/**
 * The AUM gate itself, modelled on PROD as measured 2026-12-14: 13 `role='allocator'` profiles
 * (11 verified, 2 newbie), 4 `role='both'` admins, and ZERO `user_app_roles` 'allocator' rows.
 * The previous gate read that join table, so every arm below that expects `true` was `false`
 * on PROD for every allocator. The fake client serves ONLY `profiles`; any other table read
 * throws, so a regression back to `user_app_roles` fails the "verified allocator" arm.
 */
type ProfileRow = { role: string; allocator_status: string; manager_status: string; is_admin: boolean };
const VIEWER = "51a10001-0000-4000-8000-0000000000a1";
const OWNER = "51a10001-0000-4000-8000-0000000000b2";

function client(read: { data: ProfileRow | null; error: unknown }) {
  const tables: string[] = [];
  const ids: unknown[] = [];
  const chain = {
    select: () => chain,
    eq: (_col: string, v: unknown) => {
      ids.push(v);
      return chain;
    },
    maybeSingle: () => Promise.resolve(read),
  };
  const supabase = {
    from: (table: string) => {
      tables.push(table);
      if (table !== "profiles") throw new Error(`unexpected table ${table}`);
      return chain;
    },
  } as unknown as SupabaseClient;
  return { supabase, tables, ids };
}

const row = (o: Partial<ProfileRow>): ProfileRow => ({
  role: "allocator",
  allocator_status: "verified",
  manager_status: "newbie",
  is_admin: false,
  ...o,
});

describe("canViewAum - approved allocator persona on profiles.role (founder rulings 2026-12-14)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(captureToSentry).mockClear();
  });

  it("PROD state: a verified allocator with no user_app_roles row sees AUM", async () => {
    const c = client({ data: row({}), error: null });
    expect(await canViewAum(c.supabase, VIEWER, OWNER)).toBe(true);
    expect(c.tables).toEqual(["profiles"]);
    expect(c.ids).toEqual([VIEWER]);
  });

  it("a newbie (unapproved) allocator does not: role is self-declared at signup", async () => {
    const c = client({ data: row({ allocator_status: "newbie" }), error: null });
    expect(await canViewAum(c.supabase, VIEWER, OWNER)).toBe(false);
  });

  it("a verified manager who is not the owner does not, even with a verified allocator_status", async () => {
    const c = client({ data: row({ role: "manager", allocator_status: "verified", manager_status: "verified" }), error: null });
    expect(await canViewAum(c.supabase, VIEWER, OWNER)).toBe(false);
  });

  it("an is_admin user at role='both' sees AUM even with both statuses newbie (admin counts as approved)", async () => {
    const c = client({ data: row({ role: "both", allocator_status: "newbie", is_admin: true }), error: null });
    expect(await canViewAum(c.supabase, VIEWER, OWNER)).toBe(true);
  });

  it("a non-admin role='both' needs BOTH statuses verified (isProfileApproved)", async () => {
    const half = client({ data: row({ role: "both", manager_status: "newbie" }), error: null });
    expect(await canViewAum(half.supabase, VIEWER, OWNER)).toBe(false);
    const full = client({ data: row({ role: "both", manager_status: "verified" }), error: null });
    expect(await canViewAum(full.supabase, VIEWER, OWNER)).toBe(true);
  });

  it("a profile read error fails closed and logs", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = client({ data: row({}), error: { code: "57014", message: "statement timeout" } });
    expect(await canViewAum(c.supabase, VIEWER, OWNER, "[t]")).toBe(false);
    expect(err).toHaveBeenCalledWith("[t] aum gate failed:", expect.objectContaining({ code: "57014" }));
    expect(captureToSentry).toHaveBeenCalledWith(
      expect.objectContaining({ code: "57014" }),
      expect.objectContaining({ tags: expect.objectContaining({ aum_gate_kind: "lookup_error", aum_gate_code: "57014" }) }),
    );
  });

  it("a missing profile row fails closed and logs", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = client({ data: null, error: null });
    expect(await canViewAum(c.supabase, VIEWER, OWNER, "[t]")).toBe(false);
    expect(err).toHaveBeenCalled();
    expect(captureToSentry).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ aum_gate_kind: "missing_profile" }), level: "warning" }),
    );
  });

  it("an approved-check that simply says no (pending allocator) is NOT a failure: nothing is captured", async () => {
    const c = client({ data: row({ allocator_status: "newbie" }), error: null });
    expect(await canViewAum(c.supabase, VIEWER, OWNER)).toBe(false);
    expect(captureToSentry).not.toHaveBeenCalled();
  });

  it("anonymous answers false without a read; the owner answers true without a read", async () => {
    const anon = client({ data: row({}), error: null });
    expect(await canViewAum(anon.supabase, null, OWNER)).toBe(false);
    const own = client({ data: row({ role: "manager" }), error: null });
    expect(await canViewAum(own.supabase, OWNER, OWNER)).toBe(true);
    expect([...anon.tables, ...own.tables]).toEqual([]);
  });
});
