/**
 * Phase 170.6.1.1 (ANONKEYID) review round 1 - SFH-3.
 *
 * The landing page's three social-proof stats are read anonymously. Before this
 * fix every query's `error` was dropped and the `catch` logged nothing, so a
 * 42501 after PR-B's grant revoke turned each stat into a plausible-looking 0
 * with no signal anywhere. The contract: an errored stat is reported to Sentry
 * and renders the page's existing "no value" dash; the page itself still
 * renders (a vanity stat must not take the marketing page down); a stat that
 * was read successfully is untouched.
 *
 * Fixture values (7 strategies, AUM 1.5M + 2.5M, 3 intros) are typed in by hand.
 *
 * Phase 247 HELD-02. `/` is the most-visited anonymous page, so a grant outage
 * must send ONE held Sentry event per view and at most one per window, not one
 * per failed stat per view. The REAL `shouldCaptureNow` is kept on purpose (the
 * `@/lib/sentry-capture` mock is an importActual partial that overrides only
 * `captureToSentry`): a stubbed throttle cannot fail, so every window gate
 * below would be vacuous. The throttle state is reset in `beforeEach`.
 *
 * Phase 285.1 ANONGRANTS (D-06, 2026-12-14). The AUM sum is read through the SERVICE
 * ROLE now (`readLandingAum` in page.tsx), because anon loses column SELECT on
 * `aum` in PR-B. The cap-honouring AUM double therefore sits behind the
 * `@/lib/supabase/admin` mock; the session mock keeps the two head counts and
 * RECORDS every other strategies select so a session-client select naming `aum`
 * is a test failure. `adminThrows` stages the missing-service-key throw, which
 * must dash the AUM stat alone.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";

type Result = { count?: number | null; data?: unknown; error: { code: string; message: string } | null };

const seeded = vi.hoisted(() => ({
  strategiesCount: null as unknown,
  contactCount: null as unknown,
  // Phase 277 PAGINATE (DEBT-04): the AUM read is paged, so it is served by the
  // cap-honouring double (`createPostgrestPages`) from these seeds instead of a
  // single canned result that every page would repeat.
  aumRows: [] as Array<Record<string, unknown>>,
  aumError: null as unknown,
  aumErrorOnCall: undefined as undefined | { call: number; error: unknown },
  maxRows: 1000,
  pages: null as null | { calls: import("@/test/helpers/postgrest-pages").PostgrestCall[] },
  sentry: [] as Array<{ err: unknown; opts: unknown }>,
  capture: Promise.resolve() as Promise<void>,
  afterCallbacks: [] as Array<() => unknown>,
  afterThrows: false,
  // Phase 285.1 D-06: the admin client throws when the service key is missing.
  adminThrows: false,
  // Every non-head strategies select the SESSION client received (its columns).
  sessionStrategySelects: [] as string[],
}));

vi.mock("@/lib/sentry-capture", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sentry-capture")>()),
  captureToSentry: (err: unknown, opts: unknown) => {
    seeded.sentry.push({ err, opts });
    return seeded.capture;
  },
}));

vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (cb: () => unknown) => {
    if (seeded.afterThrows) throw new Error("after was called outside a request scope");
    seeded.afterCallbacks.push(cb);
  },
}));

// The held `after()` callback flushes the SDK after the capture settles (review
// round 1, MD-01 / SFH-F1), so `@sentry/nextjs` is mocked with a `flush` whose
// promise a test can control. The default resolves at once.
const sentryFlush = vi.hoisted(() => ({
  calls: [] as unknown[][],
  impl: (): Promise<boolean> => Promise.resolve(true),
}));

vi.mock("@sentry/nextjs", () => ({
  flush: (...args: unknown[]) => {
    sentryFlush.calls.push(args);
    return sentryFlush.impl();
  },
}));

vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirect");
  },
}));

// Phase 285.1 D-06: the AUM read goes through the service role, so its cap-honouring
// double (`createPostgrestPages`) sits behind the admin mock. `createAdminClient` throws
// the module's own missing-key error when `adminThrows` is set.
vi.mock("@/lib/supabase/admin", async () => {
  const { createPostgrestPages } = await import("@/test/helpers/postgrest-pages");
  return {
    createAdminClient: () => {
      if (seeded.adminThrows) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for admin operations");
      const pages = createPostgrestPages({
        maxRows: seeded.maxRows,
        tables: {
          strategies: {
            rows: seeded.aumRows,
            error: () => seeded.aumError,
            ...(seeded.aumErrorOnCall ? { errorOnCall: seeded.aumErrorOnCall } : {}),
          },
        },
      });
      seeded.pages = pages;
      return pages.client;
    },
  };
});

// withPublishedOnly is applied to a thenable; the mock builder is its own thenable.
// The two COUNT reads (head: true) answer from the canned results. Any OTHER strategies
// select on the session client is RECORDED (its column list) and answers an empty set:
// since Phase 285.1 the anonymous session client must never ask for `aum`.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: (table: string) => {
      let kind: "strategiesCount" | "contactCount" = "contactCount";
      let recorded = false;
      const chain: Record<string, unknown> = {};
      chain.select = (cols: string, opts?: { count?: string; head?: boolean }) => {
        if (table === "strategies" && !opts?.head) {
          seeded.sessionStrategySelects.push(cols);
          recorded = true;
          return chain;
        }
        kind = table === "contact_requests" ? "contactCount" : "strategiesCount";
        return chain;
      };
      chain.eq = () => chain;
      chain.not = () => chain;
      chain.gt = () => chain;
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.then = (onFulfilled: (v: Result) => unknown, onRejected?: (e: unknown) => unknown) =>
        Promise.resolve(
          (recorded ? { count: null, data: [], error: null } : seeded[kind]) as Result,
        ).then(onFulfilled, onRejected);
      return chain;
    },
  }),
}));

import Home from "./page";

const DENIED = { code: "42501", message: "permission denied for table strategies" };
const TIMEOUT_ERR = { code: "57014", message: "canceling statement due to statement timeout" };

/** The page, once the reads behind its figures have settled (they are not awaited by it). */
async function settledHome() {
  const page = await Home();
  await new Promise((r) => setTimeout(r, 0));
  return page;
}

