"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useStrategySyncPoller } from "@/hooks/useStrategySyncPoller";
import { Button, ButtonLink } from "@/components/ui/Button";
import {
  FactsheetPreview,
  type FactsheetPreviewMetric,
} from "@/components/strategy/FactsheetPreview";
import { KeyPermissionBadge } from "@/components/connect/KeyPermissionBadge";
import {
  checkStrategyGate,
  isDailyReturnsSourced,
  isSeriesExaminedButRefused,
  STRATEGY_GATE_MIN_CSV_ROWS,
  type StrategyGateResult,
} from "@/lib/strategyGate";
import {
  formatKeyError,
  gateFailureToWizardError,
  MT5_HISTORY_NOT_SETTLED_COMPUTATION_ERROR,
  recogniseSeamErrorCode,
  type WizardErrorAction,
  type WizardErrorCode,
} from "@/lib/wizardErrors";
import { buildEnvelope } from "@/lib/envelope";
// 140.3-15 / TS-20 — the dependency-free leaf, imported directly. It is the ONE
// reader for this envelope's fields; a hand-rolled `failure.detail?.correlation_id`
// branch here is the drift class 140.3-01 closed.
import { seamCorrelationId, seamErrorCode } from "@/lib/seam-discriminator";
import { parseRetryAfterSeconds } from "@/lib/retry/retry-after";
import { isComputedAnalytics } from "@/lib/closed-sets";
import {
  gateAnnualized,
  isUnderOneYear,
  gatedValue,
  shortTrackNote,
  withheldReason,
  type FigureState,
} from "@/lib/figure-gate";
import {
  RECORD_SCALAR_ALIASES,
  recordFromScalars,
  type RecordScalarRow,
} from "@/lib/figure-record-scalars";
import { scrubSeamError } from "@/lib/seam-redaction";
import { WizardErrorEnvelope } from "../WizardErrorEnvelope";
import { trackForQuantsEventClient } from "@/lib/for-quants-analytics";
import { cn, formatDay } from "@/lib/utils";
import {
  CoverageTimeline,
  type CoverageTimelineRow,
} from "@/app/(dashboard)/allocations/components/CoverageTimeline";
import { unionOf, type CoverageSpan } from "@/lib/scenario-window";
import {
  getWizardCorrelationId,
  wizardFetch,
} from "@/lib/wizard/wizard-correlation";
import {
  partitionAttribution,
  attributionBasisFromConfig,
} from "@/lib/composite/compositeAttribution";
import { formatFixedSigned, signTone } from "@/lib/factsheet/display-sign";
import { TrustTierLabel } from "@/components/strategy/TrustTierLabel";
import { parseIsoDay, utcEpoch } from "@/lib/dateday";
import { drainById } from "@/lib/drain-by-id";
import { venueLabel } from "@/lib/display-labels";
import { buildFactsheetHref } from "@/lib/factsheet/origin";
import { isOptionsCashWalletBook, isOptionsCashWalletReason } from "@/lib/factsheet/headline-basis";
import type {
  SyncProgressResponse,
  MemberProgressStatus,
  StitchJobStatus,
} from "@/lib/sync-progress";

/**
 * SyncPreviewStep kicks off /api/keys/sync, polls strategy_analytics
 * for completion, runs `checkStrategyGate`, and renders a draft-variant
 * FactsheetPreview on success or the scripted wizardErrors copy on
 * failure. Only reads strategy_analytics — writes happen server-side.
 */

/**
 * How recent does a `complete` strategy_analytics row need to be for
 * the wizard to skip the /api/keys/sync kickoff on resume? The
 * analytics-service worker is already incremental (it uses
 * `api_keys.last_fetched_trade_timestamp` as the `since_ms` cursor —
 * see analytics-service/services/job_worker.py:_dispatch_sync_trades),
 * so a re-sync only fetches the delta. But the round-trip still costs
 * 30-60s of "Fetching trades..." UI latency for the user. Skipping the
 * kickoff when the row is fresh gets them straight to the factsheet.
 *
 * 5 minutes balances "don't show stale numbers on a long session
 * resume" against "don't re-fire a sync on every viewport remount."
 * QA report 2026-05-21 ISSUE-005.
 */
const SYNC_FRESHNESS_WINDOW_MS = 5 * 60 * 1000;

/**
 * Pure helper: derive the detected-markets set from a sample of trade
 * symbols. The Bybit + OKX ingest writes daily portfolio-level
 * aggregates under the synthetic symbol "PORTFOLIO"
 * (see analytics-service/services/exchange.py); those rows must NOT
 * surface as a "market" in the factsheet preview hint or the metadata
 * step. Pulled out of the polling callback so a regression test can pin
 * the filter without mocking the entire Supabase client.
 */
export function deriveDetectedMarkets(
  symbols: ReadonlyArray<string | null | undefined>,
  limit = 6,
): string[] {
  const set = new Set<string>();
  for (const raw of symbols) {
    const symbol = raw ?? "";
    if (symbol === "PORTFOLIO") continue;
    const base = symbol.split(/[-/]/)[0]?.toUpperCase();
    if (base) set.add(base);
  }
  return Array.from(set).slice(0, limit);
}

const SLOW_HINT_MS = 15_000;
const WARN_THRESHOLD_MS = 60_000;
// A composite stitch over multi-year, multi-key history is a data-heavy job that
// can legitimately run up to ~15 minutes (the WARN copy promises this). The
// "taking much longer than expected" retry affordance must therefore only appear
// AFTER that ceiling — firing it at 3 min would contradict the WARN message and
// alarm the user mid-normal-run. The poll loop itself has no time-based abort
// (it stops only on success / terminal failure / 3 consecutive network errors),
// so raising this shifts copy only, never the polling.
const RETRY_THRESHOLD_MS = 900_000;

/**
 * 2026-09-24 — how long a real sync-progress read that said a job is in flight
 * stays good evidence. The piggyback read runs on every poll tick (at most
 * 10 s apart, `POLL_BACKOFF_MS`), so a healthy channel refreshes it several
 * times inside this window, and a channel that goes dark loses it within a
 * minute. While the evidence is current, the wall-clock backstop does not fire:
 * a long, healthy chain (a Bybit run measured 4.7 min of sync_trades and
 * 9.7 min of derive) must keep showing progress, not a Retry.
 */
const IN_FLIGHT_EVIDENCE_TTL_MS = 60_000;

/**
 * 2026-09-24 — how long real sync-progress reads must keep saying NOTHING is in
 * flight, while the analytics status is still not computed, before the Retry
 * banner shows. The grace covers the gap between the last job finishing and the
 * status bridge writing `complete`, which the next poll tick then reads.
 */
const SETTLED_WITHOUT_COMPLETE_GRACE_MS = 60_000;

/**
 * Review-fix round 1 (HIGH-1 a) — the absolute ceiling on trusting "a job is in
 * flight". Past this much time with the analytics status unchanged, the banner
 * shows even while reads keep saying a job is in flight, with copy that says
 * only what is known: a sync is queued or running on our side, and it may be
 * stuck.
 *
 * WHY A CEILING AT ALL: in-flight evidence alone cannot tell a long chain from a
 * dead one. `reset_stalled_compute_jobs` puts a stuck `running` job back to
 * `pending` without counting it, so a job whose worker keeps dying reads as in
 * flight for ever, and without this bound the step would wait on it silently.
 *
 * WHY 60 MINUTES: the longest healthy chain measured on this screen took about
 * 16 minutes (the 2026-09-24 Bybit run). 60 minutes is almost four times that,
 * and four times the 15-minute backstop (`RETRY_THRESHOLD_MS`) that applies
 * when nothing is in flight. It changes copy only, never the polling.
 */
const IN_FLIGHT_TRUST_CEILING_MS = 3_600_000;

/**
 * Review-fix round 1 (LOW-7) — how long the mount's in-flight probe waits for
 * its sync-progress read. The probe only decides whether to SKIP a kickoff, and
 * any failure means "POST as before", so a read that hangs must not hold the
 * kickoff back. A healthy read answers well inside a second; 5 s leaves room
 * for a cold route without making a reload feel stuck.
 *
 * The timer is an `AbortController` plus `window.setTimeout`, not
 * `AbortSignal.timeout`, and it covers the body read too. Same behaviour, but a
 * test can drive it: jsdom's `AbortSignal.timeout` does not run on the fake
 * clock, which was measured when the first version of this used it.
 */
const MOUNT_PROBE_TIMEOUT_MS = 5_000;
// Round-2 review (LOW-5): the deadline covers BOTH probe reads, the strategies
// read (raced against it) and the sync-progress read (aborted by it).

/**
 * Status-poll backoff schedule. Each entry is the delay BEFORE the next
 * poll; the loop walks the ladder and then holds at the final step.
 * Capping at 10s keeps DB load and background-tab timer churn down on
 * slow first-of-day syncs (~45s) and the ~15-minute worst case, while the
 * first few ticks stay snappy so a fast sync still feels instant. The
 * elapsed-time UI thresholds are wall-clock, not poll-count, so backing
 * off the poll cadence does not shift the SLOW/WARN/RETRY copy.
 */
const POLL_BACKOFF_MS = [3000, 3000, 5000, 5000, 10_000] as const;

/**
 * Phase 140.3-10 / SEAMUX-03 — the kickoff codes this step RECOGNISES.
 *
 * `/api/keys/sync` now carries a machine code on every arm. Before this, every
 * non-2xx — a throttle, an absent draft, a malformed request, an unknowable
 * composite membership — collapsed onto `SYNC_FAILED`, whose sentence claims
 * *"We fetched your trades but the analytics computation did not complete"*.
 * For a 429 that is simply false: nothing was fetched and nothing ran.
 *
 * Hand-typed, and deliberately PARTIAL. `SYNC_FAILED` stays the fallback for
 * anything uncoded or unrecognised — the same reasoning that keeps the
 * substring cascade alive underneath `classifyKeyValidationError`'s `body.code`
 * read. A map that pretended to be total would turn an unfamiliar code into a
 * silent `undefined` error state.
 *
 * ⚠️ The two 400 arms (`MISSING_STRATEGY_ID`, `INVALID_STRATEGY_ID`) are
 * ABSENT ON PURPOSE, and their absence is a decision rather than an oversight.
 * Both fetch sites in this file post `{ strategy_id: strategyId }` where
 * `strategyId` is a required uuid prop, so neither arm is reachable from here
 * except through a bug in our own code. Giving them a wizard error state would
 * mean authoring a user-facing sentence for "our page sent a malformed
 * request" — copy this plan does not own (140.3-12 does) — and wiring a branch
 * no user can reach. They carry codes on the wire, which is what SEAMUX-03
 * asks for: a machine can discriminate them in a log or a funnel without
 * matching on prose.
 */
const KNOWN_KICKOFF_CODES: Readonly<Record<string, WizardErrorCode>> = {
  RATE_LIMITED: "RATE_LIMITED",
  GATE_DRAFT_GONE: "GATE_DRAFT_GONE",
  COMPOSITE_MEMBERSHIP_UNKNOWN: "COMPOSITE_MEMBERSHIP_UNKNOWN",
  // 140.3-12 — the two 400 arms 140.3-10 gave wire codes but deliberately left
  // without wizard copy, closing the residual it recorded for this plan.
  //
  // 140.3-10's reason for holding off was correct AT THE TIME: the nearest
  // member, `VALIDATION_FAILED`, asserted "The analytics service rejected the
  // shape of the request", which is FALSE for a rejection this app's own route
  // makes before the analytics service is ever called. Routing them there would
  // have turned a vague error into a specific lie — TRAP-3, authored to satisfy
  // an acceptance criterion. 140.3-12 owns that sentence and removed the
  // producer attribution from it, so the member now states only the fact both
  // producers share: a request was refused on its shape before any work ran.
  //
  // No new union member was minted for this. A second code meaning the same
  // thing is how a vocabulary starts lying (140.3-05's CIRCUIT_OPEN reasoning),
  // and the copy table's hand-typed size guard — `EXPECTED_TABLE_SIZE` in
  // `src/lib/wizardErrors.test.ts` — is therefore not touched by this. That
  // guard's literal is hand-typed ON PURPOSE (deriving it would re-create the
  // self-referential `expect(found.length).toBe(discovered.length)` shape both
  // seam pins forbid by name), so the pointer is the durable statement and the
  // number is not restated here (140.3-G2 / GC-4: this comment previously
  // recited a size it did not own, and the size had moved).
  MISSING_STRATEGY_ID: "VALIDATION_FAILED",
  INVALID_STRATEGY_ID: "VALIDATION_FAILED",
};

/**
 * How many CONSECUTIVE poll failures (Supabase `error`, a thrown
 * exception, or a network blip) before we stop spinning and surface a
 * recoverable SYNC_FAILED envelope. Without this the wizard hangs on
 * "Fetching trades..." forever when the read keeps failing (e.g. an RLS
 * regression denies the row, or a transient 503). One transient blip is
 * tolerated; three in a row is a real fault the user needs an exit from.
 */
const MAX_CONSECUTIVE_POLL_ERRORS = 3;

/**
 * 154-08 — is the `sync-progress` projection reporting work that has not
 * finished? Pure, and a partition of the EXISTING `StitchJobStatus` union
 * (`@/lib/sync-progress`, whose domain is the table-wide `compute_jobs.status`
 * CHECK from migration `20260411144407`) — no new vocabulary, no threshold.
 *
 * The FINISHED members are the two that mean "this job will do no further work":
 * `done` and `failed_final`. Everything else is still moving —
 * `done_pending_children` most of all, since it names a job whose successors are
 * exactly the `derive_broker_dailies` / `compute_analytics_from_csv` steps that
 * write the series (upsert first, then delete only the days the payload no
 * longer carries, since C3 fix H), and `failed_retry` is the queue retrying
 * (progress, not a stall — the same reading `isAutoRetrying` already takes).
 *
 * `null` is NOT in flight: after 167.2 KCS-20 it means
 * no factsheet-chain job is visible for this strategy (the route's selection
 * ignores recurring cron kinds).
 * A wizard strategy's only jobs are chain kinds, so for it this still reads as
 * nothing enqueued yet.
 */
const FINISHED_JOB_STATUSES: readonly StitchJobStatus[] = [
  "done",
  "failed_final",
];

function isJobInFlight(jobStatus: StitchJobStatus | null): boolean {
  return jobStatus !== null && !FINISHED_JOB_STATUSES.includes(jobStatus);
}

/**
 * 156-PRE / TWIN-1b — POSITIVE evidence that every job this strategy enqueued
 * has stopped working. It is deliberately NOT `!isJobInFlight(...)`: the two
 * differ on exactly one member, `null`, and that member is the whole reason
 * this predicate exists rather than a negation at the call site.
 *
 * `null` means no factsheet-chain job is visible (167.2 KCS-20; for a wizard
 * strategy, whose only jobs are chain kinds, that still reads as nothing
 * enqueued yet) — which the
 * client reads not only when nothing was ever enqueued but also on every tick
 * before the cosmetic sync-progress piggyback has answered (it is issued
 * fire-and-forget from `onStatus`, so the FIRST terminal poll almost always
 * runs with `syncProgress` still null), and whenever that route is degraded,
 * 429-ing or dead. Absence of the datum is therefore not evidence that work
 * finished — the same reading this file already takes at the poller's
 * absent-row arm ("ABSENCE IS NOT A VALUE") and at the SF-3 degrade guard ("a
 * couldn't-read blip is not evidence of not stalled").
 *
 * So this answers TRUE only on a status that was actually read back and
 * actually means finished. A caller that must not act without evidence gets to
 * ask for evidence; `isJobInFlight` still answers the render's different
 * question (may we CLAIM a recomputation is happening?), where the safe
 * default is the opposite one.
 */
function jobsHaveFinished(jobStatus: StitchJobStatus | null): boolean {
  return jobStatus !== null && FINISHED_JOB_STATUSES.includes(jobStatus);
}

/**
 * A single composite member key, ordered by `seq`. Sourced from
 * `strategy_keys` (owner-RLS) with the `api_keys(exchange, label)` embed
 * (null-safe — the embed can be absent if the join is unavailable).
 */
export interface CompositeMemberKeyRow {
  apiKeyId: string;
  windowStart: string;
  windowEnd: string | null;
  seq: number;
  exchange: string | null;
  label: string | null;
}

/**
 * Additive composite preview payload. Populated ONLY on the composite branch
 * (membership probe count > 0). The stitched result already lives in one
 * `strategy_analytics` row + `csv_daily_returns` — this is a READ, never a
 * re-stitch. Plan 89-04 layers the attribution table / gantt / warnings on top
 * of these fields; `rawDenominatorConfig` is mapped to the attribution basis
 * there (via `attributionBasisFromConfig`).
 */
export interface CompositePreviewData {
  members: CompositeMemberKeyRow[];
  perKey: {
    seq: number;
    first_day: string | null;
    last_day: string | null;
    n_days: number;
  }[];
  gapSpans: { start: string; end: string }[]; // inclusive both ends — render verbatim
  gapDayCount: number;
  mtmGatedReason: string | null;
  benchmarkUnavailable: boolean;
  benchmarkNote: string | null;
  // HARD-05 (Phase 93): composite members EXCLUDED from the stitch (a ccxt venue
  // not yet reconstructed) — a closed { seq, venue } shape (the server `reason`
  // enum is server-only vocabulary, dropped on parse). Empty => nothing renders.
  degradedMembers: { seq: number; venue: string }[];
  series: { date: string; daily_return: number }[]; // full stitched series
  rawDenominatorConfig: unknown;
  /**
   * Server-computed composite cumulative return (raw, from
   * `strategy_analytics.cumulative_return`). Used by the reconciliation caption
   * to epsilon-verify that the per-key attribution reconstitutes it — a count
   * match (`Σ member days == series.length`) is not a value identity (R2-4).
   */
  cumulativeReturn: number | null;
}

export interface SyncPreviewSnapshot {
  tradeCount: number;
  /**
   * `csv_daily_returns` row count. Non-zero for ledger-backed exchanges
   * (Deribit) and CSV uploads, whose returns never populate `trades` (P72).
   */
  csvRowCount: number;
  earliestTradeAt: string | null;
  latestTradeAt: string | null;
  detectedMarkets: string[];
  exchange: string | null;
  metrics: FactsheetPreviewMetric[];
  sparkline: number[] | null;
  computedAt: string | null;
  /**
   * Phase 194.1 plan 08 (B6, 2026-11-08; 194 D-15): the ONE muted panel note for the draft's
   * annualised tiles - the withheld reason when they print a dash, the short-track qualifier
   * when they print their stored value, null on a full or unknown record. It travels on the
   * snapshot so SubmitStep's DRAFT summary, which reuses `metrics`, shows the same verdict
   * the sync preview did (one verdict per draft, not two).
   */
  figureNote?: string | null;
  /**
   * Additive composite payload — present only on the composite branch. The
   * single-key snapshot shape and the MetadataStep/SubmitStep consumers of
   * detectedMarkets/exchange/tradeCount/sparkline are unaffected (SC-4).
   */
  composite?: CompositePreviewData;
}

