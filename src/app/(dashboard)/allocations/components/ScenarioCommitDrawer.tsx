"use client";

/**
 * ScenarioCommitDrawer — 720px right slide-over with grouped diff sections
 * (Holdings removed / Strategies added / Weight changes), per-row inline
 * RejectedForm / AllocatedForm, Submit-all gesture with portal'd pre-flight
 * modal, and full-success / full-failure terminal states.
 *
 * Single-tx semantics. The route's RPC either commits the WHOLE batch
 * (success: drawer collapses to green confirmation card, onSubmitSuccess
 * fires after a 1.5s timer, drawer auto-closes) OR rolls back the WHOLE
 * batch (failure: drawer stays open, per-row errors render inline beneath
 * each diff row, onSubmitSuccess does NOT fire). Partial-commit responses
 * (recorded < diffs.length) violate that contract and surface to the user
 * with explicit "do NOT retry" copy — retrying would double-commit the rows
 * the server already accepted.
 *
 * Pre-flight modal a11y: the confirmation is rendered via React `createPortal`
 * to `document.body` so the DOM at submit-time has exactly ONE element with
 * role="dialog" + aria-modal="true" (the pre-flight). The drawer's `role`
 * is swapped to `region` while the pre-flight is open. The portal stays
 * mounted through the `submitting` transition so the disabled Submit button
 * remains in the DOM (the disable gate, not unmount, blocks double-clicks).
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  REJECTION_REASONS,
  REJECTION_REASON_LABELS,
  type RejectionReason,
} from "@/lib/bridge-outcome-schema";
import type {
  ScenarioCommitDiff,
  VoluntaryRemoveDiff,
  VoluntaryAddDiff,
  VoluntaryModifyDiff,
  BridgeRecommendedDiff,
} from "./ScenarioComposer";
import { captureToSentry } from "@/lib/sentry-capture";
import { ContactPointerText } from "@/components/contact/ContactPointerText";
import { contactHref } from "@/lib/contact";

// M-0095 / M-0094: a STABLE, position-independent identity for a diff row. The
// drawer's per-row inputs (rejection_reason / percent_allocated / note) feed the
// persistent `bridge_outcomes` audit trail, so binding them to a diff's ARRAY
// INDEX is fragile — if `diffs` ever reorders while the drawer is open, every
// note/reason silently rebinds to the wrong row. Today that reorder is
// unreachable (the composer freezes `commitDiffs` at handleCommit time and the
// backdrop closes the drawer — which resets perRow — before a re-commit), but
// keying perRow by content identity removes the fragility AND lets the render
// loops drop the O(N²) `diffs.indexOf(d)` (M-0094). Each (kind, target) appears
// at most once per commit batch — the composer emits one diff per holding_ref /
// strategy_id per kind — so this is unique within a batch and survives reorder.
function diffKey(d: ScenarioCommitDiff): string {
  switch (d.kind) {
    case "voluntary_remove":
    case "voluntary_modify":
      return `${d.kind}:${d.holding_ref}`;
    case "voluntary_add":
      return `${d.kind}:${d.strategy_id}`;
    case "bridge_recommended":
      return `${d.kind}:${d.holding_ref}:${d.strategy_id}`;
  }
}

// A diff paired with its array index `i` (for index-keyed server-error matching)
// and its stable `key` (for perRow + the React key). Generic over the narrowed
// diff kind so the per-section type-predicate filters keep their discriminated-
// union narrowing without repeating the `{ i; key }` skeleton four times.
type IndexedDiff<T extends ScenarioCommitDiff = ScenarioCommitDiff> = {
  d: T;
  i: number;
  key: string;
};

// pr189-followup M13 (type-design-analyzer MED/8) — narrow
// `rejection_reason` from `string?` to the `RejectionReason` enum so the
// drawer can't write a non-enum value. The runtime check in allFilled()
// at REJECTION_REASONS.some(...) re-validates the same invariant, but
// the type narrowing makes a future regression a compile error rather
// than relying on the imperative re-check to catch it.
//
// PerRowState remains a 3-key bag for all four diff kinds (a fuller
// discriminated-union refactor mirroring ScenarioCommitDiff was
// considered but the runtime kind-switch at buildSubmitDiffs covers
// the safety question and the refactor would be invasive). The
// narrowing here closes the most-likely drift surface.
interface PerRowState {
  rejection_reason?: RejectionReason;
  percent_allocated?: number;
  note?: string;
}

export interface ScenarioCommitDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  diffs: ScenarioCommitDiff[];
  /** Called after a FULL-SUCCESS batch (drawer auto-closes). */
  onSubmitSuccess: () => void;
  /**
   * NEW-C18-06 (B1, audit-2026-05-07): the composer's scenarioAum (the
   * USD value of enabled live holdings). Used to recompute
   * `size_at_decision_usd` from a user-edited `percent_allocated` so
   * the two fields cannot disagree on the wire shape. Server-side
   * audit-trust recompute (NEW-C18-04, route.ts) is the authoritative
   * data-integrity gate; this prop keeps the client-side audit sidecar
   * (`size_at_decision_usd_client`) coherent with the percent the user
   * just typed.
   *
   * Optional + defaults to 0 so legacy tests / parent surfaces that
   * don't pass it fall back to the diff's composer-time value (no
   * regression from pre-fix behavior). Production composer always
   * supplies a finite number — see ScenarioComposer.tsx render.
   */
  scenarioAum?: number;
  /**
   * B11 / NEW-C18-10: the holdings fingerprint the committed diffs were built
   * against (the composer freezes scenario.draft.init_holdings_fingerprint at
   * handleCommit time). Sent in the POST body as `init_holdings_fingerprint`;
   * commit_scenario_batch recomputes the CURRENT holdings token set and rejects
   * (409) on divergence — the server-side optimistic-concurrency fence for the
   * stale-draft lost-update. Optional (null => the route omits it and the RPC
   * skips the precondition) so legacy tests / parents without the draft fall
   * back to the prior behaviour; the production composer always supplies it.
   */
  initHoldingsFingerprint?: string | null;
  /**
   * Phase 151 AUM-01 — the allocator's MANUALLY-ENTERED portfolio AUM, or
   * undefined when they never set one. The composer passes its
   * `sanitizedManualAum`, deliberately NOT `scenarioAum`: a book-mode commit
   * that never touched the field must omit the key so its audit row stays on
   * the server-recomputed path (NEW-C18-04) instead of being re-labelled a
   * client assertion carrying the live-holdings sum.
   *
   * Sent as `manual_aum_usd` so a blank-slate commit (no allocator_holdings
   * rows on the server) can still size its audit row. The value is
   * CLIENT-ASSERTED: the route bounds it, labels it `client_manual_aum`, and
   * never lets it outrank a server-verified figure.
   */
  manualAumUsd?: number;
  /**
   * 293 (D2): the sizes on screen are shares of the allocation's capital. Sent as `sizing_base`, so
   * the server records them on its own reading of that capital and not on the holdings rows, which
   * a Deribit account does not have. The route takes it for added strategies only.
   */
  sizedOnAllocationAum?: boolean;
}

