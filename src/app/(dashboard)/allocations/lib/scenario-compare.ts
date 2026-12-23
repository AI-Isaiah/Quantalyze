/**
 * Pure TypeScript — no fetch, no side effects, no DOM/time reads.
 *
 * Plan 23-03 (PERSIST-04) — the compare engine. Extracts the composer's
 * adapter → projectionState → computeScenario chain (the composer's
 * `projectionState` memo) into a testable pure helper so a SAVED
 * draft re-resolves its return series from the live payload and runs the
 * FROZEN `computeScenario` (SCENARIO-05) — yielding the SAME `ComputedMetrics`
 * the composer would show for that draft over the same live inputs. No new
 * compute algorithm is invented here; this module only re-applies the existing
 * chain to a draft + live-input pair off the React render path.
 *
 * Honesty invariants this helper preserves (test-pinned in scenario-compare.test.ts):
 *
 *   - Leverage APPLIED sanitize-on-read (LEV-02, round-2 H-2). Post-LEV-02 the
 *     composer FOLDS `leverageByRef` into the saved `draft.leverageOverrides` at
 *     Save, so the persisted multipliers are part of what the scenario means.
 *     This compare engine builds `state.leverage` from
 *     `sanitizeLeverageMap(draft.leverageOverrides)` — EXACTLY mirroring the
 *     composer's `projectionState.leverage` — so a saved scenario's compare row
 *     shows the SAME levered metrics the composer does (never a silently 1×
 *     row: the v1.5 PERSIST-02 cross-surface-divergence class). A draft with NO
 *     leverageOverrides yields an all-1 map, byte-identical to the pre-R4 path
 *     (`computeScenario`'s `lev()` default), so every pre-LEV-02 pin holds.
 *
 *   - Degenerate → null. `computeScenario` returns null-metric `ComputedMetrics`
 *     for degenerate sets (empty active set, n < 10, NaN-poisoned curve). We let
 *     that null flow straight through — NO `?? 0` — so the render layer shows an
 *     honest em-dash, never a fabricated 0.
 *
 *   - Heterogeneous windows (v1.5 PERSIST-03). Each draft is computed at its OWN
 *     persisted `draft.window` (injected onto `projectionState`). Two drafts
 *     with DIFFERENT windows compute independently; the
 *     helper never force-aligns a shared window across drafts. A SAVED draft
 *     with NO `window` (a pre-v1.5 v2 draft, or a v3 saved before a window was
 *     chosen) defaults to the INTERSECTION of its selected spans via the shared
 *     scenario-window helpers — the same rule the composer's WINDOW-01
 *     auto-default and share-resolve apply (ship-review RT-1; 59-CONTEXT Area 3
 *     Q4: "A windowless v2 draft in a compare set → intersection default (same
 *     rule everywhere)"). The ONE structural exception is the live-book column
 *     (`opts.liveBook`): the allocator's own book is NOT a saved scenario and
 *     stays on the engine's UNION-when-absent path — the Phase-55 own-book
 *     union lock. The window is threaded as an engine COMPUTE input, never as
 *     a factsheet view-clamp.
 *
 *   - Live-book column computed through the SAME engine path over a synthetic
 *     "all live holdings, equity-weight" draft (`buildLiveBookDraft`) — NOT the
 *     thin `payload.liveBaselineMetrics` shape, which leaves cagr/sortino/
 *     volatility null and would surface 3 unintended em-dashes on a healthy book.
 *     An em-dash on a genuinely-degenerate live book is then honest, not an
 *     artifact of a thin baseline shape (RESOLVED decision, RESEARCH Q4/A4).
 */

import {
  buildDateMapCache,
  computeScenario,
  type ComputedMetrics,
  type DailyPoint,
  type ScenarioState,
  type StrategyForBuilder,
} from "@/lib/scenario";
import { blendPeriodsPerYear } from "@/lib/closed-sets";
import { coverageSpanOf, defaultWindowFor } from "@/lib/scenario-window";
import { sanitizeLeverageMap } from "@/lib/leverage";
import {
  buildAddedOnlySet,
  buildPerKeyStrategyForBuilderSet,
  mergeAddedIntoPerKeySet,
  type StrategyForBuilderId,
} from "./scenario-adapter";
import {
  SCENARIO_SCHEMA_VERSION,
  deriveMembershipFromGate,
  type ScenarioDraft,
} from "./scenario-state";

