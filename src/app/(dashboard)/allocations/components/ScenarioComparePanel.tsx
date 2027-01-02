"use client";

import { useEffect, useMemo, useState } from "react";
import type { ComputedMetrics, DailyPoint, StrategyForBuilder } from "@/lib/scenario";
import {
  computeDraftColumn,
  buildLiveBookDraft,
  type ScenarioCompareInputs,
} from "../lib/scenario-compare";
import {
  defaultDraftFromHoldings,
  deriveMembershipFromGate,
  scenarioDraftCodec,
  setMemberKeyIds,
  type ScenarioDraft,
} from "../lib/scenario-state";
import { sanitizeLeverageMap } from "@/lib/leverage";
import type { KeyTerminal } from "@/lib/aum-breakdown";
import { capitalByKeyId } from "@/lib/holding-equity";
import { parseReturnsUnit } from "@/lib/factsheet/returns-unit";
import { normalizeDailyReturns } from "@/lib/portfolio-math-utils";
import { readTinyBaseDays } from "@/lib/tiny-base-flag";
import { parseWeekendMarket, type WeekendMarket } from "@/lib/weekend-market";
import {
  ScenarioCompareTable,
  type ScenarioColumn,
} from "./ScenarioCompareTable";
import type { SavedScenarioListRow } from "./SavedScenariosList";

/**
 * Plan 23-05 (PERSIST-04) — the in-tab compare panel.
 *
 * Given the selected saved rows (each carrying its persisted draft) + an
 * includeLiveBook flag + the live payload, it:
 *   1. derives a `ScenarioCompareInputs` from the SSR-lifted payload — the SAME
 *      derivation the composer does. A strategy that is not in the allocation has
 *      no series in the payload, so its returns come from the route the composer
 *      uses (311 D-01);
 *   2. decodes each row's draft through the codec trichotomy (M-0153: never a
 *      bare cast) — an `ok`/`readonly` draft computes via `computeMetricsForDraft`;
 *      a `reset` (older incompatible format) draft cannot be honestly compared,
 *      so its column carries NULL metrics (em-dash), not a fabricated 0;
 *   3. computes the live-book column via the synthetic all-on
 *      `buildLiveBookDraft` through the SAME engine path so all six metrics
 *      populate honestly;
 *   4. mounts `ScenarioCompareTable` with the per-column { name, metrics }.
 *
 * Honesty invariants:
 *   - Degenerate / older-format columns flow through as NULL metrics → "—".
 *     There is NO `?? 0` anywhere in this panel.
 *   - < 2 columns → the under-selection hint (rendered by ScenarioCompareTable),
 *     never a fabricated table.
 *   - A column whose strategies are not all loaded shows no figures and says so.
 */

