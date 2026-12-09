import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import type { NextRequest } from "next/server";
import { createPostgrestPages } from "@/test/helpers/postgrest-pages";

/**
 * Cron route handler tests for /api/cron/cleanup-ack-tokens (H-1152).
 *
 * The route had ZERO coverage. It deletes `used_ack_tokens` rows older than
 * 30 days. Without tests, a regression in the cutoff math, the `.lt('used_at',
 * cutoff)` filter, or the timing-safe auth gate ships silently — Vercel cron
 * only logs non-2xx and the handler returns 200 with {deleted:0} when the
 * filter matches nothing, so the replay-prevention table grows unbounded.
 *
 * Coverage mirrors sync-funding/route.test.ts mocking style:
 *   1. 401 when CRON_SECRET unset / missing header / wrong bearer (timing-safe).
 *   2. GET and POST both dispatch to the same handler.
 *   3. DELETE filters on used_at < (now - 30d).toISOString() — asserted with
 *      vi.setSystemTime so the cutoff is deterministic.
 *   4. {deleted: N} is the DELETE's own exact count (Phase 277 PAGINATE, below).
 *   5. 500 with a STABLE code (never the raw supabase message) when the DELETE
 *      raises or answers no count (OQ5 / M-0916).
 *
 * Phase 277 PAGINATE (DEBT-04): the route reports `deleted` from the DELETE's own
 * exact count, not from a RETURNING body's length. The client here is the
 * cap-honouring double (`createPostgrestPages`), whose DELETE removes every matched
 * row, answers `count` when asked and caps a RETURNING body at `max_rows`.
 * ⚠️ That body cap is RESEARCH's assumption A3 and the local-stack lane measured it
 * FALSE (`src/__tests__/cleanup-ack-tokens-delete-count.test.ts`: a 1200-row DELETE
 * returned a 1200-row body), so the double is conservative here: the 2500 arm below
 * proves the route does not read a body, not that a real server under-reports.
 *
 * `import "server-only"` throws under jsdom; stub it so the route imports.
 */

vi.mock("server-only", () => ({}));

const DAY_MS = 24 * 60 * 60 * 1000;

type TokenRow = { token_hash: string; used_at: string };

function makeReq(headers: Record<string, string> = {}): NextRequest {
  return {
    headers: {
      get: (key: string) => headers[key.toLowerCase()] ?? null,
    },
  } as unknown as NextRequest;
}

/** `n` rows used `ageDays` before `now`, one second apart so each is distinct. */
function tokenRows(prefix: string, n: number, now: number, ageDays: number): TokenRow[] {
  return Array.from({ length: n }, (_, i) => ({
    token_hash: `${prefix}-${String(i).padStart(5, "0")}`,
    used_at: new Date(now - ageDays * DAY_MS - i * 1000).toISOString(),
  }));
}

