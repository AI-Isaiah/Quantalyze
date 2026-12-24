"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FormError } from "@/components/ui/FormError";
import { captureToSentry } from "@/lib/sentry-capture";
import { RequestCallModal } from "@/app/(marketing)/for-quants/RequestCallModal";
import { WizardChrome, WIZARD_STEPS_CSV } from "./WizardChrome";
import {
  type ConnectKeySuccess,
  type PreselectedKey,
} from "./steps/ConnectKeyStep";
import { MultiKeyConnectStep } from "./steps/MultiKeyConnectStep";
import { SyncPreviewStep, type SyncPreviewSnapshot } from "./steps/SyncPreviewStep";
import {
  MetadataStep,
  metadataFieldIsRendered,
  type MetadataDraft,
  type MetadataFieldId,
} from "./steps/MetadataStep";
import type { WizardErrorCode } from "@/lib/wizardErrors";
import { canonicalizeExchangeList } from "@/lib/constants";
import { assetClassForExchange } from "@/lib/closed-sets";
import { SubmitStep } from "./steps/SubmitStep";
import { ReviewStep } from "./steps/ReviewStep";
import { CsvUploadStep } from "./steps/CsvUploadStep";
import { CsvPreviewStep, type ReturnUnitRead } from "./steps/CsvPreviewStep";
import { CsvSubmitStep } from "./steps/CsvSubmitStep";
import { WithdrawalWarningStrip } from "./WithdrawalWarningStrip";
import { WizardIpAllowlistHint } from "./WizardIpAllowlistHint";
import {
  clearWizardState,
  csvSubmissionFingerprint,
  deriveWizardResumeOverrides,
  loadWizardState,
  newWizardSessionId,
  saveWizardState,
  type WizardStepKey,
} from "@/lib/wizard/localStorage";
import { wizardFetch } from "@/lib/wizard/wizard-correlation";
import { resumeBannerBody, resumeSecretKind } from "@/lib/wizard/resume-banner";
import { trackForQuantsEventClient } from "@/lib/for-quants-analytics";
import type { CtaLocation } from "@/lib/analytics";
// Phase 154 / WIZCONT-01: TYPE-ONLY import (erased at build). The draft shape
// and its branch discriminator are single-sourced in `@/lib/wizard/draft-query`
// — this component used to re-declare `InitialDraft` locally, which is the
// second-shape drift 154-02 exists to prevent.
import type { InitialDraft, WizardDraftKind } from "@/lib/wizard/draft-query";

/**
 * WizardClient owns the 4-step state machine for /strategies/new/wizard.
 * Source of truth is the server-side `strategies` row; localStorage
 * only stores a pointer so a tab close/reopen can resume.
 */

interface WizardClientProps {
  /** Initial draft row from the server (null when no draft exists yet). */
  initialDraft: InitialDraft | null;
  /**
   * Phase 154 / WIZCONT-01 — which BRANCH `initialDraft` belongs to.
   *
   * The step initializer below consults the draft BEFORE it consults
   * `source`, and a draft's step depends on its kind: a CSV draft resumes on
   * `csv_upload` (re-select the file, metadata preserved), an api/composite
   * draft on `sync_preview`. `api_key_id === null` is true for BOTH a CSV and
   * a member-bearing composite draft, so the kind CANNOT be re-derived here —
   * it comes from `deriveDraftKind` in `@/lib/wizard/draft-query`, the one
   * place that owns the membership probe (A4 / Pitfall W-2).
   *
   * Optional and additive: both production callers (the SSR page and
   * `ContributionWizardOverlay`) pass it, and both first apply
   * `draftMatchesSource`, so a draft only ever reaches the branch it belongs
   * to. When it is absent the draft is assumed to belong to the branch it was
   * handed to — which is byte-identical to the pre-154 behavior.
   */
  initialDraftKind?: WizardDraftKind | null;
  /**
   * Phase 110 / CONTRIB-01..02 — which surface mounted the wizard.
   *
   * `"manager"` (default) preserves the existing manager-page behavior
   * byte-for-byte: terminal paths `router.push("/strategies")`, sell-side
   * "Submit for review" copy, and finalize `entry_context: "manager"`
   * (→ server status `pending_review`).
   *
   * `"contribution"` is the allocator inline-overlay mount: terminal paths
   * invoke the injected `onSuccess`/`onClose` callbacks (NEVER navigate to
   * the 109 manager-guarded `/strategies`), copy is allocator-framed, and
   * finalize sends `entry_context: "contribution"` (→ server status
   * `private`, owner-only, never published — plan 110-04 server side).
   */
  entryContext?: "manager" | "contribution";
  /**
   * Overrides the `?source=csv` URL detection. The manager page keys the
   * CSV↔API branch off the route (`wizard/page.tsx:120`); the contribution
   * overlay has no route searchParams, so it passes the branch explicitly
   * and drives the remount with its own `key={source}` (Pitfall 3).
   */
  sourceOverride?: "api" | "csv";
  /**
   * Contribution-mode success terminal. Receives the finalized strategy id.
   * Manager mode ignores this (it navigates to `/strategies` instead).
   */
  onSuccess?: (strategyId: string) => void;
  /**
   * Contribution-mode dismiss terminal (fail-safe redirects + 404-after-
   * finalize). Manager mode ignores this (it navigates to `/strategies`).
   */
  onClose?: () => void;
  /**
   * 162-06 / HONEST-06 / D-162-3 — the stored key this wizard was opened ON,
   * from the /my-strategies placeholder row the owner clicked.
   *
   * Two seams here, and the connect step owns the rest: the step initializer
   * below starts on `connect_key` so the saved-key summary is what the owner
   * SEES (the whole requirement is that the choice is visible and changeable),
   * and `apiKeyId` is seeded from it.
   *
   * Absent for the manager route and every other overlay mount.
   */
  preselectKey?: PreselectedKey | null;
  /**
   * 162-06 — "Use a different key". Threaded straight through to the connect
   * step; the OVERLAY owns the decision because dropping the preselect must
   * remount this component (its `useState` initializers read the preselect
   * once, so flipping a flag in place would leave them holding the rejected
   * key).
   */
  onUseDifferentKey?: () => void;
}

const STEP_INDEX: Record<WizardStepKey, 1 | 2 | 3 | 4 | 5> = {
  connect_key: 1,
  sync_preview: 2,
  metadata: 3,
  // Phase 53 / APPLY-02: the read-only Review & confirm recap takes ordinal
  // 4 on both branches; Submit shifts 4 → 5 to match. Pure step-indexing /
  // telemetry-ordinal change — the transition logic, autosave, and the
  // finalize POST contract are unchanged.
  review: 4,
  submit: 5,
  csv_upload: 1,
  csv_preview: 2,
  // QA report 2026-05-21 ISSUE-010: CSV branch had 4 steps
  // (Upload → Preview → Profile → Submit). Phase 53 inserts csv_review at
  // ordinal 4 and csv_submit shifts 4 → 5 to match.
  csv_metadata: 3,
  csv_review: 4,
  csv_submit: 5,
};

/**
 * Phase 94 / WIZ-04: the ordered API-branch step keys the clickable-stepper
 * forward-navigability check walks. Only the API branch is clickable this
 * phase (composite-wizard scope); the CSV branch stays inert.
 */
const API_STEP_ORDER: WizardStepKey[] = [
  "connect_key",
  "sync_preview",
  "metadata",
  "review",
  "submit",
];

/**
 * Phase 15 fix: debounce window for the CSV strategy-name autosave (below).
 * Named to match the same-directory `*_MS` timing-constant convention
 * (SyncPreviewStep.tsx: SLOW_HINT_MS, POLL_BACKOFF_MS, …). The autosave test
 * waits 500 ms — comfortably past this window — so keep them consistent.
 */
const NAME_AUTOSAVE_DEBOUNCE_MS = 400;

/** Phase 15 / CSV-01..CSV-02 — preview shape returned by /api/strategies/csv-validate. */
type CsvFmt = "daily_returns" | "daily_nav" | "trades";
interface CsvPreview {
  row_count: number;
  date_range: [string, string];
  columns_detected: string[];
  first_rows: Record<string, unknown>[];
  last_rows: Record<string, unknown>[];
  info_rules?: string[];
  return_unit?: ReturnUnitRead | null;
}

