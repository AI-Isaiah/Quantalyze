import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { assertSameOrigin } from "@/lib/csrf";
import { mandateAutoSaveLimiter, checkLimit, isRateLimitMisconfigured } from "@/lib/ratelimit";
import { captureToSentry } from "@/lib/sentry-capture";
import { logAuditEvent } from "@/lib/audit";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import { isUuid } from "@/lib/utils";
import { strategyDetailErrors } from "@/lib/strategy-details";

/**
 * PATCH /api/strategies/[id]: the owner saves the edit form.
 *
 * The form used to write to the database from the browser with no check, so an AUM of
 * -5 or 1e30 and a 60,000-character description were stored. The rules live in
 * `strategyDetailErrors`, which the form reads too.
 *
 * `name` is not a field here: a rename goes through `./name`, which carries the
 * admin-review gate. Neither are `status` and `api_key_id`. The object is stripped to
 * the listed keys, so sending one changes nothing.
 */
const tags = z.array(z.string().max(100)).max(100);
const BODY = z.object({
  description: z.string().nullable(),
  leverage_range: z.string().nullable(),
  aum: z.number().nullable(),
  max_capacity: z.number().nullable(),
  category_id: z.string().refine(isUuid).nullable(),
  strategy_types: tags,
  subtypes: tags,
  markets: tags,
  supported_exchanges: tags,
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const csrfError = assertSameOrigin(req);
  if (csrfError) return csrfError;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { code: "DASHBOARD_SIGNED_OUT", error: "unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const { id } = await params;
  const parsed = BODY.safeParse(await req.json().catch(() => null));
  if (!isUuid(id) || !parsed.success) {
    return NextResponse.json(
      { code: "DASHBOARD_REQUEST_INVALID", error: "invalid request" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  const fields = strategyDetailErrors(parsed.data);
  if (fields) {
    return NextResponse.json(
      { code: "STRATEGY_DETAILS_INVALID", error: "invalid fields", fields },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rl = await checkLimit(mandateAutoSaveLimiter, `strategy-details:${user.id}`);
  // Our limiter being down is our fault, not too many saves by this person.
  if (isRateLimitMisconfigured(rl)) {
    return NextResponse.json(
      { code: "SEAM_MISCONFIGURED", error: "Rate limiter unavailable" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
  if (!rl.success) {
    return NextResponse.json(
      { code: "RATE_LIMITED", error: "Too many requests" },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) },
      },
    );
  }

  const { data: updatedRows, error: updateErr } = await supabase
    .from("strategies")
    .update(parsed.data)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id");

  if (updateErr) {
    // The statement was sent, so this does not claim that nothing was stored.
    console.error("[api/strategies/[id]] update failed:", updateErr.message);
    captureToSentry(new Error(updateErr.message), {
      tags: { route: "strategies/[id]", stage: "update" },
    });
    return NextResponse.json(
      { code: "DASHBOARD_WRITE_INDETERMINATE", error: "internal error" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  if (!updatedRows || updatedRows.length === 0) {
    return NextResponse.json(
      { code: "DASHBOARD_ROW_STALE", error: "strategy not found" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  // The figures an allocator acts on are kept as stated. The description is not copied here.
  logAuditEvent(supabase, {
    action: "strategy.details_update",
    entity_type: "strategy",
    entity_id: id,
    metadata: { aum: parsed.data.aum, max_capacity: parsed.data.max_capacity },
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