/**
 * The slice of the composer's live payload the compare engine needs. Mirrors
 * the series-space inputs the composer assembles before its per-key / added-only
 * adapter call (Phase 63 ENGINE-02 — the three legacy holdings-snapshot input
 * fields are deleted; compute is series-space only):
 *   - addedStrategyReturnsLookup — payload.strategies → daily_returns, by id
 *   - addedStrategyMetadataLookup— payload.strategies → tier/cagr/sharpe, by id
 */
export interface ScenarioCompareInputs {
  addedStrategyReturnsLookup: Record<string, DailyPoint[]>;
  addedStrategyMetadataLookup: Record<
    string,
    // Phase 84 (BLEND-01): asset_class widened in to match the 84-01 adapter Pick
    // so an added leg's class flows through to the blend basis (blendPeriodsPerYear).
    Pick<StrategyForBuilder, "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days">
  >;
  /**
   * P61-BUG-2 — the per-key channel. When a SAVED draft's persisted membership
   * selects the per-key path (`(draft.memberKeyIds ?? []).length > 0`, the
   * MEMBER-02 selector), the draft computes on PER-KEY units merged with its
   * added strategies (the same set the composer projects). Empty membership →
   * the added-only path (series-space; no holdings snapshot). Two fields come
   * verbatim from the live payload; `equityByApiKeyId` is derived by the panel
   * from the payload's holdings rows (mirroring the composer's memo).
   */
  perKeyReturnsByApiKeyId?: Record<string, DailyPoint[]>;
  eligibleApiKeyIds?: string[];
  /**
   * Phase 151 / 151 specialist SP-W2 — the ROLE-AWARE basis: the ids the
   * composer's engine actually blends (`payload.contributingApiKeyIds`, the
   * allocator-eligible keys that carry a per-key series, with the owner's
   * MANAGER-side keys subtracted). This is the set `computeMetricsForDraft`
   * intersects a saved draft's persisted membership against.
   *
   * `eligibleApiKeyIds` above stays role-BLIND and is kept for the callers that
   * still need the wider set (the ineligible-member disclosure). Intersecting
   * compute against it re-admitted manager keys the composer excludes: an
   * owner-manager whose keys ALL carried a series (so the pre-151 all-or-nothing
   * gate was true) saved a book scenario with the whole eligible set as its
   * persisted membership — post-151 the composer reopened it blending only the
   * contributing keys while the compare panel, on the SAME screen, blended the
   * manager keys too. Two projections of one portfolio.
   *
   * Optional + `?? eligibleApiKeyIds` at the use site so a narrow test payload
   * (and any caller predating the split gate) keeps its current behaviour.
   */
  contributingApiKeyIds?: string[];
  /**
   * 188 D-07 — each key's tiny-base days (api_key_id → ISO days), the same field the
   * dashboard payload carries. Passed to the per-key builder so every per-key column,
   * the live-book one and a saved draft's alike, sits a key out of those days
   * instead of reading them as 0 (T-KL1-SCOPE). Optional: absent builds today's units.
   */
  tinyBaseDaysByApiKeyId?: Record<string, string[]>;
  /**
   * 155.2 G2 — each key's exchange (api_key_id → exchange), the same map the composer
   * builds from `payload.apiKeys`. Passed to the per-key builder so every per-key column
   * derives its legs' asset class from the venue (`assetClassForExchange`): a pure-MT5
   * book annualizes risk at 252 here exactly as in the composer, and any crypto key keeps
   * 365. Optional: absent leaves each leg class-null, which the blend reads as 365.
   */
  exchangeByApiKeyId?: Record<string, string>;
  equityByApiKeyId?: Record<string, number>;
  /**
   * WR-03 — carried for PARITY with the live payload only. `computeMetricsForDraft`
   * does NOT read this field: after MEMBER-02 the per-key-vs-holdings SELECTOR is
   * the draft's persisted `memberKeyIds` (see `usePerKeySources`), never the gate.
   * The gate is consulted ONLY at the panel boundary (ScenarioComparePanel), which
   * reads `payload.perKeyDailiesGateSatisfied` to (a) DERIVE membership for an
   * underived/upgraded column via `deriveMembershipFromGate` + `setMemberKeyIds`,
   * and (b) stamp the live-book own-book column via `buildLiveBookDraft(gate, …)`
   * (WR-02). Do NOT wire compute off this flag — membership is the selector.
   */
  perKeyDailiesGateSatisfied?: boolean;
}