export interface ScenarioComparePanelProps {
  /** The selected SAVED rows (each with its persisted draft JSONB). */
  selectedRows: SavedScenarioListRow[];
  /** Whether the "Live allocation" pseudo-row is part of the comparison. */
  includeLiveBook: boolean;
  /**
   * The SSR-lifted live payload slice the compare engine needs — the SAME
   * fields the composer receives. Derived into ScenarioCompareInputs here.
   */
  payload: {
    holdingsSummary: Array<{
      symbol: string;
      venue: string;
      holding_type: "spot" | "derivative";
      value_usd: number;
      /** P61-BUG-2 — per-key equity grouping (nullable on older shapes). */
      api_key_id?: string | null;
      unrealized_pnl_usd?: number | null;
    }>;
    strategies: ComparePayloadStrategy[];
    /**
     * P61-BUG-2 — the per-key channel (the same fields the composer's
     * book-mode engine selection reads). The AllocationsTabs call site passes
     * the WHOLE dashboard payload, so these exist at runtime; typed optional
     * so a narrow test payload still type-checks. An absent per-key channel
     * yields empty lookups → an honest em-dash column, NOT a holdings fallback
     * (the legacy holdings path is deleted, Phase 63 ENGINE-02).
     */
    perKeyReturnsByApiKeyId?: Record<string, DailyPoint[]>;
    eligibleApiKeyIds?: string[];
    perKeyDailiesGateSatisfied?: boolean;
    /**
     * Phase 151 AUM-04 / review WR-07 — the SPLIT book gate and the ids the
     * composer's engine actually blends. The two membership seams below derive
     * from these, so compare and the composer name the same constituent set: on
     * the role-BLIND `eligibleApiKeyIds` the live-book leg would blend the
     * owner's MANAGER-side keys the composer excludes, and under a partial book
     * the all-or-nothing flag would derive `[]` (an added-only column) for a
     * book the composer projects per-key.
     */
    bookEntryGateSatisfied?: boolean;
    contributingApiKeyIds?: string[];
    /** 293 D2 — each key's capital in the allocation, the weights the composer uses. Not
     *  optional, so the compiler catches a call site that stops passing it. */
    keyTerminals: KeyTerminal[] | null | undefined;
    /**
     * 188 D-07 — each key's tiny-base days (api_key_id → ISO days), the same field the
     * composer reads. Copied into the compare inputs so every per-key column sits a key
     * out of those days. Optional so a narrow test payload still type-checks.
     */
    tinyBaseDaysByApiKeyId?: Record<string, string[]>;
    /**
     * 155.2 G2 — each key's exchange (api_key_id → exchange), the same map the composer
     * builds from `payload.apiKeys`. Copied into the compare inputs so every per-key
     * column derives its legs' asset class from the venue. Optional so a narrow test
     * payload still type-checks.
     */
    exchangeByApiKeyId?: Record<string, string>;
    /** Each key's stored MT5 weekend marker, the same field the composer reads. */
    weekendMarketByApiKeyId?: Record<string, WeekendMarket>;
  };
}

/** The slice of `payload.strategies[i]` the added-strategy lookups read. */
interface ComparePayloadStrategy {
  strategy: {
    id: string;
    disclosure_tier: StrategyForBuilder["disclosure_tier"];
    // Phase 84 (BLEND-01): the added leg's asset_class, arriving via the 84-03
    // SSR select. Optional + `?? null` downstream so this stays compile- and
    // runtime-safe independently of the SSR shape (an unknown leg → the 252 leg).
    asset_class?: string | null;
    // 188 D-07 (round 1, MEDIUM-4): the days the tiny-base rule left out of this strategy's
    // series (`payload.strategies[i].strategy.tiny_base_days`), carried onto the added leg.
    tiny_base_days?: string[];
    /** The stored MT5 weekend marker, carried onto the added leg. */
    weekend_market?: WeekendMarket;
    strategy_analytics: {
      daily_returns?: unknown;
      cagr?: number | null;
      sharpe?: number | null;
    } | null;
  };
}

/**
 * Non-blocking breadcrumb for a per-column compute failure. Mirrors
 * AllocationsTabs.warnAudit (a console.warn breadcrumb, no new telemetry
 * surface) — the panel is its own module, so it carries its own small helper
 * rather than importing the tab-level one.
 */
function warnAudit(tag: string, detail: Record<string, unknown> = {}): void {
  if (typeof console === "undefined") return;
  console.warn(`[ScenarioComparePanel] ${tag}`, detail);
}

/**
 * LEV-02 (round-2 H-2) — does this saved draft carry a per-strategy leverage
 * multiplier ≠ 1 on a leg that is actually IN the scenario? Drives the column's
 * "Modeled · leverage" label.
 *
 * LOW-2 (round-3) — gate on the EFFECTIVE leg set: a ref counts only if it is an
 * added strategy OR a persisted book member (the compare projection's leg set)
 * AND not toggled off. That is exactly what the composer + share surfaces treat
 * as effective, so a STRANDED entry in a pre-M-2 draft (a removed leg — its
 * toggle was deleted, so a toggle-only gate read it as `!== false` → true) no
 * longer labels the column "Modeled" while the other two surfaces stay silent.
 * The panel has no post-adapter weights, so a rare toggled-on weight-0 leg may
 * still over-label — acceptable for a caption (it never fabricates a NUMBER).
 * LOW-1 — signal:false: the engine already sanitized this same map for this
 * draft, so re-sanitizing here must not double-fire the coercion signal.
 */
