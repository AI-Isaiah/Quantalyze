/**
 * Phase 170.6.1.1 (ANONKEYID) review round 1 - WR-01 / SFH-1 / SFH-2.
 *
 * WHY THIS FILE EXISTS. PR-B revokes the anon column grant on `strategies`. From
 * then on a PostgREST 42501 on any of the three anonymous readers is an
 * EXPECTED class of failure (a column added to the projection without a grant, a
 * wildcard regression). Before this fix each reader collapsed that error into a
 * value the page renders as a normal state:
 *
 *   getStrategiesByCategory -> [] (an empty category, no Sentry)
 *   getPublicStrategyDetail -> null (a 404 and a "not found" unfurl, no log; deleted in 196 plan 14)
 *   getFactsheetDetail      -> null (a 404 tearsheet, no log)
 *
 * so the outage was invisible and indistinguishable from "no such strategy".
 * The contract pinned here: a genuine "no row" (PGRST116) stays a quiet null,
 * and EVERY other error is captured to Sentry and THROWN so the route's error
 * boundary engages instead of a fake empty page.
 *
 * The error shape is a real PostgREST permission failure (code 42501), typed in
 * by hand, never derived from the code under test.
 *
 * Phase 247 HELD-01. The capture is also HELD through `after()` before the
 * throw: a discarded capture chain can be reaped on a serverless cold finish,
 * so the tagged `{op, code}` event would be lost exactly when the outage is
 * worst. The `@/lib/sentry-capture` stub therefore RETURNS a promise, because
 * the non-request-scope fallback calls `.catch` on it; a stub returning
 * undefined would turn the hold into an unhandled TypeError rather than a
 * named-arm failure.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const seeded = vi.hoisted(() => ({
  error: null as { code: string; message: string } | null,
  sentry: [] as Array<{ err: unknown; opts: unknown }>,
  queries: 0,
  capture: Promise.resolve() as Promise<void>,
}));

vi.mock("@/lib/sentry-capture", () => ({
  captureToSentry: (err: unknown, opts: unknown) => {
    seeded.sentry.push({ err, opts });
    return seeded.capture;
  },
}));

const hold = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => unknown>,
  afterThrows: false,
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

vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (cb: () => unknown) => {
    if (hold.afterThrows) throw new Error("after was called outside a request scope");
    hold.afterCallbacks.push(cb);
  },
}));

const buildChain = () => {
  seeded.queries += 1;
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.order = () => chain;
  chain.limit = () => chain;
  // `.single()` readers (detail + tearsheet)
  chain.single = () => Promise.resolve({ data: null, error: seeded.error });
  chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
  // LIST reader awaits the builder itself
  chain.then = (onFulfilled: (v: { data: unknown; error: unknown }) => unknown) =>
    Promise.resolve({ data: null, error: seeded.error }).then(onFulfilled);
  return chain;
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => buildChain(),
    rpc: async () => ({ data: [], error: null }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => buildChain(),
    rpc: async () => ({ data: [], error: null }),
  }),
}));

import { getStrategiesByCategory, getFactsheetDetail, getPopulatedCategorySlugs } from "./queries";

const PERMISSION_DENIED = { code: "42501", message: "permission denied for table strategies" };
// What PostgREST answers when a non-UUID string is compared to a uuid column.
const INVALID_UUID = {
  code: "22P02",
  message: 'invalid input syntax for type uuid: "not-a-uuid"',
};
const STRATEGY_ID = "3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c";
const NO_ROW = {
  code: "PGRST116",
  message: "JSON object requested, multiple (or no) rows returned",
};

beforeEach(() => {
  seeded.error = null;
  seeded.sentry = [];
  seeded.queries = 0;
  seeded.capture = Promise.resolve();
  hold.afterCallbacks.length = 0;
  hold.afterThrows = false;
  sentryFlush.calls = [];
  sentryFlush.impl = () => Promise.resolve(true);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("getStrategiesByCategory - a read error is not an empty category", () => {
  it("throws on a 42501 and reports it to Sentry with the op and the code", async () => {
    seeded.error = PERMISSION_DENIED;
    await expect(getStrategiesByCategory("crypto-sma")).rejects.toThrow(
      /getStrategiesByCategory.*crypto-sma.*failed/,
    );
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getStrategiesByCategory", code: "42501" },
      level: "error",
    });
  });

  it("still returns [] and stays quiet for a genuinely empty category", async () => {
    seeded.error = null;
    // data: null with no error is the mock's "no rows" answer
    await expect(getStrategiesByCategory("crypto-sma")).resolves.toEqual([]);
    expect(seeded.sentry).toHaveLength(0);
  });
});

describe("getPopulatedCategorySlugs - a read error is not an empty category (Phase 208 D-02)", () => {
  it("throws on a 42501 and reports it to Sentry with the op and the code", async () => {
    seeded.error = PERMISSION_DENIED;
    await expect(getPopulatedCategorySlugs()).rejects.toThrow(
      /getPopulatedCategorySlugs.*failed/,
    );
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getPopulatedCategorySlugs", code: "42501" },
      level: "error",
    });
  });

  it("still returns [] and stays quiet for a genuinely empty read", async () => {
    seeded.error = null;
    // data: null with no error is the mock's "no rows" answer
    await expect(getPopulatedCategorySlugs()).resolves.toEqual([]);
    expect(seeded.sentry).toHaveLength(0);
  });
});

describe("getFactsheetDetail - a read error is not a 404", () => {
  it("resolves a non-UUID id to null with no query and no Sentry event (a truncated share link is a 404, not an outage)", async () => {
    // Were it queried, the database would answer 22P02, which is not PGRST116.
    seeded.error = INVALID_UUID;
    await expect(getFactsheetDetail("not-a-uuid")).resolves.toBeNull();
    expect(seeded.queries).toBe(0);
    expect(seeded.sentry).toHaveLength(0);
  });

  it("throws on a 42501 and reports it to Sentry", async () => {
    seeded.error = PERMISSION_DENIED;
    await expect(getFactsheetDetail(STRATEGY_ID)).rejects.toThrow(
      /getFactsheetDetail.*3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c.*failed/,
    );
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({
      tags: { op: "getFactsheetDetail", code: "42501" },
      level: "error",
    });
  });

  it("returns null and stays quiet for PGRST116 (no such published strategy)", async () => {
    seeded.error = NO_ROW;
    await expect(getFactsheetDetail(STRATEGY_ID)).resolves.toBeNull();
    expect(seeded.sentry).toHaveLength(0);
  });
});

describe("failAnonRead holds its capture before the throw (Phase 247 HELD-01)", () => {
  it("failAnonRead hands its one capture to after() before the throw, and the held work waits until the capture settles", async () => {
    seeded.error = PERMISSION_DENIED;
    let release!: () => void;
    seeded.capture = new Promise<void>((resolve) => {
      release = resolve;
    });
    await expect(getStrategiesByCategory("crypto-sma")).rejects.toThrow();
    expect(seeded.sentry).toHaveLength(1);
    // failAnonRead runs nothing after its throw, so a recorded callback was
    // scheduled before it.
    expect(hold.afterCallbacks).toHaveLength(1);
    let settled = false;
    const held = Promise.resolve(hold.afterCallbacks[0]()).then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    release();
    await held;
    expect(settled).toBe(true);
  });

  it("the held work does not settle until Sentry's flush(2000) resolves, and flush starts only after the capture settles (MD-01 / SFH-F1)", async () => {
    seeded.error = PERMISSION_DENIED;
    let releaseCapture!: () => void;
    seeded.capture = new Promise<void>((resolve) => {
      releaseCapture = resolve;
    });
    let releaseFlush!: () => void;
    sentryFlush.impl = () =>
      new Promise<boolean>((resolve) => {
        releaseFlush = () => resolve(true);
      });
    await expect(getStrategiesByCategory("crypto-sma")).rejects.toThrow();
    expect(hold.afterCallbacks).toHaveLength(1);
    let settled = false;
    const held = Promise.resolve(hold.afterCallbacks[0]()).then(() => {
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
    seeded.error = PERMISSION_DENIED;
    sentryFlush.impl = () => Promise.reject(new Error("flush blew up"));
    await expect(getStrategiesByCategory("crypto-sma")).rejects.toThrow();
    await expect(Promise.resolve(hold.afterCallbacks[0]())).resolves.toBeUndefined();
    expect(sentryFlush.calls).toHaveLength(1);
  });

  const READERS = [
    {
      name: "getStrategiesByCategory",
      run: () => getStrategiesByCategory("crypto-sma"),
      message: "getStrategiesByCategory(crypto-sma) failed: permission denied for table strategies",
    },
    {
      name: "getPopulatedCategorySlugs",
      run: () => getPopulatedCategorySlugs(),
      message: "getPopulatedCategorySlugs(published) failed: permission denied for table strategies",
    },
    {
      name: "getFactsheetDetail",
      run: () => getFactsheetDetail(STRATEGY_ID),
      message:
        "getFactsheetDetail(3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c) failed: permission denied for table strategies",
    },
  ];

  it.each(READERS)("$name: one capture, one held after() callback, and the same Error as before", async ({ name, run, message }) => {
    seeded.error = PERMISSION_DENIED;
    const thrown = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(thrown).toBeInstanceOf(Error);
    expect(Object.getPrototypeOf(thrown)).toBe(Error.prototype);
    expect((thrown as Error).message).toBe(message);
    expect(seeded.sentry).toHaveLength(1);
    expect(seeded.sentry[0].opts).toEqual({ tags: { op: name, code: "42501" }, level: "error" });
    expect(hold.afterCallbacks).toHaveLength(1);
  });

  it("outside a request scope the read still throws its own error, captures once, and warns through the microtask fallback", async () => {
    seeded.error = PERMISSION_DENIED;
    hold.afterThrows = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(getStrategiesByCategory("crypto-sma")).rejects.toThrow(
      "getStrategiesByCategory(crypto-sma) failed: permission denied for table strategies",
    );
    expect(seeded.sentry).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "[queries.getStrategiesByCategory] scheduling capture via queueMicrotask fallback (non-request scope)",
      ),
    );
  });
});
