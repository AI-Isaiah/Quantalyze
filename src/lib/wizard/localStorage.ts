/**
 * Wizard state persistence helpers. localStorage (not sessionStorage)
 * so the resume pointer survives tab close. The server-side
 * `strategies` row is the source of truth for the draft data itself —
 * this module only remembers which draft and which step. Secrets are
 * never persisted.
 *
 * P473 — tamper / replay defense
 * -------------------------------
 * Plain JSON in localStorage is mutable by any script running on the
 * page (including a future XSS payload or a curious user via DevTools).
 * Without integrity the wizard would happily resume against any
 * strategyId an attacker drops into the entry — replaying a victim's
 * draft id, or swapping to a strategy they own to bypass guard checks
 * downstream. Pre-fix coverage was zero.
 *
 * The fix is an HMAC-SHA256 envelope:
 *
 *   stored payload = { v: 2, p: <JSON state>, h: <truncated hex hmac> }
 *
 * The HMAC key is derived from a per-tab nonce held in sessionStorage
 * (which is scoped per tab and never persists across tab close). The
 * nonce is generated lazily on first save and reused for the lifetime
 * of the tab. This means:
 *   - A tampered payload (different `p`, original `h`) verifies false.
 *   - A cross-tab replay (`p` + `h` copied into another tab) verifies
 *     false because the new tab has a fresh sessionStorage nonce.
 *   - A cross-user replay between machines verifies false for the same
 *     reason (nonce-bound).
 *
 * The Web Crypto API (`crypto.subtle.sign`) is async, so `saveWizardState`
 * and `loadWizardState` are async. Callers in WizardClient.tsx await
 * them; the only one where the result matters is the post-mount
 * `loadWizardState` (autosave writes are fire-and-forget).
 *
 * v1 payloads (unsigned) from pre-fix sessions are treated as cold-start
 * (loadWizardState returns null) so a half-deployed environment cannot
 * resume an unsigned wizard.
 *
 * B7 sanctioned-exception: this module deliberately does NOT route through the
 * `useCrossTabStorage` primitive. Its persistence is an async Web-Crypto
 * HMAC-signed `{v,p,h}` envelope bound to a per-tab sessionStorage signing
 * nonce (tamper + cross-tab/cross-user replay defense, P473). The primitive's
 * `StorageCodec.decode`/`encode` interface is SYNCHRONOUS and cannot express
 * `await crypto.subtle.sign`, so it cannot carry the HMAC/replay hardening.
 * This is a STRONGER-than-primitive integrity story that must remain a
 * standalone async API (callers await save/load). (B25 raw-localStorage lint
 * ban: allowlist this module with this justification.)
 */

const STORAGE_KEY = "quantalyze_wizard_state_v1";
/** sessionStorage key for the per-tab HMAC nonce. */
const NONCE_KEY = "quantalyze_wizard_signing_nonce_v1";
/** Truncated hex hmac length — 16 hex chars = 64 bits, fine for tamper. */
const HMAC_HEX_LEN = 16;
/** Envelope schema version. v2 = HMAC-signed. v1 was plaintext (rejected). */
const ENVELOPE_VERSION = 2;
/**
 * RT-3 — upper bound on the persisted CSV-submit burn fingerprint. The
 * fingerprint `csvSubmissionFingerprint` emits is ~22 chars (a base36 length
 * plus 16 hex digits); 64 leaves headroom without ever admitting a payload
 * large enough to be a serialized return series. A stored value longer than
 * this is malformed and the whole payload is refused, exactly as an
 * over-long `strategyName` is.
 */
const FINGERPRINT_MAX_LEN = 64;
/**
 * Phase 164.2.1 / SESSIONID-FENCE — upper bound on the persisted `apiKeyId`.
 *
 * ⚠️ ITS OWN CONSTANT, not a reuse of `FINGERPRINT_MAX_LEN` above, even though
 * both happen to be 64 today. That field bounds a CSV-submission digest; this
 * one bounds an `api_keys.id`, which is a UUID (36 chars, so 64 is already
 * generous headroom). Sharing the literal would mean a future resize of the
 * fingerprint silently moved the key bound with it, and nothing in either
 * docblock would say why. The bounds are equal by coincidence, not by contract.
 */
const API_KEY_ID_MAX_LEN = 64;

/**
 * Canonical ordered list of wizard step keys — the SINGLE source of truth.
 * Both `WizardStepKey` (the type) and the `loadWizardState` validation guard
 * derive from this one array, so they cannot drift: adding a step here both
 * types it at every call site AND makes a resumed pointer at that step pass
 * validation. (Previously a separate hand-listed `validSteps` array inside
 * `loadWizardState` could silently fall short of the union — a new step would
 * compile yet get its persisted pointer discarded at resume time.)
 */
export const WIZARD_STEP_KEYS = [
  "connect_key",
  "sync_preview",
  "metadata",
  // Phase 53 / APPLY-02: read-only Review & confirm recap inserted
  // immediately before the existing Submit step on the API branch. The
  // only WizardStepKey change permitted (UI-SPEC §Wizard UX Upgrade 3).
  // Additive enum extension only — no autosave-semantics change; an
  // unknown stored step still safe-degrades via the load-time guard.
  "review",
  "submit",
  "csv_upload",
  "csv_preview",
  // QA report 2026-05-21 ISSUE-010: the CSV branch wrote
  // category_id=null + empty strategy_types/markets/aum/etc, leaving the
  // strategy invisible to discovery and bare in lists. csv_metadata is
  // the new step between preview and submit that collects classification
  // metadata from the user (mirrors the API branch's MetadataStep).
  "csv_metadata",
  // Phase 53 / APPLY-02: CSV-branch counterpart of `review`, inserted
  // before csv_submit. Same additive, safe-degrading contract.
  "csv_review",
  "csv_submit",
] as const;

export type WizardStepKey = (typeof WIZARD_STEP_KEYS)[number];

