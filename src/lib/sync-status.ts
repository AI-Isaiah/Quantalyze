/**
 * Phase 305: the wire contract of GET /api/strategies/[id]/sync-status and the
 * one client-side read of it, used by `useStrategySyncPoller` (both arms) and by
 * the key card's evidence baseline (`ApiKeyManager`). These reads used to go to
 * `strategy_analytics` through the browser's Supabase client; the route reads
 * the same columns on the service-role client for the signed-in owner only.
 *
 * Imports types only: every caller is a client component.
 */
import type { StrategyAnalytics } from "@/lib/types";

/** Exactly the four fields the route answers. */
export interface SyncStatusRow {
  computation_status: StrategyAnalytics["computation_status"];
  computation_error: string | null;
  computed_at: string | null;
  computation_error_job_id: string | null;
}

/** `row: null` = the strategy has no analytics row yet, a normal answer. */
export interface SyncStatusResponse {
  row: SyncStatusRow | null;
}

/** `code` is the HTTP status, or "" when no usable answer arrived. */
export interface SyncStatusReadError {
  message: string;
  code: string;
}

/**
 * The Supabase client this read replaced repeated a GET after these pauses when the
 * request was lost or answered 503/520. The pollers count a failed read towards
 * "Sync failed", so a short network drop must not reach them sooner than before.
 */
const RETRY_AFTER_MS = [1000, 2000, 4000];

async function getWithRetry(url: string): Promise<Response> {
  for (const pause of RETRY_AFTER_MS) {
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (res && res.status !== 503 && res.status !== 520) return res;
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  return fetch(url, { cache: "no-store" });
}

/**
 * Reads the status. Never throws. Two facts stay apart:
 *   - `error` null and `data` null: the read SUCCEEDED and there is no row. The
 *     route's own 404 is this answer too: the browser read it replaced found no
 *     row for a strategy that is gone or is not the caller's.
 *   - `error` set: the read did not answer (network, 401, 429, 5xx, a body that
 *     is not the route's). Never evidence that there is no row.
 */
export async function readSyncStatus(
  strategyId: string,
): Promise<
  | { data: SyncStatusRow | null; error: null }
  | { data: null; error: SyncStatusReadError }
> {
  let code = "";
  try {
    const res = await getWithRetry(`/api/strategies/${strategyId}/sync-status`);
    if (!res.ok) code = String(res.status);
    // A body that is not JSON (a framework or proxy page) throws, so such a 404
    // is a failed read and not "no row".
    const body = (await res.json()) as Partial<SyncStatusResponse> | null;
    if (res.status === 404) return { data: null, error: null };
    if (!res.ok) {
      return { data: null, error: { message: `sync-status answered HTTP ${res.status}`, code } };
    }
    if (body?.row === undefined) {
      return { data: null, error: { message: "sync-status answered a body without a row field", code } };
    }
    return { data: body.row, error: null };
  } catch (err) {
    return { data: null, error: { message: String(err), code } };
  }
}