/**
 * Options for `computeMetricsForDraft`. Ship-review RT-1 — the live-book
 * exception is STRUCTURAL (an explicit compute input the caller declares),
 * never inferred from draft contents / name matching.
 */
export interface ComputeMetricsForDraftOptions {
  /**
   * Phase-55 own-book union lock: the live-book column is the allocator's own
   * book, NOT a saved scenario, so a windowless live-book draft must NOT get
   * the saved-scenario intersection default — it stays on the engine's
   * UNION-when-absent path. Set by ScenarioComparePanel for the
   * `buildLiveBookDraft()` column ONLY.
   */
  liveBook?: boolean;
}

/**
 * Re-resolve a saved `draft`'s series from `liveInputs` and run the frozen
 * `computeScenario`, returning the SAME `ComputedMetrics` the composer shows
 * for that draft over the same live inputs.
 *
 * The chain is the composer's verbatim (no new math). Which builder runs
 * mirrors the composer's series-space engine-set selection (P61-BUG-2):
 *   - persisted membership present → buildPerKeyStrategyForBuilderSet →
 *     mergeAddedIntoPerKeySet (per-key units + the draft's added strategies)
 *   - otherwise → buildAddedOnlySet (added strategies only; no holdings snapshot)
 * then in both cases: overlay draft toggle/weight into projectionState
 * (NO leverage) → buildDateMapCache → computeScenario.
 */
export function computeMetricsForDraft(
  draft: ScenarioDraft,
  liveInputs: ScenarioCompareInputs,
  opts: ComputeMetricsForDraftOptions = {},
): ComputedMetrics {
  return computeDraftColumn(draft, liveInputs, opts).metrics;
}

/**
 * 194.1 plan 03 (194 D-15) — the same compute as `computeMetricsForDraft`, plus the
 * blend annualization basis the engine ran it at. The compare table judges each
 * column on its own blend record, and that record's crypto flag is this basis, so it
 * is returned here rather than re-derived from asset classes downstream.
 */
