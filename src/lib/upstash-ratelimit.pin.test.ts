import { afterEach, describe, expect, it, vi } from "vitest";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

/**
 * Phase 285 / UPKP-03 — wire-form pin for `@upstash/ratelimit` 2.2.4 and
 * `@upstash/redis` 1.41.1, run against the REAL libraries.
 *
 * WHAT IS PINNED, AND WHY IT LIVES HERE
 * -------------------------------------
 * Since 2.2.4 the limiter's script helper prefixes the key-locking script
 * flag (the first line of the Lua source) ONLY when the client's base URL
 * hostname ends in `.upstash.io` or `.kv.vercel-storage.com`. It does so on
 * the fallback path: it sends EVALSHA first and, when the server answers
 * NOSCRIPT, sends EVAL with the flagged source. For any other host (the
 * redis lane's `http://localhost:8079`) it sends plain EVAL with no flag and
 * no EVALSHA at all, because a real Redis refuses the flag.
 *
 * THE `frontend-seam-redis` LANE CANNOT EXERCISE THE FLAG. Its client URL is
 * localhost, which fails the host gate, so on 2.2.4 the lane stays green
 * while never sending the flag. A green lane is therefore NOT evidence that
 * Upstash accepts it. This file is the forcing point: it proves an
 * Upstash-host client sends EVALSHA then the flagged EVAL, and that a
 * localhost client never sends the flag.
 *
 * FOUNDER READ, WITH ITS CAVEAT (2026-12-07). The founder ran the flagged
 * script and a plain control against a real Upstash instance; both answered
 * `{"result":1}`. Those probes used the repo's local env values, not values
 * read from the production environment. So: a real Upstash instance (the
 * local env's) accepts the flag; that it is PROD's exact instance is not
 * independently confirmed. Never cite this as a PROD measurement.
 *
 * WIRE FORM (measured on the installed client). `Ratelimit` drives the client
 * through its auto-pipeline: one POST to `<base>/pipeline`, a JSON body that
 * is an array of command arrays, and an answer that is an array of
 * `{ result }` or `{ error }` items. Command names go out lower-case
 * (`evalsha`, `eval`). An `{ error: "NOSCRIPT ..." }` item surfaces as a
 * thrown error whose string form contains NOSCRIPT, which is what sends the
 * helper down its EVAL fallback.
 *
 * ORACLE RULE, BINDING. Every expected value below is a hand-typed literal.
 * Nothing is imported from inside the package to build an expectation, so a
 * changed constant in a future release cannot change the oracle with it.
 *
 * A future minor bump that changes any pinned answer must go red here, not in
 * production. Dependabot no longer holds this package.
 *
 * Test hosts and the token are obviously fake. `fetch` is stubbed before each
 * client is built and cleaned up unconditionally in `afterEach`: a leaked
 * global stub is this repo's known CI-only failure cause.
 */

const FLAG_LINE = "#!lua flags=allow-key-locking";

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  commands: unknown[][];
}

type Answer = { result?: unknown; error?: string };

/** Answers still in flight when an arm ends; `afterEach` drains them before unstubbing. */
const inflight: Promise<unknown>[] = [];

/**
 * Stub `fetch` for one test. Every request is recorded and answered per
 * command by `answer`, after `delayMs` (default: immediately). Returns the
 * live record so arms can assert on it.
 */
function stubFetch(answer: (command: unknown[]) => Answer, delayMs = 0): Recorded[] {
  const recorded: Recorded[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: unknown, init: RequestInit) => {
      const commands = JSON.parse(String(init.body)) as unknown[][];
      const headers = init.headers as Record<string, string>;
      recorded.push({
        url: String(url),
        method: String(init.method),
        authorization: headers.authorization ?? headers.Authorization ?? "",
        commands,
      });
      const response = new Promise<Response>((resolve) => {
        setTimeout(
          () =>
            resolve(
              new Response(JSON.stringify(commands.map(answer)), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          delayMs,
        );
      });
      inflight.push(response);
      return response;
    }),
  );
  return recorded;
}

