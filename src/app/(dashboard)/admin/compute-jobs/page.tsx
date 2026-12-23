import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { ComputeJobsTable } from "@/components/admin/ComputeJobsTable";
import { computeJobStatusLabel } from "@/lib/display-labels";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

export const metadata: Metadata = {
  title: "Compute jobs",
};

export default async function ComputeJobsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  const admin = createAdminClient();

  // Parallel queries for fill health indicators
  const [jobsResult, fillHealthResult, dqfResult] = await Promise.all([
    // The statuses of the 50 newest jobs, for the summary tile. The list itself is
    // ComputeJobsTable's, through the admin route. SECURITY (P97 / G12.A.2, mig 117):
    // an explicit list, never `*`: `claim_token` is the worker's capability token
    // (src/__tests__/compute-jobs-claim-token-not-leaked.test.ts).
    admin
      .from("compute_jobs_admin")
      .select("status")
      .order("updated_at", { ascending: false })
      .limit(50),

    // Strategies with USE_RAW_TRADE_INGESTION but 0 fill rows:
    // Find strategies that have an api_key_id (connected exchange) but no fills
    admin.rpc("get_strategies_missing_fills"),

    // Compute_analytics jobs with position_metrics_failed.
    //
    // M-0023: push the predicate server-side via a JSONB selector + a
    // head-only exact count, instead of fetching every non-null
    // data_quality_flags row and filtering `position_metrics_failed === true`
    // in JS. As analytics coverage grows, every strategy gets a non-null
    // data_quality_flags object (even all-false), so the JS filter was
    // migrating the whole table to the client. `->>` extracts the JSON value
    // as text, so a JSON boolean `true` compares equal to the string "true";
    // null/absent flags never match, replacing the old `.not(... is null)`.
    admin
      .from("strategy_analytics")
      .select("strategy_id", { count: "exact", head: true })
      .eq("data_quality_flags->>position_metrics_failed", "true"),
  ]);

  // A failed read must not render as an empty queue; throw so ./error.tsx
  // shows the load-error state (same idiom as the admin dashboard page).
  if (jobsResult.error) {
    console.error("[admin/compute-jobs] jobs query failed", jobsResult.error);
    throw new Error("jobs query failed");
  }
  const jobs = jobsResult.data ?? [];

  if (fillHealthResult?.error) {
    console.error("[admin/compute-jobs] missing-fills read failed", fillHealthResult.error);
  }
  // Count strategies missing fills; unknown is a dash, never a zero.
  const strategiesMissingFills = Array.isArray(fillHealthResult?.data)
    ? fillHealthResult.data.length
    : null;

  // Count analytics rows where position_metrics_failed is true (M-0023:
  // server-side JSONB count via head:true exact count, not a JS filter over
  // the full table).
  // A failed count is unknown, not a healthy 0.
  if (dqfResult.error) {
    console.error("[admin/compute-jobs] position metrics count failed", dqfResult.error);
  }
  const failedPositionMetrics = dqfResult.error ? null : (dqfResult.count ?? 0);

  // Job status summary
  const statusCounts: Record<string, number> = {};
  for (const j of jobs) {
    statusCounts[j.status] = (statusCounts[j.status] ?? 0) + 1;
  }

  return (
    <>
      <PageHeader title="Compute jobs" description="Job queue monitoring and fill health" />

      <div className="mb-8 grid grid-cols-1 divide-y divide-border border border-border bg-surface sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <HealthTile
          label="Strategies missing fills"
          value={strategiesMissingFills}
          description="Connected to an exchange, no fills stored"
          warnAboveZero
        />
        <HealthTile
          label="Position metrics failed"
          value={failedPositionMetrics}
          description="Analytics rows whose position metrics did not compute"
          warnAboveZero
        />
        <HealthTile
          label="Recent jobs"
          value={jobs.length}
          description={
            Object.entries(statusCounts)
              .map(([s, c]) => `${computeJobStatusLabel(s)}: ${c}`)
              .join(", ") || "No jobs"
          }
        />
      </div>

      <ComputeJobsTable />
    </>
  );
}

/** Healthy is neutral; only a count that needs someone is coloured. */
function HealthTile({
  label,
  value,
  description,
  warnAboveZero = false,
}: {
  label: string;
  value: number | null;
  description: string;
  warnAboveZero?: boolean;
}) {
  const warn = warnAboveZero && value !== null && value > 0;
  return (
    <div className="px-4 py-3">
      <p className="text-micro font-mono uppercase tracking-[0.18em] text-text-muted">{label}</p>
      <p className={`mt-1 font-metric text-h3 ${warn ? "text-warning" : "text-text-primary"}`}>
        {value ?? "—"}
      </p>
      <p className="mt-1 text-caption text-text-muted">{description}</p>
    </div>
  );
}
