"use client";

/**
 * Phase 09.1 Plan 09 / D-16 + R2 accepted.
 *
 * The shared `Drawer`, opened from BridgeWidget's Review CTA. Two-stage state machine:
 *   - browse  → MANDATE GATES FAILED card + ranked candidates
 *   - confirm → From → To row + Record interest
 *   - recorded → what was stored, and that no message was sent
 *
 * "Record interest" stores a decision and tells nobody: the route sends no message.
 * It was labelled "Send intro" until Phase 315. It routes through the SHARED `sendBridgeIntro` helper
 * (`src/lib/bridge/send-intro.ts`) — the same helper now consumed by
 * ScenarioFlaggedHoldingsList. NO string-literal fetch URL appears in this
 * file; the acceptance-criterion grep
 *   `! grep -qE '"/api/match/decisions/holding"|"/api/bridge'`
 * locks this. D-16 forbids parallel bridge APIs.
 *
 * Dismissal: Esc, a press on the backdrop and the close button all fire
 * `onClose`. The drawer is back at the `browse` stage on next open.
 */

import { useRef, useState } from "react";
import { sendBridgeIntro } from "@/lib/bridge/send-intro";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Drawer } from "@/components/ui/Drawer";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { FormError } from "@/components/ui/FormError";
import { Term } from "@/components/ui/Term";
import { buildFactsheetHref } from "@/lib/factsheet/origin";
import {
  BREACH_REASON_EMPTY_LABEL,
  breachReasonLabel,
  venueLabel,
} from "@/lib/display-labels";
import {
  buildHoldingRef,
  type FlaggedHolding,
} from "../lib/holding-outcome-adapter";

/**
 * Drawer state machine as a discriminated union (audit M-0058). The
 * previous four orthogonal `useState`s (`stage` / `selectedRef` /
 * `submitting` / `error`) carried implicit invariants TS could not check:
 * in `browse` there is no selection and nothing in flight; `confirm`
 * always has a ref. Encoding those as a union makes "confirm without a
 * ref" and "submitting/error while browsing" unrepresentable.
 */
type DrawerState =
  | { stage: "browse" }
  | {
      stage: "confirm";
      ref: string;
      submitting: boolean;
      error: string | null;
    }
  | { stage: "recorded"; strategyId: string; strategyName: string };

const INITIAL_STATE: DrawerState = { stage: "browse" };

/**
 * Phase 10 Plan 05 / D-05. Candidate-strategy payload delivered to
 * onAddToScenario. The shape matches Plan 01's `AddedStrategy` contract
 * — id + name + markets + strategy_types — so the composer (Plan 06) can
 * forward this directly to scenario-state.ts `addStrategyBridge`.
 *
 * markets is a REAL value: `[holding.venue]` — the candidate is necessarily
 * live on the holding's venue to be a valid swap. strategy_types is an
 * UNKNOWN placeholder (`[]`), NOT a measured "this strategy has no types":
 * per-candidate strategy types are not carried by the flagged-holdings
 * projection (src/lib/queries.ts).
 *
 * NEW-C24-02 (audit-2026-05-26, no-invented-data): the original doc claimed the
 * composer "refines these from `payload.strategies`". `payload.strategies` does
 * exist and is load-bearing (returns + disclosure_tier/cagr/sharpe, see
 * ScenarioComposer addedStrategyMetadataLookup) — but it carries NO per-candidate
 * `strategy_types`, so the `[]` placeholder is never refined or overwritten
 * downstream (scenario-adapter.ts forwards it verbatim). A consumer that derives
 * a market/type-based verdict (e.g. mandate-fit) must NOT treat the `[]` as a
 * real empty type-set. Today none does: the composer's projected
 * correlation/concentration deltas are returns-based, so the placeholder is
 * inert. If a future consumer reads strategy_types here, carry the candidate's
 * real types from the server first.
 */
export interface BridgeAddToScenarioCandidate {
  id: string;
  name: string;
  markets: string[];
  strategy_types: string[];
}

