// Pagination: this page takes the first 200 rows ordered by pending-first
// then recency. At >200 pending requests, switch to cursor-based
// pagination (Sprint 7). The 90-day terminal-state cleanup cron referenced
// in the design note below is NOT yet implemented in migration 056 — also
// Sprint 7 (see ADR-0024 "Open questions / Sprint 7").
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { DeletionRequestActions } from "@/components/admin/DeletionRequestActions";
import { formatDayTime } from "@/lib/utils";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

export const metadata: Metadata = {
  title: "Deletion requests",
};

/** Map a row's (completed_at, rejected_at) terminal timestamps to a
 * human-readable status label. A row has at most one terminal timestamp
 * set at a time (mutually exclusive per the admin flow in ADR-0024), so
 * the precedence here is arbitrary — completed wins if both are somehow
 * set, but that's a data-integrity bug to log rather than silently pick. */
function statusOf(row: {
  completed_at: string | null;
  rejected_at: string | null;
}): string {
  if (row.completed_at) return "Sanitized";
  if (row.rejected_at) return "Rejected";
  return "Pending";
}

/**
 * /admin/deletion-requests — admin-only list of GDPR Art. 17 deletion
 * requests with approve/reject buttons.
 *
 * Sprint 6 closeout Task 7.3. Uses `isAdminUser` (legacy gate) for the
 * page itself; the approve/reject API calls use the new
 * `withRole("admin")` wrapper — matching the pattern shipped by Task 7.2
 * for `/admin/users/`.
 *
 * Listing strategy: pending requests (neither completed nor rejected)
 * come first, then recent terminal states for audit visibility. The
 * "Pending" badge surfaces the waiting queue at a glance.
 */
export default async function AdminDeletionRequestsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  // C-0006: Read `data_deletion_requests` via the user-scoped client.
  // The `deletion_admin_all` RLS policy (migration 20260408113028) gates
  // SELECT on `profiles.is_admin = true`, which already enforces the same
  // admin gate the page-level `isAdminUser()` check applies. Defense in
  // depth: if the page-level gate ever drifts, RLS still blocks the leak,
  // and we keep BYPASSRLS reserved for queries that genuinely need it.
  const { data: requests, error: requestsError } = await supabase
    .from("data_deletion_requests")
    .select(
      "id, user_id, requested_at, completed_at, rejected_at, rejection_reason, notes",
    )
    .order("completed_at", { ascending: true, nullsFirst: true })
    .order("rejected_at", { ascending: true, nullsFirst: true })
    .order("requested_at", { ascending: false })
    .limit(200);

  // A failed read must not say "0 pending": these requests carry a legal
  // deadline. Throw so ../error.tsx shows the load-error state.
  if (requestsError) {
    console.error("[admin/deletion-requests] requests query failed", requestsError);
    throw new Error("deletion requests query failed");
  }
  const rows = requests ?? [];

  // Batch-fetch the target profiles so we render "name + email" without
  // an N+1. This MUST stay on the admin (service-role) client: column-level
  // grants on `profiles.email` REVOKE SELECT from anon/authenticated and
  // GRANT only to service_role (migration 20260408233236), so the
  // user-scoped client cannot read the email column even with admin RLS.
  const admin = createAdminClient();
  // A deleted account leaves its request behind with a null user_id. A null in
  // `.in()` is sent as the text "null", which a uuid column refuses.
  const userIds = Array.from(
    new Set(rows.map((r) => r.user_id).filter((id): id is string => id !== null)),
  );
  const { data: profiles, error: profilesError } = userIds.length
    ? await admin
        .from("profiles")
        .select("id, display_name, email")
        .in("id", userIds)
    : { data: [], error: null };
  if (profilesError) {
    console.error("[admin/deletion-requests] profiles query failed", profilesError);
    throw new Error("deletion requests profiles query failed");
  }
  const profileById = new Map<
    string,
    { display_name: string | null; email: string | null }
  >();
  for (const p of profiles ?? []) {
    profileById.set(p.id, {
      display_name: p.display_name ?? null,
      email: p.email ?? null,
    });
  }

  const pending = rows.filter((r) => !r.completed_at && !r.rejected_at);
  const terminal = rows.filter((r) => r.completed_at || r.rejected_at);

  return (
    <>
      <PageHeader
        title="Deletion requests"
        description={`${pending.length} pending · ${terminal.length} closed, newest 200 shown`}
      />

      <Card padding="sm">
        {rows.length === 0 ? (
          <p className="p-6 text-center text-text-muted text-small">
            No deletion requests yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Requested</th>
                  <th className="px-4 py-3 font-medium">Terminal at</th>
                  <th className="px-4 py-3 font-medium">Notes / reason</th>
                  <th className="px-4 py-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  // `user_id` is genuinely NULLABLE on `data_deletion_requests`:
                  // verified on PROD 2026-08-12 as
                  // `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE
                  // SET NULL`, so Postgres nulls it when the account is deleted
                  // and the audit row deliberately outlives the user — which is
                  // the point of a deletion-request ledger. The old generated
                  // types declared it `string` and hid that until the
                  // regeneration; a null here means the user is gone, so there
                  // is no profile to look up.
                  const profile = r.user_id
                    ? profileById.get(r.user_id)
                    : undefined;
                  const status = statusOf(r);
                  const terminalAt = r.completed_at ?? r.rejected_at;
                  return (
                    <tr
                      key={r.id}
                      className="border-b border-border last:border-0 hover:bg-page transition-colors"
                    >
                      <td className="px-4 py-3">
                        <Badge label={status} />
                      </td>
                      <td className="px-4 py-3 text-text-primary">
                        <div className="font-medium">
                          {profile?.display_name ?? "—"}
                        </div>
                        {profile?.email && (
                          <div className="text-text-muted text-caption font-mono">
                            {profile.email}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-text-secondary text-caption whitespace-nowrap">
                        {formatDayTime(r.requested_at)}
                      </td>
                      <td className="px-4 py-3 text-text-secondary text-caption whitespace-nowrap">
                        {formatDayTime(terminalAt)}
                      </td>
                      <td className="px-4 py-3 text-text-secondary text-caption max-w-[240px]">
                        {r.rejection_reason || r.notes || "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {!r.completed_at && !r.rejected_at && (
                          <DeletionRequestActions
                            requestId={r.id}
                            who={profile?.email ?? profile?.display_name ?? "an account that no longer exists"}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