function draftHasEffectiveLeverage(draft: ScenarioDraft): boolean {
  const lev = sanitizeLeverageMap(draft.leverageOverrides, { signal: false });
  const effectiveRefs = new Set<string>([
    ...draft.addedStrategies.map((s) => s.id as string),
    ...(draft.memberKeyIds ?? []),
  ]);
  return Object.entries(lev).some(
    ([id, L]) =>
      L !== 1 && effectiveRefs.has(id) && draft.toggleByScopeRef[id] !== false,
  );
}

/** A NULL-metrics column — honest absence for a draft that can't be compared. */
const NULL_METRICS: ComputedMetrics = {
  n: 0,
  twr: null,
  cagr: null,
  volatility: null,
  sharpe: null,
  sortino: null,
  max_drawdown: null,
  max_dd_days: null,
  correlation_matrix: null,
  avg_pairwise_correlation: null,
  equity_curve: [],
  effective_start: null,
  effective_end: null,
};

/**
 * Build the `ScenarioCompareInputs` from the live payload — mirrors the
 * composer's series-space derivation (ScenarioComposer.tsx:1588-1608 lookups,
 * :1710-1718 equityByApiKeyId):
 *   - addedStrategy{Returns,Metadata}Lookup keyed by strategy id (over the union
 *     of every decoded draft's added strategies);
 *   - equityByApiKeyId — each key's capital from the daily compose (the per-key
 *     WEIGHT basis).
 * No leverage. `fetched` holds the strategies that are not in the payload.
 */
function deriveCompareInputs(
  payload: ScenarioComparePanelProps["payload"],
  fetched: Record<string, FetchedStrategy | "failed">,
): ScenarioCompareInputs {
  const strategyById = new Map(
    payload.strategies.map((s) => [s.strategy.id, s]),
  );

  // Lookups over ALL catalog strategies — computeMetricsForDraft only reads the
  // ids referenced by a draft's addedStrategies, so a superset is correct and
  // cheap (the composer builds the same maps scoped to the open draft).
  const addedStrategyReturnsLookup: Record<string, DailyPoint[]> = {};
  const addedStrategyMetadataLookup: Record<
    string,
    Pick<StrategyForBuilder, "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market">
  > = {};
  for (const [id, s] of strategyById) {
    const raw = s.strategy.strategy_analytics?.daily_returns;
    addedStrategyReturnsLookup[id] = Array.isArray(raw)
      ? (raw as unknown as DailyPoint[])
      : [];
    addedStrategyMetadataLookup[id] = {
      disclosure_tier: s.strategy.disclosure_tier,
      cagr: s.strategy.strategy_analytics?.cagr ?? null,
      sharpe: s.strategy.strategy_analytics?.sharpe ?? null,
      // Phase 84 (BLEND-01): carry asset_class so the added leg contributes to the
      // blend basis (blendPeriodsPerYear). `?? null` keeps an absent SSR field safe.
      asset_class: s.strategy.asset_class ?? null,
      // 188 D-07 (round 1, MEDIUM-4): the strategy's tiny-base days, so a book leg sits out of them.
      ...(s.strategy.tiny_base_days?.length
        ? { undefined_return_days: s.strategy.tiny_base_days }
        : {}),
      ...(s.strategy.weekend_market ? { weekend_market: s.strategy.weekend_market } : {}),
    };
  }

  for (const [id, f] of Object.entries(fetched)) {
    if (f === "failed" || strategyById.has(id)) continue; // the payload wins
    addedStrategyReturnsLookup[id] = f.returns;
    addedStrategyMetadataLookup[id] = f.metadata;
  }

  return {
    addedStrategyReturnsLookup,
    addedStrategyMetadataLookup,
    perKeyReturnsByApiKeyId: payload.perKeyReturnsByApiKeyId,
    eligibleApiKeyIds: payload.eligibleApiKeyIds,
    // SP-W2 — the ROLE-AWARE basis the compute-time membership intersection
    // uses, so a saved draft's persisted members are narrowed to what the
    // composer's engine actually blends. Without it a pre-151 book draft made
    // this panel blend the owner's manager-side keys the composer excludes.
    contributingApiKeyIds: payload.contributingApiKeyIds,
    tinyBaseDaysByApiKeyId: payload.tinyBaseDaysByApiKeyId,
    exchangeByApiKeyId: payload.exchangeByApiKeyId,
    weekendMarketByApiKeyId: payload.weekendMarketByApiKeyId,
    // Each key's capital from the daily compose (293 D2), as in the composer.
    equityByApiKeyId: capitalByKeyId(payload.keyTerminals, payload.holdingsSummary),
    perKeyDailiesGateSatisfied: payload.perKeyDailiesGateSatisfied,
  };
}

