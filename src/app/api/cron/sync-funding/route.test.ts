import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import type { NextRequest } from "next/server";
import { createPostgrestPages } from "@/test/helpers/postgrest-pages";

// `import "server-only"` throws in jsdom (Vitest's default test env). Mock it
// so the server-route modules under test can still be imported.
vi.mock("server-only", () => ({}));

// Cron requests don't have a real Next.js header context here. Stub the
// correlation-id helper to a fixed UUID so the regression test below can
// assert exact-match propagation into compute_jobs.metadata.
const TEST_CORRELATION_ID = "ccccccc1-cccc-4ccc-8ccc-cccccccccccc";
vi.mock("@/lib/correlation-id", () => ({
  getCorrelationId: vi.fn(async () => TEST_CORRELATION_ID),
  CORRELATION_HEADER: "x-correlation-id",
}));

/**
 * Cron route handler tests for /api/cron/sync-funding.
 *
 * Tests: auth guard (missing secret, wrong bearer), fetch error → 500,
 * empty strategies → {enqueued:0}, happy N strategies → N enqueues,
 * rpc failure collects in errors array. Both GET and POST delegate to the
 * same handler, so the suite is parameterized across verbs.
 *
 * Added for review finding I1: the original PR shipped without a test file.
 */

/**
 * Phase 277 PAGINATE (DEBT-04). The `strategies` read is paged under PostgREST's
 * `max_rows`, so the admin client's `from` is the cap-honouring double
 * (`createPostgrestPages`): it answers at most `maxRows` rows per response with
 * `error: null`, exactly like the server, and a sweep that still reads once
 * enqueues a prefix and goes RED. Seeded rows already satisfy the embedded
 * `api_keys.*` filters (the double records them and does not apply them).
 */
type StrategyRow = { id: string };

/** Canonical lowercase uuids in ascending order, so JS and PostgreSQL agree. */
function strategyRows(n: number): StrategyRow[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  }));
}

function pagesAdmin(
  rows: StrategyRow[],
  rpc: ReturnType<typeof vi.fn>,
  opts: {
    maxRows?: number;
    error?: unknown;
    errorOnCall?: { call: number; error: unknown };
  } = {},
) {
  const pages = createPostgrestPages({
    maxRows: opts.maxRows ?? 1000,
    tables: {
      strategies: {
        rows,
        ...(opts.error !== undefined ? { error: () => opts.error } : {}),
        ...(opts.errorOnCall ? { errorOnCall: opts.errorOnCall } : {}),
      },
    },
  });
  vi.doMock("@/lib/supabase/admin", () => ({
    createAdminClient: () => ({ from: pages.client.from, rpc }),
  }));
  return pages;
}

