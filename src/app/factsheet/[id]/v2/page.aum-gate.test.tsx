/** @vitest-environment jsdom */
/**
 * 194 D-22 (FOUNDER-DECIDED 2026-11-08, security audit O-2) — PAGE-LEVEL guard: the public
 * factsheet shows AUM (the header chip and the JSON-LD `feesAndCommissionsSpecification`)
 * only to a signed-in allocator or the strategy's own manager, the same rule as the
 * tearsheet's AUM row (D-06). WHY it matters: the JSON-LD is read by crawlers anonymously and
 * the chip by any visitor, and the founder ruled AUM is for allocators and the manager only.
 *
 * The decision is per viewer, but `payload.aum` rides the id-keyed shared cache. So the page
 * must hand FactsheetView/JSON-LD a per-request `showAum` and must NOT strip or add AUM on the
 * cached object. The last case pins that: two viewers on the SAME cached payload object get
 * different answers, and the object still carries its `aum` afterwards.
 *
 * The builder is stubbed (it is not what this guard is about). All ids and figures are
 * synthetic.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound() called");
  },
}));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>) => fn,
}));
vi.mock("@/lib/visibility", () => ({
  withPublishedOnly: (qb: unknown) => qb,
  withPublishedOrOwner: (qb: unknown) => qb,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/queries", () => ({
  readPublicVerificationSignals: vi.fn(),
}));
vi.mock("@/lib/factsheet/fetch-and-build-payload", async () => {
  const actual = await vi.importActual<typeof import("@/lib/factsheet/fetch-and-build-payload")>(
    "@/lib/factsheet/fetch-and-build-payload",
  );
  return { ...actual, fetchAndBuildPayloadWithReason: vi.fn() };
});

import FactsheetV2Page from "./page";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readPublicVerificationSignals } from "@/lib/queries";
import { fetchAndBuildPayloadWithReason } from "@/lib/factsheet/fetch-and-build-payload";
import type { FactsheetPayload } from "@/lib/factsheet/types";

const STRATEGY_ID = "51a10001-0000-4000-8000-0000000000f4";
const MANAGER_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_ID = "bbbbbbbb-0000-4000-8000-000000000002";
const AUM = 4_200_000;
// Synthetic Phase 283 panel figures (UPKP-02): unmistakable in a JSON dump.
const GROSS_VOLUME = 987_654_321.5;
const EXPOSURE_GROSS = 3_141_592.5;

function builtPayload(): FactsheetPayload {
  return {
    strategyId: STRATEGY_ID,
    strategyName: "Synthetic Strategy",
    description: null,
    trustTier: null,
    ingestSource: "api",
    aum: AUM,
    maxCapacity: null,
    strategyMetrics: { cagr: 0.1 },
    tradeStats: {
      total_positions: 42,
      win_rate: 0.55,
      dollars: {
        gross_volume_usd: GROSS_VOLUME,
        mean_trade_size_usd: 123_456.25,
        mean_daily_turnover_usd: 7_654_321.75,
        mean_monthly_turnover_usd: 55_443_322.125,
        expectancy: 4_321.0625,
      },
    },
    panelSeries: {
      exposure: { state: "present", points: [{ date: "2026-01-02", gross: EXPOSURE_GROSS, net: 2_718_281.25 }] },
      turnover: { state: "present", points: [{ date: "2026-01-02", value: 0.031 }] },
      turnoverApproximation: null,
    },
  } as unknown as FactsheetPayload;
}

/**
 * Founder rulings 2026-12-14: the AUM gate reads the viewer's own `profiles` row (role plus
 * approval), never `user_app_roles`. `viewerProfile` answers that read; an `Error` rejects it.
 */
type ProfileRead = { data: Record<string, unknown> | null; error: unknown } | Error;
const profileOf = (role: string): ProfileRead => ({
  data: { role, allocator_status: "verified", manager_status: "verified", is_admin: false },
  error: null,
});
let viewerProfile: ProfileRead = profileOf("manager");
let profileReads = 0;

function mockRequestClient(user: { id: string } | null) {
  const profileChain = {
    select: () => profileChain,
    eq: () => profileChain,
    maybeSingle: () => {
      profileReads += 1;
      return viewerProfile instanceof Error ? Promise.reject(viewerProfile) : Promise.resolve(viewerProfile);
    },
  };
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: () =>
      Promise.resolve({
        data: {
          id: STRATEGY_ID,
          user_id: MANAGER_ID,
          name: "Synthetic Strategy",
          codename: null,
          disclosure_tier: "exploratory",
          strategy_analytics: { computed_at: "2026-09-01T00:00:00.000Z" },
        },
        error: null,
      }),
  };
  return {
    from: (table: string) => (table === "profiles" ? profileChain : chain),
    auth: { getUser: () => Promise.resolve({ data: { user }, error: null }) },
  };
}

