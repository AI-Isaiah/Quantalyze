/**
 * Phase 305: stands in for `@/lib/sync-status` in the wizard step's tests. Those
 * files script the poll's row in the same `createClient` double that scripts the
 * step's other reads, so this asks that double for the row, with the select the
 * ladder arm used before the read moved to the route. The answer shape is the
 * helper's: `{ data: row | null, error }`.
 *
 *   vi.mock("@/lib/sync-status", () => import("@/test/helpers/sync-status-double"));
 *
 * The real helper is covered in `src/lib/sync-status.test.ts`, the route in its own
 * test, and both on the wizard's tick in
 * `SyncPreviewStep.poll-disjointness.runtime.test.tsx`.
 */
import { createClient } from "@/lib/supabase/client";

export async function readSyncStatus(strategyId: string) {
  return createClient()
    .from("strategy_analytics")
    .select("computation_status, computation_error")
    .eq("strategy_id", strategyId)
    .maybeSingle();
}
