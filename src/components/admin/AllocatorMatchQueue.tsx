"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { LiveRegion } from "@/components/ui/LiveRegion";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { computeFreshness } from "@/lib/freshness";
import { formatDay } from "@/lib/utils";
import { displayStrategyName } from "@/lib/strategy-display";
import { isDiscoveryVisible } from "@/lib/visibility";
import { matchDecisionLabel } from "@/lib/display-labels";
import type { DisclosureTier } from "@/lib/types";
import type { AllocatorPreferences } from "@/lib/preferences";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { CandidateDetail } from "@/components/admin/CandidateDetail";
import { SendIntroPanel } from "@/components/admin/SendIntroPanel";
import { PreferencesPanel } from "@/components/admin/PreferencesPanel";
import { ModeBadge, ScoreCell } from "@/components/admin/match/ModeBadge";
import { MatchQueueSkeleton } from "@/components/admin/match/MatchQueueSkeleton";
import { ShortcutHelpModal } from "@/components/admin/match/ShortcutHelpModal";
import { ShortlistCard } from "@/components/admin/match/ShortlistCard";
import { venueOutageMessage } from "@/components/admin/match/venueOutageCopy";

/** SFH-170-05: shown when a recompute is refused by the below-md read-only rule. */
export const RECOMPUTE_READ_ONLY_NOTICE =
  "Recompute did not run. Open on a tablet or desktop (768px or wider) to recompute the match queue.";

// ─── Types ──────────────────────────────────────────────────────────────

interface ScoreBreakdown {
  preference_fit?: number;
  track_record?: number;
  capacity_fit?: number;
  portfolio_fit?: number;
  raw?: {
    corr_with_portfolio?: number | null;
    sharpe_lift?: number | null;
    dd_improvement?: number | null;
    track_record_days?: number | null;
    manager_aum?: number | null;
    ticket_concentration?: number | null;
    sharpe?: number | null;
    max_drawdown_pct?: number | null;
    // GAP-01: present only when the candidate shares too few days with the book.
    fit_unavailable_reason?: string | null;
    fit_overlap_days?: number | null;
    fit_min_overlap_days?: number | null;
  };
}

export interface CandidateRow {
  id: string;
  strategy_id: string;
  score: number;
  score_breakdown: ScoreBreakdown;
  reasons: string[];
  rank: number | null;
  exclusion_reason: string | null;
  exclusion_provenance: string | null;
  strategies: {
    id: string;
    name: string | null;
    codename: string | null;
    disclosure_tier: DisclosureTier | null;
    // Phase 201 / D-17: read with the embed so the name follows discovery
    // visibility. Pinned by the admin embeds test in src/lib/strategy-display.test.ts (the compiler cannot check an untyped select).
    status: string | null;
    strategy_types: string[] | null;
    supported_exchanges: string[] | null;
    aum: number | null;
    max_capacity: number | null;
    user_id: string;
    // 194.1 B12b: the basis `recordFromScalars` judges the record on. Optional: absent is
    // an unknown class, never a default one.
    asset_class?: string | null;
  } | null;
  analytics: {
    sharpe: number | null;
    sortino: number | null;
    max_drawdown: number | null;
    cagr: number | null;
    volatility: number | null;
    six_month_return: number | null;
    cumulative_return: number | null;
    sparkline_returns: unknown;
    // The four record scalar aliases appended to the bulk read (RECORD_SCALAR_ALIASES).
    series_start?: unknown;
    series_end?: unknown;
    headline_since?: unknown;
    record_observations?: unknown;
  } | null;
}

interface MatchBatch {
  id: string;
  computed_at: string;
  mode: "personalized" | "screening";
  filter_relaxed: boolean;
  candidate_count: number;
  excluded_count: number;
  engine_version: string;
  weights_version: string;
  effective_preferences: Record<string, unknown>;
  effective_thresholds: Record<string, unknown>;
  source_strategy_count: number;
  latency_ms: number | null;
}

interface Profile {
  id: string;
  display_name: string;
  company: string | null;
  email: string | null;
  role: string;
  allocator_status: string;
  preferences_updated_at: string | null;
}

export type { AllocatorPreferences } from "@/lib/preferences";

