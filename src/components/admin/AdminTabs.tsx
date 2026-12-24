"use client";

import type { AccountNote } from "@/lib/admin/shared-account";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Textarea } from "@/components/ui/Textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import {
  cn,
  extractAnalytics,
  formatPercent,
  formatNumber,
  formatRelativeTime,
  formatDay,
} from "@/lib/utils";
import { isComputedAnalytics } from "@/lib/closed-sets";
import { gateAnnualized, gatedValue } from "@/lib/figure-gate";
import { recordFromScalars } from "@/lib/figure-record-scalars";
import { annualizedCell } from "@/components/strategy/annualized-cell";
import { buildFactsheetHref } from "@/lib/factsheet/origin";
import { displayStrategyName, type DisplayableStrategy } from "@/lib/strategy-display";
import { isDiscoveryVisible } from "@/lib/visibility";
import { analyticsStatusLabel, strategySourceLabel } from "@/lib/display-labels";
import { ComputeJobsTable } from "./ComputeJobsTable";

const TABS = ["Intro Requests", "Strategy Review", "Allocators", "Managers", "Compute Jobs"] as const;
type Tab = (typeof TABS)[number];

// Row shapes match the exact SELECT columns in admin/page.tsx. Kept local
// (not `Tables<'...'>` from database.types) because each is a column subset of
// the base Row plus embedded join objects. Typing them here replaces the prior
// `Array<Record<string, unknown>>` + per-field `as` casts so a Postgres column
// rename is a compile error instead of a silently-blank admin tab (H-0353).
// Exported for admin/page.tsx's `.returns<RowType[]>()` assertions and the
// AdminTabs.test.tsx render coverage.
export interface IntroRequestRow {
  id: string;
  status: string;
  message: string | null;
  admin_note: string | null;
  created_at: string;
  allocator_id: string;
  strategy_id: string;
  profiles: { display_name: string; company: string | null } | null;
  // disclosure_tier is `string` in the DB; narrowed to the DisclosureTier
  // union at the displayStrategyName() call site (see below).
  strategies: {
    id: string;
    name: string;
    codename: string | null;
    disclosure_tier: string;
    // Phase 201 / D-17: read with the embed so the name follows discovery
    // visibility. Pinned by the admin embeds test in src/lib/strategy-display.test.ts (the compiler cannot check an untyped select).
    status: string | null;
  } | null;
}

export interface PendingStrategyRow {
  id: string;
  name: string;
  status: string;
  source: string;
  strategy_types: string[];
  created_at: string;
  user_id: string;
  /** Which content this row shows; the approval sends it back (Phase 305). */
  review_version: string;
  /** D-54: who else has connected the account this strategy reads. For the admin only. Null: the check failed. */
  account_note?: AccountNote | null;
  // 194.1 B12a: optional so a row from before the widened read still types; absent means the
  // asset class is unknown and the record is judged on the non-crypto basis, never a guess.
  asset_class?: string | null;
  profiles: { display_name: string | null; email: string | null } | null;
  strategy_analytics: Array<{
    cagr: number | null;
    sharpe: number | null;
    max_drawdown: number | null;
    computation_status: string;
    computed_at: string | null;
    // The four record scalar aliases (RECORD_SCALAR_ALIASES). Optional `unknown`:
    // `recordFromScalars` coerces each, and an absent one is a record of unknown span.
    series_start?: unknown;
    series_end?: unknown;
    headline_since?: unknown;
    record_observations?: unknown;
  }> | null;
}

export interface PendingProfileRow {
  id: string;
  display_name: string;
  company: string | null;
  email: string | null;
  role: string;
  allocator_status: string;
  created_at: string;
}

export interface PendingManagerRow {
  id: string;
  display_name: string;
  company: string | null;
  email: string | null;
  role: string;
  manager_status: string;
  created_at: string;
}

interface AdminTabsProps {
  introRequests: IntroRequestRow[];
  pendingStrategies: PendingStrategyRow[];
  pendingAllocators: PendingProfileRow[];
  pendingManagers?: PendingManagerRow[];
}

