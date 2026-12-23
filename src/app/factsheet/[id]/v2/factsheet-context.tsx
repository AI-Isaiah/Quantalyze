"use client";

import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import {
  useCrossTabStorage,
  type DecodeResult,
  type StorageCodec,
} from "@/lib/storage/cross-tab";
import { stripPoisonKeys } from "@/lib/storage/codecs";
// Type-only: basis-context.tsx imports useXRange from this file, so a runtime import back
// would be a cycle.
import type { Basis } from "./basis-context";
import { basisAxisDates, resolveStoredRange, type StoredRange } from "./range-dates";

type ComparatorKey = FactsheetPayload["activeComparator"];

/**
 * Split context architecture — four narrow contexts instead of one bloated
 * provider. Consumers subscribe only to the slice they actually read, so
 * pan/zoom (high churn) doesn't re-render metrics tables or signature
 * panels (which only care about comparator + payload).
 *
 *   - PayloadContext: static; never changes after mount.
 *   - XRangeContext: high churn (every pan/zoom frame).
 *   - ComparatorContext: medium churn (picker swap).
 *   - TogglesContext: low churn (display preferences).
 *
 * Persistence: the comparator + the display toggles round-trip through the URL
 * query string and localStorage so refresh and link-sharing preserve them. The
 * visible range (xRange) is session-local and never persisted (Phase 193 D-02):
 * every visit opens the full history, and a range an older build saved is
 * deleted once on load.
 */

interface XRangeContextValue {
  xRange: readonly [number, number];
  setXRange: (next: readonly [number, number]) => void;
  resetXRange: () => void;
  /**
   * Phase 239 (CACHE-02): select the last `months` calendar months ending on the latest day.
   * Held as a preset, so it rolls when a newer day arrives; a later setXRange or resetXRange
   * replaces it.
   */
  setPresetRange: (months: number) => void;
}

interface ComparatorContextValue {
  comparator: ComparatorKey;
  setComparator: (next: ComparatorKey) => void;
}

interface TogglesContextValue {
  colorblind: boolean;
  setColorblind: (next: boolean) => void;
  regimes: boolean;
  setRegimes: (next: boolean) => void;
}

/**
 * RegimesContext is split out from TogglesContext because regimes drives
 * chart compute (overlay bands) while colorblind only affects CSS vars
 * on the shell. Charts that subscribe to RegimesContext alone don't
 * re-render on colorblind toggles, which is the whole point of the split.
 */
interface RegimesContextValue {
  regimes: boolean;
}

/**
 * DisplayContext = colorblind (the flag that flows into the shell's
 * CSS-variable injection). Peeled out so FactsheetShell can subscribe
 * without re-rendering on regimes flips or every xRange pan frame.
 */
interface DisplayContextValue {
  colorblind: boolean;
}

/**
 * Phase 239 (CACHE-02): what the provider holds for the range. The range itself is
 * DATES (`stored`); `useXRange` resolves it to indices on the ACTIVE basis axis on
 * every render, so the days the user picked survive the series growing at either end.
 */
interface XRangeStoreValue {
  stored: StoredRange | null;
  setStored: (next: StoredRange) => void;
  resetXRange: () => void;
  payload: FactsheetPayload;
}

const PayloadContext = createContext<FactsheetPayload | null>(null);
const XRangeContext = createContext<XRangeStoreValue | null>(null);
const ComparatorContext = createContext<ComparatorContextValue | null>(null);
const TogglesContext = createContext<TogglesContextValue | null>(null);
const RegimesContext = createContext<RegimesContextValue | null>(null);
const DisplayContext = createContext<DisplayContextValue | null>(null);

/**
 * Phase 239 (CACHE-02): the active basis, published by `BasisProvider` (which sits BELOW
 * this provider, so the provider itself cannot see it). `useXRange` reads it to resolve
 * the stored range on the axis the consumer actually indexes. Null (no BasisProvider
 * above the consumer) means cash.
 */
export const ActiveBasisContext = createContext<Basis | null>(null);

const MIN_VISIBLE_SAMPLES = 5;

/**
 * The persisted factsheet view-state shape. Both the URL query string and the
 * localStorage blob carry these fields:
 *   range  — LEGACY, decode-only (Phase 193 D-02): `"${startIdx}-${endIdx}"`, what
 *            older builds wrote. Nothing writes it any more
 *            ({@link factsheetViewStateCodec}.encode drops it); it stays in the
 *            type so hydration can detect a stored range and delete it.
 *   cmp    — the active comparator key ("btc" | "spx" | "none")
 *   cb     — colorblind toggle: the string "1" when on (or `true` from a URL
 *            param's bare presence), absent when off
 *   reg    — regimes overlay toggle: same "1"/`true`/absent domain as `cb`
 */
