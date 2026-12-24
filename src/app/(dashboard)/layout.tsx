import { redirect } from "next/navigation";
import { DashboardChrome } from "@/components/layout/DashboardChrome";
import { getPopulatedCategorySlugs } from "@/lib/queries";
import { createClient } from "@/lib/supabase/server";
import { isAdminUser } from "@/lib/admin";
import { isProfileApproved } from "@/lib/approval";
import { captureToSentry } from "@/lib/sentry-capture";
import { countUnprocessedForQuantsLeads } from "@/lib/for-quants-leads-admin";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Universal signup-approval gate (task #14, 2026-05-21). MUST run BEFORE
  // any other dashboard work so a pending profile never sees discovery,
  // strategies, allocations, or any chrome that teases features they
  // cannot yet reach. The gate is keyed to profile.{allocator,manager}_status
  // (existing schema, default 'newbie') flipping to 'verified' when an
  // admin approves — see /api/admin/{allocator,manager}-approve. The
  // /pending-approval page (under (auth) layout) renders the "your
  // application is being reviewed" message; that page also short-
  // circuits to /onboarding for verified users so this redirect is the
  // only entry point that needs to exist on the gating side.
  //
  // Admin override is in isProfileApproved (is_admin=true short-circuits)
  // so admins can still reach the admin approval queue itself. Without
  // that override, the first admin signup ever would lock the operator
  // out of the very screen they need to unblock everyone else.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  let isAdmin = false;
  let isAllocator = false;
  let isManager = false;
  if (user) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role, allocator_status, manager_status, is_admin")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) {
      // A failed read says nothing about the approval: report it and show the error
      // page, as /home does, never "your application is being reviewed".
      captureToSentry(profileError, { tags: { route: "dashboard-layout", stage: "profile" } });
      throw profileError;
    }
    if (!isProfileApproved(profile)) {
      redirect("/pending-approval");
    }
    isAdmin = profile?.is_admin === true;
    isAllocator = profile?.role === "allocator" || profile?.role === "both";
    isManager = profile?.role === "manager" || profile?.role === "both";
  } else {
    // No session reaches the dashboard tree because every page already
    // calls supabase.auth.getUser() + redirect("/login") in its server
    // body. Leaving this branch as a no-op keeps the layout's behaviour
    // identical to before the gate landed when the session is absent —
    // the page-level redirect is what fires, not the gate.
  }

  // PR #266 red-team: the previous shape called `isAdminUser()` here
  // unconditionally — which itself re-loads `profiles.is_admin` and
  // optionally probes `user_app_roles` — even though we already SELECTed
  // `is_admin` above. That doubled the DB cost on every dashboard render.
  // Only fall back to the claim-set check when `profile.is_admin` is
  // false, so a `user_app_roles`-only admin (no profile flag) still
  // surfaces admin chrome via the canonical gate. If the claim check
  // throws, keep the profile flag — never a silent admin downgrade.
  if (user && !isAdmin) {
    try {
      isAdmin = await isAdminUser(supabase, user);
    } catch (err) {
      // PR #266 red-team: empty `catch {}` hides auth-claim drift
      // (exactly the case `isAdminUser` was added to detect). Log so
      // the failure mode is visible in Vercel/Sentry rather than only
      // surfacing as a missing admin sidebar.
      console.error("[dashboard/layout] isAdminUser failed:", err);
    }
  }

  // D-17: the admin sidebar's unread badge on "For-quants leads". Read ONLY
  // here, after `isAdmin` is final, so a non-admin never triggers the
  // service-role read. Three values, all typed:
  //   number     = measured (0 draws nothing)
  //   null       = an admin whose read FAILED (the helper logged and reported
  //                it); the sidebar draws a neutral "?" so a failed read is
  //                never mistaken for "nothing waiting"
  //   undefined  = not an admin, nothing to show, no read made
  // A layout is not re-rendered on soft navigation, so the number refreshes on
  // a full load or `router.refresh()`; the leads table calls it after every
  // process/unprocess toggle.
  let unprocessedLeadsCount: number | null | undefined;
  if (isAdmin) {
    unprocessedLeadsCount = await countUnprocessedForQuantsLeads();
  }

  let populatedSlugs: string[] | undefined;
  try {
    const result = await getPopulatedCategorySlugs();
    if (result.length > 0) populatedSlugs = result;
  } catch (err) {
    // PR #266 red-team: same silent-catch class as the isAdminUser
    // branch above. `populatedSlugs` is a UX hint, not a security
    // boundary, but a silent failure here leaves Discovery showing
    // EVERY category (DB-source mismatch) rather than the populated
    // subset — worth logging.
    console.error("[dashboard/layout] getPopulatedCategorySlugs failed:", err);
  }

  return (
    <DashboardChrome
      populatedSlugs={populatedSlugs}
      isAdmin={isAdmin}
      isAllocator={isAllocator}
      isManager={isManager}
      unprocessedLeadsCount={unprocessedLeadsCount}
    >
      {children}
    </DashboardChrome>
  );
}