/** NOSCRIPT for EVALSHA, a within-limit sliding-window answer for EVAL. */
function noscriptThenAllow(command: unknown[]): Answer {
  return String(command[0]).toLowerCase() === "evalsha"
    ? { error: "NOSCRIPT No matching script. Please use EVAL." }
    : { result: [4, 5] };
}

function buildLimiter(url: string, timeout?: number) {
  const redis = new Redis({ url, token: "pin-test-token", retry: false });
  return new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "60 s"),
    analytics: false,
    prefix: "pin",
    // `ephemeralCache` is deliberately left at its default, exactly as the
    // seam breaker's limiter leaves it: the cacheBlock arm depends on it.
    ...(timeout === undefined ? {} : { timeout }),
  });
}

/** Vacuity fence: the stub saw traffic, and all of it went to the client's own base URL. */
function expectTrafficToBase(recorded: Recorded[], base: string, arm: string): void {
  expect(recorded.length, `[${arm}] the stubbed fetch was never called`).toBeGreaterThan(0);
  for (const call of recorded) {
    expect(call.url, `[${arm}] a request left the client's own base URL`).toBe(`${base}/pipeline`);
    expect(call.method, `[${arm}] request was not a POST`).toBe("POST");
    expect(call.authorization, `[${arm}] bearer token missing`).toBe("Bearer pin-test-token");
  }
}