type PersistedState = {
  range?: string;
  cmp?: ComparatorKey;
  cb?: string | true;
  reg?: string | true;
};

const COMPARATOR_VALUES: ReadonlySet<ComparatorKey> = new Set([
  "btc",
  "spx",
  "none",
]);

/**
 * Per-field coercion of an already-poison-stripped plain record into a
 * `PersistedState`. Each field independently drops to "absent" (undefined)
 * when the persisted value is missing or outside its domain, so a single
 * drifted field (a rolled-back comparator key, a hand-edited blob) folds away
 * while every valid field survives. Unknown extra keys are dropped (the
 * projection only reads the four known fields; a `dark` an older build saved
 * is therefore dropped, Phase 195 D-06). `range` is still read, only so
 * hydration can detect a legacy stored range and delete it (D-02); it is never
 * applied.
 *
 * `cb`/`reg` are stored as the literal string "1" (the write effect
 * below only ever writes "1"); we keep `=== true` too so a URL param's bare
 * presence (`?cb`) read back from a prior URL-only session still coerces. Any
 * other value folds to undefined (off).
 */
function parsePersistedFields(r: Record<string, unknown>): PersistedState {
  const out: PersistedState = {};
  if (typeof r.range === "string") out.range = r.range;
  if (typeof r.cmp === "string" && (COMPARATOR_VALUES as ReadonlySet<string>).has(r.cmp)) {
    out.cmp = r.cmp as ComparatorKey;
  }
  if (r.cb === "1" || r.cb === true) out.cb = r.cb;
  if (r.reg === "1" || r.reg === true) out.reg = r.reg;
  return out;
}

/**
 * B7 — UNVERSIONED cross-tab storage codec for the `factsheet-v2:${strategyId}`
 * blob. The cross-tab primitive owns the localStorage mechanics; this codec
 * owns parse + per-field validate + serialize. The persisted shape is the bare
 * `JSON.stringify(state)` the pre-B7 hand-rolled persist effect wrote (no
 * version envelope), so {@link factsheetViewStateCodec.encode} is a plain
 * `JSON.stringify` — a round-trip is byte-identical and existing users' saved
 * factsheet views load unchanged (the byte-compat gate; adding a version field
 * would reset every stored view exactly once). Mirrors `tweakStateCodec`.
 *
 * MUST be pure / side-effect free (the StorageCodec contract): decode runs on
 * every cross-tab StorageEvent and during render under "lazy" hydration. Decode
 * salvages field-by-field rather than resetting the whole blob on one drifted
 * field; a hard failure (non-JSON ⇒ "parse_failed", or a non-object top level
 * ⇒ "not_object") returns the empty default with a "reset" outcome so the
 * primitive emits its fail-loud console + Sentry breadcrumb.
 */
const EMPTY_PERSISTED: PersistedState = {};

export const factsheetViewStateCodec: StorageCodec<PersistedState> = {
  decode(raw: string | null): DecodeResult<PersistedState> {
    if (raw == null) return { value: EMPTY_PERSISTED, outcome: "ok", reason: null };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { value: EMPTY_PERSISTED, outcome: "reset", reason: "parse_failed" };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { value: EMPTY_PERSISTED, outcome: "reset", reason: "not_object" };
    }
    // Strip prototype-poison own keys before reading r.range / r.cmp so a
    // hand-edited `{"__proto__":{...}}` blob cannot surface a value through the
    // prototype chain.
    const r = stripPoisonKeys(parsed) as Record<string, unknown>;
    return { value: parsePersistedFields(r), outcome: "ok", reason: null };
  },
  encode(value: PersistedState): string {
    // Byte-compatible with the pre-B7 `JSON.stringify(state)` write for every
    // RANGE-FREE blob — no version envelope, so a round-trip is byte-identical
    // and existing blobs survive. The legacy `range` is decoded only so
    // hydration can delete it (D-02); it is dropped here so no write, from any
    // caller, can carry a range again.
    const { range: _legacyRange, ...rest } = value;
    return JSON.stringify(rest);
  },
};