interface SubmitResponse {
  recorded: number;
  results?: Array<{
    index: number;
    match_decision_id: string;
    bridge_outcome_id: string;
    kind: string;
  }>;
  errors?: Array<{ index: number; error: string }>;
  error?: string;
}

/**
 * Drawer state machine. Discriminated union so the success / failure variants
 * carry the response payload — `kind === "success"` narrows `state.response`
 * to non-null at compile time and forbids the "success without payload" pair
 * that two independent useState cells used to allow.
 *
 * `failureReason` distinguishes user-visible error copy: "partial" means the
 * server returned ok with a partial-recorded count (do NOT retry — some rows
 * landed); "stale_portfolio" (B11 / NEW-C18-10) means the server's optimistic-
 * concurrency fence rejected the commit because the holdings changed since the
 * draft was built (HTTP 409 code=portfolio_fingerprint_stale) — retry is
 * FUTILE (the frozen draft diverges on every retry), only a reload resolves it,
 * so this state renders the route's reload guidance and disables the in-drawer
 * retry; "generic" is everything else (network error, top-level error, per-row
 * error list — retry is safe).
 */
type SubmitState =
  | { kind: "idle" }
  | { kind: "preflight" }
  | { kind: "submitting" }
  | { kind: "success"; response: SubmitResponse }
  | {
      kind: "failure";
      response: SubmitResponse | null;
      failureReason: "partial" | "generic" | "stale_portfolio";
    };

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function ScenarioCommitDrawer({
  isOpen,
  onClose,
  diffs,
  onSubmitSuccess,
  scenarioAum = 0,
  initHoldingsFingerprint = null,
  manualAumUsd,
  sizedOnAllocationAum = false,
}: ScenarioCommitDrawerProps) {
  const [state, setState] = useState<SubmitState>({ kind: "idle" });
  // M-0095: keyed by diffKey(d) (stable diff identity), NOT array index, so a
  // reorder of `diffs` can't rebind a row's audit input to the wrong diff.
  const [perRow, setPerRow] = useState<Record<string, PerRowState>>({});
  const drawerRef = useRef<HTMLDivElement>(null);
  const errorBannerRef = useRef<HTMLDivElement>(null);
  const preflightModalRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Stable across retries WITHIN a single drawer-open lifetime. Minted on
  // the first submit attempt; reused on retries from the failure state so
  // the server's dedup treats them as the SAME logical request. Reset on
  // close (a brand-new batch gets a fresh key) and on full success. Caveat:
  // if the parent unmounts mid-submit (route change), the abort effect
  // cancels the in-flight fetch but can't tell whether the server already
  // committed; a subsequent re-open with the same draft content would get
  // a fresh key, so the server's own dedup window is the only safety net
  // for that narrow edge case.
  const idempotencyKeyRef = useRef<string | null>(null);

  // Reset transient state on close; install Esc handler when open.
  useEffect(() => {
    if (!isOpen) {
      /* eslint-disable react-hooks/set-state-in-effect */
      setState({ kind: "idle" });
      setPerRow({});
      /* eslint-enable react-hooks/set-state-in-effect */
      idempotencyKeyRef.current = null;
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc must be a no-op while the batch is in-flight. The backend has a
      // single-tx contract: silently closing the drawer mid-submit leaves
      // the allocator wondering whether their commit landed. Force the user
      // to wait for the terminal state.
      if (state.kind === "submitting") return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, onClose, state.kind]);

  // Abort any in-flight fetch on unmount so the response handler does not
  // setState on a destroyed component.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // M-0095 guard (type-design follow-up): perRow stable-keying is only safe if
  // diffKey is unique within the batch. handleCommit guarantees it today, but the
  // drawer's contract accepts diffs from future producers (it consumes the full
  // 4-arm union) — so a collision would SILENTLY merge two rows' audit input into
  // one bridge_outcome. Surface it loudly (Rule 12) instead of trusting the prose
  // invariant. Fires only on a genuine collision (never for the current producer).
  useEffect(() => {
    if (diffs.length === 0) return;
    const uniqueKeys = new Set(diffs.map(diffKey)).size;
    if (uniqueKeys !== diffs.length) {
      console.warn(
        "[ScenarioCommitDrawer] diffKey collision — two diffs share a stable key; their per-row audit input (reason/percent/note) will merge onto one bridge_outcome. A producer emitted non-unique (kind, holding_ref/strategy_id) diffs.",
        { diffCount: diffs.length, uniqueKeys },
      );
    }
  }, [diffs]);

  // 1.5s success auto-close.
  useEffect(() => {
    if (state.kind !== "success") return;
    const t = setTimeout(() => {
      onSubmitSuccess();
      onClose();
    }, 1500);
    return () => clearTimeout(t);
  }, [state.kind, onSubmitSuccess, onClose]);

  // Focus trap inside the pre-flight portal. The portal is mounted for
  // `preflight` and `submitting` states. While mounted, Tab must cycle
  // within the modal — otherwise keyboard users escape to the drawer
  // beneath the backdrop. Initial focus lands on the first focusable.
  useEffect(() => {
    if (state.kind !== "preflight" && state.kind !== "submitting") return;
    const container = preflightModalRef.current;
    if (!container) return;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const firstFocusable = container.querySelector<HTMLElement>(focusableSelector);
    if (firstFocusable && state.kind === "preflight") {
      firstFocusable.focus();
    }
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const fs = container.querySelectorAll<HTMLElement>(focusableSelector);
      if (fs.length === 0) return;
      const first = fs[0];
      const last = fs[fs.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onTab);
    return () => document.removeEventListener("keydown", onTab);
  }, [state.kind]);

  // Focus restoration on failure. When the pre-flight portal unmounts on
  // a submitting → failure transition, the previously focused Submit
  // button disappears and focus falls to <body>. Move focus to the new
  // error banner so keyboard / screen-reader users have an anchor.
  useEffect(() => {
    if (state.kind === "failure" && errorBannerRef.current) {
      errorBannerRef.current.focus();
    }
  }, [state.kind]);

  if (!isOpen) return null;

  // M-0094/M-0095: index `diffs` once (O(N)) so each render group carries the
  // diff's array index `i` (for server-error matching, which is index-keyed)
  // AND its stable `key` (for perRow + the React key) — replacing the per-row
  // O(N²) `diffs.indexOf(d)` the three sections used to call.
  const indexed: IndexedDiff[] = diffs.map((d, i) => ({ d, i, key: diffKey(d) }));
  // Type-predicate filters so each group keeps its discriminated-union
  // narrowing (a plain boolean predicate on `x.d.kind` would leave `x.d` as the
  // wide union and break `d.holding_ref` / `d.strategy_id` access below).
  const removed = indexed.filter(
    (x): x is IndexedDiff<VoluntaryRemoveDiff> =>
      x.d.kind === "voluntary_remove",
  );
  const added = indexed.filter(
    (x): x is IndexedDiff<VoluntaryAddDiff | BridgeRecommendedDiff> =>
      x.d.kind === "voluntary_add" || x.d.kind === "bridge_recommended",
  );
  const modified = indexed.filter(
    (x): x is IndexedDiff<VoluntaryModifyDiff> =>
      x.d.kind === "voluntary_modify",
  );
  const response = state.kind === "success" || state.kind === "failure" ? state.response : null;
  // Errors whose `index` doesn't match a real diff row (e.g. index === -1
  // for network/parse failures) would otherwise be invisible — the per-row
  // sections only render entries for valid 0..diffs.length-1 indices. Lift
  // those to the top-level banner.
  const orphanErrorMessages = (response?.errors ?? [])
    .filter((e) => e.index < 0 || e.index >= diffs.length)
    .map((e) => e.error);
  const rowMatchedErrors = new Map(
    (response?.errors ?? [])
      .filter((e) => e.index >= 0 && e.index < diffs.length)
      .map((e) => [e.index, e.error] as const),
  );

  // Single source of truth for the user-visible error banner.
  //   - partial: server returned ok with a recorded count != diffs.length
  //     (single-tx contract violation, both under- and over-counts).
  //   - orphan errors: network / parse failures keyed at index -1.
  //   - generic top-level error string (Zod 400 etc) with no errors list.
  //   - row-only failures: rowMatchedErrors carry per-row copy; no banner.
  const topLevelError = (() => {
    if (state.kind !== "failure") return null;
    if (state.failureReason === "partial") {
      const recorded = state.response?.recorded ?? 0;
      const overRecorded = recorded > diffs.length;
      const direction = overRecorded ? "over-recorded" : "partial";
      // Under-recorded: some rows landed; remediation is to review the
      // Outcomes timeline and record what's missing.
      // Over-recorded: server claims to have committed MORE rows than were
      // submitted (off-by-one / double-count bug); there is nothing
      // "missing" to record, so the user needs support to investigate.
      const remediation = overRecorded
        ? "Use the contact form — the server reported committing more decisions than were submitted, which needs investigation."
        : "Review the Outcomes timeline and record any missing decisions there, or use the contact form.";
      return (
        `Server reported ${recorded} of ${diffs.length} recorded (${direction} — single-transaction contract violated). ` +
        "Do NOT retry from this drawer — retrying would compound the discrepancy. " +
        remediation
      );
    }
    if (orphanErrorMessages.length > 0) return orphanErrorMessages.join(" ");
    if (rowMatchedErrors.size > 0) return null;
    return (
      state.response?.error ??
      "Couldn't record decisions. Check the inputs above and try again."
    );
  })();

  // Submit-all is enabled only when every diff has the user-input fields the
  // route schema requires. Inline (not useMemo) so it sits below the
  // `if (!isOpen) return null` early return without breaking hooks order.
  const allFilled = (() => {
    for (let i = 0; i < diffs.length; i++) {
      const d = diffs[i];
      const r = perRow[diffKey(d)];
      if (d.kind === "voluntary_remove") {
        if (
          !r?.rejection_reason ||
          !REJECTION_REASONS.some((x) => x === r.rejection_reason)
        )
          return false;
      } else if (
        d.kind === "voluntary_add" ||
        d.kind === "bridge_recommended"
      ) {
        if (
          r?.percent_allocated === undefined ||
          !Number.isFinite(r.percent_allocated) ||
          r.percent_allocated < 0 ||
          r.percent_allocated > 100
        )
          return false;
      }
    }
    return true;
  })();

  function setRow(key: string, patch: PerRowState) {
    setPerRow((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }

  function buildSubmitDiffs(): ScenarioCommitDiff[] {
    // Emitted in `diffs` array order, so the submitted index matches the
    // server's index-keyed error/result response. Per-row input is read by
    // stable diffKey, not position.
    return diffs.map((d) => {
      const r = perRow[diffKey(d)] ?? {};
      const note = r.note && r.note.length > 0 ? r.note : undefined;
      // retro audit (type-design-analyzer): branch on kind so the
      // discriminated union narrows correctly. Pre-narrowing the assigns
      // would have left `merged: ScenarioCommitDiff` un-narrowed and
      // TypeScript couldn't know which optional field is valid on each
      // shape. The kind-switch carries the narrowing through.
      //
      // pr189-followup M7 (silent-failure-hunter MED/9) + red-team MED/8 —
      // exhaustive switch on `kind` with an `assertNever` default so a
      // future 5th union member produces a compile-time error in this
      // function. Pre-followup, the trailing `else` was labeled
      // 'voluntary_modify' but actually matched ANY unknown kind, silently
      // shipping partial-shape diffs for new kinds with no kind-specific
      // input field. The discriminated-union work's whole value
      // proposition was undermined by this single non-exhaustive fallthrough.
      switch (d.kind) {
        case "voluntary_remove":
          return {
            ...d,
            ...(r.rejection_reason
              ? { rejection_reason: r.rejection_reason }
              : {}),
            ...(note !== undefined ? { note } : {}),
          };
        case "voluntary_add":
        case "bridge_recommended": {
          // NEW-C18-06 (B1, audit-2026-05-07): when the user edits
          // `percent_allocated` in the drawer, recompute
          // `size_at_decision_usd` from `percent × scenarioAum / 100` so
          // the two fields can't disagree on the wire shape. Server-side
          // audit-trust (NEW-C18-04) is the authoritative gate; this
          // keeps the audit sidecar (`size_at_decision_usd_client`)
          // coherent with the percent that just shipped. When the user
          // didn't touch the percent, keep the composer-time size; when
          // `scenarioAum` is not finite or non-positive, fall back to
          // the composer-time size rather than emit 0 (a decision with no
          // magnitude; 167.1.1.2 P-01: the size is recorded only in
          // `audit_log.metadata` and nothing reads it after the commit).
          //
          // Code-reviewer follow-up (2026-05-28): also bail on
          // `percent_allocated <= 0`. allFilled() accepts percent >= 0,
          // so a user clearing the input and Submitting would emit
          // `size_at_decision_usd: 0` even though the composer's
          // size>0 gate would have caught the same case before the
          // drawer opened. Fall back to the composer-time size in that
          // edge so the wire row keeps a non-zero size while the
          // user-supplied percent is still forwarded.
          const overrideSize =
            r.percent_allocated !== undefined &&
            r.percent_allocated > 0 &&
            Number.isFinite(scenarioAum) &&
            scenarioAum > 0
              ? { size_at_decision_usd: (r.percent_allocated / 100) * scenarioAum }
              : {};
          return {
            ...d,
            ...(r.percent_allocated !== undefined
              ? { percent_allocated: r.percent_allocated }
              : {}),
            ...overrideSize,
            ...(note !== undefined ? { note } : {}),
          };
        }
        case "voluntary_modify":
          // voluntary_modify — only `note` is a per-row drawer input.
          //
          // NEW-C18-06 caveat: voluntary_modify carries both
          // `percent_allocated` and `size_at_decision_usd` from the
          // composer at construction time (ScenarioComposer.tsx ~line
          // 682-684). The drawer does not surface a percent editor for
          // this kind today, so the two fields stay consistent without
          // a recompute here. If a future drawer adds the editor, mirror
          // the voluntary_add branch above.
          return note !== undefined ? { ...d, note } : { ...d };
        default: {
          const _exhaustive: never = d;
          throw new Error(
            `[ScenarioCommitDrawer] buildSubmitDiffs — unhandled diff kind: ${
              (_exhaustive as { kind: string }).kind
            }`,
          );
        }
      }
    });
  }

  // Gate all three close paths (Esc, backdrop, X). The Esc handler also
  // checks this internally, but routing every close gesture through one
  // helper makes the invariant impossible to forget on a new close path.
  function safeClose() {
    if (state.kind === "submitting") return;
    onClose();
  }

  async function handleSubmit() {
    // Supersede any prior in-flight request. The Submit button is disabled
    // while submitting (so this is defense-in-depth), but unmount during an
    // in-flight retry could otherwise leak a setState-after-unmount.
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    // Mint once per batch, reuse on user-initiated retry. The server
    // dedups on this header so two retries of the same batch are seen as
    // ONE logical request.
    if (idempotencyKeyRef.current === null) {
      idempotencyKeyRef.current = generateIdempotencyKey();
    }
    const idempotencyKey = idempotencyKeyRef.current;

    setState({ kind: "submitting" });
    let res: Response;
    try {
      res = await fetch("/api/allocator/scenario/commit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        // B11 / NEW-C18-10: include the frozen draft fingerprint so the RPC can
        // reject a stale-draft commit (409). Omit the key when null so the
        // request shape (and its idempotency request_hash) is unchanged for
        // callers/tests that don't supply it.
        body: JSON.stringify({
          diffs: buildSubmitDiffs(),
          ...(initHoldingsFingerprint !== null && {
            init_holdings_fingerprint: initHoldingsFingerprint,
          }),
          // Phase 151 AUM-01 — same conditional-spread discipline as the
          // fingerprint above, for the same reason: adding a key
          // UNCONDITIONALLY changes the body bytes, and therefore the
          // idempotency request_hash, for every caller that never sets it
          // (T-151-21). Absent prop ⇒ absent key ⇒ pre-151 request shape.
          // The value is a CLIENT-ASSERTED sidecar; the route labels it
          // `client_manual_aum` in the audit trail and never lets it outrank
          // the server-recomputed size (NEW-C18-04).
          ...(manualAumUsd != null && { manual_aum_usd: manualAumUsd }),
          ...(sizedOnAllocationAum &&
            diffs.every((d) => d.kind === "voluntary_add") && { sizing_base: "allocation_aum" }),
        }),
        signal: controller.signal,
      });
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === "AbortError") ||
        controller.signal.aborted
      ) {
        return;
      }
      setState({
        kind: "failure",
        failureReason: "generic",
        response: {
          recorded: 0,
          errors: [{ index: -1, error: "Network error — no decisions were recorded." }],
        },
      });
      return;
    }

    // Parse the response body separately so that a 5xx returning HTML, an
    // edge-cached empty 200, or any other non-JSON payload surfaces as a
    // proper failure rather than as the catch branch's "network error"
    // (which would be wrong — the request did reach the server).
    //
    // pr189-followup M11 (type-design-analyzer MED/8) — guard against
    // unstructured payloads BEFORE lifting into state. Pre-followup, the
    // `as SubmitResponse` cast accepted any shape (an edge-cached `{}`,
    // a future server change to a new envelope, an HTML error page that
    // somehow parsed as JSON). The defensive `?? 0` further down in
    // partial-render then masked the dishonesty. Validate the minimum
    // structural shape — `recorded` must be a finite number — and
    // surface a clear failure when it isn't.
    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      if (controller.signal.aborted) return;
      setState({
        kind: "failure",
        failureReason: "generic",
        response: {
          recorded: 0,
          errors: [
            {
              index: -1,
              error: res.ok
                ? "Server returned an empty response — no decisions were recorded."
                : `Server returned an invalid response (status ${res.status}) — no decisions were recorded.`,
            },
          ],
        },
      });
      return;
    }
    // B11 / NEW-C18-10: the server's optimistic-concurrency fence rejected this
    // commit because the allocator's holdings changed since the draft was built
    // (position cron refreshed a snapshot, or another tab/device edited). The
    // 409 body is { error, detail, code:'portfolio_fingerprint_stale' } with NO
    // `recorded` field, so it MUST be handled before the isValidShape gate (which
    // would otherwise mislabel it a "malformed response"). It is NOT retry-safe:
    // the committed diffs + their fingerprint are frozen, so a retry diverges
    // again every time — only reloading the dashboard (which re-derives the draft
    // from the new holdings) resolves it. Surface the route's reload guidance and
    // route to the dedicated stale_portfolio failure state (which disables retry).
    if (
      res.status === 409 &&
      raw !== null &&
      typeof raw === "object" &&
      (raw as { code?: unknown }).code === "portfolio_fingerprint_stale"
    ) {
      if (controller.signal.aborted) return;
      const body = raw as { error?: string; detail?: string };
      setState({
        kind: "failure",
        failureReason: "stale_portfolio",
        response: {
          recorded: 0,
          errors: [
            {
              index: -1,
              error:
                body.detail ??
                body.error ??
                "Your holdings changed since you started this scenario. Refresh to load the latest holdings, then re-apply your changes.",
            },
          ],
        },
      });
      return;
    }

    // 293 (D2): the allocation's AUM stopped being available after the page loaded. The route
    // refuses with its reason and no `recorded`.
    if (
      res.status === 422 &&
      raw !== null &&
      typeof raw === "object" &&
      (raw as { error?: unknown }).error === "AUM unavailable"
    ) {
      if (controller.signal.aborted) return;
      setState({
        kind: "failure",
        failureReason: "generic",
        response: {
          recorded: 0,
          errors: [
            {
              index: -1,
              error:
                (raw as { detail?: string }).detail ??
                "Your AUM is not available, so this scenario cannot be sized.",
            },
          ],
        },
      });
      return;
    }

    const isValidShape =
      raw !== null &&
      typeof raw === "object" &&
      typeof (raw as { recorded?: unknown }).recorded === "number" &&
      Number.isFinite((raw as { recorded: number }).recorded);
    if (!isValidShape) {
      if (controller.signal.aborted) return;
      setState({
        kind: "failure",
        failureReason: "generic",
        response: {
          recorded: 0,
          errors: [
            {
              index: -1,
              error: res.ok
                ? "Server returned a malformed response — no decisions were recorded."
                : `Server returned a malformed response (status ${res.status}) — no decisions were recorded.`,
            },
          ],
        },
      });
      return;
    }
    const json = raw as SubmitResponse;

    // Strict success gate: the route's single-tx RPC commits the WHOLE batch
    // or rolls back the WHOLE batch. `recorded === diffs.length` is the only
    // signal that all rows landed.
    const noErrors = !json.errors || json.errors.length === 0;

    // NEW-C18-12: also verify structural match — the result set must cover
    // every submitted index exactly once with the matching kind. A right-count
    // / wrong-index response is accepted as success by a count-only check but
    // silently skips one diff and double-records another.
    const resultsStructurallyMatch = (() => {
      if (!json.results || json.results.length !== diffs.length) return false;
      const expectedIndices = new Set(diffs.map((_, i) => i));
      for (const r of json.results) {
        if (!expectedIndices.has(r.index)) return false;
        if (r.kind !== diffs[r.index]?.kind) return false;
        expectedIndices.delete(r.index);
      }
      return expectedIndices.size === 0;
    })();

    const fullSuccess =
      res.ok &&
      json.recorded === diffs.length &&
      noErrors &&
      // Only apply the structural check when the route returns a results array.
      // If results is absent (older route version or external call) fall back
      // to the count-only check to avoid false failures on a count-matching
      // response with no per-row detail.
      (json.results === undefined || resultsStructurallyMatch);

    if (fullSuccess) {
      idempotencyKeyRef.current = null;
      setState({ kind: "success", response: json });
      return;
    }

    // Single-tx contract violation: server returned 2xx with a recorded
    // count that does not equal diffs.length. Both directions are dangerous:
    //   - recorded < length: some rows landed; retrying double-commits them.
    //   - recorded > length: server over-reported (off-by-one / double-count
    //     bug); retrying compounds the over-recording.
    // Either way the user MUST NOT retry from this drawer.
    const isContractViolation =
      res.ok && json.recorded !== diffs.length && noErrors;

    // F-07: a structural mismatch (right count, wrong indices or kinds) is also
    // unsafe to retry — the server may have committed rows under wrong identifiers.
    // Previously this fell through to failureReason:"generic" which tells the user
    // "retry is safe." Route it to "partial" instead, which carries the same
    // "do NOT retry" copy path as a count mismatch.
    const isStructuralMismatch =
      res.ok &&
      json.results !== undefined &&
      !resultsStructurallyMatch &&
      json.recorded === diffs.length;

    // F-03: server contract violations (structural mismatch + count mismatch)
    // are bugs the server should never produce. Capture to Sentry so engineers
    // see these events in production rather than only hearing about them via
    // user support escalations.
    // M-5 (red-team): also capture when the server returns a non-ok status but
    // still includes a results array that is structurally wrong — e.g. HTTP 500
    // with {recorded:N, results:[duplicate-index,...]}. isStructuralMismatch and
    // isContractViolation both require res.ok=true, so without this branch a
    // non-ok structurally-wrong response would silently produce no Sentry event.
    if (!fullSuccess) {
      if (isStructuralMismatch) {
        captureToSentry(
          new Error("ScenarioCommitDrawer: structural mismatch in commit results"),
          {
            tags: { component: "ScenarioCommitDrawer", check: "C18-12" },
            extra: {
              submitted_count: diffs.length,
              results_count: json.results?.length,
              recorded: json.recorded,
            },
          },
        );
      } else if (isContractViolation) {
        captureToSentry(
          new Error("ScenarioCommitDrawer: recorded count violates single-tx contract"),
          {
            tags: { component: "ScenarioCommitDrawer", check: "C18-12" },
            extra: { submitted: diffs.length, recorded: json.recorded },
          },
        );
      } else if (
        !res.ok &&
        json.results !== undefined &&
        !resultsStructurallyMatch
      ) {
        // Non-ok response carrying a structurally-wrong results array: the server
        // errored AND returned mis-matched indices/kinds. Capture as a warning
        // (not error — the status code already signals failure) so engineers can
        // correlate server-side anomalies with client-observed structural drift.
        captureToSentry(
          new Error(
            `ScenarioCommitDrawer: non-ok response (${res.status}) with structural mismatch in results`,
          ),
          {
            tags: { component: "ScenarioCommitDrawer", check: "C18-12-nonok" },
            extra: {
              status: res.status,
              submitted_count: diffs.length,
              results_count: json.results?.length,
              recorded: json.recorded,
            },
            level: "warning",
          },
        );
      }
    }

    setState({
      kind: "failure",
      failureReason: isStructuralMismatch || isContractViolation ? "partial" : "generic",
      response: json,
    });
  }

  // The drawer's role swaps to "region" while the pre-flight is open so the
  // DOM at preflight time contains exactly ONE role="dialog" + aria-modal=
  // "true" element (the pre-flight). Kept through `submitting` too so the
  // still-mounted pre-flight portal remains the single role="dialog".
  const drawerRoleProps =
    state.kind === "preflight" || state.kind === "submitting"
      ? { role: "region" as const, "aria-label": "Commit scenario" }
      : {
          role: "dialog" as const,
          "aria-label": "Commit scenario",
          "aria-modal": true as const,
        };

  return (
    <>
      <div
        onClick={safeClose}
        aria-hidden="true"
        data-testid="commit-drawer-backdrop"
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(15,23,42,0.32)",
          zIndex: 100,
          animation: "bd-fade 160ms ease",
        }}
      />
      <div
        ref={drawerRef}
        {...drawerRoleProps}
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: 720,
          maxWidth: "96vw",
          background: "var(--surface, white)",
          boxShadow: "-8px 0 20px rgba(0,0,0,0.08)",
          zIndex: 101,
          animation: "bd-slide 220ms ease",
          overflowY: "auto",
          padding: 24,
        }}
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-base font-semibold text-text-primary">
              Commit scenario
            </div>
            <div className="mt-1 text-xs text-text-muted">
              {diffs.length} decisions to record · each is saved as an outcome
            </div>
          </div>
          <button
            type="button"
            onClick={safeClose}
            aria-label="Close drawer"
            disabled={state.kind === "submitting"}
            className="text-text-muted hover:text-text-primary disabled:opacity-50"
          >
            ×
          </button>
        </div>

        {state.kind === "success" && (
          <div
            role="status"
            className="mt-6 rounded-lg border border-positive bg-[rgba(21,128,61,0.08)] p-4 text-sm text-text-primary"
            data-testid="commit-drawer-success"
          >
            <strong>{state.response.recorded} decisions recorded.</strong>{" "}
            Scenario draft reset to new live state.
          </div>
        )}

        {state.kind !== "success" && (
          <>
            {topLevelError && (
              <div
                ref={errorBannerRef}
                role="alert"
                tabIndex={-1}
                data-testid="commit-drawer-error"
                data-failure-reason={
                  state.kind === "failure" ? state.failureReason : undefined
                }
                className="mt-6 rounded-md border border-negative bg-[rgba(220,38,38,0.05)] p-3 text-sm text-negative focus:outline-none focus:ring-2 focus:ring-negative/50"
              >
                {/* New tab: an open drawer holds unsaved state. Messages without
                    the pointer phrase pass through unchanged. */}
                <ContactPointerText
                  text={topLevelError}
                  href={contactHref({ topic: "support" })}
                  newTab
                />
              </div>
            )}
            {removed.length > 0 && (
              <section className="mt-6">
                <div className="rounded-md border border-negative/30 bg-negative/5 px-3 py-2">
                  <div className="text-sm font-semibold text-text-primary">
                    Holdings removed · {removed.length}
                  </div>
                  <div className="mt-1 text-xs text-text-secondary">
                    Each removal is recorded as a rejected outcome, so your outcomes show why you exited.
                  </div>
                </div>
                <ul className="mt-3 grid gap-3">
                  {removed.map(({ d, i: idx, key }) => {
                    const err = rowMatchedErrors.get(idx);
                    const row = perRow[key] ?? {};
                    return (
                      <li
                        key={key}
                        className="rounded-lg border border-border p-3"
                        data-diff-index={idx}
                      >
                        <div className="text-sm font-medium text-text-primary">
                          {d.holding_ref}
                        </div>
                        <div className="mt-2 flex flex-wrap items-end gap-3 border-t border-border pt-3 text-sm font-sans">
                          <label className="flex flex-col gap-1">
                            <span className="text-text-secondary text-xs">
                              Why not?
                            </span>
                            <select
                              required
                              value={row.rejection_reason ?? ""}
                              onChange={(e) => {
                                // pr189-followup M13 — value comes from the
                                // REJECTION_REASONS-derived <option> list
                                // below, so the runtime value is always a
                                // member of the union. The cast bridges the
                                // string-typed event payload to the narrowed
                                // PerRowState.rejection_reason type. The
                                // allFilled() check at L260 re-validates the
                                // invariant defensively.
                                const next = e.target.value as RejectionReason;
                                setRow(key, { rejection_reason: next });
                              }}
                              className="rounded border border-border bg-surface px-2 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/50"
                              aria-label={`Why not? (${d.holding_ref})`}
                              data-testid={`commit-rejection-${idx}`}
                            >
                              <option value="" disabled>
                                Select…
                              </option>
                              {REJECTION_REASONS.map((r) => (
                                <option key={r} value={r}>
                                  {REJECTION_REASON_LABELS[r]}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="flex flex-1 min-w-[180px] flex-col gap-1">
                            <span className="text-text-secondary text-xs">
                              Note (optional)
                            </span>
                            <textarea
                              rows={1}
                              maxLength={2000}
                              value={row.note ?? ""}
                              onChange={(e) =>
                                setRow(key, { note: e.target.value })
                              }
                              className="w-full rounded border border-border bg-surface px-2 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none"
                            />
                          </label>
                        </div>
                        {err && (
                          <div
                            role="alert"
                            className="mt-2 text-xs text-negative"
                          >
                            Couldn&apos;t record — {err}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {added.length > 0 && (
              <section className="mt-6">
                <div className="rounded-md border border-positive/30 bg-positive/5 px-3 py-2">
                  <div className="text-sm font-semibold text-text-primary">
                    Strategies added · {added.length}
                  </div>
                  <div className="mt-1 text-xs text-text-secondary">
                    Each addition is recorded as an allocated outcome, so its realized return is tracked daily.
                  </div>
                </div>
                <ul className="mt-3 grid gap-3">
                  {added.map(({ d, i: idx, key }) => {
                    const err = rowMatchedErrors.get(idx);
                    const row = perRow[key] ?? {};
                    return (
                      <li
                        key={key}
                        className="rounded-lg border border-border p-3"
                        data-diff-index={idx}
                      >
                        <div className="text-sm font-medium text-text-primary">
                          {d.strategy_id}
                        </div>
                        <div className="mt-2 flex flex-wrap items-end gap-3 border-t border-border pt-3 text-sm font-sans">
                          <label className="flex flex-col gap-1">
                            <span className="text-text-secondary text-xs">
                              Percent allocated
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.1}
                              required
                              value={row.percent_allocated ?? ""}
                              onChange={(e) => {
                                const v = e.target.value;
                                setRow(key, {
                                  percent_allocated:
                                    v === "" ? undefined : Number(v),
                                });
                              }}
                              className="font-metric w-24 rounded border border-border bg-surface px-2 py-1.5 text-sm tabular-nums text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/50"
                              aria-label={`Percent allocated (${d.strategy_id})`}
                              data-testid={`commit-percent-${idx}`}
                            />
                          </label>
                          <label className="flex flex-1 min-w-[180px] flex-col gap-1">
                            <span className="text-text-secondary text-xs">
                              Note (optional)
                            </span>
                            <textarea
                              rows={1}
                              maxLength={2000}
                              value={row.note ?? ""}
                              onChange={(e) =>
                                setRow(key, { note: e.target.value })
                              }
                              className="w-full rounded border border-border bg-surface px-2 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none"
                            />
                          </label>
                        </div>
                        {err && (
                          <div
                            role="alert"
                            className="mt-2 text-xs text-negative"
                          >
                            Couldn&apos;t record — {err}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {modified.length > 0 && (
              <section className="mt-6">
                <div className="rounded-md border border-text-muted/30 bg-text-muted/5 px-3 py-2">
                  <div className="text-sm font-semibold text-text-primary">
                    Weight changes · {modified.length}
                  </div>
                  <div className="mt-1 text-xs text-text-secondary">
                    Rebalances are recorded as voluntary modifications.
                  </div>
                </div>
                <ul className="mt-3 grid gap-3">
                  {modified.map(({ d, i: idx, key }) => {
                    const err = rowMatchedErrors.get(idx);
                    const row = perRow[key] ?? {};
                    return (
                      <li
                        key={key}
                        className="rounded-lg border border-border p-3"
                        data-diff-index={idx}
                      >
                        <div className="text-sm font-medium text-text-primary">
                          {d.holding_ref} · new weight{" "}
                          {((d.new_weight ?? 0) * 100).toFixed(1)}%
                        </div>
                        <div className="mt-2 border-t border-border pt-3 text-sm font-sans">
                          <label className="flex flex-1 min-w-[180px] flex-col gap-1">
                            <span className="text-text-secondary text-xs">
                              Note (optional)
                            </span>
                            <textarea
                              rows={1}
                              maxLength={2000}
                              value={row.note ?? ""}
                              onChange={(e) =>
                                setRow(key, { note: e.target.value })
                              }
                              className="w-full rounded border border-border bg-surface px-2 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none"
                            />
                          </label>
                        </div>
                        {err && (
                          <div
                            role="alert"
                            className="mt-2 text-xs text-negative"
                          >
                            Couldn&apos;t record — {err}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            <div className="sticky bottom-0 mt-8 -mx-6 border-t border-border bg-surface p-4">
              {!allFilled && (
                <p className="mb-2 text-xs text-text-muted">
                  Fill in a reason for each removal and a percent allocated for
                  each addition before submitting.
                </p>
              )}
              <button
                type="button"
                onClick={() => setState({ kind: "preflight" })}
                disabled={
                  diffs.length === 0 ||
                  state.kind === "submitting" ||
                  state.kind === "preflight" ||
                  // B11 / NEW-C18-10: a stale-portfolio conflict can only be
                  // resolved by reloading (the frozen draft diverges on every
                  // retry); disable the in-drawer retry so the user is steered to
                  // the reload guidance instead of an infinite 409 loop.
                  (state.kind === "failure" &&
                    state.failureReason === "stale_portfolio") ||
                  !allFilled
                }
                className="w-full rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:opacity-50"
                data-testid="commit-drawer-submit"
              >
                Submit {diffs.length} decision{diffs.length === 1 ? "" : "s"}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Pre-flight modal lives OUTSIDE the drawer's role="dialog" via
          createPortal to document.body. At preflight time the drawer's role
          is swapped to "region", so the DOM has exactly ONE element with
          role="dialog" + aria-modal="true" (this portal). Stays mounted
          through `submitting` so the disabled Submit button remains in DOM
          and a rapid double-click can't bypass the gate by firing the click
          handler twice before React commits the disable. */}
      {(state.kind === "preflight" || state.kind === "submitting") &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={preflightModalRef}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm commit"
            className="fixed inset-0 z-[200] flex items-center justify-center bg-[rgba(15,23,42,0.5)]"
          >
            <div className="w-[480px] max-w-[92vw] rounded-md bg-surface p-5 shadow-xl">
              <div className="text-sm font-semibold text-text-primary">
                Submit {diffs.length} decision{diffs.length === 1 ? "" : "s"}?
              </div>
              <div className="mt-2 text-xs text-text-secondary">
                This will record {diffs.length} outcome
                {diffs.length === 1 ? "" : "s"}, and the realized return of each
                is tracked daily. Decisions can&apos;t be undone — but you can
                record corrections later from the Outcomes timeline.
              </div>
              <div className="mt-4 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setState({ kind: "idle" })}
                  disabled={state.kind === "submitting"}
                  className="rounded-md border border-border px-3 py-1.5 text-xs disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={state.kind === "submitting"}
                  className="rounded-md bg-accent px-4 py-1.5 text-sm text-white hover:bg-accent/90 disabled:opacity-50"
                >
                  {state.kind === "submitting" ? "Submitting…" : "Submit"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      <style jsx>{`
        @keyframes bd-fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
        @keyframes bd-slide {
          from {
            transform: translateX(100%);
          }
          to {
            transform: translateX(0);
          }
        }
      `}</style>
    </>
  );
}
