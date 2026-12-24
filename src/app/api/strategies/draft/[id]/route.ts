import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/csrf";
import { assertProfileApproved } from "@/lib/api/approval-gate";
import { userActionLimiter, checkLimit, isRateLimitMisconfigured } from "@/lib/ratelimit";
import { captureToSentry } from "@/lib/sentry-capture";
import { logAuditEvent } from "@/lib/audit";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import { readViewerAum } from "@/lib/dollar-figures";
import { holdCapture } from "@/lib/hold-capture";
import { recomposeSweptBooks } from "@/lib/recompose-swept-books";

/**
 * GET  /api/strategies/draft/[id] — fetch a specific wizard draft for
 *                                   resume. Verifies ownership and that
 *                                   the row is still a wizard draft.
 *
 * DELETE /api/strategies/draft/[id] — user-initiated "Delete draft" from
 *                                     the wizard chrome. Hard-deletes the
 *                                     strategies row and the linked
 *                                     api_keys row. Cascade handles
 *                                     strategy_analytics + trades.
 *
 * Auth inlined here (not via withAuth) so we can read the dynamic `id`
 * param from the second handler argument. withAuth's forwarded shape
 * does not include the Next.js App Router ctx.
 */

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function getAuthedUserIdOrError(
  req: NextRequest,
): Promise<{ userId: string } | NextResponse> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    const csrfError = assertSameOrigin(req);
    if (csrfError) return csrfError;
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE_HEADERS });
  }
  // Approval gate (PR #266 follow-up): wizard drafts belong to the
  // post-approval flow; pre-approval users cannot create or mutate one.
  const denied = await assertProfileApproved(supabase, user.id);
  if (denied) return denied;
  return { userId: user.id };
}