export function FactsheetProvider({
  payload,
  children,
  persist = true,
}: {
  payload: FactsheetPayload;
  children: ReactNode;
  /**
   * Additive opt-out (default `true`) that gates BOTH the view-state WRITE
   * effects (the URL `history.replaceState` half AND the `setStoredView`
   * localStorage half) AND the hydration READ effect. The factsheet never
   * passes it, so its link-sharing round-trip is byte-identical. The composer
   * mount (Phase 38) passes `persist={false}` so a scenario mount never rewrites
   * the allocator's dashboard URL nor writes a `factsheet-v2:` blob. Phase 193
   * (D-02): it also never PURGES a legacy range; that one-shot delete lives
   * behind this same gate. The READ effect is ALSO gated (RT2 review fix): the
   * scenario chart shares the `/allocations` URL with the Overview factsheet,
   * which DOES write `?cmp/?cb` there, so an ungated read would let
   * that sibling-tab view-state bleed into the ephemeral scenario chart. The
   * hooks still fire unconditionally (Rules of Hooks); the gate is an early
   * no-op INSIDE each effect body, after `hydrated.current` is latched.
   */
  persist?: boolean;
}) {
  // Phase 315: the comparator the USER picked, null while it is the payload's own. A
  // composer chart mounts before BTC's closes land, so a key seeded once stayed "none"
  // and the BTC overlay never drew (the same failure as the opening range below).
  const [userComparator, setUserComparator] = useState<ComparatorKey | null>(null);
  const comparator = userComparator ?? payload.activeComparator;
  const setComparator = useCallback(
    (next: ComparatorKey) => setUserComparator(next === payload.activeComparator ? null : next),
    [payload.activeComparator],
  );
  // Phase 201.1 (D-07): the range the USER set (a pan, zoom, brush drag or the period
  // control), null until they set one. `useXRange` derives the visible range: the user's
  // range when set, the CURRENT full range otherwise. Seeding `useState(fullRange)` once froze the
  // opening range at the first render's axis, so a composer chart mounted before its
  // lazy returns landed (axis of 1 point, `[0, 0]`) kept that one-day range after the
  // series grew, and read as `Selected range: <d> - <d>` with dashes in the KPI strip.
  // Phase 239 (CACHE-02): it holds DATES, resolved to indices on the active basis axis on
  // every render (`useXRange`), so a range the user set keeps its exact days when the
  // series grows at the front or at the back.
  const [userRange, setUserRange] = useState<StoredRange | null>(null);
  const [colorblind, setColorblind] = useState(false);
  const [regimes, setRegimes] = useState(false);

  // resetXRange is low-volume (one click), so the eager update is preferable
  // — wrapping it in startTransition risks interleaving with the URL-writer
  // debounce when a user pans then immediately resets.
  // Clearing the user's range hands `xRange` back to the full range of the active axis.
  const resetXRange = useCallback(() => setUserRange(null), []);

  // B7 — the localStorage half of view-state persistence now routes through the
  // cross-tab primitive + `factsheetViewStateCodec` (SSR-safe deferred
  // hydration, the dirtyRef observe-without-rewrite guard, fail-loud console +
  // Sentry on a corrupt/failed read or write, and sign-out-purge coverage via
  // the registered `factsheet-v2:` prefix). The URL query-string half stays a
  // `history.replaceState` write below — the primitive only owns localStorage.
  // The 250ms debounce that preserved the pre-B7 write cadence lives on the
  // OUTER write effect (it has to, because it also debounces the URL
  // replaceState); the primitive itself writes synchronously (debounceMs:0) when
  // that already-debounced effect fires `setStoredView`, so the total
  // localStorage cadence stays ~250ms rather than stacking two debounces.
  //
  // crossTab:false — unlike the discovery/scenario/tweaks consumers, factsheet
  // view-state is ALSO mirrored in the URL query string (the co-source-of-truth
  // for link-sharing), and hydration is intentionally one-shot: the read effect
  // below latches on `hydrated.current` and reconciles URL-wins-over-storage
  // exactly once. Live-adopting a cross-tab StorageEvent into the already-mounted
  // view would have to re-reconcile against the URL and the five split view
  // states without clobbering an in-progress pan — complexity with no real payoff
  // for two tabs of the same factsheet. So this consumer takes the primitive's
  // hardened persist + fail-loud + SSR-safe load and opts OUT of the live
  // listener (rather than wiring an inert one whose events nothing consumes).
  //
  // The key stays `factsheet-v2:${strategyId}` with the UNVERSIONED
  // `JSON.stringify(state)` shape so existing stored views survive byte-for-byte.
  const { value: storedView, setValue: setStoredView, removeStored, isHydrated: storageHydrated } =
    useCrossTabStorage<PersistedState>({
      key: `factsheet-v2:${payload.strategyId}`,
      initial: EMPTY_PERSISTED,
      codec: factsheetViewStateCodec,
      debounceMs: 0,
      crossTab: false,
      hydration: "deferred",
      sentryArea: "factsheet.view",
    });

  // URL + localStorage hydration — read once after the primitive's deferred
  // load completes (client-only so SSR stays deterministic). URL params win
  // over the stored blob (link-sharing precedence), matching the pre-B7 `get`.
  const hydrated = useRef(false);
  // SSR-safe URL/storage hydration. setState in this effect is the standard
  // hydration pattern — we can't read window/storage state during render, and
  // we must wait for the primitive's deferred load (storageHydrated) so
  // `storedView` carries the persisted blob rather than the empty initial.
  useEffect(() => {
    if (typeof window === "undefined" || hydrated.current || !storageHydrated) return;
    hydrated.current = true;
    // RT2 review fix — when persistence is OFF (the composer's ephemeral
    // scenario chart), do NOT hydrate from the shared URL/localStorage. This
    // chart lives on the /allocations route alongside the Overview factsheet,
    // which DOES write ?cmp/?cb to that SAME URL; adopting them would
    // bleed the sibling tab's view-state (colorblind, comparator) into the
    // scenario chart. An ephemeral chart starts from its
    // own defaults — there is nothing legitimate for it to hydrate.
    if (!persist) return;
    const params = new URLSearchParams(window.location.search);
    // Phase 193 (QUIETVIEW, D-02): the view range is session-local, so a `range`
    // from the URL or from the stored blob is NEVER applied (every visit opens the
    // full history, from the first painted frame). A range an older build saved is
    // DELETED here, once: dropping the field from the codec alone would not purge
    // it, because a blob that is never re-written keeps its old bytes forever. The
    // purge goes through the storage primitive, never raw `localStorage` (B25).
    // `cmp`/`cb`/`reg` are untouched (UI-SPEC A-5). Nothing is written when
    // there is no legacy range, so an empty visitor causes no storage write.
    if (params.has("range")) {
      params.delete("range");
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
      );
    }
    if (storedView.range !== undefined) {
      const { range: _legacyRange, ...rest } = storedView;
      if (Object.keys(rest).length === 0) removeStored(EMPTY_PERSISTED);
      else setStoredView(rest);
    }
    const get = (k: Exclude<keyof PersistedState, "range">) =>
      params.get(k) ?? storedView[k];

    const cmpRaw = get("cmp");
    // Phase 164.6.6.2 (D-10, UI-SPEC A7, T-164.6.6.2-20): a strategy whose returns are
    // in a native unit has no BTC comparator, so a `cmp=btc` from the URL or the stored
    // view reads as absent and the server default ("none") stands.
    if (
      (cmpRaw === "btc" && !payload.returnsUnit) ||
      cmpRaw === "spx" ||
      cmpRaw === "none"
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setComparator(cmpRaw);
    }
    const cbRaw = get("cb");
    if (cbRaw === "1" || cbRaw === true) setColorblind(true);
    const regRaw = get("reg");
    if (regRaw === "1" || regRaw === true) setRegimes(true);
    // Display defaults to "everything off". Dark mode was removed (Phase 195, D-06):
    // a `dark` param or stored value is never read.
  }, [payload.strategyId, payload.dates.length, payload.returnsUnit, storageHydrated, storedView, setStoredView, removeStored, setComparator, persist]);

  // Debounced write-back — only fires after hydration so we don't blow away
  // URL/stored state before we've read it. The URL half is a synchronous
  // `replaceState` here; the localStorage half is delegated to the primitive's
  // own debounced persist via `setStoredView`.
  const writeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    // `!persist` gates BOTH write halves (URL replaceState + setStoredView): the
    // hook still registers (Rules of Hooks) but performs no write, so a composer
    // mount (persist={false}) never touches the dashboard URL or localStorage.
    if (typeof window === "undefined" || !hydrated.current || !persist) return;
    if (writeTimer.current) clearTimeout(writeTimer.current);
    writeTimer.current = setTimeout(() => {
      const state: PersistedState = {
        cmp: comparator,
        cb: colorblind ? "1" : undefined,
        reg: regimes ? "1" : undefined,
      };
      const params = new URLSearchParams(window.location.search);
      if (state.cmp && state.cmp !== payload.activeComparator) params.set("cmp", state.cmp);
      else params.delete("cmp");
      if (state.cb) params.set("cb", "1"); else params.delete("cb");
      if (state.reg) params.set("reg", "1"); else params.delete("reg");
      const qs = params.toString();
      const next = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
      window.history.replaceState(null, "", next);
      // localStorage persist routes through the primitive (its own debounce +
      // cross-tab flush). Byte-compat: encode is a bare JSON.stringify(state).
      setStoredView(state);
    }, 250);
    return () => {
      if (writeTimer.current) clearTimeout(writeTimer.current);
    };
  }, [comparator, colorblind, regimes, payload.strategyId, payload.dates.length, payload.activeComparator, setStoredView, persist]);

  // Identity-stable value objects so each context only re-emits when its
  // own slice changes. The lower-churn contexts can stay shallow-equal
  // across high-churn xRange updates.
  const xRangeValue = useMemo<XRangeStoreValue>(
    () => ({ stored: userRange, setStored: setUserRange, resetXRange, payload }),
    [userRange, resetXRange, payload],
  );
  const comparatorValue = useMemo<ComparatorContextValue>(
    () => ({ comparator, setComparator }),
    [comparator, setComparator],
  );
  const togglesValue = useMemo<TogglesContextValue>(
    () => ({ colorblind, setColorblind, regimes, setRegimes }),
    [colorblind, regimes],
  );
  const regimesValue = useMemo<RegimesContextValue>(() => ({ regimes }), [regimes]);
  const displayValue = useMemo<DisplayContextValue>(() => ({ colorblind }), [colorblind]);

  return (
    <PayloadContext.Provider value={payload}>
      <TogglesContext.Provider value={togglesValue}>
        <DisplayContext.Provider value={displayValue}>
          <RegimesContext.Provider value={regimesValue}>
            <ComparatorContext.Provider value={comparatorValue}>
              <XRangeContext.Provider value={xRangeValue}>
                {children}
              </XRangeContext.Provider>
            </ComparatorContext.Provider>
          </RegimesContext.Provider>
        </DisplayContext.Provider>
      </TogglesContext.Provider>
    </PayloadContext.Provider>
  );
}

