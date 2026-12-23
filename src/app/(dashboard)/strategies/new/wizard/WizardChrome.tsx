"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FOCUS_RING, FOCUS_RING_INSET } from "@/lib/design-tokens/focus";
import type { WizardStepKey } from "@/lib/wizard/localStorage";

/**
 * WizardChrome renders the persistent wizard shell: hairline progress
 * rail, Delete draft and Request a Call links, and the "Progress saved"
 * toast. All step state lives in WizardClient.
 */

const DEFAULT_STEPS: { key: WizardStepKey; label: string; number: string }[] = [
  { key: "connect_key", label: "Connect key", number: "01" },
  { key: "sync_preview", label: "Verify data", number: "02" },
  { key: "metadata", label: "Strategy profile", number: "03" },
  // Phase 53 / APPLY-02 — read-only Review & confirm recap before Submit.
  { key: "review", label: "Review", number: "04" },
  { key: "submit", label: "Submit", number: "05" },
];

/**
 * Phase 15 / CSV-01..CSV-02 originally shipped a 3-step CSV branch
 * (D-03). QA report 2026-05-21 ISSUE-010 added a fourth step between
 * Preview and Submit so the user can classify the strategy before
 * persisting — without this step the CSV branch was writing
 * category_id=null and empty type/market/exchange arrays, leaving the
 * strategy invisible to discovery + bare in lists.
 */
const CSV_STEPS: { key: WizardStepKey; label: string; number: string }[] = [
  { key: "csv_upload", label: "Upload CSV", number: "01" },
  { key: "csv_preview", label: "Preview", number: "02" },
  { key: "csv_metadata", label: "Strategy profile", number: "03" },
  // Phase 53 / APPLY-02 — read-only Review & confirm recap before Submit.
  { key: "csv_review", label: "Review", number: "04" },
  { key: "csv_submit", label: "Submit", number: "05" },
];

/** Re-export of CSV_STEPS for the WizardClient ?source=csv branch. */
export const WIZARD_STEPS_CSV = CSV_STEPS;

export interface WizardChromeProps {
  currentStep: WizardStepKey;
  /** Shown next to the progress rail as "Saved 2 minutes ago". */
  savedAt: number | null;
  /** True when Delete draft should be visible (draft exists server-side). */
  canDelete: boolean;
  /** Delete draft callback. Confirmation dialog lives in the parent. */
  onDeleteDraft: () => void;
  /** "Request a Call" callback. Parent opens the RequestCallModal. */
  onRequestCall: () => void;
  /** Optional: tick the "Progress saved" toast. Called after each step save. */
  toastKey?: number;
  /**
   * Phase 15: optional steps override. Absent ⇒ DEFAULT_STEPS (5-step API
   * branch, after the Phase 53 Review step). Pass `WIZARD_STEPS_CSV` to render
   * the 5-step CSV branch stepper.
   */
  steps?: { key: WizardStepKey; label: string; number: string }[];
  /**
   * Phase 15 follow-up: branch which static chrome copy renders. The
   * default subtitle is API-specific ("Paste a read-only API key …") —
   * pass `"csv"` on the `?source=csv` branch to render CSV-appropriate
   * copy. Absent ⇒ "api" (back-compat). The H1 is intentionally neutral
   * across both branches.
   */
  source?: "api" | "csv";
  /**
   * Phase 94 / WIZ-04: fired when the user activates a navigable step cell
   * (click or Enter). Absent ⇒ the stepper renders as inert `<div>` cells,
   * byte-identical to the pre-WIZ-04 markup (CSV branch stays inert).
   */
  onStepSelect?: (key: WizardStepKey) => void;
  /**
   * Phase 94 / WIZ-04: per-step navigability predicate owned by WizardClient
   * (it holds the completion state). A cell is rendered as a real `<button>`
   * only when it is non-active, `onStepSelect` is provided, and this returns
   * true. Absent ⇒ no cell is navigable.
   */
  stepNavigable?: (key: WizardStepKey) => boolean;
  children: React.ReactNode;
}