export function computeDraftColumn(
  draft: ScenarioDraft,
  liveInputs: ScenarioCompareInputs,
  opts: ComputeMetricsForDraftOptions = {},
): { metrics: ComputedMetrics; periodsPerYear: number } {
  // v1.6 MEMBER-02 — the SAVED draft's PERSISTED membership drives per-key
  // selection, NOT the live gate (F5 closure). A blank-authored draft
  // (memberKeyIds=[]) computes the series-space added-only path even when the
  // live gate is satisfied, so it never inherits the live book; a book draft selects
  // the per-key engine set from its persisted members. `entryMode` is no longer
  // load-bearing for saved drafts. The `?? []` is DEFENSIVE only — the panel
  // derives membership for any UNDERIVED column (upgraded v2/v3, or a
  // round-tripped underived-v4) BEFORE this call, so this default never
  // silently flips a book column to added-only. (P61-BUG-2 per-key units +
  // added strategies still run through the same composer engine-set path.)
  const usePerKeySources = (draft.memberKeyIds ?? []).length > 0;
  let adapterOutput: {
    strategies: StrategyForBuilder[];
    state: ScenarioState;
  };
  if (usePerKeySources) {
    const all = liveInputs.perKeyReturnsByApiKeyId ?? {};
    // MEMBER-02 / MEMBER-04 compute-time drop: intersect the persisted
    // membership with the SSR-computed live-eligible set. Only persisted members
    // that are STILL eligible pass — a fabricated or since-removed member id
    // simply drops (T-62-04/-05), never pulling in a per-key series the
    // allocator is not eligible for.
    // SP-W2 — intersect against the ROLE-AWARE contributing set (what the
    // composer's engine blends), falling back to the role-blind eligible set
    // only when the caller predates the split gate. WR-07 repointed the two
    // membership DERIVATIONS (deriveMembershipFromGate / buildLiveBookDraft) but
    // not this compute-time intersection, so a pre-151 saved draft carrying the
    // whole role-blind set as its persisted membership still made compare blend
    // the owner's manager-side keys — while the composer, on the same screen,
    // excluded them.
    const eligibleIds = new Set(
      liveInputs.contributingApiKeyIds ?? liveInputs.eligibleApiKeyIds ?? [],
    );
    const eligible = new Set(
      (draft.memberKeyIds ?? []).filter((id) => eligibleIds.has(id)),
    );
    const eligibleOnly = Object.fromEntries(
      Object.entries(all).filter(([id]) => eligible.has(id)),
    );
    // 293 (D2): no key of this scenario counts today, so its added strategies alone are not it.
    const noMemberCounts = Object.keys(eligibleOnly).length === 0;
    adapterOutput = mergeAddedIntoPerKeySet(
      buildPerKeyStrategyForBuilderSet(
        eligibleOnly,
        liveInputs.equityByApiKeyId ?? {},
        // Phase 167.1.2 plan 07 (SC-5): an EMPTY label map, so every per-key
        // unit is named "Connected key", never its api_key_id. The compare
        // inputs carry no key list, and this path returns ComputedMetrics
        // only; no unit name leaves it.
        new Map(),
        // 188 D-07: the days each key was left out of, so this column reads them
        // the way the SSR live baseline and the stored book do.
        liveInputs.tinyBaseDaysByApiKeyId ?? {},
        // 155.2 G2: the venue decides each leg's risk clock, as in the composer.
        liveInputs.exchangeByApiKeyId ?? {},
      ),
      noMemberCounts ? [] : draft.addedStrategies,
      liveInputs.addedStrategyReturnsLookup as Record<
        StrategyForBuilderId,
        DailyPoint[]
      >,
      liveInputs.addedStrategyMetadataLookup as Record<
        StrategyForBuilderId,
        Pick<StrategyForBuilder, "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days">
      >,
    );
  } else {
    // Phase 63 ENGINE-02 — the legacy holdings-snapshot path is deleted. A SAVED
    // draft with EMPTY membership computes SERIES-SPACE ADDED-ONLY via the ONE
    // shared `buildAddedOnlySet` wrapper (no holdings snapshot, no inline unit
    // loop). A blank-authored draft (memberKeyIds=[]) therefore renders exactly
    // as the composer does in blank mode (ScenarioComposer.tsx:708-711) — its
    // added strategies only, never the live book's holdings. The former
    // `opts.liveBook` structural exception now degenerates: the gate=false
    // live-book column resolves to an EMPTY added-only set → computeScenario
    // null metrics → an honest em-dash column (D1-consistent; affects only
    // gate=false books, 0 real users after GUARD-01). Membership stays the
    // selector; `opts.liveBook` is still declared at the call site but no longer
    // reaches a holdings source (there is none).
    adapterOutput = buildAddedOnlySet(
      draft.addedStrategies,
      liveInputs.addedStrategyReturnsLookup as Record<
        StrategyForBuilderId,
        DailyPoint[]
      >,
      liveInputs.addedStrategyMetadataLookup as Record<
        StrategyForBuilderId,
        Pick<StrategyForBuilder, "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days">
      >,
    );
  }

  // Overlay the draft's toggle + weight state onto the adapter defaults BEFORE
  // the collapse, so computeScenario reflects exactly what the saved draft
  // encodes — the same wiring the composer does in its `projectionState` memo.
  //
  // LEV-02 (round-2 H-2) — the saved draft's persisted `leverageOverrides` ARE
  // now part of what the scenario MEANS (the composer folds them into the draft
  // at Save). If this compare engine omitted them, a saved scenario's compare
  // row would show 1× Sharpe/vol/DD while the composer shows the levered numbers
  // for the SAME scenario — the v1.5 PERSIST-02 cross-surface-divergence class.
  // Build `leverage` sanitize-on-read (D3 — a tampered persisted value is
  // clamped at use, never fails the whole-draft parse), EXACTLY mirroring the
  // composer's `projectionState.leverage`. We read draft.toggleByScopeRef /
  // draft.weightOverrides / draft.leverageOverrides — the full saved projection.
  // LOW-1 (round-3) — signal:false: the compare surface reads leverage TWICE per
  // corrupt entry per compute (here + the panel's draftHasEffectiveLeverage), and
  // re-computes on every payload change — a noisy, non-actionable duplicate of
  // the owner's rehydrate signal. Suppress here; clamp behavior is unchanged.
  const sanitizedLeverage = sanitizeLeverageMap(draft.leverageOverrides, {
    signal: false,
  });
  const selected: Record<string, boolean> = {};
  const weights: Record<string, number> = {};
  const leverage: Record<string, number> = {};
  for (const s of adapterOutput.strategies) {
    const toggle = draft.toggleByScopeRef[s.id];
    selected[s.id] =
      toggle === undefined
        ? (adapterOutput.state.selected[s.id] ?? true)
        : toggle;
    const ov = draft.weightOverrides[s.id];
    weights[s.id] =
      typeof ov === "number" && Number.isFinite(ov)
        ? ov
        : (adapterOutput.state.weights[s.id] ?? 0);
    // Mirror the composer's projectionState.leverage: an absent/non-finite
    // multiplier defaults to 1 (the engine `lev()` default). A draft with NO
    // leverageOverrides yields an all-1 map → byte-identical to the pre-LEV-02
    // path (computeScenario's lev() default), so every existing pin holds.
    const L = sanitizedLeverage[s.id];
    leverage[s.id] = typeof L === "number" && Number.isFinite(L) ? L : 1;
  }
  const projectionState: ScenarioState = {
    selected,
    weights,
    startDates: adapterOutput.state.startDates,
    leverage,
  };

  // Phase 63 ENGINE-02 — the alias collapse is retired with the holdings path.
  // Per-key ids (`api_keys.id`) and added ids (`strategies.id`) are disjoint
  // UUIDs with no symbol aliasing, so the collapse was already a passthrough
  // here; the engine set IS the identity pair
  // `{ strategies: adapterOutput.strategies, state: projectionState }`.
  const dateMapCache = buildDateMapCache(adapterOutput.strategies);

  // v1.5 PERSIST-03 — inject the engine window onto `projectionState` (the
  // canonical engineState idiom, mirroring ScenarioComposer's `engineState`
  // memo). With the collapse gone the window is spread directly onto the
  // projection state — no post-collapse re-application is needed. Precedence:
  //
  //   1. `draft.window` — the persisted window, verbatim.
  //   2. Windowless SAVED draft (ship-review RT-1) — the INTERSECTION default,
  //      derived from the post-collapse selected strategies via the ONE shared
  //      helper chain (coverageSpanOf → defaultWindowFor), the same rule the
  //      composer's WINDOW-01 auto-default and share-resolve apply (locked
  //      59-CONTEXT Area 3 Q4: "A windowless v2 draft in a compare set →
  //      intersection default (same rule everywhere)"). No spans / empty
  //      intersection → null → no window key (engine union guard, matching the
  //      composer's WINDOW-06 behavior).
  //   3. `opts.liveBook` — the live-book column stays WINDOWLESS (Phase-55
  //      own-book union lock): the allocator's own book is not a saved
  //      scenario, so no intersection default is derived for it.
  const engineWindow =
    draft.window ??
    (opts.liveBook
      ? null
      : defaultWindowFor(
          adapterOutput.strategies.flatMap((s) => {
            // Spans of SELECTED strategies only — the composer's
            // `selectedSpanById` rule (`selected === false` is skipped;
            // absent counts as selected).
            if (projectionState.selected[s.id] === false) return [];
            const span = coverageSpanOf(s.daily_returns);
            return span ? [span] : [];
          }),
        ));
  const engineState = engineWindow
    ? { ...projectionState, window: engineWindow }
    : projectionState;

  // Phase 84 (BLEND-01) — the blend annualization basis: √365 if ANY SELECTED
  // leg is crypto, else √252 (blendPeriodsPerYear). SELECTED legs only — the
  // engine's activeStrategies gate — so a toggled-off crypto leg cannot flip a
  // tradfi blend onto √365. Per-key units carry asset_class 'crypto' (84-01);
  // added legs carry the lookup's asset_class, which the panel writes as
  // `?? null` — so an SSR payload that dropped the column arrives here NULL.
  // RANK-06 (159-04): that null is a PROJECTION GAP, not a traditional leg, and
  // now derives 365 — the conservative RISK clock. An EMPTY blend still derives
  // 252 (regression-pinned, with the wiring, in scenario-compare.test.ts).
  const basis = blendPeriodsPerYear(
    adapterOutput.strategies.filter((s) => projectionState.selected[s.id]),
  );

  // Degenerate sets (empty active set, n < 10, NaN-poisoned) return null-metric
  // ComputedMetrics — flow it straight through, NO `?? 0`. The caller renders
  // an honest em-dash via formatPercent/formatNumber.
  return {
    metrics: computeScenario(adapterOutput.strategies, engineState, dateMapCache, basis),
    periodsPerYear: basis,
  };
}

