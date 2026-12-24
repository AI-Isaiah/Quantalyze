import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/csrf";
import { assertProfileApproved } from "@/lib/api/approval-gate";
import {
  notifyManagerIntroRequest,
  notifyAllocatorOfIntroRequest,
} from "@/lib/email";
import { sendFounderAlert } from "@/lib/founder-alert";
import { loadManagerIdentity } from "@/lib/manager-identity";
import { userActionLimiter, checkLimit } from "@/lib/ratelimit";
import type { DisclosureTier, ManagerIdentity } from "@/lib/types";
import {
  computePortfolioSnapshot,
  type PortfolioSnapshotJSON,
} from "@/lib/intro/snapshot";
import { trackUsageEventServer } from "@/lib/analytics/usage-events";
import { logAuditEvent } from "@/lib/audit";
import { getCorrelationId } from "@/lib/correlation-id";
import { captureToSentry } from "@/lib/sentry-capture";
import {
  INTRO_ATTESTATION_CHECK_FAILED,
  INTRO_ATTESTATION_REQUIRED,
  INTRO_INSERT_POLICY_REFUSED,
} from "@/lib/intro/refusal-codes";

/**
 * Synchronous snapshot budget: if computePortfolioSnapshot finishes in
 * under this, we insert the row with snapshot_status='ready'. Otherwise
 * we insert with snapshot_status='pending' and enqueue a
 * compute_intro_snapshot worker job to finish the computation. 2s is
 * chosen to stay comfortably under the default Vercel function timeout
 * while still catching the common case (small portfolio, warm cache).
 */
const SNAPSHOT_BUDGET_MS = 2000;

const MANDATE_CONTEXT_SCHEMA = z
  .object({
    freeform: z.string().max(2000).optional(),
    preferred_asset_class: z.string().max(100).optional(),
    preferred_exchange: z.array(z.string()).max(10).optional(),
    aum_range: z.string().max(50).optional(),
  })
  .nullish();

const INTRO_SCHEMA = z.object({
  strategy_id: z.string().uuid(),
  message: z.string().max(2000).nullish(),
  source: z.enum(["direct", "bridge"]).optional().default("direct"),
  replacement_for: z.string().uuid().nullish(),
  mandate_context: MANDATE_CONTEXT_SCHEMA,
});

type SnapshotRaceResult =
  | { kind: "ready"; snapshot: PortfolioSnapshotJSON }
  | { kind: "pending" }
  | { kind: "failed" };

/**
 * Race the snapshot compute against a 2s timer. The compute branch carries
 * its own `.catch` so a rejection AFTER the timer wins is observed (no
 * unhandledRejection) and the timer branch's "pending" sentinel is the
 * only thing that triggers the async backfill enqueue.
 */
function raceSnapshot(userId: string): Promise<SnapshotRaceResult> {
  const compute = computePortfolioSnapshot(userId)
    .then((snapshot) => ({ kind: "ready" as const, snapshot }))
    .catch((err) => {
      console.warn("[api/intro] snapshot compute rejected:", err);
      return { kind: "failed" as const };
    });
  const timeout = new Promise<SnapshotRaceResult>((resolve) =>
    setTimeout(() => resolve({ kind: "pending" as const }), SNAPSHOT_BUDGET_MS),
  );
  return Promise.race([compute, timeout]);
}