type El = { type?: unknown; props?: { children?: unknown; [k: string]: unknown } };

function walk(node: unknown, visit: (el: El) => void): void {
  if (node == null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  const el = node as El;
  visit(el);
  walk(el.props?.children ?? null, visit);
}

/** One request by `user`; returns the element's `showAum` prop and the emitted JSON-LD. */
async function request(user: { id: string } | null) {
  vi.mocked(createClient).mockResolvedValue(mockRequestClient(user) as never);
  const jsx = await FactsheetV2Page({ params: Promise.resolve({ id: STRATEGY_ID }) });
  let showAum: unknown = "unset";
  let sentAum: unknown = "unset";
  let sentPayload: { tradeStats?: { dollars?: unknown }; panelSeries?: { exposure?: unknown; turnover?: unknown } } = {};
  let ld: Record<string, unknown> | null = null;
  walk(jsx, (el) => {
    if (el.props && "showAum" in el.props) {
      showAum = el.props.showAum;
      sentAum = (el.props.payload as { aum?: unknown } | undefined)?.aum;
      sentPayload = (el.props.payload ?? {}) as typeof sentPayload;
    }
    if (el.type === "script" && el.props?.type === "application/ld+json") {
      ld = JSON.parse(String(el.props.children));
    }
  });
  expect(ld, "the page did not emit JSON-LD").not.toBeNull();
  return { showAum, sentAum, sentPayload, ld: ld as unknown as Record<string, unknown> };
}

const cachedPayload = builtPayload();

beforeEach(() => {
  vi.mocked(createAdminClient).mockReturnValue({} as unknown as SupabaseClient);
  vi.mocked(readPublicVerificationSignals).mockResolvedValue(new Map() as never);
  viewerProfile = profileOf("manager");
  profileReads = 0;
  vi.mocked(fetchAndBuildPayloadWithReason).mockResolvedValue({
    payload: cachedPayload,
    reason: null,
  } as never);
});

describe("D-22 — AUM on the public factsheet follows D-06", () => {
  it("an anonymous visitor (and a crawler) sees no AUM chip and no AUM in the JSON-LD", async () => {
    const { showAum, ld } = await request(null);
    expect(showAum).toBe(false);
    expect(ld.feesAndCommissionsSpecification).toBeUndefined();
    expect(JSON.stringify(ld)).not.toContain(String(AUM));
    expect(profileReads).toBe(0);
  });

  it("a signed-in non-allocator sees none", async () => {
    viewerProfile = profileOf("manager");
    const { showAum, ld } = await request({ id: OTHER_ID });
    expect(showAum).toBe(false);
    expect(ld.feesAndCommissionsSpecification).toBeUndefined();
  });

  it("a signed-in allocator sees the chip and the JSON-LD AUM", async () => {
    viewerProfile = profileOf("allocator");
    const { showAum, ld } = await request({ id: OTHER_ID });
    expect(showAum).toBe(true);
    expect(ld.feesAndCommissionsSpecification).toBe(`AUM ${AUM}`);
  });

  it("the strategy's own manager sees both, with no profile read", async () => {
    const { showAum, ld } = await request({ id: MANAGER_ID });
    expect(showAum).toBe(true);
    expect(ld.feesAndCommissionsSpecification).toBe(`AUM ${AUM}`);
    expect(profileReads).toBe(0);
  });

  it("a failed profile read fails closed: no AUM (a blip must hide, never leak)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    viewerProfile = { data: null, error: { code: "57014", message: "blip" } };
    const failed = await request({ id: OTHER_ID });
    expect(failed.showAum).toBe(false);
    expect(failed.ld.feesAndCommissionsSpecification).toBeUndefined();

    viewerProfile = new Error("profile read exploded");
    const thrown = await request({ id: OTHER_ID });
    expect(thrown.showAum).toBe(false);
    expect(thrown.ld.feesAndCommissionsSpecification).toBeUndefined();
  });

  it("the decision is per request: one cached payload, two viewers, two answers, payload untouched", async () => {
    viewerProfile = profileOf("allocator");
    const allocator = await request({ id: OTHER_ID });
    const anonymous = await request(null);
    expect(allocator.showAum).toBe(true);
    expect(anonymous.showAum).toBe(false);
    // D-22 (security review): the payload serialised to the client must not carry AUM either,
    // or a hidden chip still leaks the figure through the page data.
    expect(allocator.sentAum).toBe(AUM);
    expect(anonymous.sentAum).toBeNull();
    // Nothing stripped or added on the object the shared cache serves.
    expect(cachedPayload.aum).toBe(AUM);
  });
});