describe.each([["GET"], ["POST"]] as const)(
  "%s /api/cron/cleanup-ack-tokens",
  (verb) => {
    const originalSecret = process.env.CRON_SECRET;
    // Every `from(table)` the route makes, so the 401 arms can assert none ran.
    let fromCalls: string[];

    beforeEach(() => {
      process.env.CRON_SECRET = "cron-secret-at-least-16-chars";
      fromCalls = [];
      vi.resetModules();
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.doUnmock("@/lib/supabase/admin");
      vi.useRealTimers();
      vi.resetModules();
      if (originalSecret) process.env.CRON_SECRET = originalSecret;
      else delete process.env.CRON_SECRET;
    });

    /** The admin client is the double; `fromCalls` records the table of each call. */
    async function getHandler(
      pages: ReturnType<typeof createPostgrestPages>,
    ): Promise<(req: NextRequest) => Promise<Response>> {
      vi.doMock("@/lib/supabase/admin", () => ({
        createAdminClient: () => ({
          from: (table: string) => {
            fromCalls.push(table);
            return pages.client.from(table);
          },
        }),
      }));
      const mod = await import("./route");
      return verb === "GET" ? mod.GET : mod.POST;
    }

    function pagesWith(rows: TokenRow[], error?: unknown) {
      return createPostgrestPages({
        maxRows: 1000,
        tables: {
          used_ack_tokens: { rows, ...(error !== undefined ? { error: () => error } : {}) },
        },
      });
    }

    // --- Auth guard --------------------------------------------------------

    it("returns 401 when CRON_SECRET is unset", async () => {
      delete process.env.CRON_SECRET;
      const handler = await getHandler(pagesWith([]));
      const res = await handler(makeReq({ authorization: "Bearer anything" }));
      expect(res.status).toBe(401);
      // Auth short-circuits before any supabase call.
      expect(fromCalls).toHaveLength(0);
    });

    it("returns 401 when the Authorization header is missing", async () => {
      const handler = await getHandler(pagesWith([]));
      const res = await handler(makeReq());
      expect(res.status).toBe(401);
      expect(fromCalls).toHaveLength(0);
    });

    it("returns 401 when the Authorization header is wrong", async () => {
      const handler = await getHandler(pagesWith([]));
      const res = await handler(
        makeReq({ authorization: "Bearer wrong-secret-value-here-pad" }),
      );
      expect(res.status).toBe(401);
      expect(fromCalls).toHaveLength(0);
    });

    // --- Happy path: cutoff math + the DELETE's own count ------------------

    it("deletes used_ack_tokens older than 30 days and reports the DELETE's count", async () => {
      // Freeze the clock so the cutoff is exactly computable.
      const NOW = new Date("2026-05-25T12:00:00.000Z");
      vi.useFakeTimers();
      vi.setSystemTime(NOW);

      const rows = [
        ...tokenRows("old", 3, NOW.getTime(), 31),
        ...tokenRows("new", 2, NOW.getTime(), 1),
      ];
      const pages = pagesWith(rows);
      const handler = await getHandler(pages);
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ deleted: 3 });

      // The DELETE ran once against used_ack_tokens with a .lt('used_at', cutoff).
      expect(fromCalls).toEqual(["used_ack_tokens"]);
      expect(pages.calls).toHaveLength(1);
      const [call] = pages.calls;
      expect(call.kind).toBe("delete");
      // cutoff === now - 30 days, ISO string. Exact because the clock is frozen.
      const expectedCutoff = new Date(NOW.getTime() - 30 * DAY_MS).toISOString();
      expect(call.filters).toEqual([["lt", "used_at", expectedCutoff]]);
      // Only the rows older than the cutoff are gone.
      expect(rows.map((r) => r.token_hash)).toEqual(["new-00000", "new-00001"]);
    });

    // --- Phase 277 PAGINATE (DEBT-04): the count is the DELETE's, not a body --
    //
    // 2500 old rows go, so a RETURNING body (capped at 1000 by the double; NOT by
    // the real lane PostgREST, see the header) would report 1000. The count comes
    // from `Prefer: count=exact`.
    it("DEBT-04: reports 2500 when 2500 rows go under a 1000-row cap, keeps the 10 newer rows, and asks for the count instead of a body", async () => {
      const NOW = Date.now();
      const rows = [
        ...tokenRows("old", 2500, NOW, 31),
        ...tokenRows("new", 10, NOW, 1),
      ];
      const pages = pagesWith(rows);
      const handler = await getHandler(pages);
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ deleted: 2500 });
      expect(rows).toHaveLength(10);
      expect(rows.every((r) => r.token_hash.startsWith("new-"))).toBe(true);

      // The DELETE carries `count: "exact"` and NO select (no RETURNING body).
      expect(pages.calls).toHaveLength(1);
      const [call] = pages.calls;
      expect(call.kind).toBe("delete");
      expect(call.count).toBe("exact");
      expect(call.select).toBeNull();
    });

    it("returns {deleted:0} when no rows match the cutoff (a count of 0, not a missing count)", async () => {
      const NOW = Date.now();
      const handler = await getHandler(pagesWith(tokenRows("new", 4, NOW, 1)));
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ deleted: 0 });
    });

    // --- Error paths: stable codes, never the raw message (OQ5 / M-0916) ----

    it("returns 500 cleanup_delete_failed when the delete fails, and leaks none of the raw message", async () => {
      const rawDbMessage = "deadlock detected";
      const handler = await getHandler(
        pagesWith([], { message: rawDbMessage }),
      );
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({ error: "cleanup_delete_failed" });
      expect(JSON.stringify(body)).not.toContain(rawDbMessage);
    });

    it("returns 500 cleanup_count_unavailable when the DELETE answers a null count, never {deleted:0}", async () => {
      // The double always answers a count when one is asked for, so this arm is a
      // bespoke client: a 200 with no error and no count is the silent-zero shape.
      vi.doMock("@/lib/supabase/admin", () => ({
        createAdminClient: () => ({
          from: () => ({
            delete: () => ({
              lt: () => Promise.resolve({ data: null, count: null, error: null }),
            }),
          }),
        }),
      }));
      const mod = await import("./route");
      const handler = verb === "GET" ? mod.GET : mod.POST;
      const res = await handler(
        makeReq({ authorization: `Bearer ${process.env.CRON_SECRET}` }),
      );
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({ error: "cleanup_count_unavailable" });
      expect(body).not.toHaveProperty("deleted");
    });
  },
);
