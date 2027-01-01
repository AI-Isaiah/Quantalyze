import type { SupabaseClient } from "@supabase/supabase-js";
import { captureToSentry } from "@/lib/sentry-capture";

/** No further account is started after this. The caller's `maxDuration` leaves room for the one in progress. */
export const REPEAT_ERASURES_BUDGET_MS = 60_000;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/**
 * Repeats the erasure of every account whose deletion request is completed, so that a row
 * written for it by work that was still running at the erasure goes too. Returns false when
 * the requests could not be read, an account failed, or the time ran out.
 *
 * Per account, `clear_erased_log_details` runs FIRST: it refuses an account that is not erased,
 * and `sanitize_user` would erase any account it is given. Never swap the two. A user can write
 * a request of their own, so a live account in the list is skipped and counted, not a failure.
 *
 * Each read asks for the next account, not the next request, so many requests of one account
 * cost one step. The first account is a random one, and the list is walked round once: if the
 * time runs out, every night leaves out other accounts.
 *
 * An erased account whose request is still open (its export files or log details could not be
 * removed) is not in the list. An admin sees that request and approves it again, which repeats
 * the whole erasure.
 *
 * Reports carry a step, an error code and counts only: a database message can name the account.
 */
export async function repeatErasures(admin: SupabaseClient): Promise<boolean> {
  const deadline = Date.now() + REPEAT_ERASURES_BUDGET_MS;
  const start = crypto.randomUUID();
  let after = start;
  let wrapped = false;
  let repeated = 0;
  let skipped = 0;
  const problems: Record<string, number> = {};
  const problem = (what: string) => {
    problems[what] = (problems[what] ?? 0) + 1;
  };

  for (;;) {
    if (Date.now() >= deadline) {
      problem("out of time");
      break;
    }
    let query = admin
      .from("data_deletion_requests")
      .select("user_id")
      .not("completed_at", "is", null)
      .gt("user_id", after);
    if (wrapped) query = query.lte("user_id", start);
    const { data, error } = await query.order("user_id", { ascending: true }).limit(1);
    if (error) {
      problem(`list: ${error.code || "no code"}`);
      break;
    }
    const p_user_id: string | undefined = data[0]?.user_id;
    if (!p_user_id) {
      if (wrapped) break;
      wrapped = true;
      after = NIL_UUID;
      continue;
    }
    after = p_user_id;

    const cleared = await admin.rpc("clear_erased_log_details", { p_user_id });
    if (cleared.error) {
      const { code, message } = cleared.error;
      if (code === "55000" && message === "clear_erased_log_details: the account is not erased") skipped += 1;
      else problem(`clear_erased_log_details: ${code || "no code"}`);
      continue;
    }
    const erased = await admin.rpc("sanitize_user", { p_user_id });
    if (erased.error) problem(`sanitize_user: ${erased.error.code || "no code"}`);
    else repeated += 1;
  }

  console.info(`[repeatErasures] repeated=${repeated} skipped_not_erased=${skipped}`);
  if (Object.keys(problems).length === 0) return true;
  console.error("[repeatErasures] not every erasure was repeated:", problems);
  await captureToSentry(new Error("repeat-erasures: not every erasure was repeated"), {
    tags: { op: "repeatErasures" },
    extra: { problems, repeated, skipped },
    level: "error",
  });
  return false;
}