export interface WizardLocalState {
  /**
   * API branch (`source === 'api'` or undefined): a real UUID — the
   * server-side strategies row id for the in-progress draft.
   * CSV branch (`source === 'csv'`): empty string `""` sentinel — the
   * strategies row is NOT created until submit-time. Consumers MUST
   * guard before constructing `/strategies/${strategyId}/...` URLs.
   */
  strategyId: string;
  /** Client-generated UUID for funnel telemetry correlation. */
  wizardSessionId: string;
  /** Current wizard step. */
  step: WizardStepKey;
  /** Epoch millis of the last save. Used for the "N hours ago" banner. */
  savedAt: number;
  /**
   * Phase 15: discriminator for resume-banner branching. Absent ⇒ 'api'
   * (back-compat with v1 payloads written before the CSV branch shipped).
   */
  source?: "api" | "csv";
  /**
   * Phase 15 cross-AI revision 2026-04-30: user-typed strategy name on the
   * CSV branch — preserved across back-navigation and tab refresh. Absent
   * on the API branch (the API path uses a different name-source: the
   * metadata step). Bounded at 80 chars to match the UI input cap.
   */
  strategyName?: string;
  /**
   * RT-3 (v1.19 red team, Phase 146.1-07) — the content FINGERPRINT of the CSV
   * submission that a failed submit burned, or absent/null when nothing is
   * burned. See `csvSubmissionFingerprint` below for why a fingerprint and not
   * the raw signature.
   *
   * ⚠️ DEFENSE IN DEPTH ONLY. The OPERATIVE fence against a changed submission
   * being merged onto an already-committed strategy is the SERVER-side equality
   * refusal in `src/app/api/strategies/csv-finalize/route.ts:820-863` (shipped
   * 2026-08-18). This field only restores the CLIENT-side "a changed submission
   * is a new submission by construction" fence across a reload — before it, the
   * burn lived in a `useRef` that a refresh destroyed while `wizardSessionId`
   * (the thing the burn exists to retire) was persisted. Nothing here may be
   * read as licence to weaken the server fence.
   *
   * STICKY: `saveWizardState` preserves this field when a caller OMITS it, so
   * the CSV step-transition saves cannot clobber a live burn. An explicit
   * `null` clears it. See `saveWizardState` for the full contract.
   *
   * Bounded at FINGERPRINT_MAX_LEN chars by the load-time validator — this
   * field must never be able to carry the megabyte-scale series that is
   * deliberately NOT persisted.
   */
  failedCsvSubmitSig?: string | null;
  /**
   * Phase 164.2.1 / SESSIONID-FENCE — the `api_keys.id` this draft was being
   * built over when the payload was written, or `null` on the CSV branch (that
   * branch submits no key at all).
   *
   * Written EXPLICITLY at every save site, and the two branches write it
   * DIFFERENTLY on purpose:
   *   · API branch — the ONE writer is `persistPointer`, which takes the key as
   *     an ARGUMENT rather than reading it from a closure. ⚠️ What that buys is
   *     narrower than "the stored value is the key the connect RESOLVED": it
   *     MOVES the read to the caller, it does not eliminate it. Most callers
   *     hand it the same `apiKeyId` state a closure would have read, and they
   *     are correct to — by then the state IS the resolved key. The parameter
   *     earns its keep at the one caller where the two differ, `handleConnectSuccess`,
   *     which passes `result.apiKeyId` because the state has not yet been set to
   *     it; a closure read there would have persisted the PRE-connect key.
   *   · CSV branch — every CSV save site stamps the LITERAL `null`. NOT the
   *     wizard's `apiKeyId` state, which can hold a preselected key even there
   *     (the contribution overlay passes `preselectKey` regardless of source),
   *     and a CSV payload carrying a key would let the gate below decline a CSV
   *     session id — taking its `failedCsvSubmitSig` burn with it, since the two
   *     are emitted as a pair. A CSV submission carries no key, so `null` is the
   *     true value.
   *
   * The save-site COUNT is deliberately absent from this docblock. It is the
   * RELATIONSHIP that is contractual — every CSV site writes `null`, and the one
   * exception is the single API-branch writer — and an integer nothing derives
   * goes stale the moment a step gains or loses a save. This exact number
   * already drifted once inside this phase.
   *
   * It is NOT sticky like `failedCsvSubmitSig` above, because
   * `setApiKeyId(result.apiKeyId)` moves the key mid-wizard and a carried-
   * forward value would hold the OLD key while the session id had already moved
   * on.
   *
   * ⚠️ WHAT THIS FIELD IS NOT: it is not a guarantee, and it is not an
   * authorization fact. The guarantee against a duplicate submission remains the
   * partial unique index `strategies_user_wizard_session_source_uniq` on
   * (user_id, wizard_session_id, source) (migration 20260728120000). This field
   * exists only so `deriveWizardResumeOverrides` can stop LENDING one key's
   * `wizardSessionId` to a wizard opened over a different key — it removes a
   * trigger, it does not replace the fence.
   *
   * ABSENT on every payload written before this phase shipped. Absent does NOT
   * default to the common case the way `source` does: absent means "cannot prove
   * same key", and a present incoming key therefore DECLINES the session-id
   * restore (CONTEXT.md D-02). Bounded at API_KEY_ID_MAX_LEN (64) by the
   * load-time validator — like every other optional string on this payload,
   * each of which carries its OWN bound (`strategyName` is 80, the burn
   * fingerprint is 64); what they share is the practice of being bounded, not
   * the number.
   */
  apiKeyId?: string | null;
}

/**
 * Phase 164.2.1 / SESSIONID-FENCE — the SAVE-SIDE shape, and the reason it is
 * not simply `Omit<WizardLocalState, "savedAt">`.
 *
 * `apiKeyId` is OPTIONAL on `WizardLocalState` because that type also describes
 * what a READ can produce, and every payload written before this phase omits the
 * field entirely — a read-side `apiKeyId: string | null` would refuse to type
 * the legacy shape the validator is deliberately built to accept.
 *
 * On the WRITE side the same optionality is a silent-failure channel. A save
 * site that forgets the field type-checks; `JSON.stringify` then drops the
 * `undefined`; and the resulting payload is byte-identical to a pre-164.2.1 one,
 * which `sessionKeyMatches` reads as "cannot prove same key" and DECLINES
 * against any present incoming key — permanently, since the stored payload is
 * rewritten in that same shape on every subsequent save. The wizard would keep
 * minting fresh session ids and nobody would see an error.
 *
 * So the field is REQUIRED here — a required property whose VALUE may be
 * `undefined`, which is not the same thing as an optional property. Omitting it
 * is a compile error at the call site; writing `apiKeyId: undefined` compiles
 * and still produces the legacy shape, because `JSON.stringify` drops it. That
 * is the point: a caller that genuinely means "this payload makes no key claim"
 * can still say so, but it has to SAY it rather than forget it.
 */
