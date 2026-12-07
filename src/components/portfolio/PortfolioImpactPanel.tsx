"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  SimulatorCandidate,
  SimulatorDeltas,
  TimeSeriesPoint,
} from "@/lib/types";
import { DELTA_UNITS } from "@/lib/api/simulatorSchema";
import { Term } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";
import type { SimulatorResponseOk } from "@/lib/api/simulatorSchema";
import { ErrorResponseSchema } from "@/lib/api/errorSchema";
import { dateMapStrict } from "@/lib/keys";
// 140.3-01 / TS-05 — the ONE seam-envelope discriminator (140.2-06).
//
// ⚠️ LOAD-BEARING IMPORT PATH. This is a `"use client"` component, so whatever
// it imports ships to the BROWSER. `@/lib/seam-discriminator` is the
// dependency-free leaf — zero imports, zero env reads, zero module-load side
// effects, enforced by `src/lib/seam-discriminator.purity.test.ts`. Do NOT
// "simplify" this to `@/lib/analytics-client` or `@/lib/resilient-fetch`:
// either re-export drags `@upstash/redis`, `@upstash/ratelimit` and a top-level
// `Redis.fromEnv()` singleton into the bundle for every user.
import { seamErrorCode, seamHumanMessage } from "@/lib/seam-discriminator";
import { parseRetryAfterSeconds } from "@/lib/retry";
import { formatFixedSigned, signTone } from "@/lib/factsheet/display-sign";
import {
  figureRecord,
  figureSpan,
  gateDelta,
  gatedValue,
  widenedShortNote,
  widenedWithheldReason,
  type FigureRecord,
  type FigureState,
} from "@/lib/figure-gate";

interface PortfolioImpactPanelProps {
  portfolioId: string;
  candidateStrategyId: string;
  candidateName: string;
  onClose: () => void;
}

type FetchState =
  | { kind: "loading" }
  | { kind: "error"; message: string; retryAfter?: number }
  | { kind: "success"; data: SimulatorCandidate };