/**
 * Build the synthetic "live book" draft: the WHOLE live book enabled at its
 * natural weights, no added strategies, no toggle/weight overrides, no
 * leverage. With the per-key gate satisfied that is the per-key blend at
 * equity shares (P61-BUG-2 — the same Phase-36 per-key basis as
 * liveBaselineMetrics); with the gate OFF the derived membership is empty → an
 * empty added-only set → `computeScenario` NULL metrics → an honest em-dash
 * column (the legacy holdings-union path is deleted, Phase 63 ENGINE-02). Fed
 * through `computeMetricsForDraft` it computes all six metrics through the SAME
 * engine path so the live-book compare column populates honestly — rather than
 * the thin `payload.liveBaselineMetrics` shape (RESOLVED decision).
 *
 * An empty `toggleByScopeRef` + `weightOverrides` makes `computeMetricsForDraft`
 * fall back to the adapter defaults (every engine unit selected at its natural
 * weight), which — gate ON — IS the live book's per-key blend.
 *
 * Ship-review RT-1: callers computing THIS draft must pass
 * `{ liveBook: true }` to `computeMetricsForDraft` so the own-book column stays
 * on the union path (Phase-55 lock) instead of the saved-scenario intersection
 * default — the exception is declared at the call site, never name-matched.
 *
 * WR-02: the live-book column respects the REAL per-key-dailies gate, exactly
 * like the composer's own baseline (ScenarioComposer.tsx:1750-1751 —
 * `usePerKeySources = book && gate`) and the panel's underived-column
 * normalization (deriveMembershipFromGate(payload.perKeyDailiesGateSatisfied,
 * …)). The gate is threaded in as a parameter (never hardcoded true): with the
 * gate SATISFIED the derived membership is the eligible key set → the per-key
 * union own-book blend; with the gate OFF the derived membership is empty → an
 * empty added-only set → `computeScenario` NULL metrics → an honest em-dash
 * column (D1-consistent, matching every sibling column's gate-off basis), NOT
 * the deleted holdings-union path.
 */