export interface SyncPreviewStepProps {
  strategyId: string;
  apiKeyId: string | null;
  wizardSessionId: string;
  onComplete: (snapshot: SyncPreviewSnapshot) => void;
  onTryAnotherKey: () => void;
  /**
   * WIZ-03 (non-destructive composite review). Composite "Review your keys"
   * navigates back to `connect_key` WITHOUT deleting the draft or minting a
   * fresh session. When absent, the composite buttons fall back to
   * `onTryAnotherKey` so a missing wiring degrades rather than dead-clicking —
   * and since 161-04 that fallback is SAFE: `onTryAnotherKey` is itself a pure
   * step transition now, so the degraded path destroys nothing either.
   * (This sentence previously read "the destructive `onTryAnotherKey` path is
   * single-key only". That became false when 161-04 landed; 188369db's message
   * claimed the stale comments were "corrected in both files" but `git show
   * --stat` shows it opened only WizardClient.tsx and its test. Corrected here.)
   */
  onReviewKeys?: () => void;
  /**
   * WIZ-05 (cached crawl snapshot). The completed snapshot WizardClient already
   * holds (`syncSnapshot`). When present, the mount effect renders it directly
   * and short-circuits BEFORE any strategy_analytics read or /api/keys/sync
   * kickoff — returning to this step after a back-nav never re-crawls/re-stitches.
   */
  cachedSnapshot?: SyncPreviewSnapshot | null;
}

type Phase =
  | "kicking_off"
  | "waiting_for_complete"
  | "gate_failed"
  | "passed";

export function formatMetric(value: number | null, suffix = ""): string {
  if (suffix === "%") return formatFixedSigned(value, { dp: 1, scale: 100, suffix: "%" });
  return formatFixedSigned(value, { dp: 2 });
}

export function formatCagr(value: number | null): string {
  return formatFixedSigned(value, { dp: 1, scale: 100, suffix: "%", plus: true });
}

/**
 * Phase 194.1 plan 08 (B6, 2026-11-08; 194 D-04 as superseded by D-15): the draft's verdict
 * on its TOTAL record, shared by both preview arms so they cannot drift. `state` gates the
 * CAGR / Sharpe / Sortino / Volatility tiles through `gatedValue`; `note` is the one panel
 * note (withheld reason, short-track qualifier, or null). The asset class is passed through
 * as read - `annualizationPeriods` owns the crypto / non-crypto basis and nothing here
 * defaults a missing class to crypto.
 */
function draftFigureVerdict(
  row: RecordScalarRow | null | undefined,
  assetClass: string | null | undefined,
): { state: FigureState; note: string | null; noYearlyRate: boolean } {
  const record = recordFromScalars(row, assetClass);
  const state = gateAnnualized(record);
  // Under one year the preview leaves out the CAGR, as the factsheet does.
  const noYearlyRate = isUnderOneYear(record);
  if (state === "withheld") return { state, note: withheldReason("record", record), noYearlyRate };
  if (state === "short" && record.spanDays != null) {
    return { state, note: shortTrackNote("record", record.spanDays, noYearlyRate), noYearlyRate };
  }
  return { state, note: null, noYearlyRate };
}

/**
 * Human name for a composite member row: the nickname when present, else the
 * `Key {seq} · {venue display name}` fallback (mirrors the multi-key summary chip). Pure
 * — shared by the coverage gantt and the attribution table so both label a
 * member identically.
 */
function memberDisplayName(
  seq: number,
  label: string | null,
  exchange: string | null,
): string {
  return label ?? `Key ${seq} · ${venueLabel(exchange)}`;
}

/**
 * Signed percentage contribution string (`+X.X%` / `−X.X%`, unsigned `0.0%` when it
 * rounds to zero), or an em dash for
 * a no-data member (`null` contribution — never a fabricated 0%). Uses the
 * U+2212 MINUS SIGN for negatives, matching the tabular financial convention.
 */
export function formatContribution(value: number | null): string {
  return formatFixedSigned(value, { dp: 1, scale: 100, suffix: "%", plus: true, minus: "−" });
}

/**
 * Tone class for a member's attribution cell. Exported so the rule is testable
 * without rendering the whole composite table.
 */
export function contributionToneClass(value: number | null): string {
  if (value === null) return "text-text-muted";
  const tone = signTone(value, 1, 100);
  return tone === "positive" ? "text-positive" : tone === "negative" ? "text-negative" : "text-text-primary";
}

/**
 * Inclusive-both-ends day count of a server `gap_span` — the count the warnings
 * list shows next to the range. Derived via parseIsoDay/utcEpoch (NOT
 * `new Date(iso)`, which reintroduces the UTC/local off-by-one dateday.ts
 * exists to kill). Returns 0 for a malformed bound so a bad span degrades
 * quietly rather than rendering NaN.
 */
function inclusiveGapDays(start: string, end: string): number {
  const s = parseIsoDay(start);
  const e = parseIsoDay(end);
  if (!s || !e) return 0;
  return Math.round((utcEpoch(e) - utcEpoch(s)) / 86_400_000) + 1;
}

/**
 * Convert a declared HALF-OPEN `[start, end)` window's EXCLUSIVE `end` into the
 * INCLUSIVE last calendar day WITH data (`end − 1 day`) for the coverage gantt,
 * whose `CoverageSpan.last` is documented as "last calendar day with data"
 * (R2-3). Passing the half-open `window_end` straight through draws member N's
 * bar THROUGH member N+1's first owned day, so adjacent disjoint windows appear
 * to overlap. UTC-epoch math + UTC accessors keep this timezone-stable and
 * lexicographically ordered (dateday.ts discipline — no local-Date drift). A
 * malformed bound degrades to pass-through rather than rendering garbage.
 */