export function PortfolioImpactPanel({
  portfolioId,
  candidateStrategyId,
  candidateName,
  onClose,
}: PortfolioImpactPanelProps) {
  const [state, setState] = useState<FetchState>({ kind: "loading" });
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = "portfolio-impact-panel-title";
  const descriptionId = "portfolio-impact-panel-description";
  const [attempt, setAttempt] = useState(0);

  // A different portfolio or candidate starts a fresh simulation: show loading
  // during render (the React "adjust state while rendering" shape), so the
  // effect below never sets state synchronously.
  const requestKey = `${portfolioId}|${candidateStrategyId}`;
  const [prevRequestKey, setPrevRequestKey] = useState(requestKey);
  if (prevRequestKey !== requestKey) {
    setPrevRequestKey(requestKey);
    setState({ kind: "loading" });
  }

  // react-hooks/set-state-in-effect: the effect owns the AbortController and
  // fetches, setting state only after an await. Cleanup aborts a superseded
  // request. Retry sets loading in the handler and bumps `attempt`.
  function retryImpact() {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    async function run() {
      try {
        const res = await fetch("/api/simulator", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            portfolio_id: portfolioId,
            candidate_strategy_id: candidateStrategyId,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          // F5 (M-0967/L-0060): validate the error body against the shared
          // ErrorResponseSchema so `body` is typed (not `any`). A non-string
          // `error` (e.g. `{ error: { nested } }`) fails the parse and yields an
          // empty body → the cascade below falls back to static copy instead of
          // coercing an object to "[object Object]". H-1127's multi-key read and
          // B20's retryAfter precedence are preserved unchanged.
          const raw = await res
            .json()
            .catch(() => ({ error: "Simulation failed" }));
          // 140.3-01 / TS-05 — READ THE RAW BODY FIRST, ABOVE THE SCHEMA.
          //
          // ⚠️ THIS ORDER IS THE WHOLE FIX, and it is why three documents were
          // wrong to call this file the fix-shape template (correction C-3).
          // `/api/simulator` is a seam route, so a deliberate 4xx/5xx arrives as
          // the nested `service_error` envelope `{detail: {code, dependency,
          // retryable, detail}}`. `ErrorResponseSchema` declares
          // `detail: z.string().optional()`, so that body FAILS `safeParse`
          // outright and the `{}` fallback below discards `error`, `retryAfter`
          // and `detail` TOGETHER — the entire error body, two lines before the
          // `typeof body.detail` cascade could ever look at it. The user got
          // "HTTP 500".
          //
          // The schema is NOT widened to fix this. It has exactly one production
          // consumer (this file), and widening an error-body schema for one
          // consumer is the documented Pitfall-3 hazard — its `{}` fallback is
          // correct for the `{error, retryAfter}` fields it was designed for.
          // Reading the raw body through the leaf first closes the class without
          // touching a shared schema.
          const seamCode = seamErrorCode(raw);
          const seamMessage = seamHumanMessage(raw);
          const parsedError = ErrorResponseSchema.safeParse(raw);
          const body = parsedError.success ? parsedError.data : {};
          // H-1127: error bodies do not always use `{ error }`. The Python
          // service raises HTTPException with `detail`; other layers forward
          // `message`. Read all three common keys so the real, actionable backend
          // explanation reaches the user instead of an opaque "HTTP 500". Coerce
          // to string so a nested/object value can't render as "[object Object]".
          //
          // 140.3-01: the leaf's result takes PRECEDENCE when it is non-null; the
          // three-key cascade stays as the fallback for non-seam bodies (this
          // component's own `{error: "Simulation failed"}` catch value, a
          // platform `{message}`, an edge 5xx).
          const serverMessage =
            seamMessage ??
            (typeof body.error === "string"
              ? body.error
              : typeof body.detail === "string"
                ? body.detail
                : typeof body.message === "string"
                  ? body.message
                  : undefined);
          if (serverMessage === undefined) {
            // Surface contract drift: neither the seam discriminator NOR the
            // three-key cascade could read a human string, so we're falling back
            // to "HTTP <code>". Kept, not deleted (TRAP-9) — it is a live
            // drift signal — but RE-POINTED: `serverMessage === undefined`
            // now implies the LEAF also returned null, so a recognised seam
            // envelope no longer trips it. `seamCode` is logged because a body
            // that carried a machine code but no readable sentence is a
            // DIFFERENT drift from a body that carried neither, and an operator
            // cannot tell them apart from the status alone.
            console.error(
              "[PortfolioImpactPanel] unrecognized error body shape",
              { status: res.status, seamCode, body },
            );
          }
          // B20: the route's own body.retryAfter takes precedence; otherwise parse
          // the Retry-After header through the shared primitive. This adds HTTP-date
          // handling — the old raw `Number()` produced NaN for a date-form header,
          // left the Retry button ENABLED, and a re-click just re-429'd. This value
          // is ADVISORY (disables the Retry button + drives the countdown), so it is
          // intentionally NOT clamped — a 42-minute server wait must show as 42 min.
          //
          // 140.3-09 / SEAMUX-06 (B-23) — READ UNGATED, ABOVE THE STATUS BRANCH.
          //
          // This read used to sit INSIDE the throttle-status branch below. (That
          // branch's condition is deliberately NOT reproduced in this comment: the
          // acceptance check proving the read was hoisted OUT of it brackets the
          // block by matching that very condition, so spelling it here would
          // silently re-extend the range over these lines and make the check pass
          // on an untouched tree. Same trap the permissions route documents.)
          //
          // `/api/simulator` publishes `Retry-After` on its 503 arms too — the
          // breaker short-circuit (`String(err.retryAfterS)`) and the fail-CLOSED
          // limiter-misconfigured arm — and every one of those waits was
          // discarded, because a 503 never entered the block that did the reading.
          // The user got a bare error with an enabled Retry button during an
          // outage whose length the server had already told us. Status decides the
          // COPY below; it must not decide whether we are willing to hear a wait
          // at all.
          const headerSec = parseRetryAfterSeconds(res.headers);
          const retryAfter =
            typeof body.retryAfter === "number"
              ? body.retryAfter
              : (headerSec ?? undefined);
          if (res.status === 429) {
            if (!controller.signal.aborted) {
              setState({
                kind: "error",
                message: serverMessage ?? "Too many simulations. Try again later.",
                retryAfter,
              });
            }
            return;
          }
          if (retryAfter !== undefined) {
            // A non-429 that advertised a wait — in practice the breaker's 503.
            // Surfaced as the SAME error state the 429 path uses so the advisory
            // countdown and the disabled Retry control come along, but with this
            // status's own server-supplied copy rather than the throttle sentence.
            //
            // Logged here because this arm returns instead of throwing, so the
            // outer catch's operator log never sees it — and a breaker trip is
            // exactly the failure an operator needs in the console (Rule 12).
            console.error(
              "[PortfolioImpactPanel] simulate impact failed with an advertised wait",
              { status: res.status, retryAfter, seamCode },
            );
            if (!controller.signal.aborted) {
              setState({
                kind: "error",
                message: serverMessage ?? `HTTP ${res.status}`,
                retryAfter,
              });
            }
            return;
          }
          throw new Error(serverMessage ?? `HTTP ${res.status}`);
        }

        const data = (await res.json()) as SimulatorCandidate;
        if (!controller.signal.aborted) {
          setState({ kind: "success", data });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // M-0969: every caught error must be observable to operators — the user
        // sees the (friendly) state, but without this log the operator only ever
        // gets a screenshot. Log first, then translate to user copy.
        console.error("[PortfolioImpactPanel] simulate impact failed", err);
        if (!controller.signal.aborted) {
          // M-0969: don't surface raw, browser-specific failure strings as user
          // copy. `fetch` network failures throw a TypeError ("Failed to fetch" /
          // "Load failed" / "NetworkError…"); a malformed success body throws a
          // SyntaxError from res.json() ("Unexpected token < in JSON…"). Map both
          // to actionable copy. Errors we threw deliberately above (the non-OK
          // branch's `new Error(serverMessage)`) are plain Errors and keep their
          // already-curated, server-provided message.
          const message =
            err instanceof TypeError
              ? "Network error — check your connection and retry."
              : err instanceof SyntaxError
                ? "The server returned an unexpected response. Please retry."
                : err instanceof Error
                  ? err.message
                  : "Failed to simulate impact.";
          setState({ kind: "error", message });
        }
      }
    }
    void run();
    return () => controller.abort();
  }, [portfolioId, candidateStrategyId, attempt]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  // 194 D-15: the same gate (`gateSimulatorDeltas`) feeds the chip, the note and this announcement.
  const announcement =
    state.kind === "success" && state.data.status === "ok"
      ? buildDeltaAnnouncement(gateSimulatorDeltas(state.data))
      : "";

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/20" aria-hidden="true" />

      {/* Panel */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative z-10 flex h-full w-full max-w-md flex-col bg-surface shadow-elevated focus:outline-none"
        style={{ animation: "slideInRight 250ms ease-out" }}
      >
        {/* Header */}
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="truncate text-body font-semibold text-text-primary"
            >
              Simulate impact: {candidateName}
            </h2>
            <p
              id={descriptionId}
              className="mt-1 text-caption leading-relaxed text-text-muted"
            >
              Preview how adding this strategy would shift your allocation&rsquo;s
              Sharpe, drawdown, correlation and concentration.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="shrink-0 rounded-md p-1 text-text-muted transition-colors hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        {/* Live region for delta announcements — screen-reader only. */}
        <div role="status" aria-live="polite" className="sr-only">
          {announcement}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {state.kind === "loading" && <LoadingSkeleton />}
          {state.kind === "error" && (
            <ErrorState
              message={state.message}
              onRetry={retryImpact}
              retryAfter={state.retryAfter}
            />
          )}
          {state.kind === "success" && state.data.status !== "ok" && (
            <NonOkState data={state.data} />
          )}
          {state.kind === "success" && state.data.status === "ok" && (
            <SuccessBody data={state.data} />
          )}
        </div>
      </div>

      <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
      `}</style>
    </div>
  );
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

function LoadingSkeleton() {
  return (
    <div className="space-y-4" aria-label="Loading allocation impact">
      <div className="grid grid-cols-2 gap-2">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-lg border border-border bg-surface px-3 py-3"
          >
            <div className="mb-2 h-3 w-16 animate-pulse rounded bg-border" />
            <div className="h-5 w-20 animate-pulse rounded bg-border" />
          </div>
        ))}
      </div>
      <div className="h-40 w-full animate-pulse rounded-lg border border-border bg-page" />
    </div>
  );
}

function ErrorState({
  message,
  onRetry,
  retryAfter,
}: {
  message: string;
  onRetry: () => void;
  retryAfter?: number;
}) {
  // When the server tells us to wait (429 Retry-After), disable retry for
  // that duration. A re-click would just re-hit the limiter and fail again.
  const isRateLimited =
    typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0;
  return (
    <div
      className="rounded-lg border border-negative/20 bg-negative/5 px-4 py-3"
      role="alert"
    >
      <p className="text-small text-negative">{message}</p>
      {isRateLimited && (
        <p className="mt-1 text-caption text-negative/80">
          Try again in {formatRetryAfter(retryAfter)}.
        </p>
      )}
      <button
        type="button"
        onClick={onRetry}
        disabled={isRateLimited}
        className="mt-2 rounded-md border border-negative/30 bg-surface px-3 py-1 text-caption font-medium text-negative transition-colors hover:bg-negative/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-negative disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-surface"
      >
        Retry
      </button>
    </div>
  );
}

function formatRetryAfter(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.ceil(seconds))}s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  return `${hours}h`;
}

function NonOkState({ data }: { data: SimulatorCandidate }) {
  const copy =
    data.status === "insufficient_data"
      ? "Not enough overlapping history to simulate this candidate. Requires at least 30 trading days of overlap with your allocation."
      : data.status === "already_in_portfolio"
        ? "This strategy is already in your allocation, so the ADD scenario doesn't apply."
        : "Your allocation has no strategies yet. Add at least one strategy before simulating impact.";
  return (
    <div className="rounded-lg border border-border bg-page px-4 py-3">
      <p className="text-small text-text-secondary">{copy}</p>
    </div>
  );
}

function SuccessBody({ data }: { data: SimulatorResponseOk }) {
  // NEW-C11-05: belt-and-suspenders guard for future schema relaxation.
  //
  // I3 review note: the SimulatorOkBranch refine already hard-rejects
  // `overlap_days < 30` at parse time, so in the current schema this branch
  // is unreachable for the `overlap_days < 30` arm. If the schema parse
  // throws (degenerate producer response), the caller catches and renders the
  // generic error state — it never reaches SuccessBody at all.
  //
  // This guard is intentionally retained as belt-and-suspenders: if the
  // ok-branch refine is ever relaxed or a future schema migration widens the
  // accepted range, this runtime check prevents a degenerate parsed row from
  // rendering ±0 chips as a confident projection. The `allDeltasNull` arm
  // catches a future case where all metrics fail to compute but the schema
  // still emits `status:"ok"` (today impossible under the refine).
  const allDeltasNull =
    data.deltas.sharpe_delta === null &&
    data.deltas.dd_delta === null &&
    data.deltas.corr_delta === null &&
    data.deltas.concentration_delta === null;
  if (data.overlap_days < 30 || allDeltasNull) {
    return (
      <div className="rounded-lg border border-border bg-page px-4 py-3">
        <p className="text-small text-text-secondary">
          Not enough overlapping history to compute reliable projections.
          Requires at least 30 trading days of overlap with your allocation.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      {data.partial_history && (
        <PartialHistoryBanner overlapDays={data.overlap_days} />
      )}
      <DeltaHero gated={gateSimulatorDeltas(data)} />
      <EquityOverlay
        current={data.equity_curve_current}
        proposed={data.equity_curve_proposed}
      />
    </div>
  );
}

// NEW-C11-04: window alignment (NEW-C11-03, simulator_scoring.py) HAS shipped —
// both current_* and proposed_* metrics are now scored over the SAME intersection
// (overlap) window (see simulator_scoring "the deltas are window-coincident"). The
// prior banner copy ("Current metrics use your full history; proposed use the
// shorter overlap window. Deltas mix two different periods") is now factually
// FALSE and would erode trust in correct numbers. The only remaining caveat is
// sample size: the comparison window is short (overlapDays), so the deltas are
// comparable but based on limited history.
function PartialHistoryBanner({ overlapDays }: { overlapDays: number }) {
  return (
    <div
      className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-caption text-warning"
      role="note"
    >
      <strong className="font-medium">Partial history:</strong>{" "}
      the candidate has only {overlapDays} overlapping trading days with your
      allocation. Both current and proposed metrics are measured over this
      shorter overlap window, so they are comparable but based on limited
      history — treat them as directional signals, not precise measurements.
    </div>
  );
}

// ---------------------------------------------------------------------------
// DeltaHero
// ---------------------------------------------------------------------------

type DeltaChip = {
  key: string;
  label: string;
  // 201 D-01: the registry term this label names, when it has one (Concentration has none).
  term?: TermKey;
  // NEW-C11-01: null = not computable (operand metric was None upstream).
  value: number | null;
  format: "ratio" | "percent";
  hint: string;
  // 194 D-15: when present, replaces the not-computable title (the withheld reason).
  reason?: string;
};

/**
 * 194 D-11 as superseded by D-15 (2026-11-07): the simulator's deltas with `sharpe_delta`
 * gated. Both books are scored over the SAME aligned window, so ONE record (first and last
 * curve date, `overlap_days` observations, the producer's `annualization_periods`) describes
 * both sides and is judged with `gateDelta(record, record, span)`. Only `sharpe_delta` is
 * annualized; MaxDD, Correlation and Concentration pass through untouched. Nothing is
 * recomputed or rescaled here: the producer's value is shown or withheld.
 *
 * `annualization_periods` absent (an analytics deploy older than 194) has no record and so no
 * risk clock to judge the Sharpe change by. It is WITHHELD, not shown ungated (review SFH-M3):
 * an ungated chip would print a figure on a record the gate never saw. `record` stays null and
 * the reason is `SHARPE_DELTA_UNAVAILABLE`.
 */
export interface GatedSimulatorDeltas {
  deltas: SimulatorDeltas;
  state: FigureState;
  record: FigureRecord | null;
  /** Calendar days from the first to the last curve date; null when unknown. */
  spanDays: number | null;
}

export const SHARPE_DELTA_UNAVAILABLE = "Sharpe change is temporarily unavailable. Reload to retry.";

/** Why the Sharpe change is withheld: the record's reason, or the unavailable line when there is no record. */
function sharpeWithheldReason(gated: GatedSimulatorDeltas): string {
  return gated.record !== null
    ? widenedWithheldReason("delta", gated.record)
    : SHARPE_DELTA_UNAVAILABLE;
}

export function gateSimulatorDeltas(data: SimulatorResponseOk): GatedSimulatorDeltas {
  const periods = data.annualization_periods;
  if (periods === undefined) {
    return {
      deltas: { ...data.deltas, sharpe_delta: null },
      state: "withheld",
      record: null,
      spanDays: null,
    };
  }
  // Both curves cover the same aligned window; read the union so one empty curve
  // cannot hide the span. ISO dates compare lexically.
  const dates = [...data.equity_curve_current, ...data.equity_curve_proposed].map((p) => p.date);
  const seriesStart = dates.length > 0 ? dates.reduce((a, b) => (a < b ? a : b)) : null;
  const seriesEnd = dates.length > 0 ? dates.reduce((a, b) => (a > b ? a : b)) : null;
  const record = figureRecord({
    seriesStart,
    seriesEnd,
    headlineSince: null,
    observations: data.overlap_days,
    periodsPerYear: periods,
  });
  const spanDays = figureSpan({ seriesStart, seriesEnd });
  const state = gateDelta(record, record, spanDays);
  return {
    deltas: { ...data.deltas, sharpe_delta: gatedValue(data.deltas.sharpe_delta, state) },
    state,
    record,
    spanDays,
  };
}

/** The one muted line under the hero: the withheld reason, or the short-window note. */
function annualizationNote(gated: GatedSimulatorDeltas): string | null {
  if (gated.state === "withheld") return sharpeWithheldReason(gated);
  if (gated.record === null) return null;
  if (gated.state === "short" && gated.spanDays !== null) {
    return widenedShortNote("delta", gated.spanDays);
  }
  return null;
}

// NEW-C11-06: read units from DELTA_UNITS (single source of truth in simulatorSchema.ts)
// so this table and buildDeltaAnnouncement can't drift independently.
function deltaChips(gated: GatedSimulatorDeltas): DeltaChip[] {
  const { deltas } = gated;
  return [
    {
      key: "sharpe",
      label: "Sharpe",
      term: "sharpe",
      value: deltas.sharpe_delta,
      format: DELTA_UNITS.sharpe_delta,
      hint: "Change in allocation Sharpe ratio.",
      reason: gated.state === "withheld" ? sharpeWithheldReason(gated) : undefined,
    },
    {
      key: "maxdd",
      label: "MaxDD",
      term: "max_drawdown",
      value: deltas.dd_delta,
      format: DELTA_UNITS.dd_delta,
      hint: "Positive = shallower maximum drawdown.",
    },
    {
      key: "correlation",
      label: "Correlation",
      term: "correlation",
      value: deltas.corr_delta,
      format: DELTA_UNITS.corr_delta,
      hint: "Positive = lower average pairwise correlation.",
    },
    {
      key: "concentration",
      label: "Concentration",
      value: deltas.concentration_delta,
      format: DELTA_UNITS.concentration_delta,
      hint: "Positive = less concentrated (lower HHI).",
    },
  ];
}

function DeltaHero({ gated }: { gated: GatedSimulatorDeltas }) {
  const chips = deltaChips(gated);
  const note = annualizationNote(gated);
  return (
    <section aria-label="Allocation impact deltas">
      <h3 className="mb-2 text-micro font-medium uppercase tracking-wider text-text-muted">
        Projected impact
      </h3>
      <div className="grid grid-cols-2 gap-2">
        {chips.map((chip) => (
          <DeltaChipCard key={chip.key} chip={chip} />
        ))}
      </div>
      {note !== null && (
        <p
          data-testid="impact-delta-annualization-note"
          className="mt-2 text-caption leading-relaxed text-text-muted"
        >
          {note}
        </p>
      )}
    </section>
  );
}

function DeltaChipCard({ chip }: { chip: DeltaChip }) {
  // NEW-C11-01: null = not computable — 4th state distinct from neutral/improving/regressing.
  // NEW-C11-02: corr_delta=null when current portfolio has <2 strategies (no baseline pair).
  const notComputable = chip.value === null;
  // Narrow on chip.value directly (not via !notComputable) so TS strips the
  // `null` from `number | null` — the boolean indirection defeats narrowing.
  // 170.6 D-03: the tone follows the sign of the delta as PRINTED (rounded to the chip's
  // precision), so a delta shown "0.000" or "0.00%" is neutral rather than red or green.
  const { dp, scale } = deltaPrecision(chip.format);
  const tone = signTone(chip.value, dp, scale);
  const improving = tone === "positive";
  const neutral = chip.value !== null && tone === undefined;
  const color = notComputable
    ? "text-text-muted"
    : neutral
      ? "text-text-secondary"
      : improving
        ? "text-positive"
        : "text-negative";
  const accent = notComputable
    ? "border-border"
    : neutral
      ? "border-border"
      : improving
        ? "border-positive/30"
        : "border-negative/30";
  // DESIGN.md muted teal accent bar for improving chips.
  const teal = "#1B6B5A";
  return (
    <div
      className={`rounded-lg border ${accent} bg-surface px-3 py-3`}
      title={
        chip.reason ??
        (notComputable ? `${chip.hint} (not computable — operand metric unavailable)` : chip.hint)
      }
    >
      <div className="flex items-center justify-between">
        <p className="text-micro font-medium uppercase tracking-wider text-text-muted">
          {chip.term ? <Term k={chip.term}>{chip.label}</Term> : chip.label}
        </p>
        {improving && (
          <span
            aria-hidden="true"
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: teal }}
          />
        )}
      </div>
      <p className={`mt-1 font-metric text-small tabular-nums ${color}`}>
        {formatDelta(chip.value, chip.format)}
      </p>
    </div>
  );
}

// NEW-C11-01: null renders as "—" (em dash), the "not computable" state.
// 170.6 D-02 (founder, 2026-10-13): a delta that rounds to zero prints UNSIGNED ("0.000" /
// "0.00%"), replacing the "±" this printed at an exact zero. The "—" for null is unchanged,
// so "not computable" and "no impact" stay distinct without the "±".
// The printed precision is one definition, shared by the text and the chip tone below.
function deltaPrecision(format: "ratio" | "percent"): { dp: number; scale: number; suffix: string } {
  return format === "percent" ? { dp: 2, scale: 100, suffix: "%" } : { dp: 3, scale: 1, suffix: "" };
}

export function formatDelta(value: number | null, format: "ratio" | "percent"): string {
  if (value === null) return "—";
  return formatFixedSigned(value, { ...deltaPrecision(format), plus: true });
}

// ---------------------------------------------------------------------------
// Equity overlay
// ---------------------------------------------------------------------------

function EquityOverlay({
  current,
  proposed,
}: {
  current: TimeSeriesPoint[];
  proposed: TimeSeriesPoint[];
}) {
  // Merged x-axis of all unique dates across both series keeps the overlay
  // aligned when the proposed curve starts later (candidate has shorter history).
  // NEW-C11-08: building the Map with new Map(arr.map(...)) silently drops
  // duplicate dates (last-write-wins). Warn unconditionally when a collision is
  // detected so a producer-side date-normalization regression is observable in
  // production logs, not just in dev/test. A duplicate date is a data integrity
  // signal (DST boundary drift, normalization regression) — not a developer hint.
  // SF-F5: the original NODE_ENV guard meant the production chart silently
  // rendered incorrect data (last-write-wins) with no operator signal. Removed.
  const merged = useMemo(() => {
    // B8: shared dateMapStrict — duplicate dates are surfaced (warn,
    // last-write-wins), not silently dropped (NEW-C11-08).
    const mapCurrent = dateMapStrict(current, "warn", "current");
    const mapProposed = dateMapStrict(proposed, "warn", "proposed");
    const dates = Array.from(
      new Set([...mapCurrent.keys(), ...mapProposed.keys()]),
    ).sort();
    return dates.map((d) => ({
      date: d,
      current: mapCurrent.get(d) ?? null,
      proposed: mapProposed.get(d) ?? null,
    }));
  }, [current, proposed]);

  if (merged.length === 0) {
    return (
      <section aria-label="Equity curve overlay">
        <h3 className="mb-2 text-micro font-medium uppercase tracking-wider text-text-muted">
          Equity overlay
        </h3>
        <div className="rounded-lg border border-border bg-page px-3 py-6 text-center text-caption text-text-muted">
          No equity history available.
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Equity curve overlay">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-micro font-medium uppercase tracking-wider text-text-muted">
          Equity overlay
        </h3>
        <div className="flex items-center gap-3 text-micro text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-4 rounded-full"
              style={{ backgroundColor: "#94A3B8" }}
            />
            Current
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-4 rounded-full"
              style={{ backgroundColor: "#1B6B5A" }}
            />
            Proposed
          </span>
        </div>
      </div>
      <EquityOverlayChart merged={merged} />
    </section>
  );
}

interface MergedPoint {
  date: string;
  current: number | null;
  proposed: number | null;
}

function EquityOverlayChart({ merged }: { merged: MergedPoint[] }) {
  const width = 360;
  const height = 140;
  const padding = { top: 8, right: 8, bottom: 18, left: 8 };

  const values = merged.flatMap((p) =>
    [p.current, p.proposed].filter((v): v is number => v !== null),
  );
  if (values.length === 0) return null;

  const minY = Math.min(...values);
  const maxY = Math.max(...values);
  const spanY = maxY - minY || 1;
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;

  const xAt = (i: number) =>
    padding.left + (i / Math.max(1, merged.length - 1)) * innerW;
  const yAt = (v: number) =>
    padding.top + (1 - (v - minY) / spanY) * innerH;

  const currentPath = buildPath(
    merged.map((p, i) => (p.current !== null ? [xAt(i), yAt(p.current)] : null)),
  );
  const proposedPath = buildPath(
    merged.map((p, i) => (p.proposed !== null ? [xAt(i), yAt(p.proposed)] : null)),
  );

  return (
    <div className="rounded-lg border border-border bg-surface p-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label="Allocation equity curve: current vs proposed"
      >
        {/* Midline for reference */}
        <line
          x1={padding.left}
          y1={height - padding.bottom}
          x2={width - padding.right}
          y2={height - padding.bottom}
          stroke="#E2E8F0"
          strokeWidth={1}
        />
        {currentPath && (
          <path
            d={currentPath}
            fill="none"
            stroke="#94A3B8"
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        )}
        {proposedPath && (
          <path
            d={proposedPath}
            fill="none"
            stroke="#1B6B5A"
            strokeWidth={1.75}
            strokeLinejoin="round"
          />
        )}
      </svg>
    </div>
  );
}

function buildPath(points: ([number, number] | null)[]): string | null {
  let d = "";
  let started = false;
  for (const p of points) {
    if (!p) {
      // Null points create a gap: next valid point starts a new M segment.
      started = false;
      continue;
    }
    const [x, y] = p;
    if (!started) {
      d += `M${x.toFixed(2)},${y.toFixed(2)}`;
      started = true;
    } else {
      d += ` L${x.toFixed(2)},${y.toFixed(2)}`;
    }
  }
  return d.length > 0 ? d : null;
}

// ---------------------------------------------------------------------------
// ARIA announcement
// ---------------------------------------------------------------------------

// NEW-C11-06: read units from DELTA_UNITS — same map as deltaChips() so the two
// can't drift independently.
function buildDeltaAnnouncement(gated: GatedSimulatorDeltas): string {
  const { deltas } = gated;
  // 194 D-15: a withheld Sharpe change is not announced as a change; the reason is read instead.
  const withheld = gated.state === "withheld";
  const parts = [
    ...(withheld
      ? []
      : [formatAnnouncementChip("Sharpe", deltas.sharpe_delta, DELTA_UNITS.sharpe_delta)]),
    formatAnnouncementChip("Max drawdown", deltas.dd_delta, DELTA_UNITS.dd_delta),
    formatAnnouncementChip("Correlation", deltas.corr_delta, DELTA_UNITS.corr_delta),
    formatAnnouncementChip("Concentration", deltas.concentration_delta, DELTA_UNITS.concentration_delta),
  ];
  const base = `Simulation complete. ${parts.join(". ")}.`;
  return withheld ? `${base} ${sharpeWithheldReason(gated)}` : base;
}

function formatAnnouncementChip(
  label: string,
  value: number | null,
  format: "ratio" | "percent",
): string {
  // NEW-C11-01: null delta = not computable, emit a distinct phrase.
  if (value === null) return `${label} not computable`;
  // 170.6 D-03: "improved"/"regressed" is read from the delta as PRINTED, so a delta that
  // rounds to 0.000 / 0.00% is announced "unchanged", matching the neutral chip.
  const { dp, scale } = deltaPrecision(format);
  const tone = signTone(value, dp, scale);
  const direction = tone === "positive" ? "improved" : tone === "negative" ? "regressed" : "unchanged";
  if (tone === undefined) return `${label} unchanged`;
  // NEW-C11-07: use Math.abs() so the word ("improved"/"regressed") carries
  // the sign once — "regressed by 0.50%" is unambiguous; "regressed by -0.50%"
  // is a double-negative that screen-reader users hear as an improvement.
  const magnitude = Math.abs(value);
  const delta =
    format === "percent"
      ? `${(magnitude * 100).toFixed(2)}%`
      : `${magnitude.toFixed(3)}`;
  return `${label} ${direction} by ${delta}`;
}
