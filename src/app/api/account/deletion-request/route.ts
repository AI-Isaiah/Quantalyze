import { after, NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendFounderAlert } from "@/lib/founder-alert";
import { userActionLimiter, checkLimit } from "@/lib/ratelimit";
import { assertSameOrigin } from "@/lib/csrf";
import { logAuditEventAsUser } from "@/lib/audit";
import { NO_STORE_HEADERS } from "@/lib/api/headers";

/**
 * POST /api/account/deletion-request
 *
 * GDPR Art. 17 intake surface. Inserts a row into `data_deletion_requests`
 * and raises a founder alert. Deletion is then handled manually within the
 * 30-day SLA documented in the privacy policy. This route does NOT destroy
 * any user data on its own.
 *
 * Response envelope (200):
 *   {
 *     ok: true,
 *     request_id: string,        // uuid of the deletion-request row
 *     requested_at: string,      // ISO timestamp of the row
 *     idempotent: boolean,       // TRUE if an existing pending request was
 *                                // returned (dedup short-circuit); FALSE
 *                                // if a new row was just inserted. Clients
 *                                // SHOULD branch on this flag rather than
 *                                // the presence of `message` (legacy
 *                                // discriminator kept for back-compat).
 *     message?: string,          // optional human-readable note, present
 *                                // only on the idempotent=true branch
 *   }
 *
 * C-0019 (audit-2026-05-07): the `idempotent` flag was added because the
 * legacy two-branch envelope (with `message` as the sole discriminator)
 * forced callers to discriminate by URL or by the presence of an
 * optional string field. Adding a typed boolean lets clients
 * distinguish first-create from dedup-hit unambiguously.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  // CSRF defense-in-depth: reject before any auth/Upstash work so a bad
  // origin never costs us a Supabase round-trip or rate-limit token.
  const csrfError = assertSameOrigin(req);
  if (csrfError) return csrfError;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  // Cross-lambda rate limit so a runaway client cannot flood the founder with
  // deletion-request alerts.
  const rl = await checkLimit(userActionLimiter, `deletion:${user.id}`);
  if (!rl.success) {
    return NextResponse.json(
      { error: "Rate limit exceeded" },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) },
      },
    );
  }

  // One open request per account. The rate limit above stops abusive bursts, but a user who clicks
  // twice, or asks again while we still work on the first request, gets that one back: no second
  // row and no second founder alert.
  //
  // Schema reminder (migration 012): there is no `status` column — pending
  // means `completed_at` and `rejected_at` are both NULL — and there is no
  // `created_at` — the canonical timestamp is `requested_at`. A rejected row is
  // answered: a new request after it must be recorded, or nobody ever sees it.
  const alreadyOpen = async (): Promise<NextResponse | null> => {
    const { data: existing } = await supabase
      .from("data_deletion_requests")
      .select("id, requested_at")
      .eq("user_id", user.id)
      .is("completed_at", null)
      .is("rejected_at", null)
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!existing) return null;
    return NextResponse.json(
      {
        ok: true,
        request_id: existing.id,
        requested_at: existing.requested_at,
        idempotent: true,
        message: "Deletion request already pending",
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  };

  const pending = await alreadyOpen();
  if (pending) return pending;

  // OPS-06 (Phase 163) — THE ADMIN CLIENT IS BUILT HERE, ABOVE THE INSERT, AND
  // THE DEFECT IT CLOSES IS SEQUENCING RATHER THAN ERROR HANDLING.
  //
  // `createAdminClient()` throws synchronously on a missing
  // SUPABASE_SERVICE_ROLE_KEY (src/lib/supabase/admin.ts), and a call argument
  // is evaluated BEFORE the call it belongs to — so
  // `logAuditEventAsUser(createAdminClient(), …)` at the emit site below
  // constructed it AFTER the GDPR Art. 17 intake row had landed. The caller
  // then saw a 500 for a deletion request that IS on file, which is the worst
  // possible direction of dishonesty on this particular surface: a user told
  // their erasure request failed will not re-file, and the 30-day SLA clock is
  // already running on a row nobody is watching.
  //
  // Built here the throw is still LOUD (uncaught in a route handler ⇒ Next.js
  // 500) but fires with no row written, so the 500 and the world agree.
  // ⛔ No try/catch around the constructor and ⛔ no NON-THROWING variant of
  // it — a quiet admin client would let this route 200 with no forensic row, breaking the "every 200 implies an audit row exists"
  // invariant asserted 30 lines below.
  const admin = createAdminClient();

  // The server writes the row, after the checks above; `user.id` comes from the session.
  const { data: inserted, error } = await admin
    .from("data_deletion_requests")
    .insert({ user_id: user.id })
    .select("id, requested_at")
    .single();

  // Two requests at once: the index data_deletion_requests_one_open let the other one in.
  if (error?.code === "23505") {
    const other = await alreadyOpen();
    if (other) return other;
  }
  if (error) {
    console.error("[api/account/deletion-request] Insert failed:", error);
    return NextResponse.json(
      { error: "Failed to record deletion request" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // Insert returned no error but also no row — treat as a failure so
  // we never return 200 without an accompanying audit row. "Every 200
  // implies an audit row exists" is the invariant Task 7.1a locks in
  // for GDPR Art. 17 intake specifically.
  if (!inserted?.id) {
    console.error(
      "[api/account/deletion-request] Insert returned null id with no error",
    );
    return NextResponse.json(
      { error: "Failed to record deletion request" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // Sprint 6 Task 7.1a — audit the deletion request. This is a
  // GDPR Art. 17 intake, so a forensic trail is particularly load-bearing
  // ("can we prove the user requested deletion on this date?"). Fire-and-
  // forget; does not gate the response.
  //
  // NEW-C10-01 (audit-2026-05-26 security): switched to logAuditEventAsUser
  // (service-role, JWT-immune) so the GDPR intake audit row cannot be silently
  // lost when the user's JWT expires between response flush and after() settle.
  // `inserted.id` is server-derived so the userId attribution is trusted.
  logAuditEventAsUser(admin, user.id, {
    action: "deletion.request.create",
    entity_type: "data_deletion_request",
    entity_id: inserted.id,
    metadata: {
      requested_at: inserted.requested_at,
    },
  });

  // Founder alert so manual processing can begin. It runs after the response
  // and never throws; the row is already persisted.
  after(() => sendFounderAlert({ kind: "deletion_request", id: inserted.id }));

  return NextResponse.json(
    {
      ok: true,
      request_id: inserted?.id,
      requested_at: inserted?.requested_at,
      idempotent: false,
    },
    { headers: NO_STORE_HEADERS },
  );
}