export type WizardSaveInput = Omit<
  WizardLocalState,
  "savedAt" | "apiKeyId"
> & {
  apiKeyId: string | null | undefined;
};

/** Returns true when running in a browser with localStorage available. */
function hasLocalStorage(): boolean {
  if (typeof window === "undefined") return false;
  try {
    // Some browsers throw on access when storage is disabled (Safari private).
    return typeof window.localStorage !== "undefined";
  } catch {
    return false;
  }
}

/** Returns true when sessionStorage is reachable. */
function hasSessionStorage(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return typeof window.sessionStorage !== "undefined";
  } catch {
    return false;
  }
}

/**
 * Returns true when Web Crypto's subtle API is available. jsdom + all
 * modern browsers provide it; the fallback below returns null so callers
 * treat the environment as "no integrity available" and discard saved
 * state on read. Storage still proceeds (best-effort) so an upgraded
 * environment doesn't lose the user's resume pointer.
 */
function hasSubtleCrypto(): boolean {
  return (
    typeof crypto !== "undefined" &&
    typeof crypto.subtle !== "undefined" &&
    typeof crypto.subtle.sign === "function"
  );
}

/**
 * Get-or-create the per-tab signing nonce. Stored in sessionStorage so
 * (a) it is scoped to the tab — copying the localStorage payload to a
 * different tab produces a different HMAC and verification fails, and
 * (b) it never persists past tab close. The nonce is purely an HMAC key
 * — it doesn't appear in any URL, isn't transmitted, and isn't
 * cryptographically secret (anyone with DOM access can read it from
 * the same tab). Its job is to BIND the payload to the tab, not to
 * encrypt anything.
 */
function getOrCreateTabNonce(): string | null {
  if (!hasSessionStorage()) return null;
  try {
    const existing = window.sessionStorage.getItem(NONCE_KEY);
    if (existing && typeof existing === "string" && existing.length >= 32) {
      return existing;
    }
    // 32 random bytes -> 64 hex chars. crypto.randomUUID gives 32 hex
    // chars (after stripping dashes); double up for 256 bits of entropy.
    const fresh =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`
        : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;
    window.sessionStorage.setItem(NONCE_KEY, fresh);
    return fresh;
  } catch {
    return null;
  }
}

/**
 * Compute an HMAC-SHA256 of `payload` using `key` (utf-8 strings),
 * truncated to HMAC_HEX_LEN hex chars. Returns null when subtle crypto
 * isn't available so callers can fail-closed.
 *
 * Exported for tests that need to forge a valid envelope (the round-trip
 * assertion below). Production callers should not import this directly.
 */
export async function computeWizardHmac(
  payload: string,
  key: string,
): Promise<string | null> {
  if (!hasSubtleCrypto()) return null;
  try {
    const enc = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      enc.encode(key),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sigBuf = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(payload));
    const bytes = new Uint8Array(sigBuf);
    let hex = "";
    for (const b of bytes) {
      hex += b.toString(16).padStart(2, "0");
    }
    return hex.slice(0, HMAC_HEX_LEN);
  } catch {
    return null;
  }
}

/**
 * Is there a stored envelope at all, whatever its integrity?
 *
 * This exists so the sticky-burn carry-forward in `writeWizardState` can tell a
 * REFUSED read from an EMPTY one. `loadWizardState` collapses both to `null` by
 * design — a caller must not be able to act on an unverified payload — but the
 * two mean opposite things to the carry-forward: empty means nothing was ever
 * burned, refused means a burn may exist and is about to be lost. It reads only
 * the presence of the key and never parses, verifies or returns the payload, so
 * it cannot become a back door around the HMAC check.
 */
function storedEnvelopeExists(): boolean {
  if (!hasLocalStorage()) return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/** Constant-time-ish hex string compare. */
function hexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Save the current wizard state. Overwrites any prior state. No-ops
 * during SSR or when localStorage is unavailable. Writes an
 * HMAC-signed envelope (v2) tying the payload to the current tab via
 * sessionStorage nonce.
 *
 * RT-3 — `failedCsvSubmitSig` is the ONE STICKY field on this payload:
 *
 *   omitted (`undefined`) ⇒ carry the previously-stored value forward
 *   `null`                ⇒ clear the burn
 *   string                ⇒ set the burn
 *
 * WHY sticky rather than a required argument: the CSV step-transition
 * saves in `WizardClient.tsx` write the pointer without any knowledge of the
 * burn, and stepping back from `csv_submit` to change the file — the exact
 * path RT-3 exists for — fires one of them. A non-sticky field would be
 * clobbered by the very navigation that precedes the re-upload, so the
 * persisted burn would be gone before the reload it is supposed to survive.
 * Sticky means the two deliberate writers (`WizardClient`'s burn and clear
 * sites) are the only code that can change it.
 *
 * The carry-forward reads through `loadWizardState`, so an envelope that
 * fails HMAC verification contributes nothing — an unverifiable burn is not
 * carried into a freshly-signed payload.
 *
 * ⚠️ SAVES ARE SERIALIZED (see `saveQueue`). Sticky made write ORDER matter:
 * an omitting save does one extra async read before it signs, so a LATER save
 * that supplies the field explicitly used to finish FIRST and then be
 * overwritten by the earlier save's stale carry-forward. That is exactly the
 * upload-changed-file sequence — the step-transition save (omitting) is issued
 * a tick before the mint effect's clear (explicit `null`) — so a clear could
 * be silently resurrected. Queueing makes the last write the last CALL, which
 * is the only ordering a caller can reason about.
 */
export async function saveWizardState(
  state: WizardSaveInput,
): Promise<boolean> {
  // Chain onto the previous save. `writeWizardState` never rejects, so the
  // queue cannot be poisoned by one bad write.
  // Answers whether the state was really stored.
  const stored = saveQueue.then(() => writeWizardState(state));
  saveQueue = stored.then(() => undefined);
  return stored;
}

/**
 * Serialization point for `saveWizardState`. Always a settled-or-pending
 * promise that never rejects.
 */
let saveQueue: Promise<void> = Promise.resolve();

/**
 * Resolve once every queued `saveWizardState` has settled.
 *
 * RT-3 made saves both SERIALIZED and slower (the sticky carry-forward adds an
 * async read + HMAC verify when the caller omits `failedCsvSubmitSig`). Callers
 * fire them with `void`, so a save started before a teardown can now land AFTER
 * it — resurrecting state that was deliberately cleared. This is the
 * synchronization point that hazard needs; it is not test-only scaffolding.
 * `saveQueue` never rejects (`writeWizardState` swallows), so awaiting is safe.
 */
export function flushWizardStateSaves(): Promise<void> {
  return saveQueue;
}

async function writeWizardState(
  state: WizardSaveInput,
): Promise<boolean> {
  if (!hasLocalStorage()) return false;
  try {
    // RT-3 sticky carry-forward. Only pay for the extra read+verify when the
    // caller did not speak to the field.
    //
    // ⚠️ A REFUSED READ IS NOT AN EMPTY ONE, and `prior?.failedCsvSubmitSig ??
    // null` could not tell them apart. `loadWizardState` answers `null` both
    // when nothing is stored and when something IS stored but failed
    // verification (tamper, a fresh tab's nonce, a malformed field), so a single
    // refused read used to silently RESET a live CSV submit burn — the burn's
    // whole job is to survive a reload, and it was being cleared by the read
    // that was supposed to preserve it, with nothing logged.
    //
    // The distinction is made below and it is DIAGNOSTIC, not a change of
    // outcome: an unverifiable burn still must not be carried into a
    // freshly-signed payload (that would launder an unverified value through our
    // own HMAC, and this module's whole contract is that it does not). What
    // changes is that the clear is now ANNOUNCED. Refusing the save outright is
    // deliberately NOT the answer either — a second tab legitimately fails
    // verification on every first save, so failing closed would break resume for
    // the normal case rather than for the hazard.
    let burn: string | null | undefined = state.failedCsvSubmitSig;
    if (burn === undefined) {
      const prior = await loadWizardState();
      if (!prior && storedEnvelopeExists()) {
        console.warn(
          "[wizard] saveWizardState: prior payload present but unreadable; a live failedCsvSubmitSig burn (if any) is being cleared, not carried forward",
        );
      }
      burn = prior?.failedCsvSubmitSig ?? null;
    }
    const payload: WizardLocalState = {
      ...state,
      savedAt: Date.now(),
      failedCsvSubmitSig: burn,
    };
    const payloadJson = JSON.stringify(payload);
    const nonce = getOrCreateTabNonce();
    let envelope: string;
    if (nonce) {
      const h = await computeWizardHmac(payloadJson, nonce);
      // If subtle crypto failed mid-call, drop the save rather than
      // write an unsigned envelope that loadWizardState would reject.
      //
      // WARNED, not silent: the sibling catch at the bottom of this function
      // logs, and these two refusals produce the SAME user-visible outcome as a
      // thrown write — nothing is persisted — so leaving them quiet made a
      // crypto-unavailable environment present as "the resume pointer just never
      // works here", with no console line to distinguish it from a wizard that
      // simply had nothing to save.
      if (!h) {
        console.warn(
          "[wizard] saveWizardState skipped: subtle crypto unavailable, refusing to write an unsigned envelope",
        );
        return false;
      }
      envelope = JSON.stringify({ v: ENVELOPE_VERSION, p: payloadJson, h });
    } else {
      // No sessionStorage (Safari private, etc.) — without a per-tab
      // nonce there is no integrity story, so refuse to persist. The
      // server-side draft is still the source of truth.
      console.warn(
        "[wizard] saveWizardState skipped: no per-tab signing nonce (sessionStorage unavailable)",
      );
      return false;
    }
    window.localStorage.setItem(STORAGE_KEY, envelope);
    return true;
  } catch (err) {
    // Storage full, Safari private mode, or user-denied. Non-fatal:
    // the server-side draft is still the source of truth.
    console.warn("[wizard] saveWizardState failed:", err);
    return false;
  }
}