afterEach(async () => {
  // Let a deliberately late answer land before the stub goes away, then clean
  // up unconditionally: a stub left behind by a failed arm must not leak.
  await Promise.allSettled(inflight.splice(0));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("@upstash/ratelimit wire form: host-gated key-locking flag", () => {
  it.each([
    ["upstash host", "https://pin-test.upstash.io"],
    ["vercel-storage host", "https://pin-test.kv.vercel-storage.com"],
  ])("[%s] sends EVALSHA, then EVAL carrying the key-locking flag on NOSCRIPT", async (arm, base) => {
    const recorded = stubFetch(noscriptThenAllow);
    const result = await buildLimiter(base).limit("wire-id");

    expectTrafficToBase(recorded, base, arm);
    expect(result.success, `[${arm}] the limiter did not complete`).toBe(true);

    const first = recorded[0]?.commands[0] ?? [];
    expect(
      String(first[0]).toLowerCase(),
      `[${arm}] the first request was not EVALSHA`,
    ).toBe("evalsha");
    expect(
      /^[0-9a-f]{40}$/.test(String(first[1])),
      `[${arm}] the EVALSHA argument was not a 40-hex script hash`,
    ).toBe(true);

    const second = recorded[1]?.commands[0] ?? [];
    expect(
      String(second[0]).toLowerCase(),
      `[${arm}] the request after NOSCRIPT was not EVAL`,
    ).toBe("eval");
    expect(
      String(second[1]).startsWith(FLAG_LINE),
      `[${arm}] the NOSCRIPT fallback EVAL did not carry the key-locking flag`,
    ).toBe(true);
  });

  it("[localhost] sends plain EVAL with no flag and never sends EVALSHA", async () => {
    const base = "http://localhost:8079";
    const recorded = stubFetch(noscriptThenAllow);
    const result = await buildLimiter(base).limit("wire-id");

    expectTrafficToBase(recorded, base, "localhost");
    expect(result.success, "[localhost] the limiter did not complete").toBe(true);

    const names = recorded.flatMap((call) => call.commands.map((c) => String(c[0]).toLowerCase()));
    expect(names.includes("evalsha"), "[localhost] an EVALSHA was sent to a non-Upstash host").toBe(false);
    expect(names[0], "[localhost] the first request was not a plain EVAL").toBe("eval");

    const first = recorded[0]?.commands[0] ?? [];
    expect(
      String(first[1]).startsWith("#!lua"),
      "[localhost] the EVAL source carried a #!lua line, which a real Redis refuses",
    ).toBe(false);

    // The keys `limit()` writes must stay `<prefix>:<identifier>:<window number>`: that is
    // the only shape the reset's digit filter deletes (see the `[reset]` arm). A key with
    // another part would turn the export route's refund into a silent no-op.
    expect(first[2], "[localhost] sliding window no longer sends two keys").toBe(2);
    for (const key of [first[3], first[4]]) {
      expect(
        String(key),
        "[localhost] the limit key is not <prefix>:<identifier>:<window number>",
      ).toMatch(/^pin:wire-id:\d+$/);
    }
  });
});

/**
 * BEHAVIOUR PINS — the 2.2.4 answers this repo's limiter code rests on.
 *
 * Dependabot no longer holds `@upstash/ratelimit`, so future minor bumps will
 * arrive on their own. Three answers are security-relevant decisions in this
 * repo, and each is pinned here against the real library:
 *
 *   1. TIMEOUT SENTINEL. When the store is slower than the limiter's own
 *      `timeout`, `limit()` resolves `success: true` with `limit: 0`,
 *      `remaining: 0`, `reset: 0` and `reason: "timeout"`: let the traffic
 *      through, the counter was unreachable. `LIMITER_TIMEOUT_REASON` in
 *      `src/lib/ratelimit.ts` and the twin branch in `recordSeamFailure`
 *      (`src/lib/resilient-fetch.ts`) discriminate on `reason`, so a changed
 *      reason would turn a fail-open into a spurious breaker trip or a
 *      silently uncounted request.
 *   2. CACHEBLOCK. With the default `ephemeralCache`, a denied identifier is
 *      answered IN MEMORY on the next call, `success: false`,
 *      `reason: "cacheBlock"`, with no request sent. The `breakerLimiter`
 *      docblock in `src/lib/resilient-fetch.ts` builds on that: nothing there
 *      may assume `recordSeamFailure` reaches Redis.
 *   3. RESET. `resetUsedTokens` deletes every window-number key of the
 *      identifier (scan, then delete keys whose remainder is all digits), not a
 *      one-token refund. The never-refund clause in
 *      `src/lib/ratelimit.ts` and the matching note in
 *      `src/app/api/portfolio-optimizer/route.ts` are the reason no route may
 *      call it to give a token back.
 *
 * These arms use the same stubbed-`fetch` seam as the wire-form pins above and
 * the same hand-typed-literal oracle rule.
 */
describe("@upstash/ratelimit behaviour answers the repo's limiter code relies on", () => {
  it("[timeout] a store slower than the limiter timeout answers the fail-open sentinel", async () => {
    const base = "http://localhost:8079";
    // The store answers a within-limit verdict, but 250 ms after a 50 ms timeout.
    const recorded = stubFetch(() => ({ result: [4, 5] }), 250);
    const result = await buildLimiter(base, 50).limit("timeout-id");

    expect(recorded.length, "[timeout] the slow request was never sent").toBeGreaterThan(0);
    expect(
      result,
      "[timeout] the limiter did not answer the hand-typed fail-open sentinel",
    ).toMatchObject({ success: true, limit: 0, remaining: 0, reset: 0, reason: "timeout" });
  });

  it("[default timeout] a limiter built with NO timeout option answers the sentinel at exactly 5000 ms", async () => {
    // `makeLimiter` and `breakerLimiter` both omit `timeout`, so production runs on the
    // library default. 4999 and 5000 are hand-typed, never read from the package.
    vi.useFakeTimers();
    try {
      // The store would answer a within-limit verdict, but only after 10 s.
      const recorded = stubFetch(() => ({ result: [4, 5] }), 10_000);
      let settled = false;
      const pending = buildLimiter("http://localhost:8079")
        .limit("default-timeout-id")
        .finally(() => {
          settled = true;
        });

      await vi.advanceTimersByTimeAsync(4_999);
      expect(recorded.length, "[default timeout] the slow request was never sent").toBeGreaterThan(0);
      expect(settled, "[default timeout] the limiter answered before 5000 ms").toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(settled, "[default timeout] the limiter had not answered by 5000 ms").toBe(true);
      expect(
        await pending,
        "[default timeout] the limiter did not answer the hand-typed fail-open sentinel",
      ).toMatchObject({ success: true, limit: 0, remaining: 0, reset: 0, reason: "timeout" });
    } finally {
      // Let the 10 s store answer land (pass or fail) so `afterEach` can drain it.
      await vi.runAllTimersAsync();
      vi.useRealTimers();
    }
  });

  it("[cacheBlock] a second call for an already-denied identifier is answered in memory", async () => {
    const base = "https://pin-test.upstash.io";
    // NOSCRIPT for EVALSHA, then an over-limit sliding-window answer for EVAL.
    const recorded = stubFetch((command) =>
      String(command[0]).toLowerCase() === "evalsha"
        ? { error: "NOSCRIPT No matching script. Please use EVAL." }
        : { result: [-1, 5] },
    );
    const limiter = buildLimiter(base);

    const first = await limiter.limit("deny-id");
    expect(first.success, "[cacheBlock] the over-limit answer did not deny").toBe(false);
    expect(first.reason, "[cacheBlock] the first denial must reach the store, not the cache").toBeUndefined();
    const sentAfterFirst = recorded.length;
    expect(sentAfterFirst, "[cacheBlock] the first call sent no request").toBeGreaterThan(0);

    const second = await limiter.limit("deny-id");
    expect(second.success, "[cacheBlock] the second call was not denied").toBe(false);
    expect(
      second.reason,
      "[cacheBlock] the second call was not answered from the in-memory block",
    ).toBe("cacheBlock");
    expect(second.limit, "[cacheBlock] the cached denial lost the real limit").toBe(5);
    expect(second.remaining, "[cacheBlock] the cached denial reported tokens left").toBe(0);
    expect(
      recorded.length,
      "[cacheBlock] the second call reached the store; it must be answered in memory",
    ).toBe(sentAfterFirst);
  });

  it("[reset] resetUsedTokens scans the identifier's keys and deletes only window-number ones", async () => {
    const base = "http://localhost:8079";
    const recorded = stubFetch(() => ({ result: 0 }));
    await buildLimiter(base).resetUsedTokens("reset-id");

    expectTrafficToBase(recorded, base, "reset");
    const commands = recorded.flatMap((call) => call.commands);
    expect(commands.length, "[reset] resetUsedTokens did not send exactly one scripted command").toBe(1);

    const command = commands[0] ?? [];
    expect(String(command[0]).toLowerCase(), "[reset] the reset was not a scripted EVAL").toBe("eval");
    expect(
      command[3],
      "[reset] the key argument was not the wildcard over the identifier's whole window",
    ).toBe("pin:reset-id:*");
    // 2.2.4 deletes a scanned key only when it is this prefix followed by all digits
    // (a window number). Without this filter, or with a changed one, the export
    // route's refund could resolve without deleting anything. Two assertions pin it:
    // the ARGV start prefix below, and the digit filter in the script source. The
    // shape of the keys `limit()` writes is pinned in the `[localhost]` wire arm.
    expect(
      command[2],
      "[reset] the key count was not the one wildcard pattern",
    ).toBe(1);
    expect(
      command[4],
      "[reset] the start-prefix filter that limits the delete to window-number keys changed",
    ).toBe("pin:reset-id:");
    expect(
      String(command[1]),
      "[reset] the script no longer limits the delete to a number-only remainder",
    ).toContain('string.match(string.sub(key, #start + 1), "^%d+$")');
  });
});
