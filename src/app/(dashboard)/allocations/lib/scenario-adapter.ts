/**
 * Pure TypeScript — no fetch, no side effects.
 * No network calls, no browser-storage / DOM access, no implicit time reads.
 *
 * Phase 10 Plan 01 — projects (holdings, addedStrategies, lookup maps) into the
 * unified `StrategyForBuilder[]` shape that the frozen `src/lib/scenario.ts`
 * engine consumes verbatim. Zero changes to scenario.ts allowed (SCENARIO-05
 * regression-pinned).
 *
 * The adapter is the pure projection layer. The composer (Plan 06) calls
 * `computeScenario(strategies, state, dateMapCache)` with this output verbatim.
 *
 * F9 H-0133 — be precise about where `weightOverrides` actually flow: the
 * composer applies them to the COMMIT diffs (handleCommit reads
 * `draft.weightOverrides[id] ?? 0`), NOT to the live projection. The projection
 * uses the default weights computed here (holdings value-proportional, added
 * strategies 0). The weight-0 default for added strategies is therefore a
 * DELIBERATE, test-pinned invariant (scenario-adapter.test.ts "added strategy
 * default weight is 0 …"): a non-zero default would let a never-weighted add
 * slip a fabricated dollar size past handleCommit's per-row gate. The
 * consequence — an added strategy contributes nothing to the projected curve
 * until weighted, and the slider does not yet move the projection — is a known
 * limitation tracked by H-0133's remaining root cause (wire weightOverrides
 * into the projection state at the composer), NOT something the adapter should
 * paper over by synthesizing a weight.
 *
 * B4-pinned signature: positional args, NOT a single inputs object. The
 * `addedStrategies` arg is `AddedStrategy[]` (lightweight; minted by
 * scenario-state.ts's add* helpers — H5 brand) and the lookup-map keys use
 * `StrategyForBuilderId` (the same brand). A hand-rolled `StrategyForBuilder`
 * literal cannot pass through as an AddedStrategy at compile time.
 */
import type { DailyPoint, ScenarioState, StrategyForBuilder } from "@/lib/scenario";
import { assetClassForExchange } from "@/lib/closed-sets";
import type { WeekendMarket } from "@/lib/weekend-market";
import { type AddedStrategy } from "./scenario-state";

/**
 * Phase 167.1.2 plan 07 (SC-5) — the name a per-key unit carries when the
 * caller has no label for its key. Neutral on purpose: a raw api_key_id must
 * never reach a Scenario surface.
 */
export const CONNECTED_KEY_FALLBACK_NAME = "Connected key";

/**
 * H5 — phantom branded type. Re-exported here so adapter callers can use it
 * without importing from the state module directly. The brand is the same
 * underlying `string & { readonly __brand: "scenario-builder-id" }` declared
 * in scenario-state.ts; this declaration is structurally identical so values
 * minted there carry the brand through to this adapter's lookup-map keys.
 *
 * Compile-time guarantee: a hand-rolled `string` literal cannot be used as a
 * key in `Record<StrategyForBuilderId, ...>` without an explicit cast, and a
 * fully-constructed `StrategyForBuilder` cannot be passed where the adapter
 * expects an `AddedStrategy[]` because `AddedStrategy.id` carries the brand.
 */
export type StrategyForBuilderId = string & {
  readonly __brand: "scenario-builder-id";
};

/**
 * The added-strategy unit construction shared by the surviving series-space
 * builders — `mergeAddedIntoPerKeySet` (the per-key path) and `buildAddedOnlySet`
 * (the added-only path). One
 * `StrategyForBuilder` per added strategy: real series from the returns
 * lookup (or [] — warm-up-gated out, never a fabricated series), metadata
 * from the metadata lookup with the public/null default.
 */
