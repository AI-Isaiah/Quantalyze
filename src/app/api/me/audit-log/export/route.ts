import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  serializeAuditLogCsv,
  type AuditLogRow,
} from "@/lib/audit-log-csv";
import { auditLogExportLimiter, checkLimit } from "@/lib/ratelimit";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import { readAllRanges } from "@/lib/read-all-pages";

/**
 * BLOCK-1: the in-memory row ceiling. `readAllRanges` enforces it as `maxRows`
 * and reports `truncated` past it, so the ceiling is named, never silent.
 */
const AUDIT_EXPORT_ROW_CAP = 10000;

/**
 * GET /api/me/audit-log/export — Phase 11 / D-05 self-serve audit-log CSV.
 *
 * Returns the caller's last 90 days of `audit_log` rows as a downloadable
 * CSV. The response is bounded at 10,000 rows (BLOCK-1 mitigation: caps
 * the in-memory `rows.map(...).join("\n")` build at roughly 2 MB so a
 * pathological caller cannot OOM the serverless function). The rows are the
 * NEWEST 10,000 of the window; when more exist the response says so by name
 * in the `X-Export-Truncated: row-cap-10000` header (and a server warning).
 *
 * Authority chain:
 *   - Per-user isolation is enforced by the existing `audit_log_owner_read`
 *     RLS policy (migration 20260407075303_portfolio_intelligence.sql:179):
 *       USING (user_id = auth.uid())
 *     We use the user-scoped Supabase client (cookies-bridged) rather
 *     than the service-role admin client so RLS does the gating at the
 *     DB layer.
 *   - The 90-day window is enforced TS-side via the `.gte('created_at', …)`
 *     filter on the SELECT chain.
 *   - The 10K row cap is `maxRows` on a PAGED read (`readAllRanges`, offset
 *     over the total order `created_at desc, id desc`). PostgREST caps every
 *     response at `max_rows` (1000), so the former single read capped at
 *     10,000 rows had only ever returned 1000 and said nothing; the read now
 *     walks every page up to the ceiling and reports a truncation.
 *
 * No CSRF check: this is a GET; CSRF defense is for state-mutating verbs.
 *
 * Rate limit (Phase 11 review fix IN-03): the 10K row cap bounds a
 * SINGLE response at ~2 MB, but does not bound the request rate. A
 * malicious authenticated user could script N-per-second hits to inflate
 * Supabase egress without bound. `auditLogExportLimiter` caps a user at
 * 10 exports per hour — well above any legitimate compliance/forensic
 * review cadence and well below abuse thresholds. Distinct from
 * `exportLimiter` (1/day for the GDPR full-account bundle).
 *
 * @audit-skip: read-only export of caller's own audit_log rows. The
 *   download itself does not mutate state; emitting an audit event for
 *   a read of audit_log would create an audit-log-of-audit-logs feedback
 *   loop. Out of scope per D-05 ("download a CSV of the last 90 days").
 *   audit-coverage.test.ts scans for .insert/.update/.delete/.upsert; the
 *   chain below uses only .select, so this pragma is defense-in-depth in
 *   case the regex is widened.
 *
 * Streaming via ReadableStream is a deliberate Phase 11+1+ deferral.
 * Today's bounded-rows approach is simpler, has zero new dependencies,
 * and gives the same 10K-cap memory ceiling as a streamed implementation
 * with rate limiting.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<NextResponse> {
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

  // Phase 11 review fix IN-03: per-user rate limit on the CSV export.
  // 10/hour bounds Supabase egress on this endpoint without gating
  // legitimate compliance review.
  const rl = await checkLimit(
    auditLogExportLimiter,
    `audit_log_export:${user.id}`,
  );
  if (!rl.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) },
      },
    );
  }

  const ninetyDaysAgo = new Date(
    Date.now() - 90 * 24 * 60 * 60 * 1000,
  ).toISOString();

  // RLS policy `audit_log_owner_read` (USING user_id = auth.uid()) does the
  // per-user gating; this client is user-scoped so the policy applies to every
  // page. BLOCK-1: `maxRows` below is the hard row ceiling — do not remove
  // without replacing with a streaming implementation. Each page is a FRESH
  // chain (postgrest-js builders mutate in place); `id` is the unique tiebreak
  // that makes the order total, so no row is skipped or repeated at a page
  // boundary.
  const read = await readAllRanges({
    label: "api/me/audit-log/export",
    maxRows: AUDIT_EXPORT_ROW_CAP,
    fetchRange: (from, to) =>
      supabase
        .from("audit_log")
        .select("created_at, action, entity_type, entity_id, metadata")
        .gte("created_at", ninetyDaysAgo)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
  });

  if (read.error) {
    console.error("[api/me/audit-log/export] query failed:", read.error);
    return NextResponse.json(
      { error: "Failed to read audit log" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const extraHeaders: Record<string, string> = {};
  if (read.truncated) {
    console.warn(
      `[api/me/audit-log/export] row-cap-${AUDIT_EXPORT_ROW_CAP}: more than ${AUDIT_EXPORT_ROW_CAP} audit rows in the 90-day window for user ${user.id}; the CSV holds the newest ${AUDIT_EXPORT_ROW_CAP}`,
    );
    extraHeaders["X-Export-Truncated"] = `row-cap-${AUDIT_EXPORT_ROW_CAP}`;
  }

  const csv = serializeAuditLogCsv(read.data as AuditLogRow[]);
  const filename = `quantalyze-audit-log-${new Date()
    .toISOString()
    .slice(0, 10)}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      ...NO_STORE_HEADERS,
      ...extraHeaders,
    },
  });
}