function halfOpenEndToInclusiveLast(halfOpenEnd: string): string {
  const parsed = parseIsoDay(halfOpenEnd);
  if (!parsed) return halfOpenEnd;
  const prev = new Date(utcEpoch(parsed) - 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${prev.getUTCFullYear()}-${pad(prev.getUTCMonth() + 1)}-${pad(
    prev.getUTCDate(),
  )}`;
}

/**
 * PROG-02 — the LOCKED live per-key status label set (95-04 decision 3). These
 * are the exact user-facing strings; the map doubles as an exhaustiveness check
 * over `MemberProgressStatus`.
 */
const MEMBER_STATUS_LABEL: Record<MemberProgressStatus, string> = {
  waiting: "Waiting",
  in_process: "In process",
  successful: "Successful",
  degraded: "Degraded",
};

/**
 * Per-status chip color. Successful → positive; Degraded → the canonical amber
 * warning token (#B45309, AA at caption size — DESIGN.md Color); In process →
 * accent (paired with a pulsing dot matching the card's existing dot idiom);
 * Waiting → muted. Degraded is amber (RECOVERABLE), never negative red.
 */
const MEMBER_STATUS_CHIP_CLASS: Record<MemberProgressStatus, string> = {
  waiting: "text-text-muted",
  in_process: "text-accent",
  successful: "text-positive",
  degraded: "text-warning",
};

/**
 * OWN-04 — the route from the wizard preview to the real factsheet.
 *
 * ONE component, rendered at BOTH terminal-success sites (single-key and
 * composite). Extracted rather than pasted twice specifically so the copy and
 * the `rel`/`target` pair cannot drift between the two branches — the drift
 * class 148-UI-SPEC:118 forbids.
 *
 * ⚠️ It renders inside the success branches ONLY. There is deliberately NO
 * disabled or greyed variant for `kicking_off` / `waiting_for_complete` /
 * `gate_failed`: those branches do not render `FactsheetPreview` either, so
 * absence is structural, not a spinner-gated disable (standing UAT direction).
 *
 * ⚠️ Safe to ship because OWN-02's owner lane landed FIRST (phase 148 wave 2):
 * `/factsheet/{id}/v2` now serves the uploading account its own unpublished
 * draft, so this link cannot dead-end on `notFound()` for the founder who just
 * created the strategy. Reordering these two would reintroduce that dead end.
 *
 * Style note (Rule 7 — one pattern, not a blend): the two other in-wizard
 * `target="_blank"` links diverge from this treatment — the "Review our
 * security posture" footer link in `WizardChrome` uses `hover:underline`, and
 * the per-exchange "setup guide" link in `ConnectKeyStep` uses `rel="noopener"`
 * without `noreferrer`. The approved 148-UI-SPEC wins on both counts: a
 * PERSISTENT underline (WCAG 1.4.1, the DESIGN.md 2026-06-28 decision) and the
 * full `noopener noreferrer`. Both divergences are logged in TODOS.md as
 * DEF-148-B for a separate cleanup sweep; they are deliberately not touched here.
 */
function ViewFullFactsheetLink({ strategyId }: { strategyId: string }) {
  return (
    <div className="mt-3">
      <Link
        href={buildFactsheetHref(strategyId, { key: "strategies" })}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="wizard-view-full-factsheet"
        className="text-small font-medium text-accent underline underline-offset-4 transition-colors duration-150 ease-out hover:text-accent-hover"
      >
        View full factsheet →<span className="sr-only"> (opens in new tab)</span>
      </Link>
      <p className="mt-1 text-caption text-text-muted">
        Visible only to you until the strategy is published.
      </p>
    </div>
  );
}

export function SyncPreviewStep({
  strategyId,
  apiKeyId,
  wizardSessionId,
  onComplete,
  onTryAnotherKey,
  onReviewKeys,
  cachedSnapshot,
}: SyncPreviewStepProps) {
  const [phase, setPhase] = useState<Phase>("kicking_off");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [errorCode, setErrorCode] = useState<WizardErrorCode | null>(null);
  // 140.3-10 / SEAMUX-06 — the wait the kickoff ADVERTISED, in seconds, or null
  // when it advertised none. Never defaulted, never fabricated: the envelope
  // renders a countdown only when a real upstream stated one (140.3-09's
  // additive-optional slot).
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(
    null,
  );
  // 140.3-10 / B-22 — bumping this re-runs the kickoff effect, which is what
  // gives a recoverable error state a REAL retry rather than a control that
  // renders and does nothing.
  const [kickoffNonce, setKickoffNonce] = useState(0);
  const [gateResult, setGateResult] = useState<StrategyGateResult | null>(null);
  const [snapshot, setSnapshot] = useState<SyncPreviewSnapshot | null>(null);
  const [computationStatus, setComputationStatus] = useState<string | null>(null);
  // PROG-02/03 — the last GET /api/strategies/[id]/sync-progress projection.
  // COSMETIC: piggybacked on the poll tick, fail-open (never blocks the
  // authoritative strategy_analytics poll).
  //
  // ⚠️ "Composite-only; null on single-key" USED TO BE THE REST OF THIS LINE and
  // has not been true since 154-08/TWIN-5 deleted the `if (isComposite)` around
  // the piggyback fetch: single-key strategies report `jobStatus` too (154-04
  // widened the route to the latest job of ANY kind). Left stale, it reads as a
  // licence to treat a null on the single-key arm as "expected" rather than as
  // the not-yet-answered / degraded reading `jobsHaveFinished` turns on.
  const [syncProgress, setSyncProgress] = useState<SyncProgressResponse | null>(
    null,
  );
  // 156-PRE — the SAME projection, for the readers that cannot use the state.
  // The RENDER reads `syncProgress` (it must, or it would not re-render); the
  // async poll closures read this ref, because a value captured before a commit
  // is stale by construction there. Both are written together at the one site
  // that owns the decision (the piggyback handler), so they cannot diverge.
  const syncProgressRef = useRef<SyncProgressResponse | null>(null);
  // PROG-03 — retry CTA in-flight guard (disables the button, prevents a
  // double re-enqueue). Server-side idempotency is the real defense.
  const [retrying, setRetrying] = useState(false);
  // SF-1 backstop — TRUE once the poll has sat in `waiting_for_complete` with an
  // UNCHANGED computation_status for the full RETRY_THRESHOLD_MS patience. This
  // exit affordance is INDEPENDENT of the cosmetic `syncProgress.stalled`
  // channel, so a genuinely stalled job never becomes an indefinite hang even
  // when the sync-progress route is dead (degrades to IDLE / sustained 429).
  const [stallBackstop, setStallBackstop] = useState(false);
  // Review-fix round 1 (HIGH-1 a) — reads still say a job is in flight, but the
  // analytics status has not moved for `IN_FLIGHT_TRUST_CEILING_MS`.
  const [inFlightTrustExpired, setInFlightTrustExpired] = useState(false);
  // Review-fix round 1 (HIGH-2) — the last banner Retry was answered
  // WIZARD_DUPLICATE: the server refused a new sync because one is running.
  const [retryFoundRunningSync, setRetryFoundRunningSync] = useState(false);
  // 154-08 / M4 — the kickoff answered 2xx and said, in its own body, that
  // NOTHING was enqueued (`queued: false`). Until this the arm read exactly one
  // field (`composite`) and entered `waiting_for_complete` regardless, so a
  // route telling us plainly that no job exists was rendered as work in flight —
  // a claim that can never become true, because no analytics row will ever be
  // written for a job nobody queued. Carries the SAME exit as a stall: the
  // existing amber banner + its idempotent Retry. No new state, no new copy.
  const [kickoffEnqueuedNothing, setKickoffEnqueuedNothing] = useState(false);
  // 154-08 / TWIN-1 — the empty-series repoll is ACTIVE (either arm). A terminal
  // status over a series that measures zero is not taken as a verdict, so the
  // arm repolls. It was written for the `csv_daily_returns` delete→re-upsert
  // window; since C3 fix H the writers upsert first and delete only the days
  // the payload no longer carries, so a re-derive never empties a day it also
  // writes, and the repoll stays as a fail-safe wait; this flag is how
  // the RENDER learns that the wait it is showing is a re-derive rather than a
  // first crawl, and it is why the in-flight claim below stops being rendered
  // while it is up (that sentence is false once the status is terminal).
  const [seriesRecomputing, setSeriesRecomputing] = useState(false);
  // `_computationError` is prefixed because nothing READS it — measured, not
  // assumed: the only other mentions in this file are the setter at the poller's
  // `onStatus` and the envelope note below. In particular `checkStrategyGate` is
  // passed `computationError: nextError`, the poller callback's ARGUMENT, so the
  // gate does not read this state either (the envelope comment used to claim it
  // did; that claim is deleted there).
  // ⚠️ The setter is still called, so the only remaining effect of this state is
  // a RE-RENDER on the ticks where the error TEXT changes but the status does
  // not — every other tick already re-renders via `setComputationStatus`, which
  // IS read. Nothing has been shown to depend on that extra render, so this is
  // a candidate for deletion, not a documented requirement; deleting it is a
  // behaviour change (one fewer render) and wants its own change with the
  // wizard tests, not a drive-by. The underscore is what `no-unused-vars` asks
  // for on a deliberately-unread destructured slot until then.
  const [_computationError, setComputationError] = useState<string | null>(null);
  // Composite discriminator (Finding-H / Pitfall 1): threaded from SERVER TRUTH
  // — the `/api/keys/sync` kickoff response's `composite` field (true ONLY when
  // the route took the `stitch_composite` branch). NEVER from a client
  // `strategy_keys` count re-read: that probe falls OPEN on a transient error
  // or a null-without-error count, silently routing an already-stitched
  // composite through the single-key arm (false INSUFFICIENT_TRADES / a
  // degraded first-member factsheet). The route fails CLOSED (503) on an
  // unknowable membership, so `!res.ok` → SYNC_FAILED covers that end to end.
  // Init false so a single-key run never re-renders and the poll effect never
  // restarts on the single-key path (SC-4 neutrality).
  const [isComposite, setIsComposite] = useState(false);
  // UX-02: the wizard session correlation id — the SAME id wizardFetch sends on
  // every sync request, so a copied envelope id matches server logs.
  const [correlationId] = useState<string>(() => getWizardCorrelationId());
  /**
   * 140.3-15 / TS-20 — the UPSTREAM correlation id, when the failure carried
   * one. `/api/keys/sync` does `if (!result.ok) return result.response`, so
   * `process-key-client`'s envelope — including the id the ANALYTICS SERVICE
   * logged — reaches this component verbatim. `correlationId` above is minted
   * in the browser and memoized per PAGE LOAD, so on a seam failure it is the
   * weaker of the two for support to search on.
   *
   * PER-FAILURE state. Only the kickoff arm has a body to read it from; every
   * other error path in this component sets a code with no upstream id, and the
   * retry handler clears it, so a stale id can never outlive the failure it
   * belongs to.
   */
  const [upstreamCorrelationId, setUpstreamCorrelationId] = useState<
    string | null
  >(null);
  /**
   * 164.6.5-07 / D-14 — the id of THIS attempt, captured off whichever
   * wizardFetch call is in flight (the kickoff or the stall retry — task 1's
   * `onCorrelationId`). Preferred over the page-load id below (the upstream
   * id still wins when the wire carried one), same shape as `SubmitStep` and
   * `ConnectKeyStep`.
   *
   * PER-FAILURE, same reset discipline as `upstreamCorrelationId` beside it:
   * cleared on every fresh attempt from either arm.
   */
  const [requestCorrelationId, setRequestCorrelationId] = useState<
    string | null
  >(null);
  // useRef initializer must be a non-impure value for React Compiler's
  // purity rule. Real start time is set in the mount effect.
  const startedAtRef = useRef<number>(0);
  const mountedRef = useRef(true);
  // SF-1 backstop — wall-clock of the LAST observed computation_status change.
  // A status that has not advanced for RETRY_THRESHOLD_MS means the job is stuck
  // (or legitimately slow — the retry is an idempotent no-op either way). A real
  // re-stitch (RT-1: a member-set change resets analytics to pending) CHANGES
  // the status and so RESETS this clock, correctly delaying the backstop.
  const statusChangedAtRef = useRef<number>(0);
  // 2026-09-24 — the server's own in-flight evidence, from real (non-degraded)
  // sync-progress reads. `lastInFlightReadAtRef` is when a read last said a job
  // is in flight; `notInFlightSinceRef` is when reads started saying nothing is
  // (null while one is). A degraded read or no answer moves neither: absence of
  // the datum is not evidence either way.
  const lastInFlightReadAtRef = useRef<number>(Number.NEGATIVE_INFINITY);
  const notInFlightSinceRef = useRef<number | null>(null);
  // Mirrors of the two refs for the render, refreshed on the 1 s tick.
  const [serverSaysInFlight, setServerSaysInFlight] = useState(false);
  const [settledPastGrace, setSettledPastGrace] = useState(false);
  // Review-fix round 1 — forget the previous attempt's in-flight evidence. The
  // REF half runs at the start of every kickoff (the effect below) and by the
  // envelope Retry. The STATE half (`settledPastGrace`) is split off because
  // react-hooks/set-state-in-effect forbids setting it from that effect: it is
  // adjusted during render on the same input tuple the kickoff effect depends
  // on (`strategyId`, `cachedSnapshot`, `kickoffNonce`), compared element-wise
  // with Object.is exactly as the effect's dependency array does. The initial
  // tuple equals the mount's, so mount does not reset (the state starts false).
  const resetInFlightRefs = useCallback(() => {
    lastInFlightReadAtRef.current = Number.NEGATIVE_INFINITY;
    notInFlightSinceRef.current = null;
  }, []);
  const [prevKickoffInputs, setPrevKickoffInputs] = useState([
    strategyId,
    cachedSnapshot,
    kickoffNonce,
  ] as const);
  if (
    !Object.is(prevKickoffInputs[0], strategyId) ||
    !Object.is(prevKickoffInputs[1], cachedSnapshot) ||
    !Object.is(prevKickoffInputs[2], kickoffNonce)
  ) {
    setPrevKickoffInputs([strategyId, cachedSnapshot, kickoffNonce] as const);
    setSettledPastGrace(false);
  }

  useEffect(() => {
    mountedRef.current = true;
    startedAtRef.current = Date.now();
    resetInFlightRefs();
    /**
     * Round-2 review (reviewer #2, LOW-5) — what the server already holds for
     * this strategy, asked on a first mount before any kickoff POST:
     *   - "in_flight": a real read says a chain job is in flight, or a chain
     *     row exists and a non-factsheet job still holds `computing`
     *     (`otherJobInFlight`, the SQL status bridge's view);
     *   - "settled": a chain row EXISTS but nothing is in flight (done, or
     *     failed, with or without a factsheet). A reload must not start a sync
     *     here either: the wait's own gates (the status poll, the settled
     *     grace and its Retry) decide, and the Retry is the user's choice;
     *   - "none": no chain row yet, the one state a mount may POST in.
     * Only a PROVEN single-key strategy is probed (`strategies.api_key_id` is
     * set, the rule `/api/keys/sync` routes on); a composite's arm comes from
     * the kickoff itself, so it answers "none" and POSTs, and its stitch enqueue
     * dedups. A read that fails, times out (`MOUNT_PROBE_TIMEOUT_MS`, on both
     * reads) or answers unreadably cannot tell, so it answers "none" and is
     * LOGGED; the server's chain-in-flight guard then refuses a duplicate.
     */
    const probeExistingChain = async (
      supabase: ReturnType<typeof createClient>,
    ): Promise<"in_flight" | "settled" | "none"> => {
      const probeAbort = new AbortController();
      const probeTimer = window.setTimeout(
        () => probeAbort.abort(),
        MOUNT_PROBE_TIMEOUT_MS,
      );
      // The strategies read cannot take the signal through every client the
      // step runs with, so it RACES the same deadline instead.
      const probeDeadline = new Promise<never>((_resolve, reject) => {
        probeAbort.signal.addEventListener("abort", () =>
          reject(new Error("in-flight probe timed out")),
        );
      });
      try {
        const { data: strategyRow, error: strategyErr } = await Promise.race([
          supabase
            .from("strategies")
            .select("api_key_id")
            .eq("id", strategyId)
            .maybeSingle(),
          probeDeadline,
        ]);
        if (strategyErr) {
          console.warn(
            "[wizard:SyncPreviewStep] in-flight probe could not read the strategy; kicking off as before:",
            scrubSeamError(strategyErr),
          );
          return "none";
        }
        const linkedKey = (strategyRow as { api_key_id?: unknown } | null)
          ?.api_key_id;
        if (typeof linkedKey !== "string" || linkedKey === "") {
          return "none";
        }
        const progressRes = await wizardFetch(
          `/api/strategies/${strategyId}/sync-progress`,
          { signal: probeAbort.signal },
        );
        if (!progressRes.ok) {
          console.warn(
            `[wizard:SyncPreviewStep] in-flight probe got HTTP ${progressRes.status} from sync-progress; kicking off as before`,
          );
          return "none";
        }
        const progress = (await progressRes
          .json()
          .catch(() => null)) as SyncProgressResponse | null;
        if (!progress) {
          console.warn(
            "[wizard:SyncPreviewStep] in-flight probe could not parse the sync-progress body; kicking off as before",
          );
          return "none";
        }
        if (progress.degraded === true) {
          console.warn(
            "[wizard:SyncPreviewStep] in-flight probe read a degraded sync-progress answer; kicking off as before",
          );
          return "none";
        }
        const jobStatus = progress.jobStatus ?? null;
        if (jobStatus === null) return "none";
        const readAt = Date.now();
        if (isJobInFlight(jobStatus) || progress.otherJobInFlight === true) {
          lastInFlightReadAtRef.current = readAt;
          notInFlightSinceRef.current = null;
          return "in_flight";
        }
        notInFlightSinceRef.current = readAt;
        return "settled";
      } catch (probeErr) {
        console.warn(
          "[wizard:SyncPreviewStep] in-flight probe failed; kicking off as before:",
          scrubSeamError(probeErr),
        );
        return "none";
      } finally {
        window.clearTimeout(probeTimer);
      }
    };
    (async () => {
      try {
        // WIZ-05 (cached crawl snapshot) — FIRST, before any DB probe or
        // kickoff POST. WizardClient renders SyncPreviewStep only while
        // step === "sync_preview", so a back-nav unmounts then remounts this
        // effect. When WizardClient still holds the completed snapshot
        // (`syncSnapshot`, threaded as cachedSnapshot), render it directly and
        // return: no strategy_analytics read, no /api/keys/sync POST, no poll
        // (phase "passed" never enters the poll effect) — regardless of the
        // freshness window. Mirrors the freshness-skip idiom below but keys off
        // the client-held snapshot instead of a DB freshness probe.
        if (cachedSnapshot) {
          setSnapshot(cachedSnapshot);
          if (cachedSnapshot.composite) setIsComposite(true);
          setPhase("passed");
          return;
        }
        // QA report 2026-05-21 ISSUE-005 — skip the /api/keys/sync
        // round-trip on resume when the analytics row is both COMPLETE
        // and fresh (within SYNC_FRESHNESS_WINDOW_MS). The worker is
        // already incremental via api_keys.last_fetched_trade_timestamp,
        // so a re-sync only fetches the delta — but the user still
        // sees ~30-60s of "Fetching trades..." while the round-trip
        // unwinds. Skipping when fresh gets them straight to the
        // factsheet polling tick, which then materializes the snapshot
        // on the first poll. Stale rows still kick off as before so
        // a long-paused session doesn't show outdated metrics.
        const supabase = createClient();
        // NOTE: composite-ness is NOT probed client-side here (the removed
        // fail-open `strategy_keys` count read). It is threaded from the
        // kickoff response below. On the freshness-skip resume path the row is
        // already complete+fresh; that path stays byte-neutral for single-key,
        // and a broken composite is still caught by the shared failed-gate
        // fail-safe in the poll effect.
        // ⚠️ 140.4-12 / SEAMRIM-11 (C-3) — `error` IS BOUND, AND A READ FAILURE
        // IS NOT THE SAME FACT AS AN ABSENT ROW.
        //
        // supabase-js resolves a failed read AS A VALUE, so before this an RLS
        // denial or a statement timeout arrived here as `{ data: null }` —
        // byte-identical to the ordinary first-time draft that simply has no
        // analytics row yet. `.maybeSingle()` answers genuine no-rows with
        // `{ data: null, error: null }`, so the two ARE distinguishable; they
        // just were not being distinguished. This was the last unchecked read
        // in this file: `140.4-02` converted the seven-member `Promise.all`
        // ~530 lines below and never reached this one.
        //
        // WHY THIS LOGS AND FALLS THROUGH RATHER THAN THROWING, unlike the
        // marker read a few lines down. That one decides COMPOSITE vs
        // SINGLE-KEY routing, so it fails CLOSED. This one decides only whether
        // to SKIP a round-trip: on a failed read `data` is null, so the
        // derivations below already resolve to "not complete, not fresh" and
        // the effect falls through to the kickoff POST — exactly what a cold
        // start does. Throwing would end the wizard on a transient blip in an
        // optimisation, which is the over-refusal `140.4-01` carved PGRST116
        // out to avoid, on a path where the fail-open direction cannot occur (a
        // failed read can never produce `isComplete === true`).
        //
        // So the defect closed here is SILENCE, not a wrong branch: the failure
        // is now recorded and is distinguishable from an absence. Both
        // polarities are pinned in `SyncPreviewStep.render.test.tsx` — a
        // failure logs exactly once and still kicks off, an absence logs
        // nothing.
        const { data: existing, error: existingErr } = await supabase
          .from("strategy_analytics")
          .select("computation_status, computed_at")
          .eq("strategy_id", strategyId)
          .maybeSingle();
        if (existingErr) {
          console.error(
            "[wizard:SyncPreviewStep] resume freshness probe read failed — " +
              "treating this resume as a COLD START, not as an absent " +
              "analytics row:",
            // 140.4-16 / WR-04 — `.message` is THE BANNED SHAPE, not a
            // mitigation of it: `keys/sync/route.ts` says so in those words
            // three files away, in this same phase, in the SEAMRIM-06 comment
            // on its `catch (sessionErr)` arm. A PostgREST error's
            // `message` is where postgrest inlines what it was handed. This is
            // a browser console rather than a Vercel log, so the blast radius
            // is the user's own session — which is a reason it was missed, not
            // a reason to keep it. `seam-redaction` is dependency-free and
            // client-safe (zero imports).
            scrubSeamError(existingErr),
          );
        }
        const computedAtMs = existing?.computed_at
          ? Date.parse(existing.computed_at)
          : null;
        const isComplete = isComputedAnalytics(existing?.computation_status);
        const isFresh =
          isComplete &&
          computedAtMs !== null &&
          Number.isFinite(computedAtMs) &&
          Date.now() - computedAtMs < SYNC_FRESHNESS_WINDOW_MS;
        if (isComplete) {
          // The kickoff POST is (potentially) SKIPPED on a resume, so there is
          // no server `composite` field to thread. Determine composite-ness
          // DETERMINISTICALLY from the marker the stitch worker persists
          // (`data_quality_flags.composite`) via a SEPARATE lightweight read —
          // we do NOT re-derive/re-enqueue a fresh composite, and we do NOT
          // touch the frozen `computation_status, computed_at` read above.
          //
          // WIZ-05 durability (resolved decision 1): this read now runs for ANY
          // complete row (fresh OR stale), not only fresh ones, so a COMPLETE
          // composite short-circuits the kickoff regardless of the 5-minute
          // window — a finished stitch never needs re-running merely to display
          // (the hard-reload case). Cost on the complete-and-stale SINGLE-KEY
          // resume is one extra lightweight marker read before the unchanged
          // re-sync POST.
          const { data: dqRow, error: dqErr } = await supabase
            .from("strategy_analytics")
            .select("data_quality_flags")
            .eq("strategy_id", strategyId)
            .maybeSingle();
          if (!mountedRef.current) return;
          const dqFlags = (dqRow?.data_quality_flags ?? {}) as {
            composite?: unknown;
          };
          if (dqFlags.composite === true) {
            // COMPLETE composite (fresh OR stale) → skip the kickoff; the
            // existing poll materializes the snapshot from the persisted rows.
            setIsComposite(true);
            setPhase("waiting_for_complete");
            return;
          }
          if (isFresh) {
            // FRESH resume, non-composite (or unreadable marker). The fresh-skip
            // path has NO kickoff-POST fallback, so it fails CLOSED to
            // SYNC_FAILED when the marker row can't be read (error or missing
            // row) rather than silently routing a possible composite through the
            // single-key arm — byte-identical to the prior freshness-skip guard.
            // A present row WITHOUT the marker is definitively single-key/CSV →
            // byte-neutral resume.
            if (dqErr || !dqRow) {
              setErrorCode("SYNC_FAILED");
              setPhase("gate_failed");
              return;
            }
            setPhase("waiting_for_complete");
            return;
          }
          // STALE, non-composite (or unreadable marker) → fall through to the
          // kickoff POST exactly as today. The route fails CLOSED (503) on an
          // unknowable membership, so the end-to-end fail-closed guarantee is
          // preserved without blocking a legitimate stale single-key re-sync on
          // a transient marker-read blip.
        }
        // 2026-09-24 — DO NOT START A SYNC THE SERVER IS ALREADY RUNNING. A
        // page reload remounts this step, and this effect used to POST a new
        // kickoff every time. During a long chain each reload started a SECOND
        // chain, whose jobs then held the status at `computing` over the first
        // chain's `complete`. The server now refuses that duplicate
        // (`process_key`'s chain-in-flight guard), and that is the real guard;
        // this one only skips a request whose answer is already known.
        //
        // It skips ONLY on positive evidence, and only on a first mount (a
        // `kickoffNonce` retry may POST; the server dedups it):
        //   - the strategy is PROVEN single-key: `strategies.api_key_id` is set,
        //     the rule `/api/keys/sync` itself routes on. A composite's arm is
        //     named only by the kickoff's `composite` field, so a composite (or
        //     an unreadable row) POSTs as before and the stitch enqueue dedups.
        //   - a real sync-progress read says a job is in flight. An analytics
        //     status of `computing` alone is NOT enough: a dead chain can leave
        //     it there, and then the POST is exactly what restarts the work.
        // Any failed read falls through to the POST.
        //
        // Round-2 review (reviewer #2) — and it skips whenever a chain row
        // EXISTS, not only while one is in flight. A reload after a failed or
        // done-without-factsheet chain used to POST, starting a sync the user
        // never asked for. Now the wait decides (the status poll, the settled
        // grace and the Retry it offers), so the only mount that POSTs is the
        // very first kickoff, with no chain row yet (`probeExistingChain`).
        if (kickoffNonce === 0 && (await probeExistingChain(supabase)) !== "none") {
          if (!mountedRef.current) return;
          setPhase("waiting_for_complete");
          return;
        }
        const res = await wizardFetch(
          "/api/keys/sync",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ strategy_id: strategyId }),
          },
          {
            // 164.6.5-07 / D-14 — capture the id THIS request put on the wire.
            onCorrelationId: setRequestCorrelationId,
          },
        );
        if (!res.ok) {
          // A non-2xx kickoff fails CLOSED — we never silently assume
          // single-key. What changed in 140.3-10 is only WHICH honest state we
          // fail closed INTO: the route now names the fact on the wire, so a
          // throttle no longer reads as a failed computation.
          const failure = (await res.json().catch(() => null)) as {
            code?: unknown;
          } | null;
          // 140.4-12 / SEAMRIM-08 — TRANSLATE FIRST, THEN MEMBERSHIP-CHECK.
          //
          // Until this, the lookup below was the ONLY hop and it indexed the
          // RAW WIRE STRING. `KNOWN_KICKOFF_CODES` holds wizard codes OUR OWN
          // route mints, and it carries no member for `CIRCUIT_OPEN`,
          // `UPSTREAM_TIMEOUT`, `UPSTREAM_NETWORK_ERROR` or
          // `SEAM_MISCONFIGURED` — so a breaker trip or a dead upstream during
          // the kickoff rendered SYNC_FAILED, which asks the user which step
          // failed about a computation that never started.
          //
          // ⚠️ 140.4-16 / WR-11 — CORRECTION. This paragraph used to say the
          // two vocabularies "intersect in EMPTY", listing only four of the
          // wire table's six keys. Measured, that is FALSE: `RATE_LIMITED` is
          // in BOTH, so the hop below genuinely shadows this roster for that
          // code. It is harmless — both answer `RATE_LIMITED`, so the
          // precedence is invisible — but "they are disjoint" was the wrong
          // reason to believe it, and the right one is now asserted rather
          // than narrated. `seam-ratelimit-posture.invariant.test.ts` derives
          // both sides from disk and fails when a shared code gets DIFFERENT
          // answers. Do not restore the disjointness sentence.
          // `SubmitStep` has had the translation hop since 140.3-05; this
          // sibling arm never did.
          //
          // Order matters and is the whole change: `SEAM_CODE_TO_WIZARD_CODE`
          // (the ONE wire→wizard table, in `wizardErrors.ts`) answers for WIRE
          // codes, and `KNOWN_KICKOFF_CODES` answers for the route-minted ones
          // it has always owned. NEITHER LIST GAINED A MEMBER — the roster's
          // reasoning below (why the two 400 arms map to VALIDATION_FAILED and
          // why no new union member was minted) is unchanged and still governs
          // its own domain.
          //
          // The fallback is NOT weakened: an unrecognised wire code leaves the
          // translation at "UNKNOWN" and then misses the roster, so it still
          // reaches SYNC_FAILED — deliberately, because a map pretending to be
          // total turns an unfamiliar code into a silent undefined state.
          //
          // The code is read through `seamErrorCode`, the same leaf
          // `seamCorrelationId` below already comes from, so a nested
          // `service_error` body (`body.detail.code`) is seen rather than read
          // as a body carrying no code at all.
          const wireCode = seamErrorCode(failure);
          const translated = recogniseSeamErrorCode(wireCode);
          const surfaced: WizardErrorCode =
            translated !== "UNKNOWN"
              ? translated
              : (wireCode !== null && KNOWN_KICKOFF_CODES[wireCode]) ||
                "SYNC_FAILED";
          // The wait rides the HEADER, read through the ONE parser
          // (`parseRetryAfterSeconds` — HTTP-date safe, never NaN/0/negative).
          // Absent header ⇒ no wait, and the envelope then names no duration at
          // all rather than inventing one (TRAP-3).
          //
          // ⚠️ This is NOT the step's patience threshold — the elapsed clock
          // that surfaces the stuck-job exit affordance. That one serves a
          // different purpose and is deliberately untouched. Its constant is
          // NOT NAMED HERE ON PURPOSE: this plan's acceptance check counts
          // occurrences of that identifier to prove the timer was not
          // repurposed, and reproducing it in a comment that says "we did not
          // touch it" is exactly how a check stops discriminating. (Third
          // occurrence of that trap in this phase — see 140.3-09's FINDING-C.)
          const advertisedWait = parseRetryAfterSeconds(res.headers);
          // 140.3-15 / TS-20 — read through the leaf, which handles BOTH wire
          // shapes (top-level on the flat envelopes, nested inside
          // `service_error`) and refuses a value that is not correlation-id
          // shaped. Set from the SAME body as the code above, so the id and the
          // state can never describe different failures.
          const upstreamId = seamCorrelationId(failure);
          if (mountedRef.current) {
            setRetryAfterSeconds(advertisedWait);
            setUpstreamCorrelationId(upstreamId);
            setErrorCode(surfaced);
            setPhase("gate_failed");
          }
          return;
        }
        // AUTHORITATIVE composite discriminator from server truth. The route
        // returns `composite: true` ONLY on the stitch_composite branch and
        // fails CLOSED (503, handled above) on an unknowable membership, so a
        // 2xx always carries a definite boolean. A parse failure can only be a
        // legacy/empty body (never a real composite, which always emits
        // `composite: true`), so it safely defaults to the single-key arm.
        //
        // 154-08 / M4 — `queued` is read ADDITIVELY alongside `composite`.
        // `keys/sync` already puts it on the wire for every unified single-key
        // reply — BOTH 2xx arms of its unified translation block (the
        // `WIZARD_DUPLICATE` reply and the ordinary accepted one) forward the
        // backbone's own job fact; the composite branch, which returns
        // `composite: true` without it, omits it — which is why only the explicit
        // `=== false` is acted on and an ABSENT field keeps the prior meaning.
        // The read is on the RESPONSE only — `process-key-onboard-contract.ts`
        // (whose accepted shape has a bidirectional pytest oracle) is not
        // touched, and nothing about what we SEND changes.
        const kickoff = (await res.json().catch(() => null)) as {
          composite?: boolean;
          queued?: boolean;
        } | null;
        if (mountedRef.current) {
          if (kickoff?.composite === true) setIsComposite(true);
          // Both polarities are written on every kickoff, so a retry that DOES
          // enqueue clears what a previous attempt recorded. `waiting_for_complete`
          // is still entered — a job may exist from an earlier submission, and
          // the poll is what would find it — but the screen stops claiming this
          // kickoff started one.
          setKickoffEnqueuedNothing(kickoff?.queued === false);
          setPhase("waiting_for_complete");
        }
      } catch (err) {
        // TRAP-1 re-checked at this edit as a PROPERTY: `wizardFetch` sets
        // exactly one header (`X-Correlation-Id`) and this route authenticates
        // by COOKIE, so no credential value is on the request for a rejection
        // to embed. This step never holds key plaintext at all.
        console.error("[wizard:SyncPreviewStep] kickoff threw:", err);
        if (mountedRef.current) {
          // 140.5-03 / SEAMPROSE-03 — OUR HOP, NOT THE EXCHANGE'S. The kickoff
          // POST to `/api/keys/sync` never completed, so the exchange may never
          // have been contacted. `KEY_NETWORK_TIMEOUT`'s copy ("We could not
          // reach the exchange") asserted a venue fault for a fault on our own
          // hop — the rule `wizardErrors.ts` states by name beside that entry,
          // and this was the last of the five sites breaking it.
          setErrorCode("SERVICE_UNREACHABLE");
          // No response exists on this path, so no wait was advertised.
          // Explicit rather than inherited: the first-attempt thread may have
          // left one in state, and rendering it here would name a duration this
          // failure never mentioned (TRAP-3).
          setRetryAfterSeconds(null);
          setPhase("gate_failed");
        }
      }
    })();
    return () => {
      mountedRef.current = false;
    };
    // cachedSnapshot is stable WizardClient state; the early return keeps any
    // re-run inert (it never re-crawls when a snapshot is already held).
    // kickoffNonce: B-22's retry re-runs this effect deliberately. The effect
    // re-arms `mountedRef` on entry (first line), so a re-run behaves exactly
    // like a fresh mount rather than writing into a torn-down closure.
  }, [strategyId, cachedSnapshot, kickoffNonce, resetInFlightRefs]);

  // SF-1 backstop — record when the observed computation_status last advanced.
  // Fires on mount (null) and on every change; a status frozen for the whole
  // patience window is the stuck signal the backstop keys off. Cheap ref write,
  // no re-render.
  useEffect(() => {
    statusChangedAtRef.current = Date.now();
  }, [computationStatus]);

  useEffect(() => {
    if (phase !== "waiting_for_complete" && phase !== "kicking_off") return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setElapsedMs(now - startedAtRef.current);
      // SF-1 — still waiting AND the analytics status has not advanced for the
      // full 15-min patience budget → surface the exit affordance even if the
      // cosmetic sync-progress stall channel is dead. Only fires in
      // `waiting_for_complete` (a terminal transition leaves this phase).
      //
      // 2026-09-24 — the backstop applies only when nothing is known to be in
      // flight. A chain the server says is running is not stuck because the
      // analytics status holds at `computing` for its whole length (the status
      // bridge writes it for the entire chain, so it never advances mid-chain).
      const inFlightEvidence =
        now - lastInFlightReadAtRef.current < IN_FLIGHT_EVIDENCE_TTL_MS;
      setServerSaysInFlight(inFlightEvidence);
      const statusFrozenMs = now - statusChangedAtRef.current;
      setStallBackstop(
        phase === "waiting_for_complete" &&
          !inFlightEvidence &&
          statusFrozenMs >= RETRY_THRESHOLD_MS,
      );
      // Review-fix round 1 (HIGH-1 a) — in-flight evidence is trusted only up
      // to the absolute ceiling (see `IN_FLIGHT_TRUST_CEILING_MS`).
      setInFlightTrustExpired(
        phase === "waiting_for_complete" &&
          inFlightEvidence &&
          statusFrozenMs >= IN_FLIGHT_TRUST_CEILING_MS,
      );
      const notInFlightSince = notInFlightSinceRef.current;
      setSettledPastGrace(
        phase === "waiting_for_complete" &&
          notInFlightSince !== null &&
          now - notInFlightSince >= SETTLED_WITHOUT_COMPLETE_GRACE_MS,
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  // UX-03 (#46): heavy terminal-fetch failure counter. SEPARATE from the hook's
  // status-read consecutive-error counter — the narrow status read can keep
  // succeeding (resetting that counter) while the heavy Promise.all persistently
  // REJECTS (a network blip, an aborted fetch, a transport-level trades/api_keys
  // error). With a shared counter such a throw oscillates 0→1→0 and never
  // escalates, so the wizard spins forever (H-0197, narrowed to heavy-fetch-only
  // faults). A ref (not a poll-local `let`) so it survives the 1s elapsed-timer
  // re-renders that recreate the onTerminal closure.
  //
  // ⚠️ 154-08 / RESEARCH A6 — THE "NEVER NEEDS A RESET" INVARIANT IS RETIRED.
  // It is stated here rather than deleted so nobody re-derives it. It read:
  // "every non-throwing heavy outcome (passed / gate-fail) stops the loop, so
  // the only path that repolls is a throw." That stopped being true when R2-5
  // added the composite empty-series `return "repoll"`, and 154-08 adds its
  // single-key twin — two NON-throwing repolls. Under them a run that blipped
  // twice and then read cleanly would carry both blips forward and escalate a
  // HEALTHY heal window to SYNC_FAILED on its next blip: "consecutive" would
  // stop meaning consecutive. Both repoll sites therefore RESET this counter,
  // because a clean heavy read is the evidence that the heavy path is healthy.
  // The catch arm's own `return "repoll"` must NOT reset — that is the throw
  // this counter exists to count. (A Supabase error
  // returned AS A VALUE on a heavy read throws below — on BOTH arms as of
  // 140.4-02 — so it escalates here. Previously only the composite arm checked;
  // an RLS denial on the single-key `trades` read dropped tradeCount to 0 via
  // `?? 0` and the gate answered INSUFFICIENT_TRADES, telling the user we had
  // measured zero trades on an account we had failed to read — a terminal,
  // loop-stopping outcome with no self-recovery. All seven single-key members
  // now bind `error`, and both head-counts refuse a null count for the same
  // reason: a count that did not come back is not a count of zero.)
  const heavyFetchErrorsRef = useRef(0);

  /**
   * Stop polling and surface a recoverable SYNC_FAILED envelope. Used when the
   * status read keeps failing (H-0197 / H-0198) — the hook's escalation sink —
   * AND by the heavy terminal arm's own escalation below, so the user gets an
   * exit affordance instead of an indefinite spinner. Fires the same
   * `wizard_error` funnel event as the gate-failure path.
   */
  const failPolling = () => {
    if (!mountedRef.current) return;
    setErrorCode("SYNC_FAILED");
    setPhase("gate_failed");
    trackForQuantsEventClient("wizard_error", {
      wizard_session_id: wizardSessionId,
      step: "sync_preview",
      code: "SYNC_FAILED",
    });
  };

  // UX-03 (#46): the status-poll loop (self-scheduling setTimeout over
  // POLL_BACKOFF_MS, the strategy_analytics status read, the consecutive-error
  // escalation, terminal detection) now lives in the shared
  // `useStrategySyncPoller`. What STAYS here is the surface-specific work: the
  // per-tick status setState + the 95-04 sync-progress piggyback (onStatus), the
  // SYNC_FAILED escalation sink (onError), and the heavy composite/single-key
  // terminal arms incl. their heavyFetchErrors escalation + WIZ-05/RT-1 stall
  // behavior (onTerminal). The kickoff effect + elapsed timer + waiting render
  // are untouched; the three frozen wizard tests + the 95-04 sibling prove zero
  // behavior change.
  useStrategySyncPoller({
    enabled: phase === "waiting_for_complete",
    strategyId,
    schedule: POLL_BACKOFF_MS,
    maxConsecutiveErrors: MAX_CONSECUTIVE_POLL_ERRORS,
    onError: failPolling,
    onStatus: (nextStatus, nextError) => {
      // Keep the two status columns in state so the waiting render's phase-aware
      // copy (downloaded vs processed) + the failure line update each tick.
      setComputationStatus((prev) => (prev === nextStatus ? prev : nextStatus));
      setComputationError((prev) => (prev === nextError ? prev : nextError));

      // PROG-02/03 — piggyback the per-key progress projection on this tick (no
      // new timer, cadence follows POLL_BACKOFF_MS). This is COSMETIC: a failure
      // is swallowed with a console.warn and MUST NOT touch the authoritative
      // strategy_analytics poll. Fire-and-forget so a slow/hung progress route
      // never delays the status loop; the setState is guarded by `mountedRef`.
      //
      // 154-08 / TWIN-5 — THE `if (isComposite)` THAT STOOD HERE IS GONE. It was
      // the third of three gates on one axis, and it is the one that made the
      // other two moot: 154-04 widened `sync-progress/route.ts` so a single-key
      // strategy's `process_key_long` / `derive_broker_dailies` /
      // `compute_analytics_from_csv` job reports its status, but the client
      // never asked, so the widened answer reached no screen. A single-key user
      // had no in-flight datum for the same reason they had no exit: one
      // conjunct per site, three sites, one class (M1).
      void wizardFetch(`/api/strategies/${strategyId}/sync-progress`)
        .then((r) => (r.ok ? r.json() : null))
        .then((json: SyncProgressResponse | null) => {
          // `memberProgress` is read unguarded below and again in the render, so
          // a 2xx whose body is NOT this projection (a proxy/interstitial, a
          // drifted route) must be refused HERE rather than thrown from inside a
          // setState updater, where React may re-run it during render and take
          // the whole step down with it. Shape check, not a cast.
          if (!mountedRef.current || !json) return;
          if (!Array.isArray(json.memberProgress)) {
            console.warn(
              "[wizard:SyncPreviewStep] sync-progress body is not the projection (cosmetic, ignored)",
            );
            return;
          }
          // SF-3 — a DEGRADED read (`json.degraded === true`, the route's
          // rpcError branch) or an EMPTY read that arrives while we already
          // hold a populated in-flight snapshot must NOT wipe the live panel
          // or flip `stalled` to false: a couldn't-read blip is not evidence
          // of "not stalled". Keep last-known state until a REAL, non-empty
          // read arrives. A non-empty read (real progress) always replaces.
          //
          // 156-PRE — THE DECISION IS TAKEN HERE AND MIRRORED INTO A REF rather
          // than left inside a `setSyncProgress(prev => …)` updater, because
          // `onTerminal` (an async closure the poller invokes from a timer) must
          // read this datum too and CANNOT read it from render state: the whole
          // poll ladder runs inside one `act()`/tick sequence, so a closure
          // captured before a commit still sees the value from its own render.
          // Measured, not assumed — the guard below logged `syncProgress: null`
          // on all six terminal ticks of a run whose RENDER had the projection.
          // This is the same hazard `useStrategySyncPoller` documents for its
          // own callbacks ("the callbacks live in refs read from inside the
          // timer callbacks"), reaching one datum further. `prev` now comes from
          // the ref, which is strictly FRESHER than the updater's argument, so
          // the SF-3 semantics above are unchanged.
          // 2026-09-24 — record the server's in-flight evidence from the
          // incoming read itself (before the SF-3 keep-last-known choice). A
          // degraded read is no evidence, so it moves neither ref.
          //
          // LOW-8 — `otherJobInFlight` counts too: a recurring job the SQL
          // status bridge is still holding `computing` for is work the server
          // will finish on its own, so it is in-flight evidence (and, like any,
          // still capped by `IN_FLIGHT_TRUST_CEILING_MS`). Without it a
          // finished chain plus a pending `reconcile_strategy` read as "nothing
          // in flight, status stuck" and showed Retry after the 60 s grace.
          if (json.degraded !== true) {
            const readAt = Date.now();
            if (
              isJobInFlight(json.jobStatus ?? null) ||
              json.otherJobInFlight === true
            ) {
              lastInFlightReadAtRef.current = readAt;
              notInFlightSinceRef.current = null;
            } else {
              if (notInFlightSinceRef.current === null) {
                notInFlightSinceRef.current = readAt;
              }
              // Round-2 review (reviewer #3) — the "already running" answer a
              // duplicate-refused Retry left is stale once a real read says
              // nothing is in flight: a Retry now WOULD be acted on, so the
              // note goes and the Retry control can come back.
              setRetryFoundRunningSync(false);
            }
          }
          const prev = syncProgressRef.current;
          const incomingEmpty =
            json.degraded === true || json.memberProgress.length === 0;
          const havePopulated = prev != null && prev.memberProgress.length > 0;
          const next = incomingEmpty && havePopulated ? prev : json;
          syncProgressRef.current = next;
          setSyncProgress(next);
        })
        .catch((progressErr) => {
          console.warn(
            "[wizard:SyncPreviewStep] sync-progress fetch failed (cosmetic, ignored):",
            progressErr,
          );
        });
    },
    onTerminal: async (nextStatus, nextError) => {
      const supabase = createClient();

      // Hard-failure terminal state. Bail BEFORE the heavy Promise.all (H-0195):
      // on `failed` the analytics row is errored, so the 5 trades/api_keys
      // queries are pure waste, and the gate would only ever map this to
      // GATE_ANALYTICS_FAILED anyway. Route straight to the scripted
      // analytics-failed envelope, carrying computation_error for the detail
      // line (already threaded via onStatus above), and stop polling.
      if (nextStatus === "failed") {
        if (!mountedRef.current) return "done";
        // 164.6.6.3.2 / D-06 — exact equality with the curated sentence the worker stamps
        // on the derive job's final failed attempt, never a substring and never
        // `last_error`. Every other failed terminal keeps GATE_ANALYTICS_FAILED.
        const failedCode: WizardErrorCode =
          nextError === MT5_HISTORY_NOT_SETTLED_COMPUTATION_ERROR
            ? "GATE_HISTORY_NOT_SETTLED"
            : "GATE_ANALYTICS_FAILED";
        setErrorCode(failedCode);
        setPhase("gate_failed");
        trackForQuantsEventClient("wizard_error", {
          wizard_session_id: wizardSessionId,
          step: "sync_preview",
          code: failedCode,
        });
        return "done";
      }

      // Terminal SUCCESS (isComputedAnalytics, incl. complete_with_warnings).
      // Fetch the heavy analytics row, trade count + span, sample symbols for
      // market detection, and the exchange name in one Promise.all so the user
      // moves to the factsheet preview as fast as possible.
      //
      // Wrapped in its own try/catch so a persistently-throwing heavy fetch
      // escalates via `heavyFetchErrorsRef` instead of being masked. One
      // transient heavy fault is still tolerated; the threshold matches the
      // status-read path.
      try {
        // COMPOSITE ARM (Pitfall 1/4/5): the composite reads the stitched
        // result directly (analytics mask + members + full series +
        // denominator config) and NEVER routes through checkStrategyGate or
        // queries `trades` (a composite has 0 trades — the single-key gate
        // would false-fail INSUFFICIENT_TRADES). Its only gate is the shared
        // `nextStatus === "failed"` branch above, which fires before this
        // read. Supabase error-as-value on any read throws so the existing
        // heavyFetchErrors escalation (H-0197) applies unchanged.
        if (isComposite) {
            const [analyticsRes, membersRes, seriesRes, stratRes] =
              await Promise.all([
                supabase
                  .from("strategy_analytics")
                  .select(
                    // 142.2 review FIX 3 — `series_completeness` rides this
                    // existing member of the Promise.all, exactly as the
                    // single-key arm does. The composite arm must evaluate the
                    // same admissibility the admin approve path will apply, and
                    // that verdict is what decides it. Widening a column string
                    // adds no round trip.
                    // 194.1 B6 (D-15): the four record scalar aliases ride the same
                    // member. `select()` is handed a `string` (not a literal) because
                    // postgrest-js cannot parse the `->-1` index; the row is cast below.
                    `cagr, sharpe, sortino, max_drawdown, volatility, cumulative_return, sparkline_returns, metrics_json_by_basis, data_quality_flags, computed_at, series_completeness, ${RECORD_SCALAR_ALIASES}`,
                  )
                  .eq("strategy_id", strategyId)
                  .maybeSingle(),
                supabase
                  .from("strategy_keys")
                  .select(
                    "api_key_id, window_start, window_end, seq, api_keys(exchange, label)",
                  )
                  .eq("strategy_id", strategyId)
                  .order("seq", { ascending: true }),
                // 167.1.2 C3 fix F (SFH-C3R2-X1 sweep): this was ONE request,
                // `.order("date", asc).limit(20000)`, under a "flat safety
                // ceiling" comment borrowed from queries.ts. PostgREST caps
                // every response at max_rows (1000) whatever the limit, so a
                // stitched composite past ~2.7 years of days read its OLDEST
                // 1000 and lost the newest: a wrong csvRowCount, a sparkline
                // fallback ending early, and an attribution table the R2-4
                // reconciliation caption could not reconcile. The series now
                // drains through `drainById` (id keyset, stops on an empty
                // page, fails loud at its ceiling), deduplicated and sorted by
                // date; a drain failure resolves `{ data: null, error }` and
                // throws below like any read error.
                drainById<{ id: number; date: string; daily_return: number }>({
                  label: "csv_daily_returns",
                  naturalKey: (r) => r.date,
                  fetchPage: (afterId, pageSize) => {
                    let page = supabase
                      .from("csv_daily_returns")
                      .select("id, date, daily_return")
                      .eq("strategy_id", strategyId);
                    if (afterId !== null) page = page.gt("id", afterId);
                    return page
                      .order("id", { ascending: true })
                      .limit(pageSize);
                  },
                }),
                supabase
                  .from("strategies")
                  // 194.1 B6: `asset_class` rides the existing read; a null row is
                  // still tolerated (no class is read, never a crypto default).
                  .select("returns_denominator_config, asset_class")
                  .eq("id", strategyId)
                  .maybeSingle(),
              ]);

            if (analyticsRes.error) {
              throw new Error(
                `composite analytics read failed: ${analyticsRes.error.message}`,
              );
            }
            if (membersRes.error) {
              throw new Error(
                `composite members read failed: ${membersRes.error.message}`,
              );
            }
            if (seriesRes.error) {
              throw new Error(
                `composite series read failed: ${seriesRes.error.message}`,
              );
            }
            if (stratRes.error) {
              throw new Error(
                `composite denominator-config read failed: ${stratRes.error.message}`,
              );
            }

            if (!mountedRef.current) return "done";

            const analyticsRow =
              (analyticsRes.data as Record<string, unknown> | null) ?? null;
            const dq = (analyticsRow?.data_quality_flags ?? {}) as {
              per_key?: {
                seq: number;
                first_day: string | null;
                last_day: string | null;
                n_days: number;
              }[];
              gap_spans?: { start: string; end: string }[];
              gap_day_count?: number;
              mtm_gated_reason?: string | null;
              benchmark_unavailable?: boolean;
              benchmark_note?: string | null;
              insufficient_window?: boolean;
              degraded_members?: unknown;
            };

            const members: CompositeMemberKeyRow[] = (
              (membersRes.data as
                | {
                    api_key_id: string;
                    window_start: string;
                    window_end: string | null;
                    seq: number;
                    api_keys?:
                      | { exchange: string | null; label: string | null }
                      | { exchange: string | null; label: string | null }[]
                      | null;
                  }[]
                | null) ?? []
            )
              .map((r) => {
                // The api_keys embed is many-to-one; supabase-js may return it
                // as an object OR a single-element array. Normalize null-safely.
                const embed = Array.isArray(r.api_keys)
                  ? r.api_keys[0]
                  : r.api_keys;
                return {
                  apiKeyId: r.api_key_id,
                  windowStart: r.window_start,
                  windowEnd: r.window_end ?? null,
                  seq: r.seq,
                  exchange: embed?.exchange ?? null,
                  label: embed?.label ?? null,
                };
              })
              .sort((a, b) => a.seq - b.seq);

            const perKey = Array.isArray(dq.per_key)
              ? [...dq.per_key].sort((a, b) => a.seq - b.seq)
              : [];
            // `id` was the drain's cursor only; the snapshot carries the
            // series' own two columns, as before.
            const series = (seriesRes.data ?? []).map(
              ({ date, daily_return }) => ({ date, daily_return }),
            );

            // R2-5 (stale-complete race): the stitch_composite worker used to
            // do a wholesale delete→re-upsert of csv_daily_returns, and a poll
            // landing inside that window could read a 'complete' status with 0
            // series rows — rendering an empty attribution table + gantt beside
            // stale metrics. Since C3 fix H it upserts the new series first and
            // then deletes only the days outside or missing from it, so a
            // re-stitch never empties a day it also writes. The guard stays,
            // fail-safe: treat an empty series as NOT-yet-terminal, stay in the
            // waiting/computing state and re-poll until the series lands
            // (bounded by the same elapsed WARN/RETRY affordances). A genuine
            // stitched composite always persists ≥1 day, so this never hides a
            // real result.
            if (series.length === 0) {
              // 154-08 / A6 — a NON-THROWING repoll, which is the case
              // `heavyFetchErrorsRef`'s "never needs a reset" invariant did not
              // contemplate (it was written when the only repolling path WAS a
              // throw; this guard, added later, quietly falsified it here first
              // and the single-key twin below falsifies it a second time).
              // Without the reset a run that blipped twice and then read
              // cleanly carries those two forward and escalates a HEALTHY heal
              // window to SYNC_FAILED on its next blip — "consecutive" would
              // have stopped meaning consecutive. A clean heavy read is proof
              // the heavy path is healthy, so the count starts over.
              heavyFetchErrorsRef.current = 0;
              if (mountedRef.current) setSeriesRecomputing(true);
              return "repoll";
            }
            if (mountedRef.current) setSeriesRecomputing(false);

            // ── 142.2 review FIX 3: PREVIEW AND PUBLISH MUST AGREE ──────────
            //
            // This arm used to reach `setPhase("passed")` without evaluating
            // ANY admissibility, and that was harmless for as long as the admin
            // approve path admitted composites on the deleted `!input.apiKeyId`
            // term — keylessness alone let them through on both sides, so the
            // two agreed by accident. They no longer do. Admission on the
            // daily-returns branch now requires a POSITIVE verdict, and this
            // arm never looked at one. A user completing the composite wizard
            // against an unstamped row — a legacy composite, or a stitch that
            // took the failure arm, which deliberately OMITS the column so a
            // prior verdict survives — saw "passed", submitted, and was then
            // refused at publish. Preview promising what publish will refuse is
            // worse than either refusing.
            //
            // The SHARED predicate is called, never restated. The admin route's
            // TOCTOU re-check learned this lesson already: what stood there was
            // a hand-written copy under a comment saying the two "must never
            // diverge", and they diverged anyway. A third hand-copy here would
            // be the same mistake a third time.
            //
            // ⚠️ THE ORIGINAL INTENT IS PRESERVED: a composite must NOT be
            // false-failed for having zero fills. That is exactly why this is
            // `isDailyReturnsSourced` and NOT `checkStrategyGate` — the gate
            // would apply the trade-count floor to a strategy that has zero
            // trades by construction. This asks only the one question the phase
            // added and this arm never answered. `series.length > 0` is
            // guaranteed by the repoll guard directly above, so the predicate's
            // row-count term cannot be what refuses here; only the verdict can.
            //
            // 161-07 / WIZERR-09 CLOSES THE DIVERGENCE THIS COMMENT RECORDED.
            // What stood here said the admin path "also applies a 7-row CSV
            // floor that this arm still does not", booked to 142.2-FIXES.md
            // rather than silently fixed. The floor is applied below now, so
            // the note is replaced rather than left standing as a description
            // of behaviour that no longer exists.

            // Same `?? null` coercion as the single-key arm, and its only
            // direction is SAFE: an absent column or an unstamped row arrives
            // as null, which no allow-list admits.
            const seriesVerdict =
              (analyticsRow?.series_completeness as string | null) ?? null;
            const compositeAdmissible = isDailyReturnsSourced({
              // Zero BY CONSTRUCTION for a composite; this arm never queries
              // `trades` and must not start.
              tradeCount: 0,
              csvRowCount: series.length,
              seriesCompleteness: seriesVerdict,
            });
            if (!compositeAdmissible) {
              // 212 / SC1: name the real cause. A verdict the gate EXAMINED and
              // refused (`sampled_gapped`, `fill_derived_unproven`) gets the
              // examined-and-refused envelope, whose remedy is a different key
              // or a CSV; a Retry would reproduce the same verdict. A null or
              // unknown verdict keeps the provenance refusal and its Retry.
              // The membership test is the gate's own map via one predicate,
              // never a verdict list typed here. One variable feeds both the
              // rendered code and the telemetry so the two cannot diverge.
              const code = gateFailureToWizardError(
                isSeriesExaminedButRefused(seriesVerdict)
                  ? "SERIES_EXAMINED_REFUSED"
                  : "SERIES_PROVENANCE_UNVERIFIED",
              );
              setErrorCode(code);
              setPhase("gate_failed");
              trackForQuantsEventClient("wizard_error", {
                wizard_session_id: wizardSessionId,
                step: "sync_preview",
                code,
                trade_count: 0,
              });
              return "done";
            }

            // ── 161-07 / WIZERR-09: THE 7-DAY FLOOR, ON THIS ARM AT LAST ────
            //
            // EVALUATION ORDER IS THE ADMIN PATH'S ORDER, AND IT IS LOAD-BEARING.
            // `checkStrategyGate` evaluates the floor INSIDE the admitted branch
            // (`if (dailyReturnsSourced) { if (csvRowCount < …) }`), so an
            // inadmissible verdict is answered by the verdict arm and never by
            // the row count. That is why this check sits BELOW the admissibility
            // return above rather than in front of it: reversing the two would
            // tell a composite whose stitch never stamped a verdict that it is
            // "short of history", which is a different — and unwinnable — claim.
            //
            // THE THRESHOLD IS IMPORTED, NEVER RE-TYPED. `STRATEGY_GATE_MIN_CSV_ROWS`
            // is the one declaration; only the comparison is restated here, and
            // its direction is pinned on BOTH sides (`strategyGate.test.ts`'s
            // exactly-7 case; this arm's 6/7 pair in
            // `SyncPreviewStep.composite.render.test.tsx`).
            //
            // ⚠️ WHY NOT `checkStrategyGate` WHOLESALE, given `strategyGate.ts`'s
            // own "a shared function, not a comment" lesson: that function also
            // owns the four `computationStatus` arms, and THIS arm has already
            // decided that question through its own poll state machine (the
            // `failed` branch above renders the failing member by name). Feeding
            // it a second time could answer `ANALYTICS_MISSING` / `_PENDING` /
            // `_COMPUTING`, all three of which `gateFailureToWizardError` maps to
            // UNKNOWN by design — a generic sentence on a screen that already
            // knows the real state. It also owns `StrategyGateUnevaluableError`,
            // a THROW that this arm's catch would book as a heavy-fetch fault.
            // Both are trade/status logic that is zero by construction for a
            // composite, which is the case the task's own action text names.
            //
            // `series.length >= 1` is guaranteed by the R2-5 repoll guard above,
            // so the reachable failing range here is 1..6 — never 0.
            if (series.length < STRATEGY_GATE_MIN_CSV_ROWS) {
              setErrorCode("GATE_INSUFFICIENT_CSV_HISTORY");
              setPhase("gate_failed");
              trackForQuantsEventClient("wizard_error", {
                wizard_session_id: wizardSessionId,
                step: "sync_preview",
                code: "GATE_INSUFFICIENT_CSV_HISTORY",
                trade_count: 0,
              });
              return "done";
            }

            // 194.1 B6 (D-15): one verdict on the composite's total record gates the
            // four annualised tiles; Max DD and Cumulative are never gated.
            // An options composite without stored market values has no chart and no dated
            // record: its figures are withheld by name, and cash is no stand-in for the chart.
            const noMarketValues =
              isOptionsCashWalletBook(dq) &&
              !Array.isArray(analyticsRow?.sparkline_returns);
            const compositeVerdict = draftFigureVerdict(
              (noMarketValues
                ? { ...analyticsRow, mtm_gated_reason: dq.mtm_gated_reason }
                : analyticsRow) as RecordScalarRow | null,
              (stratRes.data as { asset_class?: string | null } | null)
                ?.asset_class,
            );
            const compositeMetrics: FactsheetPreviewMetric[] = [
              ...(compositeVerdict.noYearlyRate
                ? []
                : [
                    {
                      label: "CAGR",
                      term: "cagr" as const,
                      value: formatCagr(
                        gatedValue(
                          (analyticsRow?.cagr as number) ?? null,
                          compositeVerdict.state,
                        ),
                      ),
                    },
                  ]),
              {
                label: "Sharpe",
                term: "sharpe",
                value: formatMetric(
                  gatedValue(
                    (analyticsRow?.sharpe as number) ?? null,
                    compositeVerdict.state,
                  ),
                ),
              },
              {
                label: "Sortino",
                term: "sortino",
                value: formatMetric(
                  gatedValue(
                    (analyticsRow?.sortino as number) ?? null,
                    compositeVerdict.state,
                  ),
                ),
              },
              {
                label: "Max DD",
                term: "max_drawdown",
                value:
                  analyticsRow?.max_drawdown != null
                    ? formatCagr(analyticsRow.max_drawdown as number)
                    : "—",
              },
              {
                label: "Volatility",
                term: "volatility",
                value: formatMetric(
                  gatedValue(
                    (analyticsRow?.volatility as number | null) ?? null,
                    compositeVerdict.state,
                  ),
                  "%",
                ),
              },
              {
                label: "Cumulative",
                value:
                  analyticsRow?.cumulative_return != null
                    ? formatCagr(analyticsRow.cumulative_return as number)
                    : "—",
              },
            ];

            // A1 fallback: use the served sparkline_returns if present, else
            // the daily_return values from the stitched series — served data
            // only, NEVER recomputed.
            const compositeSparkline: number[] | null = Array.isArray(
              analyticsRow?.sparkline_returns,
            )
              ? (analyticsRow!.sparkline_returns as number[])
              : noMarketValues
                ? null
                : series.map((d) => d.daily_return);

            const compositeSnapshot: SyncPreviewSnapshot = {
              tradeCount: 0,
              csvRowCount: series.length,
              earliestTradeAt: null,
              latestTradeAt: null,
              detectedMarkets: [],
              exchange: null,
              metrics: compositeMetrics,
              sparkline: compositeSparkline,
              // 238 FACT-03: the row is a loose Record, so narrow by type; a NULL (never computed) stays null.
              computedAt: typeof analyticsRow?.computed_at === "string" ? analyticsRow.computed_at : null,
              figureNote: compositeVerdict.note,
              composite: {
                members,
                perKey,
                gapSpans: Array.isArray(dq.gap_spans) ? dq.gap_spans : [],
                gapDayCount:
                  typeof dq.gap_day_count === "number" ? dq.gap_day_count : 0,
                mtmGatedReason: dq.mtm_gated_reason ?? null,
                benchmarkUnavailable: dq.benchmark_unavailable === true,
                benchmarkNote: dq.benchmark_note ?? null,
                // 194.2 D-01 (194-WIZARD-HARD04-RAW-GAP): the raw
                // `dq.insufficient_window` flag is deliberately NOT read here any more. It is
                // the server's elapsed-days-under-90 test, not D-15's gate, so it and the
                // `figureNote` above could disagree; `figureNote` is the one short-record statement.
                // HARD-05 (Phase 93): strict-coerce the degraded-member records —
                // ONLY objects with a finite numeric seq + non-empty string venue
                // survive; malformed jsonb yields [] (renders nothing, T-92-05).
                // The server `reason` enum is dropped (server-only vocabulary).
                degradedMembers: Array.isArray(dq.degraded_members)
                  ? dq.degraded_members.flatMap((e): { seq: number; venue: string }[] => {
                      if (typeof e !== "object" || e === null) return [];
                      const { seq, venue } = e as { seq?: unknown; venue?: unknown };
                      if (typeof seq !== "number" || !Number.isFinite(seq)) return [];
                      if (typeof venue !== "string" || venue.length === 0) return [];
                      return [{ seq, venue }];
                    })
                  : [],
                series,
                rawDenominatorConfig:
                  (stratRes.data as { returns_denominator_config?: unknown } | null)
                    ?.returns_denominator_config ?? null,
                // R2-4: the SERVER-computed composite cumulative return, kept raw
                // so the reconciliation caption can epsilon-check that the
                // per-key attribution actually reconstitutes it (a count match
                // alone is not a value identity).
                cumulativeReturn:
                  (analyticsRow?.cumulative_return as number | null) ?? null,
              },
            };

            setSnapshot(compositeSnapshot);
            setPhase("passed");
            return "done";
          }

          const [
            analyticsRes,
            tradeCountRes,
            earliestRes,
            latestRes,
            sampleRes,
            csvRowCountRes,
            keyRowResult,
            assetClassRes,
          ] = await Promise.all([
            supabase
              .from("strategy_analytics")
              .select(
                // `series_completeness` rides this existing member of the
                // Promise.all — the gate needs the persisted completeness
                // verdict, and widening a column string adds no round trip.
                // 194.1 B6 (D-15): the four record scalar aliases ride the same
                // member. The argument is a `string`, not a literal, because
                // postgrest-js cannot parse the `->-1` index (the row is cast below).
                `cagr, sharpe, sortino, max_drawdown, volatility, cumulative_return, sparkline_returns, computed_at, series_completeness, ${RECORD_SCALAR_ALIASES}`,
              )
              .eq("strategy_id", strategyId)
              .maybeSingle(),
            supabase
              .from("trades")
              .select("id", { count: "exact", head: true })
              .eq("strategy_id", strategyId),
            supabase
              .from("trades")
              .select("timestamp")
              .eq("strategy_id", strategyId)
              .order("timestamp", { ascending: true })
              .limit(1),
            supabase
              .from("trades")
              .select("timestamp")
              .eq("strategy_id", strategyId)
              .order("timestamp", { ascending: false })
              .limit(1),
            supabase
              .from("trades")
              .select("symbol")
              .eq("strategy_id", strategyId)
              // Bybit + OKX ingest writes daily portfolio aggregates under
              // the synthetic symbol "PORTFOLIO". Bybit accounts can have
              // hundreds of these clustered at the start of the table; an
              // unordered limit(50) sample then comes back as 50× PORTFOLIO
              // and the client-side filter leaves the detected-markets
              // hint empty. Excluding the sentinel at the query layer keeps
              // the sample biased toward real trading pairs.
              .neq("symbol", "PORTFOLIO")
              .limit(50),
            // P72 — daily-return row count. Ledger-backed exchanges (Deribit)
            // derive returns into `csv_daily_returns` and NEVER write `trades`,
            // so a keyed Deribit strategy has tradeCount 0. The gate needs the
            // csv row count to take its daily-returns branch instead of
            // false-failing INSUFFICIENT_TRADES.
            supabase
              .from("csv_daily_returns")
              .select("strategy_id", { count: "exact", head: true })
              .eq("strategy_id", strategyId),
            apiKeyId
              ? supabase
                  .from("api_keys")
                  .select("exchange")
                  .eq("id", apiKeyId)
                  .maybeSingle()
              : Promise.resolve({ data: null as { exchange?: string } | null }),
            // 194.1 B6 (D-15): the draft's asset class, under the owner's RLS, picks the
            // crypto / non-crypto basis the record is judged on.
            supabase
              .from("strategies")
              .select("asset_class")
              .eq("id", strategyId)
              .maybeSingle(),
          ]);

          // C-3 / SEAMRIM-02 — EVERY member binds `error`, in the same shape the
          // composite arm 200 lines above already uses. supabase-js resolves a
          // PostgREST failure AS A VALUE, so an unchecked destructure is
          // indistinguishable from real data: an RLS denial or a statement
          // timeout on `trades` used to arrive as `count: null`, become 0 via
          // `?? 0`, and render "We found only 0 filled trade(s) on this key." —
          // a measurement we never took, on a product whose whole value is a
          // trustworthy verified track record. Throwing routes the failure into
          // the `heavyFetchErrorsRef` escalation below (one transient fault
          // tolerated, then the recoverable SYNC_FAILED envelope with an exit
          // affordance) instead of a terminal, loop-stopping gate verdict.
          if (analyticsRes.error) {
            throw new Error(
              `single-key analytics read failed: ${analyticsRes.error.message}`,
            );
          }
          if (tradeCountRes.error) {
            throw new Error(
              `single-key trades count read failed: ${tradeCountRes.error.message}`,
            );
          }
          if (earliestRes.error) {
            throw new Error(
              `single-key earliest-trade read failed: ${earliestRes.error.message}`,
            );
          }
          if (latestRes.error) {
            throw new Error(
              `single-key latest-trade read failed: ${latestRes.error.message}`,
            );
          }
          if (sampleRes.error) {
            throw new Error(
              `single-key trade-sample read failed: ${sampleRes.error.message}`,
            );
          }
          if (csvRowCountRes.error) {
            throw new Error(
              `single-key csv daily-returns count read failed: ${csvRowCountRes.error.message}`,
            );
          }
          // ⚠️ MEMBER 7 IS A TERNARY AND STAYS ONE. When `apiKeyId` is falsy the
          // else-branch resolves a SYNTHETIC `{ data: null }` that has no `error`
          // property at all — a keyless draft, not a read failure. Checking it
          // unconditionally would turn this fix into an outage for every keyless
          // draft, so the property's PRESENCE is what gates the check.
          if ("error" in keyRowResult && keyRowResult.error) {
            throw new Error(
              `single-key api_keys read failed: ${keyRowResult.error.message}`,
            );
          }

          // 194.1 B6: a failed class read throws into the same heavy-fetch escalation as
          // every read above. The class is NEVER defaulted: a guessed crypto basis would
          // judge a traditional record on calendar days and print figures the published
          // factsheet withholds.
          if (assetClassRes.error) {
            throw new Error(
              `strategy asset class read failed: ${assetClassRes.error.message}`,
            );
          }

          // The select string is not a literal (see above), so the row is typed here.
          const analytics = analyticsRes.data as
            | (RecordScalarRow & {
                cagr: number | null;
                sharpe: number | null;
                sortino: number | null;
                max_drawdown: number | null;
                volatility: number | null;
                cumulative_return: number | null;
                sparkline_returns: unknown;
                computed_at: string | null;
                series_completeness: string | null;
              })
            | null;
          const tradeCount = tradeCountRes.count;
          const earliest = earliestRes.data;
          const latest = latestRes.data;
          const sample = sampleRes.data;
          const csvRowCount = csvRowCountRes.count;

          // COUNTS ARE PART OF THE CLASS. Both of these are `head: true` exact
          // counts, so a null count with NO error is as unrepresentable as an
          // error — and `?? 0` on it is the same fabrication by another route.
          // Refuse it rather than coercing; the throw lands in the same sink.
          if (tradeCount === null) {
            throw new Error(
              "single-key trades count read returned no count (head:true exact count was null)",
            );
          }
          if (csvRowCount === null) {
            throw new Error(
              "single-key csv daily-returns count read returned no count (head:true exact count was null)",
            );
          }

          const detectedMarkets = deriveDetectedMarkets(
            sample.map((t) => (t as { symbol?: string }).symbol),
          );

          const keyRow = keyRowResult.data;

          if (!mountedRef.current) return "done";

          // ── 154-08 / TWIN-1: the single-key R2-5 twin ────────────────────
          //
          // The composite arm above has treated an empty series as
          // NOT-yet-terminal since R2-5. `run_derive_broker_dailies_job`
          // (`analytics-service/services/job_worker.py`) rewrites
          // `csv_daily_returns` the same way on its STRATEGY-mode path (the
          // "series heal-delete"; a wholesale delete→re-upsert until C3 fix H,
          // upsert-first then delete-missing since), and its failure arm
          // deliberately OMITS `series_completeness` so a prior verdict
          // survives — so a poll landing inside the old delete window read a
          // terminal status over an empty table and an unstamped row. This arm answered
          // that with a terminal, loop-stopping red refusal: it did not find a
          // strategy without a track record, it looked while the table was
          // empty, and then it stopped looking.
          //
          // ⚠️ THIS IS A THIRD STATE, NOT A FOURTH `??`. The arm already
          // distinguishes a NULL count (unrepresentable → throw, above) from a
          // ZERO count (a real measurement). What it lacked is "a real zero
          // that may not be current". The throws above are untouched.
          //
          // ⚠️ AND IT IS DELIBERATELY NARROWER THAN `csvRowCount === 0`. A
          // trades-backed strategy legitimately has zero daily-return rows, and
          // repolling those would hang every Binance/Bybit onboarding forever.
          // The guarded reading is the one that is INCOHERENT rather than
          // merely empty: BOTH of the sources a computation could have run on
          // measure zero, and yet no producer has reported that it is finished.
          // Before C3 fix H the one process that manufactured that reading was
          // the delete window. Since fix H a re-derive never empties a day it
          // also writes, so the reading comes from a series not written yet
          // (or a derive whose payload carries no day at all), and the guard is
          // kept as the fail-safe wait.
          //
          // ⚠️ THE THIRD CONJUNCT WAS `analytics != null`, AND ITS PREMISE WAS
          // FALSE. It stood on "a strategy that genuinely has nothing has no
          // analytics row to read", but nothing in the system upholds that:
          // the all-rows-`done` branch of `sync_strategy_analytics_status`
          // (migration `20260707120000_sync_status_preserve_warnings`) INSERTs
          // the row from the `compute_jobs` aggregate ALONE — all rows done →
          // 'complete' — and never consults a trade count. Key-mode is exactly
          // the case that reaches it with nothing: `run_derive_broker_dailies_job`'s
          // <2-day branch returns DONE *without* stamping `strategy_analytics`
          // (`job_worker.py`, "key-mode insufficient-history, no strategy_analytics
          // stamp"), unlike its strategy-mode sibling, which stamps a terminal
          // 'failed' precisely so this poller "reaches a gate instead of spinning
          // forever on a never-arriving 'complete'". The wizard's unified-backbone
          // path is key-mode, so it had no such stamp — and since 154's poller
          // returns early on an ABSENT row, `onTerminal` cannot even fire without
          // one. The conjunct was therefore TRUE at every site that could evaluate
          // it: the guard collapsed to two zero-counts and repolled forever, with
          // `showRecomputing` false (the jobs ARE done), so the screen showed the
          // in-flight ladder for the whole patience window and then a Retry that
          // re-ran the same empty sync. Pre-154 this state returned
          // INSUFFICIENT_TRADES at once — the case named "FIX 1 does not fire
          // when there is no series to have provenance ABOUT" in
          // `strategyGate.test.ts` still pins that verdict for the same inputs.
          //
          // What actually separates the two is whether a producer is still
          // WORKING, so that is what is asked — of `jobsHaveFinished`, NOT of
          // `!isJobInFlight`. Requiring positive finished-evidence keeps the
          // no-evidence reading (`jobStatus === null`: the piggyback has not
          // answered yet, or its route is degraded) on the repoll side, which is
          // both the conservative direction and the one T3/T3b pin: they drive
          // this state with NO in-flight datum and a fix that repolled only on a
          // reported-running job would redden them.
          //
          // The loop is NOT bounded here — the SCREEN is (UI-SPEC state 3): the
          // amber "recomputing" block renders while the in-flight datum agrees
          // work is happening, and when it does not, the existing SF-1 patience
          // clock surfaces the interrupted banner and its idempotent Retry.
          // Bounding the repoll with a count would be a new threshold.
          const seriesMayBeMidReDerive =
            tradeCount === 0 &&
            csvRowCount === 0 &&
            !jobsHaveFinished(syncProgressRef.current?.jobStatus ?? null);
          setSeriesRecomputing(seriesMayBeMidReDerive);
          if (seriesMayBeMidReDerive) {
            // A6, second site — see the composite guard's note. This return is
            // the other non-throwing repoll the invariant did not contemplate.
            heavyFetchErrorsRef.current = 0;
            return "repoll";
          }

          const gate = checkStrategyGate({
            apiKeyId,
            tradeCount,
            earliestTradeAt: earliest[0]?.timestamp
              ? new Date(earliest[0].timestamp)
              : null,
            latestTradeAt: latest[0]?.timestamp
              ? new Date(latest[0].timestamp)
              : null,
            computationStatus: nextStatus,
            computationError: nextError,
            csvRowCount,
            // MT5-11/12 — the persisted completeness verdict decides whether a
            // keyed strategy may pass on its daily-returns series. The venue is
            // no longer consulted: every venue folds a ledger into the same
            // series, and only the producer that wrote it knows whether it is
            // complete.
            //
            // The `?? null` is a DELIBERATE coercion whose only direction is
            // SAFE. An absent column, an unstamped row, or a row this read did
            // not return all arrive here as null, and null is not in the gate's
            // allow-list — so it refuses. Contrast the counts above, where a
            // coerced null WOULD fabricate a measurement and is thrown on.
            seriesCompleteness: analytics?.series_completeness ?? null,
            // Phase 190 D-02: this call is terminal-only (failed bails above,
            // and the poller reaches here on a computed status), so the re-run
            // arms cannot be reached. False keeps the wizard's verdict
            // byte-identical and fails closed if that ever changes.
            hasStoredResult: false,
          });

          if (!gate.passed) {
            setGateResult(gate);
            const wizardCode = gate.code ? gateFailureToWizardError(gate.code) : "UNKNOWN";
            setErrorCode(wizardCode);
            setPhase("gate_failed");
            trackForQuantsEventClient("wizard_error", {
              wizard_session_id: wizardSessionId,
              step: "sync_preview",
              code: wizardCode,
              trade_count: tradeCount,
            });
            return "done";
          }

          // 194.1 B6 (D-15): one verdict on the draft's total record gates the four
          // annualised tiles; Max DD and Cumulative are never gated.
          const verdict = draftFigureVerdict(
            analytics,
            (assetClassRes.data as { asset_class?: string | null } | null)?.asset_class,
          );
          const metrics: FactsheetPreviewMetric[] = [
            ...(verdict.noYearlyRate
              ? []
              : [{ label: "CAGR", term: "cagr" as const, value: formatCagr(gatedValue(analytics?.cagr, verdict.state)) }]),
            {
              label: "Sharpe",
              term: "sharpe",
              value: formatMetric(gatedValue(analytics?.sharpe, verdict.state)),
            },
            {
              label: "Sortino",
              term: "sortino",
              value: formatMetric(gatedValue(analytics?.sortino, verdict.state)),
            },
            {
              label: "Max DD",
              term: "max_drawdown",
              value: analytics?.max_drawdown != null ? formatCagr(analytics.max_drawdown) : "—",
            },
            {
              label: "Volatility",
              term: "volatility",
              value: formatMetric(gatedValue(analytics?.volatility, verdict.state), "%"),
            },
            {
              label: "Cumulative",
              value: analytics?.cumulative_return != null ? formatCagr(analytics.cumulative_return) : "—",
            },
          ];

          const nextSnapshot: SyncPreviewSnapshot = {
            tradeCount,
            csvRowCount,
            earliestTradeAt: earliest[0]?.timestamp ?? null,
            latestTradeAt: latest[0]?.timestamp ?? null,
            detectedMarkets,
            exchange: keyRow?.exchange ?? null,
            metrics,
            sparkline: Array.isArray(analytics?.sparkline_returns)
              ? (analytics.sparkline_returns as number[])
              : null,
            computedAt: analytics?.computed_at ?? null,
            figureNote: verdict.note,
          };

          setSnapshot(nextSnapshot);
          setPhase("passed");
          return "done";
        } catch (heavyErr) {
          // The terminal fetch / gate evaluation threw (network blip, an
          // aborted fetch, or a transport-level rejection). One transient
          // fault is tolerated, but a persistent heavy-fetch fault must
          // escalate — the hook's status read keeps succeeding, so its
          // consecutive-error counter would never reach the threshold
          // (H-0197, heavy-fetch-narrowed). Count consecutive heavy failures
          // in a ref and surface the recoverable SYNC_FAILED envelope past it.
          if (!mountedRef.current) return "done";
          console.error(
            "[wizard:SyncPreviewStep] terminal fetch error:",
            heavyErr,
          );
          heavyFetchErrorsRef.current += 1;
          if (heavyFetchErrorsRef.current >= MAX_CONSECUTIVE_POLL_ERRORS) {
            failPolling();
            return "done";
          }
          return "repoll";
        }
      },
    });

  const handleUseThisKey = useCallback(() => {
    if (snapshot) onComplete(snapshot);
  }, [snapshot, onComplete]);

  // PROG-03 / SF-1 — idempotent retry for a stall (route-detected OR the SF-1
  // backstop). Re-POSTs the SAME kickoff shape (`:451-455`); the partial-unique
  // index `compute_jobs_one_inflight_per_kind_strategy` makes a genuinely
  // inflight (`pending`/`running`) job a no-op and re-enqueues a
  // watchdog-reclaimed/dead one. (NB: `failed_retry` is EXCLUDED from that index
  // — the manual Retry is SUPPRESSED during that backoff, F-3, so this handler
  // is never invoked then.) Never routes into the SYNC_FAILED terminal gate.
  // On a 2xx we (a) reset the SF-1 backstop patience clock so the amber banner
  // DROPS and the 15-min window restarts — a re-claimed run may write the SAME
  // `computing` status, which the poll dedups, so the [computationStatus] reset
  // effect never fires and the clock MUST be reset here explicitly — and (b)
  // drop the `stalled` flag WITHOUT wiping the live per-key panel (keep
  // memberProgress; the next poll refreshes it — losing the panel at the anxious
  // moment is a regression). A non-2xx keeps the banner visible to retry.
  const handleRetrySync = useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    // 140.5-03 / SEAMPROSE-02 — a fresh attempt clears the previous failure's
    // wait BEFORE the request, so nothing from attempt N can render under
    // attempt N+1 (TRAP-3). Same reset point as `handleKickoffRetry`.
    setRetryAfterSeconds(null);
    // 164.6.5-07 / D-14 — same reset rule as `upstreamCorrelationId`, same
    // reason: a stale id from a previous attempt must not render under this
    // one (TRAP-3).
    setRequestCorrelationId(null);
    try {
      const res = await wizardFetch(
        "/api/keys/sync",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ strategy_id: strategyId }),
        },
        {
          // 164.6.5-07 / D-14 — capture the id THIS request put on the wire.
          onCorrelationId: setRequestCorrelationId,
        },
      );
      if (res.ok && mountedRef.current) {
        const retryBody = (await res.json().catch(() => null)) as {
          queued?: boolean;
          code?: unknown;
          job_state?: unknown;
        } | null;
        // Review-fix round 1 (HIGH-2), corrected in round 2 (SFH LOW-8) — a
        // DUPLICATE reply is one of two things, told apart by the forwarded
        // `job_state`:
        //   - "enqueued" with `queued: true`: the resumed wedge
        //     (`_resume_duplicate_job`) queued, or found, a PENDING job for
        //     this session. Work was put in line, so it takes the fresh-attempt
        //     path below and the clocks restart.
        //   - anything else ("running", from the chain-in-flight guard or a
        //     resumed job already in flight): the server refused a new sync
        //     because one is running. Nothing about the wait is fresh, so the
        //     clocks are NOT reset and the banner stays, saying a sync is
        //     already running, with no Retry the server would refuse again.
        const duplicateQueuedWork =
          retryBody?.queued === true && retryBody.job_state === "enqueued";
        if (retryBody?.code === "WIZARD_DUPLICATE" && !duplicateQueuedWork) {
          setRetryFoundRunningSync(true);
          return;
        }
        setRetryFoundRunningSync(false);
        statusChangedAtRef.current = Date.now();
        setStallBackstop(false);
        setInFlightTrustExpired(false);
        // 2026-09-24 — a fresh attempt starts a fresh settled-without-complete
        // grace; the next real read re-establishes the evidence.
        notInFlightSinceRef.current = null;
        setSettledPastGrace(false);
        // 154-08 / M4 — the retry's OWN job fact replaces the kickoff's. Read
        // from the body rather than assumed from the 2xx, because that is the
        // whole finding: a 200 is not evidence that anything was enqueued. A
        // retry that queues work clears the banner; one that again queues
        // nothing keeps it up, which is the honest outcome and leaves the Retry
        // control in place. The composite branch omits the field, so `undefined`
        // keeps the prior meaning exactly as on the kickoff path.
        setKickoffEnqueuedNothing(retryBody?.queued === false);
        // F-2b — a successful retry is a legitimate "fresh wait starts now"
        // event, so reset the MOUNT patience clock too, not just the SF-1
        // backstop clock. Both banners key off elapsed clocks (the amber
        // `showInterruptedBanner` off `stallBackstop`, the red
        // `showRetry`/"leave this page" block off `elapsedMs`). Resetting only
        // the backstop dropped the amber banner but left `elapsedMs` past
        // RETRY_THRESHOLD_MS, so the scariest copy in the flow ("taking much
        // longer than expected … leave this page") instantly replaced the
        // reassuring retry — and persisted, since a re-claimed run often writes
        // the SAME `computing` status and never re-advances any clock. Reset
        // both so the whole patience window restarts on retry.
        startedAtRef.current = Date.now();
        setElapsedMs(0);
        setSyncProgress((prev) =>
          prev ? { ...prev, stalled: false } : prev,
        );
      } else if (mountedRef.current) {
        /**
         * ⭐ 140.5-03 / SEAMPROSE-02 — THE SIXTH THREAD, AND THE ONE NOBODY HAD
         * NAMED. This is the exact path phase 141's retry-with-backoff builds
         * on, which is why it is called out rather than folded in.
         *
         * WHAT STOOD HERE: nothing. `if (res.ok && mountedRef.current) { … }`
         * with NO else. A non-2xx retry therefore (a) discarded the
         * `Retry-After` the route had just stamped and (b) rendered no envelope
         * at all — the amber banner simply stayed up and the button re-enabled,
         * so a user throttled at 60 s could hammer Retry with no feedback and no
         * way to know why nothing happened. The one surface that DOES honour the
         * wait on its first attempt discarded it on every retry.
         *
         * WHY THE SAME CLASSIFICATION AS THE FIRST ATTEMPT: this is the SAME
         * route, the SAME method and the SAME body as the kickoff (that is the
         * point of the idempotent re-POST), so a second classifier for it would
         * be two answers to one question. The translate-first-then-membership
         * order and the read-through-the-leaf rule are inherited wholesale.
         *
         * WHY `gate_failed`: `errorEnvelope` renders only in that phase. The
         * alternative — a second inline envelope surface inside the banner —
         * would be a second place for this copy to drift, and the poll is
         * already not advancing (that is why the banner is up). Recovery is
         * intact: the envelope's Retry runs `handleKickoffRetry`, which re-POSTs
         * the same idempotent kickoff and returns the step to
         * `waiting_for_complete`.
         *
         * ⚠️ NO AUTOMATIC RETRY IS ADDED HERE. 141 owns retry; this plan only
         * makes the wait ARRIVE.
         */
        const failure = (await res.json().catch(() => null)) as {
          code?: unknown;
        } | null;
        const wireCode = seamErrorCode(failure);
        const translated = recogniseSeamErrorCode(wireCode);
        const surfaced: WizardErrorCode =
          translated !== "UNKNOWN"
            ? translated
            : (wireCode !== null && KNOWN_KICKOFF_CODES[wireCode]) ||
              "SYNC_FAILED";
        // The wait rides the HEADER, read through the ONE parser — the same
        // state the first-attempt thread writes, so there is one wait for one
        // surface. Absent header ⇒ `null` ⇒ no duration named (TRAP-3).
        setRetryAfterSeconds(parseRetryAfterSeconds(res.headers));
        setUpstreamCorrelationId(seamCorrelationId(failure));
        setErrorCode(surfaced);
        setPhase("gate_failed");
      }
    } catch (retryErr) {
      // TRAP-1 re-checked as a PROPERTY: `wizardFetch` sets one header
      // (`X-Correlation-Id`) and this route authenticates by COOKIE, so no
      // credential value is on the request for a rejection to embed.
      console.warn(
        "[wizard:SyncPreviewStep] retry sync POST failed:",
        retryErr,
      );
    } finally {
      if (mountedRef.current) setRetrying(false);
    }
  }, [retrying, strategyId]);

  // 140.3-15 / TS-20 — ONE id field, the one `ErrorEnvelope` already renders and
  // `buildDiagBlock` already copies into the QUANTALYZE_DIAG payload. The
  // upstream id WINS when the wire carried a usable one; the render slot
  // expects exactly one value, and two ids in a diagnostics block is a
  // support ticket asking which one to search.
  //
  // 164.6.5-07 / D-14 — THE FALLBACK CHAIN GREW A MIDDLE LINK, same shape as
  // SubmitStep. `requestCorrelationId` (captured off whichever of the two
  // wizardFetch calls above ran) sits between the upstream id and the
  // page-load id, so a second failed attempt with no upstream id renders a
  // DIFFERENT id than the first — MEASURED in production, two retries
  // rendering the identical id.
  const errorEnvelope = errorCode
    ? buildEnvelope(
        errorCode,
        upstreamCorrelationId ?? requestCorrelationId ?? correlationId,
        {
          trades: gateResult?.detail?.trades as number | undefined,
          days: gateResult?.detail?.days as number | undefined,
          // ⛔ `computationError` is NOT threaded here any more (Phase 162 /
          // HONEST-01, UI-SPEC C-2): its text has no path into the envelope body.
          // The field is gone from WizardErrorContext too, so this is a typed
          // absence, not a habit.
          // ⚠️ This note used to add "the gate reads it (`checkStrategyGate`,
          // above) to decide WHICH code we are in". That was FALSE and is deleted:
          // the `checkStrategyGate` call passes `computationError: nextError` —
          // the poller callback's own argument — never the state. Nothing reads
          // the state at all; see the `_computationError` declaration for what it
          // is still there for and why it is underscore-prefixed.
          // 140.3-10 — `?? undefined` because ABSENCE IS NOT ZERO. `null` would
          // be carried into the envelope slot and a `0` there is a wait we were
          // never told about.
          retryAfterSeconds: retryAfterSeconds ?? undefined,
        },
      )
    : null;

  /**
   * 140.3-10 / B-22 — the retry the shared renderer could never show.
   *
   * `ErrorEnvelope` computes `showRetry = envelope.recoverable && Boolean(onRetry)`.
   * This step passed NO `onRetry`, so `showRetry` was STRUCTURALLY false: a
   * recoverable seam error rendered with no retry control at all, which is
   * exactly what SEAMUX-06 forbids. The handler is supplied only where retrying
   * is genuinely the right thing. A non-recoverable state (`GATE_DRAFT_GONE`)
   * gets `undefined` and renders no Retry, because retrying a draft that is gone
   * re-fails identically and a control that cannot work is a false affordance.
   *
   * ⚠️ 140.4-11 RE-POINTED THE PREDICATE. This block used to say `recoverable`
   * "already encodes that". It does not: `recoverable` is any of
   * `clear_and_retry` OR `try_another_key`, and the two history codes earn it
   * through the latter — a remedy this handler cannot perform. The gate is now
   * `clear_and_retry` specifically (`kickoffRetryCanChangeTheOutcome`, below).
   * Every code that rendered a Retry for a `clear_and_retry` reason still does.
   */
  const handleKickoffRetry = useCallback(() => {
    setErrorCode(null);
    setRetryAfterSeconds(null);
    // 140.3-15 / TS-20 — cleared with the code it belongs to. Leaving it would
    // let a second failure on a DIFFERENT path render the first one's id, which
    // is worse than rendering none: it points support at the wrong request.
    setUpstreamCorrelationId(null);
    // 164.6.5-07 / D-14 — same reset rule, same reason.
    setRequestCorrelationId(null);
    // Review-fix round 1 — a new attempt starts with no in-flight evidence and
    // no settled grace. Without this the previous attempt's grace, frozen while
    // the envelope showed (the 1 s tick runs only while waiting), put the Retry
    // banner straight back up over the sync this click just started.
    resetInFlightRefs();
    setSettledPastGrace(false);
    setRetryFoundRunningSync(false);
    setPhase("kicking_off");
    setKickoffNonce((n) => n + 1);
  }, [resetInFlightRefs]);

  /**
   * ⚠️ 140.4-11 / SEAMRIM-07 — TRAP-4, RESTATED AS A PROPERTY.
   *
   * TRAP-4 is registered against a STALE premise: it pins its hazard to
   * "`/api/keys/sync` … denies codeless", which `140.3-10` closed. A literal
   * reading therefore concludes the trap is discharged — and that is exactly
   * the reasoning that left the members of this render unexamined. The trap
   * this render is actually held to is:
   *
   *   A terminal error render must not offer a destructive control as the SOLE
   *   affordance, nor place a retry beside one. This is a property of the
   *   RENDER, not of a code list — and `recoverable` is NOT a usable proxy for
   *   it, because `try_another_key` earns `recoverable` for codes whose only
   *   "retry" re-evaluates an identical gate.
   *
   * WHAT THIS REPLACED, AND WHY THE REPLACEMENT IS A DIFFERENT MECHANISM.
   * `140.3-10` shipped a hand-typed EXEMPTION roster (`GATE_DRAFT_GONE`);
   * `140.3-12` widened it to two (`+ VALIDATION_FAILED`). Eleven distinct codes
   * reach this render. Of the nine left outside the roster exactly ONE —
   * `GATE_NO_DATA_SOURCE` — had the destructive control as its SOLE route (the
   * other eight render `[Retry, destructive]`, a bad pairing but not a forced
   * choice). The count of genuine sole-control violations was 1, not 9, and
   * that one code's `actions` are BYTE-IDENTICAL to `GATE_DRAFT_GONE`'s — the
   * code the roster was written for. It was forgotten anyway, which is what a
   * roster does: the phase's measured coverage for a hand-typed allow-list is
   * 9/37 codes · 8/15 files · 2/3 codes. Partial by construction.
   *
   * So the decision is INVERTED rather than widened. The destructive control is
   * now EARNED by the code's own `actions` — the same source `buildEnvelope`
   * derives `recoverable` from — and there is no second list to forget to edit.
   * The earning action is the one that actually means *replace the key*:
   * `try_another_key`. A code whose actions are `start_fresh` / `request_call` /
   * `clear_and_retry` has not asked for a control that deletes the draft.
   *
   * THREE conditions, each load-bearing, each rejecting an easier version:
   *
   *   1. `keyReplacementIsEarned` — read off the code table, not off
   *      `recoverable`. `recoverable` is true for `clear_and_retry` too, so it
   *      would re-admit `SYNC_FAILED`, `RATE_LIMITED`, `KEY_NETWORK_TIMEOUT`,
   *      `GATE_ANALYTICS_FAILED`, `UNKNOWN` and `COMPOSITE_MEMBERSHIP_UNKNOWN`
   *      — the last of which is a code ABOUT COMPOSITES rendering the
   *      SINGLE-KEY destructive control.
   *   2. `compositeReviewIsAvailable` — the composite route destroys nothing
   *      (`onReviewKeys` is a pure step transition, WIZ-03), so it is offered
   *      unconditionally. It requires the prop to be PRESENT: without it the
   *      button falls back to `onTryAnotherKey`, which loses the composite
   *      review semantics (it returns to `connect_key` rather than the key
   *      list), so gating on `isComposite` alone would ship the wrong
   *      destination. It is NOT a destructiveness hazard: since 161-04
   *      `onTryAnotherKey` is a pure step transition and deletes nothing.
   *      (This previously read "it is destructive while wearing the
   *      non-destructive label" — false at HEAD.)
   *   3. The non-destructive `<Link>` renders ALWAYS, not as an else-branch.
   *      An either/or leaves `GATE_INSUFFICIENT_TRADES` and
   *      `GATE_INSUFFICIENT_DAYS` — which legitimately EARN key replacement and
   *      get no Retry (see below) — rendering the destructive button as their
   *      sole affordance, re-creating the very violation this closes one code
   *      over. "Never the sole affordance" is a claim about the whole control
   *      row, so the safe exit has to be unconditional.
   *
   * Referenced by NAME, never by line number: 140.2 comments falsified by
   * 140.3 commits are a measured class in this programme (7 of 17).
   */
  const errorActions: readonly WizardErrorAction[] = errorCode
    ? formatKeyError(errorCode).actions
    : [];
  /**
   * The composite "Review your keys" route is NON-destructive by construction
   * (WIZ-03: a pure step transition, no `handleDeleteDraft`, no fresh session),
   * so it needs no earning. The `Boolean(onReviewKeys)` term is the whole
   * safety of this line — see condition 2 above.
   */
  const compositeReviewIsAvailable = isComposite && Boolean(onReviewKeys);
  /**
   * ⚠️ CORRECTED AT 161-07. This block used to read: "`onTryAnotherKey` fires
   * `handleDeleteDraft()` in WizardClient: it DESTROYS the draft and every
   * `strategy_keys` member under it." That was true when written and 161-04 /
   * WIZERR-02 made it FALSE — the handler is now a pure step transition
   * (`setStep("connect_key")` + `persistPointer`, MEASURED at HEAD in
   * `WizardClient.tsx`, whose only production render of this step it is). The
   * sentence is replaced rather than left standing, because a comment claiming
   * this control is destructive is exactly what would make the next editor
   * strip `try_another_key` from a code that legitimately earns it — which is
   * how 161-07's own `GATE_SERIES_EXAMINED_REFUSED` would lose the only remedy
   * that can succeed for it.
   *
   * WHAT THE EARNING STILL MEANS, unchanged: `try_another_key` is the action
   * that means *replace the key*, so it is what puts a key-replacement control
   * on screen. A code whose actions are `start_fresh` / `request_call` /
   * `clear_and_retry` has not asked for one. Conditions 1–3 above are all still
   * live; only the destructiveness of condition 2's FALLBACK has changed, and
   * that fallback's label-vs-behaviour argument survives on its own terms (a
   * button reading "Review your keys" must not run the single-key path).
   */
  const keyReplacementIsEarned = errorActions.includes("try_another_key");
  const showKeyControl = compositeReviewIsAvailable || keyReplacementIsEarned;
  /**
   * ⚠️ `recoverable` SPLIT FROM "a kickoff retry will help" — the mislabel, not
   * a spurious flag.
   *
   * `onRetry` here is `handleKickoffRetry`, which re-runs the kickoff and then
   * re-evaluates an IDENTICAL gate. `GATE_INSUFFICIENT_TRADES` and
   * `GATE_INSUFFICIENT_DAYS` are `recoverable` — earned by `try_another_key`,
   * which is a genuine remedy — but the remedy is a different KEY, not a second
   * attempt at the same one. A Retry there promises the outcome can change when
   * nothing about the account has. So the handler is passed only when the code
   * asks for `clear_and_retry`, i.e. when the failure is transient.
   *
   * `ErrorEnvelope`'s `showRetry = recoverable && Boolean(onRetry)` is UNCHANGED
   * and does the rest — this is a decision about what this step passes, not a
   * change to a shared artefact. `RECOVERABLE_ACTIONS` and `buildEnvelope` are
   * deliberately untouched: `recoverable` still means "some action can help",
   * which is what the envelope's copy and its wait-countdown are keyed off.
   */
  const kickoffRetryCanChangeTheOutcome =
    errorActions.includes("clear_and_retry");

  // --- Rendering --------------------------------------------------------

  if (phase === "gate_failed" && errorEnvelope) {
    return (
      <section aria-labelledby="wizard-sync-heading">
        <h2
          id="wizard-sync-heading"
          className="font-sans text-h3 font-semibold text-text-primary"
        >
          {isComposite
            ? "We could not verify this composite"
            : "We could not verify this strategy"}
        </h2>
        <div className="mt-4">
          {/* ⚠️ The comment that stood here said the envelope names the
              offending member because "computation_error is server-scrubbed and
              already threaded via buildEnvelope → the GATE_ANALYTICS_FAILED
              cause gains 'Details: {computation_error}.' (zero new plumbing)".
              Both halves are now false, and the FIRST half was the mistake:
              scrubbing removes secrets, it does not turn an internal into user
              copy, and the column was carrying raw Python exception text.
              Phase 162 / HONEST-01 curates that column at its write boundary
              (migration 20260826120000) AND removes the appendix (UI-SPEC C-2),
              so the envelope's body is wizardErrors copy and nothing else. */}
          <WizardErrorEnvelope
            envelope={errorEnvelope}
            contactDraftId={strategyId}
            onRetry={
              kickoffRetryCanChangeTheOutcome ? handleKickoffRetry : undefined
            }
          />
        </div>
        <div className="mt-6 flex gap-3">
          {showKeyControl && (
            <Button
              type="button"
              onClick={
                compositeReviewIsAvailable && onReviewKeys
                  ? onReviewKeys
                  : onTryAnotherKey
              }
              data-testid="wizard-try-another-key"
            >
              {/* The label follows what the button DOES. Keying it off
                  `isComposite` alone put "Review your keys" on a click that
                  deletes the draft whenever `onReviewKeys` was absent. */}
              {compositeReviewIsAvailable ? "Review your keys" : "Try another key"}
            </Button>
          )}
          {/* UNCONDITIONAL — condition 3 above. Non-destructive, and it is the
              state's OWN fix line: "Start a new strategy from the strategies
              page." Navigating away destroys nothing, which is the property
              that matters both when the draft may still exist and simply not be
              ours to read, and when the only other control on the row deletes
              it. */}
          <ButtonLink
            href="/strategies"
            variant="ghost"
            data-testid="wizard-back-to-strategies"
          >
            Back to strategies
          </ButtonLink>
        </div>
      </section>
    );
  }

  if (phase === "passed" && snapshot && isComposite && snapshot.composite) {
    const composite = snapshot.composite;
    const memberCount = composite.members.length;
    // firstDay/lastDay = union of the per_key ACTUAL data days (min non-null
    // first_day / max non-null last_day). Omit the range clause when either is
    // absent (no-invented-data).
    const firstDays = composite.perKey
      .map((k) => k.first_day)
      .filter((d): d is string => d != null);
    const lastDays = composite.perKey
      .map((k) => k.last_day)
      .filter((d): d is string => d != null);
    const firstDay = firstDays.length > 0 ? firstDays.reduce((a, b) => (a < b ? a : b)) : null;
    const lastDay = lastDays.length > 0 ? lastDays.reduce((a, b) => (a > b ? a : b)) : null;
    const rangeClause =
      firstDay && lastDay ? `, ${formatDay(firstDay)} – ${formatDay(lastDay)}` : "";

    // activeWindow (the accent band) = the stitched ACTUAL data span, drawn over
    // the DECLARED bars. Null when either bound is absent — the gantt degrades.
    const activeWindow =
      firstDay && lastDay ? { start: firstDay, end: lastDay } : null;

    // Coverage gantt rows — DECLARED windows as bars, ordered by seq (defensive
    // re-sort so the render layer never depends on read order). TODAY closes an
    // open-ended window; inBlend=true for EVERY member (no auto-excluded state).
    // Two window conventions stay separate: these declared bars are half-open
    // `[start,end)`; the per_key attribution windows below are inclusive.
    const ganttToday = new Date().toISOString().slice(0, 10);
    const sortedMembers = [...composite.members].sort((a, b) => a.seq - b.seq);
    // R2-3: the declared `window_end` is HALF-OPEN (exclusive). The gantt's
    // `last` is the INCLUSIVE last day WITH data, so convert `end → end − 1 day`;
    // a still-live member (null `window_end`) keeps its open-ended treatment
    // (drawn through TODAY). Without this, adjacent disjoint windows overlap by
    // one day and contradict the correct inclusive attribution windows beside.
    const ganttLast = (m: (typeof sortedMembers)[number]): string =>
      m.windowEnd != null
        ? halfOpenEndToInclusiveLast(m.windowEnd)
        : ganttToday;
    const ganttSpans: CoverageSpan[] = sortedMembers.map((m) => ({
      first: m.windowStart,
      last: ganttLast(m),
    }));
    const ganttRows: CoverageTimelineRow[] = sortedMembers.map((m) => ({
      id: m.apiKeyId,
      name: memberDisplayName(m.seq, m.label, m.exchange),
      span: { first: m.windowStart, last: ganttLast(m) },
      inBlend: true,
    }));
    const ganttUnion = unionOf(ganttSpans);

    // Per-key attribution — signed contribution from the 89-01 pure helper on
    // the SERVED series (never a client re-stitch). Basis mirrors the server
    // branch VERBATIM via attributionBasisFromConfig. Exactly one call site
    // each (no duplicate derivation — one-spec discipline).
    const attributionBasis = attributionBasisFromConfig(
      composite.rawDenominatorConfig,
    );
    const attributionRows = partitionAttribution(
      composite.series,
      composite.perKey,
      attributionBasis,
    );
    const perKeyBySeq = new Map(composite.perKey.map((k) => [k.seq, k]));
    const memberBySeq = new Map(composite.members.map((m) => [m.seq, m]));
    // Reconciliation caption renders ONLY when the members' present days cover
    // the whole series — otherwise the "sums/compounds to the cumulative" claim
    // would not hold (fail-safe honesty; no-invented-data).
    const attributedDays = attributionRows.reduce((sum, r) => sum + r.days, 0);
    // R2-4: the count gate (`Σ member days == series.length`) is necessary but
    // NOT sufficient — corrupted `per_key` windows or a `.limit(20000)` series
    // truncation could satisfy it while the VALUE identity is false. Cheap
    // insurance: also reconstitute the composite return from the per-key
    // contributions (arithmetic Σ, or geometric Π(1+c)−1; a null no-data member
    // contributes 0 / factor 1) and epsilon-compare it to the SERVER's
    // cumulative_return. Suppress the "sums/compounds to the cumulative" claim
    // when they diverge (fail-safe honesty — never assert a false identity).
    const RECONCILE_EPSILON = 1e-4;
    const reconstitutedReturn =
      attributionBasis === "arithmetic"
        ? attributionRows.reduce((sum, r) => sum + (r.contribution ?? 0), 0)
        : attributionRows.reduce(
            (prod, r) => prod * (1 + (r.contribution ?? 0)),
            1,
          ) - 1;
    const cumulativeReturn = composite.cumulativeReturn;
    const valueReconciles =
      cumulativeReturn != null &&
      Number.isFinite(cumulativeReturn) &&
      Math.abs(reconstitutedReturn - cumulativeReturn) <= RECONCILE_EPSILON;
    const showReconciliationCaption =
      attributedDays === composite.series.length && valueReconciles;

    // Pre-submit warnings — gaps rendered VERBATIM from the server mask (the
    // client never recomputes gaps from windows) + amber DQ caveats. Both are
    // non-blocking; submit stays enabled on the passed path.
    const gapSpans = composite.gapSpans;
    const hasGaps = gapSpans.length > 0;
    const hasMtmCaveat = composite.mtmGatedReason != null;
    const hasBenchmarkCaveat = composite.benchmarkUnavailable;
    const hasDegradedMembers = composite.degradedMembers.length > 0;
    // 194.2 D-01: the short-record statement is `snapshot.figureNote` (D-15), not a caveat here.
    // Counting the raw `insufficient_window` flag would also open an EMPTY amber box on a record
    // whose only caveat was that flag.
    const hasDqCaveat = hasMtmCaveat || hasBenchmarkCaveat || hasDegradedMembers;
    const hasWarnings = hasGaps || hasDqCaveat;

    return (
      <section aria-labelledby="wizard-sync-heading">
        <h2
          id="wizard-sync-heading"
          className="font-sans text-h3 font-semibold text-text-primary"
        >
          Your verified composite factsheet is ready
        </h2>
        <p className="mt-2 text-body text-text-secondary">
          {memberCount} key{memberCount === 1 ? "" : "s"} stitched into one
          continuous track record{rangeClause}. Review the composite below and
          continue to add metadata.
        </p>

        {/* KeyPermissionBadge OMITTED on the composite branch (FLAG-3) — a
            single badge would show only the first member's scopes and mislead. */}

        <div className="mt-6">
          <FactsheetPreview
            strategyName={"Your draft composite"}
            metrics={snapshot.metrics}
            sparklineReturns={snapshot.sparkline}
            computedAt={snapshot.computedAt}
            verificationState="draft"
            figureNote={snapshot.figureNote}
          />
          <ViewFullFactsheetLink strategyId={strategyId} />
        </div>

        {/* Per-key attribution — signed contribution (89-01 partition), basis-
            honest, reconstitutes the composite cumulative. A real <table> per
            DESIGN.md data-density: no outer border, hairline row borders. */}
        <div className="mt-6">
          <p className="text-micro font-medium uppercase tracking-wider text-text-secondary">
            PER-KEY ATTRIBUTION
          </p>
          <table className="mt-2 w-full border-collapse text-left">
            <caption className="sr-only">
              Per-key attribution: each member key&rsquo;s data window, day
              count, and signed contribution to the composite cumulative return.
            </caption>
            <thead>
              <tr className="border-b border-border">
                <th
                  scope="col"
                  className="py-2 pr-4 text-caption font-medium text-text-secondary"
                >
                  #
                </th>
                <th
                  scope="col"
                  className="py-2 pr-4 text-caption font-medium text-text-secondary"
                >
                  Key
                </th>
                <th
                  scope="col"
                  className="py-2 pr-4 text-caption font-medium text-text-secondary"
                >
                  Data window
                </th>
                <th
                  scope="col"
                  className="py-2 pr-4 text-caption font-medium text-text-secondary"
                >
                  Days
                </th>
                <th
                  scope="col"
                  className="py-2 text-caption font-medium text-text-secondary"
                >
                  Contribution
                </th>
              </tr>
            </thead>
            <tbody>
              {attributionRows.map((row) => {
                const pk = perKeyBySeq.get(row.seq);
                const member = memberBySeq.get(row.seq);
                // Tier 1: actual reconstructed coverage when present. Tier 2:
                // the member's DECLARED entered window from strategy_keys (user-
                // entered metadata read from the DB, never invented) — so an
                // entered window never renders "—" behind a reconstructed
                // n_days=0. The Days column stays coverage-honest below. "live"
                // matches the wizard's open-ended (stillLive) vocabulary. Tier 3:
                // "—" only when no window was ever entered.
                // "live" is decided OUTSIDE the helper call: formatDay(null)
                // prints an em dash, which would erase an open window.
                const declaredEnd = member?.windowEnd
                  ? formatDay(member.windowEnd)
                  : "live";
                const windowText =
                  pk?.first_day && pk?.last_day
                    ? `${formatDay(pk.first_day)} – ${formatDay(pk.last_day)}`
                    : member?.windowStart
                      ? `${formatDay(member.windowStart)} – ${declaredEnd}`
                      : "—";
                const contributionClass = contributionToneClass(row.contribution);
                return (
                  <tr key={row.seq} className="border-b border-border">
                    <td className="py-2 pr-4 font-metric text-caption tabular-nums text-text-muted">
                      {row.seq}
                    </td>
                    <td className="py-2 pr-4 text-caption text-text-primary">
                      <span className="inline-flex items-center gap-2">
                        {memberDisplayName(
                          row.seq,
                          member?.label ?? null,
                          member?.exchange ?? null,
                        )}
                        <TrustTierLabel trustTier="api_verified" />
                      </span>
                    </td>
                    <td className="py-2 pr-4 font-metric text-caption tabular-nums whitespace-nowrap text-text-secondary">
                      {windowText}
                    </td>
                    <td className="py-2 pr-4 font-metric text-caption tabular-nums text-text-secondary">
                      {pk?.n_days ?? "—"}
                    </td>
                    <td
                      className={cn(
                        "py-2 font-metric text-caption tabular-nums",
                        contributionClass,
                      )}
                    >
                      {formatContribution(row.contribution)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {showReconciliationCaption && (
              <tfoot>
                <tr>
                  <td
                    colSpan={5}
                    className="pt-2 text-caption text-text-muted"
                  >
                    {attributionBasis === "arithmetic"
                      ? "Contributions sum to the composite cumulative return."
                      : "Contributions compound to the composite cumulative return."}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Coverage mini-gantt — the REUSED CoverageTimeline (never rebuilt),
            one row per member by seq, declared windows as bars + the stitched
            actual span as the accent band. Gaps are NOT drawn here (FLAG-5);
            the warnings list below owns gap display. */}
        <div className="mt-6">
          <CoverageTimeline
            rows={ganttRows}
            unionWindow={ganttUnion}
            activeWindow={activeWindow}
          />
        </div>

        {/* Pre-submit warnings — neutral gaps (server-authoritative) + amber DQ
            caveats. Non-blocking; both role="status" aria-live="polite". */}
        {hasWarnings && (
          <div className="mt-6">
            <p className="text-micro font-medium uppercase tracking-wider text-text-secondary">
              BEFORE YOU SUBMIT
            </p>
            {hasGaps && (
              <div
                role="status"
                aria-live="polite"
                className="mt-2 rounded-md border border-border bg-page px-4 py-3"
              >
                <p className="text-caption font-medium text-text-primary">
                  Coverage gaps ({composite.gapDayCount} days total)
                </p>
                <ul className="mt-2 space-y-1">
                  {gapSpans.map((gap) => (
                    <li
                      key={`${gap.start}-${gap.end}`}
                      className="font-metric text-caption tabular-nums text-text-muted"
                    >
                      {formatDay(gap.start)} → {formatDay(gap.end)} (
                      {inclusiveGapDays(gap.start, gap.end)} days). Your
                      composite shows this as a break, not zero returns.
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {hasDqCaveat && (
              <div
                role="status"
                aria-live="polite"
                className="mt-2 rounded-md border border-warning/30 bg-warning/5 px-4 py-3"
              >
                <p className="text-caption font-medium text-warning">
                  Data quality
                </p>
                <div className="mt-1 space-y-1 text-caption text-text-secondary">
                  {hasMtmCaveat && (
                    <p>
                      Mark-to-market view unavailable — {composite.mtmGatedReason}
                      .{" "}
                      {isOptionsCashWalletReason(composite.mtmGatedReason)
                        ? "The figures are on the cash-settlement basis."
                        : "Cash-settlement basis shown."}
                    </p>
                  )}
                  {hasBenchmarkCaveat && (
                    <p>Benchmark overlay unavailable for this period.</p>
                  )}
                  {hasDegradedMembers && (
                    <p>
                      {composite.degradedMembers
                        .map((d) => `Key ${d.seq} (${venueLabel(d.venue)})`)
                        .join(", ")}{" "}
                      could not be included —{" "}
                      {composite.degradedMembers.length > 1 ? "their" : "its"} data
                      is excluded from this composite.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mt-6 flex gap-3">
          <Button onClick={handleUseThisKey} data-testid="wizard-use-this-key">
            Use this composite and continue
          </Button>
          <Button
            variant="ghost"
            onClick={isComposite && onReviewKeys ? onReviewKeys : onTryAnotherKey}
            data-testid="wizard-try-another-key"
          >
            Review your keys
          </Button>
        </div>
      </section>
    );
  }

  if (phase === "passed" && snapshot) {
    return (
      <section aria-labelledby="wizard-sync-heading">
        <h2
          id="wizard-sync-heading"
          className="font-sans text-h3 font-semibold text-text-primary"
        >
          Your verified factsheet is ready
        </h2>
        <p className="mt-2 text-body text-text-secondary">
          {snapshot.tradeCount > 0 ? (
            <>
              {snapshot.tradeCount} trade{snapshot.tradeCount === 1 ? "" : "s"}{" "}
              detected across{" "}
              {snapshot.detectedMarkets.length > 0
                ? snapshot.detectedMarkets.join(", ")
                : "your account"}
              . Review the preview and continue to add metadata.
            </>
          ) : (
            // Ledger-backed / CSV strategies have no trades — their history is a
            // daily-return series (P72). Show the series length instead of a
            // "0 trades detected" line.
            <>
              {snapshot.csvRowCount} day{snapshot.csvRowCount === 1 ? "" : "s"} of
              returns detected. Review the preview and continue to add metadata.
            </>
          )}
        </p>

        {/*
          Sprint 5 Task 5.8: informational scope badge. The route-level gate
          in /api/keys/validate-and-encrypt (line 26) already blocked any key
          with trade/withdraw before we got here, so by definition this should
          render Read ✓ / Trade ✗ / Withdraw ✗. The badge surfaces it for
          allocator confidence and confirms scopes haven't drifted.
        */}
        {apiKeyId && (
          <div className="mt-6">
            <KeyPermissionBadge apiKeyId={apiKeyId} />
          </div>
        )}

        <div className="mt-6">
          <FactsheetPreview
            strategyName={"Your draft strategy"}
            subtitle={
              snapshot.detectedMarkets.length > 0
                ? `Detected: ${snapshot.detectedMarkets.join(", ")}`
                : undefined
            }
            metrics={snapshot.metrics}
            sparklineReturns={snapshot.sparkline}
            computedAt={snapshot.computedAt}
            verificationState="draft"
            figureNote={snapshot.figureNote}
          />
          {/* ABOVE the CTA row below (UI-SPEC:120) — a preview affordance
              subordinate to the step's primary action, so it must not sit in
              the button row and must not compete as a second Button. */}
          <ViewFullFactsheetLink strategyId={strategyId} />
        </div>

        <div className="mt-6 flex gap-3">
          <Button onClick={handleUseThisKey} data-testid="wizard-use-this-key">
            Use this key and continue
          </Button>
          <Button
            variant="ghost"
            onClick={isComposite && onReviewKeys ? onReviewKeys : onTryAnotherKey}
            data-testid="wizard-try-another-key"
          >
            Try another key
          </Button>
        </div>
      </section>
    );
  }

  // Default: kicking_off / waiting_for_complete (spinner + elapsed)
  const elapsedSeconds = Math.floor(elapsedMs / 1000);
  const showSlowHint = elapsedMs >= SLOW_HINT_MS;
  const showWarn = elapsedMs >= WARN_THRESHOLD_MS;
  const showRetry = elapsedMs >= RETRY_THRESHOLD_MS;
  // F-3 — the queue is auto-retrying during a `failed_retry` backoff; a manual
  // re-POST would INSERT A SECOND job (the partial-unique index + in-flight
  // SELECT both EXCLUDE `failed_retry`), so suppress the manual Retry and relabel
  // honestly. Only actionable when the route surfaces the status (channel alive).
  const isAutoRetrying = syncProgress?.jobStatus === "failed_retry";
  // F-1 — the amber recoverable "taking longer" banner (route stall OR the SF-1
  // backstop OR a kickoff that enqueued nothing). Computed once so the red
  // Error-severity `showRetry` block can be suppressed when it is up: rendering
  // both at t≈15min stacks two near-duplicate banners with contradicting
  // severity (red "leave this page" vs amber "retry safely").
  //
  // 154-08 / TWIN-2 — THE `isComposite &&` CONJUNCT THAT STOOD HERE IS GONE.
  // The banner markup, its testid, its role="status" and its Retry handler all
  // already existed; the SF-1 backstop clock already ticked for single-key
  // strategies (nothing about `stallBackstop` was ever composite-aware). One
  // conjunct withheld the ONLY exit from `waiting_for_complete` from exactly the
  // users who had no other one — which is M1, the reason the 2026-08-04 stall
  // was UNBOUNDED rather than merely wrong, and why the founder's only available
  // action was to re-run a chain that had already succeeded, three times.
  //
  // 2026-09-24 — RETRY ONLY WHEN THE SERVER SAYS ONE IS NEEDED. Each arm is a
  // server fact, or the absence of any in-flight evidence:
  //   - the route reports a stalled stitch (`stalled`);
  //   - real reads have said NOTHING is in flight for the whole grace while
  //     the analytics status is still not computed (a failed or finished chain
  //     that produced no factsheet, or a chain that never started);
  //   - the kickoff said it queued nothing, and no read says a job is running;
  //   - the wall-clock backstop, which itself fires only with no in-flight
  //     evidence (see the 1 s tick).
  // A long chain the server says is running shows none of them, however long.
  const settledWithoutComplete =
    settledPastGrace && !isComputedAnalytics(computationStatus);
  //   - the in-flight trust ceiling: reads still say a job is in flight, but
  //     the status has been frozen for `IN_FLIGHT_TRUST_CEILING_MS`, which is
  //     longer than any healthy chain (review-fix round 1).
  const showInterruptedBanner =
    syncProgress?.stalled === true ||
    stallBackstop ||
    inFlightTrustExpired ||
    settledWithoutComplete ||
    (kickoffEnqueuedNothing && !serverSaysInFlight);
  // 154-08 / UI-SPEC State Contract 3 — the amber "we are recomputing" block.
  // It requires BOTH halves: the arm is repolling an empty series AND the
  // in-flight datum agrees that a job is still working. Without the second half
  // the screen would claim a recomputation it has no evidence for; with only the
  // first it would say nothing at all. When the evidence is absent the repoll
  // state falls back to the interrupted-banner path above (via the same SF-1
  // patience clock every other stuck wait uses) — no third exit was invented.
  const showRecomputing =
    seriesRecomputing && isJobInFlight(syncProgress?.jobStatus ?? null);
  // ⛔ "Fetching trades…" / "Trades are being downloaded…" are claims about the
  // PRESENT (UI-SPEC §2), and both of the states above are states in which the
  // claim is known to be false: the backstop fired because nothing has advanced
  // for the whole patience budget, the kickoff said outright that it queued
  // nothing, and a repoll under a TERMINAL analytics status is not a crawl. The
  // ladder below is otherwise byte-unchanged — no line was re-copywritten, and
  // nothing new was authored to replace it. The elapsed counter stays, because
  // elapsed time is the one thing this screen still knows.
  const inFlightClaimIsCurrent = !showInterruptedBanner && !showRecomputing;

  return (
    <section aria-labelledby="wizard-sync-heading">
      <h2
        id="wizard-sync-heading"
        className="font-sans text-h3 font-semibold text-text-primary"
      >
        {isComposite
          ? "Stitching your composite track record"
          : "Computing your verified factsheet"}
      </h2>
      <p className="mt-2 text-body text-text-secondary">
        {isComposite
          ? "We are reconstructing each key's history and stitching them into one continuous track. Usually takes 20–40 seconds."
          : "We are fetching your trade history from the exchange and computing risk metrics. Usually takes 15–30 seconds."}
      </p>

      <div className="mt-6 rounded-md border border-border bg-page px-4 py-3">
        <div className="flex items-center gap-3">
          {/* The dot pulses to say "work is happening". It renders under the
              same condition as the sentence beside it, for the same reason. */}
          {/* 2026-09-24 — a stage label ALWAYS shows while polling. When the
              in-flight claim is not current (the banner or the recomputing
              block is up), the row says only what is true, that the screen is
              still checking, instead of rendering empty beside the counter. */}
          {!inFlightClaimIsCurrent && (
            <p
              className="text-body font-medium text-text-primary"
              data-testid="wizard-sync-stage-label"
            >
              Checking for progress…
            </p>
          )}
          {inFlightClaimIsCurrent && (
            <>
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
              <p
                className="text-body font-medium text-text-primary"
                data-testid="wizard-sync-stage-label"
              >
                {computationStatus === "failed"
                  ? "Sync reported a failure"
                  : phase === "kicking_off"
                    ? "Contacting exchange..."
                    : isComposite
                      ? computationStatus === "computing"
                        ? "Trades are being processed…"
                        : "Trades are being downloaded…"
                      : computationStatus === "computing"
                        ? "Computing analytics..."
                        : "Fetching trades..."}
              </p>
            </>
          )}
          <span className="ml-auto font-metric text-caption tabular-nums text-text-muted">
            {elapsedSeconds}s
          </span>
        </div>

        {isComposite &&
          syncProgress?.memberProgress &&
          syncProgress.memberProgress.length > 0 && (
            <ul
              data-testid="wizard-member-progress"
              className="mt-3 space-y-1.5 border-t border-border pt-3"
            >
              {[...syncProgress.memberProgress]
                .sort((a, b) => a.seq - b.seq)
                .map((m) => {
                  const identity =
                    m.label ??
                    (m.exchange ? venueLabel(m.exchange) : null);
                  return (
                    <li
                      key={m.seq}
                      data-testid={`member-progress-${m.seq}`}
                      className="flex items-center justify-between gap-3 text-caption"
                    >
                      <span className="text-text-secondary">
                        {`Key ${m.seq}`}
                        {identity ? ` — ${identity}` : ""}
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center font-medium",
                          MEMBER_STATUS_CHIP_CLASS[m.status],
                        )}
                      >
                        {m.status === "in_process" && (
                          <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                        )}
                        {MEMBER_STATUS_LABEL[m.status]}
                      </span>
                    </li>
                  );
                })}
            </ul>
          )}

        {showSlowHint && !showWarn && (
          <p className="mt-2 text-caption text-text-muted">
            First sync of the day can take up to 45 seconds while the analytics
            service wakes up.
          </p>
        )}

        {showWarn && !showRetry && (
          <p className="mt-2 text-caption text-warning">
            This is a data-heavy operation and can take up to 15 minutes for
            large accounts with a long history. Your draft is saved.
          </p>
        )}

        {showRetry && !showInterruptedBanner && (
          <div className="mt-2 space-y-2">
            <p className="text-caption text-negative">
              Sync is taking much longer than expected. You can leave this page
              and come back — the draft is saved.
            </p>
          </div>
        )}
      </div>

      {/* 154-08 / STALE-01b — UI-SPEC State Contract 3. The verdict the gate
          would have rendered is NOT CURRENT while the series it reads is being
          replaced, so the screen says what is true instead: a recomputation is
          under way. Amber, because the system is handling it — the semantic
          gate is that RED renders only on a verdict that IS current, and a red
          refusal computed from a mid-delete table is precisely the defect. An
          inline branch, cloning the `wizard-sync-interrupted` banner's shape
          verbatim (role="status", same tokens) rather than a new component. No
          count from the stale row is shown: the Numbers Contract forbids a
          stale number presented as fresh, and there is no number here we could
          currently know. */}
      {showRecomputing && (
        <div
          data-testid="wizard-sync-recomputing"
          role="status"
          className="mt-4 rounded-md border border-warning/40 bg-warning/5 px-4 py-3"
        >
          <p className="text-body font-medium text-text-primary">
            {/* A JS string, not JSX text, so the apostrophe stays a literal
                apostrophe rather than an `&apos;` entity — the copy is
                grep-checkable against the UI-SPEC exactly as written there. */}
            {"Recomputing this strategy's analytics"}
          </p>
          <p className="mt-1 text-caption text-text-secondary">
            The previous result is out of date and is being recalculated. This
            screen updates when it finishes — your draft is saved.
          </p>
        </div>
      )}

      {/* PROG-03 / SF-1 — distinct, recoverable "taking longer" state. Shows
          when the route stall channel fires (`syncProgress.stalled`,
          job-heartbeat-derived) OR the elapsed-patience BACKSTOP fires
          (`stallBackstop`: computation_status unchanged past RETRY_THRESHOLD_MS)
          — so a genuine stall is NEVER an indefinite hang even when the cosmetic
          sync-progress channel is dead. The backstop respects RT-1: a re-stitch
          that resets analytics to pending CHANGES the status and resets the
          stall clock, so it is not inferred from a status regression. Renders
          ALONGSIDE the spinner card — polling continues, the job may
          self-recover via the watchdog reclaim. Amber = recoverable, not red.
          When up, it SUPPRESSES the red `showRetry` Error block above (F-1) —
          exactly one banner renders for a stuck composite. */}
      {showInterruptedBanner && (
        <div
          data-testid="wizard-sync-interrupted"
          role="status"
          className="mt-4 rounded-md border border-warning/40 bg-warning/5 px-4 py-3"
        >
          <p className="text-body font-medium text-text-primary">
            This sync is taking longer than expected
          </p>
          {isAutoRetrying ? (
            // F-3 — the queue is AUTO-RETRYING (`failed_retry` backoff). A manual
            // re-POST would INSERT A SECOND stitch (the partial-unique index +
            // the in-flight SELECT both EXCLUDE `failed_retry`), so relabel
            // honestly and suppress the manual Retry — the job retries on its own.
            <p
              className="mt-1 text-caption text-text-secondary"
              data-testid="wizard-sync-auto-retrying"
            >
              The sync is retrying automatically — no action needed.
            </p>
          ) : retryFoundRunningSync ? (
            // Round-2 review — the last Retry was answered WIZARD_DUPLICATE: the
            // server refused a new sync because one is running. Another Retry
            // would be refused the same way, so none is rendered until a read
            // says nothing is in flight.
            <p
              className="mt-1 text-caption text-text-secondary"
              data-testid="wizard-sync-already-running"
            >
              A sync is already running. This screen updates when it finishes.
            </p>
          ) : serverSaysInFlight ? (
            // Round-2 review — reads say a job is in flight (the in-flight
            // ceiling, or a stalled stitch), so the server's resync guard would
            // refuse a Retry. Say only what is known and render no control
            // the server would not act on.
            <p
              className="mt-1 text-caption text-text-secondary"
              data-testid="wizard-sync-maybe-stuck"
            >
              A sync is still queued or running on our side; it may be stuck.
            </p>
          ) : (
            <>
              <p className="mt-1 text-caption text-text-secondary">
                You can retry safely — a healthy run already in progress is
                unaffected.
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={handleRetrySync}
                disabled={retrying}
                className="mt-3"
                data-testid="wizard-sync-retry"
              >
                {retrying ? "Retrying…" : "Retry sync"}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
