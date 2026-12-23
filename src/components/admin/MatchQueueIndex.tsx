"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ResponsiveTable } from "@/components/ResponsiveTable";

// ─── Types ──────────────────────────────────────────────────────────────

interface AllocatorRow {
  id: string;
  display_name: string;
  company: string | null;
  email: string | null;
  role: string;
  mandate_archetype: string | null;
  has_founder_notes: boolean;
  latest_batch: {
    id: string;
    computed_at: string;
    mode: "personalized" | "screening";
    candidate_count: number;
    filter_relaxed: boolean;
  } | null;
  hours_since_recompute: number | null;
  days_since_last_intro: number | null;
  needs_attention: boolean;
  is_stale: boolean;
  zero_decisions: boolean;
  triage_score: number;
}

type Filter = "needs_attention" | "new_candidates" | "no_attention" | "all";

// ─── Component ──────────────────────────────────────────────────────────

export function MatchQueueIndex() {
  const [allocators, setAllocators] = useState<AllocatorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("needs_attention");
  const [mandateFilter, setMandateFilter] = useState<string>("all");
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [killSwitch, setKillSwitch] = useState<boolean | null>(null);

  // react-hooks/set-state-in-effect: the fetch runs inside the effect and sets
  // state only after an await, behind a per-effect `cancelled` flag. Handlers
  // call `reload()`, which sets its own pre-fetch state and bumps `attempt`.
  const [attempt, setAttempt] = useState(0);
  const reload = () => {
    setLoading(true);
    setError(null);
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        const [allocatorsRes, killSwitchRes] = await Promise.all([
          fetch("/api/admin/match/allocators"),
          fetch("/api/admin/match/kill-switch"),
        ]);
        // Surface a helpful migration-not-applied error if either endpoint reports 503
        if (allocatorsRes.status === 503 || killSwitchRes.status === 503) {
          const failed = allocatorsRes.status === 503 ? allocatorsRes : killSwitchRes;
          const body = await failed.json().catch(() => ({}));
          throw new Error(
            body.error ||
              "Match engine schema not found. Apply migration 011 to your Supabase project.",
          );
        }
        if (!allocatorsRes.ok) {
          const body = await allocatorsRes.json().catch(() => ({}));
          throw new Error(body.error || "Failed to load allocators");
        }
        if (!killSwitchRes.ok) {
          const body = await killSwitchRes.json().catch(() => ({}));
          throw new Error(body.error || "Failed to load kill switch");
        }
        const { allocators: rows } = await allocatorsRes.json();
        const { enabled } = await killSwitchRes.json();
        if (cancelled) return;
        setAllocators(rows ?? []);
        setKillSwitch(enabled);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Unknown error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const filtered = useMemo(() => {
    let rows = allocators;
    if (filter === "needs_attention") {
      rows = rows.filter((r) => r.needs_attention || r.is_stale || r.zero_decisions);
    } else if (filter === "new_candidates") {
      rows = rows.filter(
        (r) => r.latest_batch !== null && r.latest_batch.candidate_count > 0,
      );
    } else if (filter === "no_attention") {
      rows = rows.filter((r) => !r.needs_attention);
    }
    if (mandateFilter !== "all") {
      rows = rows.filter((r) => r.mandate_archetype === mandateFilter);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.display_name?.toLowerCase().includes(q) ||
          (r.company ?? "").toLowerCase().includes(q) ||
          (r.email ?? "").toLowerCase().includes(q) ||
          (r.mandate_archetype ?? "").toLowerCase().includes(q),
      );
    }
    return rows;
  }, [allocators, filter, mandateFilter, search]);

  const attentionCount = useMemo(
    () => allocators.filter((r) => r.needs_attention).length,
    [allocators],
  );

  // Unique mandate archetypes present in the current allocator list, sorted.
  const mandateArchetypes = useMemo(() => {
    const set = new Set<string>();
    for (const row of allocators) {
      if (row.mandate_archetype) set.add(row.mandate_archetype);
    }
    return Array.from(set).sort();
  }, [allocators]);

  // The switch stops or starts scoring for every allocator, so a refused request
  // must never look like it worked.
  async function switchEngine(enabled: boolean) {
    setSwitchError(null);
    try {
      const res = await fetch("/api/admin/match/kill-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.error("[MatchQueueIndex] engine switch failed", err);
      setSwitchError(
        `We could not confirm that the engine was turned ${enabled ? "on" : "off"}. Check its state below before you try again.`,
      );
    }
    // Also after a failure: the answer can be lost after the switch was made.
    reload();
  }

  // ─── Render ───────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">
      {/* Kill switch banner when disabled */}
      {killSwitch === false && (
        <Card className="border-negative/40 bg-negative/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-small font-semibold text-negative">Engine: OFF</p>
              <p className="mt-0.5 text-caption text-text-secondary">
                New recomputes are blocked. Existing candidates remain visible.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void switchEngine(true)}
            >
              Re-enable engine
            </Button>
          </div>
        </Card>
      )}

      {switchError && (
        <p role="alert" className="text-small text-negative">
          {switchError}
        </p>
      )}

      {/* Controls row: filter chips + search + engine status pill */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1">
          <FilterChip
            label="Needs attention"
            active={filter === "needs_attention"}
            onClick={() => setFilter("needs_attention")}
            count={attentionCount}
          />
          <FilterChip
            label="New candidates"
            active={filter === "new_candidates"}
            onClick={() => setFilter("new_candidates")}
          />
          <FilterChip
            label="No attention needed"
            active={filter === "no_attention"}
            onClick={() => setFilter("no_attention")}
          />
          <FilterChip
            label="All"
            active={filter === "all"}
            onClick={() => setFilter("all")}
            count={allocators.length}
          />
        </div>
        <select
          aria-label="Mandate"
          value={mandateFilter}
          onChange={(e) => setMandateFilter(e.target.value)}
          className="rounded-md border sm:ml-auto border-border bg-surface px-3 py-2 text-small text-text-primary focus:border-border-focus focus:outline-none focus:ring-2 focus:ring-accent/20"
        >
          <option value="all">All mandates</option>
          {mandateArchetypes.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Search allocators"
          placeholder="Search name or company..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-md sm:w-[260px] border border-border bg-surface px-3 py-2 text-small text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus:ring-2 focus:ring-accent/20"
        />
        <EngineStatusPill
          enabled={killSwitch}
          onToggle={() => {
            if (killSwitch === null) return;
            const newState = !killSwitch;
            if (newState === false) {
              const ok = confirm(
                "Disable the match engine? New recomputes will be blocked. Existing candidates remain visible.",
              );
              if (!ok) return;
            }
            void switchEngine(newState);
          }}
        />
      </div>

      {/* Allocator list */}
      {loading && (
        <Card className="text-center py-10">
          <p className="text-small text-text-muted">Loading allocators...</p>
        </Card>
      )}
      {error && !loading && (
        <Card className="border-negative/40">
          <p className="text-small text-negative" role="alert">{error}</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={reload}>
            Try again
          </Button>
        </Card>
      )}
      {!loading && !error && filtered.length === 0 && (
        <Card className="text-center py-10">
          <p className="text-small text-text-muted">No allocators match this filter.</p>
        </Card>
      )}
      {!loading && !error && filtered.length > 0 && (
        <Card className="p-0">
          {/* ResponsiveTable is the @container containment host (parent); the
              @max-* priority-collapse lives on the CHILD th/td cells, never
              this host (#551 parent/child rule). At a narrow container the two
              lowest-priority columns (Last intro, Recomputed) collapse from the
              right and their real values relocate into the Allocator cell. */}
          <ResponsiveTable label="Match queue allocators" className="@container">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="px-4 py-3 text-micro font-semibold uppercase tracking-wider text-text-muted">
                    Allocator
                  </th>
                  <th className="px-4 py-3 text-micro font-semibold uppercase tracking-wider text-text-muted">
                    Mandate
                  </th>
                  <th className="px-4 py-3 text-micro font-semibold uppercase tracking-wider text-text-muted tabular-nums text-right">
                    Candidates
                  </th>
                  <th className="px-4 py-3 text-micro font-semibold uppercase tracking-wider text-text-muted text-right @max-2xl:hidden">
                    Last intro
                  </th>
                  <th className="px-4 py-3 text-micro font-semibold uppercase tracking-wider text-text-muted text-right @max-2xl:hidden">
                    Recomputed
                  </th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
              {filtered.map((row) => (
                <tr
                  key={row.id}
                  className="border-b border-border hover:bg-page transition-colors"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {row.needs_attention && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-accent"
                          title="Needs attention"
                        />
                      )}
                      <div>
                        <p className="text-small font-medium text-text-primary">
                          {row.display_name || row.email || "Unknown allocator"}
                        </p>
                        {row.company && (
                          <p className="text-caption text-text-secondary">{row.company}</p>
                        )}
                        {/* Narrow-container relocation of the collapsed Last
                            intro + Recomputed columns — the REAL values. */}
                        <p className="mt-0.5 font-mono tabular-nums text-micro text-text-muted @2xl:hidden">
                          intro{" "}
                          {row.days_since_last_intro === null
                            ? "never"
                            : `${row.days_since_last_intro}d ago`}
                          {" · recomputed "}
                          {row.hours_since_recompute === null
                            ? "never"
                            : row.is_stale
                              ? `${Math.floor(row.hours_since_recompute / 24)}d ago`
                              : `${row.hours_since_recompute}h ago`}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td
                    className="px-4 py-3 text-small text-text-secondary max-w-[260px] truncate"
                    title={row.mandate_archetype ?? undefined}
                  >
                    {row.mandate_archetype || <span className="text-text-muted">—</span>}
                  </td>
                  <td className="px-4 py-3 text-small text-right font-mono tabular-nums text-text-primary">
                    {row.latest_batch?.candidate_count ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-small text-right @max-2xl:hidden">
                    {row.days_since_last_intro === null ? (
                      <span className="text-text-muted">never</span>
                    ) : row.days_since_last_intro > 14 ? (
                      <span className="font-mono tabular-nums text-negative">
                        {row.days_since_last_intro}d ago
                      </span>
                    ) : (
                      <span className="font-mono tabular-nums text-text-secondary">
                        {row.days_since_last_intro}d ago
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-small text-right @max-2xl:hidden">
                    {row.hours_since_recompute === null ? (
                      <span className="text-text-muted">never</span>
                    ) : row.is_stale ? (
                      <span className="font-mono tabular-nums text-negative">
                        {Math.floor(row.hours_since_recompute / 24)}d ago
                      </span>
                    ) : (
                      <span className="font-mono tabular-nums text-text-muted">
                        {row.hours_since_recompute}h ago
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/admin/match/${row.id}`}
                      className="text-small font-medium text-accent hover:text-accent-hover"
                    >
                      Open →
                    </Link>
                  </td>
                </tr>
              ))}
              </tbody>
            </table>
          </ResponsiveTable>
        </Card>
      )}
    </div>
  );
}

// ─── Subcomponents ──────────────────────────────────────────────────────

function FilterChip({
  label,
  active,
  onClick,
  count,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-caption font-medium transition-colors ${
        active
          ? "border-accent bg-accent/10 text-accent"
          : "border-border bg-surface text-text-secondary hover:border-border-focus"
      }`}
    >
      {label}
      {count !== undefined && count > 0 && (
        <span className="rounded-sm bg-text-muted/20 px-1.5 text-micro font-mono tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
}

function EngineStatusPill({
  enabled,
  onToggle,
}: {
  enabled: boolean | null;
  onToggle: () => void;
}) {
  if (enabled === null) return null;
  return (
    <button
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-micro font-mono font-semibold uppercase tracking-wider transition-colors ${
        enabled
          ? "border-border text-text-secondary hover:border-border-focus"
          : "border-negative text-negative hover:bg-negative/5"
      }`}
      title={enabled ? "Click to disable the engine" : "Click to enable the engine"}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${enabled ? "bg-positive" : "bg-negative"}`} />
      Engine: {enabled ? "ON" : "OFF"}
    </button>
  );
}
