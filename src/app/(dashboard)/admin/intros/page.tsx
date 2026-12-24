import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { scrubPii } from "@/lib/admin/pii-scrub";
import { formatDayTime, formatNumber, formatPercent } from "@/lib/utils";
import { introSnapshotStatusLabel, introSourceLabel } from "@/lib/display-labels";
import { PortfolioSnapshotSchema, type PortfolioSnapshotJSON } from "@/lib/intro/snapshot";
import { gateAnnualized, gatedValue, type FigureRecord } from "@/lib/figure-gate";
import { annualizedCell } from "@/components/strategy/annualized-cell";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

export const metadata: Metadata = {
  title: "Intro requests",
};

/**
 * /admin/intros — founder triage for contact_requests (intro requests).
 *
 * Surfaces every request with source (direct | bridge), replacement_for
 * context for replacement-sourced requests, the portfolio_snapshot (PII-scrubbed)
 * computed at request time, and the current snapshot_status.
 *
 * Access: isAdminUser gate. Non-admin → redirected.
 * PII defense: portfolio_snapshot and mandate_context are scrubbed via
 * scrubPii() before render. The writer is trusted, but defense-in-depth
 * is cheap — a future caller that accidentally embeds credentials is
 * redacted here before HTML emits.
 *
 * Visual: institutional minimalism per DESIGN.md — tables only, no cards.
 */

type ContactRequestRow = {
  id: string;
  created_at: string;
  status: string;
  source: "direct" | "bridge" | null;
  replacement_for: string | null;
  snapshot_status: "pending" | "ready" | "failed" | null;
  allocator_id: string;
  strategy_id: string;
  message: string | null;
  mandate_context: unknown;
  portfolio_snapshot: unknown;
};

type StrategyRef = { id: string; name: string };

type SnapshotStrategy = PortfolioSnapshotJSON["top_3_strategies"][number];

// Phase 194.1 B12c (194 D-12 / D-15, 2026-11-08) - a frozen Sharpe is judged on the record
// frozen beside it. A snapshot frozen before this phase carries none: that is an UNKNOWN
// record (state "null", the figure as stored), never a verdict and never an invented one.
const UNKNOWN_RECORD: FigureRecord = { spanDays: null, observations: null, crypto: false };

type SnapshotRecordJSON = NonNullable<PortfolioSnapshotJSON["sharpe_record"]>;

function figureFromSnapshot(r: SnapshotRecordJSON | null | undefined): FigureRecord | null {
  if (!r) return null;
  return {
    spanDays: r.span_days,
    observations: r.observations,
    crypto: r.crypto,
    ...(r.unreadable ? { unreadable: true as const } : {}),
  };
}

/** One frozen Sharpe as a cell: withheld prints `—` with its reason, short adds `<1y`. */
function sharpeCell(sharpe: number | null, snapRecord: SnapshotRecordJSON | null | undefined) {
  const rec = figureFromSnapshot(snapRecord);
  const state = rec ? gateAnnualized(rec) : "null";
  return annualizedCell(formatNumber(gatedValue(sharpe, state)), state, rec ?? UNKNOWN_RECORD);
}

