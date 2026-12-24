import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { redirect } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { appRoleLabel, profileRoleLabel } from "@/lib/display-labels";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

export const metadata: Metadata = {
  title: "Users",
};

/**
 * /admin/users — admin-only list of all users with their current role
 * assignments. Drill-in to /admin/users/[id] to grant/revoke roles.
 *
 * Sprint 6 closeout Task 7.2. Uses `isAdminUser` (legacy gate) because
 * this page predates the Sprint 7 `withRole` rollout. The underlying
 * grant/revoke route DOES use `withRole("admin")` — the pilot site
 * referenced in ADR-0005.
 */
export default async function AdminUsersPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  const admin = createAdminClient();

  // P463 (audit-2026-05-07): cap user_app_roles read at 500 to match the
  // profiles cap above. Pre-fix the join read was unbounded, which would
  // OOM the admin page once the role table grows past a few thousand
  // rows. 500 is large enough to cover the 500-profile slice plus
  // multi-role users; if we ever need more, the right answer is
  // pagination, not a larger limit.
  const USER_APP_ROLES_LIMIT = 500;
  const [{ data: profiles, error: profilesError }, { data: roleRows, error: rolesError }] = await Promise.all([
    admin
      .from("profiles")
      .select("id, display_name, company, email, is_admin, role, created_at")
      .order("created_at", { ascending: false })
      .limit(500),
    admin
      .from("user_app_roles")
      .select("user_id, role")
      .limit(USER_APP_ROLES_LIMIT),
  ]);
  // A failed read must not render as "No users found" or as users with no role.
  if (profilesError || rolesError) {
    console.error("[admin/users] query failed", { profilesError, rolesError });
    throw new Error("users query failed");
  }
  const atRoleLimit = (roleRows?.length ?? 0) >= USER_APP_ROLES_LIMIT;

  // Build a lookup map so the template doesn't need a per-row DB trip.
  const rolesByUser = new Map<string, string[]>();
  for (const r of roleRows ?? []) {
    const list = rolesByUser.get(r.user_id) ?? [];
    list.push(r.role);
    rolesByUser.set(r.user_id, list);
  }

  const rows = profiles ?? [];

  return (
    // RT-W2 (Phase 54 / VERIFY-05): cap this admin page at the DESIGN.md
    // "Max content width (main content area)" measure (1100px) so it doesn't
    // fluid-fill to ~1920px via DashboardChrome's `isWide` allow-list. The users
    // list is a narrow (5-col) table that reads better at 1100px than stretched
    // to 1920px; only the ultra-wide allocator tables (allocations/compare/
    // discovery) keep the 1920px measure. The shell `isWide` regex is CONTEXT-locked.
    <div className="mx-auto max-w-[1100px]">
      <PageHeader
        title="Users"
        description="Grant or revoke app roles. Changes are audited."
      />

      <Card padding="sm">
        {rows.length === 0 ? (
          <p className="p-6 text-center text-text-muted text-small">
            No users found.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Email</th>
                  <th className="px-4 py-3 font-medium">Profile role</th>
                  <th className="px-4 py-3 font-medium">App roles</th>
                  <th className="px-4 py-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const appRoles = rolesByUser.get(p.id) ?? [];
                  return (
                    <tr
                      key={p.id}
                      className="border-b border-border last:border-0 hover:bg-page transition-colors"
                    >
                      <td className="px-4 py-3 text-text-primary font-medium">
                        {p.display_name}
                        {p.company && (
                          <span className="ml-2 text-text-muted text-caption">
                            ({p.company})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-text-secondary text-caption font-mono">
                        {p.email ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-text-secondary text-caption">
                        {profileRoleLabel(p.role)}
                        {p.is_admin && (
                          <Badge label="Legacy admin" className="ml-2" />
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {appRoles.length === 0 ? (
                          <span className="text-text-muted text-caption italic">
                            none
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {appRoles.map((r) => (
                              <Badge key={r} label={appRoleLabel(r)} />
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/admin/users/${p.id}`}
                          className="text-caption text-accent hover:underline underline-offset-4"
                        >
                          Manage →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {atRoleLimit && (
          <p
            className="px-4 py-3 text-text-muted text-micro italic"
            data-testid="user-app-roles-limit-notice"
          >
            Showing 500 most recent role assignments — refine search to narrow.
          </p>
        )}
      </Card>
    </div>
  );
}
