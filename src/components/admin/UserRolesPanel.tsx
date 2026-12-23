"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { APP_ROLES, ROLE_META, type AppRole } from "@/lib/auth-types";
import { formatDay } from "@/lib/utils";

/**
 * Role-provisioning panel. Client component rendered inside
 * /admin/users/[id].
 *
 * Sprint 6 closeout Task 7.2. Calls POST /api/admin/users/[id]/roles
 * (which runs under `withRole("admin")`). Emits an audit event per
 * grant/revoke on the server side.
 *
 * UI: one row per role with a checkbox-style toggle. Revoking the
 * current admin's own admin role is blocked on both client (disabled
 * button) and server (400 response). Design system: DM Sans body, navy
 * text, accent teal for the action button.
 *
 * Role source-of-truth: `APP_ROLES` + `AppRole` are imported from
 * `@/lib/auth-types` (server-only-free) so this client component reads
 * the same list as the server-side guard. The labels + descriptions
 * below are UX copy; they're keyed on the `AppRole` literals so adding
 * a new role will fail TypeScript here until a matching `ROLE_META`
 * entry is added.
 */

// `ROLE_META` (UX copy per role) lives in `@/lib/auth-types` so server
// components can read it too: an export of a "use client" module is a client
// reference on the server and cannot be read there.

interface UserRolesPanelProps {
  targetUserId: string;
  /** Whose roles these are, as the Admin confirmation names them. */
  targetName: string;
  currentRoles: AppRole[];
  /** true when the admin is viewing their own page — prevents self-revoke of admin. */
  isSelf: boolean;
  /** Per-role grant metadata for currently-held roles. Undefined or empty
   * when no active roles exist. Keyed by the role literal. */
  roleMetadata?: Partial<
    Record<
      AppRole,
      {
        granted_at: string | null;
        granter_email: string | null;
      }
    >
  >;
}

export function UserRolesPanel({
  targetUserId,
  targetName,
  currentRoles,
  isSelf,
  roleMetadata,
}: UserRolesPanelProps) {
  const router = useRouter();
  const [pendingRole, setPendingRole] = useState<AppRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Granting or revoking Admin asks first; every other role is one click.
  const [adminStep, setAdminStep] = useState<"grant" | "revoke" | null>(null);

  async function toggle(role: AppRole, currentlyHas: boolean) {
    setError(null);
    setNotice(null);
    setPendingRole(role);
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(targetUserId)}/roles`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: currentlyHas ? "revoke" : "grant",
            role,
          }),
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(body.error ?? "Request failed");
        return;
      }
      setNotice(
        currentlyHas
          ? `Revoked '${role}'`
          : `Granted '${role}'`,
      );
      router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setPendingRole(null);
    }
  }

  return (
    <div className="space-y-3">
      {error && (
        <p className="text-caption text-negative" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-caption text-positive" role="status">
          {notice}
        </p>
      )}

      <ul className="space-y-2">
        {APP_ROLES.map((role) => {
          const { label, description } = ROLE_META[role];
          const has = currentRoles.includes(role);
          const selfAdminBlock = isSelf && role === "admin" && has;
          const disabled = pendingRole !== null || selfAdminBlock;
          const grantInfo = has ? roleMetadata?.[role] : undefined;
          return (
            <li
              key={role}
              className="flex items-start justify-between gap-4 border border-border rounded-lg p-4 bg-page"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-small font-medium text-text-primary">
                    {label}
                  </span>
                  <span className="font-mono text-micro uppercase tracking-wider text-text-muted">
                    {role}
                  </span>
                  {has && (
                    <span className="inline-flex items-center rounded-md bg-accent/10 text-accent px-2 py-0.5 text-micro font-medium uppercase tracking-wider">
                      Active
                    </span>
                  )}
                </div>
                <p className="text-caption text-text-muted mt-1">{description}</p>
                {has && grantInfo && (grantInfo.granted_at || grantInfo.granter_email) && (
                  <p className="text-micro text-text-muted mt-1.5">
                    Granted
                    {grantInfo.granted_at
                      ? ` ${formatDay(grantInfo.granted_at)}`
                      : ""}
                    {grantInfo.granter_email
                      ? ` by ${grantInfo.granter_email}`
                      : ""}
                  </p>
                )}
                {selfAdminBlock && (
                  <p className="text-micro text-text-muted mt-2 italic">
                    You cannot revoke your own admin role. Ask another admin.
                  </p>
                )}
              </div>
              <div className="shrink-0">
                <Button
                  size="sm"
                  variant={has ? "ghost" : "primary"}
                  disabled={disabled}
                  onClick={() =>
                    role === "admin" ? setAdminStep(has ? "revoke" : "grant") : toggle(role, has)
                  }
                >
                  {pendingRole === role
                    ? "…"
                    : has
                      ? "Revoke"
                      : "Grant"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <Modal
        open={adminStep !== null}
        onClose={() => setAdminStep(null)}
        title={adminStep === "revoke" ? "Revoke the Admin role?" : "Grant the Admin role?"}
      >
        {adminStep && (
          <>
            <p className="mb-2 text-small font-medium text-text-primary [overflow-wrap:anywhere]">
              {targetName}
            </p>
            <p className="mb-4 text-small text-text-secondary">
              {adminStep === "grant" ? "This person will be able to" : "This person will no longer be able to"}{" "}
              see every user&apos;s data, approve accounts, strategies and account deletions, and
              grant or revoke roles.
            </p>
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setAdminStep(null)}>
                Cancel
              </Button>
              <Button
                variant={adminStep === "revoke" ? "danger" : "primary"}
                onClick={() => {
                  setAdminStep(null);
                  void toggle("admin", adminStep === "revoke");
                }}
              >
                {adminStep === "revoke" ? "Revoke Admin" : "Grant Admin"}
              </Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