async function renderHome() {
  const page = await settledHome();
  await act(async () => {
    render(page);
  });
}

function statValue(label: string): string {
  const caption = screen.getByText(label);
  return caption.previousElementSibling?.textContent ?? "";
}

beforeEach(async () => {
  const { __resetCaptureThrottleForTests } = await import("@/lib/sentry-capture");
  __resetCaptureThrottleForTests();
  seeded.sentry = [];
  seeded.capture = Promise.resolve();
  seeded.afterCallbacks = [];
  seeded.afterThrows = false;
  sentryFlush.calls = [];
  sentryFlush.impl = () => Promise.resolve(true);
  seeded.strategiesCount = { count: 7, error: null };
  seeded.contactCount = { count: 3, error: null };
  seeded.aumRows = [
    { id: "00000000-0000-4000-8000-000000000001", status: "published", aum: 1_500_000 },
    { id: "00000000-0000-4000-8000-000000000002", status: "published", aum: 2_500_000 },
  ];
  seeded.aumError = null;
  seeded.aumErrorOnCall = undefined;
  seeded.maxRows = 1000;
  seeded.pages = null;
  seeded.adminThrows = false;
  seeded.sessionStrategySelects = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("the page does not wait for its figures (Phase 310)", () => {
  // WHY: with Supabase down the reads are retried for about 7 s. A visitor must get the
  // headline and the buttons at once, and a figure nobody has read yet is a dash, not a 0.
  it("renders the headline and dashes while a read is still open, then the figures", async () => {
    let answer!: (v: { count: number; error: null }) => void;
    seeded.strategiesCount = new Promise((resolve) => {
      answer = resolve;
    });
    const page = await Promise.race([
      Home(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
    ]);
    expect(page, "the page waited for a read that never settled").not.toBeNull();
    await act(async () => {
      render(page);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Quant strategies");
    for (const label of ["Published strategies", "AUM tracked", "Introductions made"]) {
      expect(statValue(label)).toBe("—");
    }
    await act(async () => {
      answer({ count: 7, error: null });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(statValue("Published strategies")).toBe("7+");
    expect(statValue("AUM tracked")).toBe("$4.0M");
  });
});

describe("landing social-proof stats", () => {
  it("renders every stat and reports nothing when all three reads succeed", async () => {
    await renderHome();
    expect(statValue("Published strategies")).toBe("7+");
    expect(statValue("AUM tracked")).toBe("$4.0M");
    expect(statValue("Introductions made")).toBe("3+");
    expect(seeded.sentry).toHaveLength(0);
  });

  // Phase 285.1 D-06 (SC-1). Anon loses column SELECT on `aum` in PR-B, so the
  // anonymous session client must never name it: the sum is the service role's.
  it("285.1: the anonymous session client never names aum on the landing page", async () => {
    await renderHome();
    expect(statValue("AUM tracked")).toBe("$4.0M");
    expect(seeded.sessionStrategySelects.filter((c) => /\baum\b/.test(c))).toEqual([]);
    // the sum really came from the service-role read, not from nowhere
    expect(seeded.pages?.calls.length ?? 0).toBeGreaterThan(0);
  });

  // Phase 285.1 D-06 (T-285.1-07). `createAdminClient()` throws on a missing service
  // key. That must cost the AUM stat alone, not null all three stats.
  it("285.1: a missing service key dashes the AUM stat alone and names stat aum in one held event", async () => {
    seeded.adminThrows = true;
    await renderHome();
    expect(statValue("AUM tracked")).toBe("—");
    expect(statValue("Published strategies")).toBe("7+");
    expect(statValue("Introductions made")).toBe("3+");
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "aum", code: "none" },
      level: "error",
    });
    expect(seeded.afterCallbacks).toHaveLength(1);
  });

  // Phase 277 PAGINATE (DEBT-04). PostgREST answers an unbounded read with the
  // first `max_rows` (1000) rows and `error: null`; the pre-fix read summed those
  // 1000 and showed the figure as the whole headline. 2500 published strategies
  // at 1000 each sum to 2.5M ("$2.5M"); a single capped read would say "$1.0M".
  it("DEBT-04: the AUM headline sums EVERY published strategy when the server caps a response at 1000 rows", async () => {
    seeded.aumRows = Array.from({ length: 2500 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      status: "published",
      aum: 1000,
    }));
    await renderHome();
    expect(statValue("AUM tracked")).toBe("$2.5M");
    expect(statValue("Published strategies")).toBe("7+");
    expect(seeded.sentry).toHaveLength(0);
    // Every page is the published-only, non-null-aum read, keyset-ordered on id.
    const calls = seeded.pages?.calls ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(4); // 3 data pages + 1 empty page
    for (const call of calls) {
      expect(call.select).toBe("id, aum");
      expect(call.filters).toContainEqual(["eq", "status", "published"]);
      expect(call.filters).toContainEqual(["not.is", "aum", null]);
      expect(call.order).toEqual([["id", true]]);
      // The AUM read carries no `count:` option (anon-strategies-projection pins
      // exactly one landing strategies count, and it is the head read).
      expect(call.count).toBeNull();
    }
  });

  it("DEBT-04: an aum page error on page 2 renders the dash (never a partial sum), reports the code, and leaves the other stats alone", async () => {
    seeded.aumRows = Array.from({ length: 2500 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      status: "published",
      aum: 1000,
    }));
    seeded.aumErrorOnCall = { call: 2, error: TIMEOUT_ERR };
    await renderHome();
    expect(statValue("AUM tracked")).toBe("—");
    expect(statValue("Published strategies")).toBe("7+");
    expect(statValue("Introductions made")).toBe("3+");
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "aum", code: "57014" },
      level: "error",
    });
  });

  it("reports a strategies-count 42501 to Sentry, shows the dash, and keeps the other stats", async () => {
    seeded.strategiesCount = { count: null, error: DENIED };
    await renderHome();
    expect(statValue("Published strategies")).toBe("—");
    expect(statValue("AUM tracked")).toBe("$4.0M");
    expect(statValue("Introductions made")).toBe("3+");
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "strategies", code: "42501" },
      level: "error",
    });
  });

  it("reports an AUM read 42501 to Sentry and shows the dash instead of $0", async () => {
    seeded.aumError = DENIED;
    await renderHome();
    expect(statValue("AUM tracked")).toBe("—");
    expect(statValue("Published strategies")).toBe("7+");
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "aum", code: "42501" },
      level: "error",
    });
  });

  it("reports an introductions 42501 to Sentry and shows the dash", async () => {
    seeded.contactCount = { count: null, error: DENIED };
    await renderHome();
    expect(statValue("Introductions made")).toBe("—");
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "intros", code: "42501" },
      level: "error",
    });
  });

  it("captures a thrown read once and still renders the page with dashes", async () => {
    seeded.strategiesCount = { get count(): number { throw new Error("boom"); }, error: null };
    await renderHome();
    expect(statValue("Published strategies")).toBe("—");
    expect(statValue("AUM tracked")).toBe("—");
    expect(statValue("Introductions made")).toBe("—");
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "all" },
      level: "error",
    });
  });
});