function makeReq(headers: Record<string, string> = {}): NextRequest {
  return {
    headers: {
      get: (key: string) => headers[key.toLowerCase()] ?? null,
    },
  } as unknown as NextRequest;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe.each([
  ["GET"],
  ["POST"],
] as const)("%s /api/cron/sync-funding", (_verb) => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    process.env.CRON_SECRET = "cron-secret-at-least-16-chars";
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    if (originalSecret) process.env.CRON_SECRET = originalSecret;
    else delete process.env.CRON_SECRET;
  });

  async function getHandler(verb: string) {
    const mod = await import("./route");
    return verb === "GET" ? mod.GET : mod.POST;
  }

  it("returns 401 when CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    const handler = await getHandler(_verb);
    const res = await handler(makeReq({ authorization: "Bearer anything" }));
    expect(res.status).toBe(401);
  });

  it("returns 401 when the Authorization header is missing", async () => {
    const handler = await getHandler(_verb);
    const res = await handler(makeReq());
    expect(res.status).toBe(401);
  });

  it("returns 401 when the Authorization header is wrong", async () => {
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: "Bearer wrong-secret-value-here-pad" }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 500 when the strategy fetch errors", async () => {
    const rawDbMessage = "permission denied for table strategies";
    const rpc = vi.fn();
    pagesAdmin([], rpc, { error: { message: rawDbMessage } });
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBeTruthy();
    // M-0916: the raw PostgREST message (schema/column/constraint names) must
    // NOT leak into the response body — only a stable code. Reverting the fix
    // (returning the raw message) fails this.
    expect(body.error).toBe("strategy_fetch_failed");
    expect(JSON.stringify(body)).not.toContain(rawDbMessage);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns the unified envelope (enqueued/failed/total_candidates, no skipped) when there are no strategies", async () => {
    pagesAdmin([], vi.fn());
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    // M-0913/M-0915: empty path must carry the SAME flat shape as the
    // populated path, not the legacy `{enqueued:0, skipped:0}`. Reverting the
    // fix (the orphan `skipped` field / missing failed+total_candidates) fails
    // these assertions.
    expect(body.enqueued).toBe(0);
    expect(body.failed).toBe(0);
    expect(body.total_candidates).toBe(0);
    expect(body).not.toHaveProperty("skipped");
  });

  it("enqueues one job per strategy on the happy path", async () => {
    const strategies = [{ id: "strat-a" }, { id: "strat-b" }];
    const rpcMock = vi.fn().mockImplementation(() =>
      Promise.resolve({ data: "job", error: null }),
    );
    pagesAdmin(strategies, rpcMock);
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.enqueued).toBe(2);
    expect(body.total_candidates).toBe(2);

    // Phase 18 forensic thread (Day-2 Bug #1 follow-up): every enqueue in a
    // cron batch shares one correlation_id so compute_jobs.metadata stays
    // joinable. Without the route's getCorrelationId() thread, p_metadata
    // would be missing entirely and this assertion would fail.
    expect(rpcMock).toHaveBeenCalledTimes(2);
    for (const call of rpcMock.mock.calls) {
      expect(call[0]).toBe("enqueue_compute_job");
      expect(call[1]).toMatchObject({
        p_kind: "sync_funding",
        p_metadata: { correlation_id: TEST_CORRELATION_ID },
      });
    }
  });

  // --- Phase 277 PAGINATE (DEBT-04): the sweep must cover EVERY candidate ----
  //
  // PostgREST answers an unbounded read with the first `max_rows` (1000) rows
  // and `error: null`. The pre-fix route read once, so with 2500 candidates it
  // enqueued 1000 and reported `total_candidates: 1000`. The double caps every
  // response at 1000, so that shape goes RED here.
  it("DEBT-04: enqueues ALL 2500 candidates when the server caps a response at 1000 rows", async () => {
    const strategies = strategyRows(2500);
    const rpcMock = vi.fn().mockImplementation(() =>
      Promise.resolve({ data: "job", error: null }),
    );
    const pages = pagesAdmin(strategies, rpcMock, { maxRows: 1000 });
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total_candidates).toBe(2500);
    expect(body.enqueued).toBe(2500);
    expect(body.failed).toBe(0);
    expect(rpcMock).toHaveBeenCalledTimes(2500);
    // Every candidate was enqueued exactly once.
    const enqueuedIds = new Set(
      rpcMock.mock.calls.map((c) => (c[1] as { p_strategy_id: string }).p_strategy_id),
    );
    expect(enqueuedIds.size).toBe(2500);

    // Every logged page carries the route's select string and BOTH embedded
    // filters, so a page that dropped `is_active` or widened the IN list would
    // enqueue spend for revoked keys.
    expect(pages.calls.length).toBeGreaterThanOrEqual(4); // 3 data pages + 1 empty page
    for (const call of pages.calls) {
      expect(call.select).toBe("id, api_keys!inner(exchange, is_active)");
      expect(call.filters).toContainEqual(["eq", "api_keys.is_active", true]);
      const inFilter = call.filters.find(([op]) => op === "in");
      expect(inFilter?.[1]).toBe("api_keys.exchange");
      expect([...(inFilter?.[2] as string[])].sort()).toEqual(["binance", "bybit", "okx"]);
      expect(call.order).toEqual([["id", true]]);
    }
  });

  // WR-04: the drained set can be up to 100,000 rows; firing every enqueue RPC at once is a burst
  // on PostgREST and the pooler inside one invocation. At most 50 may be in flight, and the
  // envelope counts must be unchanged.
  it("WR-04: never has more than 50 enqueue RPCs in flight, and the envelope counts are unchanged", async () => {
    let inFlight = 0;
    let peak = 0;
    const rpcMock = vi.fn().mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 0));
      inFlight -= 1;
      return { data: "job", error: null };
    });
    pagesAdmin(strategyRows(2500), rpcMock, { maxRows: 1000 });
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ enqueued: 2500, failed: 0, total_candidates: 2500 });
    expect(rpcMock).toHaveBeenCalledTimes(2500);
    expect(peak).toBe(50);
  });

  it("DEBT-04: a page error on the SECOND page answers 500 strategy_fetch_failed and enqueues nothing", async () => {
    const rawDbMessage = "canceling statement due to statement timeout";
    const rpcMock = vi.fn();
    pagesAdmin(strategyRows(2500), rpcMock, {
      maxRows: 1000,
      errorOnCall: { call: 2, error: { message: rawDbMessage } },
    });
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    // Never a prefix: the first page read fine, and still nothing is enqueued.
    expect(body).toEqual({ error: "strategy_fetch_failed" });
    expect(JSON.stringify(body)).not.toContain(rawDbMessage);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("returns 500 when EVERY enqueue fails (G14-005 fail-loud)", async () => {
    const strategies = [{ id: "strat-a" }, { id: "strat-b" }];
    pagesAdmin(
      strategies,
      vi.fn().mockImplementation(() =>
        Promise.resolve({ data: null, error: { message: "queue down" } }),
      ),
    );
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.enqueued).toBe(0);
    expect(body.failed).toBe(2);
    expect(body.total_candidates).toBe(2);
    expect(Array.isArray(body.errors)).toBe(true);
  });

  it("collects rpc failures in the errors array", async () => {
    const strategies = [{ id: "strat-a" }, { id: "strat-b" }];
    let rpcCall = 0;
    pagesAdmin(
      strategies,
      vi.fn().mockImplementation(() => {
        rpcCall += 1;
        if (rpcCall === 1)
          return Promise.resolve({
            data: null,
            error: { message: "FK violation" },
          });
        return Promise.resolve({ data: "job-2", error: null });
      }),
    );
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.enqueued).toBe(1);
    expect(body.failed).toBe(1);
    expect(Array.isArray(body.errors)).toBe(true);
    expect(body.errors[0]).toContain("strat-a");
    // M-0916: the raw RPC error ("FK violation") must NOT leak into the
    // per-row errors array — only the strategy id + a stable code. Reverting
    // the fix (pushing result.value.error.message) fails this.
    expect(body.errors[0]).not.toContain("FK violation");
    expect(body.errors[0]).toContain("enqueue_failed");
  });

  // --- H-1091: RPC resolves {data:null, error:null} — must NOT vanish -------
  //
  // route.ts increments `enqueued` only when result.value.data is truthy.
  // If enqueue_compute_job is replaced by a void/null-returning shim, the row
  // resolves with neither data nor error. The original code had no else, so
  // such a row was counted as NEITHER enqueued NOR failed — total_candidates
  // !== enqueued + failed was the only signal and nothing logged it. The fix
  // adds an explicit else that counts it failed + logs. This test asserts the
  // accounting identity holds and 500 fires on an all-null batch.
  it("H-1091: counts {data:null, error:null} as a failure, not a silent drop", async () => {
    const strategies = [{ id: "strat-a" }, { id: "strat-b" }];
    pagesAdmin(
      strategies,
      // void-returning shim: resolves with neither data nor error.
      vi.fn().mockImplementation(() =>
        Promise.resolve({ data: null, error: null }),
      ),
    );
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    const body = await res.json();
    // Accounting identity must hold — no row may vanish.
    expect(body.enqueued + body.failed).toBe(body.total_candidates);
    expect(body.enqueued).toBe(0);
    expect(body.failed).toBe(2);
    // The load-bearing assertions for the H-1091 fix are `failed===2` and the
    // accounting identity above: WITHOUT the else branch a {data:null,error:null}
    // row is counted as neither enqueued nor failed, so failed would be 0 and
    // enqueued+failed (0) !== total_candidates (2). The 500 below is NOT the
    // distinguishing signal — allFailed (rows>0 && enqueued===0) already fires it
    // at enqueued=0 even pre-fix — but it's asserted as a behavioral guard.
    expect(res.status).toBe(500);
    expect(Array.isArray(body.errors)).toBe(true);
    expect(body.errors[0]).toContain("strat-a");
  });

  // --- L-0050: errors[] is truncated to 5 — errors_total flags it ----------
  //
  // route.ts caps `errors` at 5 entries. With > 5 failures a consumer sees
  // errors.length===5 / failed===N and can't tell how many are missing. The
  // fix adds `errors_total` so truncation is detectable from the envelope.
  it("L-0050: exposes errors_total when the errors array is truncated", async () => {
    const strategies = Array.from({ length: 7 }, (_, i) => ({
      id: `strat-${i}`,
    }));
    pagesAdmin(
      strategies,
      vi.fn().mockImplementation(() =>
        Promise.resolve({ data: null, error: { message: "queue down" } }),
      ),
    );
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    const body = await res.json();
    expect(body.failed).toBe(7);
    // Array is capped at 5...
    expect(body.errors).toHaveLength(5);
    // ...but errors_total reveals the true count so truncation is visible.
    expect(body.errors_total).toBe(7);
    expect(body.errors_total).toBeGreaterThan(body.errors.length);
  });

  // --- H-1090: Promise.allSettled rejected branch (thrown RPC promise) -----
  //
  // route.ts handles `result.status === "rejected"` — the RPC promise
  // itself THREW (network blip), distinct from `result.value.error` (the RPC
  // resolved with a Postgres error). The existing failure tests above only
  // exercise the resolved-with-error path. This case forces the rpc mock to
  // REJECT so the route's `result.reason instanceof Error ? ... : String(...)`
  // message-extraction branch runs and the human-readable reason lands in
  // errors[] for incident response. Without that branch a thrown rejection
  // would be invisible to Vercel cron alerting.
  it("H-1090: collects thrown promise rejections in the errors array", async () => {
    const strategies = [{ id: "strat-a" }, { id: "strat-b" }];
    pagesAdmin(
      strategies,
      // RPC promise itself rejects (e.g. fetch/network failure) — NOT a
      // resolved {data:null, error} envelope.
      vi.fn().mockImplementation(() =>
        Promise.reject(new Error("network blip")),
      ),
    );
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    // All N rejected → fail-loud 500 (G14-005), failed=2, and the reason
    // string is preserved in errors[] (not swallowed / misformatted).
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.enqueued).toBe(0);
    expect(body.failed).toBe(2);
    expect(Array.isArray(body.errors)).toBe(true);
    expect(body.errors[0]).toContain("network blip");
    expect(body.errors[0]).toContain("strat-a");
  });

  // --- H-1092: is_active filter + PERP_EXCHANGES IN list + !inner join -----
  //
  // The handler pre-filters strategies via
  //   .eq("api_keys.is_active", true).in("api_keys.exchange", [...PERP])
  // on a `api_keys!inner(...)` join so revoked keys / unsupported exchanges
  // never reach the per-row enqueue loop. Each spurious enqueue spends a
  // compute job (billing-adjacent). A mock that ignores eq/in args would let a
  // regression dropping the is_active filter or widening the IN list pass
  // silently, so the double's call log is asserted against the exact contract,
  // including the !inner select string.
  it("H-1092: asserts is_active filter, PERP_EXCHANGES IN list, and !inner join", async () => {
    const pages = pagesAdmin([], vi.fn());
    const handler = await getHandler(_verb);
    const res = await handler(
      makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
    );
    expect(res.status).toBe(200);

    // An empty candidate set is one empty page: exactly one execution.
    expect(pages.calls).toHaveLength(1);
    const [call] = pages.calls;

    // is_active filter MUST be applied — dropping it would enqueue sync for
    // revoked keys.
    expect(call.filters).toContainEqual(["eq", "api_keys.is_active", true]);

    // IN list MUST be EXACTLY the funding-eligible perp exchanges (Pitfall 2):
    // an exact-set assertion (not arrayContaining) so a deribit leak into the
    // cron filter — e.g. PERP_EXCHANGES re-derived from the widened
    // SUPPORTED_EXCHANGES — FAILS here instead of passing silently. Widening it
    // to deribit would crash the downstream worker (funding_fetch ValueError).
    const inFilters = call.filters.filter(([op]) => op === "in");
    expect(inFilters).toHaveLength(1);
    expect(inFilters[0][1]).toBe("api_keys.exchange");
    expect([...(inFilters[0][2] as string[])].sort()).toEqual(["binance", "bybit", "okx"]);

    // The inner-join contract: a future drop of `!inner` (which would let
    // strategies without an active perp key through) must fail this.
    expect(call.select).toContain("api_keys!inner");
  });
});
