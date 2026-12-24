"use client";

import { useState, useEffect } from "react";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/Table";
import { cn } from "@/lib/utils";
import {
  computeJobErrorKindLabel,
  computeJobKindLabel,
  computeJobStatusLabel,
  venueLabel,
} from "@/lib/display-labels";
import { formatRelativeTime } from "@/lib/utils";
import { useCrossTabStorage } from "@/lib/storage/cross-tab";
import { rawStringCodec } from "@/lib/storage/codecs";
import type { ComputeJobAdminRow } from "@/lib/types";

// ---------------------------------------------------------------------------
// Status badge color mapping (DESIGN.md semantic tokens)
//
// UI-03 (Phase 50): the prior inline `rgba(...)`/`#hex` pairs are replaced by
// the semantic token utilities (`bg-positive/10 text-positive`, …) — the SAME
// status→semantic-tier mapping, now on the design tokens (matches the page's
// own StatusBadge convention). `failed_retry`/`failed_final` keep their
// distinct warning vs negative tiers; everything else is the muted tier.
// ---------------------------------------------------------------------------

function statusBadgeClass(status: string): string {
  switch (status) {
    case "done":
      return "bg-positive/10 text-positive";
    case "failed_final":
      return "bg-negative/10 text-negative";
    case "failed_retry":
      return "bg-warning/10 text-warning";
    default:
      // pending, running, done_pending_children
      return "bg-text-muted/10 text-text-muted";
  }
}

// ---------------------------------------------------------------------------
// Filter options
// ---------------------------------------------------------------------------

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...["pending", "running", "done", "failed_retry", "failed_final"].map((value) => ({
    value,
    label: computeJobStatusLabel(value),
  })),
];

// D-07: the kinds themselves are not listed here. They come from the facet read
// (`GET /api/admin/compute-jobs?facets=kinds`), so a kind that has jobs is
// always offered. Only the "All kinds" entry is fixed.
const ALL_KINDS_OPTION = { value: "", label: "All kinds" };

const AUTO_REFRESH_KEY = "admin-compute-jobs-auto-refresh";

// B7 — the auto-refresh preference persists as the literal "true"/"false"
// string (no JSON envelope), byte-compatible with the pre-B7
// `localStorage.setItem(KEY, String(next))` write so an existing stored
// preference loads unchanged.
const autoRefreshCodec = rawStringCodec<boolean>({
  parse: (raw) => raw === "true",
  serialize: (v) => String(v),
});

const JOBS_PAGE_SIZE = 50;