/**
 * Read the current wizard state. Returns `null` when no state is
 * saved, storage is unavailable, or the payload is malformed,
 * unsigned, or has a mismatched HMAC.
 *
 * On HMAC mismatch (tamper/replay) we log `localStorage_signature_mismatch`
 * and treat as cold-start so a forged entry cannot resume the wizard.
 */
export async function loadWizardState(): Promise<WizardLocalState | null> {
  if (!hasLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const envelope = JSON.parse(raw) as unknown;
    if (
      !envelope ||
      typeof envelope !== "object" ||
      (envelope as Record<string, unknown>).v !== ENVELOPE_VERSION ||
      typeof (envelope as Record<string, unknown>).p !== "string" ||
      typeof (envelope as Record<string, unknown>).h !== "string"
    ) {
      // v1 (unsigned) or anything else — treat as cold-start.
      console.warn("[wizard] localStorage_signature_mismatch: missing envelope");
      return null;
    }
    const payloadJson = (envelope as Record<string, unknown>).p as string;
    const storedHmac = (envelope as Record<string, unknown>).h as string;

    const nonce = getOrCreateTabNonce();
    if (!nonce) {
      // No nonce means we cannot verify integrity — refuse to resume
      // a stored payload rather than trust it blindly.
      console.warn("[wizard] localStorage_signature_mismatch: no tab nonce");
      return null;
    }
    const computed = await computeWizardHmac(payloadJson, nonce);
    if (!computed || !hexEquals(computed, storedHmac)) {
      // Tamper, replay, or fresh-tab. Either way, do not resume.
      console.warn("[wizard] localStorage_signature_mismatch: HMAC verify failed");
      return null;
    }

    // Every refusal below WARNS, naming the offending FIELD and never its value.
    //
    // WHY, stated as the reason rather than the rule: the three HMAC arms above
    // already warn, so a tamper/replay refusal is visible in a console — but the
    // shape arms below were silent, and their user-visible symptom is identical
    // to the HMAC one (the wizard cold-starts, the resume banner never appears,
    // a live CSV burn is dropped). A silent refusal therefore presents as "the
    // resume pointer just never works here" with nothing to grep for. The field
    // NAME is diagnostic; the VALUE is not logged, because this payload carries
    // a user's strategy name and the ids their draft is keyed on, and a console
    // line is readable by any script on the page — the same threat model that
    // put the HMAC envelope here in the first place.
    const parsed = JSON.parse(payloadJson) as unknown;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as Record<string, unknown>).strategyId !== "string" ||
      typeof (parsed as Record<string, unknown>).wizardSessionId !== "string" ||
      typeof (parsed as Record<string, unknown>).step !== "string" ||
      typeof (parsed as Record<string, unknown>).savedAt !== "number"
    ) {
      console.warn(
        "[wizard] localStorage_payload_refused: required field missing or mistyped",
      );
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    // Validate against the canonical key list (single source of truth shared
    // with the `WizardStepKey` type). A resumed pointer at any known step
    // round-trips; an unknown/corrupt step safe-degrades to the SSR default.
    if (!WIZARD_STEP_KEYS.includes(obj.step as WizardStepKey)) {
      console.warn("[wizard] localStorage_payload_refused: step");
      return null;
    }
    // Phase 15: optional `source` discriminator. Absent ⇒ 'api'
    // (back-compat). Anything else is a malformed payload.
    if (obj.source !== undefined && obj.source !== "api" && obj.source !== "csv") {
      console.warn("[wizard] localStorage_payload_refused: source");
      return null;
    }
    // Cross-AI revision 2026-04-30: optional `strategyName` must be a
    // string ≤ 80 chars. Absent on the API branch.
    if (obj.strategyName !== undefined) {
      if (
        typeof obj.strategyName !== "string" ||
        (obj.strategyName as string).length > 80
      ) {
        console.warn("[wizard] localStorage_payload_refused: strategyName");
        return null;
      }
    }
    // RT-3: the burn fingerprint is optional and either null (explicitly
    // cleared) or a BOUNDED string. An over-long value is malformed — the
    // field can only ever hold `csvSubmissionFingerprint` output, and refusing
    // here is what keeps a serialized return series from ever riding in this
    // envelope through a tampered write.
    if (obj.failedCsvSubmitSig !== undefined && obj.failedCsvSubmitSig !== null) {
      if (
        typeof obj.failedCsvSubmitSig !== "string" ||
        (obj.failedCsvSubmitSig as string).length > FINGERPRINT_MAX_LEN
      ) {
        console.warn("[wizard] localStorage_payload_refused: failedCsvSubmitSig");
        return null;
      }
    }
    // Phase 164.2.1 / SESSIONID-FENCE: the key this draft was built over is
    // optional and either null (the CSV branch, which has no key) or a BOUNDED
    // NON-EMPTY string. Absent is a payload written before this phase and is
    // accepted — the DECLINE for that case is decided at the gate, not here,
    // because a rejection here would throw away the step pointer and the
    // strategy name too.
    //
    // ⚠️ The `!== null` clause is load-bearing: EVERY CSV save site writes the
    // literal `apiKeyId: null` (the branch has no key at all), so a
    // `source`-shaped arm — present ⇒ must be a string — would refuse every CSV
    // payload ever written and the CSV wizard would silently lose its resume.
    // The one exception is `persistPointer`, the single API-branch writer. That
    // RELATIONSHIP is what this comment states; the save-site COUNT is
    // deliberately not written here, because an integer nothing derives goes
    // stale the moment a step gains or loses a save — as this very count already
    // did once inside this phase.
    //
    // ⚠️ THE EMPTY STRING IS REFUSED, and it is a real value rather than a
    // hypothetical: `MultiKeyConnectStep`'s success shape coalesces a null
    // member key to `""`, which reaches the API-branch writer. `""` satisfies
    // every other clause in this arm (it is a string, and 0 is within the
    // bound), so without this check the validator would ADMIT a value outside
    // the field's own documented domain — an `api_keys.id` or `null`, never the
    // empty string. `persistPointer` also normalises it at the writer, and that
    // is not redundant with this: the writer protects the payloads that writer
    // produces, while THIS is where the type's domain is asserted for every
    // payload, including one a future writer or a same-tab script produces. A
    // stored `""` meeting a present incoming key would otherwise be compared by
    // `sessionKeyMatches` as if it were a key.
    if (obj.apiKeyId !== undefined && obj.apiKeyId !== null) {
      if (
        typeof obj.apiKeyId !== "string" ||
        (obj.apiKeyId as string).length === 0 ||
        (obj.apiKeyId as string).length > API_KEY_ID_MAX_LEN
      ) {
        console.warn("[wizard] localStorage_payload_refused: apiKeyId");
        return null;
      }
    }
    return parsed as WizardLocalState;
  } catch (err) {
    // Malformed JSON in either the envelope or `p`, or storage throwing on
    // access. Same reasoning as the field arms above: the caller sees only
    // `null`, so without this the read is indistinguishable from "nothing was
    // ever saved". The error itself carries no payload content.
    console.warn("[wizard] loadWizardState failed:", err);
    return null;
  }
}