export async function GET(req: NextRequest, ctx: RouteContext) {
  const authResult = await getAuthedUserIdOrError(req);
  if (authResult instanceof NextResponse) return authResult;
  const userId = authResult.userId;

  const { id } = await ctx.params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "id required" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  // audit-2026-05-07 H-0253 follow-up (PR-2 2026-05-28): per-surface key.
  // Was `strategies-draft-get:${userId}`, shared with the list GET in the
  // sibling /strategies/draft/route.ts. Split to :by-id.
  // B15 (2026-05-30): consume the limiter AFTER input validation so a
  // malformed request rejected with 400 above never burns a token.
  const rl = await checkLimit(userActionLimiter, `strategies-draft-get-by-id:${userId}`);
  if (!rl.success) {
    if (isRateLimitMisconfigured(rl)) {
      return NextResponse.json(
        { error: "Rate limiter unavailable" },
        { status: 503, headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) } },
      );
    }
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) } },
    );
  }

  const supabase = await createClient();
  // 297 DOLLARREAD (2026-12-20): `aum` is not in this select. Once the `authenticated` grant
  // on `strategies.aum` narrows, a select naming it answers 42501 on the whole read. The
  // owner's figure is merged below through the gated read.
  const { data, error } = await supabase
    .from("strategies")
    .select(
      "id, user_id, source, status, name, description, category_id, strategy_types, subtypes, markets, supported_exchanges, leverage_range, max_capacity, api_key_id, created_at",
    )
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  // PR-2 silent-failure-hunter F8 (2026-05-28): pre-fix collapsed a
  // transient Postgres error (network blip, RLS regression, connection
  // pool exhaustion) into the same 404 "Draft not found" returned for
  // genuinely-missing rows. A user who owned the draft would see 404,
  // retry, get 404 again, abandon. Split the two cases + Sentry capture
  // so the failure mode is observable.
  if (error) {
    console.error("[strategies/draft:GET by id] query error:", error.message);
    captureToSentry(error, {
      tags: { area: "strategies-draft-get-by-id", code: error.code },
      extra: { user_id: userId, draft_id: id },
      level: "error",
    });
    return NextResponse.json(
      { error: "draft_lookup_failed" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  if (!data) {
    return NextResponse.json({ error: "Draft not found" }, { status: 404, headers: NO_STORE_HEADERS });
  }

  if (data.source !== "wizard" || data.status !== "draft") {
    return NextResponse.json({ error: "Not a wizard draft" }, { status: 404, headers: NO_STORE_HEADERS });
  }

  // 297 DOLLARREAD: the owner's AUM through the gated read, as the caller's cookie client. A
  // failed read, or an answer that lacks the draft's id (the owner arm answers every status,
  // so a missing entry is a failure, never a refusal), is the same 500 as a failed lookup:
  // the wizard must never receive a draft whose AUM field the read did not fill, because
  // finalize would then write NULL over the stored figure.
  const aumById = await readViewerAum(supabase, [id], holdCapture);
  if (aumById === null || !aumById.has(id)) {
    // A null answer was already reported by `readViewerAum`; an EMPTY answer for the owner's own
    // id is reported here, held alive past the 500.
    if (aumById !== null) {
      holdCapture(
        captureToSentry(new Error("owner-arm dollar read returned no row"), {
          tags: { op: "readViewerAum", arm: "owner-empty" },
          extra: { id },
          level: "error",
        }),
      );
    }
    console.error("[strategies/draft:GET by id] gated aum read did not answer for the draft");
    return NextResponse.json(
      { error: "draft_lookup_failed" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { draft: { ...data, aum: aumById.get(id) ?? null } },
    { headers: NO_STORE_HEADERS },
  );
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const authResult = await getAuthedUserIdOrError(req);
  if (authResult instanceof NextResponse) return authResult;
  const userId = authResult.userId;

  const { id } = await ctx.params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "id required" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  // B15 (2026-05-30): consume the limiter AFTER input validation so a
  // malformed request rejected with 400 above never burns a token.
  const rl = await checkLimit(
    userActionLimiter,
    `strategies-draft-delete:${userId}`,
  );
  if (!rl.success) {
    if (isRateLimitMisconfigured(rl)) {
      return NextResponse.json(
        { error: "Rate limiter unavailable" },
        { status: 503, headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) } },
      );
    }
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) } },
    );
  }

  const supabase = await createClient();

  // Verify it is a wizard draft owned by this user before deleting.
  // The .eq("source", "wizard").eq("status", "draft") combo is the
  // guardrail that prevents a misfire on a published strategy.
  const { data: draft, error: draftError } = await supabase
    .from("strategies")
    .select("id, api_key_id, source, status, created_at")
    .eq("id", id)
    .eq("user_id", userId)
    .eq("source", "wizard")
    .eq("status", "draft")
    .maybeSingle();

  if (draftError) {
    console.error("[strategies/draft DELETE] draft read error:", draftError.message);
    captureToSentry(draftError, {
      tags: { area: "strategies-draft-delete-lookup", code: draftError.code },
      extra: { user_id: userId, draft_id: id },
      level: "error",
    });
    return NextResponse.json({ error: "draft_lookup_failed" }, { status: 500, headers: NO_STORE_HEADERS });
  }
  if (!draft) {
    return NextResponse.json({ error: "Draft not found" }, { status: 404, headers: NO_STORE_HEADERS });
  }

  // Delete the strategies row. Re-apply the source + status filter so a
  // TOCTOU race (e.g., the draft flipped to pending_review between the
  // preflight and now) leaves the row intact rather than silently
  // clobbering a promoted strategy. ON DELETE CASCADE on strategy_analytics
  // + trades wipes the downstream rows automatically (see the initial
  // schema migration's strategies FK definitions) — same cascade the
  // cron/cleanup-wizard-drafts sweep relies on.
  const { error: delStrategyErr } = await supabase
    .from("strategies")
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .eq("source", "wizard")
    .eq("status", "draft");
  if (delStrategyErr) {
    console.error(
      "[strategies/draft DELETE] strategies delete error:",
      delStrategyErr,
    );
    return NextResponse.json(
      { error: "Failed to delete draft" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // Sprint 6 Task 7.1b — audit the wizard-draft deletion. Even though
  // the row is gone, the audit trail pins the acting user + draft id
  // for forensic reconstruction.
  logAuditEvent(supabase, {
    action: "strategy.delete",
    entity_type: "strategy",
    entity_id: id,
    metadata: { source: "wizard", status_before_delete: "draft" },
  });

  // Hard-delete the linked api_keys row ONLY if no other strategy still
  // references it. Otherwise the FK's ON DELETE SET NULL would silently break
  // another strategy that happened to share the same key.
  //
  // 294 KEYREMOVAL: a draft can sit on a key that is already connected ("Finish setup" on a
  // stored key). A key that is older than the draft, or that has holdings, is that owner's connected
  // account, not a leftover of this draft, so it is never swept. A key created with its draft has
  // the same created_at (one transaction). A failed check also keeps the key. The nightly
  // cleanup_abandoned_wizard_drafts() holds the same two rules.
  // The draft is already deleted, so no later sweep looks at a key a failure leaves behind.
  const reportKeyLeft = (err: unknown) =>
    holdCapture(
      captureToSentry(err, {
        tags: { area: "strategies-draft-delete", op: "key-left-live" },
        extra: { user_id: userId, draft_id: id },
        level: "error",
      }),
    );
  let keepKey = false;
  if (draft.api_key_id) {
    const [older, held] = await Promise.all([
      supabase
        .from("api_keys")
        .select("id")
        .eq("id", draft.api_key_id)
        .lt("created_at", draft.created_at)
        .limit(1),
      supabase
        .from("allocator_holdings")
        .select("id")
        .eq("api_key_id", draft.api_key_id)
        .limit(1),
    ]);
    const checkErr = older.error ?? held.error;
    if (checkErr) {
      console.warn("[strategies/draft DELETE] key checks failed (key kept):", checkErr);
      reportKeyLeft(checkErr);
    }
    keepKey = !!checkErr || older.data?.length !== 0 || held.data?.length !== 0;
  }
  if (draft.api_key_id && !keepKey) {
    const keyToRevoke = draft.api_key_id;
    const startedAt = new Date();
    // M-0347: the check + delete is ONE atomic statement inside the
    // delete_api_key_if_unreferenced RPC:
    //   DELETE FROM api_keys WHERE id=$1 AND user_id=auth.uid()
    //     AND NOT EXISTS (SELECT 1 FROM strategies WHERE api_key_id=$1)
    // The prior two-statement "SELECT count(*) ... then conditional DELETE"
    // had a TOCTOU window: a concurrent wizard session re-attaching this key
    // between the count and the delete got its fresh strategy's key revoked.
    // The RPC returns the number of rows it deleted (0 = still referenced or
    // not owned; 1 = revoked).
    const { data: revoked, error: revokeErr } = await supabase.rpc(
      "delete_api_key_if_unreferenced",
      { p_api_key_id: keyToRevoke },
    );
    // H-0314: never treat an RPC failure as "orphaned → safe to ignore". The
    // strategy row is already deleted above, and the nightly sweep reads only the keys of
    // drafts it deletes itself, so the key stays live until its owner removes it.
    // Skip + report, never risk breaking a sibling.
    if (revokeErr) {
      console.warn(
        "[strategies/draft DELETE] api_keys atomic revoke failed (skip cleanup):",
        revokeErr,
      );
      reportKeyLeft(revokeErr);
    } else if ((revoked ?? 0) > 0) {
      // Audit only when a key was ACTUALLY revoked (zero referencing strategies
      // inside the same atomic statement). A 0 return means the key is still
      // referenced by another strategy — correctly preserved, nothing to audit.
      logAuditEvent(supabase, {
        action: "api_key.revoke",
        entity_type: "api_key",
        entity_id: keyToRevoke,
        metadata: { reason: "wizard_draft_cleanup", strategy_id: id },
      });
      // 294 KEYREMOVAL: a key with history was tombstoned, and the RPC queues no recompute.
      // @audit-skip: queues a derived-figures recompute; the key removal itself is audited above.
      await recomposeSweptBooks(createAdminClient(), { startedAt, userId });
    }
  }

  return NextResponse.json({ deleted: true }, { headers: NO_STORE_HEADERS });
}
