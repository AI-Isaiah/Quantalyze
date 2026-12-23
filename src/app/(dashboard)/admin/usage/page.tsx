import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { formatDay } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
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
 * Three sections, tables only (no cards), per DESIGN.md institutional
 * minimalism. PostHog is the data source for all three queries; if it
 * is unreachable the helpers return an empty shape with `error` set
 * and we render a small "PostHog unavailable" notice in place of the
 * table.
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

function NoticeBox({ message }: { message: string }) {
  return (
    <div className="rounded-md border border-border/60 bg-surface px-4 py-3 text-small text-text-secondary">
      {message}
    </div>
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

  return (
    <>
      <PageHeader
        title="Usage analytics"
        description="What allocators open and do, from PostHog."
      />

      {/* ───── Section 1: Daily funnel ───── */}
      <section className="mb-12">
        <h2 className="font-display text-h3 text-text-primary mb-3">
          Daily activity, 30 days
        </h2>
        {funnel.error ? (
          <NoticeBox message={funnel.error} />
        ) : funnel.rows.length === 0 ? (
          <p className="text-small text-text-muted">No usage events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                    Day
                  </th>
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Sessions
                  </th>
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Panels viewed
                  </th>
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Intros requested
                  </th>
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Replacement reviews
                  </th>
                  <th className="py-2 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Alerts acknowledged
                  </th>
                </tr>
              </thead>
              <tbody>
                {funnel.rows.map((row) => (
                  <tr key={row.day} className="border-b border-border/60">
                    <td className="py-2 pr-4 font-metric text-caption tabular-nums text-text-secondary whitespace-nowrap">
                      {formatDay(row.day)}
                    </td>
                    <td className="py-2 pr-4 text-text-primary font-metric tabular-nums text-right">
                      {row.session_start}
                    </td>
                    <td className="py-2 pr-4 text-text-primary font-metric tabular-nums text-right">
                      {row.widget_viewed}
                    </td>
                    <td className="py-2 pr-4 text-text-primary font-metric tabular-nums text-right">
                      {row.intro_submitted}
                    </td>
                    <td className="py-2 pr-4 text-text-primary font-metric tabular-nums text-right">
                      {row.bridge_click}
                    </td>
                    <td className="py-2 text-text-primary font-metric tabular-nums text-right">
                      {row.alert_acknowledged}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───── Section 2: Widget views ───── */}
      <section className="mb-12">
        <h2 className="font-display text-h3 text-text-primary mb-3">
          Panels viewed, 30 days
        </h2>
        {widgets.error ? (
          <NoticeBox message={widgets.error} />
        ) : widgets.rows.length === 0 ? (
          <p className="text-small text-text-muted">No panel views yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                    Panel
                  </th>
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Views
                  </th>
                  <th className="py-2 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Unique allocators
                  </th>
                </tr>
              </thead>
              <tbody>
                {widgets.rows.map((row) => (
                  <tr key={row.widget_id} className="border-b border-border/60">
                    <td className="py-2 pr-4 text-text-primary">{panelLabel(row.widget_id)}</td>
                    <td className="py-2 pr-4 text-text-primary font-metric tabular-nums text-right">
                      {row.views}
                    </td>
                    <td className="py-2 text-text-primary font-metric tabular-nums text-right">
                      {row.unique_allocators}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───── Section 3: Session heatmap ───── */}
      <section>
        <h2 className="font-display text-h3 text-text-primary mb-3">
          Sessions per allocator, 14 days
        </h2>
        {heatmap.error ? (
          <NoticeBox message={heatmap.error} />
        ) : heatmapRows.length === 0 ? (
          <p className="text-small text-text-muted">No sessions yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                    Allocator
                  </th>
                  {heatmap.days.map((d) => (
                    <th
                      key={d}
                      className="py-2 pr-2 font-medium text-text-muted text-micro uppercase tracking-wider text-right whitespace-nowrap"
                    >
                      {formatDay(d)}
                    </th>
                  ))}
                  <th className="py-2 font-medium text-text-muted text-caption uppercase tracking-wider text-right">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {heatmapRows.map((row) => (
                  <tr key={row.email} className="border-b border-border/60">
                    <td className="py-2 pr-4 text-text-primary text-caption whitespace-nowrap">
                      {row.email}
                    </td>
                    {heatmap.days.map((d) => (
                      <td
                        key={d}
                        className="py-2 pr-2 font-metric tabular-nums text-text-secondary text-right text-caption"
                      >
                        {row.by_day[d] ?? 0}
                      </td>
                    ))}
                    <td className="py-2 text-text-primary font-metric tabular-nums text-right">
                      {row.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
