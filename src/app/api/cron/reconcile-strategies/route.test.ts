import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import type { NextRequest } from "next/server";
import { createPostgrestPages } from "@/test/helpers/postgrest-pages";

/**
 * Cron route handler tests for /api/cron/reconcile-strategies. Mirrors the
 * sibling sync-funding test file: same auth + fetch-error + empty + happy +
 * rpc-error coverage, plus the Phase 18 forensic correlation_id thread
 * (Day-2 Bug #1 follow-up) that ensures every enqueue in a nightly batch
 * shares one id in compute_jobs.metadata.
 *
 * One additional case the sync-funding suite doesn't have: this route
 * promotes an all-failed batch to 500 (so monitoring catches a fully
 * regressed cron run instead of treating it as a successful empty batch).
 *
 * Phase 277 PAGINATE (DEBT-04): the `strategies` read is paged under PostgREST's
 * `max_rows`, so the admin client's `from` is the cap-honouring double
 * (`createPostgrestPages`). It answers at most `maxRows` rows per response with
 * `error: null`, exactly like the server, so a sweep that reads once reconciles a
 * prefix and goes RED. Seeded rows already satisfy the embedded `api_keys.*`
 * filters (the double records them and does not apply them).
 */

vi.mock("server-only", () => ({}));

const TEST_CORRELATION_ID = "ccccccc2-cccc-4ccc-8ccc-cccccccccccc";
vi.mock("@/lib/correlation-id", () => ({
  getCorrelationId: vi.fn(async () => TEST_CORRELATION_ID),
  CORRELATION_HEADER: "x-correlation-id",
}));

function makeReq(headers: Record<string, string> = {}): NextRequest {
  return {
    headers: {
      get: (key: string) => headers[key.toLowerCase()] ?? null,
    },
  } as unknown as NextRequest;
}

type StrategyRow = { id: string };

/** Canonical lowercase uuids in ascending order, so JS and PostgreSQL agree. */
function strategyRows(n: number): StrategyRow[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  }));
}