/**
 * Resume overrides derived from a localStorage payload. Pure function;
 * never reads window/localStorage. The caller invokes loadWizardState()
 * post-mount and applies these via setState.
 *
 * Hydration safety: WizardClient initializes its useState values to
 * SSR-deterministic defaults (no LS access during render). After mount,
 * a single useEffect calls loadWizardState() and feeds the result here
 * to compute which fields need to flip. SSR HTML matches the first
 * client render exactly; the resumed state arrives on the next paint.
 *
 * Returning an undefined field means "no override for this field" —
 * leave the SSR-default in place.
 */
export interface WizardResumeOverrides {
  step?: WizardStepKey;
  strategyName?: string;
  showResumeBanner?: boolean;
  wizardSessionId?: string;
  /**
   * RT-3 — the burned CSV-submit fingerprint to re-seat in WizardClient's
   * in-session ref. Emitted ONLY when the session id it belongs to is also
   * being restored: a burn identifies which submission spent THAT session id,
   * so carrying it without its session would arm the re-mint against an id the
   * burn never applied to.
   */
  failedCsvSubmitSig?: string;
}

/**
 * Phase 164.2.1 / SESSIONID-FENCE — may a stored `wizardSessionId` be reused for
 * the key the caller is about to submit under?
 *
 * The asymmetry is deliberate and is the whole contract:
 *   incoming `null`  ⇒ TRUE. `null` here means "the caller makes NO key claim",
 *     and it is permissive because there is nothing to compare against, not
 *     because the situation is known safe.
 *   incoming present ⇒ the stored key must be a string EQUAL to it. An absent or
 *     null stored key therefore falls to FALSE — see CONTEXT.md D-02: absent
 *     means we cannot prove the same key, and this phase exists because an
 *     unprovable case was assumed safe once already.
 *
 * ⚠️ `null` CONFLATES TWO DIFFERENT FACTS, and the docblock must say so rather
 * than imply the permissive arm is harmless. The CSV branch's `null` is
 * PROVABLY KEYLESS — that branch submits no key at all, and its call site passes
 * a LITERAL `null` for that reason rather than whatever the wizard's key state
 * happens to hold. The API-branch `null` (the manager wizard mounted with
 * neither draft nor preselect, and every legacy three-argument caller) means
 * only COULD NOT DETERMINE. Both reach this function as the same value, so the
 * unknown case is answered with the provably-keyless case's verdict. That is
 * founder-locked decision D-01: the unknown case stays permissive, because
 * declining it would retire a session id for every caller that never had a key
 * to compare — including the CSV branch, whose `failedCsvSubmitSig` burn is
 * emitted as a pair with the session id and would go with it.
 *
 * ⛔ SUPERSEDED 2026-11-14 (Phase 213 decision (a)) for the UNKNOWN case only.
 * On the API branch an incoming `null` meeting a stored STRING key now declines
 * in `deriveWizardResumeOverrides` (`unknownMeetsStoredKey`), unless the stored
 * draft is the one on screen (F1: a resumed composite draft). This function is
 * unchanged on purpose: it cannot see `source`, and the CSV branch's LITERAL
 * `null` stays load-bearing and permissive. Every sentence above is kept as
 * lineage.
 *
 * ⚠️ KNOWN RESIDUAL, NAMED BECAUSE D-01 DOES NOT REMOVE IT. On the manager
 * wizard route (`src/app/(dashboard)/strategies/new/wizard/page.tsx`) a
 * draft-read fault degrades `initialDraft` to null — the page renders WITHOUT a
 * draft rather than throwing — so the wizard mounts with no draft, no preselect,
 * and therefore a `null` incoming key. This function then permits an abandoned
 * key-A payload's `wizardSessionId` to be restored. The create route
 * (`src/app/api/strategies/create-with-key/route.ts`) short-circuits its
 * idempotency fence on `(user_id, wizard_session_id)` ALONE: when a draft
 * matches, it returns that draft's `strategy_id` and `api_key_id` WITHOUT
 * comparing the submitted key and WITHOUT a `deduped` flag. So a user who
 * connects key B down that path can be handed key A's strategy and key A's
 * `api_key_id`. This gate does NOT close that; it removes the trigger only where
 * an incoming key exists to compare. Closing it belongs at the create route's
 * fence (compare the submitted key, or key the fence on it), not here — do not
 * read this permissive arm as evidence the case is covered.
 *
 * ⛔ SUPERSEDED 2026-11-14 (Phase 213 decision (a)): the trigger described above
 * is now removed client-side for the unknown case. An API-branch incoming `null`
 * meeting a stored string `apiKeyId` no longer restores `wizardSessionId` unless
 * the stored draft is the one on screen (F1). The create route's fence stays the
 * server backstop. The CSV literal `null` is untouched.
 */