function buildAddedUnits(
  addedStrategies: AddedStrategy[],
  addedStrategyReturnsLookup: Record<StrategyForBuilderId, DailyPoint[]>,
  addedStrategyMetadataLookup: Record<
    StrategyForBuilderId,
    Pick<StrategyForBuilder, "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market">
  >,
): StrategyForBuilder[] {
  return addedStrategies.map((a) => {
    const meta = addedStrategyMetadataLookup[a.id] ?? {
      disclosure_tier: "public" as const,
      cagr: null,
      sharpe: null,
      asset_class: null,
    };
    const returns = addedStrategyReturnsLookup[a.id] ?? [];
    return {
      id: a.id,
      name: a.name,
      codename: null,
      disclosure_tier: meta.disclosure_tier,
      strategy_types: a.strategy_types,
      markets: a.markets,
      start_date: returns[0]?.date ?? null,
      daily_returns: returns,
      cagr: meta.cagr,
      sharpe: meta.sharpe,
      volatility: null,
      max_drawdown: null,
      // Phase 84 (BLEND-01): carry the metadata lookup's asset_class so the
      // blend basis (blendPeriodsPerYear) can read it downstream; null when the
      // lookup entry is absent (the default-meta branch above) — an unknown
      // leg keeps the conservative 252 blend default.
      asset_class: meta.asset_class ?? null,
      // 188 D-07 (round 1, MEDIUM-4): the days the tiny-base rule left out of this strategy's
      // stored series, so the engine sits the leg out of them like a key leg (no flat 0%).
      ...(meta.undefined_return_days?.length
        ? { undefined_return_days: meta.undefined_return_days }
        : {}),
      ...(meta.weekend_market ? { weekend_market: meta.weekend_market } : {}),
    };
  });
}

/**
 * Phase 37 Plan 02 (DSRC-01) — SIBLING per-key builder. Emits one
 * `StrategyForBuilder` per `api_key_id` (the projection unit is the data source,
 * i.e. the connected exchange `api_key`, NOT a holding or a blended book). This
 * is the structural change that lets the composer (Plan 03) honestly
 * include/exclude each data source: each unit's `daily_returns` is that key's
 * own (date, daily_return) series, so excluding one re-blends the curve + every
 * KPI from the remaining keys via the frozen engine.
 *
 * This is a standalone per-key builder (NOT a branch inside a holdings path) so
 * the positional signature stays
 * byte-identical (RESEARCH §Alternatives A4). The unit-construction loop mirrors
 * the verified SSR helper `liveBaselineMetricsFromPerKeyDailies`
 * (queries.ts:2225-2251) — one unit per key, `disclosure_tier: "exploratory"`,
 * null scalar metrics, weight = the key's clamped equity share. The literal
 * shape is duplicated locally (not imported from queries.ts) to avoid a module
 * cycle, consistent with the existing per-key duplication noted in PATTERNS
 * §"No Analog Found".
 *
 * CRITICAL (Pitfall 1) — pass RAW equity-share weights. Do NOT renormalize them
 * to sum-to-1 here. The frozen `computeScenario` engine renormalizes per-day
 * over the SELECTED set (`r / activeWeightSum`, scenario.ts) and `normWeight`
 * divides by the selected-set weight mass. Renormalizing here would
 * double-normalize and skew the curve. The `weights.A === 70` test
 * (scenario-adapter.test.ts) pins this: adding a sum-to-1 pass turns it red.
 *
 * @param perKeyReturnsByApiKeyId  api_key_id → that key's DailyPoint[] series
 *   (already grouped at SSR by `buildPerKeyReturnsByApiKeyId`). Keys with an
 *   empty/absent series are skipped entirely.
 * @param equityByApiKeyId  api_key_id → that key's capital in USD
 *   (`capitalByKeyId`, 293 D2). Negative values
 *   are clamped to 0; a missing entry defaults to 0.
 * @param labelById  api_key_id → the key's display label
 *   (`<Exchange> — <nickname or masked tail>`, built by the caller from
 *   `dataSourceLabel`). Phase 167.1.2 plan 07 (SC-5): each unit's `name` is its
 *   label, so every surface that reads `s.name` (the correlation heatmap
 *   headers, the shortest-history caveat, the gantt) shows the label and never
 *   the raw api_key_id. A key with no label reads "Connected key". REQUIRED, not
 *   optional, so the typechecker finds every caller.
 * @param tinyBaseDaysByApiKeyId  188 D-07 — api_key_id → the days the tiny-base rule
 *   left out of that key's stored series. A key with a non-empty list gets it as its
 *   unit's `undefined_return_days`, so the engine sits the key out of those days
 *   instead of reading them as 0 (T-KL1-UNIT: the days ride the unit, which every
 *   merge and projection copies unchanged; this builder and the SSR baseline are the
 *   only places that set it). Optional: absent or `{}` builds exactly today's units.
 *   A list for a key with no series creates no unit.
 * @param exchangeByApiKeyId  155.2 G2 — api_key_id → the key's exchange (venue).
 *   Each unit's `asset_class` derives from it through `assetClassForExchange`, so a
 *   pure mt5 set blends on 252 and a mixed or crypto set on 365. A key missing from
 *   the map (or the whole argument omitted) is null, which the blend reads as the
 *   conservative 365, so an unwired caller never moves a crypto book.
 * @param weekendMarketByApiKeyId  api_key_id → the key's stored MT5 weekend marker
 *   (`weekend-market.ts`), carried onto its unit. A key without one gets no field.
 */