/** Subscribe to the immutable payload only. Free re-render on any other change. */
export function usePayload(): FactsheetPayload {
  const v = useContext(PayloadContext);
  if (!v) throw new Error("usePayload must be used inside <FactsheetProvider>");
  return v;
}

/** Subscribe to xRange + setters. Re-renders on every pan/zoom — use sparingly. */
export function useXRange(): XRangeContextValue {
  const v = useContext(XRangeContext);
  if (!v) throw new Error("useXRange must be used inside <FactsheetProvider>");
  const { stored, setStored, resetXRange, payload } = v;
  const basis = useContext(ActiveBasisContext) ?? "cash_settlement";
  // Phase 239 (CACHE-02): the axis the consumer indexes is the ACTIVE basis view's dates
  // (a mark_to_market or smoothed_mtm bundle can be longer than cash and dated
  // differently), so the stored dates resolve on that axis, not on cash.
  const axis = useMemo(() => basisAxisDates(payload, basis), [payload, basis]);
  // The fallback (no range set, an off-axis or inverted range) is the full range of THAT
  // axis: a cash-sized one would drop the recent days of a longer MTM or smoothed axis while
  // reading as full history. Under cash the axis is `payload.dates`, so the value is unchanged.
  const axisFullRange = useMemo<readonly [number, number]>(
    () => [0, Math.max(0, axis.length - 1)],
    [axis.length],
  );
  const xRange = useMemo(
    () => resolveStoredRange(stored, axis, axisFullRange),
    [stored, axis, axisFullRange],
  );

  // setXRange fires 60+ times/sec during pan/zoom. Wrapping the write in a
  // transition lets React interrupt expensive chart-stack reconciliations
  // when a newer pan frame arrives — keeps dragging smooth on long pages.
  // Phase 103 (MTM-follow, F2.3) + Phase 133 (SMTM-01): the upper clamp sizes to the
  // LONGER of the cash axis, any present mark_to_market bundle, AND any present
  // smoothed_mtm bundle (each an additive `?? 0` max() term). This provider sits ABOVE
  // BasisProvider so it cannot read the active basis, but it does not need to: a
  // cash consumer (MasterBrush/TimeSeriesChart) reads the cash `view.dates` and so
  // never emits an index beyond `payload.dates.length - 1`, making the widened
  // bound a NO-OP under cash (SC-4 byte-identity — the clamp is never exercised by
  // a cash-space index). Only under an MTM axis LONGER than cash does a brush drag
  // emit indices in `(cashLen-1, mtmLen-1]`; without this widening the old
  // cash-sized clamp clipped them, leaving the recent MTM days PERMANENTLY
  // unreachable (the reported harm).
  // Phase 239 (CACHE-02): after the clamp, the two indices are turned into the DATES of
  // the active axis and those are stored. Its identity follows the axis, so a consumer
  // that re-fires on a new setXRange (MasterBrush.basis's driver) writes on the new axis.
  const setXRange = useCallback(
    (next: readonly [number, number]) => {
      const maxIdx =
        Math.max(
          payload.dates.length,
          payload.seriesByBasis?.mark_to_market?.dates.length ?? 0,
          // Phase 133 (SMTM-01): a THIRD max() term over the smoothed bundle axis. On
          // the flagship options case (MTM bundle absent/gated, smoothed serving the
          // charts) a smoothed axis LONGER than cash would otherwise have its recent
          // days permanently brush-unreachable — the exact harm the F2.3 comment above
          // documents for MTM. Strictly additive: max over an extra `?? 0` term is a
          // NO-OP for every cash/MTM payload (byte-identity).
          payload.seriesByBasis?.smoothed_mtm?.dates.length ?? 0,
        ) - 1;
      let [s, e] = next;
      if (s < 0) s = 0;
      if (e > maxIdx) e = maxIdx;
      if (e - s < MIN_VISIBLE_SAMPLES - 1) e = Math.min(maxIdx, s + MIN_VISIBLE_SAMPLES - 1);
      if (e - s < MIN_VISIBLE_SAMPLES - 1) s = Math.max(0, e - MIN_VISIBLE_SAMPLES + 1);
      if (axis.length === 0) return;
      const last = axis.length - 1;
      const range: StoredRange = { kind: "manual", start: axis[Math.min(s, last)], end: axis[Math.min(e, last)] };
      startTransition(() => setStored(range));
    },
    [
      payload.dates.length,
      payload.seriesByBasis?.mark_to_market?.dates.length,
      // React Compiler infers the smoothed dep at the `.dates` array level (not
      // `.dates.length`); match its inference so manual memoization is preserved.
      payload.seriesByBasis?.smoothed_mtm?.dates,
      axis,
      setStored,
    ],
  );

  // Phase 239 (CACHE-02): one click, low volume, so the write is eager like resetXRange.
  const setPresetRange = useCallback((months: number) => setStored({ kind: "preset", months }), [setStored]);

  return useMemo<XRangeContextValue>(
    () => ({ xRange, setXRange, resetXRange, setPresetRange }),
    [xRange, setXRange, resetXRange, setPresetRange],
  );
}

