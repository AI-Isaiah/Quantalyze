import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import type { NextRequest } from "next/server";

/**
 * Phase 290 / plan 03 (FX-01, SC-1) — the daily ECB euro fixing refresh cron
 * route.
 *
 * WHY EACH CASE MATTERS. Vercel Cron alarms ONLY on a non-2xx, so every path
 * that did not refresh the fixings must answer non-2xx or the cron history
 * stays green while the EUR series quietly goes stale. The route is reachable
 * by anyone on the internet, so it must refuse without the CRON_SECRET Bearer
 * and must never reach the analytics service on a refusal. And a failed FX
 * refresh must page AS FX: its own Sentry tag, never the BTC route's.
 *
 * The route cases mock `refreshFx` only. The seam cases drive the REAL
 * `refreshFx` through the REAL `resilientFetch` (wrapped in a call-through spy
 * so the budget key it received is observable) with only the global `fetch`
 * transport mocked, so the genuine `SEAM_BUDGETS` row is in play, the same
 * partial-mock idea `refresh-benchmark/route.test.ts` uses.
 */

const env = vi.hoisted(() => {
  // `analytics-client.ts` reads ANALYTICS_SERVICE_KEY at MODULE scope, so it
  // must be set before any import of that module runs.
  process.env.ANALYTICS_SERVICE_KEY = "fx-refresh-service-key";
  process.env.INTERNAL_API_TOKEN = "fx-refresh-internal-token";
  process.env.ANALYTICS_SERVICE_URL = "https://analytics.example.com";
  return { secret: "cron-secret-at-least-16-chars" };
});

const refreshMock = vi.hoisted(() => vi.fn());
// Every failure arm captures to Sentry as well as logging. Mocked (the real
// helper swallows everything by design, so a route that stopped capturing
// would be indistinguishable from one that still does), but only this one
// export: `resilient-fetch` and `ratelimit` also import `shouldCaptureNow`
// from the module, so the rest stays real.
type CaptureOptions = {
  tags: Record<string, string>;
  level?: string;
};
const captureSpy = vi.hoisted(() =>
  vi.fn(async (_err: unknown, _options: CaptureOptions) => undefined),
);
const coreSpy = vi.hoisted(() => ({ fn: null as null | ReturnType<typeof vi.fn> }));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/sentry-capture", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sentry-capture")>()),
  captureToSentry: (err: unknown, options: CaptureOptions) =>
    captureSpy(err, options),
}));

/**
 * A pinned clock: 00:20 UTC on Monday 2026-12-21, the cron's schedule
 * (`vercel.json`). The route has no calendar check of its own (the 4-day rule
 * is the service's), so the clock only matters for the old-but-valid arms in
 * the second half of this file; pinning it keeps every case deterministic.
 */
const NOW = "2026-12-21T00:20:00Z";

/** The captures THIS route made (the seam core may capture on its own). */
const routeCaptures = () =>
  captureSpy.mock.calls.filter(
    ([, options]) => options?.tags?.route === "cron.refresh-fx",
  );

vi.mock("@/lib/analytics-client", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/analytics-client")>()),
  refreshFx: refreshMock,
}));

// Everything real; `resilientFetch` is wrapped, never replaced, so the real
// core (budget table, breaker, deadline) still runs underneath the spy.
vi.mock("@/lib/resilient-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/resilient-fetch")>();
  const spy = vi.fn(actual.resilientFetch);
  coreSpy.fn = spy;
  return { ...actual, resilientFetch: spy };
});

// The REAL limiter module: `rateLimitDenyJson` under test is the production
// builder, and `checkLimit` is spied on it (the posture file's idiom).
import * as ratelimit from "@/lib/ratelimit";
import { GET, POST } from "./route";

function makeReq(headers: Record<string, string> = {}): NextRequest {
  return {
    headers: {
      get: (key: string) => headers[key.toLowerCase()] ?? null,
    },
  } as unknown as NextRequest;
}

const authed = () => makeReq({ authorization: `Bearer ${env.secret}` });

