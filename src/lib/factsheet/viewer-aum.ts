import type { SupabaseClient } from "@supabase/supabase-js";
import { isProfileApproved } from "@/lib/approval";
import { captureToSentry, shouldCaptureNow } from "@/lib/sentry-capture";
import type { FactsheetPayload } from "@/lib/factsheet/types";

/**
 * 194 D-06 / D-22: AUM is shown ONLY to a signed-in allocator or to the strategy's own
 * manager. This is the one rule behind the tearsheet's AUM row, the v2 factsheet's AUM chip
 * and the factsheet JSON-LD `feesAndCommissionsSpecification`.
 *
 * "Allocator" is the marketplace persona on `profiles.role` (`allocator` or `both`), the same
 * predicate Phase 109 made the sole persona source for every page guard and API. It is NOT the
 * `user_app_roles` 'allocator' row: nothing has written that row since its one-shot backfill on
 * 2026-04-18, so PROD holds none and reading it shut this lane for every allocator. Founder
 * rulings 2026-12-14: the persona must also be APPROVED (`isProfileApproved`), because
 * `profiles.role` is self-declared at signup while the status columns are set by an admin;
 * `is_admin` counts as approved, so an admin at `role='both'` sees AUM.
 *
 * `viewerId` is the server-validated id from `supabase.auth.getUser()` (never `getSession()`,
 * never client input); null for an anonymous viewer. `strategyOwnerId` is the id on the
 * server-read strategy row. Fail closed: an anonymous viewer, a failed profile read, a missing
 * profile row and any throw all answer false.
 *
 * The answer is PER VIEWER, so callers must apply it at render time, never to a payload the
 * shared id-keyed cache serves.
 */
/**
 * A failed gate shuts the allocator lane with no visible error, which is how the
 * `user_app_roles` defect went unnoticed. Each failure is also captured to Sentry, throttled per
 * kind because the factsheet is a public, high-traffic page. The log line stays unconditional.
 */
function reportGateFailure(
  kind: "lookup_error" | "missing_profile" | "threw",
  err: unknown,
  viewerId: string,
  logTag: string,
): void {
  // Reporting must never turn a closed gate into a throw: the gate's answer is already false.
  try {
    if (!shouldCaptureNow(`aum-gate:${kind}`)) return;
    const code = (err as { code?: unknown } | null)?.code;
    void captureToSentry(err, {
      tags: { aum_gate_failure: "true", aum_gate_kind: kind, aum_gate_code: typeof code === "string" ? code : "unknown" },
      extra: { viewerId, logTag },
      level: kind === "missing_profile" ? "warning" : "error",
    });
  } catch (reportErr) {
    console.error(`${logTag} aum gate failure could not be reported:`, reportErr);
  }
}

export async function canViewAum(
  supabase: SupabaseClient,
  viewerId: string | null,
  strategyOwnerId: string | null | undefined,
  logTag = "[aum]",
): Promise<boolean> {
  if (viewerId == null) return false;
  try {
    if (strategyOwnerId != null && viewerId === strategyOwnerId) return true;
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("role, allocator_status, manager_status, is_admin")
      .eq("id", viewerId)
      .maybeSingle();
    if (error) {
      console.error(`${logTag} aum gate failed:`, error);
      reportGateFailure("lookup_error", error, viewerId, logTag);
      return false;
    }
    if (!profile) {
      console.error(`${logTag} aum gate failed: no profile row for viewer`, { viewerId });
      reportGateFailure("missing_profile", new Error("Profile row missing for auth user"), viewerId, logTag);
      return false;
    }
    const isAllocator = profile.role === "allocator" || profile.role === "both";
    return isAllocator && isProfileApproved({ ...profile, is_admin: profile.is_admin === true });
  } catch (err) {
    console.error(`${logTag} aum gate failed:`, err);
    reportGateFailure("threw", err, viewerId, logTag);
    return false;
  }
}

/**
 * 194 D-22 (security review): hiding the chip is not enough, because the payload object is
 * serialised into the page for the client component. A viewer who may not see AUM gets a
 * per-request COPY with `aum` and `maxCapacity` nulled (the USD view's payload too); the
 * cached object is never mutated.
 *
 * Phase 283 (UPKP-02, founder ruling 2026-12-09, "Allocators + own manager"): the Trades
 * dollar figures (gross volume, mean trade size, daily and monthly turnover in dollars,
 * expectancy) and the exposure series points (USD notional) are an AUM proxy under the same
 * rule, so the same copy also carries `tradeStats.dollars: "gated"` and
 * `panelSeries.exposure: { state: "gated" }`, on the native payload and on `usdView.payload`.
 * The ABSENCE verdict is deliberately kept: an all-null dollar group and an absent or
 * read_failed exposure block pass through untouched, so a viewer is told the series is not
 * stored or could not be read, never that it is shown to allocators. Counts, ratios and the
 * turnover series (a fraction of peak gross exposure) are not an AUM proxy and are not stripped.
 *
 * The LP-report PDF renders as an anonymous viewer (a fresh headless browser that loads
 * `/factsheet/<id>` from the id alone, forwarding no cookie, header or session), so
 * `showAum` is false for it and the report carries the stripped form.
 */
export function withViewerAum(payload: FactsheetPayload, showAum: boolean): FactsheetPayload {
  if (showAum) return payload;
  const strip = (p: FactsheetPayload): FactsheetPayload => {
    const out: FactsheetPayload = { ...p, aum: null, maxCapacity: null };
    const dollars = p.tradeStats?.dollars;
    if (p.tradeStats && dollars && dollars !== "gated" && Object.values(dollars).some((v) => Number.isFinite(v))) {
      out.tradeStats = { ...p.tradeStats, dollars: "gated" };
    }
    if (p.panelSeries && p.panelSeries.exposure.state === "present") {
      out.panelSeries = { ...p.panelSeries, exposure: { state: "gated" } };
    }
    return out;
  };
  if (!payload.usdView) return strip(payload);
  return { ...strip(payload), usdView: { ...payload.usdView, payload: strip(payload.usdView.payload) } };
}