describe.each([["GET"], ["POST"]] as const)(
  "%s /api/cron/reconcile-strategies",
  (_verb) => {
    const originalSecret = process.env.CRON_SECRET;

    beforeEach(() => {
      process.env.CRON_SECRET = "cron-secret-at-least-16-chars";
      vi.resetModules();
      vi.spyOn(console, "error").mockImplementation(() => {});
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

    // Helper: the admin client whose `strategies` reads go through the double.
    function pagesAdmin(
      rows: StrategyRow[],
      rpcImpl: ReturnType<typeof vi.fn>,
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
        createAdminClient: () => ({ from: pages.client.from, rpc: rpcImpl }),
      }));
      return pages;
    }

    it("returns 401 when CRON_SECRET is unset", async () => {
      delete process.env.CRON_SECRET;
      const handler = await getHandler(_verb);
      const res = await handler(makeReq({ authorization: "Bearer anything" }));
      expect(res.status).toBe(401);
    });

    it("returns 401 when the Authorization header is wrong", async () => {
      const handler = await getHandler(_verb);
      const res = await handler(
        makeReq({ authorization: "Bearer wrong-secret-value-here-pad" }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 500 when the strategy fetch errors, with a stable code and none of the raw message", async () => {
      const rawDbMessage = "DB connection failed";
      const rpcMock = vi.fn();
      pagesAdmin([], rpcMock, { error: { message: rawDbMessage } });
      const handler = await getHandler(_verb);
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(500);
      const body = await res.json();
      // M-0916 / OQ5: the raw PostgREST message (schema, column and constraint
      // names) is logged, never returned. Returning the raw message fails this.
      expect(body).toEqual({ error: "strategy_fetch_failed" });
      expect(JSON.stringify(body)).not.toContain(rawDbMessage);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("returns {enqueued:0} when there are no strategies", async () => {
      pagesAdmin([], vi.fn());
      const handler = await getHandler(_verb);
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.enqueued).toBe(0);
    });

    it("enqueues one job per strategy on the happy path with shared correlation_id", async () => {
      const strategies = [{ id: "strat-a" }, { id: "strat-b" }];
      const rpcMock = vi
        .fn()
        .mockImplementation(() =>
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

      // Phase 18 forensic thread (Day-2 Bug #1 follow-up): every enqueue in
      // the nightly batch shares one correlation_id. Without the route's
      // getCorrelationId() thread, p_metadata would be missing entirely.
      expect(rpcMock).toHaveBeenCalledTimes(2);
      for (const call of rpcMock.mock.calls) {
        expect(call[0]).toBe("enqueue_compute_job");
        expect(call[1]).toMatchObject({
          p_kind: "reconcile_strategy",
          p_metadata: { correlation_id: TEST_CORRELATION_ID },
        });
      }
    });

    // --- Phase 277 PAGINATE (DEBT-04): the sweep must cover EVERY candidate --
    //
    // The pre-fix route read once, so with 2500 candidates under a 1000-row cap
    // it reconciled 1000 and reported `total_candidates: 1000`.
    it("DEBT-04: enqueues ALL 2500 candidates when the server caps a response at 1000 rows", async () => {
      const rpcMock = vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve({ data: "job", error: null }),
        );
      const pages = pagesAdmin(strategyRows(2500), rpcMock, { maxRows: 1000 });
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
      const enqueuedIds = new Set(
        rpcMock.mock.calls.map(
          (c) => (c[1] as { p_strategy_id: string }).p_strategy_id,
        ),
      );
      expect(enqueuedIds.size).toBe(2500);

      // Every logged page carries the route's select string (byte-stable for the
      // sec-005 projection pin) and ALL THREE embedded filters, the recency
      // lower bound included: a page without it would reconcile idle strategies.
      expect(pages.calls.length).toBeGreaterThanOrEqual(4); // 3 data pages + 1 empty page
      for (const call of pages.calls) {
        expect(call.select).toBe(
          "id, api_keys!inner(exchange, is_active, last_sync_at)",
        );
        expect(call.filters).toContainEqual(["eq", "api_keys.is_active", true]);
        const inFilter = call.filters.find(([op]) => op === "in");
        expect(inFilter?.[1]).toBe("api_keys.exchange");
        expect([...(inFilter?.[2] as string[])].sort()).toEqual([
          "binance",
          "bybit",
          "okx",
        ]);
        const lowerBound = call.filters.find(
          ([op, column]) => op === "gt" && column === "api_keys.last_sync_at",
        );
        expect(typeof lowerBound?.[2]).toBe("string");
        expect(call.order).toEqual([["id", true]]);
      }
    });

    // WR-04: the drained set can be up to 100,000 rows; firing every enqueue RPC at once is a
    // burst on PostgREST and the pooler inside one invocation. At most 50 may be in flight.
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

    it("returns 500 when every enqueue fails (all-failed batch is a regression signal)", async () => {
      const strategies = [{ id: "strat-a" }];
      const rpcMock = vi.fn().mockImplementation(() =>
        Promise.resolve({ data: null, error: { message: "FK violation" } }),
      );
      pagesAdmin(strategies, rpcMock);
      const handler = await getHandler(_verb);
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.enqueued).toBe(0);
      expect(body.failed).toBe(1);
    });

    // --- OQ5 / M-0916: stable codes in errors[], raw text in the log only ----
    it("a resolved RPC error becomes `<id>: enqueue_failed` and leaks none of the raw message", async () => {
      const strategies = [{ id: "strat-a" }, { id: "strat-b" }];
      let rpcCall = 0;
      const rpcMock = vi.fn().mockImplementation(() => {
        rpcCall += 1;
        if (rpcCall === 1) {
          return Promise.resolve({
            data: null,
            error: { message: 'duplicate key value violates constraint "compute_jobs_pkey"' },
          });
        }
        return Promise.resolve({ data: "job-2", error: null });
      });
      pagesAdmin(strategies, rpcMock);
      const handler = await getHandler(_verb);
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.enqueued).toBe(1);
      expect(body.failed).toBe(1);
      expect(body.errors).toEqual(["strat-a: enqueue_failed"]);
      expect(JSON.stringify(body)).not.toContain("compute_jobs_pkey");
    });

    it("a rejected RPC promise keeps its JS error message (no PostgREST internals in it)", async () => {
      const rpcMock = vi
        .fn()
        .mockImplementation(() => Promise.reject(new Error("network blip")));
      pagesAdmin([{ id: "strat-a" }], rpcMock);
      const handler = await getHandler(_verb);
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.errors).toEqual(["strat-a: network blip"]);
    });
  },
);