export async function POST(req: NextRequest) {
  const csrfError = assertSameOrigin(req);
  if (csrfError) return csrfError;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Approval gate (PR #266 follow-up): /api/intro sends an intro request
  // on behalf of the caller. A pending-approval user shouldn't be able to
  // ping managers via curl.
  const denied = await assertProfileApproved(supabase, user.id);
  if (denied) return denied;

  // Verify the user has an allocator role before allowing intro requests. The
  // insert below runs on the admin client, so no row policy repeats this check.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    captureToSentry(
      new Error(`profiles role read failed: ${profileError.code} ${profileError.message}`),
      { tags: { area: "intro", stage: "role-read" } },
    );
    return NextResponse.json({ error: "Profile lookup failed" }, { status: 503 });
  }

  if (!profile || (profile.role !== "allocator" && profile.role !== "both")) {
    return NextResponse.json(
      { error: "Only allocators can request introductions" },
      { status: 403 },
    );
  }

  // Phase 194.2 D-03: the accredited-investor attestation is enforced HERE, not
  // only in the UI. /discovery's layout and the factsheet viewer gate on the
  // same `investor_attestations` row, but a direct POST bypassed both. It runs
  // BEFORE the body parse and BEFORE the limiter, so a refused POST spends no
  // `intro:` rate-limit token and inserts nothing. A failed read fails closed
  // (500, named code) and is reported; the body carries no user data.
  const { data: attestation, error: attestationError } = await supabase
    .from("investor_attestations")
    .select("attested_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (attestationError) {
    // SEC-01: report code + message only, never the PostgREST `details`/`hint`
    // (a failing-row dump can carry the requester's values).
    captureToSentry(
      new Error(
        `investor_attestations read failed: ${attestationError.code} ${attestationError.message}`,
      ),
      { tags: { area: "intro", stage: "attestation-read" } },
    );
    return NextResponse.json(
      {
        error: "Could not check attestation",
        code: INTRO_ATTESTATION_CHECK_FAILED,
      },
      { status: 500 },
    );
  }
  if (attestation?.attested_at == null) {
    return NextResponse.json(
      {
        error: "Accredited-investor attestation required",
        code: INTRO_ATTESTATION_REQUIRED,
      },
      { status: 403 },
    );
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = INTRO_SCHEMA.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const rl = await checkLimit(userActionLimiter, `intro:${user.id}`);
  if (!rl.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  const {
    strategy_id,
    message,
    source,
    replacement_for,
    mandate_context,
  } = parsed.data;

  // Only a published strategy, or one the founder introduced to this allocator,
  // can be requested, and `replacement_for` must be a strategy the caller holds. "Not
  // available" and "does not exist" get one answer, so the route never says whether an
  // id exists. After the limiter, so guesses cost a token.
  const admin = createAdminClient();
  const [strategyRes, introducedRes, heldRes] = await Promise.all([
    admin.from("strategies").select("status").eq("id", strategy_id).maybeSingle(),
    admin
      .from("match_decisions")
      .select("id")
      .eq("allocator_id", user.id)
      .eq("strategy_id", strategy_id)
      .eq("decision", "sent_as_intro")
      // /api/match/decisions/holding writes the same decision in the allocator's own name.
      .neq("decided_by", user.id)
      .limit(1),
    // The signed-in client: its row policy limits this to the caller's own portfolios.
    replacement_for
      ? supabase
          .from("portfolio_strategies")
          .select("strategy_id")
          .eq("strategy_id", replacement_for)
          .limit(1)
      : null,
  ]);
  const availabilityError = strategyRes.error ?? introducedRes.error ?? heldRes?.error;
  if (availabilityError) {
    // SEC-01: code + message only.
    captureToSentry(
      new Error(
        `intro availability read failed: ${availabilityError.code} ${availabilityError.message}`,
      ),
      { tags: { area: "intro", stage: "availability-read" } },
    );
    return NextResponse.json({ error: "Failed to create request" }, { status: 500 });
  }
  const requestable =
    strategyRes.data?.status === "published" ||
    (strategyRes.data && introducedRes.data?.length);
  if (!requestable || (heldRes && !heldRes.data?.length)) {
    return NextResponse.json(
      { error: "This strategy is not available for an introduction." },
      { status: 404 },
    );
  }

  // Compute the allocator-portfolio snapshot under a 2s budget. The
  // snapshot itself is computed against user.id on the server — the
  // allocator can't inject another user's data, regardless of body shape.
  const snapshotResult = await raceSnapshot(user.id);

  // Map the race outcome to the row columns. On 'pending' we insert NULL
  // snapshot + status='pending' and follow up with an enqueue.
  const snapshotInsert: {
    portfolio_snapshot: PortfolioSnapshotJSON | null;
    snapshot_status: "pending" | "ready" | "failed";
  } =
    snapshotResult.kind === "ready"
      ? { portfolio_snapshot: snapshotResult.snapshot, snapshot_status: "ready" }
      : snapshotResult.kind === "failed"
        ? { portfolio_snapshot: null, snapshot_status: "failed" }
        : { portfolio_snapshot: null, snapshot_status: "pending" };

  // The admin client bypasses row policies: every check above is the gate, and
  // `allocator_id` comes from the session, never from the body.
  const { data: inserted, error } = await admin
    .from("contact_requests")
    .insert({
      allocator_id: user.id,
      strategy_id,
      message: message ?? null,
      source,
      replacement_for: replacement_for ?? null,
      mandate_context: mandate_context ?? null,
      portfolio_snapshot: snapshotInsert.portfolio_snapshot,
      snapshot_status: snapshotInsert.snapshot_status,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      // The caller may have been declined since: say where the request stands. A failed read
      // answers null, and the button then claims no status.
      const { data: existing } = await supabase
        .from("contact_requests")
        .select("status")
        .eq("allocator_id", user.id)
        .eq("strategy_id", strategy_id)
        .maybeSingle();
      return NextResponse.json(
        { error: "Already requested", status: existing?.status ?? null },
        { status: 409 },
      );
    }
    // A policy refusal is named and reported so it is visible, not a silent 500.
    if (error.code === "42501") {
      // SEC-01: code + message only; `details`/`hint` can carry row values.
      captureToSentry(
        new Error(`contact_requests insert refused: ${error.code} ${error.message}`),
        { tags: { area: "intro", stage: "insert-policy-refused" } },
      );
      return NextResponse.json(
        {
          error: "Request could not be created",
          code: INTRO_INSERT_POLICY_REFUSED,
        },
        { status: 403 },
      );
    }
    captureToSentry(
      new Error(`contact_requests insert failed: ${error.code} ${error.message}`),
      { tags: { area: "intro", stage: "insert" } },
    );
    return NextResponse.json(
      { error: "Failed to create request" },
      { status: 500 },
    );
  }

  // PostgREST should return the row on success. A null id here means
  // the insert succeeded but the select-after-insert came back empty —
  // typically an RLS read policy mismatch. Fail the request rather
  // than silently return 200 without an audit trail: "every 200 on
  // this route implies an audit row exists" is the invariant Task
  // 7.1a locks in.
  if (!inserted?.id) {
    console.error("[api/intro] Insert returned null id with no error");
    return NextResponse.json(
      { error: "Failed to create request" },
      { status: 500 },
    );
  }

  // Fire-and-forget usage funnel event. PostHog flushAt:1 keeps this
  // non-blocking — we don't await so the response isn't gated on the
  // PostHog round-trip.
  void trackUsageEventServer("intro_submitted", user.id, {
    source,
    strategy_id,
  });

  // Sprint 6 Task 7.1a — audit the intro send. entity_id pins to the
  // contact_requests row so a later forensic query can reconstruct "who
  // introduced themselves to whom, when". Fire-and-forget.
  logAuditEvent(supabase, {
    action: "intro.send",
    entity_type: "contact_request",
    entity_id: inserted.id,
    metadata: {
      source,
      strategy_id,
      replacement_for: replacement_for ?? null,
    },
  });

  // If snapshot compute didn't finish in time, enqueue the async worker.
  // Use the admin client — enqueue_compute_job is SECURITY DEFINER and
  // service-role bypasses the auth check. We await so a dropped promise
  // doesn't leave snapshot_status stuck at 'pending'.
  if (snapshotResult.kind === "pending" && inserted?.id) {
    let enqueueOk = false;
    try {
      // Phase 18 forensic thread (Day-2 Bug #1 follow-up): mirror the
      // keys/sync pattern so compute_jobs.metadata->>'correlation_id' is
      // queryable end-to-end for backfill snapshots too.
      const correlation_id = await getCorrelationId();
      // @audit-skip: downstream snapshot-compute enqueue. The
      // user-visible `intro.send` audit event was already emitted on
      // the contact_requests insert above (line ~194). This RPC
      // dispatches a backfill snapshot worker; it is internal pipeline
      // wiring, not a separate user-attributable action.
      const { error: enqueueError } = await admin.rpc("enqueue_compute_job", {
        p_strategy_id: strategy_id,
        p_kind: "compute_intro_snapshot",
        p_metadata: { contact_request_id: inserted.id, correlation_id },
      });
      if (enqueueError) {
        console.error(
          "[api/intro] failed to enqueue compute_intro_snapshot:",
          enqueueError,
        );
      } else {
        enqueueOk = true;
      }
    } catch (err) {
      console.error("[api/intro] compute_intro_snapshot enqueue threw:", err);
    }

    // Enqueue failed — promote the row to 'failed' so it doesn't sit at
    // 'pending' indefinitely. The intro itself still succeeded; only the
    // backfill snapshot is unavailable.
    if (!enqueueOk) {
      // @audit-skip: internal snapshot-enqueue recovery path. The user-visible
      // intro.send event was already emitted on the insert above; this
      // UPDATE only promotes the row's snapshot_status from 'pending' to
      // 'failed' so the client-facing UI reflects the background enqueue
      // failure. Not a user-intent mutation.
      const { error: updateErr } = await admin
        .from("contact_requests")
        .update({ snapshot_status: "failed" })
        .eq("id", inserted.id);
      if (updateErr) {
        console.error(
          "[api/intro] failed to mark snapshot_status=failed after enqueue failure:",
          updateErr,
        );
      }
    }
  }

  // Its own after(), so a failed lookup in the mail block cannot swallow it.
  after(() => sendFounderAlert({ kind: "intro_request", id: inserted.id }));

  const userEmail = user.email;
  const userId = user.id;
  // Use Next 16's `after` (≈ Vercel waitUntil) so the runtime doesn't
  // reap the email work after the response flushes.
  after(async () => {
    try {
      const [{ data: strategy }, { data: allocatorProfile }] = await Promise.all([
        admin
          .from("strategies")
          .select("id, name, user_id, disclosure_tier")
          .eq("id", strategy_id)
          .single(),
        admin.from("profiles").select("display_name, company").eq("id", userId).single(),
      ]);

      if (!strategy) return;

      const allocatorName =
        allocatorProfile?.display_name ??
        allocatorProfile?.company ??
        userEmail ??
        "An allocator";

      const disclosureTier: DisclosureTier =
        (strategy as { disclosure_tier?: DisclosureTier }).disclosure_tier ??
        "exploratory";

      // Manager identity block is only assembled for institutional-tier strategies.
      // Exploratory-tier allocator emails get a redacted "disclosed on acceptance" copy.
      let managerBlock: ManagerIdentity | null = null;
      if (strategy.user_id) {
        // Fetch email separately so the identity helper doesn't need to
        // widen its SELECT column list — email isn't part of ManagerIdentity.
        const { data: managerEmailRow } = await admin
          .from("profiles")
          .select("email")
          .eq("id", strategy.user_id)
          .single();

        if (managerEmailRow?.email) {
          try {
            notifyManagerIntroRequest(managerEmailRow.email, allocatorName, strategy.name);
          } catch (err) {
            console.error(
              "[intro] notifyManagerIntroRequest failed",
              { strategy_id, user_id: userId, err },
            );
          }
        }

        if (disclosureTier === "institutional") {
          managerBlock = await loadManagerIdentity(admin, strategy.user_id);
        }
      }

      if (userEmail) {
        try {
          notifyAllocatorOfIntroRequest(
            userEmail,
            strategy.name,
            strategy.id,
            managerBlock,
          );
        } catch (err) {
          console.error(
            "[intro] notifyAllocatorOfIntroRequest failed",
            { strategy_id, user_id: userId, err },
          );
        }
      }
    } catch (err) {
      console.error(
        "[intro] post-success notification failed",
        { strategy_id, user_id: userId, err },
      );
    }
  });

  return NextResponse.json({ success: true });
}