function SnapshotMiniTable({ title, rows }: { title: string; rows: SnapshotStrategy[] }) {
  if (rows.length === 0) {
    return (
      <div>
        <p className="text-micro uppercase tracking-wider text-text-muted mb-1">{title}</p>
        <p className="text-caption text-text-muted">—</p>
      </div>
    );
  }
  return (
    <div>
      <p className="text-micro uppercase tracking-wider text-text-muted mb-1">{title}</p>
      <table className="text-caption">
        <tbody>
          {rows.map((r) => (
            <tr key={r.strategy_id}>
              <td className="pr-3 text-text-primary">{r.strategy_name}</td>
              <td className="font-metric tabular-nums text-text-secondary">
                {sharpeCell(r.sharpe, r.sharpe_record)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function AdminIntrosPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  const admin = createAdminClient();

  // Pull recent contact_requests; cap to 200 to keep the page bounded.
  const { data: requestsRaw, error: requestsError } = await admin
    .from("contact_requests")
    .select(
      "id, created_at, status, source, replacement_for, snapshot_status, allocator_id, strategy_id, message, mandate_context, portfolio_snapshot",
    )
    .order("created_at", { ascending: false })
    .limit(200);

  // A failed read must not render as "No intro requests yet".
  if (requestsError) {
    console.error("[admin/intros] requests query failed", requestsError);
    throw new Error("intro requests query failed");
  }

  const rows = (requestsRaw ?? []) as ContactRequestRow[];

  // Join: allocator profile + strategy name + replacement strategy name.
  const allocatorIds = Array.from(new Set(rows.map((r) => r.allocator_id)));
  const strategyIds = Array.from(
    new Set(
      rows
        .flatMap((r) => [r.strategy_id, r.replacement_for])
        .filter((v): v is string => typeof v === "string"),
    ),
  );

  const [profilesRes, strategiesRes] = await Promise.all([
    allocatorIds.length > 0
      ? admin
          .from("profiles")
          .select("id, display_name, email, company")
          .in("id", allocatorIds)
      : Promise.resolve({ data: [] as Array<{ id: string; display_name: string | null; email: string | null; company: string | null }>, error: null }),
    strategyIds.length > 0
      ? admin.from("strategies").select("id, name").in("id", strategyIds)
      : Promise.resolve({ data: [] as StrategyRef[], error: null }),
  ]);

  if (profilesRes.error || strategiesRes.error) {
    console.error("[admin/intros] names query failed", {
      profiles: profilesRes.error,
      strategies: strategiesRes.error,
    });
    throw new Error("intro request names query failed");
  }
  const profiles = profilesRes.data ?? [];
  const strategies = (strategiesRes.data ?? []) as StrategyRef[];

  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const strategyMap = new Map(strategies.map((s) => [s.id, s.name]));

  return (
    <>
      <PageHeader
        title="Intro requests"
        description="Allocator → manager introductions. Rows from a replacement suggestion include replacement context."
      />

      {rows.length === 0 ? (
        <p className="text-small text-text-muted">No intro requests yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-small">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                  When
                </th>
                <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                  Allocator
                </th>
                <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                  Strategy
                </th>
                <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                  Source
                </th>
                <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                  Replaces
                </th>
                <th className="py-2 pr-4 font-medium text-text-muted text-caption uppercase tracking-wider">
                  Snapshot
                </th>
                <th className="py-2 font-medium text-text-muted text-caption uppercase tracking-wider">
                  Top/Bottom 3
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const profile = profileMap.get(row.allocator_id);
                const allocatorLabel =
                  profile?.display_name ||
                  profile?.company ||
                  profile?.email ||
                  "Unknown allocator";
                const strategyName = strategyMap.get(row.strategy_id) ?? "Unnamed strategy";
                const replacementName = row.replacement_for
                  ? strategyMap.get(row.replacement_for) ?? "Unnamed strategy"
                  : null;

                // Scrub the snapshot server-side BEFORE render, then validate
                // the shape so rendering reads typed fields rather than untyped
                // bag-of-keys lookups.
                const scrubbedSnapshot = scrubPii(row.portfolio_snapshot);
                const parsed = PortfolioSnapshotSchema.safeParse(scrubbedSnapshot);
                const snap = parsed.success ? parsed.data : null;
                const sharpe = snap?.sharpe ?? null;
                const mdd = snap?.max_drawdown ?? null;
                const concentration = snap?.concentration ?? null;
                const alerts7d = snap?.alerts_last_7d ?? null;
                const top3 = snap?.top_3_strategies ?? [];
                const bottom3 = snap?.bottom_3_strategies ?? [];

                const createdAtLabel = formatDayTime(row.created_at);

                const source = row.source ?? "direct";
                const snapshotStatus = row.snapshot_status ?? "ready";

                return (
                  <tr key={row.id} className="border-b border-border/60 align-top">
                    <td className="py-3 pr-4 font-metric text-caption tabular-nums text-text-secondary whitespace-nowrap">
                      {createdAtLabel}
                    </td>
                    <td className="py-3 pr-4 text-text-primary">
                      <div>{allocatorLabel}</div>
                      {profile?.email && profile.email !== allocatorLabel && (
                        <div className="text-caption text-text-muted">{profile.email}</div>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-text-primary">{strategyName}</td>
                    <td className="py-3 pr-4">
                      <span
                        className={
                          source === "bridge"
                            ? "text-accent text-caption uppercase tracking-wider"
                            : "text-text-muted text-caption uppercase tracking-wider"
                        }
                      >
                        {introSourceLabel(source)}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-caption text-text-secondary">
                      {replacementName ?? "—"}
                    </td>
                    <td className="py-3 pr-4">
                      <div className="space-y-0.5 text-caption">
                        <div className="text-micro uppercase tracking-wider text-text-muted">
                          {introSnapshotStatusLabel(snapshotStatus)}
                        </div>
                        <div className="text-text-primary font-metric tabular-nums">
                          Sharpe {sharpeCell(sharpe, snap?.sharpe_record)}
                        </div>
                        <div className="text-text-secondary font-metric tabular-nums">
                          MDD {formatPercent(mdd, 1, { signed: false })}
                        </div>
                        <div className="text-text-secondary font-metric tabular-nums">
                          HHI {formatNumber(concentration)}
                        </div>
                        <div className="text-text-secondary font-metric tabular-nums">
                          Alerts 7d {alerts7d ?? "—"}
                        </div>
                      </div>
                    </td>
                    <td className="py-3">
                      <div className="flex gap-6">
                        <SnapshotMiniTable title="Top 3" rows={top3} />
                        <SnapshotMiniTable title="Bottom 3" rows={bottom3} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