describe("landing capture: one held event per view, at most one per window (Phase 247 HELD-02)", () => {
  const STRATEGIES_ERR = { code: "42501", message: "permission denied for table strategies" };
  const INTROS_ERR = { code: "42501", message: "permission denied for table contact_requests" };
  const AUM_ERR = { code: "42501", message: "permission denied for column aum" };
  const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };

  it("one view with three failing stats sends ONE event naming every stat, and logs each stat", async () => {
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    seeded.contactCount = { count: null, error: INTROS_ERR };
    seeded.aumError = AUM_ERR;
    const errorSpy = vi.spyOn(console, "error");
    errorSpy.mockClear();
    await renderHome();
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "strategies,intros,aum", code: "42501" },
      level: "error",
    });
    expect(seeded.sentry[0].err).toBe(STRATEGIES_ERR);
    const statLogs = errorSpy.mock.calls.filter(
      (c) => typeof c[0] === "string" && c[0].includes("read failed:"),
    );
    expect(statLogs).toHaveLength(3);
    expect(statValue("Published strategies")).toBe("—");
    expect(statValue("AUM tracked")).toBe("—");
    expect(statValue("Introductions made")).toBe("—");
  });

  it("the aggregated capture is handed to after(), and the held work waits until the capture settles", async () => {
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    let release!: () => void;
    seeded.capture = new Promise<void>((resolve) => {
      release = resolve;
    });
    await settledHome();
    expect(seeded.afterCallbacks).toHaveLength(1);
    let settled = false;
    const held = Promise.resolve(seeded.afterCallbacks[0]()).then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    release();
    await held;
    expect(settled).toBe(true);
  });

  it("the held work does not settle until Sentry's flush(2000) resolves, and flush starts only after the capture settles (MD-01 / SFH-F1)", async () => {
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    let releaseCapture!: () => void;
    seeded.capture = new Promise<void>((resolve) => {
      releaseCapture = resolve;
    });
    let releaseFlush!: () => void;
    sentryFlush.impl = () =>
      new Promise<boolean>((resolve) => {
        releaseFlush = () => resolve(true);
      });
    await settledHome();
    expect(seeded.afterCallbacks).toHaveLength(1);
    let settled = false;
    const held = Promise.resolve(seeded.afterCallbacks[0]()).then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(sentryFlush.calls).toHaveLength(0);
    releaseCapture();
    await vi.waitFor(() => expect(sentryFlush.calls).toHaveLength(1));
    expect(sentryFlush.calls[0]).toEqual([2000]);
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    releaseFlush();
    await held;
    expect(settled).toBe(true);
  });

  it("a rejecting flush never rejects the held work", async () => {
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    sentryFlush.impl = () => Promise.reject(new Error("flush blew up"));
    await settledHome();
    await expect(Promise.resolve(seeded.afterCallbacks[0]())).resolves.toBeUndefined();
    expect(sentryFlush.calls).toHaveLength(1);
  });

  it("distinct codes are all named: strategies 42501 plus aum 57014 tag code 42501,57014", async () => {
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    seeded.aumError = TIMEOUT;
    await settledHome();
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "strategies,aum", code: "42501,57014" },
      level: "error",
    });
  });

  it("outside a request scope the capture falls back to a microtask, warns, and the stats that read fine still render", async () => {
    seeded.afterThrows = true;
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await renderHome();
    expect(statValue("Published strategies")).toBe("—");
    expect(statValue("AUM tracked")).toBe("$4.0M");
    expect(statValue("Introductions made")).toBe("3+");
    expect(seeded.sentry).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "[marketing.getSocialProofStats] scheduling capture via queueMicrotask fallback (non-request scope)",
      ),
    );
  });

  it("a thrown read hands its one capture to after() too", async () => {
    seeded.strategiesCount = { get count(): number { throw new Error("boom"); }, error: null };
    await settledHome();
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "all" },
      level: "error",
    });
    expect(seeded.afterCallbacks).toHaveLength(1);
  });

  it("a second failing view inside the window sends nothing remote, and still logs every failed stat", async () => {
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    const errorSpy = vi.spyOn(console, "error");
    errorSpy.mockClear();
    const logged = () =>
      errorSpy.mock.calls.filter(
        (c) => typeof c[0] === "string" && c[0].includes("strategies read failed:"),
      ).length;
    const t0 = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      await settledHome();
      expect(seeded.sentry).toHaveLength(1);
      expect(logged()).toBe(1);
      nowSpy.mockReturnValue(t0 + 1_000);
      await settledHome();
      expect(seeded.sentry).toHaveLength(1);
      expect(logged()).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("the first failing view in a window is always sent, and the window re-arms at 60 s", async () => {
    seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
    const t0 = 2_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      await settledHome();
      expect(seeded.sentry).toHaveLength(1);
      nowSpy.mockReturnValue(t0 + 59_999);
      await settledHome();
      expect(seeded.sentry).toHaveLength(1);
      nowSpy.mockReturnValue(t0 + 60_000);
      await settledHome();
      expect(seeded.sentry).toHaveLength(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("a healthy view does not consume the window: the next failing view is still sent", async () => {
    const t0 = 3_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      await settledHome();
      expect(seeded.sentry).toHaveLength(0);
      seeded.strategiesCount = { count: null, error: STRATEGIES_ERR };
      nowSpy.mockReturnValue(t0 + 1_000);
      await settledHome();
      expect(seeded.sentry).toHaveLength(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("a failing stat and a thrown read in one view still send only one event", async () => {
    seeded.aumError = AUM_ERR;
    seeded.strategiesCount = { get count(): number { throw new Error("boom"); }, error: null };
    const errorSpy = vi.spyOn(console, "error");
    errorSpy.mockClear();
    await renderHome();
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getSocialProofStats", stat: "aum", code: "42501" },
      level: "error",
    });
    const threw = errorSpy.mock.calls.filter(
      (c) => typeof c[0] === "string" && c[0].includes("[marketing.getSocialProofStats] read threw:"),
    );
    expect(threw).toHaveLength(1);
    expect(statValue("Published strategies")).toBe("—");
    expect(statValue("AUM tracked")).toBe("—");
    expect(statValue("Introductions made")).toBe("—");
  });
});