// One page of jobs. Pure: no state, no refs. Throws the message the table shows.
async function requestJobsPage(
  offset: number,
  statusFilter: string,
  kindFilter: string,
): Promise<ComputeJobAdminRow[]> {
  const params = new URLSearchParams({
    limit: String(JOBS_PAGE_SIZE),
    offset: String(offset),
  });
  if (statusFilter) params.set("status", statusFilter);
  if (kindFilter) params.set("kind", kindFilter);

  const res = await fetch(`/api/admin/compute-jobs?${params.toString()}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as Record<string, string>).error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as ComputeJobAdminRow[];
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ComputeJobsTable() {
  const [jobs, setJobs] = useState<ComputeJobAdminRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [kinds, setKinds] = useState<string[]>([]);
  // null = no failure. Otherwise the line shown under the filters, with the
  // HTTP status in it when the failure had one.
  const [kindsError, setKindsError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  // B7 — auto-refresh preference routes through the cross-tab primitive
  // (SSR-safe deferred hydration, cross-tab StorageEvent sync, fail-loud
  // read/write). Deferred hydration trades the prior lazy sync-read (one extra
  // render on mount) for SSR safety + the hardened storage path; the auto-
  // refresh interval keys off the hook's `value`.
  const { value: autoRefresh, setValue: setAutoRefresh } = useCrossTabStorage<boolean>({
    key: AUTO_REFRESH_KEY,
    initial: false,
    codec: autoRefreshCodec,
    hydration: "deferred",
    sentryArea: "admin.compute-jobs.auto-refresh",
  });
  // react-hooks/purity: the relative ages read this clock, not Date.now() in
  // render. It is read lazily on mount and refreshed right after each fetch's
  // data lands, so ages still advance on the 10 s auto-refresh.
  const [nowMs, setNowMs] = useState(() => Date.now());
  // react-hooks/set-state-in-effect: a tick bumps this from the interval
  // callback, and the data effect below re-fetches page one on it.
  const [refreshTick, setRefreshTick] = useState(0);

  // Page one: on mount, on a filter change and on each auto-refresh tick. The
  // fetch runs inside the effect and sets state only after the await, behind a
  // per-effect `cancelled` flag, so the later request's result is the one
  // rendered. The pre-fetch state (loading, error, offset 0) is set by whoever
  // triggers the fetch: the filter handlers and the tick.
  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        const data = await requestJobsPage(0, statusFilter, kindFilter);
        if (cancelled) return;
        setJobs(data);
        setHasMore(data.length === JOBS_PAGE_SIZE);
        setNowMs(Date.now());
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Fetch failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, kindFilter, refreshTick]);

  // D-07: the Kind filter's options. A failed or malformed read keeps the list
  // the admin already has (only the error line is set), logs its cause, and
  // never touches the jobs list or its own alert. Reads can overlap (a filter
  // change starts a new one while an older one is in flight), so only the
  // latest request may write state: the per-effect `cancelled` flag drops an
  // older response that lands late, good or failed.
  // The kind facet is read here and ONLY here: on mount and on a filter
  // change, never on Load more or the auto-refresh tick.
  useEffect(() => {
    let cancelled = false;
    async function run() {
      let status: number | null = null;
      try {
        const res = await fetch("/api/admin/compute-jobs?facets=kinds");
        if (!res.ok) {
          status = res.status;
          throw new Error(`HTTP ${res.status}`);
        }
        const body: unknown = await res.json();
        const list = (body as { kinds?: unknown } | null)?.kinds;
        if (!Array.isArray(list) || !list.every((k) => typeof k === "string")) {
          throw new Error("Malformed kinds response");
        }
        if (cancelled) return;
        setKinds(list as string[]);
        setKindsError(null);
      } catch (err) {
        console.error("[ComputeJobsTable] fetchKinds failed", { status, error: err });
        if (cancelled) return;
        setKindsError(
          status === null
            ? "Could not load the job kinds."
            : `Could not load the job kinds (HTTP ${status}).`,
        );
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, kindFilter]);

  // Auto-refresh interval
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      setLoading(true);
      setError(null);
      setRefreshTick((n) => n + 1);
    }, 10_000);
    return () => clearInterval(id);
  }, [autoRefresh]);

  function toggleAutoRefresh() {
    // setValue persists through the primitive (debounced + cross-tab flush).
    setAutoRefresh((prev) => !prev);
  }

  // A filter change restarts from page one: reset the offset and show the
  // loading state here, in the handler, not from an effect.
  function onFilterChange(apply: () => void) {
    apply();
    setOffset(0);
    setLoading(true);
    setError(null);
  }

  async function loadMore() {
    const next = offset + JOBS_PAGE_SIZE;
    setOffset(next);
    setLoading(true);
    setError(null);
    try {
      const data = await requestJobsPage(next, statusFilter, kindFilter);
      setJobs((prev) => [...prev, ...data]);
      setHasMore(data.length === JOBS_PAGE_SIZE);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fetch failed");
    } finally {
      setLoading(false);
    }
  }

  // D-07: "All kinds" plus the fetched kinds, with the selected kind always
  // present even when a later facet read no longer returns it.
  const kindOptions = [
    ALL_KINDS_OPTION,
    ...Array.from(new Set(kindFilter ? [...kinds, kindFilter] : kinds))
      .sort()
      .map((kind) => ({ value: kind, label: computeJobKindLabel(kind) })),
  ];

  const now = nowMs;

  return (
    <div className="space-y-4" data-testid="compute-jobs-table">
      {/* Filters + auto-refresh */}
      <div className="flex flex-wrap items-end gap-3">
        {/* Status filter — Field-wrapped native Select primitive. The visible
            label IS the prior "All statuses" placeholder option, so the control
            stays self-describing; Field adds the htmlFor/id a11y wiring. */}
        <Field label="Status">
          <Select
            options={STATUS_OPTIONS}
            value={statusFilter}
            onChange={(e) => onFilterChange(() => setStatusFilter(e.target.value))}
            className="min-h-0 px-2 py-1 text-caption"
          />
        </Field>

        <Field label="Kind">
          <Select
            options={kindOptions}
            value={kindFilter}
            onChange={(e) => onFilterChange(() => setKindFilter(e.target.value))}
            className="min-h-0 px-2 py-1 text-caption"
          />
        </Field>

        <label className="flex items-center gap-1.5 pb-1.5 text-caption text-text-muted">
          <input
            type="checkbox"
            checked={autoRefresh}
            onChange={toggleAutoRefresh}
            className="accent-accent h-3 w-3"
          />
          Auto-refresh
        </label>

        {loading && (
          <span className="pb-1.5 text-micro text-text-muted">Loading...</span>
        )}
      </div>

      {/* Deliberately role="status", not "alert": the alert below means the jobs
          list failed, and a second alert would blur that. */}
      {kindsError !== null && (
        <p
          className="text-small text-negative"
          role="status"
          data-testid="compute-jobs-kinds-error"
        >
          {kindsError}
        </p>
      )}

      {error && (
        <p className="text-small text-negative" role="alert">
          {error}
        </p>
      )}

      {/* Table — ResponsiveTable is the SINGLE scroll region AND the
          @container containment host (inline-size). The narrow-width column
          priority-collapse lives on the CHILD th/td cells, never this host
          (Tailwind v4 parent/child rule, #551). At a narrow container the two
          lowest-priority columns (Attempts, Age) collapse from the right and
          their real values relocate into the Kind cell as a sub-line — no
          fabricated em-dash/zero. At the wide measure they un-collapse. */}
      <ResponsiveTable label="Compute jobs" className="@container">
        <Table aria-label="Compute jobs" className="text-small">
          <TableHead>
            <TableRow className="hover:bg-transparent">
              {(
                [
                  { h: "Kind", collapse: false },
                  { h: "Target", collapse: false },
                  { h: "Status", collapse: false },
                  { h: "Attempts", collapse: true },
                  { h: "Age", collapse: true },
                  { h: "Last error", collapse: false },
                ] as const
              ).map(({ h, collapse }) => (
                <TableHeaderCell
                  key={h}
                  scope="col"
                  className={cn(
                    "px-3 py-2 text-micro uppercase tracking-wider",
                    collapse && "@max-2xl:hidden",
                  )}
                >
                  {h}
                </TableHeaderCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {jobs.map((job) => {
              // D-01: a name, else a plain "Unnamed ..." (the lookup missed), else
              // a dash. Never a raw id; ids stay legal as the React key only.
              const target =
                job.strategy_name ??
                job.portfolio_name ??
                (job.strategy_id
                  ? "Unnamed strategy"
                  : job.portfolio_id
                    ? "Unnamed allocation"
                    : "—");
              const excerpt = job.last_error
                ? job.last_error.length > 60
                  ? job.last_error.slice(0, 60) + "..."
                  : job.last_error
                : "—";
              const errorText =
                job.last_error && job.error_kind
                  ? `${computeJobErrorKindLabel(job.error_kind)}: ${excerpt}`
                  : excerpt;
              const source = [
                job.exchange ? venueLabel(job.exchange) : null,
                job.trade_count != null
                  ? `${job.trade_count.toLocaleString("en-US")} trades`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <TableRow key={job.id} className="h-11">
                  <TableCell className="px-3 py-2 font-metric text-caption text-text-primary">
                    {computeJobKindLabel(job.kind)}
                    {/* Narrow-container relocation of the collapsed Attempts +
                        Age columns — the REAL values, not a fabricated dash. */}
                    <span className="mt-0.5 block font-mono tabular-nums text-micro text-text-muted @2xl:hidden">
                      {job.attempts}/{job.max_attempts} &middot;{" "}
                      {formatRelativeTime(job.created_at, now)}
                    </span>
                  </TableCell>
                  <TableCell
                    className="px-3 py-2 text-caption text-text-secondary truncate max-w-[180px]"
                    title={target}
                  >
                    {target}
                    {source && (
                      <span className="mt-0.5 block font-metric text-micro text-text-muted">
                        {source}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="px-3 py-2">
                    <span
                      className={cn(
                        "inline-block rounded-sm px-1.5 py-0.5 text-micro font-medium uppercase tracking-wider",
                        statusBadgeClass(job.status),
                      )}
                    >
                      {computeJobStatusLabel(job.status)}
                    </span>
                  </TableCell>
                  <TableCell
                    numeric
                    className="px-3 py-2 text-left text-caption text-text-primary @max-2xl:hidden"
                  >
                    {job.attempts}/{job.max_attempts}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-caption text-text-muted @max-2xl:hidden">
                    {formatRelativeTime(job.created_at, now)}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "px-3 py-2 text-caption truncate max-w-[240px]",
                      job.last_error ? "text-negative" : "text-text-muted",
                    )}
                    title={job.last_error ?? undefined}
                  >
                    {errorText}
                  </TableCell>
                </TableRow>
              );
            })}

            {/* 169.3 SC1: error ≠ empty. A failed load never claims the queue is empty. */}
            {jobs.length === 0 && !loading && !error && (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={6}
                  className="px-3 py-8 text-center text-small text-text-muted"
                >
                  No compute jobs found.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </ResponsiveTable>

      {/* Load more */}
      {hasMore && jobs.length > 0 && (
        <Button variant="secondary" size="sm" onClick={loadMore} disabled={loading}>
          Load more
        </Button>
      )}
    </div>
  );
}