function sessionKeyMatches(
  stored: string | null | undefined,
  incoming: string | null,
): boolean {
  if (incoming === null) return true;
  return typeof stored === "string" && stored === incoming;
}

export function deriveWizardResumeOverrides(
  loaded: WizardLocalState | null,
  source: "api" | "csv",
  initialDraftId: string | null,
  incomingApiKeyId: string | null = null,
): WizardResumeOverrides {
  // Phase 154 / WIZCONT-01 — NO local pointer at all is the COMMON case for a
  // server-side draft, not an edge case: the ContributionWizardOverlay opening
  // fresh, a different browser or device, cleared storage, or an expired tab
  // nonce (loadWizardState refuses an unverifiable payload and answers null).
  //
  // Returning a bare `{}` here left `showResumeBanner` false while the step
  // initializer had ALREADY mounted the wizard on the draft's step — a SILENT
  // resume, with no Resume / Start-fresh choice anywhere on screen. CONTEXT.md
  // requires the opposite: the founder always chooses. A draft with no pointer
  // is therefore offered exactly like a MISMATCHED pointer below.
  if (!loaded) return initialDraftId ? { showResumeBanner: true } : {};
  const out: WizardResumeOverrides = {};

  // Phase 140.4 / SEAMRIM-03 — the restore is gated on `source`.
  //
  // WHY, stated as the reason rather than the rule: there is ONE shared storage
  // key (STORAGE_KEY above) for both wizards, and clearWizardState fires only on
  // submit / delete-draft / start-fresh — so an ABANDONED API draft leaves its
  // payload intact for the CSV wizard to pick up. Restoring the session id
  // unconditionally therefore carried a `source='wizard'` submission's
  // idempotency token across into a `source='csv'` submission. That is what
  // makes a cross-source collision reachable at all.
  //
  // ⚠️ THIS IS TRIGGER REMOVAL, NOT THE GUARANTEE. The guarantee is the partial
  // unique index `strategies_user_wizard_session_source_uniq` on
  // (user_id, wizard_session_id, source) (migration 20260728120000), whose third
  // column makes the cross-source case legal at the database. This line removes
  // the one known trigger; if a second one is ever found, the DB still holds.
  // Do not let this gate be read as permission to narrow that index.
  //
  // `?? "api"` is load-bearing: `source` is optional and its documented meaning
  // when absent is 'api' (v1 payloads predate the CSV branch), so a bare
  // `loaded.source === source` would silently stop restoring on the API branch
  // for every legacy payload.
  //
  // Declining the restore is safe: WizardClient seeds wizardSessionId from
  // `newWizardSessionId()` on mount, so the CSV wizard simply keeps its own
  // fresh token — which is what a distinct submission should carry anyway.
  // Phase 164.2.1 / SESSIONID-FENCE — the restore is ALSO gated on the key.
  //
  // WHY, stated as the reason rather than the rule: the same shared storage key
  // that lets an abandoned API draft meet the CSV wizard also lets it meet the
  // API wizard opened over a DIFFERENT key — an owner clicks "Finish setup →"
  // on key B while an abandoned draft over key A is still in localStorage.
  // Restoring on `source` alone handed key B's submission key A's idempotency
  // token, so `create-with-key` took 23505 on the index below. Worse than a
  // one-off: the stored token is STABLE, so pressing Continue again re-sends the
  // same id and the refusal can never be cleared by the user. That is what makes
  // the collision a permanent dead end rather than a retryable error.
  //
  // ⚠️ THIS IS THE SECOND TRIGGER the paragraph above anticipated ("if a second
  // one is ever found, the DB still holds"). It is trigger removal on exactly
  // those terms: the guarantee is still the partial unique index
  // `strategies_user_wizard_session_source_uniq` (migration 20260728120000), and
  // nothing here may be read as permission to narrow it.
  //
  // The absent-key case INVERTS the `?? "api"` idiom directly above, and the
  // inversion is load-bearing rather than an inconsistency: `?? "api"` defaults
  // an absent field to the COMMON case, which is safe there because a legacy
  // payload really was written by the API branch. Here the defaulting population
  // — payloads written before this phase, which carry no `apiKeyId` at all — is
  // PRECISELY the set of drafts that carry the dead end. So an absent stored key
  // meeting a present incoming key declines (`sessionKeyMatches` returns false);
  // an absent incoming key claims nothing and changes nothing (it returns true).
  //
  // Declining is safe: WizardClient seeds wizardSessionId from
  // `newWizardSessionId()` on mount, so the wizard keeps the draft, the resume
  // banner and the user's work — only the idempotency token is fresh, which is
  // what a submission over a different key should carry anyway. The cost is one
  // lost token for drafts saved before this shipped, accepted on the record
  // (CONTEXT.md D-02).
  //
  // Phase 213 / KEYFLOW decision (a), 2026-11-14 — SUPERSEDES D-01 and D-02 FOR
  // THE UNKNOWN CASE ONLY. On the API branch an incoming `null` means "could not
  // determine the key" (the manager wizard mounted with neither draft nor
  // preselect, or a legacy three-argument caller), and answering it with the
  // provably-keyless verdict let a stored key-A token reach a key-B submit
  // through the create-with-key F6 session fence. So an unknown incoming key
  // meeting a STORED STRING key declines, and the wizard keeps its fresh token.
  //
  // F1 exception: when the stored draft IS the draft on screen
  // (`initialDraftId === loaded.strategyId`) the draft and its token belong
  // together — a resumed composite draft arrives with no incoming key and must
  // not fork. The CSV branch is excluded by `source === "api"`: its `null` is a
  // LITERAL "provably keyless", which stays load-bearing. No new parameter.
  const sameDraftOnScreen = initialDraftId !== null && loaded.strategyId === initialDraftId;
  const unknownMeetsStoredKey =
    source === "api" &&
    incomingApiKeyId === null &&
    typeof loaded.apiKeyId === "string" &&
    !sameDraftOnScreen;

  // Phase 315: a pointer to ANOTHER draft never lends its token. /strategies links
  // to every draft, so a person can leave draft B and open draft A. Two multi-key
  // drafts both have a null key, so nothing above told them apart: A took B's
  // token, and the next key added on A's screen was filed under B, whose own keys
  // were then replaced (`add_wizard_composite_key` finds the draft by the token).
  // The same holds with NO draft on screen and no key named: the page asked for a draft
  // it could not open, and "start again" must not mean "replace the keys of draft B".
  const pointsAtAnotherDraft =
    source === "api" &&
    Boolean(loaded.strategyId) &&
    !sameDraftOnScreen &&
    (initialDraftId !== null || incomingApiKeyId === null);

  // ANDed into the SAME `if` on purpose: `failedCsvSubmitSig` is emitted inside
  // it, and the burn must decline together with the id it retired.
  if (
    loaded.wizardSessionId &&
    (loaded.source ?? "api") === source &&
    sessionKeyMatches(loaded.apiKeyId, incomingApiKeyId) &&
    !unknownMeetsStoredKey &&
    !pointsAtAnotherDraft
  ) {
    out.wizardSessionId = loaded.wizardSessionId;

    // RT-3 — the burn rides with the session id it retired, never on its own.
    // CSV-only: `csvSubmissionFingerprint` is a fingerprint of a CSV
    // submission, and the API branch has no such content.
    if (source === "csv" && loaded.failedCsvSubmitSig) {
      out.failedCsvSubmitSig = loaded.failedCsvSubmitSig;
    }
  }

  // strategyName is CSV-branch only.
  if (loaded.source === "csv" && loaded.strategyName) {
    out.strategyName = loaded.strategyName;
  }

  if (source === "csv") {
    // CSV branch: only restore csv_upload from LS. csv_preview and
    // csv_submit both render conditional on `csvFmt && csvPreview` in
    // WizardClient, and those values are NOT persisted to LS (the
    // parsed dataset can be megabytes — too large for localStorage).
    // Restoring step=csv_preview from LS without the dependent state
    // would leave the user staring at an empty preview body with no
    // recovery path (the bug pinned by the regression test below).
    // Falling through with no override means the SSR-default
    // (csv_upload) stays in place, so the user re-selects the file
    // while their typed strategyName + wizardSessionId carry over.
    if (loaded.source === "csv" && loaded.step === "csv_upload") {
      out.step = loaded.step;
    }
  } else if (initialDraftId && loaded.strategyId === initialDraftId) {
    // API branch: only restore the LS step when the pointer matches the
    // server-side draft. Mismatch ⇒ leave the SSR default ("sync_preview")
    // and surface the resume banner instead.
    //
    // Steps "metadata" and "submit" depend on React-only state
    // (syncSnapshot, metadataDraft) that is NOT persisted to localStorage
    // — the parsed analytics + sample symbols are too large and the
    // metadata draft is held in client form state until finalize. Restoring
    // either step from LS would render an empty content region (the
    // conditional in WizardClient.tsx requires the dependent state). Same
    // safety pattern as the CSV branch's csv_upload-only restore above.
    // Fall through to the SSR default "sync_preview", which re-runs the
    // poll and rebuilds syncSnapshot from the server-side draft.
    if (loaded.step === "connect_key" || loaded.step === "sync_preview") {
      out.step = loaded.step;
    }
  }

  if (initialDraftId && loaded.strategyId !== initialDraftId) {
    out.showResumeBanner = true;
  }

  return out;
}

