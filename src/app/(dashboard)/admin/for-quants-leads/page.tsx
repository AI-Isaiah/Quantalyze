import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isAdminUser } from "@/lib/admin";
import {
  FOR_QUANTS_LEADS_FULL_VIEW_CAP,
  listForQuantsLeads,
} from "@/lib/for-quants-leads-admin";
import { PageHeader } from "@/components/layout/PageHeader";
import { ForQuantsLeadsTable } from "@/components/admin/ForQuantsLeadsTable";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

export const metadata: Metadata = {
  title: "Request-a-call leads",
};

// Founder CRM triage for /api/for-quants-lead submissions.
export default async function ForQuantsLeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  const { show } = await searchParams;
  const showAll = show === "all";
  const { rows, hitCap, error } = await listForQuantsLeads({ showAll });

  return (
    // RT-W2 (Phase 54 / VERIFY-05): cap this prose admin view at the DESIGN.md
    // "Max content width (main content area)" measure (1100px) so it doesn't
    // fluid-fill to ~1920px via DashboardChrome's `isWide` allow-list. Data
    // tables keep the wide measure; the shell regex is CONTEXT-locked.
    <div className="mx-auto max-w-[1100px]">
      <PageHeader
        title="Request-a-call leads"
        description="Public /for-quants submissions. Mark as processed once you've reached out."
      />
      {error ? (
        // audit-2026-05-07 G10.D.1: distinct error banner so a query
        // failure isn't masked as "All caught up. No unprocessed leads."
        // The founder uses this page as a notification queue — silently
        // showing zero rows on a DB error meant real leads piled up
        // unseen.
        <div
          role="alert"
          className="mb-4 rounded-md border border-negative/30 bg-negative/5 p-4 text-small text-text-primary"
        >
          Could not load leads. Check Supabase status or try again. Details:{" "}
          {error}
        </div>
      ) : null}
      <ForQuantsLeadsTable
        leads={rows}
        showAll={showAll}
        hitCap={hitCap}
        fullViewCap={FOR_QUANTS_LEADS_FULL_VIEW_CAP}
      />
    </div>
  );
}
