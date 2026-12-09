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
import { createPostgrestPages } from "@/test/helpers/postgrest-pages";

const seeded = vi.hoisted(() => ({
  error: null as { code: string; message: string } | null,
  sentry: [] as Array<{ err: unknown; opts: unknown }>,
  queries: 0,
  capture: Promise.resolve() as Promise<void>,
  // Phase 277 PAGINATE (DEBT-04): when set, `from(...)` is served by the cap-honouring double so the
  // paged LIST reads see a real `max_rows` cap, `.gt` cursor and page-number error. When null, the
  // legacy chain below answers (the `.single()` readers and the error / empty arms).
  pages: null as unknown as { client: { from: (table: string) => unknown } } | null,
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
  chain.gt = () => chain;
  chain.order = () => chain;
  chain.limit = () => chain;
  // `.single()` readers (detail + tearsheet)
  chain.single = () => Promise.resolve({ data: null, error: seeded.error });
  chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
  // LIST reader awaits the builder itself. With no error its answer is an EMPTY page (`[]`), the
  // shape PostgREST gives for "no rows"; a paged read treats `data: null` with no error as a fault.
  chain.then = (onFulfilled: (v: { data: unknown; error: unknown }) => unknown) =>
    Promise.resolve({ data: seeded.error ? null : [], error: seeded.error }).then(onFulfilled);
  return chain;
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => (seeded.pages ? seeded.pages.client.from(table) : buildChain()),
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
  seeded.pages = null;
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
    // an empty page with no error is the mock's "no rows" answer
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
    // an empty page with no error is the mock's "no rows" answer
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
      message:
        "getStrategiesByCategory(crypto-sma) failed: queries.getStrategiesByCategory: page 1 failed: permission denied for table strategies",
    },
    {
      name: "getPopulatedCategorySlugs",
      run: () => getPopulatedCategorySlugs(),
      message:
        "getPopulatedCategorySlugs(published) failed: queries.getPopulatedCategorySlugs: page 1 failed: permission denied for table strategies",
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
      "getStrategiesByCategory(crypto-sma) failed: queries.getStrategiesByCategory: page 1 failed: permission denied for table strategies",
    );
    expect(seeded.sentry).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "[queries.getStrategiesByCategory] scheduling capture via queueMicrotask fallback (non-request scope)",
      ),
    );
  });
});

/**
 * Phase 277 PAGINATE (DEBT-04, T-277-34). Both anonymous list readers cover EVERY published
 * strategy. PostgREST caps an unbounded response at 1000 rows and answers 200, so before this fix
 * a catalogue past 1000 published strategies silently lost its tail: the browse nav missed any
 * category whose strategies all sat past the cap. The oracle is the seed: ids are zero-padded so
 * their uuid-string order is the numeric order, rows 0-1499 carry one slug and rows 1500-2499
 * another, so the second slug exists ONLY past the first 1000 rows.
 */
describe("Phase 277 - the anonymous list readers page past the 1000-row cap", () => {
  const idOf = (i: number) => `70610001-0000-4000-8000-${String(i).padStart(12, "0")}`;
  const catalogue = () => {
    const rows: Record<string, unknown>[] = Array.from({ length: 2500 }, (_, i) => ({
      id: idOf(i),
      status: "published",
      discovery_categories: [{ slug: i < 1500 ? "early" : "late" }],
      strategy_analytics: null,
    }));
    // Published-only: a draft past the cap in a category nothing else carries must not surface.
    rows.push({
      id: idOf(2501),
      status: "draft",
      discovery_categories: [{ slug: "draft-only" }],
      strategy_analytics: null,
    });
    return rows;
  };
  const seedPages = (extra: { call: number; error: { code: string; message: string } } | null = null) => {
    const pages = createPostgrestPages({
      maxRows: 1000,
      tables: { strategies: { rows: catalogue(), ...(extra ? { errorOnCall: extra } : {}) } },
    });
    seeded.pages = pages;
    return pages;
  };

  it("getPopulatedCategorySlugs lists a slug carried only by rows past the first 1000, and no draft-only slug", async () => {
    seedPages();
    const slugs = await getPopulatedCategorySlugs();
    expect([...slugs].sort()).toEqual(["early", "late"]);
  });

  it("getPopulatedCategorySlugs asks for `id` plus the category embed on every page, published-only, in id order", async () => {
    const pages = seedPages();
    await getPopulatedCategorySlugs();
    const calls = pages.calls.filter((c) => c.table === "strategies");
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const call of calls) {
      expect(call.select).toBe("id, discovery_categories!inner(slug)");
      expect(call.filters).toContainEqual(["eq", "status", "published"]);
      expect(call.order).toEqual([["id", true]]);
    }
  });

  it("getStrategiesByCategory returns all 2500 published rows, none of them the draft", async () => {
    seedPages();
    const rows = await getStrategiesByCategory("late");
    expect(rows).toHaveLength(2500);
    expect(rows.some((r) => r.id === idOf(2499))).toBe(true);
    expect(rows.some((r) => r.id === idOf(2501))).toBe(false);
  });

  it.each([
    {
      name: "getStrategiesByCategory",
      run: () => getStrategiesByCategory("late"),
      message:
        /^getStrategiesByCategory\(late\) failed: queries\.getStrategiesByCategory: page 3 failed: canceling statement due to statement timeout$/,
    },
    {
      name: "getPopulatedCategorySlugs",
      run: () => getPopulatedCategorySlugs(),
      message:
        /^getPopulatedCategorySlugs\(published\) failed: queries\.getPopulatedCategorySlugs: page 3 failed: canceling statement due to statement timeout$/,
    },
  ])(
    "$name: a failure on page 3 throws with the PostgREST message and reports its code, never a partial list",
    async ({ name, run, message }) => {
      seedPages({ call: 3, error: { code: "57014", message: "canceling statement due to statement timeout" } });
      const thrown = await run().then(
        () => null,
        (e: unknown) => e,
      );
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toMatch(message);
      expect(seeded.sentry).toHaveLength(1);
      expect(seeded.sentry[0].opts).toEqual({ tags: { op: name, code: "57014" }, level: "error" });
      expect(hold.afterCallbacks).toHaveLength(1);
    },
  );
});