/** Clear the wizard state (called on submit, delete draft, or explicit start fresh). */
export function clearWizardState(): void {
  if (!hasLocalStorage()) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Non-fatal.
  }
}

/**
 * Human-readable "N hours ago" string for the Resume banner. Returns
 * an empty string when the timestamp is invalid.
 */
export function formatSavedAt(savedAtMs: number): string {
  if (!Number.isFinite(savedAtMs)) return "";
  const diffMs = Date.now() - savedAtMs;
  if (diffMs < 0) return "just now";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/**
 * Generate a new wizard_session_id. Uses `crypto.randomUUID()` when
 * available (all modern browsers + Node 19+), falls back to a
 * timestamp-derived UUID-ish string otherwise. The value is opaque
 * to downstream consumers — it is only used for PostHog funnel
 * correlation and client-side tab-isolation debugging.
 */
export function newWizardSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // M-0590: emit a canonical UUID-v4-shaped string (8-4-4-4-12 hex) so the
  // value passes the server-side UUID_RE in /api/strategies/create-with-key.
  // The prior `${ts}-${rnd}` fallback had a single dash and 400'd. This is a
  // telemetry-correlation id, not a security token — Math.random entropy is
  // adequate; the only contract that matters is the regex shape.
  const hex = (count: number) =>
    Array.from({ length: count }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join("");
  // Version nibble = 4; variant nibble ∈ {8,9,a,b}.
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16);
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

/**
 * CR-01 (140.4-REVIEW) — a content fingerprint of a CSV submission.
 *
 * The double-submit fence keys idempotency on `wizard_session_id`, which
 * identifies a SESSION, not a SUBMISSION: it survives a failed submit
 * (`clearWizardState` fires only on success / delete-draft / start-fresh). So a
 * user can follow `CSV_SUBMIT_FAILED`'s instruction, step back, change the name
 * or upload a DIFFERENT file, and resubmit under the SAME id — and the server's
 * 23505 arm would resolve that different submission onto the first strategy,
 * merging the two return series under the first name.
 *
 * The durable fix is to make a CHANGED submission a NEW submission by
 * construction: mint a fresh session id whenever this signature changes after a
 * failed submit. The signature is over the two fields the CSV wizard both holds
 * and submits — the strategy name and the daily-return series — so it is
 * insensitive to array identity (a re-upload of the SAME file yields an
 * equal-but-new-reference array, which must NOT count as a change) and
 * sensitive to any real edit of either.
 *
 * ⭐ RANK-08 (Phase 159-07, decision D-05) — CLASSIFICATION IS PART OF THE
 * SUBMISSION. This docblock previously claimed "`date` and `daily_return` are
 * the only fields that reach `csv-finalize`, so they are the only fields
 * fingerprinted". That premise was FALSE: `CsvSubmitStep` also posts
 * `metadata.category_id` and `metadata.asset_class`
 * (`steps/CsvSubmitStep.tsx:442,459`), and those are precisely what the 146.2
 * classification-conflict 409 refuses on. A fingerprint blind to them made that
 * 409's own remedy — "change the classification and resubmit" — unreachable:
 * the fence read NO material change, never retired the burn, and the user
 * replayed the spent session id into the same refusal forever. Classification
 * therefore joins the signature as two further NUL-separated fields.
 *
 * A `null` classification serialises to an explicit SOH sentinel — a control
 * character no category UUID or asset-class picker value can contain — so "not
 * yet chosen" is a stable, distinguishable state rather than colliding with the
 * empty string or with the literal text "null".
 *
 * Widening only ever makes a pre-change persisted burn DIFFER from a
 * post-change fingerprint, so stuck sessions re-mint — the SAFE direction. The
 * server-side series-equality refusal (`csv-finalize/route.ts:820-863`) remains
 * the operative fence.
 */
const CLASSIFICATION_ABSENT = "\u0001";

export function csvSubmissionSignature(
  strategyName: string,
  series: readonly { date: string; daily_return: number }[] | undefined,
  categoryId: string | null,
  assetClass: string | null,
): string {
  const rows = (series ?? []).map((r) => `${r.date}=${r.daily_return}`).join("|");
  // NUL separates the four fields so no field boundary is ambiguous.
  // RT-3: callers compare `csvSubmissionFingerprint` (below), not this string.
  return [
    strategyName,
    rows,
    categoryId ?? CLASSIFICATION_ABSENT,
    assetClass ?? CLASSIFICATION_ABSENT,
  ].join("\u0000");
}

/**
 * RT-3 (v1.19 red team, Phase 146.1-07) — a BOUNDED fingerprint of
 * `csvSubmissionSignature`, and the value the burn fence actually compares.
 *
 * ⚠️ WHY NOT THE RAW SIGNATURE. `csvSubmissionSignature` serialises the entire
 * daily-return series. This module's own contract says that series is NOT
 * persisted because "the parsed dataset can be megabytes — too large for
 * localStorage" (`WizardClient.tsx:334-337`), and the burn now rides in the
 * signed envelope that every wizard save rewrites. Persisting the raw
 * signature would put a hundreds-of-kilobytes string through an HMAC sign on
 * every debounced keystroke and would eventually hit the storage quota — at
 * which point `saveWizardState`'s catch swallows the write and the wizard
 * silently stops persisting its resume pointer at all. The fingerprint keeps
 * the field at ~22 chars.
 *
 * BOTH sides of the comparison are fingerprinted, so in-session behaviour is
 * unchanged except for collisions. The digest is a 64-bit two-lane FNV-1a-style
 * hash PREFIXED WITH THE EXACT SIGNATURE LENGTH — not cryptographic, and it
 * does not need to be: an attacker who can choose colliding inputs still meets
 * the SERVER-side equality refusal (`csv-finalize/route.ts:820-863`), which is
 * the operative fence. What this must resist is an ACCIDENTAL collision
 * between two edits a user actually made, and 64 bits plus an exact length
 * match is far past that.
 *
 * A collision fails in the SAFE direction for this fence's purpose: a changed
 * submission would not re-mint, and the server arm refuses it rather than
 * merging it.
 */
export function csvSubmissionFingerprint(
  strategyName: string,
  series: readonly { date: string; daily_return: number }[] | undefined,
  categoryId: string | null,
  assetClass: string | null,
): string {
  // RANK-08: classification is passed THROUGH to the signature; the FNV-1a
  // mechanism and the exact-length prefix below are untouched. This digest is
  // non-cryptographic BY DESIGN (see above) and the widening does not change
  // that — it only enlarges what the digest is taken over.
  const raw = csvSubmissionSignature(
    strategyName,
    series,
    categoryId,
    assetClass,
  );
  let h1 = 0x811c9dc5;
  let h2 = 0xc2b2ae35;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return `${raw.length.toString(36)}.${h1.toString(16).padStart(8, "0")}${h2
    .toString(16)
    .padStart(8, "0")}`;
}