export function WizardClient({
  initialDraft,
  initialDraftKind = null,
  entryContext = "manager",
  sourceOverride,
  onSuccess,
  onClose,
  preselectKey = null,
  onUseDifferentKey,
}: WizardClientProps) {
  const router = useRouter();
  // Phase 110: the useSearchParams hook keeps running unconditionally (hooks
  // rules) but contribution mode never depends on route searchParams — it
  // passes `sourceOverride` instead (Pitfall 3). Manager mode is unchanged.
  const searchParams = useSearchParams();
  const isContribution = entryContext === "contribution";
  // ONE expression, read by BOTH the prop that decides the render and the
  // routing guard that decides whether a server refusal on that field is
  // deliverable (153.2 review WR-01). Two spellings of this fact is how the
  // guard and the render drift into disagreeing.
  const showCapitalQuestion = isContribution;

  // Phase 15: ?source=csv branch detection. Default 'api' for back-compat.
  // The query param is read once at mount; tab navigation changes are not
  // supported (the wizard expects a fresh page load on branch switch).
  // Phase 110: `sourceOverride` wins when present (the overlay owns the toggle
  // and remounts via key={source}); otherwise the URL drives it as before.
  const source: "api" | "csv" =
    sourceOverride ?? (searchParams.get("source") === "csv" ? "csv" : "api");

  // Hydration safety (fix for React #418 on `?source=csv`):
  //
  // localStorage is browser-only. Reading it during render produces a
  // different value on SSR (no window) vs the first client render
  // (window present), and any useState initializer that consumes the
  // result then renders different DOM on the two passes — React aborts
  // hydration and unmounts the tree (the user-visible symptom was the
  // CSV upload form vanishing). The previous `useRef` + conditional
  // assignment pattern hit the same trap.
  //
  // The fix: every useState below initializes from SSR-deterministic
  // inputs (`source`, `initialDraft`) only. The single `useEffect` at
  // the top of the body reads localStorage once after mount and applies
  // any resume overrides via setState, producing one extra paint for
  // resume scenarios. The first-paint markup is identical on SSR and
  // CSR, so React #418 cannot fire.
  // Phase 315: a multi-key draft keeps the token it was created under. Its next key is filed by
  // that token, so a fresh one would start a second draft and leave this one behind.
  const draftSessionId =
    initialDraft && initialDraft.api_key_id === null
      ? (initialDraft.wizard_session_id ?? null)
      : null;
  const [wizardSessionId, setWizardSessionId] = useState<string>(
    () => draftSessionId ?? newWizardSessionId(),
  );

  /**
   * Phase 154 / WIZCONT-01 (TWIN-6) — the draft's branch, resolved BEFORE any
   * step is chosen.
   *
   * `initialDraftKind` is the authoritative answer and comes from
   * `deriveDraftKind` (the only place allowed to run the composite-vs-CSV
   * membership probe). The fallback is NOT a second discriminator: it says
   * "a draft handed to this branch belongs to this branch", which is exactly
   * what `draftMatchesSource` guarantees for both production callers, and it
   * reproduces the pre-154 behavior for a caller that supplies no kind.
   *
   * Props only — SSR-deterministic, per the hydration docblock above.
   */
  const draftKind: WizardDraftKind | null = initialDraft
    ? (initialDraftKind ?? (source === "csv" ? "csv" : "api"))
    : null;

  /**
   * The step a resumed draft lands on. Read by BOTH the initializer below and
   * `handleResume` — one expression, because two spellings of "where does this
   * draft resume" is how the mount and the button drift into disagreeing.
   */
  const draftResumeStep: WizardStepKey =
    draftKind === "csv" ? "csv_upload" : "sync_preview";

  const [step, setStep] = useState<WizardStepKey>(() => {
    // ⭐ 162-06 — A PRESELECT IS CONSULTED BEFORE THE DRAFT, and the ordering is
    // the requirement rather than a preference. The owner clicked a specific
    // stored key; landing them on `sync_preview` (which is where a draft
    // resumes) would skip the one screen that says WHICH key this is about and
    // offers to change it. The overlay has already refused to hand us a draft
    // belonging to a different key, so when both are present they name the same
    // key — and "Continue with this key" resolves onto that same draft through
    // the server's own idempotent reuse arm.
    // Not on the CSV branch: it has no such step, so the page stayed empty (Phase 315).
    if (preselectKey && source !== "csv") return "connect_key";
    // ⭐ THE DRAFT IS CONSULTED FIRST. Before Phase 154 the `source === "csv"`
    // short-circuit sat above this and returned "csv_upload" without ever
    // looking at `initialDraft` — so a CSV draft could never resume (the
    // banner is gated on the draft, and the CSV branch never learned there
    // was one). That is the same class as the overlay's `initialDraft={null}`:
    // the step was chosen before the draft was consulted.
    if (initialDraft) return draftResumeStep;
    if (source === "csv") return "csv_upload";
    return "connect_key";
  });

  const [strategyId, setStrategyId] = useState<string | null>(
    initialDraft?.id ?? null,
  );
  // 162-06 — the draft's own key wins when there is one (it is the persisted
  // fact); otherwise the preselected key seeds this, so a step that reads
  // `apiKeyId` is not looking at a null for a key the owner has already named.
  // The two cannot disagree: the overlay only offers a draft whose
  // `api_key_id` IS the preselected key.
  const [apiKeyId, setApiKeyId] = useState<string | null>(
    initialDraft?.api_key_id ?? preselectKey?.id ?? null,
  );

  const [showResumeBanner, setShowResumeBanner] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);

  // Phase 218 (CONTEXT `### Wizard resume banner`): while a draft's resume
  // choice is pending, the banner is the ONLY content. Whether a choice is
  // pending is knowable only after the async `loadWizardState` settles, so the
  // draft step must not mount before hydration either. Otherwise the step (and
  // its effects, e.g. the sync poll) is already running under the banner and
  // the choice is pre-made. `loadWizardState` never throws, so `hydrated`
  // always settles. Declared here, ahead of the effects that read it.
  const stepHeld = Boolean(initialDraft) && (!hydrated || showResumeBanner);

  const [syncSnapshot, setSyncSnapshot] = useState<SyncPreviewSnapshot | null>(
    null,
  );
  // Phase 94.1 / F2 — MultiKeyConnectStep reports whether connect_key holds
  // UNSAVED panel/credential edits (a new/edited key not yet flushed through
  // its Continue → set-members POST). While dirty, connect_key counts as
  // INCOMPLETE so the clickable stepper cannot jump forward past it
  // (`stepCompleted('connect_key')` below). This closes the hole where a user
  // returns to connect_key after review, edits a panel, then clicks the
  // review/submit stepper cell (bypassing Continue) — the edits would be
  // silently dropped and the strategy would finalize with the OLD members +
  // OLD snapshot. Backward navigation stays free. Reset to false whenever the
  // step unmounts (the child's cleanup) so it never lingers on a later step.
  const [connectKeyDirty, setConnectKeyDirty] = useState<boolean>(false);
  const [metadataDraft, setMetadataDraft] = useState<MetadataDraft | null>(
    initialDraft
      ? {
          name: initialDraft.name ?? null,
          description: initialDraft.description ?? "",
          categoryId: initialDraft.category_id ?? null,
          strategyTypes: initialDraft.strategy_types ?? [],
          subtypes: initialDraft.subtypes ?? [],
          markets: initialDraft.markets ?? [],
          // QA report 2026-05-21 ISSUE-004: create_wizard_strategy seeds
          // strategies.supported_exchanges from api_keys.exchange in
          // lowercase ('bybit'/'okx'/'binance' for check-constraint
          // compliance), but the MetadataStep chip group uses
          // case-sensitive .includes() against EXCHANGES (canonical
          // 'Bybit'/'OKX'/'Binance'). Without normalization the chip
          // appears unselected on resume, the user clicks it, and the
          // array grows to ['bybit', 'Bybit'] — persisted verbatim into
          // strategies.supported_exchanges and surfaced as duplicated
          // copy on the review and admin views.
          supportedExchanges: canonicalizeExchangeList(
            initialDraft.supported_exchanges ?? [],
          ),
          leverageRange: initialDraft.leverage_range ?? "",
          aum: initialDraft.aum?.toString() ?? "",
          maxCapacity: initialDraft.max_capacity?.toString() ?? "",
          // #597 — restore the persisted asset class on resume; the DB column
          // is NOT NULL DEFAULT 'traditional', so null only occurs pre-catch-up.
          assetClass: initialDraft.asset_class ?? "traditional",
        }
      : null,
  );

  // savedAt must initialize to null synchronously: the value is rendered
  // by WizardChrome as `new Date(savedAt).toLocaleTimeString(...)`, so a
  // useState lazy initializer that calls Date.now() would resolve to
  // different timestamps on SSR vs client first render and a minute-
  // boundary or locale-format difference would trip React hydration
  // mismatch. Backfill via the hydration effect below instead.
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [toastKey, setToastKey] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  /**
   * 154-06 / WIZCONT-02. True when the last connect was resolved by the server
   * onto a strategy the user ALREADY had — the token-less re-connect of
   * credentials we already hold. Drives one neutral line; see the strip below.
   *
   * ⭐ IT LIVES HERE, NOT IN `ConnectKeyStep`, FOR A MECHANICAL REASON: the
   * dedup arrives on the SUCCESS path, and success calls `handleConnectSuccess`
   * → `setStep("sync_preview")` in the same commit, so `ConnectKeyStep`
   * unmounts before any strip of its own could paint a single frame. The
   * notice belongs to the chrome that survives the step change — which is also
   * where its visual donor, the session-expired strip, already lives.
   */
  const [dedupedExisting, setDedupedExisting] = useState(false);
  /**
   * 213 KEYFLOW / CR-02 (founder option 1, 2026-11-14). True when that dedup
   * landed on the strategy THIS wizard session already held — the F6 session
   * fence answering a resubmit (typically after "Try another key") with the
   * original draft and its original key, without validating the credentials
   * just typed. A fallback sentence that told the person the credentials they
   * just typed were already connected would be false there, so the strip says
   * what happened instead. (Phase 228 / CONN-02: that fallback sentence is itself
   * now narrowed to what this submission did to the key, for the same reason.)
   * Set and cleared with `dedupedExisting`, from the same result.
   */
  const [dedupedKeptDraft, setDedupedKeptDraft] = useState(false);
  /**
   * 213 / R3-M2. True when the dedup is known only through the step's
   * `heldSession` flag (an earlier attempt ended unanswered): the server
   * answered with SOME existing strategy, which may be this setup's own draft
   * or an earlier setup's, so the strip may not claim the specific "kept …
   * original key" sentence. Mutually exclusive with `dedupedKeptDraft`.
   */
  const [dedupedHeldOnly, setDedupedHeldOnly] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Phase 315: a refused delete closed the dialog, so the draft looked deleted.
  const [deleteState, setDeleteState] = useState<"idle" | "busy" | "failed">("idle");
  const closeDeleteDialog = () => {
    setConfirmDelete(false);
    setDeleteState("idle");
  };
  const [requestCallOpen, setRequestCallOpen] = useState(false);
  const wizardStartFiredRef = useRef(false);

  // Phase 15 / CSV-01..CSV-02 — CSV-branch state. The user-typed strategy
  // name is restored from localStorage on resume so it survives tab close.
  // csvFmt + csvPreview are NOT persisted (the parsed file is too large for
  // localStorage) — a resumed CSV draft requires the user to re-upload, but
  // the strategy name is preserved (applied via the hydration effect below).
  const [csvFmt, setCsvFmt] = useState<CsvFmt | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvPreview | null>(null);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  // Phase 19.1 — parsed daily-return rows from the csv-validate envelope.
  // Held in component state (NOT persisted to localStorage — same reason
  // csvPreview isn't persisted: too large + resume requires re-upload).
  // Forwarded to CsvSubmitStep so the csv-finalize POST body includes
  // `daily_returns_series` for fmt=daily_returns/daily_nav. Without this
  // wiring the route rejects with CSV_INVALID_FORMAT "received 0 rows".
  const [csvDailyReturnsSeries, setCsvDailyReturnsSeries] = useState<
    { date: string; daily_return: number }[] | undefined
  >(undefined);
  const [csvValidationPassed, setCsvValidationPassed] = useState<boolean>(false);
  const [strategyName, setStrategyName] = useState<string>("");
  // CR-01 (140.4-REVIEW) — the durable half of the CSV double-submit fence.
  // Holds the content fingerprint (name + series) captured at the moment a CSV
  // submit FAILED, or null when the live session has no burned submission. A
  // later change to the name or the series is then detectable as a DIFFERENT
  // submission, which must not reuse the session id the failed attempt already
  // spent — otherwise the server's 23505 idempotency arm resolves it onto the
  // strategy the first attempt created. A ref (not state) because reading it
  // must never itself trigger a render, and the mint below is the only writer
  // of the derived session id.
  //
  // RT-3 (v1.19 red team, Phase 146.1-07) — this ref is now the in-session
  // CACHE of a value that also lives in the SIGNED wizard-state envelope. It is
  // hydrated from that envelope on mount and written through at both the set
  // and clear sites below, so a reload no longer disarms the fence. Before
  // RT-3, `wizardSessionId` was persisted while its burn was not — so a refresh
  // restored the spent session id with nothing left to retire it.
  //
  // ⚠️ RT-3 IS DEFENSE IN DEPTH. The OPERATIVE fence is the SERVER-side
  // equality refusal at `src/app/api/strategies/csv-finalize/route.ts:820-863`
  // (shipped 2026-08-18), which refuses a resubmit whose committed series does
  // not match. This ref never justifies weakening that arm.
  const failedCsvSubmitSigRef = useRef<string | null>(null);
  // QA report 2026-05-21 ISSUE-010: classification metadata captured on
  // the new csv_metadata step. Reused MetadataStep shape — same fields as
  // the API branch's metadataDraft, but populated by the CSV-only user
  // typing instead of detection from synced trades.
  const [csvMetadataDraft, setCsvMetadataDraft] = useState<MetadataDraft | null>(null);

  /**
   * 153.2-05 / WIZFORM-01 — THE HANDOFF. A refusal `finalize-wizard` raised
   * about one metadata field, carried back to the step that owns that field.
   *
   * ⚠️ This client is the only owner of `step`, which is why the routing has to
   * land here rather than inside `SubmitStep`: taking the user to the field
   * means a step change, and a step change means this component.
   *
   * ⛔ `metadataDraft` IS NOT RESET (UI-SPEC Surface 3, Gate D). The user is
   * returned to a POPULATED form with one field flagged — never to a blank one.
   * A form that loses its contents on a validation failure is a worse outcome
   * than the envelope this replaces.
   *
   * Cleared whenever the user leaves the step or completes it, so a stale
   * refusal cannot outlive the edit that fixed it.
   */
  const [metadataServerFieldError, setMetadataServerFieldError] = useState<{
    field: MetadataFieldId;
    code: WizardErrorCode;
  } | null>(null);

  // Single post-mount localStorage read. Computes resume overrides from
  // the LS payload (if any) and applies them via setState. `hydrated`
  // gates the wizard_start telemetry so the funnel id reflects the
  // resumed wizardSessionId, not the throwaway one from useState init.
  //
  // P473: loadWizardState is async (HMAC verify). Wrap in an inner async
  // IIFE so the useEffect signature stays sync.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const loaded = await loadWizardState();
        if (cancelled) return;
        // Phase 164.2.1 / SESSIONID-FENCE — the key THIS mount will submit
        // under, and `null` when it will submit under none.
        //
        // Hoisted into a local rather than passed inline because the decline
        // warning below has to read the SAME value; recomputing the expression
        // there would let the two drift apart, and a triage label computed from a
        // different key than the gate saw is worse than no label.
        //
        // API branch: deliberately the SAME expression that seeds the
        // `apiKeyId` state above, so the gate compares the stored token against
        // exactly the key the submission carries; reading the state variable
        // here instead would make the comparison depend on render timing.
        //
        // ⛔ CSV branch: a LITERAL `null`, and this ternary is what makes the
        // "no key on the CSV branch" sentences in `localStorage.ts` true by
        // CONSTRUCTION rather than merely usually-true. `ContributionWizard
        // Overlay` passes `preselectKey` regardless of source and renders the
        // "CSV upload" pill under a live preselect, so "Finish setup → on key
        // B" followed by "CSV upload" arrives here with a preselect in hand.
        // A CSV submission carries no key, so a key comparison on this branch
        // can never decline anything MEANINGFUL — the only thing it can do is
        // strip a live CSV session id together with the `failedCsvSubmitSig`
        // burn riding on it (the gate emits the pair or neither), which is
        // precisely the RT-3 hazard of a fresh id with the burn gone. Claiming
        // no key is therefore the honest claim, not a loophole. Pinned by
        // `ContributionWizardOverlay.csv-preselect-burn.test.tsx`.
        const incomingApiKeyId =
          source === "csv"
            ? null
            : (initialDraft?.api_key_id ?? preselectKey?.id ?? null);
        const overrides = deriveWizardResumeOverrides(
          loaded,
          source,
          initialDraft?.id ?? null,
          incomingApiKeyId,
        );
        // Phase 164.2.1 / SESSIONID-FENCE — THE DECLINE MUST NOT BE SILENT.
        //
        // `deriveWizardResumeOverrides` refuses by OMISSION — it just does not
        // emit `wizardSessionId` — so the branch below cannot tell a decline from
        // "nothing was stored", an unverifiable payload, or a fresh tab nonce.
        // Every other refusal in the storage module says so on the console
        // (`localStorage_payload_refused: …`); this one decides which idempotency
        // token the submission carries, and a key-resolution regression that
        // declined EVERY API resume would be indistinguishable in production from
        // the fence working. A payload that LOADED and HELD a session id which
        // did not come back is therefore reported here.
        //
        // ⛔ NEVER the key ids or the session id themselves — a coarse reason
        // only, and no user data.
        //
        // ⚠️ The reason is a TRIAGE LABEL recomputed at this call site, NOT the
        // gate. It is deliberately written to degrade rather than lie: anything it
        // cannot account for — including a condition the derivation grows later —
        // falls through to "other" instead of being mislabelled as a key refusal.
        if (loaded?.wizardSessionId && !overrides.wizardSessionId && !draftSessionId) {
          let reason = "other";
          if ((loaded.source ?? "api") !== source) {
            reason = "source_mismatch";
          } else if (incomingApiKeyId !== null) {
            if (typeof loaded.apiKeyId !== "string") {
              // Payloads written before this phase carry no key at all — the
              // accepted one-time cost on the record (CONTEXT.md D-02). Named
              // apart from a real mismatch so the transient post-ship population
              // is not read as a live defect.
              reason = "stored_key_absent";
            } else if (loaded.apiKeyId !== incomingApiKeyId) {
              reason = "key_mismatch";
            }
          } else if (source === "api" && typeof loaded.apiKeyId === "string") {
            // Phase 213 / KEYFLOW decision (a) — this mount named NO key (no draft,
            // no preselect) and the stored pointer holds one, so
            // `deriveWizardResumeOverrides` declined its session id. Fixed string:
            // never the key id.
            reason = "incoming_key_unknown";
          }
          // COUNTABLE, not merely diagnosable. A console warning is a Sentry
          // breadcrumb; it cannot answer "how often does this fence fire in
          // production", which is the only question that distinguishes working
          // correctly from an over-declining regression. `step` carries the
          // reason label — never a key id, never a session id.
          trackForQuantsEventClient("wizard_session_id_not_restored", {
            step: reason,
          });
          console.warn(
            `[wizard] session_id_not_restored: ${reason} — submitting under a fresh token`,
          );
        }
        if (overrides.wizardSessionId && !draftSessionId) {
          setWizardSessionId(overrides.wizardSessionId);
        }
        // RT-3 — re-seat the burn alongside the session id it retired.
        // `deriveWizardResumeOverrides` emits the two together or not at all, so
        // the fence can never be armed against an id the burn never applied to.
        if (overrides.failedCsvSubmitSig) {
          failedCsvSubmitSigRef.current = overrides.failedCsvSubmitSig;
        }
        if (overrides.step) {
          setStep(overrides.step);
        }
        if (overrides.strategyName !== undefined) {
          setStrategyName(overrides.strategyName);
        }
        if (overrides.showResumeBanner) {
          setShowResumeBanner(true);
        }
        if (initialDraft) {
          setSavedAt(Date.now());
        }
      } catch (err) {
        // A throw after the load (derivation, tracking, a setter) must not strand a
        // draft user on a blank wizard: `stepHeld` reads `hydrated`, so it settles in `finally`.
        console.error("[wizard] hydration failed", err);
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Run once on mount. `source`, `initialDraft` AND `preselectKey` come from
    // props/URL and are stable for the lifetime of this component instance —
    // `preselectKey` is named explicitly because 164.2.1 made this effect
    // capture it, and a disable justified by a list that omits what it captures
    // licenses nothing. Its stability is structural, not incidental: the
    // contribution overlay's remount key includes `activePreselect?.id`
    // (ContributionWizardOverlay.tsx), so choosing a different key tears this
    // instance down rather than changing the prop in place, and the manager
    // route never passes one at all. ⚠️ A future caller that mutates
    // `preselectKey` WITHOUT a remount would silently gate the session-id
    // restore on a key this effect read once and never re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (wizardStartFiredRef.current) return;
    wizardStartFiredRef.current = true;
    trackForQuantsEventClient("wizard_start", {
      wizard_session_id: wizardSessionId,
      resume: Boolean(initialDraft),
    });
  }, [hydrated, wizardSessionId, initialDraft]);

  useEffect(() => {
    // Gate on `hydrated` so resumed sessions don't double-fire: without
    // this gate, mount fires step_view with the throwaway wizardSessionId,
    // then the LS-hydration effect updates wizardSessionId (and possibly
    // step), retriggering this effect under the resumed identity. The
    // funnel would see two step_view_N events per resume.
    // 218: a held step is not viewed; the event fires when the chosen step mounts.
    if (!hydrated || stepHeld) return;
    trackForQuantsEventClient(`wizard_step_view_${STEP_INDEX[step]}` as const, {
      wizard_session_id: wizardSessionId,
      step,
    });
  }, [hydrated, stepHeld, step, wizardSessionId]);

  // F6 (H-0187/M-0238): read `step` through an Effect Event inside the auth
  // listener so the subscription does NOT tear down + re-subscribe on every
  // step transition. The previous `[wizardSessionId, step]` deps churned the
  // supabase-js auth channel on each step, leaving a teardown→resubscribe
  // window in which a token-refresh SIGNED_OUT could fire unheard (the wizard
  // then 401s on finalize and misreports it as KEY_NETWORK_TIMEOUT). The
  // listener now mounts once per wizard_session_id; telemetry still reports the
  // live step because an Effect Event always reads the latest render's `step`.
  // This replaces the former render-time `stepRef.current = step` write, which
  // react-hooks/refs forbids.
  const onSignedOut = useEffectEvent(() => {
    setSessionExpired(true);
    trackForQuantsEventClient("wizard_error", {
      wizard_session_id: wizardSessionId,
      step,
      code: "SESSION_EXPIRED",
    });
  });

  useEffect(() => {
    const supabase = createClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event) => {
        if (event === "SIGNED_OUT") onSignedOut();
        // The notice sends people to sign in in a new tab, and this tab hears of it.
        if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") setSessionExpired(false);
      },
    );
    return () => {
      subscription.unsubscribe();
    };
  }, [wizardSessionId]);

  // NEW-C14-11: bfcache restore guard. After the user clicks Submit and the
  // browser navigates away, bfcache may restore the final step with the
  // Submit button still live and localStorage cleared. Re-clicking Submit
  // re-POSTs finalize → CSV path mints a duplicate (NEW-C14-01); API path
  // hits the confusing 22023→403. On bfcache restore, re-run loadWizardState:
  // if no draft pointer is found redirect to /strategies (the submitted
  // strategy is there with its pending badge).
  useEffect(() => {
    function handlePageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      // Fire-and-forget: check LS for a draft pointer. If absent, the wizard
      // was finalized — route to /strategies to prevent re-submit.
      // FINDING-5: wrap in try/catch so a loadWizardState exception (localStorage
      // access denied in strict browser policy, JSON parse error on corrupted
      // value) doesn't silently swallow and leave the Submit button active.
      // Fail-safe: redirect on throw to prevent the duplicate-submit the guard
      // was added to prevent.
      void (async () => {
        try {
          const loaded = await loadWizardState();
          if (!loaded?.strategyId && !loaded?.wizardSessionId) {
            // Phase 110: contribution mode dismisses the overlay instead of
            // navigating to the 109 manager-guarded /strategies route.
            if (isContribution) onClose?.();
            else router.push("/strategies");
          }
        } catch (err) {
          console.error("[wizard] bfcache restore loadWizardState threw:", err);
          // Fail safe: dismiss/redirect to prevent re-submit of an
          // already-finalized wizard.
          if (isContribution) onClose?.();
          else router.push("/strategies");
        }
      })();
    }
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [router, isContribution, onClose]);

  // Phase 15 fix (2026-05-27): autosave the CSV strategy name as the user
  // types so a tab refresh/close BEFORE "Validate and continue" doesn't drop
  // it. Pre-fix the name only reached localStorage inside the csv_upload
  // onSuccess handler (after a successful validate), so a user who typed a
  // name and refreshed lost it — Phase 15 VERIFICATION item #4 ("strategyName
  // pre-populated on refresh"), confirmed failing by /qa. The restore path
  // (deriveWizardResumeOverrides → setStrategyName → CsvUploadStep
  // initialStrategyName backfill) already worked; the gap was purely that
  // nothing was ever saved. Debounced (400ms) to coalesce keystrokes into one
  // signed-envelope write; gated on `hydrated` so the post-mount restore paint
  // doesn't fire a redundant echo write. Updates savedAt (the persistent
  // "Draft saved · HH:MM" label) but intentionally does NOT tick the toast —
  // a "Progress saved" popup on every typing pause would be noise.
  useEffect(() => {
    if (source !== "csv" || step !== "csv_upload" || !hydrated) return;
    if (strategyName.trim().length === 0) return;
    const timer = setTimeout(() => {
      void saveWizardState({
        // "" sentinel: the CSV branch has no server draft until submit —
        // same value the other CSV saveWizardState calls below use.
        strategyId: "",
        wizardSessionId,
        step: "csv_upload",
        source: "csv",
        strategyName,
        // 164.2.1 — the LITERAL null, never the `apiKeyId` state. See the
        // ternary at the `deriveWizardResumeOverrides` call site above: this is
        // a CSV save, the CSV branch carries no key, and stamping a preselected
        // key here is what would let the gate strip a CSV burn.
        apiKeyId: null,
      }).then((stored) => {
        if (stored) setSavedAt(Date.now());
      });
    }, NAME_AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // 164.2.1 — the payload above captures NOTHING key-related (it stamps a
    // literal), so nothing key-related belongs in these deps.
  }, [source, step, hydrated, strategyName, wizardSessionId]);

  // RANK-08 (159-07) — the CLASSIFICATION half of the CSV submission identity.
  // Read off `csvMetadataDraft`: that is the draft `CsvSubmitStep` posts as
  // `metadata.category_id` / `metadata.asset_class`, and therefore the one the
  // 146.2 classification-conflict 409 refuses on. (The API branch's
  // `metadataDraft` never reaches csv-finalize and is deliberately NOT read
  // here.) Narrowed to two primitives so the effect/callback deps below compare
  // by VALUE — depending on the draft OBJECT would re-run on every unrelated
  // metadata keystroke.
  const csvCategoryId = csvMetadataDraft?.categoryId ?? null;
  const csvAssetClass = csvMetadataDraft?.assetClass ?? null;

  // CR-01 (140.4-REVIEW) — the durable double-submit fence. When the CSV
  // wizard's submission content (name, series or classification) changes AFTER
  // a failed submit, mint a fresh wizard_session_id so the changed submission
  // is a NEW one by construction and the server's 23505 idempotency arm can
  // only ever fire for a genuine repeat. Keyed on the CONTENT signature, not
  // array identity: a re-upload of the same file yields an equal-but-new-
  // reference series and must NOT mint (that repeat is exactly what the
  // idempotent 200 arm serves).
  useEffect(() => {
    if (source !== "csv") return;
    const burned = failedCsvSubmitSigRef.current;
    if (burned === null) return;
    // RT-3 — NOTHING TO COMPARE YET. The series is deliberately not persisted
    // (too large for localStorage), so immediately after a reload the burn is
    // restored while `csvDailyReturnsSeries` is still undefined. Comparing then
    // would find a "change" that the user never made and re-mint on every
    // refresh — which would break the case this fence must NOT touch: an
    // IDENTICAL retry after a reload, whose whole point is to reuse the session
    // id so the server's idempotent 200 arm echoes the committed strategy
    // instead of creating a second one. In-session this guard is inert: the
    // series is only ever set (never unset) by a successful upload, so it is
    // always defined by the time a submit can fail.
    if (csvDailyReturnsSeries === undefined) return;
    const current = csvSubmissionFingerprint(
      strategyName,
      csvDailyReturnsSeries,
      csvCategoryId,
      csvAssetClass,
    );
    if (current === burned) return;
    // A material change to a burned submission: retire the spent session id.
    // R4 (v1.19 review of 146.1) — MINT FIRST, INTO A LOCAL. The React setter
    // and the persisted envelope are fed from this ONE local, so the pair
    // (session id, burn) cannot de-sync — the same house rule the burn site
    // below states. Writing the envelope before the swap persisted the RETIRED
    // id next to the CLEARED burn, and a reload in that window resumed a spent
    // session id with the fence disarmed: the corrected resubmit then takes the
    // server's equality refusal with no burn left to re-mint it, and nothing
    // repairs it (the name autosave is gated on step `csv_upload`; this fires
    // past it).
    const nextWizardSessionId = newWizardSessionId();
    failedCsvSubmitSigRef.current = null;
    // RT-3 write-through: clear the PERSISTED burn too, so a legitimately
    // different resubmit is not blocked forever by a burn that outlives the
    // content it described. Explicit `null` — the field is sticky, so omitting
    // it would carry the stale burn forward. ONE call carries both halves: the
    // save queue serializes by CALL order, so a single call cannot be
    // interleaved — no second save, no flush choreography.
    void saveWizardState({
      strategyId: "",
      wizardSessionId: nextWizardSessionId,
      step,
      source: "csv",
      strategyName,
      failedCsvSubmitSig: null,
      // 164.2.1 — literal null: CSV save, no key on this branch.
      apiKeyId: null,
    });
    setWizardSessionId(nextWizardSessionId);
    // The RETIRED session id (the one the failed submit spent) — so an operator
    // can correlate the re-mint with the earlier wizard_error on that session.
    trackForQuantsEventClient("wizard_csv_session_reminted", {
      wizard_session_id: wizardSessionId,
    });
    // wizardSessionId is read only for telemetry; the mint sets a NEW one, but
    // this effect early-returns on the resulting re-run (ref is now null), so
    // there is no loop.
    //
    // ⚠️ RANK-08 — `csvCategoryId` / `csvAssetClass` MUST STAY IN THIS ARRAY.
    // A fingerprint widened with classification but read through a dep array
    // that omits it compares YESTERDAY's classification, reports "no material
    // change", and the 409's remedy dead-ends exactly as it did before the
    // widening. Listing them makes the fence correct by construction rather
    // than by the accident that today every classification edit also moves
    // `step` (csv_metadata → csv_review).
  }, [
    source,
    strategyName,
    csvDailyReturnsSeries,
    csvCategoryId,
    csvAssetClass,
    wizardSessionId,
    step,
  ]);

  // CR-01 — record the content the FAILED submit was made with. The next
  // change past this fingerprint is what the effect above re-mints on. Stable
  // identity so CsvSubmitStep's submit handler isn't re-created per render.
  //
  // RT-3 — the same value is written THROUGH to the signed wizard-state
  // envelope, so the burn survives the refresh/tab-restore on which the fence
  // previously evaporated. The ref and the envelope are set from one expression
  // so they cannot disagree.
  const handleCsvSubmitFailed = useCallback(() => {
    const fingerprint = csvSubmissionFingerprint(
      strategyName,
      csvDailyReturnsSeries,
      csvCategoryId,
      csvAssetClass,
    );
    failedCsvSubmitSigRef.current = fingerprint;
    // Fire-and-forget, matching every other save on this branch (P473: the
    // envelope is signed with async Web Crypto). The server-side equality
    // refusal remains the operative fence if this write never lands.
    void saveWizardState({
      strategyId: "",
      wizardSessionId,
      step,
      source: "csv",
      strategyName,
      failedCsvSubmitSig: fingerprint,
      // 164.2.1 — literal null: CSV save, no key on this branch.
      apiKeyId: null,
    });
    // ⚠️ RANK-08 — same rule as the effect above: the classification values
    // MUST stay listed here. This callback CAPTURES the values it burns; a
    // stale dep array would record the burn against a classification the user
    // has already changed, and the re-mint comparison would then be made
    // against a fingerprint that never described the failed submit.
  }, [
    strategyName,
    csvDailyReturnsSeries,
    csvCategoryId,
    csvAssetClass,
    wizardSessionId,
    step,
  ]);

  /**
   * ⭐ 146.2-08 / B1 — THE USER-DRIVEN HALF OF THE RE-MINT.
   *
   * The effect above re-mints when the CONTENT changes past a burn. There is
   * one refusal that no content change can clear: the server's 409
   * `CSV_SESSION_REUSED`. That response burns the session id against the file
   * the user is submitting, and the user's answer to it is "yes, make this a
   * separate strategy" — the SAME file, deliberately. The content-keyed effect
   * cannot see that intent (`current === burned`), so the resubmit replays the
   * spent id and takes the same 409 forever, and neither reset control reaches
   * this branch (Start fresh needs `initialDraft`, Delete draft needs
   * `strategyId`; on the CSV branch both are structurally absent). This is the
   * escape hatch `CsvSubmitStep` renders as "Start a new strategy".
   *
   * ⚠️ MINT FIRST, INTO A LOCAL — the R4 house rule the effect above states at
   * length. The React setter and the persisted envelope are fed from this ONE
   * local so the (session id, burn) pair cannot de-sync; writing the envelope
   * before the swap would persist the RETIRED id beside the CLEARED burn, and a
   * reload in that window resumes a spent session with the fence disarmed.
   *
   * ⚠️ AND IT DELIBERATELY TOUCHES NOTHING ELSE. `csvPreview`,
   * `csvDailyReturnsSeries`, `csvMetadataDraft`, `strategyName` and `step` are
   * all left standing: the series is never persisted (too large for
   * localStorage), so resetting to `csv_upload` here would force a re-upload of
   * a file this component is already holding — the refusal would have cost the
   * user their work rather than one click.
   */
  const handleCsvStartNewStrategy = useCallback(() => {
    const nextWizardSessionId = newWizardSessionId();
    failedCsvSubmitSigRef.current = null;
    // ONE call carries both halves (the save queue serializes by call order),
    // and `failedCsvSubmitSig: null` is EXPLICIT because the field is sticky —
    // omitting it would carry the stale burn forward onto the fresh id.
    void saveWizardState({
      strategyId: "",
      wizardSessionId: nextWizardSessionId,
      step,
      source: "csv",
      strategyName,
      failedCsvSubmitSig: null,
      // 164.2.1 — literal null: CSV save, no key on this branch.
      apiKeyId: null,
    });
    setWizardSessionId(nextWizardSessionId);
    // Same event as the content-keyed re-mint: the FACT is identical (a session
    // id was retired) and operators correlate on the retired id, which is what
    // is reported here. `step` is what discriminates the two — the automatic
    // re-mint sends none — so a user-taken escape is countable without adding a
    // name to the closed `ForQuantsEvent` union.
    trackForQuantsEventClient("wizard_csv_session_reminted", {
      wizard_session_id: wizardSessionId,
      step: "csv_submit_start_new",
    });
  }, [step, strategyName, wizardSessionId]);

  /** After a CSV step: the browser holds the only copy, so nothing is claimed unless it was stored. */
  const noteCsvStep = (stored: boolean) => {
    if (!stored) return;
    setSavedAt(Date.now());
    setToastKey((k) => k + 1);
  };

  /**
   * ⚠️ Phase 164.2.1 / SESSIONID-FENCE — `keyId` IS A PARAMETER, NOT A CLOSURE
   * READ, and that is load-bearing rather than a style choice.
   *
   * `handleConnectSuccess` calls `setApiKeyId(result.apiKeyId)` and this
   * function IN THE SAME TICK. A `useCallback` recreates on the NEXT render, so
   * an `apiKeyId` read from this closure would be the PRE-connect key — `null`
   * on the credentials arm, and on the reuse arm the preselected id, which
   * happens to equal `result.apiKeyId` and therefore hides the defect in
   * exactly the preselect test one would write for it. This is the ONE
   * API-branch writer, so the wrong key here is the wrong key in the only
   * payload the fence reads on the API branch.
   */
  const persistPointer = useCallback(
    (nextStep: WizardStepKey, id: string | null, keyId: string | null) => {
      if (!id) return;
      // P473: saveWizardState is async (HMAC sign). Fire-and-forget —
      // the optimistic setSavedAt below + the server-side draft as the
      // source of truth mean we don't need to block on persistence.
      void saveWizardState({
        strategyId: id,
        wizardSessionId,
        step: nextStep,
        // 164.2.1 / IN-02 — `|| null`, and the empty string it collapses is a
        // REAL value arriving here, not a defensive flourish.
        // `handleConnectSuccess` is also `MultiKeyConnectStep`'s `onSuccess`,
        // and that step's success shape coalesces a null member key to `""`
        // (MultiKeyConnectStep.tsx, `apiKeyId: first.apiKeyId ?? ""`). The
        // field is documented as an `api_keys.id` or `null`; `""` is neither,
        // and the load-time validator would accept it (a string of length 0).
        // Inert today — a composite draft has `api_key_id = null` and the
        // overlay never offers one under a preselect, so the incoming key is
        // always `null` there and `""` is never compared — but a stored value
        // outside its own documented domain is one call-site change away from
        // being compared. Normalised HERE because this is the one API-branch
        // writer, which is the smallest place that makes code and docblock
        // agree.
        apiKeyId: keyId || null,
      });
      setSavedAt(Date.now());
      setToastKey((k) => k + 1);
    },
    [wizardSessionId],
  );

  // Phase 94 / WIZ-04 — clickable free stepper (API branch only).
  //
  // Completion predicate mirrors the render guards exactly (connect_key ⇔
  // strategyId, sync_preview ⇔ syncSnapshot, metadata/review ⇔ metadataDraft)
  // so free navigation can never reach a step whose data prerequisites are
  // absent — the review/submit guards below (strategyId && syncSnapshot &&
  // metadataDraft) would otherwise render a blank (research Pitfall 4).
  const stepCompleted = useCallback(
    (key: WizardStepKey): boolean => {
      switch (key) {
        case "connect_key":
          // Phase 94.1 / F2 — a strategy draft exists AND connect_key has no
          // uncommitted panel/credential edits. The `!connectKeyDirty` clause
          // blocks a forward stepper jump while the user is mid-edit on
          // connect_key (unsaved edits would otherwise be dropped, finalizing
          // stale members). Backward nav is unaffected (it never consults
          // completion — see stepNavigable's `target < current` fast-path).
          return strategyId != null && !connectKeyDirty;
        case "sync_preview":
          return syncSnapshot != null;
        case "metadata":
        case "review":
          return metadataDraft != null;
        // submit is never pre-completed; CSV keys are out of scope this phase.
        default:
          return false;
      }
    },
    [strategyId, syncSnapshot, metadataDraft, connectKeyDirty],
  );

  const stepNavigable = useCallback(
    (key: WizardStepKey): boolean => {
      // The active step is a no-op (not navigable).
      if (key === step) return false;
      const target = STEP_INDEX[key];
      const current = STEP_INDEX[step];
      // Backward is always allowed (state persists ⇒ no rework on return).
      if (target < current) return true;
      // Forward is allowed only when every lower-ordinal step is complete —
      // this blocks skipping past an incomplete step into a guard-failed blank.
      return API_STEP_ORDER.every(
        (s) => STEP_INDEX[s] >= target || stepCompleted(s),
      );
    },
    [step, stepCompleted],
  );

  // Clicking a step navigates and persists the resume pointer — nothing else.
  // No state clearing, no session regen: syncSnapshot/metadataDraft stay intact
  // so a backward-then-forward round-trip redoes no work (T-94-16).
  const handleStepSelect = useCallback(
    (key: WizardStepKey) => {
      // 153.2-05 — a server refusal belongs to the visit it was raised in.
      // Navigating away from metadata by any route retires it, so a user who
      // leaves and comes back does not meet a message about a submit they have
      // since abandoned.
      if (key !== "metadata") setMetadataServerFieldError(null);
      setStep(key);
      persistPointer(key, strategyId, apiKeyId);
    },
    [persistPointer, strategyId, apiKeyId],
  );

  /**
   * 153.2-05 / WIZFORM-01 — `SubmitStep` resolved a field-level code to the ONE
   * field it belongs to. Take the user there.
   *
   * The `persistPointer` companion is not optional: without it the resume
   * pointer still reads `submit`, so a reload would drop the user back on a
   * submit screen carrying a refusal they can neither see nor fix.
   *
   * ⛔ ANSWERS `false` RATHER THAN NAVIGATING BLIND (153.2 review WR-01). This
   * is the only place that knows BOTH which fields the metadata step renders
   * (`showCapitalQuestion` is decided here) and where the user is being sent.
   * Routing to a field that surface does not render produced a form that
   * refused every submit with no message, no focus target and no way to clear
   * it — `capitalOwnership` on the manager surface is the concrete instance.
   * Declining hands the refusal back to `SubmitStep`'s existing fall-through, so
   * the user reads the terminal envelope instead of meeting a silent wall.
   */
  const handleMetadataFieldError = useCallback(
    (field: MetadataFieldId, code: WizardErrorCode): boolean => {
      if (!metadataFieldIsRendered(field, { showCapitalQuestion })) return false;
      setMetadataServerFieldError({ field, code });
      setStep("metadata");
      persistPointer("metadata", strategyId, apiKeyId);
      return true;
    },
    [persistPointer, strategyId, showCapitalQuestion, apiKeyId],
  );

  const handleConnectSuccess = useCallback(
    (result: ConnectKeySuccess) => {
      setStrategyId(result.strategyId);
      setApiKeyId(result.apiKeyId);
      // Phase 94.1 / F1 — a (re)submitted key set invalidates any cached
      // crawl/stitch snapshot. On a first-time connect syncSnapshot is already
      // null (no-op); on a re-continue after a back-nav key/window CHANGE it
      // forces SyncPreviewStep past the cachedSnapshot short-circuit
      // (SyncPreviewStep.tsx: `if (cachedSnapshot) …`) into the DB
      // freshness/marker probe, so the factsheet reflects the CURRENT member
      // set — never a stale snapshot whose provenance ({A,B}) no longer matches
      // the persisted keys ({A,B,C}). WIZ-05 durability still applies from the
      // persisted COMPLETE composite row, not the discarded in-memory snapshot.
      setSyncSnapshot(null);
      // 154-06 / WIZCONT-02 — set from THIS result, every time, so it is
      // self-clearing: an ordinary connect after a deduped one carries no
      // marker and takes the notice down with it. A `true` that only ever got
      // set and never cleared would eventually be a claim about a different
      // submit.
      setDedupedExisting(result.deduped === true);
      // 213 / CR-02: `strategyId` is the id held BEFORE this result lands
      // (the setStrategyId above is not applied yet in this tick).
      const sameStrategy =
        result.deduped === true &&
        strategyId != null &&
        result.strategyId === strategyId;
      setDedupedKeptDraft(sameStrategy);
      // 213 / WR-02 + R3-M2 — an earlier attempt ended unanswered (Stop
      // waiting, the deadline, or a lost response): the server may hold a draft
      // this session never learned the id of, so the id comparison cannot see
      // it, and the dedup may equally be onto an earlier setup's strategy.
      setDedupedHeldOnly(
        result.deduped === true && !sameStrategy && result.heldSession === true,
      );
      setStep("sync_preview");
      // 164.2.1 — `result.apiKeyId`, never the `apiKeyId` state: setApiKeyId
      // above has not been applied yet in this tick.
      persistPointer("sync_preview", result.strategyId, result.apiKeyId);
      // The address may name another draft (`?draft=`): one that could not be opened, or one
      // this connect left. A reload must come back to the draft that is on screen.
      const addressDraft = searchParams.get("draft");
      if (!isContribution && addressDraft !== null && addressDraft !== result.strategyId) {
        window.history.replaceState(
          null,
          "",
          `/strategies/new/wizard?draft=${encodeURIComponent(result.strategyId)}`,
        );
      }
      trackForQuantsEventClient("wizard_step_complete_1", {
        wizard_session_id: wizardSessionId,
        strategy_id: result.strategyId,
        exchange: result.exchange,
      });
    },
    [wizardSessionId, persistPointer, strategyId, searchParams, isContribution],
  );

  const handleSyncComplete = useCallback(
    (snapshot: SyncPreviewSnapshot) => {
      setSyncSnapshot(snapshot);
      setStep("metadata");
      persistPointer("metadata", strategyId, apiKeyId);
      trackForQuantsEventClient("wizard_step_complete_2", {
        wizard_session_id: wizardSessionId,
        strategy_id: strategyId ?? undefined,
        trade_count: snapshot.tradeCount,
      });
    },
    [strategyId, wizardSessionId, persistPointer, apiKeyId],
  );

  const handleMetadataComplete = useCallback(
    (draft: MetadataDraft) => {
      setMetadataDraft(draft);
      // 153.2-05 — the step was completed, so whatever the server refused last
      // time has been re-answered. Keeping it would re-flag a field the user
      // has already dealt with the moment they came back.
      setMetadataServerFieldError(null);
      // Phase 53 / APPLY-02: metadata now advances to the read-only review
      // recap (not straight to submit). The review step's "Continue to create"
      // CTA advances to submit, where the unchanged finalize POST ("Submit for
      // review") fires.
      setStep("review");
      persistPointer("review", strategyId, apiKeyId);
      trackForQuantsEventClient("wizard_step_complete_3", {
        wizard_session_id: wizardSessionId,
        strategy_id: strategyId ?? undefined,
      });
    },
    [strategyId, wizardSessionId, persistPointer, apiKeyId],
  );

  const handleSubmitSuccess = useCallback(
    (finalStrategyId: string) => {
      trackForQuantsEventClient("wizard_submit_success", {
        wizard_session_id: wizardSessionId,
        strategy_id: finalStrategyId,
      });
      clearWizardState();
      // Phase 110 / CONTRIB-02: finalize terminal status is 'pending_review'
      // in manager mode and 'private' in contribution mode (the entry_context
      // POST field selects the server branch — plan 110-04).
      //
      // Contribution mode hands the finalized strategy id to the overlay's
      // onSuccess callback and stays put — it must NEVER navigate to the 109
      // manager-guarded /strategies route (an allocator would be bounced off).
      if (isContribution) {
        onSuccess?.(finalStrategyId);
        return;
      }
      // Manager mode: wizard finalize sets status='pending_review'. The public
      // detail page at /strategy/[id] filters status='published' (queries.ts:255)
      // so newly-submitted strategies 404 there. The list at /strategies
      // is what the user actually wants — their just-submitted strategy
      // appears in "My Strategies" with its pending badge. The
      // ?wizard_submitted=1 query param drives the status line on that page
      // ("Strategy submitted. It is listed below as pending review.").
      router.push(`/strategies?wizard_submitted=1`);
      router.refresh();
    },
    [wizardSessionId, router, isContribution, onSuccess],
  );

  const handleDeleteDraft = useCallback(async () => {
    if (!strategyId) {
      // No server draft yet; just clear local state.
      clearWizardState();
      // NEW-C14-08: regenerate wizardSessionId on clear so the stale
      // idempotency key is never reused (feeds NEW-C14-01 duplicate-submit).
      setWizardSessionId(newWizardSessionId());
      // NEW-C14-08: route CSV branch back to csv_upload, not connect_key
      // (connect_key matches no CSV render case → blank body, reload-only recovery).
      setStep(source === "csv" ? "csv_upload" : "connect_key");
      setStrategyId(null);
      setApiKeyId(null);
      setSyncSnapshot(null);
      setMetadataDraft(null);
      setConfirmDelete(false);
      // 140.3-10 — the resume banner offers to resume a draft that no longer
      // exists once this runs. `handleStartFresh` used to hide it up front;
      // now that Start fresh only OPENS the confirm dialog, the banner has to
      // be dismissed on the CONFIRMED delete instead, or a cancelled
      // confirmation would leave the user with no way back to their draft.
      setShowResumeBanner(false);
      return;
    }

    setDeleteState("busy");
    trackForQuantsEventClient("wizard_delete_draft", {
      wizard_session_id: wizardSessionId,
      strategy_id: strategyId,
    });

    try {
      const res = await wizardFetch(`/api/strategies/draft/${strategyId}`, {
        method: "DELETE",
      });
      // NEW-C14-08: only reset state on confirmed delete (2xx) or
      // confirmed-never-existed (404). On other errors, leave state intact
      // so the user can retry — the finally block previously reset
      // unconditionally, discarding the pointer to the real server draft.
      if (res.ok || res.status === 404) {
        // 404 after finalize: draft is finalized, route to /strategies.
        if (res.status === 404 && source !== "csv") {
          // A 404 after the wizard was previously on submit step means the
          // draft was finalized in another tab — dismiss/redirect. Phase 110:
          // contribution mode closes the overlay instead of navigating to the
          // 109 manager-guarded /strategies route.
          clearWizardState();
          setConfirmDelete(false);
          setDeleteState("idle");
          setShowResumeBanner(false);
          if (isContribution) onClose?.();
          else router.push("/strategies");
          return;
        }
        clearWizardState();
        // NEW-C14-08: regenerate wizardSessionId on confirmed delete.
        setWizardSessionId(newWizardSessionId());
        setStep(source === "csv" ? "csv_upload" : "connect_key");
        setStrategyId(null);
        setApiKeyId(null);
        setSyncSnapshot(null);
        setMetadataDraft(null);
        setConfirmDelete(false);
        setDeleteState("idle");
        setShowResumeBanner(false);
        // The address may still name the deleted draft (`?draft=`), and a reload would
        // look for it instead of the new one.
        if (!isContribution) {
          window.history.replaceState(
            null,
            "",
            `/strategies/new/wizard${source === "csv" ? "?source=csv" : ""}`,
          );
        }
      } else {
        console.error("[wizard] delete draft failed:", res.status, await res.text().catch(() => ""));
        if (res.status !== 401) {
          captureToSentry(new Error(`wizard draft delete answered ${res.status}`), {
            tags: { area: "wizard-delete-draft" },
          });
        }
        setDeleteState("failed");
      }
    } catch (err) {
      console.error("[wizard] delete draft threw:", err);
      setDeleteState("failed");
    }
  }, [strategyId, wizardSessionId, source, router, isContribution, onClose]);

  const handleResume = useCallback(() => {
    if (!initialDraft) return;
    setShowResumeBanner(false);
    // Honor the server-side draft. `draftResumeStep` is the SAME expression the
    // mount initializer used: sync_preview for an api/composite draft (the key
    // is already there but the sync status may be stale), csv_upload for a CSV
    // draft (Phase 154 — sending a CSV draft to sync_preview would land it on
    // an API-branch step with no key behind it).
    setStep(draftResumeStep);
    // 164.2.1 / SESSIONID-FENCE — the DRAFT'S OWN KEY, OR NOTHING.
    //
    // This resume is about THAT draft, so the only key claim its payload may
    // carry is the one the draft itself persisted. `api_key_id === null` is a
    // draft with no key (a composite, or a CSV-sourced one), and `null` is the
    // true value for it — the same reason every `saveWizardState` call on the
    // CSV branch below stamps a literal `null`, and the same reason
    // `persistPointer` normalises `""` away.
    //
    // ⛔ This used to read `initialDraft.api_key_id ?? apiKeyId`, justified by a
    // first-paint divergence between the draft and the `apiKeyId` state. The
    // fallback FABRICATED a claim: on a keyless draft it stamped whatever the
    // state held — on the contribution overlay, the PRESELECTED key — so the
    // stored payload asserted the draft had been built over a key it had never
    // been built over, and the fence downstream compares against exactly what
    // is written here. There is also no divergence to defend against: this
    // reads the `initialDraft` PROP directly, not a state derived from it.
    persistPointer(draftResumeStep, initialDraft.id, initialDraft.api_key_id);
    trackForQuantsEventClient("wizard_resume", {
      wizard_session_id: wizardSessionId,
      strategy_id: initialDraft.id,
    });
    // `apiKeyId` is deliberately NOT a dependency: this callback no longer reads
    // it (see above), and listing an unread value would re-create the handler on
    // every key change for no reason.
  }, [initialDraft, draftResumeStep, persistPointer, wizardSessionId]);

  /**
   * ⚠️ Phase 140.3-10 / TRAP-4 — `start_fresh` DESTROYS THE DRAFT, so it goes
   * through the same confirmation the chrome's Delete-draft button uses.
   *
   * This used to call `await handleDeleteDraft()` DIRECTLY, which made it
   * strictly more dangerous than the chrome button one component away:
   * `onDeleteDraft` opens the confirm dialog, this did not. One click on a
   * control offered by an ERROR STATE deleted the draft and every
   * strategy_keys member under it, with no way back.
   *
   * That mattered the moment `/api/keys/sync`'s 404 arm gained a name. Before
   * the transport-error split above it, a Supabase blip during our own outage
   * rendered "your draft is gone" — whose only actionable control is
   * `start_fresh` — over an INTACT draft. Landing the code without both this
   * confirmation and that split is the exact change that trips the trap, which
   * is why they shipped as one commit.
   *
   * This opens the dialog and does nothing else. In particular it no longer
   * hides the resume banner up front: if the user cancels, the draft is intact
   * and "Resume draft" must still be there. The banner is dismissed by
   * `handleDeleteDraft` on a CONFIRMED delete instead, so the banner's
   * lifetime tracks the draft's.
   *
   * 161-04 / WIZERR-02 — this paragraph used to close by naming TWO paths
   * "not touched, deliberately: the two paths whose comments state that a
   * delete IS intended" — `onTryAnotherKey`'s fire-and-forget
   * `void handleDeleteDraft()` and the confirm dialog's own danger button.
   * The first of those is gone: a remedy offered on a refusal is not a place a
   * delete may be "intended", which is the same argument this docblock already
   * makes about `start_fresh` one paragraph up. ONE deliberate delete now
   * remains — the confirm dialog's danger button — and BOTH entrances to it
   * (this handler and the chrome's Delete-draft control) go through the
   * confirmation. `handleDeleteDraft` has exactly one caller as a result.
   */
  const handleStartFresh = useCallback(() => {
    setConfirmDelete(true);
  }, []);

  const requestCallLocation: CtaLocation =
    `wizard_step_${STEP_INDEX[step]}` as CtaLocation;

  const handleOpenRequestCall = useCallback(() => {
    setRequestCallOpen(true);
    trackForQuantsEventClient("wizard_request_call_click", {
      wizard_session_id: wizardSessionId,
      step,
    });
  }, [wizardSessionId, step]);

  const wizardContext = useMemo(
    () => ({
      draft_strategy_id: strategyId,
      step,
      wizard_session_id: wizardSessionId,
    }),
    [strategyId, step, wizardSessionId],
  );

  return (
    <>
      <WizardChrome
        currentStep={step}
        savedAt={savedAt}
        canDelete={Boolean(strategyId)}
        onDeleteDraft={handleStartFresh}
        onRequestCall={handleOpenRequestCall}
        toastKey={toastKey}
        steps={source === "csv" ? WIZARD_STEPS_CSV : undefined}
        source={source}
        // Phase 94 / WIZ-04: clickable stepper on the API/composite branch
        // only. The CSV branch passes undefined for both props, so WizardChrome
        // renders its inert <div> cells byte-identically (WIZ-04 scope is the
        // composite wizard; CSV clickability is out of this phase).
        onStepSelect={source === "api" ? handleStepSelect : undefined}
        stepNavigable={source === "api" ? stepNavigable : undefined}
      >
        {sessionExpired && (
          <div className="mb-4 rounded-md border border-border bg-page px-3 py-2 text-caption text-text-secondary">
            Your session expired. To keep what you entered, sign in in the new tab, then continue here.{" "}
            <a
              href={`/login?next=${encodeURIComponent(
                `/strategies/new/wizard${source === "csv" ? "?source=csv" : strategyId ? `?draft=${strategyId}` : ""}`,
              )}`}
              target="_blank"
              className="font-medium text-accent underline-offset-4 hover:underline"
            >
              Sign in again
            </a>
          </div>
        )}

        {/*
          154-06 / WIZCONT-02 — the dedup notice (UI-SPEC State Contract 4).

          ⭐ DELIBERATELY SMALL, AND NEUTRAL. Nothing failed: the user pressed
          Connect with credentials we already hold and we continued with the
          strategy they already had. So it is the session-expired strip's exact
          markup — `rounded-md border border-border bg-page px-3 py-2
          text-caption text-text-secondary` — and NOT an `ErrorEnvelope`, NOT
          amber, NOT red. The wizard proceeds exactly as it always does; this
          line is the entire UI delta, with no confirmation and no fork.

          Gated on `sync_preview` because that is the step the dedup lands the
          user on — the flow they are already in — rather than following them
          through metadata and review restating a resolved fact.

          ⛔ IT NEVER NAMES THE CREDENTIAL OR THE ACCOUNT ID, in the copy or in
          its accessible text. The venue's non-secret identity stays
          server-side; the route never sends it and this strip has no access to
          it (T-154-06-C).
        */}
        {dedupedExisting && step === "sync_preview" && (
          <div
            data-testid="wizard-dedup-notice"
            className="mb-4 rounded-md border border-border bg-page px-3 py-2 text-caption text-text-secondary"
          >
            {dedupedKeptDraft
              ? "We kept the strategy this setup already created, on its original key. To connect different credentials, delete this draft first."
              : dedupedHeldOnly
                ? "We continued with a strategy that already exists for these credentials or this setup instead of creating a duplicate. To connect different credentials, delete that draft first."
                : "We continued with the strategy this setup already created, on the key it was first connected with. The details you just entered did not change that key. To connect different credentials, delete this draft first."}
          </div>
        )}

        {showResumeBanner && initialDraft && (
          <div className="mb-4 rounded-md border border-border bg-white px-4 py-3">
            <p className="text-body font-medium text-text-primary">
              {initialDraft.name
                ? `We saved your progress on "${initialDraft.name}".`
                : "We saved your progress."}
            </p>
            <p className="mt-1 text-caption text-text-muted">
              {resumeBannerBody({
                source: source === "csv" ? "csv" : "api",
                secretKind: resumeSecretKind(initialDraft.supported_exchanges),
                resumeStep: draftResumeStep,
              })}
            </p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={handleResume} data-testid="wizard-resume">
                Resume draft
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleStartFresh}
                data-testid="wizard-start-fresh"
              >
                Start fresh
              </Button>
            </div>
          </div>
        )}

        {/* Phase 11 / S5 + S7 — persistent safety strips visible across all
            wizard steps. Mounted in the parent layout (NOT per-step) so the
            warnings cannot drift out of any single step's render path. Two
            single-purpose components rendered adjacently per CONTEXT D-07
            and D-08 — DO NOT merge into a 2-line strip.

            Phase 15 follow-up: both strips are API-path specific (READ ONLY
            key requirement, exchange IP allowlist). The CSV branch has no
            API key + no exchange linkage, so neither strip applies — hide
            both when source === "csv". */}
        {source === "api" && (
          <div className="mb-4">
            <WithdrawalWarningStrip />
            <WizardIpAllowlistHint />
          </div>
        )}

        {!stepHeld && (source === "api" ? (
          <>
            {step === "connect_key" && (
              // Phase 88 / ONB-01: the multi-key step. Its State A delegates to
              // ConnectKeyStep with identical wizardSessionId + onSuccess, so the
              // single-key WizardClient-observable behavior is unchanged (the
              // frozen WizardClient.test.tsx passes unmodified).
              <MultiKeyConnectStep
                wizardSessionId={wizardSessionId}
                csvCard={!isContribution}
                onSuccess={handleConnectSuccess}
                draftStrategyId={strategyId}
                // Phase 94.1 / F2 — dirty signal gates forward stepper jumps.
                onDirtyChange={setConnectKeyDirty}
                // 162-06 — pass-through to State A's ConnectKeyStep, which owns
                // the saved-key summary.
                preselectKey={preselectKey}
                onUseDifferentKey={onUseDifferentKey}
              />
            )}

            {step === "sync_preview" && strategyId && (
              <SyncPreviewStep
                strategyId={strategyId}
                apiKeyId={apiKeyId}
                wizardSessionId={wizardSessionId}
                // WIZ-05: thread the completed snapshot WizardClient already
                // captured (handleSyncComplete) so a back-nav to sync_preview
                // renders the cached crawl/stitch result instead of re-kicking.
                cachedSnapshot={syncSnapshot}
                onComplete={handleSyncComplete}
                onReviewKeys={() => {
                  // WIZ-03: composite "Review your keys" is NON-destructive —
                  // it is a pure step transition back to connect_key. It does
                  // NOT handleDeleteDraft (which would cascade away every
                  // strategy_keys member) and does NOT regenerate
                  // wizardSessionId. The draft + its members + the session all
                  // survive; the MultiKeyConnectStep rehydrates the stored keys
                  // via WIZ-02.
                  //
                  // 161-04 / WIZERR-02: `onTryAnotherKey` below is now the SAME
                  // shape. This comment used to read "unlike onTryAnotherKey,
                  // which deletes" — that sentence has been false since the
                  // remedy stopped destroying anything, and a comment describing
                  // behavior that no longer exists is a false sentence in
                  // exactly the class this phase closes.
                  setStep("connect_key");
                  persistPointer("connect_key", strategyId, apiKeyId);
                }}
                onTryAnotherKey={() => {
                  // 161-04 / WIZERR-02 — A REMEDY MAY NOT DESTROY ANYTHING.
                  //
                  // This used to setWizardSessionId(newWizardSessionId()) and
                  // then `void handleDeleteDraft()`: one click on a control
                  // offered by an ERROR STATE deleted the draft and every
                  // strategy_keys member under it, fire-and-forget, with no
                  // confirmation and no way back. The recorded class is
                  // user-inflicted data loss, and it was offered on EVERY
                  // refusal. It is now the pure step transition its neighbour
                  // `onReviewKeys` already models, one prop above.
                  //
                  // DECISION — keep-and-resume (RESEARCH Open Question 3). The
                  // draft deliberately SURVIVES. A user who wants a clean slate
                  // still has the two deliberate delete paths, both of which
                  // keep their existing confirmation: the chrome's Delete-draft
                  // button and `start_fresh`, which share one confirm dialog.
                  //
                  // LOW-2 RE-ANSWER (the red-team finding the deleted lines were
                  // written to close, re-answered for the new shape rather than
                  // dropped with them). LOW-2's threat was a FAILED background
                  // DELETE leaving the old draft alive while a REGENERATED
                  // session id made the client believe it had a clean slate —
                  // the SILENT DIVERGENCE between client belief and server state
                  // was the bug, not the delete itself. With no delete attempted
                  // and no id regenerated, client belief and server state agree
                  // by construction:
                  //   · SAME key resubmitted ⇒ `resolveByVenueIdentity` finds
                  //     the live key and its surviving `source='wizard'` /
                  //     `status='draft'` row and returns kind:"draft", so
                  //     create-with-key answers ok+deduped and the wizard
                  //     RESUMES that draft [MEASURED at HEAD:
                  //     create-with-key/route.ts:269 + :634-649]. That is
                  //     honest: the draft IS current state, and the neutral
                  //     dedup strip (WIZCONT-02) says so on screen.
                  //   · DIFFERENT key ⇒ the normal create path runs. The old
                  //     draft ages into the existing 30-day nightly sweep or the
                  //     user's own explicit delete.
                  //     ⛔ CORRECTED 2026-11-14 (213 KEYFLOW, CR-02) — the
                  //     DIFFERENT-key bullet above is FALSE at HEAD. The F6
                  //     session fence in create-with-key runs first, reads
                  //     `strategies` by (user_id, wizard_session_id) only, and
                  //     answers `deduped: true` with the original draft and key
                  //     without validating the new credentials. The wizard now
                  //     says so (`dedupedKeptDraft` strip: "We kept the strategy
                  //     this setup already created, on its original key…").
                  //     Kept as lineage; a DIFFERENT key in the same session
                  //     does not connect until the draft is deleted.
                  // There is no silent divergence left to exploit, so there is
                  // nothing for an optimistic re-mint to close.
                  //
                  // `persistPointer` mirrors onReviewKeys for the same reason it
                  // exists there: now that the draft survives the click, a
                  // resume pointer still naming `sync_preview` would be its own
                  // small version of the divergence above.
                  setStep("connect_key");
                  persistPointer("connect_key", strategyId, apiKeyId);
                  trackForQuantsEventClient("wizard_try_different_key", {
                    wizard_session_id: wizardSessionId,
                  });
                }}
              />
            )}

            {step === "metadata" && strategyId && syncSnapshot && (
              <MetadataStep
                strategyId={strategyId}
                wizardSessionId={wizardSessionId}
                initial={metadataDraft}
                detectedMarkets={syncSnapshot.detectedMarkets}
                detectedExchange={syncSnapshot.exchange}
                // 311 D-11 — what finalize-wizard stores: a composite is crypto, a
                // single key takes its venue's class.
                serverAssetClass={
                  syncSnapshot.composite
                    ? "crypto"
                    : assetClassForExchange(syncSnapshot.exchange)
                }
                // Phase 150 / OWN-03 (D-01, D-07) — the capital question is
                // asked on the allocator key-add surface, where "whose capital
                // is behind this key" is a question the person actually knows
                // the answer to. This is a trusted CONTEXT SELECTOR, not a
                // client-trusted privilege flag: it chooses which question to
                // render, and grants nothing. Compare `entry_context`, which
                // travels to finalize-wizard as a routing HINT while the RPC's
                // terminal-status guard does the real enforcement
                // (route.ts:452-453). Nothing here can publish, move money, or
                // widen access; a manager who saw this question would only be
                // marking their own strategy. (The money verb is deliberately
                // not spelled in this file — the phase gate greps this source
                // to prove the wizard grew no money shortcut, and prose would
                // match it.)
                showCapitalQuestion={showCapitalQuestion}
                // 153.2-05 / WIZFORM-01 — the field `finalize-wizard` refused,
                // if the user is here because of one. The step reveals it,
                // opens its disclosure if it is inside one, and focuses it.
                serverFieldError={metadataServerFieldError}
                onComplete={handleMetadataComplete}
                onBack={() => {
                  setMetadataServerFieldError(null);
                  setStep("sync_preview");
                  persistPointer("sync_preview", strategyId, apiKeyId);
                }}
              />
            )}

            {step === "review" && strategyId && syncSnapshot && metadataDraft && (
              // Phase 53 / APPLY-02 — read-only recap before finalize. Mirrors
              // the submit branch's render guard (deps must exist). Continue
              // advances to submit (where the unchanged POST fires); Edit/Back
              // return to metadata via the existing seam (autosave preserves
              // the draft). No data collection here.
              <ReviewStep
                branch="api"
                strategyName={metadataDraft.name ?? ""}
                metadata={metadataDraft}
                onContinue={() => {
                  setStep("submit");
                  persistPointer("submit", strategyId, apiKeyId);
                }}
                onBack={() => {
                  setStep("metadata");
                  persistPointer("metadata", strategyId, apiKeyId);
                }}
                onEdit={(owningStep) => {
                  setStep(owningStep);
                  persistPointer(owningStep, strategyId, apiKeyId);
                }}
              />
            )}

            {step === "submit" && strategyId && syncSnapshot && metadataDraft && (
              // Phase 110: `entryContext` threads into the finalize-wizard POST
              // as the `entry_context` field (contribution → server finalizes
              // status='private') and branches the sell-side submit copy.
              <SubmitStep
                strategyId={strategyId}
                wizardSessionId={wizardSessionId}
                snapshot={syncSnapshot}
                metadata={metadataDraft}
                entryContext={entryContext}
                // 153.2-05 / WIZFORM-01 — a refusal about ONE metadata field
                // goes back to that field instead of rendering a terminal
                // envelope here. Passing the handler is what makes the routing
                // reachable: without it SubmitStep falls back to the envelope
                // (deliberately — never silence).
                onFieldLevelError={handleMetadataFieldError}
                onSubmitted={handleSubmitSuccess}
                onBack={() => {
                  // Phase 53 / APPLY-02 — Back from submit returns to the
                  // review recap (the step that now precedes submit).
                  setStep("review");
                  persistPointer("review", strategyId, apiKeyId);
                }}
              />
            )}
          </>
        ) : (
          // Phase 15 / CSV-01..CSV-02 — ?source=csv branch.
          //
          // CRITICAL (cross-AI revision 2026-04-30 INFO #9): every
          // saveWizardState call below MUST persist BOTH `source: "csv"` AND
          // `strategyName` (the current value). Missing `source: "csv"`
          // defeats the resume guard above (which treats undefined as 'api'
          // for back-compat). Missing `strategyName` makes back-navigation
          // forget the user's typed name. Reviewer should diff the entire
          // CSV branch in one read and confirm: (a) EVERY `saveWizardState`
          // call in this branch carries BOTH discriminator fields, (b) every
          // step component that renders or edits the name is passed the
          // current `strategyName` (`CsvUploadStep` takes it as
          // `initialStrategyName`), (c) the wrapping conditional balanced.
          //
          // ⚠️ NO COUNTS IN THIS CHECKLIST, DELIBERATELY. It used to read
          // "all 4 saveWizardState calls" and "the 3 step props". The branch has
          // grown past both since, so a reviewer following the instruction
          // literally stopped short of the calls that were added after the
          // integer was written — and the 164.2.1 sentence below silently
          // inherited the stale "4" by binding to it. A count in a checklist
          // over code that grows goes wrong invisibly; a quantifier cannot.
          //
          // ⛔ 164.2.1 / SESSIONID-FENCE — and EVERY `saveWizardState` call in
          // this branch stamps the LITERAL `apiKeyId: null`, never the
          // `apiKeyId` state. The state can hold a preselected key even here
          // (the overlay passes `preselectKey` regardless of source and renders
          // its "CSV upload" pill under a live preselect), and a CSV payload
          // carrying a key is what lets
          // `deriveWizardResumeOverrides` decline a CSV session id — taking the
          // `failedCsvSubmitSig` burn with it, since the gate emits the pair or
          // neither. A CSV submission carries no key, so `null` is the true
          // value, not a placeholder.
          <>
            {step === "csv_upload" && (
              <CsvUploadStep
                wizardSessionId={wizardSessionId}
                initialStrategyName={strategyName}
                // Phase 15 fix: keep WizardClient's strategyName in sync with
                // every keystroke so the debounced autosave effect above can
                // persist it. The CsvUploadStep clobber-guard (only backfill
                // when its local value is "") prevents the resulting
                // initialStrategyName echo from overwriting in-progress typing.
                onNameChange={setStrategyName}
                onSuccess={(payload) => {
                  setCsvFmt(payload.fmt);
                  setCsvPreview(payload.preview);
                  setCsvFile(payload.file);
                  // Phase 19.1 — capture daily-return rows so CsvSubmitStep
                  // can thread them into the csv-finalize POST body.
                  setCsvDailyReturnsSeries(payload.dailyReturnsSeries);
                  setCsvValidationPassed(payload.validationPassed);
                  setStrategyName(payload.strategyName);
                  setStep("csv_preview");
                  // P473: async HMAC envelope — fire-and-forget.
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_preview",
                    source: "csv",
                    strategyName: payload.strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
              />
            )}

            {step === "csv_preview" && csvFmt && csvPreview && (
              <CsvPreviewStep
                preview={csvPreview}
                fmt={csvFmt}
                strategyName={strategyName}
                validationPassed={csvValidationPassed}
                series={csvDailyReturnsSeries}
                file={csvFile}
                wizardSessionId={wizardSessionId}
                onReread={(next) => {
                  setCsvPreview(next.preview);
                  setCsvDailyReturnsSeries(next.series);
                }}
                onBack={() => {
                  setStep("csv_upload");
                  // P473: async HMAC envelope — fire-and-forget.
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_upload",
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
                onContinue={() => {
                  setStep("csv_metadata");
                  // P473: async HMAC envelope — fire-and-forget.
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_metadata",
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
              />
            )}

            {step === "csv_metadata" && csvFmt && csvPreview && (
              // QA report 2026-05-21 ISSUE-010 — CSV strategies were
              // persisting with category_id=null + empty arrays, breaking
              // discovery. Reuses the API-branch MetadataStep with
              // detectedMarkets=[] (no synced trades on the CSV path)
              // and detectedExchange=null (CSV has no broker linkage).
              <MetadataStep
                strategyId=""
                wizardSessionId={wizardSessionId}
                initial={csvMetadataDraft}
                detectedMarkets={[]}
                detectedExchange={null}
                serverAssetClass={null}
                onComplete={(draft) => {
                  setCsvMetadataDraft(draft);
                  // Phase 53 / APPLY-02: advance to the read-only review recap
                  // (not straight to submit). Mirrors the API metadata→review
                  // re-point; autosave + the csv-finalize POST are unchanged.
                  setStep("csv_review");
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_review",
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
                onBack={() => {
                  setStep("csv_preview");
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_preview",
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
              />
            )}

            {step === "csv_review" && csvFmt && csvPreview && csvMetadataDraft && (
              // Phase 53 / APPLY-02 — CSV read-only recap before finalize.
              // Same render-guard deps as csv_submit. Continue advances to
              // csv_submit (where the unchanged csv-finalize POST fires);
              // Edit returns to the owning step via the existing autosave
              // seam. The CSV metric values are the REAL parsed numbers.
              <ReviewStep
                branch="csv"
                strategyName={strategyName}
                csv={{
                  fmt: csvFmt,
                  rowCount: csvPreview.row_count,
                  dateRange: csvPreview.date_range,
                  columnsDetected: csvPreview.columns_detected,
                }}
                metadata={csvMetadataDraft}
                onContinue={() => {
                  setStep("csv_submit");
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_submit",
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
                onBack={() => {
                  setStep("csv_metadata");
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_metadata",
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
                onEdit={(owningStep) => {
                  setStep(owningStep);
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: owningStep,
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
              />
            )}

            {step === "csv_submit" && csvFmt && csvPreview && csvMetadataDraft && (
              // Phase 110: `entryContext` threads into the csv-finalize POST as
              // the `entry_context` field (contribution → server finalizes
              // status='private') and branches the sell-side submit copy.
              <CsvSubmitStep
                wizardSessionId={wizardSessionId}
                fmt={csvFmt}
                strategyName={strategyName}
                preview={csvPreview}
                dailyReturnsSeries={csvDailyReturnsSeries}
                metadata={csvMetadataDraft}
                entryContext={entryContext}
                // CR-01: burn the session id for THIS (name, series) on a
                // failed submit so a later change re-mints (durable fence).
                onSubmitFailed={handleCsvSubmitFailed}
                // 146.2-08 / B1: the escape from the 409 refusal the burn
                // itself makes permanent. Mints + clears the burn; keeps the
                // upload.
                onStartNewStrategy={handleCsvStartNewStrategy}
                onBack={() => {
                  // Phase 53 / APPLY-02 — Back from csv_submit returns to the
                  // review recap (the step that now precedes csv_submit).
                  setStep("csv_review");
                  // P473: async HMAC envelope — fire-and-forget.
                  void saveWizardState({
                    strategyId: "",
                    wizardSessionId,
                    step: "csv_review",
                    source: "csv",
                    strategyName,
                    apiKeyId: null,
                  }).then(noteCsvStep);
                }}
                onSubmitted={(finalStrategyId) => {
                  trackForQuantsEventClient("wizard_submit_success", {
                    wizard_session_id: wizardSessionId,
                    strategy_id: finalStrategyId,
                  });
                  clearWizardState();
                  // Phase 110: contribution mode (status='private') hands the
                  // finalized id to the overlay's onSuccess and stays put —
                  // never navigating to the 109 manager-guarded /strategies.
                  if (isContribution) {
                    onSuccess?.(finalStrategyId);
                    return;
                  }
                  // Manager mode: same reasoning as handleSubmitSuccess above —
                  // pending_review strategies aren't visible at /strategy/[id];
                  // the list page at /strategies is the right landing surface.
                  router.push(`/strategies?wizard_submitted=1`);
                  router.refresh();
                }}
              />
            )}
          </>
        ))}
      </WizardChrome>

      <Modal
        open={confirmDelete}
        onClose={closeDeleteDialog}
        busy={deleteState === "busy"}
        title="Delete this draft?"
      >
        <p className="text-body text-text-secondary">
          Your draft will be removed. Any API key in it is removed too, unless
          you connected it before this draft, another strategy uses it, we have
          stored positions for it, or the draft uses key windows. You will start
          over from step 1.
        </p>
        {deleteState === "failed" && (
          <div className="mt-3">
            <FormError>
              We could not confirm that the draft was deleted. If you are signed
              out, sign in again in another tab, then try again.
            </FormError>
          </div>
        )}
        <div className="mt-4 flex justify-end gap-3">
          <Button
            variant="secondary"
            onClick={closeDeleteDialog}
            disabled={deleteState === "busy"}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={handleDeleteDraft}
            disabled={deleteState === "busy"}
          >
            {deleteState === "busy" ? "Deleting…" : "Delete draft"}
          </Button>
        </div>
      </Modal>

      <RequestCallModal
        open={requestCallOpen}
        onClose={() => setRequestCallOpen(false)}
        ctaLocation={requestCallLocation}
        wizardContext={wizardContext}
      />
    </>
  );
}

