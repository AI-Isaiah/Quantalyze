import type { SupabaseClient } from "@supabase/supabase-js";
import { captureToSentry } from "@/lib/sentry-capture";
import { holdCapture } from "@/lib/hold-capture";

/** Covers clock skew between this server and the database. A repeat enqueue is deduplicated. */
const SKEW_MS = 5 * 60 * 1000;

/** Below PostgREST's 1000-row cap. A sweep that reaches it is reported, never cut short in silence. */
const SWEPT_KEYS_LIMIT = 500;

/**
 * Phase 294 KEYREMOVAL (KEY-01): queue a recompute for every book a wizard-draft sweep just
 * removed a key from. The sweep RPCs tombstone a key that has history but queue nothing, and
 * the daily run composes a book only through its live keys, so a book whose last key was swept
 * would keep counting it as live for good.
 *
 * `admin` is the service client (`enqueue_compute_job` for another user needs it); pass `userId`
 * when the sweep was one user's. Never throws: the sweep has committed, so a failure is reported
 * and does not fail the caller.
 */
export async function recomposeSweptBooks(
  admin: SupabaseClient,
  { startedAt, userId }: { startedAt: Date; userId?: string },
): Promise<void> {
  const fail = (err: unknown): void => {
    console.error("[recomposeSweptBooks] a swept book was not queued for a recompute:", err);
    holdCapture(captureToSentry(err, { tags: { op: "recomposeSweptBooks" }, level: "error" }));
  };
  try {
    let read = admin
      .from("api_keys")
      .select("user_id")
      .gte("deleted_at", new Date(startedAt.getTime() - SKEW_MS).toISOString());
    if (userId) read = read.eq("user_id", userId);
    const { data, error } = await read.limit(SWEPT_KEYS_LIMIT);
    if (error) return fail(error);
    if (data.length === SWEPT_KEYS_LIMIT) {
      fail(new Error(`the sweep reached the ${SWEPT_KEYS_LIMIT}-key read limit; some books may be missing`));
    }

    for (const allocatorId of new Set(data.map((k) => k.user_id as string))) {
      const { error: enqueueError } = await admin.rpc("enqueue_compute_job", {
        p_strategy_id: null,
        p_allocator_id: allocatorId,
        p_kind: "derive_allocator_equity",
      });
      if (enqueueError) fail(enqueueError);
    }
  } catch (err) {
    fail(err);
  }
}
