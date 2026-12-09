/**
 * Phase 277 PAGINATE (DEBT-04, RESEARCH assumption A3) — `DELETE` WITH
 * `Prefer: count=exact` REPORTS THE FULL COUNT ABOVE `max_rows`, ON REAL POSTGREST.
 *
 * THE GUARANTEE UNDER TEST
 * ------------------------
 * `cron/cleanup-ack-tokens` reports `deleted` from the DELETE's own exact count
 * (`delete({ count: "exact" })`), not from the length of a RETURNING body. The unit
 * test (`src/app/api/cron/cleanup-ack-tokens/route.test.ts`) proves that against a
 * DOUBLE; this spec proves the count primitive on the real server. On the local
 * stack, whose PostgREST runs with `max_rows = 1000` (`supabase/config.toml`):
 *
 *   1. a plain read of 1200 rows this spec seeded answers 1000 of them with
 *      `error: null` (the cap is real, so the other assertions are not vacuous);
 *   2. `delete({ count: "exact" })` over those 1200 rows answers `count: 1200` and
 *      `data: null`, and none of them remain (the DELETE is not capped, the count is
 *      not capped);
 *   3. the ROUTE HANDLER, called with a stubbed `CRON_SECRET`, answers 200 with
 *      `deleted >= 1200` for a second cohort and leaves none of its old rows.
 *
 * ⚠️ MEASURED 2026-12-07, A3's OTHER HALF IS FALSE ON THIS STACK. RESEARCH assumed a
 * `delete().select(...)` RETURNING body is also cut to `max_rows`. A spec arm written
 * to pin that cap went RED: the RETURNING body for 1200 deleted rows held all 1200.
 * So `max_rows` caps a SELECT, not a DELETE's RETURNING body, and the pre-fix
 * `data.length` count was not under-reporting on this PostgREST. `count: "exact"`
 * is still the right primitive (it is the server's own answer, needs no body, and a
 * null is detectable), but the double's capped-RETURNING model
 * (`src/test/helpers/postgrest-pages.ts`) is conservative, not measured. That arm was
 * removed rather than pinned: a test that fails on a harmless PostgREST change and
 * says nothing about the product is a trap.
 *
 * Every assertion is about THIS SPEC'S OWN rows (a unique per-run `token_hash`
 * prefix), never a global one: the route deletes every `used_ack_tokens` row older
 * than 30 days, so `deleted` is asserted `>=` the old rows this spec seeded.
 *
 * ⛔ THIS FILE FAILS RATHER THAN SKIPS when the lane is absent (see
 * `csv-finalize-concurrent-never-classified.test.ts`: a silently skipped live-DB spec
 * is the `csv-finalize-rpc.test.ts` tombstone). It is in `LOCAL_STACK_LANE_FILES`,
 * excluded from the shards, and run by the `frontend-local-stack` CI job;
 * `local-stack-lane-wiring.test.ts` pins that chain.
 *
 * ⛔ LOCAL ONLY. The lane's API URL is re-asserted as 127.0.0.1/localhost before
 * anything is written. TEST is shared with other people's CI and PROD is PROD.
 *
 * ENV. Set ONLY with `vi.stubEnv`, and in `beforeEach`: the lane config runs with
 * `unstubEnvs: true`, which calls `vi.unstubAllEnvs()` before each test, so a stub
 * made in `beforeAll` would already be gone when the route reads it. A direct
 * `process.env.X =` write would leak into the other lane file (one worker process).
 */

// @vitest-environment node

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/cron/cleanup-ack-tokens/route";

const LANE_ENV_PATH = fileURLToPath(
  new URL("../../scripts/local-stack/.stack-env", import.meta.url),
);

const LANE_BOOT_HINT =
  "Boot it with:  bash scripts/local-stack/run.sh up   (then re-run). " +
  "This spec FAILS rather than skips on an absent lane: a silently skipped live-DB " +
  "spec is the csv-finalize-rpc.test.ts tombstone.";

type LaneEnv = { API_URL: string; SERVICE_ROLE_KEY: string };

