import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeCompare } from "@/lib/timing-safe-compare";
import { recomposeSweptBooks } from "@/lib/recompose-swept-books";
import { repeatErasures } from "@/lib/repeat-erasures";
import { captureToSentry } from "@/lib/sentry-capture";

/**
 * Vercel Cron — daily (02:00 UTC). Deletes ABANDONED wizard-draft strategies
 * (`source='wizard' AND status='draft'`) and best-effort revokes their now-
 * orphaned API keys, in ONE atomic transaction via the
 * `cleanup_abandoned_wizard_drafts()` RPC (SECURITY DEFINER, migration
 * 20260713120000). The route is a thin auth gate + single-RPC dispatch +
 * response shaping; the DB owns the predicate and atomicity.
 *
 * Abandonment window = no edit for 30 days, measured on
 * `strategies.draft_edited_at` (lives in the RPC, NOT here — the old
 * route-level day-count constant is gone). It is what the product promises on
 * /strategies, /security and in the wizard's errors. The column is NULL once a
 * strategy has left `draft`, and NULL is never swept, so a strategy that was
 * ever submitted or published is safe (migration 20261224055000).
 *
 * M-0255: REJECTED wizard drafts (status='draft' but `review_note` set by the
 * admin reject path) are EXEMPT — sweeping
 * them would CASCADE-delete a row the user may still re-edit. The exemption
 * (`review_note IS NULL`) is now enforced INSIDE the RPC.
 *
 * Race safety (CLEAN-01): the sweep first locks the drafts it may delete,
 * re-checking `status='draft'`. finalize (`finalize_wizard_strategy`) promotes
 * draft→pending_review via a committed guarded UPDATE under `SELECT … FOR
 * UPDATE` (verified in 96-01) — READ-COMMITTED EvalPlanQual serializes the two
 * on the row lock, so no torn state. Residual "cron wins → finalize 404s
 * (GATE_DRAFT_GONE)" is clean/recoverable.
 *
 * Response is monitor-stable: `{deleted, orphaned_keys_revoked,
 * key_sweep_errors, blocked_drafts}`. `blocked_drafts` counts the drafts that
 * another row refused to let go or that were too heavy for the statement
 * timeout: they are kept, reported to Sentry and tried again the next night,
 * and the others still go (migration 20261224056200).
 * `key_sweep_errors` is now CONSTANTLY 0 — any other failure fails the
 * WHOLE call → a plain 500, which Vercel Cron treats as FAILED and alerts on
 * (preserving H-1251's loud-degradation intent without the old per-key
 * machinery). The key is kept in the shape so monitors read it uniformly.
 *
 * Second step, after the drafts and whatever their result: `repeatErasures`
 * repeats the erasure of every account whose deletion request is completed. If
 * it fails, a run that is otherwise fine answers 500; the drafts stay cleaned.
 *
 * Schedule: daily, so an abandoned draft goes 30-31 days after its last edit —
 * see `vercel.json` (`/api/cron/cleanup-wizard-drafts`, `0 2 * * *`).
 *
 * Auth: Bearer ${CRON_SECRET}, timing-safe — mirrors cleanup-ack-tokens.
 * Vercel Cron dispatches GET; POST accepted for manual incident response.
 *
 * @audit-skip: cron garbage collection, no user attribution. The user-driven
 * /api/strategies/draft/[id] DELETE handler emits an audit event for
 * user-initiated cleanup; this sweep collects drafts the user never returned
 * to finish, and the deletion happens inside the SECURITY DEFINER RPC.
 */

export const dynamic = "force-dynamic";

// The drafts run first and take seconds. The repeat starts no account after REPEAT_ERASURES_BUDGET_MS (60 s).
export const maxDuration = 120;

// Soft sanity threshold (observability only, NOT a hard cap): a single cron run
// deleting more than this many drafts is almost certainly a runaway first-run and
// must be loud in the logs. A hard cap mid-sweep would break the RPC's single-
// transaction atomicity, so this only escalates the log level — behavior is
// unchanged (the route still returns 200 with the counts).
const CLEANUP_SANITY_WARN_THRESHOLD = 500;

