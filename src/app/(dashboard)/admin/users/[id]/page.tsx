import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { captureToSentry } from "@/lib/sentry-capture";
import { redirect, notFound } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { UserRolesPanel } from "@/components/admin/UserRolesPanel";
import type { AppRole } from "@/lib/auth";
import { profileRoleLabel, profileStatusLabel } from "@/lib/display-labels";
import { formatDayTime } from "@/lib/utils";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

/**
 * Tab title. The display name is read with the service-role client, so the
 * page's own admin gate (`isAdminUser`) runs first: a signed-out or non-admin
 * caller gets the fixed title and causes no profile read. Only `display_name`
 * is selected, never the email. A miss or read error falls back to "User", and
 * a read error is captured.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !(await isAdminUser(supabase, user))) return { title: "User" };

  const { data, error } = await createAdminClient()
    .from("profiles")
    .select("display_name")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    captureToSentry(new Error(error.message), {
      tags: { route: "admin/users/[id]/page", stage: "generate-metadata" },
    });
  }
  if (error || !data?.display_name) return { title: "User" };
  return { title: `User: ${data.display_name}` };
}

/**
 * /admin/users/[id] — role-provisioning detail page for a single user.
 *
 * Sprint 6 closeout Task 7.2. The page is admin-gated via `isAdminUser`
 * (legacy gate for the page itself; the grant/revoke API it calls uses
 * the new `withRole("admin")` wrapper — see ADR-0005).
 *
 * Next.js 16 async params: `params` is a Promise and must be awaited.
 */
export default async function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  const admin = createAdminClient();

  const [{ data: profile, error: profileError }, { data: roleRows, error: rolesError }] =
    await Promise.all([
    admin
      .from("profiles")
      .select(
        "id, display_name, company, email, role, is_admin, allocator_status, manager_status, created_at",
      )
      .eq("id", id)
      .maybeSingle(),
    admin
      .from("user_app_roles")
      .select("role, granted_at, granted_by")
      .eq("user_id", id)
      .order("granted_at", { ascending: true }),
  ]);

  // A failed read must not read as "no such user" or as a user without roles beside
  // live grant and revoke controls. 22P02 is an id that is not a uuid: that is a 404.
  if ((profileError && profileError.code !== "22P02") || (profile && rolesError)) {
    console.error("[admin/users/id] query failed", { profileError, rolesError });
    throw new Error("user detail query failed");
  }
  if (!profile) {
    notFound();
  }

  const currentRoles: AppRole[] = (roleRows ?? [])
    .map((r) => r.role as AppRole)
    .filter((r): r is AppRole =>
      ["admin", "allocator", "quant_manager", "analyst"].includes(r),
    );

  // Resolve granter emails so the panel can render "Granted YYYY-MM-DD
  // by <email>" under each active role chip. One SELECT IN(...) — the
  // distinct granter set is small (typically 1-3 admins in the pilot).
  // NULL granted_by rows (backfilled historical rows) are skipped.
  const granterIds = Array.from(
    new Set(
      (roleRows ?? [])
        .map((r) => r.granted_by)
        .filter((gid): gid is string => typeof gid === "string" && gid.length > 0),
    ),
  );
  const granterEmailById = new Map<string, string>();
  if (granterIds.length > 0) {
    const { data: granterRows } = await admin
      .from("profiles")
      .select("id, email")
      .in("id", granterIds);
    for (const row of granterRows ?? []) {
      if (row.email) granterEmailById.set(row.id, row.email);
    }
  }

  const roleMetadata: Partial<
    Record<AppRole, { granted_at: string | null; granter_email: string | null }>
  > = {};
  for (const r of roleRows ?? []) {
    const role = r.role as AppRole;
    if (!currentRoles.includes(role)) continue;
    roleMetadata[role] = {
      granted_at: (r.granted_at as string | null) ?? null,
      granter_email: r.granted_by
        ? (granterEmailById.get(r.granted_by as string) ?? null)
        : null,
    };
  }

  const isSelf = profile.id === user.id;

  return (
    // RT-W2 (Phase 54 / VERIFY-05): cap this prose/form admin detail page at
    // the DESIGN.md "Max content width (main content area)" measure (1100px) so
    // it doesn't fluid-fill to ~1920px via DashboardChrome's `isWide` allow-list.
    // Data tables keep the wide measure; the shell regex is CONTEXT-locked.
    <div className="mx-auto max-w-[1100px]">
      <PageHeader
        title={profile.display_name ?? "User"}
        description={profile.email ?? undefined}
        meta={
          <>
            {profile.company && (
              <span className="text-caption text-text-muted">
                {profile.company}
              </span>
            )}
            {profile.is_admin && <Badge label="Legacy admin" />}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card>
          <h2 className="font-display text-h3 text-text-primary mb-4">
            Profile
          </h2>
          <dl className="space-y-3 text-small">
            <Row
              label="Profile role"
              value={profileRoleLabel(profile.role)}
            />
            <Row
              label="Allocator status"
              value={profileStatusLabel(profile.allocator_status)}
            />
            <Row
              label="Manager status"
              value={profileStatusLabel(profile.manager_status)}
            />
            <Row
              label="Legacy admin flag"
              value={profile.is_admin ? "Yes" : "No"}
            />
            <Row
              label="Created"
              value={formatDayTime(profile.created_at)}
            />
            <Row
              label="User ID"
              value={profile.id}
              mono
            />
          </dl>
        </Card>

        <Card>
          <h2 className="font-display text-h3 text-text-primary mb-2">
            App roles
          </h2>
          <p className="text-caption text-text-muted mb-4">
            Grant or revoke roles. Each change is audited and immediately
            visible to the user on their next login.
          </p>
          <UserRolesPanel
            targetUserId={profile.id}
            targetName={
              profile.display_name && profile.email
                ? `${profile.display_name} (${profile.email})`
                : profile.display_name || profile.email || `User ${profile.id}`
            }
            currentRoles={currentRoles}
            isSelf={isSelf}
            roleMetadata={roleMetadata}
          />
        </Card>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border pb-2 last:border-0 last:pb-0">
      <dt className="text-micro uppercase tracking-wider text-text-muted shrink-0">
        {label}
      </dt>
      <dd
        className={
          mono
            ? "font-mono text-caption text-text-secondary text-right break-all"
            : "text-small text-text-primary text-right"
        }
      >
        {value ?? "—"}
      </dd>
    </div>
  );
}
