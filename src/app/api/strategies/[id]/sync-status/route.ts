/**
 * Phase 305: GET /api/strategies/[id]/sync-status, the owner's read of the four
 * `strategy_analytics` fields the sync pollers and the key card compare
 * (`@/lib/sync-status` holds the contract and the client read).
 *
 * The analytics row is read on the service-role client, because client roles are
 * not to need SELECT on `computation_error` and `computation_error_job_id`. RLS
 * does not apply there, so the ONLY tenant gate is the ownership read before it:
 * the user's own client, by id AND user_id. A strategy that is absent and one
 * that belongs to someone else get the same 404. An ownership read that FAILED is
 * a 500, never a 404: the client reads a 404 as "there is no row".
 *
 * `withAuth` does not forward the route context, so the outer handler awaits
 * `ctx.params` and checks the uuid before the limiter (as sync-progress does).
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { withAuth } from "@/lib/api/withAuth";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import { syncProgressLimiter, checkLimit, isRateLimitMisconfigured, rateLimitDenyJson } from "@/lib/ratelimit";
import { captureToSentry } from "@/lib/sentry-capture";
import { errorCodeTag } from "@/lib/key-feeds";
import { isUuid } from "@/lib/utils";
import type { SyncStatusResponse } from "@/lib/sync-status";

export const runtime = "nodejs";

type RouteCtx = { params: Promise<{ id: string }> };

function readFailed(stage: string, error: { code?: string; message: string }): NextResponse {
  console.error(`[api/strategies/sync-status] ${stage} read failed:`, error.code, error.message);
  captureToSentry(new Error(`sync-status ${stage} read failed`), {
    tags: { route: "api/strategies/sync-status", stage, code: errorCodeTag(error) },
  });
  return NextResponse.json({ error: "Lookup failed" }, { status: 500, headers: NO_STORE_HEADERS });
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const { id } = await ctx.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Invalid strategy id" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  return withAuth(async (_req: NextRequest, user: User): Promise<NextResponse> => {
    // Its own bucket on the sync-progress limiter: the same 3 s cadence, so two
    // tabs (~40/min) fit under 60/min.
    const rl = await checkLimit(syncProgressLimiter, `sync-status:${user.id}:${id}`);
    // A broken limiter store (checkLimit logs it) must not end a running sync's poll as
    // "Sync failed": this read had no limiter before Phase 305. A real 429 still denies.
    if (!rl.success && !isRateLimitMisconfigured(rl)) {
      return rateLimitDenyJson(rl, { headers: NO_STORE_HEADERS });
    }

    const supabase = await createClient();
    const { data: strategy, error: ownershipError } = await supabase
      .from("strategies")
      .select("id")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (ownershipError) return readFailed("ownership", ownershipError);
    if (!strategy) {
      return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE_HEADERS });
    }

    const admin = createAdminClient();
    const { data: row, error: statusError } = await admin
      .from("strategy_analytics")
      .select("computation_status, computation_error, computed_at, computation_error_job_id")
      .eq("strategy_id", id)
      .maybeSingle();
    if (statusError) return readFailed("status", statusError);

    const body: SyncStatusResponse = {
      row: row && {
        computation_status: row.computation_status,
        computation_error: row.computation_error,
        computed_at: row.computed_at,
        computation_error_job_id: row.computation_error_job_id,
      },
    };
    return NextResponse.json(body, { status: 200, headers: NO_STORE_HEADERS });
  })(req);
}