export function buildLiveBookDraft(
  perKeyDailiesGateSatisfied: boolean,
  eligibleApiKeyIds: string[],
): ScenarioDraft {
  return {
    // The synthetic draft never round-trips the codec (computeMetricsForDraft
    // consumes it directly), but pin the CURRENT version constant so a future
    // bump can never leave this literal behind as a stale-looking v2.
    schema_version: SCENARIO_SCHEMA_VERSION,
    init_holdings_fingerprint: "live-book",
    toggleByScopeRef: {},
    addedStrategies: [],
    weightOverrides: {},
    // v1.6 MEMBER-02 / WR-02 — the live-book column is the allocator's OWN book:
    // stamp membership = the gate-derived eligible set
    // (deriveMembershipFromGate(gate, eligible)) so it selects the per-key
    // engine set (the union own-book blend) ONLY when the gate is satisfied,
    // matching every other surface. `{ liveBook: true }` at the call site holds
    // it on the union path (Phase-55 own-book lock). Gate OFF or an empty
    // eligible set → empty membership → an empty added-only set → NULL metrics
    // (an honest em-dash column), matching the sibling columns' gate-off basis.
    memberKeyIds: deriveMembershipFromGate(
      perKeyDailiesGateSatisfied,
      eligibleApiKeyIds,
    ),
    lastEditedAt: new Date(0).toISOString(),
  };
}