export function AdminTabs({ introRequests, pendingStrategies, pendingAllocators, pendingManagers = [] }: AdminTabsProps) {
  const [tab, setTab] = useState<Tab>("Intro Requests");

  // Actions that sent no mail, one line each. Held here because a tab unmounts
  // when it is left and the refresh removes the row the note is about.
  const [notes, setNotes] = useState<string[]>([]);
  const noteNoMail: NoteNoMail = async (res, done, who) => {
    const body = (await res.json().catch(() => ({}))) as { email_warning?: string };
    if (body.email_warning) {
      setNotes((prev) => [...prev, `${done}. No email went out, so tell ${who} yourself.`]);
    }
  };

  const pendingIntroCount = introRequests.filter((r) => r.status === "pending").length;
  const badgeCounts: Record<string, number> = {
    "Intro Requests": pendingIntroCount,
    "Strategy Review": pendingStrategies.length,
    "Allocators": pendingAllocators.length,
    "Managers": pendingManagers.length,
  };

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
      {notes.length > 0 && (
        <div role="status" className="mb-3 space-y-1 rounded-md border border-accent/30 bg-accent/5 px-4 py-3">
          {notes.map((note, i) => (
            <p key={i} className="text-small text-text-primary">{note}</p>
          ))}
        </div>
      )}
      <TabsList variant="underline" className="mb-6">
        {TABS.map((t) => (
          <TabsTrigger key={t} value={t} variant="underline">
            {t}
            {badgeCounts[t] > 0 && (
              <span className="ml-2 rounded-sm bg-accent px-1.5 py-0.5 text-micro text-white">
                {badgeCounts[t]}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="Intro Requests">
        <IntroRequestsTab requests={introRequests} noteNoMail={noteNoMail} />
      </TabsContent>
      <TabsContent value="Strategy Review">
        <StrategyReviewTab strategies={pendingStrategies} noteNoMail={noteNoMail} />
      </TabsContent>
      <TabsContent value="Allocators">
        <AllocatorsTab allocators={pendingAllocators} noteNoMail={noteNoMail} />
      </TabsContent>
      <TabsContent value="Managers">
        <ManagersTab managers={pendingManagers} noteNoMail={noteNoMail} />
      </TabsContent>
      <TabsContent value="Compute Jobs">
        <ComputeJobsTable />
      </TabsContent>
    </Tabs>
  );
}

/** Who the admin has to tell, with the address, because the row is about to go. */
function personToTell(name: string | null | undefined, email: string | null | undefined, fallback: string): string {
  return name && email ? `${name} (${email})` : name || email || fallback;
}

/** Adds a note when an action's answer carries `email_warning`. */
type NoteNoMail = (res: Response, done: string, who: string) => Promise<void>;

type StatusFilter = "all" | "pending" | "intro_made" | "completed" | "declined";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "intro_made", label: "Intro made" },
  { value: "completed", label: "Completed" },
  { value: "declined", label: "Declined" },
];

const INTRO_DONE = {
  intro_made: "Intro made",
  completed: "Intro completed",
  declined: "Intro declined",
} as const;

function IntroRequestsTab({ requests, noteNoMail }: { requests: IntroRequestRow[]; noteNoMail: NoteNoMail }) {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [noteId, setNoteId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");

  const counts = {
    pending: requests.filter((r) => r.status === "pending").length,
    intro_made: requests.filter((r) => r.status === "intro_made").length,
    completed: requests.filter((r) => r.status === "completed").length,
    declined: requests.filter((r) => r.status === "declined").length,
  };

  const filtered = filter === "all" ? requests : requests.filter((r) => r.status === filter);

  // The request changed since this page loaded: say so and load what it is now.
  async function showConflict(res: Response) {
    const { error: message } = (await res.json()) as { error: string };
    setError(message);
    router.refresh();
  }

  async function handleAction(id: string, status: "intro_made" | "completed" | "declined", admin_note?: string) {
    setLoading(id);
    setError(null);
    try {
      const payload: Record<string, unknown> = { id, status };
      if (admin_note) payload.admin_note = admin_note;
      const res = await fetch("/api/admin/intro-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 409) { await showConflict(res); return; }
      if (!res.ok) { setError("Action failed. Please try again."); return; }
      const allocator = requests.find((r) => r.id === id)?.profiles;
      await noteNoMail(res, INTRO_DONE[status], personToTell(allocator?.display_name, null, "the allocator"));
      setNoteId(null);
      setNoteText("");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(null);
    }
  }

  if (requests.length === 0) {
    return <Card className="text-center py-8 text-text-muted">No intro requests yet.</Card>;
  }

  return (
    <div className="space-y-4">
      {/* Summary counts */}
      <div className="flex gap-4 text-caption">
        <span className={`font-medium ${counts.pending > 0 ? "text-warning" : "text-text-muted"}`}>{counts.pending} pending</span>
        <span className="text-accent font-medium">{counts.intro_made} intro made</span>
        <span className="text-positive font-medium">{counts.completed} completed</span>
        {counts.declined > 0 && <span className="text-negative font-medium">{counts.declined} declined</span>}
      </div>

      {/* Filter bar */}
      <div className="flex gap-1">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              "px-3 py-1 text-caption rounded-md font-medium transition-colors",
              filter === f.value
                ? "bg-accent text-white"
                : "bg-page text-text-muted hover:text-text-primary"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && !noteId && <p className="text-small text-negative">{error}</p>}

      {filtered.length === 0 ? (
        <Card className="text-center py-6 text-text-muted text-small">No requests with this status.</Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => {
            const profile = r.profiles;
            // Narrow the DB's loose `disclosure_tier: string` to the
            // DisplayableStrategy union; the embed columns are now typed, so a
            // dropped/renamed join column surfaces at compile time.
            const strategy = r.strategies as DisplayableStrategy | null;
            // D-17: the admin gate (`isAdminUser`, admin/page.tsx) admits this row;
            // discovery visibility (`isDiscoveryVisible`, null viewer id) decides
            // whether the strategy's name is printed.
            const status = r.status;
            return (
              <Card key={r.id}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-small font-medium text-text-primary">
                      {profile?.display_name ?? "Unknown"} {profile?.company ? `(${profile.company})` : ""}
                    </p>
                    <p className="text-caption text-text-muted mt-0.5">
                      wants intro to <span className="font-medium text-text-secondary">{displayStrategyName(strategy, { visible: isDiscoveryVisible(r.strategies ?? {}, null) })}</span>
                    </p>
                    {typeof r.message === "string" && r.message && (
                      <p className="text-caption text-text-secondary mt-2 bg-page rounded p-2">{r.message}</p>
                    )}
                    {typeof r.admin_note === "string" && r.admin_note && (
                      <p className="text-micro text-text-muted mt-1 italic">Note: {r.admin_note}</p>
                    )}
                    <p className="text-micro text-text-muted mt-1">
                      {formatDay(r.created_at)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:ml-4 sm:shrink-0">
                    <Badge label={status} type="status" />
                    {status === "pending" && (
                      <>
                        <Button size="sm" onClick={() => handleAction(r.id, "intro_made")} disabled={loading === r.id}>
                          Intro made
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => handleAction(r.id, "declined")} disabled={loading === r.id}>
                          Decline
                        </Button>
                      </>
                    )}
                    {status === "intro_made" && (
                      <Button size="sm" onClick={() => handleAction(r.id, "completed")} disabled={loading === r.id}>
                        Mark complete
                      </Button>
                    )}
                    {(status === "pending" || status === "intro_made") && (
                      <Button size="sm" variant="ghost" onClick={() => { setError(null); setNoteId(r.id); setNoteText(r.admin_note ?? ""); }}>
                        Note
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Admin note modal */}
      <Modal open={!!noteId} onClose={() => setNoteId(null)} title="Admin note">
        <Textarea
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          rows={3}
          placeholder="Internal note about this intro request..."
          className="mb-4"
        />
        {error && <p className="mb-4 text-small text-negative">{error}</p>}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setNoteId(null)}>Cancel</Button>
          <Button
            onClick={async () => {
              if (!noteId) return;
              setLoading(noteId);
              setError(null);
              try {
                const res = await fetch("/api/admin/intro-request", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    id: noteId,
                    status: requests.find((r) => r.id === noteId)?.status ?? "pending",
                    admin_note: noteText,
                  }),
                });
                if (res.status === 409) { await showConflict(res); return; }
                if (!res.ok) { setError("Failed to save note."); return; }
                setNoteId(null);
                setNoteText("");
                router.refresh();
              } catch {
                setError("Network error.");
              } finally {
                setLoading(null);
              }
            }}
            disabled={loading === noteId}
          >
            Save note
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function StrategyOwnerLine({
  profile,
  recency,
}: {
  profile: PendingStrategyRow["profiles"];
  recency: string;
}) {
  const name = profile?.display_name?.trim() || null;
  const email = profile?.email?.trim() || null;
  const emailNode = email ? (
    <span className="text-text-muted [overflow-wrap:anywhere]">{email}</span>
  ) : null;
  return (
    <p className="mt-0.5 text-caption text-text-muted">
      {name && emailNode ? (
        <>by {name} · {emailNode} · Computed {recency}</>
      ) : emailNode ? (
        <>by {emailNode} · Computed {recency}</>
      ) : name ? (
        <>by {name} · Computed {recency}</>
      ) : (
        <>by Unknown · Computed {recency}</>
      )}
    </p>
  );
}

function formatRecency(iso: string | null | undefined): string {
  if (!iso) return "—";
  return formatRelativeTime(iso, Date.now());
}

/**
 * Phase 166.5 / SFH-3(a): "Computed <recency>" names the last real compute, so a
 * row that has never held figures has nothing to name. The status bridge can
 * insert a strategy's FIRST `strategy_analytics` row while a counting job is in
 * flight (status `computing`, no metrics), and that insert takes the column
 * default `computed_at = now()`. Read raw, it said "Computed just now" for a
 * strategy nothing had computed. A terminal-success row, or a row that still
 * carries figures from an earlier compute (a recompute or a failure over real
 * results; the hold trigger keeps its date at that compute), keeps its date.
 */
function computeRecency(
  analytics:
    | {
        computation_status?: string | null;
        computed_at?: string | null;
        cagr?: number | null;
        sharpe?: number | null;
        max_drawdown?: number | null;
      }
    | null
    | undefined,
): string {
  if (!analytics) return "—";
  const everComputed =
    isComputedAnalytics(analytics.computation_status) ||
    analytics.cagr != null ||
    analytics.sharpe != null ||
    analytics.max_drawdown != null;
  return everComputed ? formatRecency(analytics.computed_at) : "—";
}

// An absent source keeps today's "Legacy" default; a present value outside
// the set reads "Other source" (strategySourceLabel's fallback).
function sourceBadgeLabel(source: string | undefined): string {
  return strategySourceLabel(source ?? "legacy");
}

function StrategyReviewTab({ strategies, noteNoMail }: { strategies: PendingStrategyRow[]; noteNoMail: NoteNoMail }) {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  // The version the page showed when the window opened (Phase 305): the list can reload behind it.
  const [rejectVersion, setRejectVersion] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function noteOwner(res: Response, id: string, done: string) {
    const s = strategies.find((row) => row.id === id);
    await noteNoMail(
      res,
      `${s?.name ?? "Strategy"} ${done}`,
      personToTell(s?.profiles?.display_name, s?.profiles?.email, "the manager"),
    );
  }

  async function approve(row: PendingStrategyRow) {
    const { id } = row;
    setLoading(id);
    setError(null);
    try {
      const res = await fetch("/api/admin/strategy-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          action: "approve",
          // What this page shows. The approval is refused when either changed meanwhile (Phase 305).
          review_version: row.review_version,
          figures_computed_at: extractAnalytics(row.strategy_analytics)?.computed_at ?? null,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Approval failed.");
        return;
      }
      await noteOwner(res, id, "approved");
      router.refresh();
    } catch {
      setError("Network error.");
    } finally {
      setLoading(null);
    }
  }

  async function reject() {
    if (!rejectId) return;
    setLoading(rejectId);
    setError(null);
    try {
      const res = await fetch("/api/admin/strategy-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: rejectId, action: "reject", review_note: rejectNote, review_version: rejectVersion }),
      });
      if (!res.ok) {
        // M-0378: surface the server's rejection-specific reason (e.g. a
        // missing review_note) instead of a generic string — mirrors approve().
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Rejection failed.");
        return;
      }
      await noteOwner(res, rejectId, "sent back");
      setRejectId(null);
      setRejectNote("");
      router.refresh();
    } catch {
      setError("Network error.");
    } finally {
      setLoading(null);
    }
  }

  const rejecting = strategies.find((s) => s.id === rejectId);

  // The note is about one strategy, so it never outlives its window.
  function closeReject() {
    setRejectId(null);
    setRejectNote("");
    setError(null);
  }

  if (strategies.length === 0) {
    return (
      <Card className="text-center py-8 text-text-muted">
        All caught up. No strategies pending review.
      </Card>
    );
  }

  return (
    <>
      {error && !rejectId && (
        <p className="text-small text-negative mb-3" role="alert">
          {error}
        </p>
      )}
      <div className="space-y-3">
        {strategies.map((s) => {
          const profile = s.profiles;
          const analytics = extractAnalytics(s.strategy_analytics);
          // 194.1 B12a (194 D-12 / D-15): the admin queue follows the total-record rule. CAGR
          // and Sharpe are judged on THIS strategy's record; Max DD is never gated, and
          // `computeRecency` below keeps reading the raw stored figures so a withheld figure
          // does not make a computed row read as never computed.
          const record = recordFromScalars(analytics, s.asset_class);
          const figureState = gateAnnualized(record);
          const source = s.source;
          // Phase 18 / round-2 (Red Team conf 4) — fresh-onboarding sources
          // (wizard, csv, allocator-connected, exchange) all get the accent
          // badge styling. Pre-fix only `wizard` got the accent; csv-onboarded
          // founder-LP teams (the entire reason for migration 100) rendered
          // with the muted secondary style despite being first-class strategies
          // in the pending-review queue. `legacy` and `admin_import` keep the
          // muted style — they are imported / historical, not freshly onboarded.
          const isFreshOnboarding =
            source === "wizard" ||
            source === "csv" ||
            source === "allocator_connected" ||
            source === "okx" ||
            source === "binance" ||
            source === "bybit";
          return (
            <Card key={s.id}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-small font-medium text-text-primary">
                      {s.name}
                    </p>
                    <span
                      className={cn(
                        "rounded-sm px-1.5 py-0.5 text-micro font-medium uppercase tracking-wider",
                        isFreshOnboarding
                          ? "bg-accent/10 text-accent"
                          : "bg-page text-text-muted",
                      )}
                      data-testid="admin-source-badge"
                    >
                      {sourceBadgeLabel(source)}
                    </span>
                  </div>
                  <StrategyOwnerLine
                    profile={profile}
                    recency={computeRecency(analytics)}
                  />

                  {s.account_note && s.account_note.others.length > 0 && (
                    <p className="mt-2 text-caption text-text-secondary [overflow-wrap:anywhere]">
                      The same exchange account is also connected by{" "}
                      {s.account_note.others.map((name) => name ?? "a user without a name").join(", ")}
                      . One person can have several logins.
                    </p>
                  )}
                  {s.account_note === null && (
                    <p className="mt-2 text-caption text-text-secondary">
                      We could not check whether another user has connected this exchange account. Reload the page to try again.
                    </p>
                  )}
                  {s.account_note?.unknown && (
                    <p className="mt-2 text-caption text-text-secondary">
                      The exchange account of a key is not on record, so other users of it may be missing here.
                    </p>
                  )}

                  <div className="mt-3 grid grid-cols-3 gap-3 border-t border-border pt-3">
                    <MetricCell
                      label="CAGR"
                      value={annualizedCell(
                        formatPercent(gatedValue(analytics?.cagr, figureState), 1),
                        figureState,
                        record,
                      )}
                    />
                    <MetricCell
                      label="Sharpe"
                      value={annualizedCell(
                        formatNumber(gatedValue(analytics?.sharpe, figureState)),
                        figureState,
                        record,
                      )}
                    />
                    <MetricCell label="Max DD" value={formatPercent(analytics?.max_drawdown, 1)} />
                  </div>

                  {s.strategy_types.length ? (
                    <div className="mt-3 flex flex-wrap gap-1">
                      {s.strategy_types.map((t) => (
                        <Badge key={t} label={t} />
                      ))}
                    </div>
                  ) : null}

                  {analytics?.computation_status &&
                    analytics.computation_status !== "complete" && (
                      <p className="mt-2 text-micro text-amber-600">
                        {analyticsStatusLabel(analytics.computation_status)}
                      </p>
                    )}
                </div>
                <div className="flex flex-col gap-2 sm:items-end">
                  <a
                    href={buildFactsheetHref(s.id, { key: "admin" })}
                    className="text-micro text-text-muted underline-offset-4 hover:text-accent hover:underline"
                    target="_blank"
                    rel="noopener"
                  >
                    View factsheet →
                  </a>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => approve(s)}
                      disabled={loading === s.id}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => { setError(null); setRejectId(s.id); setRejectVersion(s.review_version); }}
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <Modal open={!!rejectId} onClose={closeReject} title="Reject strategy">
        <p className="mb-3 whitespace-normal text-small text-text-secondary [overflow-wrap:anywhere]">
          You are sending back{" "}
          <span className="font-medium text-text-primary">
            {rejecting?.name ?? "a strategy that left this list"}
          </span>
          . {personToTell(rejecting?.profiles?.display_name, rejecting?.profiles?.email, "The manager")}{" "}
          will see this note on their strategy page.
        </p>
        <Textarea
          label="Review note"
          value={rejectNote}
          onChange={(e) => setRejectNote(e.target.value)}
          rows={3}
          placeholder="What needs to change before approval?"
          className="mb-4"
        />
        {error && (
          <p className="mb-4 whitespace-normal text-small text-negative" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={closeReject}>
            Cancel
          </Button>
          <Button variant="danger" onClick={reject} disabled={loading !== null}>
            Reject
          </Button>
        </div>
      </Modal>
    </>
  );
}

function MetricCell({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className="text-micro uppercase tracking-wider text-text-muted">{label}</p>
      <p className="mt-0.5 font-metric text-small font-semibold text-text-primary tabular-nums">
        {value}
      </p>
    </div>
  );
}

function AllocatorsTab({ allocators, noteNoMail }: { allocators: PendingProfileRow[]; noteNoMail: NoteNoMail }) {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function approve(id: string) {
    setLoading(id);
    setError(null);
    try {
      const res = await fetch("/api/admin/allocator-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) { setError("Approval failed."); return; }
      const person = allocators.find((row) => row.id === id);
      await noteNoMail(res, "Account approved", personToTell(person?.display_name, person?.email, "the allocator"));
      router.refresh();
    } catch { setError("Network error."); } finally { setLoading(null); }
  }

  if (allocators.length === 0) {
    return <Card className="text-center py-8 text-text-muted">All caught up. No allocators pending approval.</Card>;
  }

  return (
    <div className="space-y-3">
      {error && <p className="text-small text-negative mb-3">{error}</p>}
      {allocators.map((a) => (
        <Card key={a.id}>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-small font-medium text-text-primary">{a.display_name}</p>
              <p className="text-caption text-text-muted">{a.company ?? ""} {a.email ? `· ${a.email}` : ""}</p>
            </div>
            <Button size="sm" onClick={() => approve(a.id)} disabled={loading === a.id}>
              Approve
            </Button>
          </div>
        </Card>
      ))}
    </div>
  );
}

// task #14 (2026-05-21): manager-side queue. Mirrors AllocatorsTab exactly
// except for the API endpoint and the empty-state copy. Kept as a separate
// component (rather than parameterising AllocatorsTab) so a future role-
// specific UI change on one side (extra metadata column, badge, etc.)
// does not require a feature flag — just change the relevant component.
function ManagersTab({ managers, noteNoMail }: { managers: PendingManagerRow[]; noteNoMail: NoteNoMail }) {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function approve(id: string) {
    setLoading(id);
    setError(null);
    try {
      const res = await fetch("/api/admin/manager-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) { setError("Approval failed."); return; }
      const person = managers.find((row) => row.id === id);
      await noteNoMail(res, "Account approved", personToTell(person?.display_name, person?.email, "the manager"));
      router.refresh();
    } catch { setError("Network error."); } finally { setLoading(null); }
  }

  if (managers.length === 0) {
    return <Card className="text-center py-8 text-text-muted">All caught up. No managers pending approval.</Card>;
  }

  return (
    <div className="space-y-3">
      {error && <p className="text-small text-negative mb-3">{error}</p>}
      {managers.map((m) => (
        <Card key={m.id}>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-small font-medium text-text-primary">{m.display_name}</p>
              <p className="text-caption text-text-muted">{m.company ?? ""} {m.email ? `· ${m.email}` : ""}</p>
            </div>
            <Button size="sm" onClick={() => approve(m.id)} disabled={loading === m.id}>
              Approve
            </Button>
          </div>
        </Card>
      ))}
    </div>
  );
}