export function buildPerKeyStrategyForBuilderSet(
  perKeyReturnsByApiKeyId: Record<string, DailyPoint[]>,
  equityByApiKeyId: Record<string, number>,
  labelById: ReadonlyMap<string, string>,
  tinyBaseDaysByApiKeyId: Readonly<Record<string, readonly string[]>> = {},
  exchangeByApiKeyId: Readonly<Record<string, string>> = {},
  weekendMarketByApiKeyId: Readonly<Record<string, WeekendMarket>> = {},
): { strategies: StrategyForBuilder[]; state: ScenarioState } {
  const strategies: StrategyForBuilder[] = [];
  const selected: Record<string, boolean> = {};
  const weights: Record<string, number> = {};
  const startDates: Record<string, string> = {};

  for (const [apiKeyId, returns] of Object.entries(perKeyReturnsByApiKeyId)) {
    // Skip empty/absent series — a key with no per-key history cannot contribute
    // (mirrors liveBaselineMetricsFromPerKeyDailies, queries.ts:2226).
    if (!returns || returns.length === 0) continue;
    strategies.push({
      id: apiKeyId, // id === api_key_id (DSRC-01: keyed per data source)
      // SC-5: the key's label, never its raw id (see @param labelById).
      name: labelById.get(apiKeyId) ?? CONNECTED_KEY_FALLBACK_NAME,
      codename: null,
      disclosure_tier: "exploratory",
      strategy_types: [],
      markets: [],
      start_date: returns[0]?.date ?? null,
      daily_returns: returns,
      cagr: null,
      sharpe: null,
      volatility: null,
      max_drawdown: null,
      // Phase 84 (BLEND-01) stamped every per-key leg crypto, on the premise that
      // every SUPPORTED_EXCHANGE is a crypto venue. 155.2 G2 retired it: the class
      // now derives from the key's exchange through the shared helper
      // (assetClassForExchange, closed-sets.ts). An absent or unknown exchange is
      // null, which the blend reads as the conservative 365 (RANK-06), never 252.
      asset_class: assetClassForExchange(exchangeByApiKeyId[apiKeyId]),
      // 188 D-07: only a key with named days carries the field.
      ...(tinyBaseDaysByApiKeyId[apiKeyId]?.length
        ? { undefined_return_days: tinyBaseDaysByApiKeyId[apiKeyId] }
        : {}),
      ...(weekendMarketByApiKeyId[apiKeyId]
        ? { weekend_market: weekendMarketByApiKeyId[apiKeyId] }
        : {}),
    });
    selected[apiKeyId] = true; // default included (CONTEXT Area 1)
    // RAW clamped equity-share USD — NOT a sum-to-1 fraction (Pitfall 1). The
    // engine renormalizes over the selected set. Clamp negative equity to 0.
    weights[apiKeyId] = Math.max(0, equityByApiKeyId[apiKeyId] ?? 0);
    // Same "2022-01-01" sentinel the frozen engine uses (SCENARIO-05) when a
    // series carries no leading date — never back-extrapolates a real series.
    startDates[apiKeyId] = returns[0]?.date ?? "2022-01-01";
  }

  return { strategies, state: { selected, weights, startDates } };
}

/**
 * P61-BUG-1 fix (prod canary 2026-07-02) — merge the draft's ADDED strategies
 * into the per-key unit set so a drawer-add participates in the book-mode
 * projection. Before this, `activeAdapterOutput` in book mode (per-key gate
 * satisfied — every real book) was `perKeyAdapterOutput` alone: the added
 * units were built on the holdings path and then discarded wholesale, leaving
 * every add inert (checked toggle, live weight input, zero engine effect).
 * This is the CSV-strategies-plus-API-keys mixed blend path.
 *
 * WEIGHT COMMENSURABILITY (the one real design point): per-key weights arrive
 * RAW (USD equity — Pitfall 1 above), while added-strategy weights are 0–1
 * fractions from `draft.weightOverrides`. Merging them raw would keep adds
 * inert (0.5 vs 70_000). So the per-key weights are normalized to EQUITY
 * SHARES (÷ Σ) here, at the merge point only:
 *   - the per-key-only blend is numerically IDENTICAL (the frozen engine
 *     renormalizes per-day over the selected set — w/Σw is scale-invariant),
 *     so the `weights.A === 70` raw-weight pin on the builder stays true and
 *     the DSRC recompute oracles stay green;
 *   - an added fraction w now reads "w of the whole book" against the keys'
 *     Σshares = 1 (an added 0.5 → 0.5/1.5 of the blend once selected).
 * Added units keep the deliberate weight-0 default (F9 H-0133) — the draft's
 * weightOverrides overlay happens downstream in the composer's
 * projectionState, exactly like the holdings path.
 *
 * A no-added call returns the per-key output UNCHANGED (raw weights and all)
 * so the pure per-key path is byte-identical to Phase 37.
 */