async function handle(req: NextRequest): Promise<NextResponse> {
  const auth = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${process.env.CRON_SECRET}`;
  if (!process.env.CRON_SECRET || !safeCompare(auth, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  let drafts: NextResponse;
  let repeated: boolean;
  try {
    drafts = await cleanUpDrafts(admin);
  } finally {
    // @audit-skip: repeats an erasure that an admin approved and that was audited then.
    repeated = await repeatErasures(admin);
  }
  if (repeated || !drafts.ok) return drafts;
  return NextResponse.json({ error: "Erasure repeat failed" }, { status: 500 });
}

async function cleanUpDrafts(admin: ReturnType<typeof createAdminClient>): Promise<NextResponse> {
  const startedAt = new Date();

  // One atomic transaction owns the whole job (draft sweep + scoped orphaned-
  // key revoke). RETURNS TABLE(deleted_drafts int, swept_keys int,
  // blocked_drafts uuid[], stopped_early boolean) → supabase-js hands back `data` as an array of one row.
  const { data, error } = await admin.rpc("cleanup_abandoned_wizard_drafts");

  if (error) {
    console.error(
      "[cron/cleanup-wizard-drafts] cleanup RPC failed:",
      error,
    );
    // The whole run rolled back: every abandoned draft and its credentials stay until a run succeeds.
    await captureToSentry(error, {
      tags: { route: "cron.cleanup-wizard-drafts", stage: "rpc" },
      level: "error",
    });
    // Generic envelope — keep the raw PostgREST message in the log, not the
    // response body (it can carry SQL state / table / constraint names).
    return NextResponse.json(
      { error: "Cron cleanup failed" },
      { status: 500 },
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { deleted_drafts?: number; swept_keys?: number; blocked_drafts?: string[]; stopped_early?: boolean }
    | null
    | undefined;

  const deleted = row?.deleted_drafts ?? 0;
  const orphanedKeysRevoked = row?.swept_keys ?? 0;
  const blockedDrafts = row?.blocked_drafts ?? [];

  // 294 KEYREMOVAL: a swept key with history was tombstoned, and the RPC queues no recompute.
  // @audit-skip: queues a derived-figures recompute; the key removal itself is swept by the cron.
  if (orphanedKeysRevoked > 0) await recomposeSweptBooks(admin, { startedAt });

  // Another row still names these drafts, or they were too heavy for the timeout, so the database kept them, with their
  // credentials. The run itself succeeded, so this is the only place that says so. They are tried again every night.
  if (blockedDrafts.length > 0) {
    console.error(`[cron/cleanup-wizard-drafts] ${blockedDrafts.length} abandoned draft(s) could not be deleted`);
    await captureToSentry(new Error("cleanup-wizard-drafts: abandoned drafts could not be deleted"), {
      tags: { route: "cron.cleanup-wizard-drafts", stage: "blocked" },
      extra: { blocked_draft_ids: blockedDrafts },
      level: "error",
    });
  }

  // The run used up its time and left drafts for the next night. Once is harmless; every night means that somebody's drafts
  // are too heavy, and that credentials stay longer than the 30 days we promise.
  if (row?.stopped_early) {
    console.warn("[cron/cleanup-wizard-drafts] ran out of time; the remaining drafts are left for the next run");
    await captureToSentry(new Error("cleanup-wizard-drafts: ran out of time"), {
      tags: { route: "cron.cleanup-wizard-drafts", stage: "stopped_early" },
      extra: { deleted, blocked: blockedDrafts.length },
      level: "warning",
    });
  }

  // Observability for a DESTRUCTIVE cron: Vercel Cron only alerts on non-2xx, so a
  // large SUCCESSFUL deletion would otherwise be invisible. Always log the
  // magnitude on success so the first real destructive run is auditable.
  console.info(
    `[cron/cleanup-wizard-drafts] deleted=${deleted} orphaned_keys_revoked=${orphanedKeysRevoked}`,
  );
  // Soft sanity warning (NOT a hard cap — see CLEANUP_SANITY_WARN_THRESHOLD):
  // escalate to WARN so a runaway sweep is loud without altering behavior.
  if (deleted > CLEANUP_SANITY_WARN_THRESHOLD) {
    console.warn(
      `[cron/cleanup-wizard-drafts] unexpectedly large cleanup: deleted=${deleted} exceeds sanity threshold ${CLEANUP_SANITY_WARN_THRESHOLD} — verify this is not a runaway sweep`,
    );
  }

  return NextResponse.json({
    deleted,
    orphaned_keys_revoked: orphanedKeysRevoked,
    // Constant 0: a key that fails to go ends the transaction and short-circuits
    // above to a 500. Kept for monitor-shape continuity across clean runs.
    key_sweep_errors: 0,
    blocked_drafts: blockedDrafts.length,
  });
}

export const GET = handle;
export const POST = handle;
