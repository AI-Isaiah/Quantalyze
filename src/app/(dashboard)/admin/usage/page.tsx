import type { ReactNode } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { formatDay } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { DataPanel } from "@/components/ui/DataPanel";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/Table";
import {
  dailyFunnel,
  widgetViews,
  sessionHeatmap,
  type SessionHeatmapRow,
} from "@/lib/admin/usage-metrics";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

/**
 * /admin/usage — allocator usage funnel page.
 *
 * Three data panels, one table each. PostHog is the data source for all three
 * queries; if it is unreachable the helpers return an empty shape with `error`
 * set. When all three say the same, the page says it once.
 *
 * Admin gate mirrors `/admin/intros` — both legacy email match and the
 * `profiles.is_admin` column are accepted.
 */

export const dynamic = "force-dynamic"; // PostHog data must not be ISR'd
export const metadata: Metadata = {
  title: "Usage analytics",
};

/** `tail-risk` reads "Tail risk": the id is ours, the reader is not a developer. */
function panelLabel(id: string): string {
  const words = id.replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * One table of the page. `error` can come with rows: the reader then sees the last good
 * answer and the reason it is old (`staleBannerMessage`), so the rows stay on screen.
 */
function UsagePanel({
  title,
  error,
  empty,
  hasRows,
  children,
}: {
  title: string;
  error?: string | null;
  empty: string;
  hasRows: boolean;
  children: ReactNode;
}) {
  return (
    <DataPanel title={title} headingLevel={2} section note={hasRows ? error : undefined} flush={hasRows}>
      {hasRows ? (
        <ResponsiveTable label={title}>{children}</ResponsiveTable>
      ) : (
        <p className="text-small text-text-secondary">{error ?? empty}</p>
      )}
    </DataPanel>
  );
}

export default async function AdminUsagePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  const admin = createAdminClient();

  const [funnel, widgets, heatmap] = await Promise.all([
    dailyFunnel(30),
    widgetViews(30),
    sessionHeatmap(14),
  ]);

  // Heatmap join: PostHog returns rows keyed by distinct_id (which is
  // the auth user id for identified users). Look up profile labels in
  // one batch query. Anonymous distinct_ids stay as their raw id —
  // they're useful signal for diagnosing identify() gaps.
  let heatmapRows: SessionHeatmapRow[] = heatmap.rows;
  if (heatmapRows.length > 0) {
    const ids = heatmapRows.map((r) => r.email).filter((s) => s.length > 0);
    const { data: profiles, error: profilesError } = await admin
      .from("profiles")
      .select("id, email, display_name")
      .in("id", ids);
    // The ids still identify the rows, so the table stays; the failure is logged.
    if (profilesError) console.error("[admin/usage] profiles query failed", profilesError);
    const idToLabel = new Map<string, string>();
    for (const p of profiles ?? []) {
      idToLabel.set(
        p.id as string,
        (p.email as string) ||
          (p.display_name as string) ||
          (p.id as string),
      );
    }
    heatmapRows = heatmapRows.map((r) => ({
      ...r,
      email: idToLabel.get(r.email) ?? r.email,
    }));
  }

  const nothingToShow =
    Boolean(funnel.error) &&
    funnel.error === widgets.error &&
    funnel.error === heatmap.error &&
    funnel.rows.length + widgets.rows.length + heatmapRows.length === 0;

  return (
    <>
      <PageHeader
        title="Usage analytics"
        description="What allocators open and do, from PostHog."
      />

      {/* Not connected, or down: one reason, not the same sentence in three boxes. */}
      {nothingToShow ? (
        <DataPanel title="No usage figures" headingLevel={2} section>
          <p className="text-small text-text-secondary">
            {funnel.error}. Daily activity, panel views and sessions appear here once PostHog answers.
          </p>
        </DataPanel>
      ) : (
        <div className="space-y-6">
          <UsagePanel
            title="Daily activity, 30 days"
            error={funnel.error}
            empty="No usage events yet."
            hasRows={funnel.rows.length > 0}
          >
            <Table aria-label="Usage per day" className="text-small">
              <TableHead>
                <tr>
                  <TableHeaderCell>Day</TableHeaderCell>
                  <TableHeaderCell numeric>Sessions</TableHeaderCell>
                  <TableHeaderCell numeric>Panels viewed</TableHeaderCell>
                  <TableHeaderCell numeric>Intros requested</TableHeaderCell>
                  <TableHeaderCell numeric>Replacement reviews</TableHeaderCell>
                  <TableHeaderCell numeric>Alerts acknowledged</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {funnel.rows.map((row) => (
                  <TableRow key={row.day}>
                    <TableCell className="whitespace-nowrap">{formatDay(row.day)}</TableCell>
                    <TableCell numeric>{row.session_start}</TableCell>
                    <TableCell numeric>{row.widget_viewed}</TableCell>
                    <TableCell numeric>{row.intro_submitted}</TableCell>
                    <TableCell numeric>{row.bridge_click}</TableCell>
                    <TableCell numeric>{row.alert_acknowledged}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </UsagePanel>

          <UsagePanel
            title="Panels viewed, 30 days"
            error={widgets.error}
            empty="No panel views yet."
            hasRows={widgets.rows.length > 0}
          >
            <Table aria-label="Views per panel" className="text-small">
              <TableHead>
                <tr>
                  <TableHeaderCell>Panel</TableHeaderCell>
                  <TableHeaderCell numeric>Views</TableHeaderCell>
                  <TableHeaderCell numeric>Unique allocators</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {widgets.rows.map((row) => (
                  <TableRow key={row.widget_id}>
                    <TableCell>{panelLabel(row.widget_id)}</TableCell>
                    <TableCell numeric>{row.views}</TableCell>
                    <TableCell numeric>{row.unique_allocators}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </UsagePanel>

          <UsagePanel
            title="Sessions per allocator, 14 days"
            error={heatmap.error}
            empty="No sessions yet."
            hasRows={heatmapRows.length > 0}
          >
            <Table aria-label="Sessions per allocator and day" className="text-small">
              <TableHead>
                <tr>
                  <TableHeaderCell>Allocator</TableHeaderCell>
                  {heatmap.days.map((d) => (
                    <TableHeaderCell key={d} numeric className="whitespace-nowrap px-2">
                      {formatDay(d)}
                    </TableHeaderCell>
                  ))}
                  <TableHeaderCell numeric>Total</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {heatmapRows.map((row) => (
                  <TableRow key={row.email}>
                    <TableCell className="whitespace-nowrap">{row.email}</TableCell>
                    {heatmap.days.map((d) => (
                      <TableCell key={d} numeric className="px-2 text-text-secondary">
                        {row.by_day[d] ?? 0}
                      </TableCell>
                    ))}
                    <TableCell numeric>{row.total}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </UsagePanel>
        </div>
      )}
    </>
  );
}
