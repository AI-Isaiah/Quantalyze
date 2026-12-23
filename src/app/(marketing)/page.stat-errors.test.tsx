/**
 * The landing page's one figure: the exact number of published strategies, with its date
 * (Phase 314 D-03; before that, Phase 170.6.1.1 SFH-3, 247 HELD-02 and 285.1 D-06 over three
 * figures, two of which said nothing true and are gone).
 *
 * The contract: a failed read prints no count at all, never a plausible 0; it is logged on
 * every view and reported as ONE held Sentry event, at most one per window; the page itself
 * always renders. The REAL `shouldCaptureNow` is kept on purpose: a stubbed throttle cannot
 * fail, so every window gate below would be vacuous.
 *
 * There is no `@/lib/supabase/admin` mock: a service-role read coming back to this page fails
 * on that module's `server-only` import.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";

const seeded = vi.hoisted(() => ({
  count: null as unknown,
  tables: [] as string[],
  sentry: [] as Array<{ err: unknown; opts: unknown }>,
  capture: Promise.resolve() as Promise<void>,
  afterCallbacks: [] as Array<() => unknown>,
  afterThrows: false,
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

// The held `after()` callback flushes the SDK after the capture settles, so `@sentry/nextjs`
// is mocked with a `flush` whose promise a test can control.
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

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: (table: string) => {
      seeded.tables.push(table);
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.then = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
        Promise.resolve(seeded.count).then(onFulfilled, onRejected);
      return chain;
    },
  }),
}));

import Home from "./page";

const DENIED = { code: "42501", message: "permission denied for table strategies" };

/** The page, once the read behind its figure has settled (the page does not await it). */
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

/** The count line with its non-breaking spaces made plain. */
const line = (): string =>
  (screen.getByTestId("published-count").textContent ?? "").replace(/\u00a0/g, " ");

beforeEach(async () => {
  const { __resetCaptureThrottleForTests } = await import("@/lib/sentry-capture");
  __resetCaptureThrottleForTests();
  seeded.count = { count: 7, error: null };
  seeded.tables = [];
  seeded.sentry = [];
  seeded.capture = Promise.resolve();
  seeded.afterCallbacks = [];
  seeded.afterThrows = false;
  sentryFlush.calls = [];
  sentryFlush.impl = () => Promise.resolve(true);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the published count (314 D-03)", () => {
  it("prints the exact count with its date, and reads nothing but strategies", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T10:00:00Z") });
    await renderHome();
    expect(line()).toBe("7 strategies published as of Dec 23, 2026.");
    expect(seeded.tables).toEqual(["strategies"]);
    expect(seeded.sentry).toHaveLength(0);
  });

  it("says one strategy in the singular and groups thousands", async () => {
    seeded.count = { count: 1, error: null };
    await renderHome();
    expect(line()).toMatch(/^1 strategy published as of /);
    document.body.innerHTML = "";
    seeded.count = { count: 1234, error: null };
    await renderHome();
    expect(line()).toMatch(/^1,234 strategies published as of /);
  });

  // WHY (Phase 310): with Supabase down the read is retried for about 7 s. A visitor must get
  // the headline and the buttons at once.
  it("renders the page while the read is still open, then the count", async () => {
    let answer!: (v: { count: number; error: null }) => void;
    seeded.count = new Promise((resolve) => {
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
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(line()).toBe("");
    await act(async () => {
      answer({ count: 7, error: null });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(line()).toMatch(/^7 strategies published/);
  });

  for (const [name, result, code] of [
    ["a denied read", { count: null, error: DENIED }, "42501"],
    ["an answer with no count and no error", { count: null, error: null }, "none"],
    ["a thrown read", { get count(): number { throw new Error("boom"); }, error: null }, "none"],
  ] as const) {
    it(`${name}: no count, never a 0, and one report`, async () => {
      seeded.count = result;
      await renderHome();
      expect(line()).toBe("");
      expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
      expect(seeded.sentry).toHaveLength(1);
      expect(seeded.sentry[0].opts).toEqual({
        tags: { op: "readPublishedCount", code },
        level: "error",
      });
    });
  }
});

describe("landing capture: one held event per view, at most one per window (Phase 247 HELD-02)", () => {
  it("the capture is handed to after(), and the held work waits until the capture settles", async () => {
    seeded.count = { count: null, error: DENIED };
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
    seeded.count = { count: null, error: DENIED };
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
    seeded.count = { count: null, error: DENIED };
    sentryFlush.impl = () => Promise.reject(new Error("flush blew up"));
    await settledHome();
    await expect(Promise.resolve(seeded.afterCallbacks[0]())).resolves.toBeUndefined();
    expect(sentryFlush.calls).toHaveLength(1);
  });

  it("a second failing view inside the window sends nothing remote, and is still logged", async () => {
    seeded.count = { count: null, error: DENIED };
    const errorSpy = vi.spyOn(console, "error");
    errorSpy.mockClear();
    const logged = () =>
      errorSpy.mock.calls.filter(
        (c) => typeof c[0] === "string" && c[0].includes("read failed:"),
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
    seeded.count = { count: null, error: DENIED };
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
      seeded.count = { count: null, error: DENIED };
      nowSpy.mockReturnValue(t0 + 1_000);
      await settledHome();
      expect(seeded.sentry).toHaveLength(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("outside a request scope the capture falls back to a microtask and warns", async () => {
    seeded.afterThrows = true;
    seeded.count = { count: null, error: DENIED };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await renderHome();
    expect(seeded.sentry).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("queueMicrotask fallback"));
  });
});