export function mergeAddedIntoPerKeySet(
  perKey: { strategies: StrategyForBuilder[]; state: ScenarioState },
  addedStrategies: AddedStrategy[],
  addedStrategyReturnsLookup: Record<StrategyForBuilderId, DailyPoint[]>,
  addedStrategyMetadataLookup: Record<
    StrategyForBuilderId,
    Pick<StrategyForBuilder, "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market">
  >,
): { strategies: StrategyForBuilder[]; state: ScenarioState } {
  if (addedStrategies.length === 0) return perKey;

  const addedAsBuilder = buildAddedUnits(
    addedStrategies,
    addedStrategyReturnsLookup,
    addedStrategyMetadataLookup,
  );

  // Normalize per-key RAW USD equity to shares (see WEIGHT COMMENSURABILITY).
  // Σ ≤ 0 (degenerate all-zero-equity book) keeps the raw 0s — identical to
  // the pre-merge behavior for that degenerate case.
  const totalEquity = Object.values(perKey.state.weights).reduce(
    (s, w) => s + w,
    0,
  );
  const weights: Record<string, number> = {};
  for (const [id, w] of Object.entries(perKey.state.weights)) {
    weights[id] = totalEquity > 0 ? w / totalEquity : w;
  }

  const selected: Record<string, boolean> = { ...perKey.state.selected };
  const startDates: Record<string, string> = { ...perKey.state.startDates };
  for (const s of addedAsBuilder) {
    selected[s.id] = true;
    weights[s.id] = 0; // F9 H-0133 deliberate 0 default (overlay downstream)
    startDates[s.id] = s.start_date ?? "2022-01-01";
  }

  return {
    strategies: [...perKey.strategies, ...addedAsBuilder],
    state: { selected, weights, startDates },
  };
}

/**
 * Phase 63 Plan 01 (ENGINE-04 precondition b, Wave-0) — the ONE shared
 * added-only engine-set construction. This is the empty-per-key reduction of
 * `mergeAddedIntoPerKeySet`, made greppable: with no per-key units to merge,
 * the survivor's early-return and share-normalization drop out, leaving exactly
 * the added trio (selected=true, weight-0 default, "2022-01-01" startDate
 * sentinel). It therefore reproduces today's blank-mode output byte-for-byte —
 * `mergeAddedIntoPerKeySet({ strategies: [], state: { selected: {}, weights: {},
 * startDates: {} } }, added, ...)` — so the staged deletions (Plans 02–04) can
 * swap every holdings path for this single wrapper without changing the
 * gate=false / blank-mode numbers.
 *
 * Delegates unit construction to the private `buildAddedUnits` (shared with the
 * builder + the merge survivor) — the weight-0 / warm-up / metadata defaults are
 * F9 H-0133 test-pinned invariants; NEVER hand-roll an inline StrategyForBuilder
 * literal here. Mirrors the signature/JSDoc convention of
 * `buildPerKeyStrategyForBuilderSet`.
 *
 * @param addedStrategies  the draft's added strategies (branded AddedStrategy[]).
 * @param addedStrategyReturnsLookup  strategy id → that strategy's DailyPoint[].
 * @param addedStrategyMetadataLookup  strategy id → disclosure/cagr/sharpe/
 *   asset_class meta (asset_class → null when the entry is absent).
 */
export function buildAddedOnlySet(
  addedStrategies: AddedStrategy[],
  addedStrategyReturnsLookup: Record<StrategyForBuilderId, DailyPoint[]>,
  addedStrategyMetadataLookup: Record<
    StrategyForBuilderId,
    Pick<StrategyForBuilder, "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market">
  >,
): { strategies: StrategyForBuilder[]; state: ScenarioState } {
  const addedAsBuilder = buildAddedUnits(
    addedStrategies,
    addedStrategyReturnsLookup,
    addedStrategyMetadataLookup,
  );

  const selected: Record<string, boolean> = {};
  const weights: Record<string, number> = {};
  const startDates: Record<string, string> = {};
  for (const s of addedAsBuilder) {
    selected[s.id] = true;
    weights[s.id] = 0; // F9 H-0133 deliberate 0 default (overlay downstream)
    startDates[s.id] = s.start_date ?? "2022-01-01";
  }

  return {
    strategies: addedAsBuilder,
    state: { selected, weights, startDates },
  };
}