interface FetchedStrategy {
  returns: DailyPoint[];
  metadata: ScenarioCompareInputs["addedStrategyMetadataLookup"][string];
}

/**
 * 311 D-01: the returns of a strategy that is not in the allocation, read the way
 * the composer reads them (`fetchAddedReturns`): the USD series for a strategy
 * recorded in a coin, the asset class for the blend clock, the tiny-base days.
 * A 404 means it is no longer available to this allocator: no series, so the column
 * says it is left out, as the shared page does, and no reload would change that. Any
 * other answer but a 200 with a series array is "failed", never an empty series.
 */
async function fetchStrategy(
  id: string,
  signal: AbortSignal,
): Promise<FetchedStrategy | "failed"> {
  try {
    const res = await fetch(`/api/strategies/${encodeURIComponent(id)}/returns`, { signal });
    if (res.status === 404) {
      return {
        returns: [],
        metadata: { disclosure_tier: "public", cagr: null, sharpe: null, asset_class: null },
      };
    }
    if (!res.ok) throw new Error(`returns route responded ${res.status}`);
    const d = (await res.json()) as Record<string, unknown>;
    if (!Array.isArray(d?.daily_returns)) {
      throw new Error("returns route body missing a daily_returns array");
    }
    const tinyBaseDays = readTinyBaseDays(d.tiny_base_days);
    const weekendMarket = parseWeekendMarket(d.weekend_market);
    return {
      returns: normalizeDailyReturns(
        parseReturnsUnit(d.returns_unit) === null ? d.daily_returns : d.daily_returns_usd,
      ),
      metadata: {
        disclosure_tier: "public",
        cagr: null,
        sharpe: null,
        asset_class: typeof d.asset_class === "string" ? d.asset_class : null,
        ...(tinyBaseDays.length > 0 ? { undefined_return_days: tinyBaseDays } : {}),
        ...(weekendMarket ? { weekend_market: weekendMarket } : {}),
      },
    };
  } catch (err) {
    if (!signal.aborted) {
      warnAudit("scenario_compare_returns_failed", { id, error: String(err) });
    }
    return "failed";
  }
}

/** The strategies this draft blends: added and not switched off. */
function activeAddedIds(draft: ScenarioDraft): string[] {
  return draft.addedStrategies
    .map((s) => s.id as string)
    .filter((id) => draft.toggleByScopeRef[id] !== false);
}

/**
 * Decode a saved row's raw draft JSONB through the codec trichotomy and return
 * the decodable draft (ok/readonly) or null (reset — older incompatible format,
 * cannot be compared honestly). Never a bare `row.draft as ScenarioDraft`.
 */
function decodeDraft(
  rawDraft: unknown,
  defaultDraft: ScenarioDraft,
): ScenarioDraft | null {
  const decoded = scenarioDraftCodec(defaultDraft).decode(
    JSON.stringify(rawDraft),
  );
  // ok / readonly → the persisted draft is usable for compute.
  // reset → an older/corrupt format; the column is honest absence (null).
  if (decoded.outcome === "reset") return null;
  return decoded.value;
}