describe("Phase 283 UPKP-02 - the dollar gate on the panel fields (founder ruling 2026-12-09, allocators and own manager)", () => {
  // The LP-report PDF route launches a fresh headless browser, sets only a renderer user agent
  // and loads /factsheet/<id> from the id alone (no cookie, header or session forwarded), so
  // its request is the anonymous request below: showAum is false and the report is stripped.
  it("an anonymous request (the LP-report PDF renderer's shape) gets 'gated' dollars and a gated exposure block", async () => {
    const { sentPayload } = await request(null);
    expect(sentPayload.tradeStats?.dollars).toBe("gated");
    expect(sentPayload.panelSeries?.exposure).toEqual({ state: "gated" });
    // Nothing of the figures rides the serialised page data.
    const json = JSON.stringify(sentPayload);
    expect(json).not.toContain(String(GROSS_VOLUME));
    expect(json).not.toContain(String(EXPOSURE_GROSS));
    // The percent-of-NAV turnover series is not an AUM proxy and is kept.
    expect(sentPayload.panelSeries?.turnover).toEqual(cachedPayload.panelSeries?.turnover);
  });

  it("a signed-in non-allocator who does not own the strategy gets the stripped fields too", async () => {
    viewerProfile = profileOf("manager");
    const { sentPayload } = await request({ id: OTHER_ID });
    expect(sentPayload.tradeStats?.dollars).toBe("gated");
    expect(sentPayload.panelSeries?.exposure).toEqual({ state: "gated" });
  });

  it("an allocator gets the dollar figures and exposure points whole", async () => {
    viewerProfile = profileOf("allocator");
    const { sentPayload } = await request({ id: OTHER_ID });
    expect(sentPayload.tradeStats?.dollars).toEqual(cachedPayload.tradeStats?.dollars);
    expect(sentPayload.panelSeries?.exposure).toEqual(cachedPayload.panelSeries?.exposure);
  });

  it("the strategy's own manager gets them whole", async () => {
    const { sentPayload } = await request({ id: MANAGER_ID });
    expect(sentPayload.tradeStats?.dollars).toEqual(cachedPayload.tradeStats?.dollars);
    expect(sentPayload.panelSeries?.exposure).toEqual(cachedPayload.panelSeries?.exposure);
  });

  it("the shared cached object still carries its figures and points after every viewer", async () => {
    viewerProfile = profileOf("allocator");
    await request({ id: OTHER_ID });
    await request(null);
    const dollars = cachedPayload.tradeStats?.dollars;
    expect(dollars).not.toBe("gated");
    expect((dollars as { gross_volume_usd: number }).gross_volume_usd).toBe(GROSS_VOLUME);
    expect(cachedPayload.panelSeries?.exposure.state).toBe("present");
  });
});

describe("Phase 283 CR-01 - the dollar gate does not depend on a stored AUM", () => {
  // The right to see AUM-class figures is about WHO is looking, not whether this strategy
  // happens to have an AUM figure. A strategy with `aum: null` still carries dollar trade
  // stats and a present exposure series; an allocator and the owner must read them whole.
  const noAum = { ...builtPayload(), aum: null } as FactsheetPayload;

  beforeEach(() => {
    vi.mocked(fetchAndBuildPayloadWithReason).mockResolvedValue({ payload: noAum, reason: null } as never);
  });

  it("an allocator on an aum:null payload keeps the whole dollars and exposure", async () => {
    viewerProfile = profileOf("allocator");
    const { sentPayload, showAum } = await request({ id: OTHER_ID });
    expect(sentPayload.tradeStats?.dollars).toEqual(noAum.tradeStats?.dollars);
    expect(sentPayload.panelSeries?.exposure).toEqual(noAum.panelSeries?.exposure);
    // The chip and JSON-LD behaviour is unchanged: nothing stored, nothing shown.
    expect(showAum).toBe(false);
  });

  it("the strategy's owner on an aum:null payload keeps them whole, with no profile read", async () => {
    const { sentPayload, showAum } = await request({ id: MANAGER_ID });
    expect(sentPayload.tradeStats?.dollars).toEqual(noAum.tradeStats?.dollars);
    expect(sentPayload.panelSeries?.exposure).toEqual(noAum.panelSeries?.exposure);
    expect(showAum).toBe(false);
    expect(profileReads).toBe(0);
  });

  it("an anonymous viewer on an aum:null payload is still gated", async () => {
    const { sentPayload } = await request(null);
    expect(sentPayload.tradeStats?.dollars).toBe("gated");
    expect(sentPayload.panelSeries?.exposure).toEqual({ state: "gated" });
  });
});
