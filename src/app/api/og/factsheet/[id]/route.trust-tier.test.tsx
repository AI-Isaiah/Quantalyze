// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRUST_TIER_TOKENS } from "@/lib/design-tokens/trust-tier";

/**
 * Phase 314 D-01 — the link preview states the strategy's OWN trust tier.
 *
 * WHY: the card drew a teal "verified" stamp on every strategy, on CSV uploads and on the card
 * of an unknown id. It is the image that travels furthest (Slack, LinkedIn, X), and a CDN keeps
 * it for up to a week.
 *
 * Every case renders the REAL PNG (`next/og` is wrapped, not replaced), so a layout or a font
 * the renderer refuses fails here and not in a chat window.
 */

vi.mock("server-only", () => ({}));

const ID = "22222222-2222-4222-8222-222222222222";

const STATE = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  signals: { data: [], error: null } as { data: unknown; error: unknown },
  rpcCalls: [] as Array<{ fn: string; args: unknown }>,
  element: null as unknown,
  fonts: undefined as undefined | Array<{ name: string }>,
}));

vi.mock("next/og", async (importActual) => {
  const actual = await importActual<typeof import("next/og")>();
  return {
    ImageResponse: class extends actual.ImageResponse {
      constructor(...args: ConstructorParameters<typeof actual.ImageResponse>) {
        super(...args);
        STATE.element = args[0];
        STATE.fonts = args[1]?.fonts;
      }
    },
  };
});

const captureToSentry = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/sentry-capture", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sentry-capture")>()),
  captureToSentry,
}));
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (cb: () => unknown) => void cb(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string, args: unknown) => {
      STATE.rpcCalls.push({ fn, args });
      return STATE.signals;
    },
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: STATE.row, error: null }),
      };
      return builder;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (!STATE.row?.strategy_analytics) throw new Error("no analytics row in these cases, so no admin read");
    const builder = { select: () => builder, eq: () => builder, maybeSingle: async () => ({ data: { strategy_analytics: {} }, error: null }) };
    return { from: () => builder };
  },
}));

/** Every string on the card, with the pill component drawn. */
function strings(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) for (const child of node) strings(child, out);
  else if (node && typeof node === "object" && "props" in node) {
    const el = node as { type: unknown; props: { children?: unknown } };
    if (typeof el.type === "function") {
      strings((el.type as (p: unknown) => unknown)(el.props), out);
    } else strings(el.props.children, out);
  }
  return out;
}

async function card(): Promise<{ text: string }> {
  const { GET } = await import("./route");
  const res = await GET(new Request(`http://localhost/api/og/factsheet/${ID}`), {
    params: Promise.resolve({ id: ID }),
  });
  const png = Buffer.from(await res.arrayBuffer());
  expect(png.subarray(1, 4).toString(), "the card must render to a real PNG").toBe("PNG");
  return { text: strings(STATE.element).join(" | ") };
}

const ALL_LABELS = Object.values(TRUST_TIER_TOKENS).map((t) => t.label);

beforeEach(async () => {
  const { __resetCaptureThrottleForTests } = await import("@/lib/sentry-capture");
  __resetCaptureThrottleForTests();
  captureToSentry.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  STATE.row = { id: ID, name: "Helios Momentum", codename: null, description: null, asset_class: "crypto", strategy_analytics: null };
  STATE.signals = { data: [], error: null };
  STATE.rpcCalls = [];
});

describe("link preview trust tier (314 D-01)", () => {
  for (const [tier, label] of [
    ["api_verified", "API verified"],
    ["csv_uploaded", "CSV uploaded, not verified"],
  ] as const) {
    it(`a ${tier} strategy's card says "${label}" and no other tier`, async () => {
      STATE.signals = { data: [{ strategy_id: ID, trust_tier: tier, status: "x" }], error: null };
      const { text } = await card();
      expect(text).toContain(label);
      for (const other of ALL_LABELS.filter((l) => l !== label)) expect(text).not.toContain(other);
      expect(STATE.rpcCalls).toEqual([
        { fn: "get_published_trust_signals", args: { p_strategy_ids: [ID] } },
      ]);
    });
  }

  it("no signal, or a tier this code does not know: the card claims nothing", async () => {
    for (const data of [[], [{ strategy_id: ID, trust_tier: null }], [{ strategy_id: ID, trust_tier: "toString" }], [{ strategy_id: ID, trust_tier: "self_reported" }]]) {
      STATE.signals = { data, error: null };
      const { text } = await card();
      expect(text).not.toMatch(/verified|uploaded|reported/i);
      expect(text, "the card itself is still drawn").toContain("Helios Momentum");
    }
  });

  it("a record joined from several keys says Composite, and a stored tier wins over it", async () => {
    STATE.row!.strategy_analytics = { computation_status: "complete", data_quality_flags: { composite: true } };
    const { text } = await card();
    expect(text).toContain("Composite");
    expect(text).not.toMatch(/verified|uploaded/i);
    STATE.signals = { data: [{ strategy_id: ID, trust_tier: "csv_uploaded" }], error: null };
    const stored = (await card()).text;
    expect(stored).toContain("CSV uploaded, not verified");
    expect(stored).not.toContain("Composite");
  });

  it("an unknown or unpublished id: the generic card claims nothing and asks for no signal", async () => {
    STATE.row = null;
    const { text } = await card();
    expect(text).not.toMatch(/verified|uploaded|reported/i);
    expect(STATE.rpcCalls).toEqual([]);
  });

  it("a failed trust read: no tier, and reported once (its caching is C8 in route.cache-ttl.test.tsx)", async () => {
    STATE.signals = { data: null, error: { code: "42501", message: "permission denied" } };
    const { text } = await card();
    expect(text).not.toMatch(/verified|uploaded|reported/i);
    expect(captureToSentry).toHaveBeenCalledTimes(1);
  });

  it("the three brand fonts reach the renderer, and a very long name still renders", async () => {
    STATE.row!.name = "Systematic Cross-Exchange Funding and Basis Capture with Volatility Targeting, Second Series";
    await card();
    expect(STATE.fonts?.map((f) => f.name)).toEqual(["Instrument Serif", "DM Sans", "Geist Mono"]);
  });
});