export interface BridgeDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  flaggedHoldings: FlaggedHolding[];
  matchDecisionsByHoldingRef: Record<string, { id: string } | null>;
  /**
   * Phase 10 D-05. When provided, the confirm stage renders an
   * "Add to scenario" CTA alongside the existing "Send intro". This is a
   * CLIENT-ONLY action — no POST happens. The callback receives the
   * flagged-holding's scope_ref + an AddedStrategy-shaped candidate
   * payload; the composer (Plan 06) wires this to scenario-state.ts
   * addStrategyBridge.
   */
  onAddToScenario?: (
    holdingScopeRef: string,
    candidate: BridgeAddToScenarioCandidate,
  ) => void;
}

export function BridgeDrawer({
  isOpen,
  onClose,
  flaggedHoldings,
  // matchDecisionsByHoldingRef accepted for API parity with the existing
  // ScenarioFlaggedHoldingsList contract — Plan 09 doesn't yet branch on it
  // (the helper handles the "decision exists" / "create decision" split
  // server-side). Declared for forward-compat per D-16.
  matchDecisionsByHoldingRef: _matchDecisionsByHoldingRef,
  onAddToScenario,
}: BridgeDrawerProps) {
  const [state, setState] = useState<DrawerState>(INITIAL_STATE);
  // F9 H-0084 — holds the in-flight Send-intro AbortController so the close
  // paths (Esc / backdrop / ×) can cancel the POST before the drawer dismisses.
  const abortRef = useRef<AbortController | null>(null);

  // F9 H-0084 — every dismissal path runs through this so a dismiss DURING an
  // in-flight send aborts the request (client) — and, via the forwarded signal,
  // server-side too — instead of letting a `match_decision` the allocator thinks
  // they canceled persist. The in-component "Back to candidates" button already
  // disables itself while submitting; Esc/backdrop/× did not, so they were the
  // gap this closes.
  const closeWithAbort = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    onClose();
  };

  // Reset transient state when the drawer closes. The union collapses the
  // four prior resets (stage/selectedRef/error/submitting) into one
  // setState(INITIAL_STATE). Adjusted during render on the open→closed
  // transition only (react-hooks/set-state-in-effect): a previous-value state
  // gates it, and INITIAL_STATE is a stable module const, so React bails on the
  // identical reference once reset.
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (prevIsOpen !== isOpen) {
    setPrevIsOpen(isOpen);
    if (!isOpen) setState(INITIAL_STATE);
  }

  if (!isOpen) return null;

  const candidates = flaggedHoldings.filter(
    (h) => h.top_candidate_strategy_id,
  );

  // PR-3+4 NEW-C24-01 (audit-2026-05-07 CRITICAL): derive `selected` from the
  // FILTERED candidates list, not the unfiltered flaggedHoldings. If
  // `state.ref` ever points at a holding without a top_candidate_strategy_id
  // (props changed between open + confirm, or a future caller passes a
  // non-candidate ref programmatically), `selected` is null and the
  // confirm panel falls back to a safe no-render via the
  // `state.stage === "confirm" && selected` guard below. Pre-fix
  // flaggedHoldings.find would have surfaced an empty strategy id into
  // handleSendIntro / handleAddToScenario.
  const selected =
    state.stage === "confirm"
      ? candidates.find((h) => buildHoldingRef(h) === state.ref)
      : null;

  async function handleSendIntro() {
    if (state.stage !== "confirm" || !selected) return;
    // PR-3+4 defense-in-depth: even with the filtered-candidates fix
    // above, surface a hard guard on the empty-id contract so a future
    // refactor of `candidates` can't silently regress into POSTing a
    // blank candidate id.
    if (!selected.top_candidate_strategy_id) return;
    // F9 H-0084 — own an AbortController so a drawer dismiss mid-flight cancels
    // the POST. Stored in abortRef for the close paths (Esc/backdrop/×).
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ ...state, submitting: true, error: null });
    try {
      const result = await sendBridgeIntro({
        holdingRef: buildHoldingRef(selected),
        topCandidateStrategyId: selected.top_candidate_strategy_id,
        signal: controller.signal,
      });
      // Aborted = the user dismissed mid-flight; the drawer is already closing
      // and its state has been reset. Nothing to surface.
      if (controller.signal.aborted || (!result.ok && result.aborted)) return;
      if (!result.ok) {
        setState((prev) =>
          prev.stage === "confirm"
            ? { ...prev, submitting: false, error: result.error }
            : prev,
        );
        return;
      }
      const { top_candidate_strategy_id: strategyId, top_candidate_name: strategyName } = selected;
      // Only for the person still on this screen: a late answer must not open the
      // next holding's drawer on this one's result.
      setState((prev) =>
        prev.stage === "confirm" ? { stage: "recorded", strategyId, strategyName } : prev,
      );
    } catch (e) {
      // A deliberate abort surfaces here too — ignore it (drawer dismissing).
      if (
        controller.signal.aborted ||
        (e instanceof DOMException && e.name === "AbortError")
      ) {
        return;
      }
      // A rejected helper (network failure, thrown error) must surface like
      // the resolved {ok:false} path: re-enable the button and show an error
      // so the allocator can retry. Without this, the await rejection escapes
      // as an unhandled promise rejection and the button strands on "Sending…".
      console.error("[BridgeDrawer] record interest failed:", e);
      setState((prev) =>
        prev.stage === "confirm"
          ? { ...prev, submitting: false, error: "Your interest was not recorded. Try again." }
          : prev,
      );
    } finally {
      // Clear only if this is still the active controller (a later send hasn't
      // replaced it).
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  /**
   * Phase 10 D-05. Client-only "Add to scenario" — no POST. The composer
   * (Plan 06) consumes the callback to mutate the client-side scenario draft
   * via scenario-state.ts addStrategyBridge. markets is the holding's real
   * venue; strategy_types is an UNKNOWN placeholder (`[]`) — see
   * BridgeAddToScenarioCandidate. NEW-C24-02: `payload.strategies` does not
   * carry per-candidate strategy_types, so the placeholder is never refined;
   * no live consumer derives a verdict from it today.
   */
  function handleAddToScenario() {
    if (state.stage !== "confirm" || !selected || !onAddToScenario) return;
    // PR-3+4 defense-in-depth: see handleSendIntro guard above.
    if (!selected.top_candidate_strategy_id) return;
    // Audit H-0085 / Rule 12 (Fail loud): if the host mutator throws
    // SYNCHRONOUSLY, surface the message into the confirm stage's existing
    // role="alert" and KEEP the drawer open (a bare try/finally that always
    // `onClose()`d would dismiss the drawer while the add silently failed).
    // Only close on success. NOTE: in production `onAddToScenario` is wired
    // (in ScenarioComposer) to the useScenarioState hook's `addStrategyBridge`,
    // which runs the pure scenario-state transform inside a `setDraft` updater
    // — so a throw THERE is a render-phase error handled by the route error
    // boundary, NOT by this synchronous catch. This catch is a defensive net
    // for a callback that throws on the spot.
    try {
      onAddToScenario(buildHoldingRef(selected), {
        id: selected.top_candidate_strategy_id,
        name: selected.top_candidate_name,
        markets: [selected.venue],
        strategy_types: [],
      });
    } catch (e) {
      const message =
        e instanceof Error ? e.message : "Failed to add to scenario";
      setState((prev) =>
        prev.stage === "confirm" ? { ...prev, error: message } : prev,
      );
      return;
    }
    onClose();
  }

  return (
    <Drawer
      open
      onClose={closeWithAbort}
      closeLabel="Close drawer"
      eyebrow="Replacement review"
      title={
        state.stage === "browse"
          ? "Review candidates"
          : state.stage === "confirm"
            ? "Record your interest"
            : "Interest recorded"
      }
      footer={
        state.stage === "recorded" ? (
          <ButtonLink href={buildFactsheetHref(state.strategyId, { key: "allocations" })}>
            Open factsheet
          </ButtonLink>
        ) : state.stage === "confirm" ? (
          <>
            {/* PR-3+4 silent-failure H5 (audit-2026-05-07): disabled while
                submitting so the allocator can't navigate away from an
                in-flight request. Without this gate, the eventual response
                resolves into a "browse" state and any error (network failure,
                server 4xx) vanishes, both from the UI and from Sentry.
                Returning to browse also drops the confirm variant, so a stale
                error never re-appears on the next candidate. */}
            <Button
              type="button"
              variant="ghost"
              disabled={state.submitting}
              onClick={() => setState({ stage: "browse" })}
              className="mr-auto"
            >
              ← Back to candidates
            </Button>
            {selected && onAddToScenario && (
              <Button
                type="button"
                variant="secondary"
                onClick={handleAddToScenario}
                disabled={state.submitting}
                data-testid="bridge-add-to-scenario"
              >
                Add to scenario
              </Button>
            )}
            {selected && (
              <Button type="button" onClick={handleSendIntro} disabled={state.submitting}>
                {state.submitting ? "Recording…" : "Record interest"}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {state.stage === "browse" && (
        <div className="grid gap-3">
          {/* Mandate gates failed card — designer screenshot 13.51.27 */}
          <div
            className="rounded-md border p-3"
            style={{
              borderColor: "var(--color-bridge-border-100)",
              background: "var(--color-bridge-bg-50)",
            }}
          >
            <Eyebrow as="div" style={{ color: "var(--color-warning)" }}>
              <Term k="mandate">Mandate</Term> gates failed
            </Eyebrow>
            {flaggedHoldings.length === 0 ? (
              <div className="mt-2 text-sm text-text-secondary">
                No flagged holdings.
              </div>
            ) : (
              <ul className="mt-2 grid gap-1 text-sm text-text-primary">
                {flaggedHoldings.map((h) => (
                  <li key={buildHoldingRef(h)}>
                    • {h.symbol} ({venueLabel(h.venue)}):{" "}
                    {h.breach_reasons.length > 0
                      ? h.breach_reasons.map(breachReasonLabel).join(", ")
                      : BREACH_REASON_EMPTY_LABEL}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-2 text-sm font-medium text-text-primary">
            Ranked candidates
          </div>
          {candidates.length === 0 ? (
            <div className="text-sm text-text-muted">
              No candidates available.
            </div>
          ) : (
            <ul className="grid gap-2">
              {candidates.map((h) => {
                const ref = buildHoldingRef(h);
                return (
                  <li key={ref}>
                    <button
                      type="button"
                      onClick={() => {
                        setState({
                          stage: "confirm",
                          ref,
                          submitting: false,
                          error: null,
                        });
                      }}
                      className="w-full rounded-md border border-border p-3 text-left hover:border-accent"
                      data-testid={`bridge-candidate-${ref}`}
                    >
                      <div className="text-sm font-medium text-text-primary">
                        {h.symbol} ({venueLabel(h.venue)})
                      </div>
                      <div className="text-xs text-text-muted">
                        candidate: {h.top_candidate_name}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* PR-3+4 C-RT-02 (red-team 2026-05-28): when `selected` resolves
          to null mid-confirm (parent re-fetched flaggedHoldings between
          click and render — e.g. allocator-context refresh removed the
          candidate), the confirm panel hides. Say why; the footer keeps its
          Back action, so the user can return to the candidate list. */}
      {state.stage === "confirm" && !selected && (
        <div role="alert" className="text-sm text-text-secondary">
          The candidate you selected is no longer available — the
          flagged-holdings list refreshed while you were navigating.
          Return to candidates to pick again.
        </div>
      )}

      {state.stage === "recorded" && (
        <div className="grid gap-4" role="status">
          <p className="text-body text-text-primary">
            Your interest in {state.strategyName} is recorded on your account. No message was
            sent to the manager.
          </p>
          <p className="text-small text-text-secondary">
            To ask for an introduction, open the strategy&apos;s factsheet.
          </p>
        </div>
      )}

      {state.stage === "confirm" && selected && (
        <div className="grid gap-4">
          {/* From → To row — designer screenshot 13.51.40 */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-md border border-border p-4">
            <div>
              <Eyebrow as="div">From</Eyebrow>
              <div className="text-base font-medium text-text-primary">
                {selected.symbol} ({venueLabel(selected.venue)})
              </div>
            </div>
            <div aria-hidden="true" className="text-2xl text-text-muted">
              →
            </div>
            <div>
              <Eyebrow as="div">To</Eyebrow>
              <div className="text-base font-medium text-text-primary">
                {selected.top_candidate_name}
              </div>
            </div>
          </div>

          <FormError>{state.error}</FormError>
        </div>
      )}
    </Drawer>
  );
}
