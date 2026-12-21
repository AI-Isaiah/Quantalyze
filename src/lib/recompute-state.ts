/**
 * Phase 294 KEYREMOVAL (KEY-01, UI-SPEC S8.4): what the pending-recompute note reads, and
 * the rule that turns it into the note's lines.
 *
 * A disconnect, delete or reconnect recomputes the allocator's book in a background job.
 * The note stays until the saved figures include the change. The done-signal is the
 * `lifecycle_watermark` the compose writes into the equity_curve payload: the newest
 * lifecycle stamp it read. `computed_at` alone is not enough, a compose that started before
 * the change can be saved after it.
 *
 * ⚠️ `readRecomputeState` NEVER throws. A failed read logs, reports to Sentry once and
 * answers `null`, which a caller must render as nothing at all, never as "nothing pending".
 *
 * ⚠️ PRECONDITION: call it only after the request's session resolved a user, with that
 * request's client. Without a `sub` claim the status RPC and the owner RLS both answer
 * empty WITHOUT an error. An admin client would defeat the owner scoping of both reads.
 *
 * ⚠️ A job's `updated_at` is its LAST WRITE (a running row's moves on heartbeats), so a job
 * row only ever marks a line failed. Only the watermark rule clears one (PR1 review R2-L1).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { writtenAtMicros } from "@/lib/holdings-account-day";
import { DAILY_RECOMPUTE_TIME_UTC, nextDailyRecomputeDay } from "@/lib/recompute-schedule";
import { captureToSentry } from "@/lib/sentry-capture";

/** One row of `get_allocator_recompute_state()`, as returned: one per target. */
export interface RecomputeJob {
  kind: string;
  api_key_id: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

/** The `equity_curve` row of `allocator_equity_derived`. */
export interface RecomputeCurveRow {
  computed_at: string | null;
  payload: unknown;
}

export interface RecomputeState {
  jobs: RecomputeJob[];
  /** Raw `computed_at` of the equity_curve row, refusal rows included. */
  curveComputedAt: string | null;
  /** `payload.lifecycle_watermark`; null when the payload has no such key (legacy). */
  watermark: string | null;
  /** `computed_at` of each `key_inputs:<id>` row, by key id. */
  keyInputsComputedAt: Record<string, string>;
}

export interface RecomputeKey {
  id: string;
  label: string;
  disconnected_at?: string | null;
  deleted_at?: string | null;
  reconnected_at?: string | null;
}

export interface RecomputeNoteLine {
  keyId: string;
  keyLabel: string;
  action: "disconnected" | "deleted" | "reconnected";
  changedAt: string;
  state: "pending" | "failed";
  figuresComputedAt: string;
  /** `HH:MM`, UTC. */
  scheduleTimeUtc: string;
  /** `YYYY-MM-DD`, UTC. Null when no key is eligible: the daily run then never composes this book. */
  nextRunDay: string | null;
}

/** A user holds a handful of keys; the bound only keeps the read under PostgREST's cap. */
const KEY_INPUTS_LIMIT = 500;
const KEY_INPUTS_PREFIX = "key_inputs:";

function isJob(row: unknown): row is RecomputeJob {
  const r = row as Partial<RecomputeJob> | null;
  return (
    typeof r?.kind === "string" &&
    (r.api_key_id === null || typeof r.api_key_id === "string") &&
    typeof r.status === "string" &&
    typeof r.created_at === "string" &&
    // Throws on anything that is not an instant; the reader's catch reports it.
    Number.isSafeInteger(writtenAtMicros(r.updated_at as string))
  );
}

/**
 * Reads the job states and the derived rows behind the note. `curve` is for a caller that
 * already read the equity_curve row (the dashboard), so the note's done-signal and the
 * figures on screen come from ONE read. `hold` as in `readViewerAum`.
 */
export async function readRecomputeState(
  supabase: SupabaseClient,
  opts: { hold?: (capture: Promise<unknown>) => void; curve?: RecomputeCurveRow | null } = {},
): Promise<RecomputeState | null> {
  const fail = (message: string, err: unknown): null => {
    console.error(`[readRecomputeState] ${message}`, err);
    const capture = captureToSentry(err, { tags: { op: "readRecomputeState" }, level: "error" });
    opts.hold?.(capture);
    return null;
  };

  try {
    const [jobs, curve, inputs] = await Promise.all([
      supabase.rpc("get_allocator_recompute_state"),
      opts.curve !== undefined
        ? { data: opts.curve, error: null }
        : supabase
            .from("allocator_equity_derived")
            .select("computed_at, payload")
            .eq("kind", "equity_curve")
            .maybeSingle(),
      supabase
        .from("allocator_equity_derived")
        .select("kind, computed_at")
        .like("kind", `${KEY_INPUTS_PREFIX}%`)
        .limit(KEY_INPUTS_LIMIT),
    ]);
    const error = jobs.error ?? curve.error ?? inputs.error;
    if (error) return fail("read failed - the page shows no recompute note:", error);
    if (!Array.isArray(jobs.data) || !jobs.data.every(isJob) || !Array.isArray(inputs.data)) {
      return fail(
        "a read returned an unexpected shape - the page shows no recompute note:",
        new Error("recompute state read returned an unexpected shape"),
      );
    }

    const row = curve.data as RecomputeCurveRow | null;
    const watermark =
      (row?.payload as { lifecycle_watermark?: string | null } | null | undefined)
        ?.lifecycle_watermark ?? null;
    // A stamp the rule cannot compare is a failed read, not an old or a new one.
    if (watermark !== null) writtenAtMicros(watermark);

    const keyInputsComputedAt: Record<string, string> = {};
    for (const r of inputs.data as Array<{ kind: string; computed_at: string }>) {
      keyInputsComputedAt[r.kind.slice(KEY_INPUTS_PREFIX.length)] = r.computed_at;
    }

    return {
      jobs: jobs.data,
      curveComputedAt: row?.computed_at ?? null,
      watermark,
      keyInputsComputedAt,
    };
  } catch (err) {
    return fail("threw - the page shows no recompute note:", err);
  }
}

/** A key's latest lifecycle change. Reconnect clears `disconnected_at`, so this order holds. */
function latestChange(
  key: RecomputeKey,
): Pick<RecomputeNoteLine, "action" | "changedAt"> | null {
  if (key.deleted_at) return { action: "deleted", changedAt: key.deleted_at };
  if (key.disconnected_at) return { action: "disconnected", changedAt: key.disconnected_at };
  if (key.reconnected_at) return { action: "reconnected", changedAt: key.reconnected_at };
  return null;
}

/**
 * One line per key whose latest change the figures do not yet include, oldest change first.
 * With no derived `computed_at` (a book never composed) there are no figures to date, so no
 * line. Stamps are compared as instants to the microsecond, never as strings.
 *
 * `eligibleKeyIds` are the keys passing `isPerKeyDailiesEligibleKey` (queries.ts), the ones the
 * daily job derives. A reconnected key outside it (revoked since) gets no further derive, so its
 * `key_inputs` row can never become newer and only the watermark decides.
 */
export function buildRecomputeNotes({
  keys,
  eligibleKeyIds,
  state,
  now,
}: {
  keys: readonly RecomputeKey[];
  eligibleKeyIds: ReadonlySet<string>;
  state: RecomputeState;
  now: Date;
}): RecomputeNoteLine[] {
  const figuresComputedAt = state.curveComputedAt;
  if (figuresComputedAt === null) return [];

  const lines: Array<{ micros: number; line: RecomputeNoteLine }> = [];
  for (const key of keys) {
    const change = latestChange(key);
    if (!change) continue;
    const micros = writtenAtMicros(change.changedAt);
    const reconnected = change.action === "reconnected";

    let included =
      state.watermark === null
        ? writtenAtMicros(figuresComputedAt) > micros
        : writtenAtMicros(state.watermark) >= micros;
    if (included && reconnected && eligibleKeyIds.has(key.id)) {
      const inputsAt = state.keyInputsComputedAt[key.id];
      included = inputsAt !== undefined && writtenAtMicros(inputsAt) > micros;
    }
    if (included) continue;

    const failed = state.jobs.some(
      (job) =>
        (job.kind === "derive_allocator_equity" ||
          (reconnected && job.kind === "derive_broker_dailies" && job.api_key_id === key.id)) &&
        job.status === "failed_final" &&
        writtenAtMicros(job.updated_at) >= micros,
    );
    lines.push({
      micros,
      line: {
        keyId: key.id,
        keyLabel: key.label,
        ...change,
        state: failed ? "failed" : "pending",
        figuresComputedAt,
        scheduleTimeUtc: DAILY_RECOMPUTE_TIME_UTC,
        nextRunDay: eligibleKeyIds.size > 0 ? nextDailyRecomputeDay(now) : null,
      },
    });
  }
  return lines.sort((a, b) => a.micros - b.micros).map((l) => l.line);
}
