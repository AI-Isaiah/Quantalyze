import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeCompare } from "@/lib/timing-safe-compare";

/**
 * Vercel Cron — weekly (Sundays 03:00 UTC), deletes `used_ack_tokens`
 * rows whose `used_at` is older than 30 days.
 *
 * Why 30 days: the minted ack tokens themselves TTL at 48h
 * (src/lib/alert-ack-token.ts), so a replay of a token older than that
 * already fails the HMAC `exp` check. The `used_ack_tokens` table exists
 * purely to block re-use within the 48h live window. A 30-day retention
 * gives us plenty of forensic runway (audit "did this token ever land?")
 * without letting the table grow unbounded.
 *
 * Auth: Bearer ${CRON_SECRET}, timing-safe — mirrors sync-funding cron.
 * Vercel Cron dispatches GET; POST accepted for manual incident response.
 *
 * Schedule + secret: see `vercel.json` (`/api/cron/cleanup-ack-tokens`).
 */

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<NextResponse> {
  const auth = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${process.env.CRON_SECRET}`;
  if (!process.env.CRON_SECRET || !safeCompare(auth, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();

  // 30 days ago in ISO. Using a computed string keeps the query planner's
  // cost model honest vs. pushing `now() - interval '30 days'` through a
  // PostgREST filter.
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  // Phase 277 PAGINATE (DEBT-04): `deleted` is the DELETE's own exact count
  // (`Prefer: count=exact`, read from `content-range`), NOT the length of a
  // RETURNING body. The count is the server's own answer, needs no body, and a
  // missing one is detectable below. Measured on the local-stack lane
  // (`cleanup-ack-tokens-delete-count.test.ts`, 2026-12-07): `max_rows` caps a
  // SELECT but NOT a DELETE's RETURNING body, so the previous
  // `.select("token_hash")` length was not under-reporting on that PostgREST;
  // this removes the dependency on a body rather than fixing a measured
  // undercount. No `.select()` here: it would ask for a body this route does not need.
  //
  // @audit-skip: cron garbage collection, no user attribution. Deletes
  // 30-day-old used_ack_tokens rows; nothing user-visible changes.
  const { count, error } = await admin
    .from("used_ack_tokens")
    .delete({ count: "exact" })
    .lt("used_at", cutoff);

  if (error) {
    // M-0916: keep the raw PostgREST message (schema/column/constraint names)
    // in the log only — return a stable code so a leaked envelope can't be
    // used to map the DB surface.
    console.error("[cron/cleanup-ack-tokens] delete failed:", error);
    return NextResponse.json({ error: "cleanup_delete_failed" }, { status: 500 });
  }

  if (count === null) {
    // Never `count ?? 0`: a missing count would read as "nothing to clean"
    // and the replay-prevention table would grow unbounded behind a green run.
    console.error("[cron/cleanup-ack-tokens] delete returned no count");
    return NextResponse.json({ error: "cleanup_count_unavailable" }, { status: 500 });
  }

  return NextResponse.json({ deleted: count });
}

export const GET = handle;
export const POST = handle;