// Stepper grid columns by step count. Full literals (no template) so Tailwind's
// class scanner emits every variant. 5-col is the default for both branches
// post-Phase-53; the 3/4-col arms cover any caller passing a shorter `steps`.
const GRID_COLS_BY_COUNT: Record<number, string> = {
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-4",
};

export function WizardChrome({
  currentStep,
  savedAt,
  canDelete,
  onDeleteDraft,
  onRequestCall,
  toastKey,
  steps,
  source,
  onStepSelect,
  stepNavigable,
  children,
}: WizardChromeProps) {
  const activeSteps = steps ?? DEFAULT_STEPS;
  const totalCount = activeSteps.length;
  const totalLabel = String(totalCount).padStart(2, "0");
  // The stepper rail is an N-column grid from sm (640px) up. Below it the five
  // cells would overflow side by side, and stacked they pushed the first field
  // off the first screen, so a phone gets one line and a bar instead (Phase 315).
  //
  // Phase 53 / APPLY-02 added a Review step so both branches are now 5-step;
  // GRID_COLS_BY_COUNT (module scope) maps the count to the literal classes.
  const gridColsClass =
    GRID_COLS_BY_COUNT[totalCount] ?? "sm:grid-cols-5";
  const isCsv = source === "csv";
  // From here on the page holds typed answers that nothing stores before the submit.
  const detailsUnsaved =
    !isCsv && (currentStep === "metadata" || currentStep === "review" || currentStep === "submit");
  const savedWhat = isCsv ? "Name saved" : detailsUnsaved ? "Key saved" : "Draft saved";
  const activeIndex = activeSteps.findIndex((s) => s.key === currentStep);
  const activeLabel = activeSteps[activeIndex]?.label;

  // A new step takes the focus (DESIGN.md, Focus management): its first field, or its
  // heading when the step only shows something, so a read-only step is not scrolled to
  // the buttons at its end. Not on the first paint, nor when a saved draft moves the
  // step before the person has touched the page.
  const stepRef = useRef<HTMLDivElement>(null);
  const focusedStep = useRef(currentStep);
  useEffect(() => {
    if (focusedStep.current === currentStep) return;
    focusedStep.current = currentStep;
    if (navigator.userActivation?.hasBeenActive === false) return;
    // The step already chose, e.g. the field the server refused.
    if (stepRef.current?.contains(document.activeElement)) return;
    const field = stepRef.current?.querySelector<HTMLElement>(
      "input:not([type=hidden]):not([type=file]):not([disabled]), select:not([disabled]), textarea:not([disabled])",
    );
    const heading = stepRef.current?.querySelector<HTMLElement>("h2");
    if (!field) heading?.setAttribute("tabindex", "-1");
    (field ?? heading)?.focus();
  }, [currentStep]);
  const [showToast, setShowToast] = useState(false);

  // Defer both state writes into setTimeout callbacks so no setState
  // runs synchronously inside the effect body (React Compiler rule).
  useEffect(() => {
    // 0 is the count before the first save, so there is nothing to announce yet.
    if (!toastKey) return;
    const showTimer = setTimeout(() => setShowToast(true), 0);
    const hideTimer = setTimeout(() => setShowToast(false), 2000);
    return () => {
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
    };
  }, [toastKey]);

  return (
    <div className="mx-auto max-w-3xl py-2 sm:px-6 sm:py-10">
      <header className="mb-6 sm:mb-8">
        <h1 className="font-display text-page-title tracking-tight text-text-primary">
          Connect your strategy
        </h1>
        <p className="mt-2 text-body text-text-secondary">
          {isCsv
            ? "Upload a daily-returns, NAV, or trades CSV. We validate every row before computing your factsheet."
            : "Paste a read-only API key. We will compute your verified factsheet in the next screen."}
        </p>
      </header>

      <div
        className="mb-8 border-t border-border"
        role="navigation"
        aria-label="Wizard progress"
      >
        <div className="border-b border-border py-3 sm:hidden">
          <p className="text-caption font-medium text-text-primary" aria-current="step">
            Step {activeIndex + 1} of {totalCount}: {activeLabel}
          </p>
          <div className="mt-2 flex gap-1" aria-hidden="true">
            {activeSteps.map((step, i) => (
              <span
                key={step.key}
                className={`h-1 flex-1 ${i <= activeIndex ? "bg-accent" : "bg-border"}`}
              />
            ))}
          </div>
        </div>
        <div className={`hidden sm:grid ${gridColsClass} border-b border-border`}>
          {activeSteps.map((step) => {
            const isActive = step.key === currentStep;
            const isPast =
              activeSteps.findIndex((s) => s.key === step.key) <
              activeSteps.findIndex((s) => s.key === currentStep);
            // Phase 94 / WIZ-04: a cell is activatable only when it is not the
            // active step, an onStepSelect seam is wired (API branch), and the
            // WizardClient-owned predicate marks it navigable. Otherwise the
            // cell stays an inert <div>, keeping the CSV branch byte-identical.
            const navigable =
              !isActive && !!onStepSelect && (stepNavigable?.(step.key) ?? false);
            // Border/text token ladders are byte-identical across the <button>
            // and <div> branches — no new visual language (DESIGN.md:241/:302).
            const borderClass = isActive
              ? "border-accent"
              : isPast
                ? "border-border"
                : "border-transparent";
            const labelClass = isActive
              ? "text-text-primary"
              : isPast
                ? "text-text-secondary"
                : "text-text-muted";
            const inner = (
              <>
                <p className="font-metric text-micro uppercase tracking-wider tabular-nums text-text-muted">
                  {step.number} / {totalLabel}
                </p>
                <p className={`mt-0.5 text-caption font-medium ${labelClass}`}>
                  {step.label}
                </p>
              </>
            );
            if (navigable) {
              return (
                <button
                  key={step.key}
                  type="button"
                  onClick={() => onStepSelect?.(step.key)}
                  data-testid={`wizard-step-${step.key}`}
                  className={`w-full cursor-pointer border-b-2 px-3 py-3 text-left transition-colors ${FOCUS_RING_INSET} ${borderClass}`}
                >
                  {inner}
                </button>
              );
            }
            return (
              <div
                key={step.key}
                className={`border-b-2 px-3 py-3 transition-colors ${borderClass}`}
                aria-current={isActive ? "step" : undefined}
              >
                {inner}
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between px-1 py-2">
          <p className="text-micro text-text-muted tabular-nums">
            {savedAt ? (
              <span data-testid="wizard-saved-at">
                {savedWhat} · {new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                {isCsv
                  ? ". The file and other details are not saved: after a reload, choose the file again."
                  : detailsUnsaved && ". The strategy details are saved when you submit."}
              </span>
            ) : (
              <span className="text-text-muted">Not saved yet</span>
            )}
          </p>
          {canDelete && (
            <button
              type="button"
              onClick={onDeleteDraft}
              className={`min-h-11 text-caption text-text-muted underline-offset-4 hover:text-negative hover:underline sm:min-h-0 ${FOCUS_RING}`}
              data-testid="wizard-delete-draft"
            >
              Delete draft
            </button>
          )}
        </div>
      </div>

      <div className="relative" ref={stepRef}>
        {children}

        {showToast && (
          <div
            className="pointer-events-none absolute -top-2 right-0 rounded-md border border-border bg-white px-3 py-1.5 text-micro font-medium text-positive shadow-sm"
            role="status"
            aria-live="polite"
            data-testid="wizard-progress-saved-toast"
          >
            {detailsUnsaved || isCsv ? savedWhat : "Progress saved"}
          </div>
        )}
      </div>

      <footer className="mt-12 border-t border-border pt-6">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p className="text-caption text-text-muted">
            Help ·{" "}
            <Link
              href="/security"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline-offset-4 hover:underline"
            >
              Review our security posture →<span className="sr-only"> (opens in new tab)</span>
            </Link>
          </p>
          <button
            type="button"
            onClick={onRequestCall}
            className={`min-h-11 text-caption text-text-muted underline-offset-4 hover:text-text-primary hover:underline sm:min-h-0 ${FOCUS_RING}`}
            data-testid="wizard-request-call"
          >
            Stuck? Request a call →
          </button>
        </div>
      </footer>
    </div>
  );
}