/** Reads the `run.sh up` handoff. Throws, never degrades, when the lane is absent. */
function readLaneEnv(): LaneEnv {
  if (!existsSync(LANE_ENV_PATH)) {
    throw new Error(
      `LOCAL-STACK LANE ABSENT: ${LANE_ENV_PATH} does not exist, so the Supabase stack this spec needs (PostgREST) is not running. ${LANE_BOOT_HINT}`,
    );
  }
  const raw = readFileSync(LANE_ENV_PATH, "utf8");
  const pick = (key: string): string => {
    const m = raw.match(new RegExp(`^${key}="?([^"\\n]*)"?$`, "m"));
    if (!m || !m[1]) {
      throw new Error(
        `LOCAL-STACK LANE HANDOFF INCOMPLETE: ${LANE_ENV_PATH} carries no usable ${key}. ${LANE_BOOT_HINT}`,
      );
    }
    return m[1];
  };
  const env = { API_URL: pick("API_URL"), SERVICE_ROLE_KEY: pick("SERVICE_ROLE_KEY") };
  if (
    !/^http:\/\/127\.0\.0\.1(:\d+)?(\/|$)/.test(env.API_URL) &&
    !/^http:\/\/localhost(:\d+)?(\/|$)/.test(env.API_URL)
  ) {
    throw new Error(
      "LOCAL-STACK LANE REFUSED: the handoff reports a NON-LOCAL API URL. This spec writes rows and is local-only.",
    );
  }
  return env;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const COHORT = 1200; // above max_rows = 1000
const CRON_SECRET = "lane-cron-secret-at-least-16-chars";

describe("cleanup-ack-tokens: the DELETE's exact count above max_rows (local-stack lane)", () => {
  let lane: LaneEnv;
  let admin: SupabaseClient;
  // Unique per run, so this spec asserts only about its own rows.
  const prefix = `lane277-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // A throwing `beforeAll` renders the tests as "skipped", the word the tombstone is
  // remembered by. Capture the setup failure and re-throw it inside each test, so
  // the run reports `failed` with the lane-absent sentence attached.
  let setupError: Error | null = null;
  const requireLane = () => {
    if (setupError) throw setupError;
  };

  /** `n` rows under `<prefix>-<cohort>-NNNNN`, used `ageDays` ago. */
  async function seed(cohort: string, n: number, ageDays: number): Promise<void> {
    const usedAt = new Date(Date.now() - ageDays * DAY_MS).toISOString();
    const rows = Array.from({ length: n }, (_, i) => ({
      token_hash: `${prefix}-${cohort}-${String(i).padStart(5, "0")}`,
      used_at: usedAt,
    }));
    for (let i = 0; i < rows.length; i += 400) {
      const { error } = await admin
        .from("used_ack_tokens")
        .insert(rows.slice(i, i + 400));
      if (error) throw new Error(`seed ${cohort} failed: ${error.message}`);
    }
  }

  async function remaining(cohort: string): Promise<number> {
    const { count, error } = await admin
      .from("used_ack_tokens")
      .select("token_hash", { count: "exact", head: true })
      .like("token_hash", `${prefix}-${cohort}-%`);
    if (error || count === null) {
      throw new Error(`count of ${cohort} failed: ${error?.message ?? "null count"}`);
    }
    return count;
  }

  beforeAll(async () => {
    try {
      lane = readLaneEnv();
      admin = createClient(lane.API_URL, lane.SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      // Fail loud if the lane is up but the app schema was not loaded.
      const probe = await admin.from("used_ack_tokens").select("token_hash").limit(1);
      if (probe.error) {
        throw new Error(
          `LOCAL-STACK LANE HAS NO APP SCHEMA: reading public.used_ack_tokens failed (${probe.error.code ?? "no code"}: ${probe.error.message}). ${LANE_BOOT_HINT}`,
        );
      }
    } catch (e) {
      setupError = e instanceof Error ? e : new Error(String(e));
    }
  }, 120_000);

  beforeEach(() => {
    // `unstubEnvs: true` clears stubs before each test, so they are set here.
    if (setupError) return;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", lane.API_URL);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", lane.SERVICE_ROLE_KEY);
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
  });

  afterAll(async () => {
    if (setupError) return;
    // Clean up this spec's own rows, whatever happened.
    await admin.from("used_ack_tokens").delete().like("token_hash", `${prefix}-%`);
  }, 120_000);

  it("a plain read of the cohort is cut to max_rows with no error (the cap is real)", async () => {
    requireLane();
    await seed("cap", COHORT, 40);
    const { data, error } = await admin
      .from("used_ack_tokens")
      .select("token_hash")
      .like("token_hash", `${prefix}-cap-%`);
    expect(error).toBeNull();
    expect(data).toHaveLength(1000);
    expect(await remaining("cap")).toBe(COHORT);
  });

  it("delete({ count: 'exact' }) answers the full count above max_rows and no body, and removes every row", async () => {
    requireLane();
    await seed("count", COHORT, 40);
    const { data, count, error } = await admin
      .from("used_ack_tokens")
      .delete({ count: "exact" })
      .like("token_hash", `${prefix}-count-%`);
    expect(error).toBeNull();
    expect(count).toBe(COHORT);
    expect(data).toBeNull();
    expect(await remaining("count")).toBe(0);
  });

  it("the route handler reports a count above max_rows and leaves none of this spec's old rows", async () => {
    requireLane();
    await seed("route-old", COHORT, 40);
    await seed("route-new", 5, 1);
    const res = await GET(
      new NextRequest("http://localhost:3000/api/cron/cleanup-ack-tokens", {
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { deleted: number };
    // The route deletes EVERY row older than 30 days, so other rows may be in the
    // count: assert only that this spec's own old rows are all in it.
    expect(body.deleted).toBeGreaterThanOrEqual(COHORT);
    expect(await remaining("route-old")).toBe(0);
    expect(await remaining("route-new")).toBe(5);
  });
});