/** Subscribe to the comparator + setter. Re-renders on picker swap only. */
export function useComparator(): ComparatorContextValue {
  const v = useContext(ComparatorContext);
  if (!v) throw new Error("useComparator must be used inside <FactsheetProvider>");
  return v;
}

/** Subscribe to display toggles. Re-renders only on toggle change. */
export function useToggles(): TogglesContextValue {
  const v = useContext(TogglesContext);
  if (!v) throw new Error("useToggles must be used inside <FactsheetProvider>");
  return v;
}

/** Subscribe to the regimes flag only. Re-renders only when regimes flips. */
export function useRegimes(): boolean {
  const v = useContext(RegimesContext);
  if (!v) throw new Error("useRegimes must be used inside <FactsheetProvider>");
  return v.regimes;
}

/** Subscribe to colorblind (the CSS-var flag). Re-renders only on that flip. */
export function useDisplay(): DisplayContextValue {
  const v = useContext(DisplayContext);
  if (!v) throw new Error("useDisplay must be used inside <FactsheetProvider>");
  return v;
}

/** Convenience: active comparator block — only subscribes to comparator + payload. */
export function useActiveComparator() {
  const payload = usePayload();
  const { comparator } = useComparator();
  return { key: comparator, block: payload.comparators[comparator] };
}

/**
 * Compatibility shim — flat-shape view that subscribes to ALL four contexts.
 * Defeats the split's perf benefit; only acceptable for cold-path consumers.
 *
 * @deprecated Prefer `usePayload`, `useXRange`, `useComparator`, `useToggles`.
 */
export function useFactsheet() {
  const payload = usePayload();
  const xr = useXRange();
  const cmp = useComparator();
  const tog = useToggles();
  return { payload, ...xr, ...cmp, ...tog };
}