describe.each([
  ["GET", GET],
  ["POST", POST],
] as const)("%s /api/cron/refresh-fx", (_verb, handler) => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    process.env.CRON_SECRET = env.secret;
    refreshMock.mockReset();
    captureSpy.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalSecret) process.env.CRON_SECRET = originalSecret;
    else delete process.env.CRON_SECRET;
  });

  it("answers 200 with the through-date and point count when the service stored the fixings, under the fx-refresh:cron limiter identifier (tracer)", async () => {
    const limit = vi
      .spyOn(ratelimit, "checkLimit")
      .mockResolvedValue({ success: true });
    const infoLog = vi.spyOn(console, "info").mockImplementation(() => {});
    refreshMock.mockResolvedValue({
      symbol: "EUR",
      through: "2026-04-02",
      points: 8,
      source: "ecb",
    });
    const res = await handler(authed());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      through: "2026-04-02",
      points: 8,
    });
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledWith(
      ratelimit.adminActionLimiter,
      "fx-refresh:cron",
    );
    expect(routeCaptures()).toHaveLength(0);
    // Dates, counts and the source name only (no rate value, no error value).
    const logged = infoLog.mock.calls.flat().map(String).join(" ");
    expect(logged).toContain("through 2026-04-02");
    expect(logged).toContain("8 points");
    expect(logged).toContain("ecb");
  });

  it("refuses 401 without an Authorization header and never calls the service or the limiter", async () => {
    const limit = vi.spyOn(ratelimit, "checkLimit");
    const res = await handler(makeReq());
    expect(res.status).toBe(401);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("refuses 401 on a wrong Bearer and never consults the limiter", async () => {
    const limit = vi.spyOn(ratelimit, "checkLimit");
    const res = await handler(
      makeReq({ authorization: "Bearer wrong-secret-value-here-pad" }),
    );
    expect(res.status).toBe(401);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("refuses 401 when CRON_SECRET is unset, so the route is never open", async () => {
    delete process.env.CRON_SECRET;
    const limit = vi.spyOn(ratelimit, "checkLimit");
    // "Bearer undefined" is exactly what an unset secret would compare against.
    const res = await handler(makeReq({ authorization: "Bearer undefined" }));
    expect(res.status).toBe(401);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("answers 429 through rateLimitDenyJson when the limiter denies, and never calls the service", async () => {
    vi.spyOn(ratelimit, "checkLimit").mockResolvedValue({
      success: false,
      retryAfter: 42,
    });
    const res = await handler(authed());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(refreshMock).not.toHaveBeenCalled();
    expect(routeCaptures()).toHaveLength(0);
  });

  it("answers 503 (never 429, never 200) when the limiter is misconfigured, never calls the service, and captures once at stage limiter", async () => {
    vi.spyOn(ratelimit, "checkLimit").mockResolvedValue({
      success: false,
      retryAfter: 60,
      reason: "ratelimit_misconfigured",
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handler(authed());
    expect(res.status).toBe(503);
    expect(refreshMock).not.toHaveBeenCalled();
    // The day's refresh was skipped; a non-2xx alone reaches nothing remote, so
    // exactly one limiter capture, tagged FX and never BTC.
    const captures = routeCaptures();
    expect(captures).toHaveLength(1);
    expect(captures[0][1]).toEqual({
      tags: { route: "cron.refresh-fx", stage: "limiter" },
      level: "error",
    });
  });

  it("consumes adminActionLimiter under exactly the one fixed cron identifier", async () => {
    const limit = vi
      .spyOn(ratelimit, "checkLimit")
      .mockResolvedValue({ success: true });
    refreshMock.mockResolvedValue({
      symbol: "EUR",
      through: "2026-12-18",
      points: 3,
      source: "frankfurter",
    });
    await handler(authed());
    expect(limit).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledWith(
      ratelimit.adminActionLimiter,
      "fx-refresh:cron",
    );
  });

  // The one deliberate difference from the BTC route. The ECB publishes no
  // fixing on a weekend or a TARGET holiday, so on this Monday 00:20 UTC run
  // (NOW) the newest fixing is Friday's, 3 days old, and a run after a
  // holiday weekend sees one 4 days old. The service already applied its
  // 4-day rule before answering 200; a route that second-guessed `through`
  // against the calendar (as refresh-benchmark does) would page every weekend.
  it.each([
    ["Friday, 3 days old", "2026-12-18"],
    ["Thursday, 4 days old (the service's limit)", "2026-12-17"],
  ])(
    "answers 200 and does not page when the service's newest fixing is %s (old_but_valid_through)",
    async (_label, through) => {
      vi.spyOn(ratelimit, "checkLimit").mockResolvedValue({ success: true });
      vi.spyOn(console, "info").mockImplementation(() => {});
      refreshMock.mockResolvedValue({
        symbol: "EUR",
        through,
        points: 1,
        source: "ecb",
      });
      const res = await handler(authed());
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, through, points: 1 });
      expect(captureSpy).not.toHaveBeenCalled();
    },
  );

  it("answers 502 (never 200) when the service failed, and logs the error through the seam scrubber", async () => {
    vi.spyOn(ratelimit, "checkLimit").mockResolvedValue({ success: true });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    // The seam scrubber replaces the exact VALUE of every seam secret env var.
    // An error that echoes the service key is the probe: it must reach the log
    // redacted, which only happens if the route passes it through the scrubber.
    const serviceKey = process.env.ANALYTICS_SERVICE_KEY as string;
    refreshMock.mockRejectedValue(
      new Error(
        `Analytics service error 500: FX_REFRESH_FAILED key=${serviceKey}`,
      ),
    );
    const res = await handler(authed());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false });
    expect(errorLog).toHaveBeenCalled();
    const logged = errorLog.mock.calls.flat().map(String).join(" ");
    expect(logged).toContain("refresh-fx");
    expect(logged).not.toContain(serviceKey);
    expect(logged).toContain("<redacted>");
  });

  it("captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag", async () => {
    // WHY: none of the TS-side failure arms (a deadline, an unreachable
    // service, an open breaker, a contract violation) ever reaches the Python
    // service, so its Sentry never sees them. The tag is what makes the alert
    // name FX: a failure tagged `cron.refresh-benchmark` would page as BTC.
    vi.spyOn(ratelimit, "checkLimit").mockResolvedValue({ success: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("Analytics service error 500");
    refreshMock.mockRejectedValue(failure);
    const res = await handler(authed());
    expect(res.status).toBe(502);
    expect(routeCaptures()).toHaveLength(1);
    const [captured, options] = routeCaptures()[0];
    // The ORIGINAL error: `captureToSentry` scrubs it itself.
    expect(captured).toBe(failure);
    expect(options.tags).toEqual({
      route: "cron.refresh-fx",
      stage: "refresh",
    });
    expect(options.level).toBe("error");
    // Every capture this request made carries the FX tag: none the BTC one.
    expect(captureSpy).toHaveBeenCalledTimes(1);
    expect(
      captureSpy.mock.calls.some(
        ([, o]) => o?.tags?.route === "cron.refresh-benchmark",
      ),
    ).toBe(false);
  });
});

describe("refreshFx — through the REAL seam core, transport mocked", () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    captureSpy.mockClear();
    refreshMock.mockReset();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalSecret) process.env.CRON_SECRET = originalSecret;
    else delete process.env.CRON_SECRET;
  });

  const answer200 = (body: Record<string, unknown>) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

  const actualClient = () =>
    vi.importActual<typeof import("@/lib/analytics-client")>(
      "@/lib/analytics-client",
    );

  it("issues exactly one core call on the fx-refresh budget to /api/fx-refresh", async () => {
    const transport = answer200({
      symbol: "EUR",
      through: "2026-12-18",
      points: 3,
      source: "ecb",
    });
    coreSpy.fn?.mockClear();
    const actual = await actualClient();

    const result = await actual.refreshFx();

    expect(result).toEqual({
      symbol: "EUR",
      through: "2026-12-18",
      points: 3,
      source: "ecb",
    });
    expect(coreSpy.fn).not.toBeNull();
    expect(coreSpy.fn).toHaveBeenCalledTimes(1);
    const [budgetKey, path] = coreSpy.fn!.mock.calls[0] as [string, string];
    expect(budgetKey).toBe("fx-refresh");
    expect(path).toBe("/api/fx-refresh");
    // One transport call: the key does not retry (a failed daily refresh pages,
    // and tomorrow's run is the retry).
    expect(transport).toHaveBeenCalledTimes(1);
    expect(String(transport.mock.calls[0][0])).toMatch(/\/api\/fx-refresh$/);
  });

  // `FxRefreshResponseSchema` is the only thing standing between a service 200
  // that is not an EUR refresh and a green cron. Each body below is a 200 the
  // parse must refuse; with the guard loosened the matching case goes green on
  // a refresh that did not happen.
  it.each([
    ["a symbol other than EUR", { symbol: "BTC", through: "2026-12-18", points: 3, source: "ecb" }],
    ["a malformed through", { symbol: "EUR", through: "18/12/2026", points: 3, source: "ecb" }],
    ["no points count", { symbol: "EUR", through: "2026-12-18", source: "ecb" }],
    ["zero points", { symbol: "EUR", through: "2026-12-18", points: 0, source: "ecb" }],
    ["an unknown source", { symbol: "EUR", through: "2026-12-18", points: 3, source: "oanda" }],
  ])("refuses a 200 carrying %s (the contract parse bites)", async (_label, body) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    answer200(body);
    const actual = await actualClient();
    await expect(actual.refreshFx()).rejects.toThrow();
  });

  it("answers 502 from the ROUTE, and captures, when the service's 200 carries symbol BTC", async () => {
    // The same guard end to end: the route's mocked `refreshFx` is pointed at
    // the REAL one, so the only thing between the service's 200 and the cron's
    // answer is the real seam core and the real schema.
    process.env.CRON_SECRET = env.secret;
    vi.spyOn(ratelimit, "checkLimit").mockResolvedValue({ success: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const actual = await actualClient();
    refreshMock.mockImplementation(actual.refreshFx);
    answer200({ symbol: "BTC", through: "2026-12-18", points: 3, source: "ecb" });
    const res = await GET(authed());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false });
    expect(routeCaptures()).toHaveLength(1);
  });
});
