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

/**
 * Stub `fetch` for one test. Every request is recorded and answered per
 * command by `answer`. Returns the live record so arms can assert on it.
 */
function stubFetch(answer: (command: unknown[]) => Answer): Recorded[] {
  const recorded: Recorded[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init: RequestInit) => {
      const commands = JSON.parse(String(init.body)) as unknown[][];
      const headers = init.headers as Record<string, string>;
      recorded.push({
        url: String(url),
        method: String(init.method),
        authorization: headers.authorization ?? headers.Authorization ?? "",
        commands,
      });
      return new Response(JSON.stringify(commands.map(answer)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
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

function buildLimiter(url: string) {
  const redis = new Redis({ url, token: "pin-test-token", retry: false });
  return new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "60 s"),
    analytics: false,
    prefix: "pin",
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

afterEach(() => {
  // Unconditional: a stub left behind by a failed arm must not leak.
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
  });
});