interface Decision {
  id: string;
  strategy_id: string;
  decision: string;
  founder_note: string | null;
  contact_request_id: string | null;
  created_at: string;
  strategies?: {
    id: string;
    name: string | null;
    codename: string | null;
    disclosure_tier: DisclosureTier | null;
    // Phase 201 / D-17: see `CandidateRow.strategies.status`.
    status: string | null;
  } | null;
}

interface QueueData {
  // Never null: `getAllocatorMatchPayload` reads the profile with `.single()`
  // and `castRow`, so an allocator with no profile row is a thrown error and a
  // 500 from `/api/admin/match/<id>` (shown by the error state), not a 200.
  profile: Profile;
  preferences: AllocatorPreferences | null;
  batch: MatchBatch | null;
  candidates: CandidateRow[];
  excluded: CandidateRow[];
  decisions: Decision[];
  existing_contact_requests: { strategy_id: string; created_at: string; status: string }[];
}

/**
 * One read of the queue. Pure: no state and no refs, so the effect (inline,
 * behind its `cancelled` flag) and the handlers' awaitable `load()` (behind
 * `loadIdRef`) share the request and parse without sharing a guard.
 */
async function fetchQueue(allocatorId: string): Promise<QueueData> {
  const res = await fetch(`/api/admin/match/${allocatorId}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to load match queue");
  }
  return (await res.json()) as QueueData;
}

// ─── Component ──────────────────────────────────────────────────────────

/**
 * Match queue for a single allocator.
 *
 * Backs the admin-only `/admin/match/[allocator_id]` page and reads
 * `/api/admin/match/<allocatorId>` (auth-gated). Below 768px the queue is
 * read-only: write controls are hidden and every write handler returns early
 * (see `readOnly` below).
 */
export function AllocatorMatchQueue({ allocatorId }: { allocatorId: string }) {
  const [data, setData] = useState<QueueData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The intro panel answers through the callback of the render it was sent from, so it
  // reads the error of now through a ref.
  const errorRef = useRef(error);
  useEffect(() => {
    errorRef.current = error;
  }, [error]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [recomputing, setRecomputing] = useState(false);
  const [sendIntroFor, setSendIntroFor] = useState<CandidateRow | null>(null);
  const [showPreferencesPanel, setShowPreferencesPanel] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);

  // Viewport classification.
  //   lg+ (1024+): keyboard shortcuts on, two-pane layout.
  //   below lg: single-column stacked layout (list on top, detail below).
  //   below md (768): write controls are hidden by CSS (`hidden` + `md:*`)
  //     and every write handler returns early. The old sentence — that the
  //     buttons still exist and a warning merely discourages use — was the
  //     recorded defect (2026-09-27). Visibility stays CSS because
  //     useMediaQuery's server snapshot is false; `readOnly` is the guard.
  const isLg = useMediaQuery("(min-width: 1024px)");
  const isMd = useMediaQuery("(min-width: 768px)");
  const readOnly = !isMd;

  // SFH-170-05: the preferences panel's confirm runs `onRecomputeRequested`
  // from a setTimeout that closed over the render in which Save was pressed.
  // If the viewport crossed below md while the PUT was in flight, that
  // closure still sees the old `readOnly`. The ref carries the current value.
  const readOnlyRef = useRef(readOnly);
  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);

  // A recompute refused by the read-only rule says so instead of dropping
  // silently. Kept apart from `error`, whose early return would replace the
  // whole queue with the error card for what is not a failure.
  const [recomputeNotice, setRecomputeNotice] = useState<string | null>(null);
  // Intros that sent no mail, one line each. Apart from `recomputeNotice`, which
  // every reload clears: the admin still has to act on these.
  const [introNotices, setIntroNotices] = useState<string[]>([]);

  // Track in-flight load requests to prevent a stale response from overwriting
  // a newer one. Incremented on each load(); responses only apply if they match
  // the current id.
  const loadIdRef = useRef(0);

  // In-flight generation for handleRecompute, copying loadIdRef's idiom rather
  // than inventing a second one. 0 means "no recompute in flight"; a non-zero
  // value is the generation of the run that owns the request.
  //
  // `recomputing` is React STATE, so two `r` presses inside one frame both
  // observe `false` and both POST — and `r` is a repeatable keyboard shortcut
  // pointed at a service that, during an outage, is exactly what an anxious
  // founder leans on. A ref is written synchronously, so it is the guard that
  // actually holds.
  const recomputeIdRef = useRef(0);

  // react-hooks/purity: the "Computed Nh ago" figure reads this clock, not
  // Date.now() in render. It is refreshed right after data lands.
  const [nowMs, setNowMs] = useState(() => Date.now());

  // A different allocator starts a fresh read: show the loading state during
  // render (the React "adjust state while rendering" shape), so the effect
  // below never sets state synchronously.
  const [prevAllocatorId, setPrevAllocatorId] = useState(allocatorId);
  if (prevAllocatorId !== allocatorId) {
    setPrevAllocatorId(allocatorId);
    setLoading(true);
    setError(null);
    setRecomputeNotice(null);
    setIntroNotices([]);
  }

  // The handlers' reload (decision saved, recompute done, Retry). Awaitable on
  // purpose: `handleRecompute` awaits it and observes the outcome. `loadIdRef`
  // keeps latest-wins, so a stale response never overwrites a newer one.
  const load = useCallback(async () => {
    const thisLoadId = ++loadIdRef.current;
    setLoading(true);
    setError(null);
    setRecomputeNotice(null);
    try {
      const json = await fetchQueue(allocatorId);
      if (loadIdRef.current !== thisLoadId) return; // A newer load is in flight
      setData(json);
      setNowMs(Date.now());
    } catch (err) {
      if (loadIdRef.current !== thisLoadId) return;
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      if (loadIdRef.current === thisLoadId) {
        setLoading(false);
      }
    }
  }, [allocatorId]);

  // react-hooks/set-state-in-effect: the initial read runs inline in the
  // effect and sets state only after the await, behind a per-effect
  // `cancelled` flag. The pre-fetch state comes from the render-time block above.
  // It also takes a `loadIdRef` id, so a handler `load()` started while this
  // read is in flight (the `r` shortcut works behind the skeleton) wins when
  // it is the later request.
  useEffect(() => {
    let cancelled = false;
    const thisLoadId = ++loadIdRef.current;
    const isStale = () => cancelled || loadIdRef.current !== thisLoadId;
    async function run() {
      try {
        const json = await fetchQueue(allocatorId);
        if (isStale()) return;
        setData(json);
        setNowMs(Date.now());
      } catch (err) {
        if (isStale()) return;
        setError(err instanceof Error ? err.message : "Unknown error");
      } finally {
        if (!isStale()) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
      // On unmount or allocator change, also invalidate any in-flight handler
      // `load()`. We INCREMENT the ref here (not read it), so the usual
      // "capture in variable" lint guidance doesn't apply — the bump is the point.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loadIdRef.current++;
    };
  }, [allocatorId]);

  const selectedCandidate = data?.candidates[selectedIdx] ?? null;

  const handleRecompute = useCallback(async () => {
    if (readOnly || readOnlyRef.current) {
      setRecomputeNotice(RECOMPUTE_READ_ONLY_NOTICE);
      return;
    }
    if (recomputeIdRef.current !== 0) return; // A recompute is already in flight
    const thisRecomputeId = ++recomputeIdRef.current;
    setRecomputing(true);
    try {
      const res = await fetch("/api/admin/match/recompute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allocator_id: allocatorId, force: true }),
      });

      // 140.3-08 / SEAMUX-05 (B-05 / B-17) — observe the STATUS before touching
      // the body. This was `const body = await res.json();` with no `res.ok` and
      // no `res.status`, and `/api/admin/match/recompute` answers a breaker trip
      // with `{ error: <the breaker sentence> }` at 503. That body has no
      // `disabled` field, so it fell to the `else` branch and called `load()` —
      // the queue refetched, re-rendered the batch it already had, and a tripped
      // breaker read to the founder as a COMPLETED recompute, with the batch's
      // own "Computed Nh ago" stamp beside it as apparent corroboration.
      //
      // The shape is `handleDecision`'s, twenty lines below in this same file:
      // check `res.ok` first, and never let a failure reach the success path.
      // The JSON read is guarded because a gateway answers with HTML, and a
      // SyntaxError thrown here would replace the real failure with a parse error.
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        // 140.3-11 / TS-18 — a 424 is CALLER'S EXCHANGE (STATUS_CONTRACT §1,
        // obligation O-1): the third party the caller named failed, it is
        // recoverable, and it never counts against our own health. Collapsed
        // into the generic arm below it reads as OUR outage — the theme-2 lie —
        // and the founder re-runs a recompute that will fail identically until
        // the venue returns.
        //
        // `dependency` is read from the ROUTE's flat `{error, dependency}` body,
        // not from the seam envelope: the route already extracted it through
        // `seamDependencyName`, which shape-checks the slug and refuses any name
        // inside OUR closed service set. The `typeof` guard is the second half
        // of that — this component treats its own route's body as untrusted too.
        // It is `null` for the FLAT 424 shape, which carries no dependency at
        // all, and the copy names no venue in that case rather than inventing
        // one.
        if (res.status === 424) {
          const dependency =
            typeof errBody.dependency === "string" ? errBody.dependency : null;
          throw new Error(venueOutageMessage(dependency));
        }
        throw new Error(
          typeof errBody.error === "string" && errBody.error
            ? errBody.error
            : `Recompute failed (HTTP ${res.status})`,
        );
      }

      const body = await res.json();
      if (body.disabled) {
        alert("Engine is disabled. Re-enable it from the match queue index.");
      } else {
        await load();
      }
    } catch (err) {
      // Route the failure to this component's OWN error surface rather than to
      // an alert the founder dismisses while the stale queue stays on screen.
      // The error-first render guard (`if (error || !data) return`) is why this
      // component is not a member of 140.3-07's stale-result class; using it
      // here means a failed recompute cannot be mistaken for a fresh batch, and
      // its Retry button re-runs `load`, which clears the error.
      setError(err instanceof Error ? err.message : "Recompute failed");
    } finally {
      if (recomputeIdRef.current === thisRecomputeId) {
        recomputeIdRef.current = 0;
        setRecomputing(false);
      }
    }
  }, [allocatorId, load, readOnly]);

  const handleDecision = useCallback(
    async (strategyId: string, decision: "thumbs_up" | "thumbs_down" | "snoozed", candidateId: string | null) => {
      if (readOnly) return;
      // Optimistic: local refetch after write
      try {
        const res = await fetch("/api/admin/match/decisions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            allocator_id: allocatorId,
            strategy_id: strategyId,
            candidate_id: candidateId,
            decision,
          }),
        });
        if (!res.ok) throw new Error(await res.text());
        load();
      } catch (err) {
        alert(`Failed to save decision: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    },
    [allocatorId, load, readOnly],
  );

  // Keyboard shortcuts — only active at lg+ (1024+) per Sprint 4 T10.1.
  // `readOnly` (below md) is checked by `guard`. The u, d and r handlers (and
  // the detail pane's KEEP / SKIP) check it inline instead: their callees read
  // refs (`loadIdRef`, `recomputeIdRef`), and react-hooks/refs rejects a
  // ref-reading closure handed to a render-time wrapper such as `guard`.
  const guard = useCallback(
    (fn: () => void) => () => {
      if (readOnly) return;
      fn();
    },
    [readOnly],
  );

  useKeyboardShortcuts([
    {
      key: "j",
      handler: guard(() => {
        if (!isLg || !data?.candidates.length) return;
        setSelectedIdx((i) => Math.min(i + 1, data.candidates.length - 1));
      }),
    },
    {
      key: "k",
      handler: guard(() => {
        if (!isLg) return;
        setSelectedIdx((i) => Math.max(i - 1, 0));
      }),
    },
    {
      key: "s",
      handler: guard(() => {
        if (!isLg) return;
        if (selectedCandidate) setSendIntroFor(selectedCandidate);
      }),
    },
    {
      key: "u",
      handler: () => {
        if (readOnly || !isLg) return;
        if (selectedCandidate) {
          void handleDecision(selectedCandidate.strategy_id, "thumbs_up", selectedCandidate.id);
        }
      },
    },
    {
      key: "d",
      handler: () => {
        if (readOnly || !isLg) return;
        if (selectedCandidate) {
          void handleDecision(selectedCandidate.strategy_id, "thumbs_down", selectedCandidate.id);
        }
      },
    },
    {
      key: "r",
      handler: () => {
        if (readOnly || !isLg) return;
        void handleRecompute();
      },
    },
  ]);

  // Shortcut help overlay: bound to "?" (Shift+/).
  useEffect(() => {
    if (!isLg) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "?") return;
      if (document.activeElement !== document.body) return;
      e.preventDefault();
      setShowShortcutHelp(true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLg]);

  // ─── Render ─────────────────────────────────────────────────────────

  // An open intro panel stays mounted through a reload: it holds a typed note, a request
  // on its way, or a message nobody has read yet.
  if (loading && !sendIntroFor) {
    return <MatchQueueSkeleton />;
  }
  if ((error && !sendIntroFor) || !data) {
    return (
      <Card className="border-negative/40">
        {/* The announcement is the ONLY channel here: this branch returns
            early so the loaded tree never mounts, and the queue's primary
            action is a keyboard shortcut (`r`) with no focus change. This
            surface regressed from a modal alert() — always announced — to a
            silent inline card. Carries the card's own string (DESIGN-05). */}
        <LiveRegion message={error || "Failed to load"} assertive />
        <p className="text-small text-negative">{error || "Failed to load"}</p>
        <Button variant="secondary" size="sm" onClick={load} className="mt-3">
          Retry
        </Button>
      </Card>
    );
  }

  const { profile, preferences, batch, candidates, excluded, decisions, existing_contact_requests } = data;
  const sentStrategyIds = new Set(existing_contact_requests.map((cr) => cr.strategy_id));
  const thumbsUpIds = new Set(
    decisions.filter((d) => d.decision === "thumbs_up").map((d) => d.strategy_id),
  );
  const thumbsDownIds = new Set(
    decisions.filter((d) => d.decision === "thumbs_down").map((d) => d.strategy_id),
  );

  const hoursAgo = batch?.computed_at
    ? Math.floor((nowMs - Date.parse(batch.computed_at)) / 3_600_000)
    : null;
  const isStale = computeFreshness(batch?.computed_at ?? null) === "stale";
  const topThree = candidates.slice(0, 3);

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-small text-text-muted">
        <Link href="/admin/match" className="hover:text-text-primary">
          Match queue
        </Link>
        <span>/</span>
        <span className="text-text-primary">
          {profile.display_name || profile.email}
        </span>
      </nav>

      {/* Read-only mobile banner */}
      <div className="md:hidden rounded-md border border-accent/30 bg-accent/5 px-4 py-3">
        <p className="text-small text-text-primary">
          <strong className="font-semibold">Read-only on mobile.</strong>{" "}
          Open on a tablet or desktop (768px or wider) to record KEEP / SKIP / Send Intro decisions.
        </p>
      </div>

      {/* SFH-170-05: a refused recompute is announced at every width. */}
      {recomputeNotice && (
        <div
          role="status"
          className="rounded-md border border-accent/30 bg-accent/5 px-4 py-3"
        >
          <p className="text-small text-text-primary">{recomputeNotice}</p>
        </div>
      )}
      {introNotices.length > 0 && (
        <div
          role="status"
          className="space-y-1 rounded-md border border-accent/30 bg-accent/5 px-4 py-3"
        >
          {introNotices.map((notice, i) => (
            <p key={i} className="text-small text-text-primary">{notice}</p>
          ))}
        </div>
      )}

      {/* Header strip */}
      <Card>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-h3 font-display text-text-primary">
              {profile.display_name ||
                profile.company ||
                profile.email ||
                "Unknown allocator"}
            </h1>
            {profile.company && (
              <p className="text-small text-text-secondary mt-0.5">{profile.company}</p>
            )}
            {preferences?.mandate_archetype && (
              <p className="text-small text-text-secondary mt-2 italic">
                &ldquo;{preferences.mandate_archetype}&rdquo;
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            {batch && <ModeBadge mode={batch.mode} />}
            {hoursAgo !== null && (
              <span
                className={`text-micro font-mono uppercase tracking-wider ${
                  isStale ? "text-negative" : "text-text-muted"
                }`}
              >
                {isStale ? "Stale: " : "Computed "}
                {hoursAgo < 24
                  ? `${hoursAgo}h ago`
                  : `${Math.floor(hoursAgo / 24)}d ago`}
              </span>
            )}
          </div>
        </div>

        {/* Action bar */}
        <div className="mt-4 flex items-center gap-2 flex-wrap">
          <Button
            variant="primary"
            size="sm"
            onClick={handleRecompute}
            disabled={recomputing}
            className="hidden md:inline-flex"
          >
            {recomputing ? "Computing..." : "Recompute now"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={guard(() => setShowPreferencesPanel(true))}
            className="hidden md:inline-flex"
          >
            Edit mandate
          </Button>
          {batch && (
            <span className="ml-auto text-micro text-text-muted font-mono tabular-nums">
              {candidates.length} candidates &middot;{" "}
              {decisions.filter((d) => d.decision === "sent_as_intro").length} sent &middot;{" "}
              {decisions.filter((d) => d.decision === "thumbs_up").length} kept
            </span>
          )}
        </div>
      </Card>

      {/* Filter-relaxed callout */}
      {batch?.filter_relaxed && (
        <div className="rounded-md border border-negative/40 bg-transparent px-4 py-3">
          <p className="text-small text-text-primary">
            Eligibility was relaxed to find these. Review carefully.
          </p>
        </div>
      )}

      {/* Empty states */}
      {!batch && (
        <Card className="text-center py-12">
          <p className="text-small text-text-secondary mb-4">
            No candidates yet for this allocator.
          </p>
          <Button
            variant="primary"
            size="sm"
            onClick={handleRecompute}
            disabled={recomputing}
            className="hidden md:inline-flex"
          >
            {recomputing ? "Computing..." : "Recompute now"}
          </Button>
        </Card>
      )}
      {batch && candidates.length === 0 && (
        <Card className="text-center py-10">
          <p className="text-small text-text-muted">
            No eligible candidates for this batch. Try editing the mandate or relaxing criteria.
          </p>
        </Card>
      )}

      {/* Shortlist strip (top 3 cards, above the fold) */}
      {candidates.length > 0 && (
        <div>
          <p className="mb-2 text-micro uppercase tracking-wider text-text-muted font-medium">
            Shortlist
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {topThree.map((cand, i) => (
              <ShortlistCard
                key={cand.id}
                candidate={cand}
                selected={selectedIdx === i}
                alreadySent={sentStrategyIds.has(cand.strategy_id)}
                onSelect={() => setSelectedIdx(i)}
                onSendIntro={guard(() => setSendIntroFor(cand))}
              />
            ))}
          </div>
        </div>
      )}

      {/* Two-pane: left rail + sticky right detail */}
      {candidates.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-[2fr_3fr] gap-4">
          {/* Left rail — ResponsiveTable is the @container host (parent); the
              @max-* rank-column collapse lives on the CHILD th/td (#551 rule).
              At a narrow container the # column collapses and the real rank
              relocates into the Strategy cell. */}
          <Card className="p-0 max-h-[600px] overflow-y-auto">
            <ResponsiveTable label="Match candidates" className="@container">
              <table className="w-full">
                <thead className="sticky top-0 bg-surface z-10">
                  <tr className="border-b border-border">
                    <th className="px-3 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold w-10 @max-2xl:hidden">
                      #
                    </th>
                    <th className="px-3 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold">
                      Strategy
                    </th>
                    <th className="px-3 py-2 text-right text-micro uppercase tracking-wider text-text-muted font-semibold">
                      Score
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((cand, i) => {
                    const selected = selectedIdx === i;
                    const sent = sentStrategyIds.has(cand.strategy_id);
                    const kept = thumbsUpIds.has(cand.strategy_id);
                    const skipped = thumbsDownIds.has(cand.strategy_id);
                    return (
                      <tr
                        key={cand.id}
                        onClick={() => setSelectedIdx(i)}
                        className={`border-b border-border cursor-pointer transition-colors ${
                          selected
                            ? "bg-accent/5 border-l-2 border-l-accent"
                            : "hover:bg-page"
                        } ${sent ? "opacity-50" : ""}`}
                      >
                        <td className="px-3 py-2 font-mono tabular-nums text-caption text-text-muted @max-2xl:hidden">
                          {cand.rank}
                        </td>
                        <td className="px-3 py-2">
                          <div>
                            <p className="text-small font-medium text-text-primary">
                              {/* Narrow-container relocation of the collapsed
                                  rank — the REAL value, not a fabricated dash. */}
                              <span className="font-mono tabular-nums text-text-muted @2xl:hidden">
                                {cand.rank !== null ? `${cand.rank}. ` : ""}
                              </span>
                              {/* D-17: the admin gate (`isAdminUser`) admits this row; discovery visibility
                                  (`isDiscoveryVisible`, null viewer id) decides whether its name is printed. */}
                              {displayStrategyName(cand.strategies, { visible: isDiscoveryVisible(cand.strategies ?? {}, null) })}
                            </p>
                            {cand.reasons[0] && (
                              <p
                                className="text-caption text-text-secondary truncate max-w-[260px]"
                                title={cand.reasons[0]}
                              >
                                {cand.reasons[0]}
                              </p>
                            )}
                            <div className="mt-1 flex items-center gap-1.5 text-micro font-mono uppercase tracking-wider">
                              {sent && (
                                <span className="text-text-muted">SENT</span>
                              )}
                              {kept && !sent && (
                                <span className="text-accent">KEPT</span>
                              )}
                              {skipped && !sent && (
                                <span className="text-text-muted line-through">SKIP</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <ScoreCell score={cand.score} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ResponsiveTable>
          </Card>

          {/* Sticky right pane */}
          <div className="lg:sticky lg:top-4 lg:self-start">
            {selectedCandidate && (
              <CandidateDetail
                candidate={selectedCandidate}
                alreadySent={sentStrategyIds.has(selectedCandidate.strategy_id)}
                isKept={thumbsUpIds.has(selectedCandidate.strategy_id)}
                isSkipped={thumbsDownIds.has(selectedCandidate.strategy_id)}
                onSendIntro={guard(() => setSendIntroFor(selectedCandidate))}
                onKeep={() => {
                  if (readOnly) return;
                  void handleDecision(selectedCandidate.strategy_id, "thumbs_up", selectedCandidate.id);
                }}
                onSkip={() => {
                  if (readOnly) return;
                  void handleDecision(selectedCandidate.strategy_id, "thumbs_down", selectedCandidate.id);
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Excluded list */}
      {excluded.length > 0 && (
        <details className="group" open={showExcluded}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              setShowExcluded((s) => !s);
            }}
            className="cursor-pointer text-small font-medium text-text-primary hover:text-accent"
          >
            Excluded strategies ({excluded.length}) {showExcluded ? "\u25BC" : "\u25B6"}
          </summary>
          {showExcluded && (
            <Card className="mt-2 p-0">
              {/* ResponsiveTable @container host (parent); the @max-* Detail
                  collapse lives on the CHILD th/td (#551 rule). */}
              <ResponsiveTable label="Excluded strategies" className="@container">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="px-4 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold">
                        Strategy
                      </th>
                      <th className="px-4 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold">
                        Reason
                      </th>
                      <th className="px-4 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold @max-2xl:hidden">
                        Detail
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {excluded.map((exc) => (
                      <tr key={exc.id} className="border-b border-border">
                        <td className="px-4 py-2 text-small text-text-primary">
                          {/* D-17: the admin gate (`isAdminUser`) admits this row; discovery visibility
                              (`isDiscoveryVisible`, null viewer id) decides whether its name is printed. */}
                          {displayStrategyName(exc.strategies, { visible: isDiscoveryVisible(exc.strategies ?? {}, null) })}
                        </td>
                        <td
                          className="px-4 py-2 text-small text-text-secondary"
                          title={exc.exclusion_reason ?? undefined}
                        >
                          {exc.exclusion_reason}
                          {/* Narrow-container relocation of the collapsed
                              Detail \u2014 the REAL provenance value. */}
                          {exc.exclusion_provenance && (
                            <span className="mt-0.5 block font-mono text-micro text-text-muted @2xl:hidden">
                              {exc.exclusion_provenance}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-caption font-mono text-text-muted @max-2xl:hidden">
                          {exc.exclusion_provenance || "\u2014"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
            </Card>
          )}
        </details>
      )}

      {/* Decision history */}
      {decisions.length > 0 && (
        <details className="group" open={showHistory}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              setShowHistory((s) => !s);
            }}
            className="cursor-pointer text-small font-medium text-text-primary hover:text-accent"
          >
            Decision history ({decisions.length}) {showHistory ? "\u25BC" : "\u25B6"}
          </summary>
          {showHistory && (
            <Card className="mt-2 p-0">
              {/* ResponsiveTable @container host (parent); the @max-* When
                  collapse lives on the CHILD th/td (#551 rule). */}
              <ResponsiveTable label="Decision history" className="@container">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="px-4 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold @max-2xl:hidden">
                        When
                      </th>
                      <th className="px-4 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold">
                        Decision
                      </th>
                      <th className="px-4 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold">
                        Strategy
                      </th>
                      <th className="px-4 py-2 text-left text-micro uppercase tracking-wider text-text-muted font-semibold">
                        Note
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {decisions.map((d) => (
                      <tr key={d.id} className="border-b border-border">
                        <td className="px-4 py-2 text-caption font-mono text-text-muted whitespace-nowrap @max-2xl:hidden">
                          {formatDay(d.created_at)}
                        </td>
                        <td className="px-4 py-2 text-caption font-mono uppercase tracking-wider text-text-secondary">
                          {matchDecisionLabel(d.decision)}
                          {/* Narrow-container relocation of the collapsed When
                              column \u2014 the REAL decision date. */}
                          <span className="mt-0.5 block whitespace-nowrap font-mono normal-case tracking-normal text-micro text-text-muted @2xl:hidden">
                            {formatDay(d.created_at)}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-small text-text-primary">
                          {/* D-17: the admin gate (`isAdminUser`) admits this row; discovery visibility
                              (`isDiscoveryVisible`, null viewer id) decides whether its name is printed. */}
                          {displayStrategyName(d.strategies, { visible: isDiscoveryVisible(d.strategies ?? {}, null) })}
                        </td>
                        <td
                          className="px-4 py-2 text-caption text-text-secondary max-w-[320px] truncate"
                          title={d.founder_note ?? undefined}
                        >
                          {d.founder_note || "\u2014"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
            </Card>
          )}
        </details>
      )}

      {/* Send Intro slide-out panel */}
      {sendIntroFor && (
        <SendIntroPanel
          allocatorId={allocatorId}
          candidate={sendIntroFor}
          alreadySent={sentStrategyIds.has(sendIntroFor.strategy_id)}
          onClose={() => setSendIntroFor(null)}
          onSuccess={(noEmail) => {
            setSendIntroFor(null);
            if (noEmail) {
              // D-17: the same name rule as the panel's own heading.
              const strategy = displayStrategyName(sendIntroFor.strategies, {
                visible: isDiscoveryVisible(sendIntroFor.strategies ?? {}, null),
              });
              const allocator =
                profile.display_name || profile.company || profile.email || "the allocator";
              setIntroNotices((prev) => [
                ...prev,
                `Intro for ${strategy} recorded. No email went out, so tell ${allocator} and the manager yourself.`,
              ]);
            }
            // An error that came in behind the panel is shown now; its Retry reloads.
            if (!errorRef.current) load();
          }}
        />
      )}

      {/* Preferences slide-out panel */}
      {showPreferencesPanel && (
        <PreferencesPanel
          allocatorId={allocatorId}
          preferences={preferences}
          onClose={() => setShowPreferencesPanel(false)}
          onSuccess={() => {
            setShowPreferencesPanel(false);
            load();
          }}
          onRecomputeRequested={handleRecompute}
          readOnly={readOnly}
        />
      )}

      {/* Keyboard shortcut help modal (opened by `?`) */}
      {showShortcutHelp && (
        <ShortcutHelpModal onClose={() => setShowShortcutHelp(false)} />
      )}
    </div>
  );
}