export function ScenarioComparePanel({
  selectedRows,
  includeLiveBook,
  payload,
}: ScenarioComparePanelProps) {
  const [fetched, setFetched] = useState<Record<string, FetchedStrategy | "failed">>({});
  const liveInputs = useMemo(
    () => deriveCompareInputs(payload, fetched),
    [payload, fetched],
  );

  // The default draft (current holdings) is the codec's absent/corrupt fallback
  // and the schema source of truth for the decode.
  const defaultDraft = useMemo(
    () =>
      defaultDraftFromHoldings(
        payload.holdingsSummary as Parameters<
          typeof defaultDraftFromHoldings
        >[0],
      ),
    [payload.holdingsSummary],
  );

  const drafts = useMemo(
    () => selectedRows.map((row) => decodeDraft(row.draft, defaultDraft)),
    [selectedRows, defaultDraft],
  );

  // One batch per change, so a settled batch (which re-runs this effect) finds
  // nothing left to ask for. An aborted batch is dropped and asked for again.
  useEffect(() => {
    const inPayload = new Set(payload.strategies.map((s) => s.strategy.id));
    const missing = [...new Set(drafts.flatMap((d) => (d ? activeAddedIds(d) : [])))].filter(
      (id) => !inPayload.has(id) && !(id in fetched),
    );
    if (missing.length === 0) return;
    const controller = new AbortController();
    void Promise.all(missing.map((id) => fetchStrategy(id, controller.signal))).then((results) => {
      if (controller.signal.aborted) return;
      setFetched((prev) => ({
        ...prev,
        ...Object.fromEntries(missing.map((id, i) => [id, results[i]])),
      }));
    });
    return () => controller.abort();
  }, [drafts, payload.strategies, fetched]);

  // Per-selection columns: decode → compute (ok/readonly) or null (reset).
  // The compute runs SYNCHRONOUSLY in render and the panel is mounted outside
  // any error boundary, so a single throwing draft would crash the whole
  // Scenario tab. Guard each column: a throw falls back to the honest-absence
  // NULL_METRICS column (one "—" column) and logs a breadcrumb — one bad column
  // never blanks the tab.
  const columns: ScenarioColumn[] = useMemo(
    () =>
      selectedRows.map((row, i) => {
        const draft = drafts[i];
        // A reset (older/incompatible format) draft can't be compared — mark
        // the column `undecodable` so the table renders the "older format"
        // footer stamp, NOT the sample-floor "0 overlapping days" copy (which
        // would conflate older-format with insufficient-history, the #509 class).
        if (draft === null)
          return { name: row.name, metrics: NULL_METRICS, undecodable: true };
        const notLoaded = activeAddedIds(draft).filter(
          (id) =>
            fetched[id] === "failed" || !(id in liveInputs.addedStrategyReturnsLookup),
        );
        if (notLoaded.length > 0)
          return {
            name: row.name,
            metrics: NULL_METRICS,
            returnsMissing: notLoaded.some((id) => fetched[id] === "failed")
              ? ("failed" as const)
              : ("loading" as const),
          };
        // 293 (D2): an older row stores no membership. Built on the allocation, it would derive
        // an empty one while no key's capital is known, and print its added strategies as the
        // scenario. The composer's rule (`noKeyCapitalKnown`).
        const noKeyCapitalKnown =
          payload.keyTerminals === null ||
          (payload.bookEntryGateSatisfied === false &&
            (payload.eligibleApiKeyIds ?? []).some(
              (id) => (payload.perKeyReturnsByApiKeyId?.[id] ?? []).length > 0,
            ));
        if (
          draft.memberKeyIds === undefined &&
          draft.init_holdings_fingerprint !== "" &&
          noKeyCapitalKnown
        )
          return { name: row.name, metrics: NULL_METRICS };
        // v1.6 MEMBER-02 — normalize UNDERIVED membership at the single
        // per-column compute seam. A codec-decoded upgraded v2/v3 draft (or a
        // round-tripped underived-v4 blob) arrives with `memberKeyIds ===
        // undefined`; derive it here from the live gate + eligible ids and stamp
        // it, so old/underived columns compute IDENTICALLY to today (the Atlas
        // golden is preserved) and the membership selector never sees undefined.
        // A column that already carries explicit membership (genuine v4) passes
        // through unchanged — its since-removed members are intersected out at
        // compute (scenario-compare.ts MEMBER-04 drop).
        const normalized =
          draft.memberKeyIds === undefined
            ? setMemberKeyIds(
                draft,
                // 151 review WR-07 — the SAME two signals the composer derives
                // from (`ScenarioComposer.openSavedScenario`), so an underived
                // column here and the same draft reopened in the composer can
                // never resolve to different memberships.
                deriveMembershipFromGate(
                  payload.bookEntryGateSatisfied ?? false,
                  payload.contributingApiKeyIds ?? [],
                ),
              )
            : draft;
        try {
          const { metrics, recordPeriodsPerYear } = computeDraftColumn(
            normalized,
            liveInputs,
          );
          // The engine's own member set; on the union path it lists a unit with no
          // returns too, so an empty series counts as left out. A key of the allocation
          // that has returns and no known capital is out of the blend (293 D2): count it.
          const memberIds = metrics.member_ids;
          const contributing = liveInputs.contributingApiKeyIds ?? [];
          const countsAsMember = (id: string) =>
            contributing.includes(id) ||
            ((liveInputs.eligibleApiKeyIds ?? []).includes(id) &&
              (liveInputs.perKeyReturnsByApiKeyId?.[id] ?? []).length > 0);
          const activeIds = [
            ...activeAddedIds(normalized),
            ...(normalized.memberKeyIds ?? []).filter(
              (id) =>
                countsAsMember(id) && normalized.toggleByScopeRef[id] !== false,
            ),
          ];
          const leftOutCount = memberIds
            ? activeIds.filter((id) => {
                const series =
                  liveInputs.addedStrategyReturnsLookup[id] ??
                  liveInputs.perKeyReturnsByApiKeyId?.[id] ??
                  [];
                return !memberIds.includes(id) || series.length === 0;
              }).length
            : 0;
          return {
            name: row.name,
            metrics,
            periodsPerYear: recordPeriodsPerYear,
            leftOutCount,
            leveraged: draftHasEffectiveLeverage(normalized),
          };
        } catch (err) {
          warnAudit("scenario_compare_compute_failed", {
            id: row.id,
            error: String(err),
          });
          return { name: row.name, metrics: NULL_METRICS };
        }
      }),
    [selectedRows, drafts, fetched, liveInputs, payload],
  );

  // The live-book column — synthetic all-on draft through the SAME engine path.
  // Same crash exposure as the per-selection columns above → same guard.
  // It covers the period its keys share, the rule of a saved scenario without a period of
  // its own (293 D2), so the columns can be compared.
  const liveBook: ScenarioColumn | null = useMemo(() => {
    if (!includeLiveBook) return null;
    try {
      const { metrics, recordPeriodsPerYear } = computeDraftColumn(
        // 151 review WR-07 — the live-book leg is the composer's book-mode
        // projection, so it is stamped with what that engine blends: the
        // CONTRIBUTING keys under the SPLIT gate, never the role-blind eligible
        // set (which re-admits manager-side keys the composer excludes).
        buildLiveBookDraft(
          payload.bookEntryGateSatisfied ?? false,
          payload.contributingApiKeyIds ?? [],
        ),
        liveInputs,
      );
      return { name: "Live allocation", metrics, periodsPerYear: recordPeriodsPerYear };
    } catch (err) {
      warnAudit("scenario_compare_compute_failed", {
        id: "__live_book__",
        error: String(err),
      });
      return { name: "Live allocation", metrics: NULL_METRICS };
    }
  }, [includeLiveBook, liveInputs, payload]);

  return (
    <section className="space-y-3" aria-labelledby="scenario-compare-heading">
      <h2
        id="scenario-compare-heading"
        className="text-base font-semibold text-text-primary"
      >
        Compare scenarios
      </h2>
      <ScenarioCompareTable columns={columns} liveBook={liveBook} />
    </section>
  );
}
