"use client";

/**
 * Phase 10 Plan 06b — full Scenario tab body assembly.
 *
 * Composes Plan 06a's `useScenarioState` hook + `ScenarioFooter` with
 * the Wave 2-5 component primitives (KpiStrip mode=scenario,
 * ScenarioFactsheetChart fed the scenario wealth series, StrategyBrowseDrawer,
 * BridgeDrawer onAddToScenario, ScenarioFlaggedHoldingsList). Phase 38-03
 * swapped the legacy EquityChart + DrawdownChart render to the
 * factsheet-backed ScenarioFactsheetChart (PARITY-01).
 *
 * Sections (top→bottom):
 *   1. Header — "Scenario" + subtitle
 *   2. Fingerprint-mismatch banner (when stored fingerprint != current)
 *   3. KpiStrip in mode="scenario" with scenarioMetrics + liveMetrics
 *   4. ScenarioFactsheetChart (factsheet-engine equity + drawdown) fed the
 *      scenario wealth series — Phase 38-03 (was EquityChart + DrawdownChart)
 *   5. Flagged-holdings card (only when flaggedHoldings.length > 0) embedding
 *      ScenarioFlaggedHoldingsList — RESEARCH §Architecture decision
 *   6. CompositionList — read-only-tokens model: live holdings are FIXED
 *      context (symbol · venue · USD value, plus the multi-venue caveat and the
 *      replacement "Compare →" deep-link); only ADDED strategies carry the
 *      interactive controls (toggle / weight / leverage / Remove). A commit
 *      therefore emits only voluntary_add — holdings produce no
 *      voluntary_remove / voluntary_modify decision.
 *   7. "Add more strategies" CTA row → opens StrategyBrowseDrawer
 *   8. ScenarioFooter (sticky)
 *
 * Engine set is series-space only (Phase 63 ENGINE-01): book+gate blends the
 * per-key set with added units (`mergeAddedIntoPerKeySet`); blank / gate=false
 * is added-only (`buildAddedOnlySet`). Both take `addedStrategies:
 * AddedStrategy[]` (lightweight) plus the `addedStrategyReturnsLookup` +
 * `addedStrategyMetadataLookup` maps constructed from `payload.strategies`. The
 * composer NEVER hand-rolls a `StrategyForBuilder`-shaped object at the call
 * site (no pre-casting, no inline disclosure-tier literals). The former
 * holdings snapshot path (the symbol-keyed builder + its alias collapse) was
 * removed here — no aliasing source reaches the engine any more.
 *
 * Pitfall 1 — `computeScenario().equity_curve` returns cumulative RETURN
 * (e.g. 0.18 = +18%). The composer converts to cumulative WEALTH (start
 * at 1.0) via `toWealth` before passing it to ScenarioFactsheetChart, which
 * derives the drawdown series internally from that wealth curve (the prior
 * USD-scale-for-DrawdownChart step was dropped in Phase 38-03).
 *
 * M4 — the live strip's figures come from `payload.liveBaselineMetrics` (SSR-lifted
 * in Plan 03) and cover the whole record. The "vs current allocation" comparisons do not
 * read it: `currentAllocationOver` reads the keys over the scenario's own period.
 *
 * M3 — when `holdingsSummary.length === 0` AND no strategies have been
 * added yet, render the EmptyState dual-CTA layout. Once the user adds
 * a strategy via the empty-state Browse drawer, the gate falls through
 * and the composer body renders with an empty live baseline.
 *
 * M5 — multi-venue caveat tooltip on composition rows where the symbol
 * is shared across venues (e.g. BTC@binance + BTC@okx), a presentational cue
 * derived from `holdingsSummary`. It no longer feeds the engine: the
 * symbol-keyed holdings return merge was removed with the snapshot path
 * (Phase 63 ENGINE-01).
 *
 * Plan 07 wires `onCommitRequested` to the actual ScenarioCommitDrawer +
 * POST /api/allocator/scenario/commit. This plan ships the Commit BUTTON
 * (sticky-footer right CTA) but routes the click to the callback prop.
 */

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  blendRecordPeriods,
  buildDateMapCache,
  computeScenario,
  type ComputedMetrics,
  type DailyPoint,
  type StrategyForBuilder,
} from "@/lib/scenario";
import { buildScenarioPeerRankRequest } from "@/lib/scenario-peer-request";
import {
  type FigureState,
  coveredDays,
  figureRecord,
  gateAnnualized,
  gateDelta,
  gateRollingWindow,
  gatedValue,
  isUnderOneYear,
  shortTrackNote,
  shorterSpan,
  widenedShortNote,
  widenedWithheldReason,
  withheldReason,
} from "@/lib/figure-gate";
import { ROLL_WINDOW_1Y_DAYS } from "@/lib/factsheet/rolling";
import { buildFactsheetHref } from "@/lib/factsheet/origin";
import { sampleBasisRatios } from "@/lib/sample-basis-ratios";
import { blendPeriodsPerYear, type SeriesState } from "@/lib/closed-sets";
import {
  coverageSpanOf,
  covers,
  defaultWindowFor,
  intersectionOf,
  outlierIdsFor,
  unionOf,
  type CoverageSpan,
  type CoverageWindow,
} from "@/lib/scenario-window";
import {
  diffDays,
  localMidnight,
  localMidnightToday,
  parseIsoDay,
} from "@/lib/dateday";
import type {
  OwnBookDeltaPayload,
  PeerPercentilePayload,
  ScenarioMandatePayload,
} from "@/lib/factsheet/types";
import { normalizeDailyReturns } from "@/lib/portfolio-math-utils";
import { parseReturnsUnit, withUnit } from "@/lib/factsheet/returns-unit";
import { readTinyBaseDays } from "@/lib/tiny-base-flag";
import { foldWeekends, parseWeekendMarket, type WeekendMarket } from "@/lib/weekend-market";
import { ReturnsUnitChip } from "@/components/strategy/ReturnsUnitChip";
import { deriveBlendPanels } from "@/lib/scenario-blend-adapter";
import {
  computeDiversification,
  alignConstituentReturns,
  TOO_SIMILAR_THRESHOLD,
} from "@/lib/diversification";
import { CorrelationHeatmap } from "@/components/portfolio/CorrelationHeatmap";
import { ReturnHistogram } from "@/components/charts/ReturnHistogram";
import { ReturnQuantiles } from "@/components/charts/ReturnQuantiles";
import { RollingMetrics } from "@/components/charts/RollingMetrics";
import { RollingVolatilityChart } from "@/components/charts/RollingVolatilityChart";
import { RollingSortinoChart } from "@/components/charts/RollingSortinoChart";
import { SegmentedControl } from "@/components/strategy-v2/SegmentedControl";
import { PartialDataBanner } from "@/components/strategy-v2/PartialDataBanner";
import { Card } from "@/components/ui/Card";
import { Term } from "@/components/ui/Term";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { InfoBanner } from "@/components/ui/InfoBanner";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { methodologyLine, shortestHistoryName } from "@/lib/scenario-history";
import { MAX_LEVERAGE, sanitizeLeverageMap } from "@/lib/leverage";
// Phase 152 SCEN-03 — `formatNumber` joins the pair already in use here for the
// row-detail panel's Sharpe (HoldingDetail precedent: same module, same null
// semantics as formatPercent — both return "—" for null/non-finite, so the panel
// never needs an inline toFixed and can never render a fabricated 0.00).
import { formatCurrency, formatDay, formatMonth, formatNumber, formatPercent } from "@/lib/utils";
// Phase 151 AUM-01 — the ONE money kit for NEW surfaces on this screen
// (150-UI-SPEC / PATTERNS Correction 4): `isValidDollar` is the shared [0, 1e12)
// bound and `formatUsd` the shared whole-dollar renderer (null → "—", never $0).
// Deliberately NOT the file-local `formatCurrency` — a second money formatter on
// a money surface is forbidden. Existing formatCurrency sites are left alone
// (surgical change; migrating them is not this plan's job).
import { isValidDollar, formatUsd } from "@/lib/dollar-validation";
import { captureToSentry } from "@/lib/sentry-capture";
import { Button } from "@/components/ui/Button";
import {
  computeHoldingsFingerprint,
  defaultDraftFromHoldings,
  deriveMembershipFromGate,
  isDraftDrifted,
  MAX_MEMBER_KEY_IDS,
  scenarioDraftCodec,
  setLeverageOverrides,
  setMemberKeyIds,
  type AddedStrategy,
  type ScenarioDraft,
} from "../lib/scenario-state";
import { useScenarioState } from "../hooks/useScenarioState";
import {
  buildAddedOnlySet,
  buildPerKeyStrategyForBuilderSet,
  mergeAddedIntoPerKeySet,
} from "../lib/scenario-adapter";
import { capitalByKeyId } from "@/lib/holding-equity";
import {
  buildKeyTrustClause,
  capitalizeFirst,
  holdingsByRef,
  keyCapitalRows,
  keyStateMapsOf,
  pnlMissingSentence,
  priceGapSentence,
  summarizeLiveHoldings,
  type LiveHoldingsSummary,
} from "../lib/live-holdings-summary";
import {
  solveLeverageForMaxDD,
  type SolveLeverageResult,
} from "../lib/solve-leverage";
import { KpiStrip, type KpiStripMetrics } from "./KpiStrip";
import { isKnownRebuildReason } from "./EquityHistoryRebuilding";
// `toWealth` stays (the scenario wealth series builder, imported from
// ../widgets/performance/EquityChart); EquityChart +
// DrawdownChart are no longer rendered here — Phase 38-03 swaps the composer's
// two chart call sites to the factsheet-backed ScenarioFactsheetChart (PARITY-01).
// The Overview EquityChartWidget keeps the legacy EquityChart render (out of scope).
import { toWealth } from "../widgets/performance/EquityChart";
import { ScenarioFactsheetChart } from "../widgets/performance/ScenarioFactsheetChart";
import { StrategyBrowseDrawer } from "./StrategyBrowseDrawer";
import { ContributionWizardOverlay } from "./ContributionWizardOverlay";
import { CustomRangePicker } from "./CustomRangePicker";
import { BlendHeader } from "./BlendHeader";
import { CoverageStateChip } from "./CoverageStateChip";
import type { CoverageState } from "./CoverageStateChip";
// Phase 152 SCEN-02 — the SHARED ownership chip (152-04), not a local span:
// the browse drawer's own rows render this same leaf, and two hand-rolled
// chips for one claim drift.
import { YoursChip } from "./YoursChip";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { TrustTierLabel } from "@/components/strategy/TrustTierLabel";
import type { ProvenanceTier } from "@/lib/design-tokens/trust-tier";
import { deriveProvenance } from "../lib/provenance";
import { liveBookFigures } from "../lib/book-figures";
import { calendarFigures, currentAllocationOver } from "../lib/calendar-figures";
import { constituentCell, constituentFigure, parseConstituentRecord, UNKNOWN_CONSTITUENT_FIGURE, type ConstituentFigure, type SettledMetrics } from "../lib/constituent-figure";
import { CoverageTimeline } from "./CoverageTimeline";
import { DefaultChangeNote } from "./DefaultChangeNote";
import { ProvenanceNote } from "./ProvenanceNote";
import { BridgeDrawer } from "./BridgeDrawer";
import { ScenarioCommitDrawer } from "./ScenarioCommitDrawer";
import { ScenarioFooter } from "./ScenarioFooter";
import { formatFixedSigned, signTone } from "@/lib/factsheet/display-sign";
import { ScenarioFlaggedHoldingsList } from "../ScenarioFlaggedHoldingsList";
import { ScenarioBenchmarkSection } from "./ScenarioBenchmarkSection";
import { StressVarSection } from "./StressVarSection";
import {
  btcLevelsFromCloses,
  parseBtcCloses,
  type BtcCloses,
} from "../lib/scenario-benchmark";
import { MonteCarloSection } from "./MonteCarloSection";
import { WeightOptimizerSection } from "./WeightOptimizerSection";
import type {
  EquityHistoryRebuildReason,
  MyAllocationDashboardPayload,
} from "@/lib/queries";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { degradeSegments, type DegradeId } from "@/lib/degrade-warnings";
import { ANALYTICS_UPDATING_LINE } from "@/lib/status-surface-copy";
import {
  apiKeyLabelById as buildApiKeyLabelById,
  dataSourceLabel,
} from "@/lib/api-key-label";
import type { AllocatorMandateForFit } from "../lib/mandate-fit";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * R4 — leverage v1 bounds. No shorting (L ≥ 0); a 10× ceiling keeps the
 * projection in a sane range. The single source of truth is the shared leverage
 * contract in `@/lib/leverage` (D5, Phase 90.5) — consumed by the composer's
 * fail-loud change handler, the CompositionList input, the LEV-02 rehydrate
 * sanitizer, and the factsheet recompute alike, so no derivation can diverge.
 */

/**
 * WR-01 — debounce window (ms) for the peer-rank fetch effect. Rapid weight /
 * leverage edits each shift the rounded engine-metric triple; coalescing them
 * over this window means only the SETTLED blend issues a `POST
 * /api/scenario/peer-rank`, capping egress and preserving the probe-resistance
 * budget the 60/min `scenarioPeerLimiter` is sized for. 350ms is below the
 * perceptible-lag threshold for a derived read-only panel.
 */
const PEER_RANK_DEBOUNCE_MS = 350;

/**
 * GRAPH-03 — single source of truth for the rolling-window set: maps each
 * trading-day window length (63/126/252) to its human label. Drives BOTH the
 * SegmentedControl options and the below-floor empty-banner copy ("…for the
 * {label} rolling window."), so the window set and its labels can never drift
 * between the two. The window itself stays the trading-day count everywhere
 * the math runs.
 */
const WINDOW_LABEL: Record<number, string> = {
  63: "3M",
  126: "6M",
  252: "12M",
};

/**
 * 194 D-14 (founder, 2026-11-07): the toggle's one added option, a 365-CALENDAR-day
 * window (plan 23's `rollingCalendarStats`), never a 365-row window. Its id is a string
 * that cannot be read as a 63/126/252 row count, so `rollingWindow` is a row count OR
 * this id. Kept out of `WINDOW_LABEL`, whose three labels and the 63/126/252 windows
 * stay as they are.
 */
const ROLLING_1Y_ID = "365D";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * retro audit (type-design-analyzer): ScenarioCommitDiff was a single
 * interface with every field optional, so the downstream
 * ScenarioCommitDrawer + RPC adapter had no compile-time guarantee that
 * a `voluntary_remove` diff carried `holding_ref` or that a
 * `voluntary_add` diff carried `strategy_id`. A discriminated union on
 * `kind` lets the consumer narrow exhaustively and surfaces missing-
 * field bugs at the type seam instead of at runtime.
 *
 * pr189-followup H5 (type-design-analyzer HIGH/9) — fields aligned to the
 * Zod wire contract at src/app/api/allocator/scenario/commit/route.ts so
 * a diff that type-checks client-side WILL pass server validation:
 *   - BridgeRecommendedDiff: holding_ref is REQUIRED (NOT NULL on the SQL
 *     side per migration 20260516160600).
 *   - VoluntaryModifyDiff: percent_allocated added as the canonical
 *     percent encoding alongside the legacy new_weight (Migration 128
 *     removed the SQL-side fallback; the route accepts either).
 *   - VoluntaryRemoveDiff: rejection_reason narrowed from `string?` to
 *     `RejectionReason` (the enum exported from @/lib/bridge-outcome-schema)
 *     so a non-enum value can't slip through the type seam.
 *   - effective_date added to all members (z.string().date().optional()).
 *   - note narrowed to `string | null | undefined` matching z.nullish().
 *
 * Optional fields (rejection_reason, percent_allocated, note) remain
 * optional because they are filled in by the drawer's per-row inputs
 * AFTER the diff is constructed; the composer hands the partial diff to
 * the drawer where the user completes it.
 */
import type { RejectionReason } from "@/lib/bridge-outcome-schema";

interface ScenarioCommitDiffBase {
  size_at_decision_usd: number;
  /** ISO date (YYYY-MM-DD). Optional — server defaults to now() when absent. */
  effective_date?: string;
  /** Optional free-text note (max 2000 chars). Per-row drawer input. */
  note?: string | null;
}

export interface VoluntaryRemoveDiff extends ScenarioCommitDiffBase {
  kind: "voluntary_remove";
  holding_ref: string;
  /** Required for voluntary_remove. Collected by ScenarioCommitDrawer. */
  rejection_reason?: RejectionReason;
}

export interface VoluntaryAddDiff extends ScenarioCommitDiffBase {
  kind: "voluntary_add";
  strategy_id: string;
  /** Required for voluntary_add (0..100). Collected by ScenarioCommitDrawer. */
  percent_allocated?: number;
}

export interface VoluntaryModifyDiff extends ScenarioCommitDiffBase {
  kind: "voluntary_modify";
  holding_ref: string;
  /** Legacy 0..1 fraction. Server-side accepts either this OR percent_allocated. */
  new_weight?: number;
  /** Canonical 0..100 percent. Post-Migration-128 the RPC reads ONLY this field;
   *  the route imperatively normalises new_weight → percent_allocated when needed. */
  percent_allocated?: number;
}

export interface BridgeRecommendedDiff extends ScenarioCommitDiffBase {
  kind: "bridge_recommended";
  /** REQUIRED — the holding being substituted out. NOT NULL on the SQL side
   *  per migration 20260516160600; without it the route rejects with 400. */
  holding_ref: string;
  strategy_id: string;
  /** Required for bridge_recommended (0..100). Collected by ScenarioCommitDrawer. */
  percent_allocated?: number;
}

export type ScenarioCommitDiff =
  | VoluntaryRemoveDiff
  | VoluntaryAddDiff
  | VoluntaryModifyDiff
  | BridgeRecommendedDiff;

/**
 * pr189-followup H6 (type-design-analyzer HIGH/8) — narrower union for the
 * composer→drawer hand-off. The wider four-arm `ScenarioCommitDiff` is the WIRE
 * contract for the server, not the producer contract for the composer.
 *
 * Read-only-tokens model: live holdings are FIXED context — they cannot be
 * toggled off or reweighted — so the composer no longer emits voluntary_remove
 * or voluntary_modify. The ONLY diff `handleCommit` produces is voluntary_add
 * (for an added strategy). (Prior revisions produced voluntary_remove on a
 * holding toggle-off and voluntary_modify on a holding reweight; both controls
 * were removed with the per-token UI.)
 *
 * The drawer still consumes the full `ScenarioCommitDiff[]` because it has to
 * render and submit any kind (including future kinds wired by other producers).
 * The seam is producer-side narrowness, not consumer-side narrowness.
 */
export type ComposerProducedDiff = VoluntaryAddDiff;

/**
 * Phase 23 / PERSIST-02 — a saved-scenario row as it arrives from the
 * `/api/allocator/scenario/saved` list / DB row. The `draft` is the persisted
 * JSONB blob; the composer decodes it through `scenarioDraftCodec` (never a
 * bare cast — M-0153) before hydrating, so an older-format (`reset`) blob shows
 * an honest notice and a newer-version (`readonly`) blob blocks edits.
 */
export interface SavedScenarioRow {
  id: string;
  name: string;
  /** The persisted draft JSONB. Decoded through the codec, NOT cast. */
  draft: unknown;
}

export interface ScenarioComposerProps {
  payload: MyAllocationDashboardPayload;
  allocatorId: string;
  allocatorMandate: AllocatorMandateForFit | null;
  /**
   * Phase 23 / PERSIST-02 — the saved-scenarios list (a later plan) registers
   * to receive the composer's imperative Open handler. Calling it with a saved
   * row decodes the row's draft through the codec trichotomy and hydrates
   * (ok / readonly) or shows an honest notice (reset). Optional — when absent
   * the composer simply never receives an Open request.
   */
  onRegisterOpen?: (open: (row: SavedScenarioRow) => void) => void;
  /**
   * Phase 23 / PERSIST-03 — fired after a scenario Save (POST) or Update (PUT)
   * succeeds, so a host that renders the saved-scenarios list (Plan 05) can
   * refetch and stay consistent. Optional — absent hosts simply don't refetch.
   */
  onScenarioSaved?: () => void;
  /**
   * Phase 116 / ADDALLOC-01 — the host (AllocationsTabs) registers to receive
   * an imperative open-Browse handler. Calling it opens this composer's
   * StrategyBrowseDrawer — the dispatch for the context-aware header
   * "+ Strategy" button, which lives in the host, not the composer. Mirrors the
   * `onRegisterOpen` seam. Optional — when absent the composer simply never
   * hands out its Browse-open handle.
   */
  onRegisterOpenBrowse?: (open: () => void) => void;
  /**
   * Phase 116 / ADDALLOC-01 — fired when the Browse drawer closes back to the
   * composer surface, so the host can restore focus to the "+ Strategy" trigger.
   * Deliberately NOT fired on the `onAddOwn` wizard handoff (a modal-to-modal
   * transition, not a close). Optional — absent hosts keep their focus behavior.
   */
  onBrowseClosed?: () => void;
  /**
   * Phase 116 review WR-01 — fired on the Browse → "Add your own" handoff
   * (onAddOwn): Browse closes and the contribute wizard opens. This is a
   * modal-to-modal transition that deliberately does NOT fire onBrowseClosed
   * (see above), so the host cannot otherwise observe it. A host that returns
   * focus to a header trigger on a header-initiated Browse close uses this to
   * disarm that pending focus-return, so a LATER in-composer Browse close does
   * not steal focus to the trigger. Optional — absent hosts keep their behavior.
   */
  onBrowseHandoff?: () => void;
  /** Legacy callback API. When `useInternalCommitDrawer === false`, the
   *  composer fires this callback INSTEAD of opening its own
   *  ScenarioCommitDrawer — host owns the commit-confirmation surface.
   *  When `useInternalCommitDrawer === true` (default), the composer
   *  opens its internal drawer and does NOT fire this callback, avoiding
   *  the dual-drawer stack the previous (always-fire-both) code created
   *  whenever a host wired `onCommitRequested` to also open a modal. */
  onCommitRequested?: (diffs: ScenarioCommitDiff[]) => void;
  /** Review-pass P2 fix. Defaults to `true` — composer opens its own
   *  ScenarioCommitDrawer (Plan 07 wiring). Set `false` to delegate the
   *  commit gesture to the host via `onCommitRequested` and suppress the
   *  internal drawer entirely (legacy / forward-compat API for tests
   *  and future hosts that prefer to own the commit UI). */
  useInternalCommitDrawer?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * M4 — adapt `payload.liveBaselineMetrics` (SSR-lifted in Plan 03 with custom
 * field names: ytdTwr / sharpe / maxDd / avgRho / equity / drawdown) into a
 * `ComputedMetrics`-shaped object so KpiStrip can index it by `twr` /
 * `sharpe` / `max_drawdown` / `avg_pairwise_correlation`.
 *
 * The shape conversion is purely a key rename — no math, no recomputation.
 * computeScenario is NOT invoked here; that's the whole point of M4.
 *
 * NEW-C18-09 (B1, audit-2026-05-07): `equity_curve` is left EMPTY here on
 * purpose. The producer convention for `ComputedMetrics.equity_curve` is
 * cumulative-RETURN form (0.18 = +18%), but `baseline.equity` is already
 * in cumulative-WEALTH form (the SSR producer converted via `value + 1`).
 * Stuffing the wealth-form array into the return-form field would silently
 * mis-scale any future chart that reads `ComputedMetrics.equity_curve`
 * directly. The chart pipeline already consumes `scenarioWealthSeries`
 * (composer-level, post-`toWealth()`) separately, so this field is dead
 * weight on the live-baseline path — better empty than mis-typed.
 */
function liveBaselineToComputedMetrics(
  baseline: MyAllocationDashboardPayload["liveBaselineMetrics"] | null | undefined,
): ComputedMetrics {
  // WR-05 (Phase 21 review): the type says liveBaselineMetrics is non-optional,
  // but this component receives `payload` prop-drilled across a "use client"
  // boundary + a runtime cast (see the `payload as ...` coercion below), so a
  // stale client cache or a partial SSR payload could omit it or send a null
  // equity array. Defensively default to an empty-but-valid ComputedMetrics so
  // a missing baseline degrades (empty strip + delta) instead of throwing
  // `Cannot read properties of undefined` and crashing the whole Scenario tab.
  const eq = baseline?.equity ?? [];
  return {
    n: eq.length,
    twr: baseline?.ytdTwr ?? null,
    cagr: null,
    volatility: null,
    sharpe: baseline?.sharpe ?? null,
    sortino: null,
    max_drawdown: baseline?.maxDd ?? null,
    max_dd_days: null,
    correlation_matrix: null,
    avg_pairwise_correlation: baseline?.avgRho ?? null,
    equity_curve: [],
    effective_start: eq[0]?.date ?? null,
    effective_end: eq[eq.length - 1]?.date ?? null,
  };
}

/** The live side of a comparison that cannot be made: every figure empty. */
const NO_CURRENT_ALLOCATION: KpiStripMetrics = {
  ...liveBaselineToComputedMetrics(null),
  ytd_twr: null,
  max_drawdown_12m: null,
};

/**
 * Phase 57 Plan 03 (POLISH-02) — the minimal honest reason a SELECTED strategy
 * is coverage-auto-excluded from the current window. Derived from its span vs
 * the window: an ended strategy (`span.last < window.end`) reads "ends {Mon
 * YYYY} — outside window"; a ragged-head one (`span.first > window.start`) reads
 * "starts {Mon YYYY} — outside window"; a strategy with NO data (null span)
 * reads "no data — outside window". Real text (never color-only). Kept MINIMAL —
 * the rich three-state chips / gantt are Phase 58.
 */
function coverageDropReason(
  span: CoverageSpan | null,
  window: CoverageWindow,
): string {
  if (!span) return "no data — outside window";
  if (span.last < window.end) {
    return `ends ${formatMonth(span.last)} — outside window`;
  }
  if (span.first > window.start) {
    return `starts ${formatMonth(span.first)} — outside window`;
  }
  return "outside window";
}

/** The include-cost of narrowing the window to re-admit an auto-excluded row. */
interface IncludeCost {
  /** The exact window to apply so the strategy becomes a member. The disclosed
   *  date(s) are read from here (`target.start` / `target.end`) at the label
   *  call sites — no duplicate fields. */
  target: CoverageWindow;
  /**
   * Which window bound(s) actually move when the strategy is re-admitted. The
   * label MUST phrase the disclosed date(s) to agree with this (WR-01/WR-02):
   * `"end"` (tail-ragged, the window shortens to a new end), `"start"`
   * (head-ragged, the window start moves forward), or `"both"` (ragged on both
   * ends — both bounds are named so the `{N} mo` cost reconciles with the dates).
   */
  movedBound: "start" | "end" | "both";
  /** Whole-month cost of the narrow vs the current window (the `−{N} mo`). */
  months: number;
}

/**
 * Phase 58 (COVERAGE-04) — the cost of INCLUDING a coverage-auto-excluded
 * strategy: narrow the current window to the intersection that re-admits it, and
 * disclose that cost (the moved bound + whole-month delta) BEFORE applying.
 *
 * The target window is `intersectionOf([currentWindow-as-span, strategySpan])` —
 * the bound math is DELEGATED to scenario-window.ts (Rule 2: never hand-roll
 * min/max interval math over date strings). `movedBound` names which bound(s)
 * actually move so the caller can phrase the disclosure honestly (WR-01/WR-02):
 * a tail-ragged strategy moves the `end` only (window shortens to a new end), a
 * head-ragged strategy moves the `start` only (window start slides forward — NOT
 * a shortening of the end), and a both-ends-ragged strategy moves `both` (the
 * label names both dates so `{months}` reconciles against what is shown).
 * `{months}` = the whole-month cost across ALL moved bounds (head-forward days +
 * tail-back days, summed then folded: round-to-nearest, floored at 1 when the
 * delta is > 0 but < 1 month — A3).
 *
 * Returns `null` when the strategy has no data (null span) or the intersection is
 * empty (`intersectionOf === null`) — there is then no window that re-admits it,
 * so no include button is offered. Never mutates its inputs; string compare only.
 */
function includeCostFor(
  span: CoverageSpan | null,
  window: CoverageWindow,
): IncludeCost | null {
  if (!span) return null;
  const target = intersectionOf([
    { first: window.start, last: window.end },
    span,
  ]);
  if (!target) return null;

  const startMoved = target.start !== window.start;
  const endMoved = target.end !== window.end;
  // No bound moved → the strategy already covers the window (not auto-excluded);
  // there is nothing to include.
  if (!startMoved && !endMoved) return null;

  // Which bound(s) actually moved. The label phrases the disclosed date(s) to
  // match this so the shown date and the `−{N} mo` cost always reconcile
  // (WR-01: a head-ragged strategy moves the START, never the end; WR-02: a
  // both-ends-ragged strategy names BOTH dates against the two-ended cost).
  const movedBound: IncludeCost["movedBound"] =
    startMoved && endMoved ? "both" : endMoved ? "end" : "start";

  // Net whole-month cost across the moved span. The narrowed window is
  // [target.start, target.end] ⊆ [window.start, window.end]; the total shrink is
  // the head shift + the tail shift, summed as calendar days then folded to
  // whole months. Timezone-free via parseIsoDay + diffDays (never new Date(iso)).
  const oldStart = parseIsoDay(window.start);
  const oldEnd = parseIsoDay(window.end);
  const newStart = parseIsoDay(target.start);
  const newEnd = parseIsoDay(target.end);
  let shrinkDays = 0;
  if (oldStart && newStart) shrinkDays += diffDays(oldStart, newStart); // head pulled forward (≥ 0)
  if (oldEnd && newEnd) shrinkDays += diffDays(newEnd, oldEnd); // tail pulled back (≥ 0)

  // Fold days → whole months: round to nearest, but floor at 1 when the shrink is
  // > 0 but rounds to 0 (a sub-month narrow still costs "1 mo" honestly — A3).
  const AVG_DAYS_PER_MONTH = 30.437;
  let months = Math.round(shrinkDays / AVG_DAYS_PER_MONTH);
  if (months === 0 && shrinkDays > 0) months = 1;

  return { target, movedBound, months };
}


/**
 * WR-05 (Phase 29 review) — book-returns boundary normalizer.
 *
 * `StrategyAnalytics.daily_returns` is TYPED as a year-keyed nested record
 * (`Record<string, Record<string, number>>`, types.ts:304) but the runtime
 * payload from queries.ts SOMETIMES surfaces it as a flat `DailyPoint[]`. A bare
 * `raw as unknown as DailyPoint[]` cast silently dropped the nested shape to
 * `[]` (the book strategy's REAL returns warm-up-gated out of the projection,
 * no signal). Delegate to the CANONICAL `normalizeDailyReturns` so this book
 * trust boundary and the lazy `/api/strategies/[id]/returns` route boundary
 * parse the column through ONE tested parser and cannot drift — it handles
 * array + flat-dict + nested year-record (reconstructing `YYYY-MM-DD` from
 * `MM-DD` inner keys, which a hand-rolled `Object.values` flatten dropped the
 * year off of), validates every point, and date-sorts.
 *
 * Returns the normalized `DailyPoint[]`, or `null` ONLY when `raw` is absent —
 * the caller's `?? lazy ?? []` chain depends on `null` (NOT `[]`, which would
 * short-circuit `??`) to fall through to the lazily-fetched series.
 */
function normalizeBookReturns(raw: unknown): DailyPoint[] | null {
  if (raw == null) return null;
  const normalized = normalizeDailyReturns(raw);
  // Fail-loud (Rule 12): a NON-array raw that yields zero usable points is a
  // genuine shape regression (a primitive, or an object with no finite
  // returns) — surface it instead of silently feeding [] into the projection.
  // An empty/short array is a legitimate "no data yet", so it stays quiet.
  if (normalized.length === 0 && !Array.isArray(raw)) {
    console.warn(
      "[ScenarioComposer] book daily_returns has an unexpected shape; degraded to [] (WR-05)",
      { rawType: typeof raw },
    );
  }
  return normalized;
}

/**
 * Phase 147 / SCEN-01 — the `series_state` trust-boundary narrowing, shared by
 * BOTH supply lines (the lazy `/api/strategies/[id]/returns` body and the book
 * payload row). ONE function so the two paths cannot drift into disagreeing
 * about what an empty series means (147-UI-SPEC §3 / SC2).
 *
 * Additive-field tolerance, exactly the BLEND-01 idiom the asset_class parse
 * uses: accept ONLY the two literals that change the render, and collapse
 * everything else — absent (a stale deploy that predates the widening), null,
 * or malformed — to the conservative "available", which renders no chip and no
 * note. Never a throw (a degraded field must not take down the composer), and
 * never a FALSE "Syncing" (a permanent spinner is the exact class Phase 142
 * exists to kill).
 *
 * ⛔ This never inspects the series itself: an EMPTY returns array cannot
 * distinguish "still computing" from "terminal absence", so the client does not
 * get a vote — the server owns the discriminator.
 */
function narrowSeriesState(raw: unknown): SeriesState {
  return raw === "computing" || raw === "empty" ? raw : "available";
}

/**
 * Phase 162 / HONEST-05 — what the composer knows about a drawer-added leg's
 * headline metric pair. THREE values, because there are three different things
 * to know and only two of them are facts about the strategy:
 *
 *   · id ABSENT from the map      → "pending". Nobody has answered yet.
 *   · `{cagr, sharpe}` (may be    → "settled". The route ANSWERED. Nulls here
 *     both null)                    are the route withholding a non-rankable
 *                                   row (`isRankableAnalyticsRow`) — a fact
 *                                   about the STRATEGY, and the only state that
 *                                   earns the "no computed metrics" claim.
 *   · `"unavailable"`             → the SEAM failed. A non-ok response (which
 *                                   includes our own route's 500 select-error
 *                                   arm), a network throw, or a malformed body.
 *
 * ⭐ The third value exists because collapsing it into the settled pair made the
 * app state a falsehood: a wedged PostgREST (a documented recurring failure mode
 * here) would 500 every leg, and the panel would tell the viewer that three
 * other people's strategies have no computed metrics — while their factsheets,
 * one click away, show full CAGR and Sharpe. A failure to KNOW is not a settled
 * absence of the thing; it is an absence of the ANSWER, and the copy must
 * attribute nothing to the strategy. The series half of the very same response
 * already draws this line (see the `!r.ok` throw in `fetchAddedReturns`, which
 * deliberately leaves `addedReturnsById[id]` undefined because a non-ok response
 * "is a FAILURE, not a genuine empty"); this type is what lets the metrics half
 * agree with it instead of contradicting it about the same HTTP response.
 */
type AddedMetricsEntry =
  | SettledMetrics
  | "unavailable";

/** The render-facing projection of the above (see `AddedMetricsEntry`). */
type AddedMetricsState = "pending" | "settled" | "unavailable";

/**
 * Phase 167.1 AUMTRUST — the composer's rendering of the ONE clause that names
 * the parts of the live-holdings total sourced from keys needing attention and
 * from keys whose sync status is unknown, lower-case, e.g.
 * `includes $12,345 from keys needing attention`.
 *
 * One builder, so the standalone sentence beside the AUM field and the clause
 * nested in the override note cannot word the same fact two ways, and (review
 * round 2 WR-05) the Open Positions footer words it the same way too: the
 * wording lives in `buildKeyTrustClause`. The composer supplies only its own
 * renderer: `formatUsd`, the whole-dollar renderer the AUM figure uses, signed
 * as it comes (D-07), and "value" per "holding", because a spot holding's
 * missing figure is not a P&L.
 *
 * D-06 (b), founder answer 2026-09-24: the composer also passes D-20's `$Y`
 * (`excludedUntrusted`), so the same one clause says what the modelled-book
 * narrowing left OUT of the total ("excludes $Y from keys needing
 * attention"). Open Positions passes no such part and is unchanged.
 *
 * Review round 3 WR-01 (2026-09-24): it also passes `excludedUnknownStatus`,
 * dropped dollars whose key the key list does not carry (an unsupported
 * exchange), so they are named ("excludes $Z from keys with an unknown sync
 * status") instead of vanishing.
 *
 * Phase 167.1.2 SC-4: it also passes `excludedTrusted`, dropped dollars from a
 * trusted key with no return series yet, which until then landed in no part
 * at all ("excludes $X from connected keys with no return history yet").
 *
 * Review C2 WR-03: and `excludedNotConnected`, dropped dollars from a key that
 * is not in the payload's eligible set (disconnected or inactive), which
 * until then were called connected keys ("excludes $X from keys that are not
 * connected").
 */
function buildUntrustedAumClause(summary: LiveHoldingsSummary): string {
  return buildKeyTrustClause(
    summary.untrusted,
    summary.unknownStatus,
    {
      amount: formatUsd,
      missing: "value",
      unit: ["holding", "holdings"],
    },
    summary.excludedUntrusted,
    summary.excludedUnknownStatus,
    summary.excludedTrusted,
    summary.excludedNotConnected,
  );
}

/** The canonical connection-failure copy — honest for a genuine network drop
 *  (the `catch` path) or an opaque non-400 server failure. */
const SAVE_ERROR_GENERIC =
  "Couldn't save this scenario. Check your connection and try again.";

/**
 * Phase 151 AUM-03 — the AUM-zero commit refusal, in two variants.
 *
 * A refusal is only useful if the remedy it names EXISTS. The string these
 * replaced offered two remedies, and BOTH were lies:
 *   • the live-holding toggle — that control was DELIBERATELY never built
 *     (CONSTIT-03: live holdings are read-only context; every interactive
 *     gesture lives on added-strategy rows). The user could search the screen
 *     forever and never find it.
 *   • the connect-a-key instruction — the founder hit this refusal with FOUR
 *     venues already connected, so it was not just useless, it was false about
 *     the state of their account.
 *
 * Both phrasings are permanent never-strings on this surface and are asserted
 * absent by a repo grep-gate (AUM-03), which is why this comment paraphrases
 * them rather than quoting them. Both variants below name only real
 * affordances: the AUM input this phase adds, plus the "From my book" segment
 * in the variant used when that segment actually renders (`canEnterBook`).
 * Kept as module consts so the copy is pinned in ONE place and the tests can
 * assert it by equality.
 */
const AUM_REFUSAL_NO_BOOK =
  "Can't record a scenario commit: scenario AUM is not set. Set scenario AUM before submitting.";
const AUM_REFUSAL_BOOK_REACHABLE =
  'Can\'t record a scenario commit: scenario AUM is not set. Set scenario AUM, or switch to "From my allocation", before submitting.';

/** A single zod issue as it arrives in the save route's 400 body
 *  (`{ error: "Invalid request body", issues }` — saved/route.ts:102-106). */
type SaveIssue = { code?: string; path?: (string | number)[] };

/**
 * CF-02 — the ONE save-error copy mapper (mirrors the `dataSourceLabel`
 * one-small-pure-helper idiom; no inline per-site string logic across the four
 * save sites). The over-cap failure is a 400 whose zod `issues` carry a
 * `too_big` entry on the `memberKeyIds` path (the count exceeded
 * MAX_MEMBER_KEY_IDS). That path was previously swallowed by the generic
 * `!res.ok` branch, so an allocator over the cap saw a misleading "check your
 * connection" message. Special-case ONLY that shape — honest copy naming the
 * real ceiling (interpolated from the const, never a hard-coded literal) — and
 * fall back to the generic string for every other failure. Scope-tight: a 400
 * whose issues do not touch `memberKeyIds` still gets the generic copy.
 */
function saveErrorMessage(status: number, issues?: SaveIssue[]): string {
  if (status === 401) return "You are signed out. Sign in again in another tab, then save.";
  if (status === 400 && Array.isArray(issues)) {
    const overCap = issues.some(
      (iss) =>
        iss?.code === "too_big" &&
        Array.isArray(iss.path) &&
        iss.path.includes("memberKeyIds"),
    );
    if (overCap) {
      // IN-9: memberKeyIds is GATE-DERIVED from the allocator's connected
      // exchange keys — it is NOT a set the allocator picks inside the
      // composer, so "remove some sources" pointed at a control that does not
      // exist here. The honest remediation is disconnecting an unused exchange
      // connection. Ceiling stays interpolated from the const, never literal.
      return `This scenario spans more than ${MAX_MEMBER_KEY_IDS} connected exchange keys — the current save limit. Disconnect an unused exchange connection and try again.`;
    }
  }
  return SAVE_ERROR_GENERIC;
}

/**
 * Defensively read the zod `issues` array off a failed save response. The body
 * may not be JSON (proxy error page, truncated stream) — on any parse failure
 * return `undefined` so `saveErrorMessage` falls back to the generic copy.
 */
async function readSaveIssues(res: Response): Promise<SaveIssue[] | undefined> {
  try {
    const body: unknown = await res.json();
    if (
      body &&
      typeof body === "object" &&
      Array.isArray((body as { issues?: unknown }).issues)
    ) {
      return (body as { issues: SaveIssue[] }).issues;
    }
  } catch {
    // Non-JSON / truncated body — generic copy is honest here.
  }
  return undefined;
}

/**
 * LEV-02 (round-2 M-2) — belt-and-suspenders at the Save fold: drop any leverage
 * entry whose ref the draft no longer contains, so a stranded multiplier (a
 * removed leg that slipped past the handleRemoveAdded purge, or any other
 * lifecycle gap) can never persist into `leverageOverrides`. A ref is "current"
 * iff it is an added strategy OR carries a toggle/weight entry — every live-book
 * holding seeds both, so this keeps legit book-leg and added-leg leverage while
 * dropping genuinely-removed/stale refs. The engine reads leverage only for
 * iterated legs anyway, so this changes no projection — it only keeps the SAVED
 * blob honest.
 *
 * WEIGHTS-02 (Phase 112, Pitfall 1) — `eligiblePerKeyIds` extends the keep-set
 * with the currently-eligible per-key `api_key_id`s. An INCLUDED per-key source
 * legitimately carries a leverage-only edit with NO weightOverride entry (rides
 * the raw equity share) AND NO toggle entry (absent = included), so it is in
 * NONE of the three signals above and would be dropped at Save — its leverage
 * silently reset to 1× on reopen. Eligibility itself is therefore the keep
 * signal for per-key leverage. Callers pass `[]` when the per-key path is
 * inactive (no per-key leverage input renders), preserving the original
 * stale-pruning behavior exactly.
 */
function pruneLeverageToDraftRefs(
  leverageByRef: Record<string, number>,
  draft: ScenarioDraft,
  eligiblePerKeyIds: ReadonlyArray<string> = [],
): Record<string, number> {
  const current = new Set<string>([
    ...draft.addedStrategies.map((s) => s.id as string),
    ...Object.keys(draft.toggleByScopeRef),
    ...Object.keys(draft.weightOverrides),
    ...eligiblePerKeyIds,
  ]);
  const out: Record<string, number> = {};
  for (const [id, L] of Object.entries(leverageByRef)) {
    if (current.has(id)) out[id] = L;
  }
  return out;
}

// ---------------------------------------------------------------------------
// ScenarioComposer
// ---------------------------------------------------------------------------

/**
 * Review C3 SFH-C3-01, as moved by Phase 199 plan 15 (D-04). The Scenario's one
 * sentence about the withheld own-book comparison is the registry line the
 * Overview's `MissingDataMessage` prints for the same reason: same id, same words,
 * rendered through `DegradeLine`. The Scenario used to keep four class-keyed strings
 * of its own, so an edit to the Overview's line could leave the two surfaces telling
 * different stories about one withheld history.
 *
 * Each id is the entry `MissingDataMessage`'s `BOOK_LINE`, `NeedsActionLine` and
 * unknown-reason line name for that reason, and each is written as a literal here
 * because that is how the scan test attributes a render site to its entry.
 * `satisfies Record<EquityHistoryRebuildReason, …>` fails to compile when a reason
 * is added without a line. A reason this build does not know (null, absent, a stale
 * client, a prototype key) reads the unknown-reason line, as the Overview's message
 * does (`isKnownRebuildReason` is the one guard both read through).
 *
 * By design the Scenario reads the reason's BOOK-LEVEL line. Where the Overview can
 * name the key (a labelled gap in `keyDataGaps`, or a resolved `notSyncingKeys`) it
 * prints that key's own line instead; the Scenario payload reaches neither input, so
 * it keeps the unnamed line for the same reason. For `key_not_syncing` that is the
 * singular line, which is true for any count of at least one. Same reason, same
 * class, never a different cause.
 */
const OWN_BOOK_LINE_ID = {
  duplicate_account: "allocation.book.duplicate-account",
  key_not_syncing: "allocation.book.key-not-syncing",
  shared_account_no_working_key: "allocation.book.shared-account-no-working-key",
  history_read_failed: "allocation.book.history-read-failed",
  account_identity_pending: "allocation.book.identity-pending",
  awaiting_derivation: "allocation.book.awaiting-derivation",
  derivation_rejected: "allocation.book.derivation-rejected",
  shared_account_history_truncated: "allocation.book.shared-account-history-truncated",
} as const satisfies Record<EquityHistoryRebuildReason, DegradeId>;

/**
 * COPY-01 (Phase 282) — the factsheet slot of a Scenario that holds no strategy.
 * Same "<surface> unavailable" family as MonteCarloSection, StressVarSection and
 * ScenarioBenchmarkSection (NO_SCENARIO_RETURNS_HEADING). Module constants, never
 * inline JSX attributes: copy-census rule B fires on an inline attribute carrying
 * the glossary word "Scenario" and the pinned exception count must not move.
 */
const BLANK_FACTSHEET_HEADING = "Scenario factsheet unavailable";
const BLANK_FACTSHEET_BODY =
  "This scenario has no projected return history yet, so there's no factsheet to show. Add strategies with enough history to the scenario first.";

/** A rebuilding book with no known reason: the registry's sentence, never a guessed cause. */
const OWN_BOOK_UNKNOWN_REASON_ID = "allocation.book.unknown-reason" as const satisfies DegradeId;

/** The own-book sentence for one rebuild reason, rendered from its registry entry (none takes an argument). */
function OwnBookRebuildingLine({
  reason,
}: {
  reason: EquityHistoryRebuildReason | null | undefined;
}) {
  const id: DegradeId = isKnownRebuildReason(reason)
    ? OWN_BOOK_LINE_ID[reason]
    : OWN_BOOK_UNKNOWN_REASON_ID;
  return <DegradeLine id={id} segments={degradeSegments(id, undefined as never)} />;
}

/** A stable empty own-book return series (a fresh `[]` would defeat the memo). */
const NO_OWN_BOOK_RETURNS: MyAllocationDashboardPayload["equityDailyReturns"] = [];

export function ScenarioComposer({
  payload,
  allocatorId,
  allocatorMandate,
  onCommitRequested,
  useInternalCommitDrawer = true,
  onRegisterOpen,
  onScenarioSaved,
  onRegisterOpenBrowse,
  onBrowseClosed,
  onBrowseHandoff,
}: ScenarioComposerProps) {
  const {
    holdingsSummary: rawHoldingsSummary,
    // Phase 170.4 plan 07 (D-10): the commit RPC's contributing row set, the
    // source of every holdings fingerprint below. Optional on the payload
    // (legacy fixtures); absent falls back to the dollar rows.
    holdingsFingerprintRows,
    flaggedHoldings,
    matchDecisionsByHoldingRef,
    existingOutcomesByHoldingRef,
    strategies,
    equityDailyPoints,
    snapshotCount,
    allKeysStale,
    // Phase 167.1.2 / D-02: read below as fail-closed, matching the Overview.
    equityHistoryState,
    // Review C3 SFH-C3-01: why the history is withheld; read through the same
    // registry entries as the Overview's message (199-15, D-04).
    equityHistoryRebuildReason = null,
    // Phase 167.1.2 plan 11 (D-06): the book's persisted flow-neutral returns,
    // the ONE source of the own-book delta below. A payload without the field
    // reads as no returns.
    equityDailyReturns = NO_OWN_BOOK_RETURNS,
    // 170.4 D-05 / D-07: the server-side "has an eligible key" predicate
    // (`apiKeys.some(isPerKeyDailiesEligibleKey)` in src/lib/queries.ts), the
    // one signal every tab reads. Never derived from the holdings: an empty book
    // is exactly the case where the two disagree. A payload without the field
    // reads as no eligible key (the conservative default: connect prompt).
    hasConnectedKeys = false,
  } = payload as MyAllocationDashboardPayload & {
    existingOutcomesByHoldingRef?: Record<string, unknown>;
  };

  // UNIFY-01/02 — entry mode. One composer surface, two front doors:
  //   "book"  — seed the working composition from the allocator's live holdings.
  //   "blank" — start from an empty working composition (no live-book holdings
  //             seeded); the allocator composes purely from catalog adds.
  // A no-book allocator (rawHoldingsSummary empty) has only one sensible
  // option — "blank" — so we default there and never render a dead "From my
  // book" default (29-UI-SPEC §1). The mode is pure UI state: it chooses which
  // initial draft renders by gating which holdings flow into the hook/adapter/
  // composition below. The frozen adapter + engine path is untouched.
  const hasLiveBook = rawHoldingsSummary.length > 0;
  // Phase 151 AUM-04 — book entry now keys on the SPLIT gate.
  //
  //   `bookEntryGateSatisfied` is SOME-semantics: >= 1 ALLOCATOR-eligible key
  //   has a per-key series. Manager-side keys (linked to one of the owner's own
  //   strategies) are subtracted SSR-side, so a manager's keys can no longer pin
  //   the gate shut on the book they also allocate from. This is a SoT mirror —
  //   the client reads the flag verbatim and never re-derives eligibility.
  //
  //   ENGINE-03's `perKeyDailiesGateSatisfied` (all-or-nothing) is UNCHANGED
  //   HERE — this file reads only `bookEntryGateSatisfied`.
  //
  //   ⚠️ SETTLED (151 red-team G5, supersedes this note's earlier "do NOT
  //   repoint `liveBaselineMetrics`"): queries.ts:~4112 now DOES gate
  //   `liveBaselineMetrics` on `bookEntryGateSatisfied`, and that is the
  //   decision, not an oversight — do not revert it on the strength of this
  //   comment. The original worry ("a partial blend must never present as the
  //   whole live book") was answered by NARROWING the basis rather than by
  //   withholding the blend: the SSR arm now feeds `liveBaselineMetricsFrom-
  //   PerKeyDailies` the CONTRIBUTING holdings and returns, so every field of
  //   that object — `aum`, `drawdown`, `ytdTwr`, `sharpe`, `maxDd`, `avgRho`,
  //   `equity` — describes ONE key set. Under the all-or-nothing flag a partial
  //   book instead produced an all-null baseline while THIS composer rendered a
  //   per-key projection beside it, so the compare panel's live column and the
  //   scenario column disagreed about what the live book even was. Same key set
  //   on both sides is the invariant; the gate that selects it is shared.
  //
  //   151 review CR-02 — the MEMBER-04 reopen/stamp seams DID move (they were
  //   frozen by 151-05's plan and surfaced as DEF-151-05-B instead). Leaving
  //   them on the old flag was a user-visible regression the moment book mode
  //   became reachable under a partial book: a saved BOOK scenario reopened in
  //   BLANK mode and persisted EMPTY membership, which compare reads as
  //   "blank-authored" (`memberKeyIds.length > 0` is its per-key selector) — so
  //   one screen showed two different projections of one portfolio. The
  //   membership stamp's contract is now "the ids the engine ACTUALLY blends"
  //   (review WR-07), which is `contributingApiKeyIds`, not the role-BLIND
  //   `eligibleApiKeyIds` that still carries the owner's manager-side keys.
  //
  //   Root cause: an owner-manager's ~$460k book (8 keys, 6 strategy-linked)
  //   pinned the old gate FALSE, so blank slate was FORCED, not chosen.
  const canEnterBook = hasLiveBook && (payload.bookEntryGateSatisfied ?? false);
  // 293 (D2): the capital of the keys is not known, so there is a book but no scenario of it.
  const bookCapitalUnknown = hasLiveBook && payload.keyTerminals === null;
  // 293 (D2): keys with returns and none with known capital. That, not a missing history, is why
  // "From my allocation" is not offered; while the history is rebuilt its own line says it.
  const capitalIsWhatIsMissing =
    hasLiveBook &&
    !(payload.bookEntryGateSatisfied ?? false) &&
    (payload.allocatorEligibleApiKeyIds ?? payload.eligibleApiKeyIds ?? []).some(
      (id) => (payload.perKeyReturnsByApiKeyId?.[id] ?? []).length > 0,
    );
  const noKeyCapitalKnown = bookCapitalUnknown || capitalIsWhatIsMissing;
  // Pitfall 5 (recorded asymmetry) — ⛔ SUPERSEDED by review round 2 F2. It read:
  // "AUM is CUSTODY — the holdings of every active key, manager-side included —
  // while this gate is MODELLING CAPABILITY (allocator keys that have a per-key
  // history). The two sets deliberately differ, so no copy on this surface may
  // claim the AUM is 'from these N keys'."
  //
  // That asymmetry WAS the defect: the composer renormalizes its weights across
  // the contributing rows only, so a custody-wide denominator made one row's USD
  // cell and its NOTIONAL cell two different dollar figures for the same
  // position. The composer's AUM is now the MODELLED book (see `liveHoldingsSum`
  // below), and the surface DOES say "models N of M keys" — because the claim is
  // now true, and stating it is the price of narrowing a headline money figure.
  // Custody's whole-book total remains the Overview/Holdings answer; it is no
  // longer the scenario's denominator.
  //
  // Deliberate narrowing (RESEARCH Open Q4): a book with ZERO contributing keys
  // still initializes BLANK. CONTEXT's "never force-initializes to blank" is
  // narrowed to the >= 1 contributing case — an engineless "From my book" (an
  // empty per-key unit set) is a worse dead end than blank mode, and 151-06's
  // manual AUM input removes blank mode's residual harm (it can then size and
  // commit). Any partial book — even 1 of 8 keys — reaches book mode.
  const [entryMode, setEntryMode] = useState<"book" | "blank">(
    canEnterBook ? "book" : "blank",
  );

  // The holdings the composer actually presents this render. In "blank" mode we
  // feed [] so the draft seeds empty (only added strategies contribute) — every
  // downstream `holdingsSummary` reference (hook, adapter, composition list,
  // fingerprint, empty-state gate) flows through this single switch, so the
  // mode is honored everywhere with no per-site change. The narrowed cast is
  // re-applied so the array literal matches the destructured element type.
  const holdingsSummary = useMemo(
    () => (entryMode === "blank" ? [] : rawHoldingsSummary),
    [entryMode, rawHoldingsSummary],
  ) as typeof rawHoldingsSummary;

  // Bugfix — blank-slate live-data leak. `equityDailyPoints` is the live book's
  // server-blended equity baseline: a SEPARATE payload field the entryMode
  // switch above does not reach. In "blank" mode the allocator chose to start
  // from nothing, so the live curve + its sync stamp must NOT render — only the
  // (empty-until-added) scenario overlay. Gate the baseline + stamps the same
  // single-switch way. A no-book allocator already renders with an empty
  // baseline, so blank mode just reproduces that already-handled state.
  //
  // Phase 167.1.2 / D-02 ("Hide it until correct"): the same switch withholds
  // the own-book series and its returns while the equity history is rebuilt,
  // which also leaves `scenarioOwnBookDelta` undefined (it needs >= 2 returns).
  // The live-book KPIs (`liveBaselineMetrics`) are a separate field and stay
  // (D-03).
  const isBlankMode = entryMode === "blank";
  // Fail-closed: ONLY an explicit "ready" may show the own-book series. A
  // missing field, null, "" or any later state all read as rebuilding.
  const isOwnBookRebuilding = equityHistoryState !== "ready";
  const baselineEquityDailyPoints = useMemo(
    () => (isBlankMode || isOwnBookRebuilding ? [] : equityDailyPoints),
    [isBlankMode, isOwnBookRebuilding, equityDailyPoints],
  ) as typeof equityDailyPoints;
  // The same switch gates the returns the own-book delta reads (plan 11).
  const baselineEquityDailyReturns = useMemo(
    () => (isBlankMode || isOwnBookRebuilding ? [] : equityDailyReturns),
    [isBlankMode, isOwnBookRebuilding, equityDailyReturns],
  );

  // Phase 170.4 D-10 (plan-checker N2): the fingerprint rows are the commit
  // RPC's contributing set, NOT the dollar rows. `rawHoldingsSummary` carries one
  // key per exchange account (the winner), so a fingerprint over it would drop a
  // losing key's token and `commit_scenario_batch` would refuse the commit as
  // `portfolio_fingerprint_stale`. Un-gated by entry mode, like
  // `rawHoldingsSummary`; blank mode seeds `[]` below.
  const rawFingerprintRows: { symbol: string; venue: string; holding_type: string }[] =
    holdingsFingerprintRows ?? rawHoldingsSummary;

  const seedFingerprintRows = useMemo(
    () => (entryMode === "blank" ? [] : rawFingerprintRows),
    [entryMode, rawFingerprintRows],
  );

  const scenario = useScenarioState({
    holdingsSummary: holdingsSummary as { symbol: string; venue: string; holding_type: string; value_usd: number }[],
    // The seeding/commit fingerprint: `[]` in blank mode (the draft seeds empty),
    // else the contributing row set. Weights stay seeded from `holdingsSummary`.
    fingerprintHoldings: seedFingerprintRows,
    // CR-01 (Phase 63 review) — the drift reference is the mode-UNgated LIVE
    // book, so the hook's storedMismatch agrees with openSavedScenario's drift
    // check even when a gate=false holder is forced into blank mode (which gates
    // holdingsSummary to []). SEEDING still uses the gated holdingsSummary above.
    driftReferenceHoldings: rawFingerprintRows,
    allocatorId,
  });

  // UNIFY-02 / Pitfall 5 — a mode switch that would DISCARD a dirty draft must
  // route through the existing reset-confirmation discipline, never a silent
  // wipe. The parked target segment is only ever READ inside the `handleReset`
  // functional updater (apply-on-confirm) — the rendered control derives its
  // selected state from `entryMode`, never from the pending value — so the
  // state value is intentionally unread here (only the setter is used). A
  // clean draft (diffCount === 0) switches immediately (nothing to lose).
  const [_pendingMode, setPendingMode] = useState<"book" | "blank" | null>(
    null,
  );

  const [browseOpen, setBrowseOpen] = useState(false);
  // Phase 110 CONTRIB-05 — the contribution overlay, opened from the Browse
  // drawer's "Add your own" CTA. onAddOwn closes Browse + opens this; the
  // overlay's onSuccess closes it + REOPENS Browse, which refetches on open
  // (once-per-open contract) so the freshly-contributed private strategy — now
  // owner-visible via withPublishedOrOwner (110-02) — is selectable.
  const [contributeOpen, setContributeOpen] = useState(false);
  const [bridgeOpen, setBridgeOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  // Plan 07 — ScenarioCommitDrawer wire-in. handleCommit builds the diffs,
  // stashes them, then opens the drawer. onSubmitSuccess (drawer-side, full-
  // success only per H4) calls scenario.reset() to clear localStorage and
  // reinitialize from current live holdings.
  const [commitDrawerOpen, setCommitDrawerOpen] = useState(false);
  const [commitDiffs, setCommitDiffs] = useState<ScenarioCommitDiff[]>([]);
  // B11 / NEW-C18-10: the holdings fingerprint the committed diffs were built
  // against, FROZEN at handleCommit time alongside commitDiffs. Sent to the
  // server so the RPC rejects (409) if the portfolio changed between drawer-
  // open and submit. Frozen (not read live at submit time): if holdings change
  // during drawer-dwell the draft rebases to the new shape, so a live read
  // would send the CURRENT fingerprint and the stale diffs would pass — the
  // whole hole this closes. The at-build-time shape is what makes the server
  // reject the stale commit.
  const [commitFingerprint, setCommitFingerprint] = useState<string | null>(
    null,
  );
  // Inline error surfaced for two distinct rejection paths:
  //   (a) the commit pipeline refuses to open — either scenarioAum<=0 with
  //       voluntary_adds present (a row with no magnitude), or any computed
  //       size_at_decision_usd lands non-finite. 167.1.1.2 P-01: the size is
  //       recorded only in `audit_log.metadata` and nothing reads it after the
  //       commit; the gate refuses because such a row would record a decision
  //       with no magnitude.
  //   (b) the weight input received a non-finite value (Infinity, NaN from
  //       a paste). Controlled inputs don't auto-snap-back when the change
  //       handler short-circuits, so a silent drop leaves the user with a
  //       displayed value that doesn't match underlying state.
  const [commitError, setCommitError] = useState<string | null>(null);

  // R4 / LEV-02 — per-strategy leverage multipliers (ref → L). Persisted to a
  // SAVED scenario's draft (stamped at Save via setLeverageOverrides at the
  // POST/PUT boundary, rehydrated-REPLACE on open via sanitizeLeverageMap), but
  // still NOT localStorage-autosave-maintained and NOT a commit-diff input:
  // leverage is a what-if overlay on the projection, never recorded as a mandate
  // decision (default 1.0 when a ref is absent).
  const [leverageByRef, setLeverageByRef] = useState<Record<string, number>>({});

  // WEIGHTS-03 (Phase 113) — TRANSIENT per-row Target-max-DD UI state (founder
  // lock 2026-07-17). `targetModeByRef[ref] === true` ⇒ the row is in Target mode
  // (absent/false = the DEFAULT Leverage mode); `solveResultByRef[ref]` is the
  // last solve outcome for the row's honest state line. Both are pure UI state —
  // NEVER folded into the draft, NEVER serialized (no SCENARIO_SCHEMA_VERSION
  // bump): only the SOLVED L persists, and it rides the existing leverageByRef
  // path indistinguishably from a typed L. Reset alongside leverageByRef at every
  // session-bleed seam (reset/commit + the two saved-scenario opens) so a stale
  // mode/solve can never carry across a fresh open.
  const [targetModeByRef, setTargetModeByRef] = useState<
    Record<string, boolean>
  >({});
  const [solveResultByRef, setSolveResultByRef] = useState<
    Record<string, SolveLeverageResult>
  >({});

  // ---------------------------------------------------------------------------
  // Phase 57 (WINDOW-01/04/05, POLISH-01) — the coverage window.
  //
  // This is the ANALYTICAL blend window (which strategies are members), a
  // SEPARATE axis from: the rolling-metrics `rollingWindow` above (63/126/252
  // view of the blend's own series), the factsheet MasterBrush brush-zoom (a
  // view pan, persist=false), and per-strategy `startDates` (legacy include-from).
  // POLISH-01 (LOCKED) forbids conflating any of them.
  //
  // It has NO state of its own here (311 D-01): a window the user applied lives in
  // `scenario.draft.window`, and without one `coverageWindow` below derives the
  // common period of the selected strategies.
  // ---------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Phase 151 AUM-01 — the Scenario AUM input's text state.
  //
  // The DRAFT is the authority (`draft.manualAumUsd`); this holds only the raw
  // keystrokes between commits, because the user must be able to type through
  // intermediate states ("5", "50", "500000") that are not yet a value. It is
  // SEEDED from the draft/live sum while untouched and never re-snapped after:
  // a controlled mirror would
  // re-snap the allocator's override every time a holdings refresh moved the
  // live sum.
  // -------------------------------------------------------------------------
  const [aumInputText, setAumInputText] = useState("");
  const aumTouchedRef = useRef(false);

  // WEIGHTS-04 / F1 (2026-07-17) — the SINGLE teardown path for the transient
  // Target-mode trio (leverageByRef + the mode/solve twins). BEFORE this, four
  // seams reset the trio by hand and handleRemoveAdded dropped only
  // leverageByRef, leaving targetModeByRef/solveResultByRef behind — so a
  // remove→re-add of the SAME catalog id reopened the row in stale Target mode
  // with a stale solve note ("Portfolio max-DD at 4.00×") against a leverage
  // that had actually been purged to 1× (a fabricated/stale value WEIGHTS-04
  // forbids). Every seam now routes through one of these two helpers so no future
  // seam can silently drop a twin:
  //   • clearRowTransientState(ref) — per-ref delete from ALL THREE maps
  //     (handleRemoveAdded re-add hygiene: the only per-ref seam).
  //   • resetAllTransientState()    — clear ALL THREE maps (the reset/commit seam
  //     and the two saved-scenario opens, which reseed leverage afterwards).
  const clearRowTransientState = useCallback((ref: string) => {
    const dropRef = <T,>(prev: Record<string, T>): Record<string, T> => {
      if (!(ref in prev)) return prev;
      const { [ref]: _drop, ...rest } = prev;
      return rest;
    };
    setLeverageByRef(dropRef);
    setTargetModeByRef(dropRef);
    setSolveResultByRef(dropRef);
    // The bar at the bottom shows this until it is cleared, and it may name the removed row.
    setCommitError(null);
  }, []);
  const resetAllTransientState = useCallback(() => {
    setLeverageByRef({});
    setTargetModeByRef({});
    setSolveResultByRef({});
    // A refusal speaks of the draft that is being replaced.
    setCommitError(null);
    // 151 UAT / specialist SP-C1 — the AUM seed gate is a FOURTH per-open twin
    // and belongs on this one seam, not at each call site. It was released only
    // in `handleReset`, so `openSavedScenario` (which re-seeds every other twin:
    // leverage here, the window via the replaced draft) left it set.
    // `hydrateFromSaved` REPLACES the draft, so a touched input kept DISPLAYING
    // the previous draft's override while every dollar figure on screen came
    // from the reopened draft — and a bare focus→blur (the WR-04 gesture, which
    // compares against the COMMITTED text, not the displayed one) then wrote the
    // stale figure onto the reopened scenario, which "Update portfolio"
    // persisted. Folded in here so no future open seam can forget it.
    aumTouchedRef.current = false;
  }, []);

  // CONSTIT-03 (Phase 111, locked 2026-07-16) — per-key data-source
  // include/exclude now rides the ONE canonical `scenario.draft.toggleByScopeRef`
  // channel every other constituent uses (via `scenario.togglePerKeySource`),
  // NOT a separate composer-local `useState`. This SUPERSEDES the Phase-66 CF-05
  // "transient by design" decision: a per-key exclusion now PERSISTS with the
  // draft (autosave + saved scenarios + the compare surface — closing the
  // composer↔compare divergence the ephemeral map left open) and, like every
  // other `toggleByScopeRef` change, counts toward `diffCount`. A source resolves
  // to included via `scenario.draft.toggleByScopeRef[apiKeyId] !== false` (absent
  // → included). The frozen engine honestly recomputes the curve + every KPI on
  // exclusion (DSRC-03) through the same `projectionState.selected` channel — the
  // `togglePerKeySource` mutator deliberately never touches `weightOverrides`
  // (per-key legs ride the raw equity-share path; weight editing is Phase 112).

  // -------------------------------------------------------------------------
  // UNIFY-04 — lazy-returns plumbing (29-RESEARCH "SSR-LIFT vs LAZY-FETCH").
  // -------------------------------------------------------------------------
  // `payload.strategies` is BOOK-ONLY (the allocator's portfolio_strategies
  // join). A strategy added from the Browse drawer — verified OR example — is
  // not already in the book, so it has no daily_returns in the SSR payload and
  // would contribute [] (warm-up-gated out → a no-op add, the H-0133 / example
  // gap). On add we lazily fetch GET /api/strategies/<id>/returns (Plan 01's
  // RLS-scoped, published-only route) and stash the series here keyed by id;
  // `addedStrategyReturnsLookup` below merges it (payload wins when present —
  // Open Question #1). The series flows through the UNCHANGED adapter + frozen
  // engine; no second annualization path, no scenario.ts edit.
  const [addedReturnsById, setAddedReturnsById] = useState<
    Record<string, DailyPoint[]>
  >({});
  // Phase 84 (BLEND-01) — the lazily-fetched asset_class for a drawer-added,
  // NON-book strategy, keyed by id. The book-only SSR payload carries
  // asset_class for book strategies (84-03), but a strategy added from the
  // Browse drawer is not in the book, so its classification can only come from
  // the widened /api/strategies/[id]/returns response. Written by
  // fetchAddedReturns alongside addedReturnsById and purged identically in
  // handleRemoveAdded (a re-add starts clean). Fed into
  // addedStrategyMetadataLookup so the blend basis (blendPeriodsPerYear) reads
  // an honest class per leg (or null → the conservative 252 default).
  const [addedAssetClassById, setAddedAssetClassById] = useState<
    Record<string, string | null>
  >({});
  // Phase 111 / CONSTIT-02 — the lazily-fetched provenance metadata (trust_tier
  // + is_composite) for a drawer-added, NON-book strategy, keyed by id. Same
  // rationale as addedAssetClassById: the book-only SSR payload carries these on
  // book strategies, but a drawer-added strategy's provenance can only come from
  // the widened /api/strategies/[id]/returns response. Written by fetchAddedReturns
  // beside addedAssetClassById and purged identically in handleRemoveAdded (a
  // re-add starts clean). Fed into addedStrategyMetadataLookup so the wave-3
  // per-row provenance badge (via deriveProvenance) reaches every constituent.
  // Presentation-only — never threaded into the frozen engine (Pitfall 3).
  const [addedProvenanceById, setAddedProvenanceById] = useState<
    Record<string, { trust_tier: string | null; is_composite: boolean }>
  >({});
  // 188 D-07 (round 1, MEDIUM-4) — the lazily-fetched tiny-base days for a drawer-added, NON-book
  // strategy, keyed by id: the days the rule left out of its stored series. Same lifecycle as
  // addedProvenanceById (settle writes it, handleRemoveAdded purges it). Fed into
  // addedStrategyMetadataLookup as `undefined_return_days`, so the engine sits the leg out of
  // those days instead of reading them as a flat 0%.
  const [addedTinyBaseDaysById, setAddedTinyBaseDaysById] = useState<
    Record<string, string[]>
  >({});
  // The lazily-fetched MT5 weekend marker of a drawer-added strategy, with the same lifecycle; it
  // reaches the leg as `weekend_market` (the blend's risk clock and days).
  const [addedWeekendMarketById, setAddedWeekendMarketById] = useState<
    Record<string, WeekendMarket | null>
  >({});
  // Phase 164.6.6.2 plan 11 (D-18, D-22, D-23) — the lazily-fetched returns UNIT
  // and the server-converted USD series for a drawer-added, NON-book strategy,
  // keyed by id. Exactly the addedProvenanceById lifecycle: written by
  // fetchAddedReturns' settle from the widened /api/strategies/[id]/returns
  // response, purged in handleRemoveAdded (a re-add starts clean).
  //
  // The conversion happens ONCE, server-side, in the one `convertNativeReturnsToUsd`
  // on the shared DB-only price window (plan 09), so this composer holds no
  // conversion code of its own and its blend input is the same function's output
  // as the dashboard payload's and the shared-scenario resolver's. A native leg
  // therefore blends `addedUsdReturnsById`, NEVER `addedReturnsById` (the raw
  // BTC-unit series, kept only because it is the route's `daily_returns`).
  const [addedReturnsUnitById, setAddedReturnsUnitById] = useState<
    Record<string, string | null>
  >({});
  const [addedUsdReturnsById, setAddedUsdReturnsById] = useState<
    Record<string, DailyPoint[]>
  >({});
  // SFH-1 (164.6.6.2 review) — the route's `native_unpriced`: this native leg HAS
  // a series but the BTC price source priced none of it, so it blends as [] and
  // the warm-up gate leaves it out. Same lifecycle as the unit and USD series
  // above (settle writes it, handleRemoveAdded purges it). The row then SAYS it
  // is left out instead of printing the "Blended in USD" line.
  const [addedNativeUnpricedById, setAddedNativeUnpricedById] = useState<
    Record<string, boolean>
  >({});
  // Phase 162 / HONEST-05 — the lazily-fetched headline metric pair (cagr +
  // sharpe) for a drawer-added, NON-book strategy, keyed by id. Exactly the
  // addedProvenanceById lifecycle: written by fetchAddedReturns' settle from the
  // widened /api/strategies/[id]/returns response, purged in handleRemoveAdded
  // (a re-add starts clean), presentation-only — NEVER threaded into the frozen
  // engine (Pitfall 3). Before this, `addedStrategyMetadataLookup` sourced the
  // pair from the BOOK payload alone, so a drawer-added leg's detail panel was
  // a permanent em-dash pair no matter how much data the strategy had.
  //
  // ⭐ The three-way distinction is the whole contract (UI-SPEC C-4, as amended
  // by the 162 silent-failure audit — see `AddedMetricsEntry`). An id ABSENT
  // means "not asked / still answering" — em-dashes, SILENCE. An id PRESENT
  // with a pair (even a null pair) is a settled claim about the STRATEGY and
  // earns the absence note. An id present as `"unavailable"` is a claim about
  // the SEAM — em-dashes plus a note that attributes nothing to the strategy.
  // Collapsing pending into settled would flash a false claim on every load;
  // collapsing unavailable into settled mints a false claim about somebody
  // else's track record out of our own outage.
  const [addedMetricsById, setAddedMetricsById] = useState<
    Record<string, AddedMetricsEntry>
  >({});
  // The returns route answered 404: the viewer cannot open this strategy (any more), and
  // the factsheet, which applies the same rule, would be a 404 too.
  const [closedById, setClosedById] = useState<Record<string, boolean>>({});
  // Phase 147 / SCEN-01 — the lazily-fetched `series_state` discriminator for a
  // drawer-added, NON-book strategy, keyed by id. Same lifecycle as
  // addedAssetClassById (settle writer + purge on remove, so a re-add starts
  // clean): the book payload carries series_state on book rows, but a
  // drawer-added strategy's can only come from the widened /returns response.
  // An id with NO entry is "available" — the conservative default that renders
  // no chip, so an in-flight or degraded fetch never fabricates a Syncing row.
  const [addedSeriesStateById, setAddedSeriesStateById] = useState<
    Record<string, SeriesState>
  >({});
  // Phase 237 / FACT-02 (UI-SPEC S8) — the lazily-fetched `analytics_updating`
  // boolean for a drawer-added, NON-book strategy, keyed by id: the returns API
  // holds a re-running row's stored figures and says so. Same lifecycle as
  // addedSeriesStateById (settle writer + purge on remove). An id with NO entry
  // is false: nothing has told us it is updating, so no line is printed.
  const [addedAnalyticsUpdatingById, setAddedAnalyticsUpdatingById] = useState<
    Record<string, boolean>
  >({});
  // Ids whose lazy fetch is in flight — drives the honest "loading returns…"
  // affordance on the added row. While loading, the strategy contributes []
  // (warm-up-gated), NEVER a fabricated flat/zero series (Pitfall 4).
  const [loadingReturnsIds, setLoadingReturnsIds] = useState<Set<string>>(
    () => new Set(),
  );
  // AbortControllers for in-flight lazy fetches, keyed by id, so reset/unmount
  // can cancel them (mirrors the btc-effect cancelled-guard posture).
  const lazyAbortRef = useRef<Map<string, AbortController>>(new Map());

  // -------------------------------------------------------------------------
  // Phase 23 / PERSIST-02 — Save / Update / Save-as-new toolbar + reopen state.
  // -------------------------------------------------------------------------
  // The id of the saved scenario currently open in the composer (null = a fresh
  // unsaved draft). Open() sets it; handleReset() clears it. Drives the
  // Save-vs-Update toolbar split.
  const [loadedScenarioId, setLoadedScenarioId] = useState<string | null>(null);
  // The open scenario's name — sent unchanged on Update (PUT requires a name).
  const [loadedScenarioName, setLoadedScenarioName] = useState<string | null>(null);
  // A readonly (newer-version) scenario hydrates but blocks the Update gesture —
  // the user may only fork it via "Save as new scenario".
  const [loadedReadonly, setLoadedReadonly] = useState(false);
  // The honest reopen notice (reset → "older format"; readonly → "read-only").
  const [openNotice, setOpenNotice] = useState<string | null>(null);
  // v1.5 PERSIST-01 — the EPHEMERAL provenance flag. True only right after
  // reopening a pre-v1.5 (v2, windowless) saved draft that the codec upgraded on
  // read (decode `reason === "upgraded_v2_chain"`, renamed from
  // "upgraded_v2_windowless" by the v1.6 MEMBER-01 double bump) and whose window
  // therefore defaulted to the intersection. Gates the ProvenanceNote (below the
  // POLISH-03 placement). Set ONLY on the upgraded-v2 open path and cleared on
  // every other open (fresh v3, readonly, reset) so it never persists across
  // opens — a per-scenario data-provenance signal, NOT a global one-time flag
  // (Phase-59 Pitfall 3). Never persisted into the draft.
  const [showProvenanceNote, setShowProvenanceNote] = useState(false);
  // v1.6 MEMBER-04 — the EPHEMERAL ineligible-member disclosure flag. True right
  // after reopening a genuine-v4 draft whose PERSISTED membership includes ≥1 id
  // no longer in the SSR-eligible set (that member drops at compute; the drop is
  // DISCLOSED, never silent). Parallel to showProvenanceNote: set per open,
  // cleared on every other path (drift, readonly, reset), keyed on the same
  // per-open nonce so it re-shows for each affected draft. Never persisted.
  const [showMembershipNote, setShowMembershipNote] = useState(false);
  // Review WR-02 — the per-OPEN nonce for the ProvenanceNote's remount key.
  // Keying on loadedScenarioId alone fails the A→dismiss→reopen-A case: the
  // same id means the same key, the component stays mounted (rendering null),
  // and its component-local `dismissed` state survives — the note never
  // re-shows despite the per-open contract. Bumped on every COMPLETED open
  // (openSavedScenario, after the reset-outcome refusal) so reopening even the
  // SAME scenario remounts the note fresh. State, not a ref read in render
  // (react-hooks/refs forbids that): the nonce is bumped at exactly one place,
  // after a completed open, so a bare bump without one never remounts anything.
  const [provenanceOpenNonce, setProvenanceOpenNonce] = useState(0);
  // Inline name input (NOT a modal). Opened by "Save scenario" (first save) and
  // by "Save as new scenario" (fork) — both POST a new row, so no mode flag is
  // needed; the success handler adopts the returned id either way.
  const [nameInputOpen, setNameInputOpen] = useState(false);
  const [nameValue, setNameValue] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  // A hard save/open failure → the canonical error copy (separate from the
  // weight/leverage commitError surface).
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savePending, setSavePending] = useState(false);

  // BENCH-01 — the BTC benchmark CLOSES, fetched once from the shared
  // market-data route `/api/benchmark/btc/prices` (Phase 169.4 D-67). `btc` is
  // null until a body of the closes shape with at least one close arrives; a
  // failed / empty / wrong-shape fetch leaves it null so the benchmark section
  // renders the honest "unavailable" empty state and the overlay is suppressed
  // (24-RESEARCH Pitfall 5: a transport failure degrades to the empty state,
  // never a red alert). The two sections pair the closes with the portfolio
  // through the one pairing function (D-68), and the chart overlay is the close
  // LEVEL (`btcLevelsFromCloses`, D-66) from the SAME closes.
  const [btc, setBtc] = useState<BtcCloses | null>(null);
  const btcAvailable = btc !== null;
  // Overlay toggle, default ON per UI-SPEC §Component Inventory.
  const [showBenchmark, setShowBenchmark] = useState(true);

  // GRAPH-03 — rolling-metrics window. 3M/6M/12M map to 63/126/252 trading-day
  // windows (client-side, 252-annualization basis — NOT the per-strategy panel's
  // 90/180/365 backend keys). Default 6M=126 per UI-SPEC §Component Inventory.
  // 194 D-14: a row count (63/126/252) or the 365-calendar-day option's id.
  const [rollingWindow, setRollingWindow] = useState<number | typeof ROLLING_1Y_ID>(126);

  const [pickerOpen, setPickerOpen] = useState(false);

  // R4 — leverage input change handler. Mirrors handleWeightChange's fail-loud
  // contract: a non-finite paste is rejected (the prior value is kept), and an
  // out-of-range value is clamped to [0, MAX_LEVERAGE] with a visible message so
  // the clamp is never silent. A value of exactly 1 IS stored (not treated as
  // absent) so the controlled input stays in sync after a clamp.
  function handleLeverageChange(scopeRef: string, leverage: number) {
    if (!Number.isFinite(leverage)) {
      console.warn(
        "[ScenarioComposer] handleLeverageChange received non-finite leverage",
        { scopeRef, leverage },
      );
      setCommitError(
        `Invalid leverage — enter a number between 0 and ${MAX_LEVERAGE}. The previous value was kept.`,
      );
      return;
    }
    if (leverage < 0) {
      setCommitError(
        "Leverage can't be negative — shorting isn't modeled in this projection. Clamped to 0.",
      );
    } else if (leverage > MAX_LEVERAGE) {
      setCommitError(`Leverage clamped to ${MAX_LEVERAGE}× — the maximum modeled leverage.`);
    } else {
      setCommitError(null);
    }
    const clamped = Math.min(MAX_LEVERAGE, Math.max(0, leverage));
    setLeverageByRef((prev) => ({ ...prev, [scopeRef]: clamped }));
  }

  // -------------------------------------------------------------------------
  // UNIFY-04 — lazy-fetch an added strategy's daily_returns on add.
  // -------------------------------------------------------------------------
  // Mirrors the btc-effect's honest-degrade posture: a non-ok response, a
  // non-array body, an abort, or a thrown fetch all leave the entry [] and log
  // — never a fabricated series, never a wedge. The series is stashed in
  // `addedReturnsById` keyed by id; the lookup memo merges it (payload wins).
  const fetchAddedReturns = useCallback((id: string) => {
    // Already resolved or in flight — don't refetch (idempotent multi-add).
    if (lazyAbortRef.current.has(id)) return;
    const controller = new AbortController();
    lazyAbortRef.current.set(id, controller);
    setLoadingReturnsIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    // Clear the in-flight bookkeeping (loading flag + abort ref) WITHOUT writing
    // an `addedReturnsById` entry. Used on every failure path so the entry stays
    // `undefined` — see WR-01 below.
    const clearInflight = () => {
      setLoadingReturnsIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      lazyAbortRef.current.delete(id);
    };
    // Settle a GENUINE result (a 200 with a real DailyPoint[] body, possibly
    // empty). Writes `addedReturnsById[id]` so the memo merges it and a re-add
    // reuses it (idempotent) rather than re-fetching. BLEND-01: also records the
    // widened response's asset_class (null when absent — tolerates a stale
    // deploy that predates the widening) so the blend basis can read it.
    const settle = (
      series: DailyPoint[],
      assetClass: string | null,
      provenance: { trust_tier: string | null; is_composite: boolean },
      seriesState: SeriesState,
      metrics: SettledMetrics,
      native: { unit: string | null; usdSeries: DailyPoint[]; unpriced: boolean },
      tinyBaseDays: string[],
      analyticsUpdating: boolean,
      weekendMarket: WeekendMarket | null,
    ) => {
      setAddedReturnsById((prev) => ({ ...prev, [id]: series }));
      setAddedTinyBaseDaysById((prev) => ({ ...prev, [id]: tinyBaseDays }));
      setAddedWeekendMarketById((prev) => ({ ...prev, [id]: weekendMarket }));
      // 164.6.6.2 plan 11 — the unit and the server-converted series, beside the
      // raw one. Written unconditionally (a USD leg writes null / []), so the
      // settled entry is always a complete answer and a purge is a clean slate.
      setAddedReturnsUnitById((prev) => ({ ...prev, [id]: native.unit }));
      setAddedUsdReturnsById((prev) => ({ ...prev, [id]: native.usdSeries }));
      setAddedNativeUnpricedById((prev) => ({ ...prev, [id]: native.unpriced }));
      setAddedAssetClassById((prev) => ({ ...prev, [id]: assetClass }));
      // CONSTIT-02 — record the drawer-added leg's provenance beside asset_class.
      setAddedProvenanceById((prev) => ({ ...prev, [id]: provenance }));
      // SCEN-01 — record what an EMPTY series means for this leg, so the row can
      // say "Syncing" or "No data" instead of rendering 0.00 with no signal.
      setAddedSeriesStateById((prev) => ({ ...prev, [id]: seriesState }));
      // Phase 237 / FACT-02 — the held-re-run flag, written in the same settle
      // step as series_state so the two can never describe different fetches.
      setAddedAnalyticsUpdatingById((prev) => ({ ...prev, [id]: analyticsUpdating }));
      // HONEST-05 — record the co-served metric pair. Written UNCONDITIONALLY,
      // including when both are null: the WRITE is what turns "still asking"
      // into the settled claim the absence note is allowed to make (C-4).
      setAddedMetricsById((prev) => ({ ...prev, [id]: metrics }));
      setClosedById((prev) => ({ ...prev, [id]: false }));
      clearInflight();
    };
    // HONEST-05 — record that the metrics question could not be ANSWERED,
    // without settling a series and without claiming anything about the
    // strategy.
    //
    // ⛔ This used to write `{cagr: null, sharpe: null}` — the same shape the
    // route's genuine "this row has no computed analytics" answer produces —
    // and the panel therefore printed "No computed metrics for this strategy"
    // on the strength of a fetch that never observed the strategy at all. Three
    // distinct things reach this writer: a non-ok response (INCLUDING our own
    // /returns route's 500 select-error arm), a network throw, and a malformed
    // body. None of them is evidence about the strategy; wedge PostgREST for
    // 40s and the old code told the viewer that every leg they dragged in has
    // no track record, contradicted by the factsheet one click away.
    //
    // `"unavailable"` still counts as "stop spinning" (the row must not sit on
    // two undescribed em-dashes forever) while WR-01 still requires
    // `addedReturnsById[id]` to stay undefined so a remove + re-add retries the
    // series. Two different questions, two different answers — collapsing them
    // would either strand a permanent spinner or poison the retry.
    const markMetricsUnavailable = () => {
      setAddedMetricsById((prev) => ({ ...prev, [id]: "unavailable" }));
    };
    fetch(`/api/strategies/${encodeURIComponent(id)}/returns`, {
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) {
          if (!controller.signal.aborted) {
            setClosedById((prev) => ({ ...prev, [id]: r.status === 404 }));
          }
          // WR-01: a non-ok response (404 / 500 / transient) is a FAILURE, not a
          // genuine "this strategy has no returns" empty. Do NOT settle([]) —
          // that poisons `addedReturnsById[id]` with a permanent [] that blocks
          // a retry on remove + re-add. Throw so the catch leaves the entry
          // `undefined` (retryable).
          throw new Error(`returns route responded ${r.status}`);
        }
        return r.json();
      })
      .then(
        (d: {
          daily_returns?: unknown;
          asset_class?: unknown;
          trust_tier?: unknown;
          is_composite?: unknown;
          series_state?: unknown;
          cagr?: unknown;
          sharpe?: unknown;
          returns_unit?: unknown;
          daily_returns_usd?: unknown;
          native_unpriced?: unknown;
          tiny_base_days?: unknown;
          weekend_market?: unknown;
          analytics_updating?: unknown;
        }) => {
          // A 200 with a non-array body is a malformed/failed response, NOT a
          // genuine empty series — treat it as a retryable failure (WR-01).
          if (!Array.isArray(d?.daily_returns)) {
            throw new Error("returns route body missing a daily_returns array");
          }
          // BLEND-01 — accept asset_class only when it is a string; anything else
          // (absent from a stale deploy, null, or malformed) collapses to null.
          // RANK-06 then treats a NULLISH asset_class as crypto for the blend
          // clock (`blendPeriodsPerYear`: any nullish or "crypto" leg ⇒ 365), so
          // an unknown leg annualizes √365 — the CONSERVATIVE direction, since
          // √252 on a crypto series inflates Sharpe. A non-matching STRING
          // (e.g. "equities") still reads traditional √252; RANK-06 widened
          // nullish, not matching.
          const assetClass =
            typeof d.asset_class === "string" ? d.asset_class : null;
          // CONSTIT-02 — accept trust_tier only when a string, is_composite only
          // when a strict boolean true. A stale deploy predating the widening
          // omits both → null / false provenance (degrade to "no badge", never a
          // throw — mirrors the asset_class tolerance).
          const provenance = {
            trust_tier: typeof d.trust_tier === "string" ? d.trust_tier : null,
            is_composite: d.is_composite === true,
          };
          // SCEN-01 — narrow the additive discriminator through the SHARED
          // boundary helper (the book merge below calls the same one). A stale
          // deploy that omits it, or any malformed value, degrades to
          // "available": no chip, no note, never a false Syncing.
          const seriesState = narrowSeriesState(d.series_state);
          // HONEST-05 — accept a metric only when it is a FINITE number. A
          // stale deploy predating the widening omits both keys, and the route
          // itself sends null for any row whose run did not finish
          // (isRankableAnalyticsRow) — both land here as null, which the panel
          // renders as an em-dash. A NaN/Infinity that somehow arrived is
          // absence too; it must never reach a formatter as a "value".
          const metrics = {
            cagr: typeof d.cagr === "number" && Number.isFinite(d.cagr) ? d.cagr : null,
            sharpe:
              typeof d.sharpe === "number" && Number.isFinite(d.sharpe)
                ? d.sharpe
                : null,
            record: parseConstituentRecord(d),
          };
          // 164.6.6.2 plan 11 (D-18, T-164.6.6.2-34) — the unit goes through the
          // ONE validator at this client boundary: a stale or malformed value
          // (lowercase, wrong type, absent) degrades to null, i.e. a USD leg.
          // The USD series goes through the same `normalizeDailyReturns` the raw
          // series' route boundary uses; absent or malformed -> [] (warm-up-gated
          // out, T-164.6.6.2-32), never the raw BTC-unit series.
          const native = {
            unit: parseReturnsUnit(d.returns_unit),
            usdSeries: normalizeDailyReturns(d.daily_returns_usd),
            // SFH-1 — strict boolean true only; absent (stale deploy) or malformed
            // is "not claimed unpriced", the pre-fix reading.
            unpriced: d.native_unpriced === true,
          };
          // A genuine 200 with a real array (including an empty one) settles. An
          // empty array here means the strategy legitimately has no published
          // returns yet — distinct from a failure, so it is cached, not retried.
          settle(
            d.daily_returns as DailyPoint[],
            assetClass,
            provenance,
            seriesState,
            metrics,
            native,
            // 188 D-07: the route already parsed the list; a stale deploy omits it -> none.
            readTinyBaseDays(d.tiny_base_days),
            // Phase 237 / FACT-02 — strict boolean true only (T-237-14): an
            // absent field (stale deploy), the string "true" or any malformed
            // value is "not claimed updating", so no line is ever printed on a
            // guess.
            d.analytics_updating === true,
            parseWeekendMarket(d.weekend_market),
          );
        },
      )
      .catch((err: unknown) => {
        // An abort (remove / reset / unmount) is benign — the canceller already
        // owns the cleanup. Just drop the (possibly stale) abort ref and return.
        if (controller.signal.aborted) {
          lazyAbortRef.current.delete(id);
          return;
        }
        // WR-01: a real failure (network throw, non-ok, non-array body) leaves
        // `addedReturnsById[id]` UNDEFINED so the add seam's
        // `addedReturnsById[s.id] === undefined` guard re-fires the fetch on a
        // subsequent remove + re-add. Honest degrade: no fabricated series, the
        // strategy stays warm-up-gated out until a retry succeeds.
        console.warn(
          "[ScenarioComposer] /api/strategies/<id>/returns fetch failed",
          { id, err },
        );
        // HONEST-05 (C-4 fetch-error row) — a failure is not an error message
        // and it is not a settled absence either. The panel must not spin an
        // em-dash pair forever with nothing said, so it records "we could not
        // ask" (no red, no zeros, and NO claim about the strategy). The series
        // stays unsettled and retryable (WR-01, above).
        markMetricsUnavailable();
        clearInflight();
      });
  }, []);

  // Cancel any in-flight lazy fetches on unmount (no setState after unmount).
  useEffect(() => {
    const inflight = lazyAbortRef.current;
    return () => {
      for (const c of inflight.values()) c.abort();
      inflight.clear();
    };
  }, []);

  // -------------------------------------------------------------------------
  // Phase 23 / PERSIST-02 — Save / Update / Save-as-new + codec-trichotomy Open.
  // -------------------------------------------------------------------------

  // WEIGHTS-02 (Phase 112, Pitfall 1) — the per-key `api_key_id`s whose stored
  // leverage must survive Save. Folded into `pruneLeverageToDraftRefs` at both
  // Save call sites so a leverage-only edit on an INCLUDED per-key source (no
  // weightOverride, no toggle entry) is NOT dropped at Save.
  //
  // Phase 151 AUM-04 — DELIBERATELY NOT narrowed with `dataSourceKeys`, and
  // deliberately decoupled from `usePerKeySources`. The keep-set stays on the
  // allocator-ELIGIBLE basis because "not YET contributing" is TEMPORARY: the
  // key gets its series on the next sync, and the row returns. Narrowing the
  // keep-set to the contributing set — or emptying it whenever the per-key path
  // is momentarily inactive (a reopened book draft syncs to blank mode while
  // `targetEntryMode` stays frozen on the old all-or-nothing gate) — would
  // silently destroy leverage the allocator saved. That is the exact
  // Phase-112 / WEIGHTS-02 defect class, and silent destruction must be
  // impossible. Preserving an entry keyed to a LIVE allocator key is never
  // stranding: `allocatorEligibleApiKeyIds` is by construction not stale.
  const eligiblePerKeyIds = useMemo(
    () => payload.allocatorEligibleApiKeyIds ?? [],
    [payload.allocatorEligibleApiKeyIds],
  );

  // Reset wrapper — clears the loaded-scenario tracking alongside the hook's
  // localStorage clear so a fresh draft is no longer "the open saved scenario".
  // Every reset path (banner Reset, ResetConfirmationModal confirm, commit
  // success) routes through this so loadedScenarioId can never go stale.
  const handleReset = useCallback(() => {
    scenario.reset();
    setLoadedScenarioId(null);
    setLoadedScenarioName(null);
    setLoadedReadonly(false);
    setOpenNotice(null);
    setNameInputOpen(false);
    setSaveError(null);
    // v1.5 PERSIST-01 — a reset leaves the upgraded-v2 provenance context; the
    // fresh draft is a v3 live book, so the note must not linger.
    setShowProvenanceNote(false);
    // v1.6 MEMBER-04 — a reset drops the reopened membership too, so the
    // ineligible-member disclosure must not linger onto the fresh live book.
    setShowMembershipNote(false);
    // Phase 151 AUM-01 — the AUM seed is released here too:
    // `scenario.reset()` drops `draft.manualAumUsd`, so a
    // touched input would keep DISPLAYING an override the fresh draft no longer
    // holds. Un-touching lets the seed effect re-seed from the fresh live sum
    // (or back to empty in blank mode). The write itself now lives in
    // `resetAllTransientState()` (called below) so the two saved-scenario opens
    // get it too — see SP-C1 there.
    // CONSTIT-03 — per-key exclusions now live in `scenario.draft.toggleByScopeRef`
    // and are cleared automatically by `scenario.reset()` (draft → default) /
    // `scenario.hydrateFromSaved()` (draft replaced), so no separate ephemeral-map
    // reset is needed here. A stale exclusion can no longer carry across a reset
    // or a saved-scenario open (the WR-02 invariant survives via draft replacement).
    // LEV-02 (HIGH-1) — clear the per-strategy leverage overlay on EVERY reset /
    // commit-success. Unlike include-map (never persisted), leverageByRef is
    // FOLDED INTO the draft at the next Save (setLeverageOverrides at POST/PUT),
    // so a stale multiplier that survives a reset both (a) silently re-levers any
    // matching leg in the fresh draft's projection AND (b) persists into a
    // brand-new scenario the user never leveraged. The two scenario-OPEN seams
    // already rehydrate-REPLACE it; reset/commit is the third seam that must drop
    // it (the exact class the WR-02 include-map clear above fixes). Every ref
    // back to the 1× default on a fresh live book.
    // WEIGHTS-03 / F1 — the transient Target-mode UI state rides the SAME reset
    // seam: a fresh/reset book carries no row-level leverage, mode or solve
    // outcome. Routed through the unified reset so no seam can drop a twin.
    resetAllTransientState();
    // UNIFY-02 — if a dirty-draft mode switch parked a pending segment, apply
    // it now (on the SAME confirm that discards the draft). `reset()` re-inits
    // the draft from `holdingsSummary`, which itself depends on `entryMode`, so
    // flipping the mode here re-seeds against the newly-selected front door.
    setPendingMode((pending) => {
      if (pending !== null) setEntryMode(pending);
      return null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario.reset]);

  // UNIFY-02 / Pitfall 5 — segment click. A clean draft switches immediately;
  // a dirty draft (diffCount > 0) parks the target in `pendingMode` and opens
  // the existing reset confirmation. We NEVER call `scenario.reset()` / re-seed
  // directly here — the confirm path (`handleReset`) is the only mutator, so a
  // mode switch can never silently wipe in-progress edits.
  const handleEntryModeSelect = useCallback(
    (mode: "book" | "blank") => {
      if (mode === entryMode) return;
      // ENGINE-03 — refuse book entry when the book gate is not satisfied. The
      // book segment is hidden in that case (see the radiogroup below), so this
      // is defense-in-depth: no code path (arrow-key, a future re-show) can land
      // the composer in an engineless book mode.
      // Phase 151 AUM-04 — repointed to the SPLIT gate, canEnterBook-adjacent:
      // this guard and `canEnterBook` must agree or a partial book would render
      // a segment its own click handler refuses.
      if (mode === "book" && !(payload.bookEntryGateSatisfied ?? false)) return;
      if (scenario.diffCount > 0) {
        setPendingMode(mode);
        setResetModalOpen(true);
        return;
      }
      setEntryMode(mode);
    },
    [entryMode, scenario.diffCount, payload.bookEntryGateSatisfied],
  );

  // Open a saved scenario. The row's persisted draft is decoded through the
  // SAME codec the hook uses on a localStorage read (M-0153: never a bare
  // `row.draft as ScenarioDraft`). The default draft (current holdings) is the
  // codec's absent/corrupt fallback and the schema source of truth.
  //   ok       → hydrate + adopt the id (editable).
  //   readonly → hydrate (the user's real data) + adopt the id, but block the
  //              Update gesture and show the read-only notice.
  //   reset    → do NOT hydrate (never a silent empty composer) — show the
  //              honest "older format" notice; the open is refused.
  const openSavedScenario = useCallback(
    (row: SavedScenarioRow) => {
      setSaveError(null);
      // ENGINE-03 (Phase 63) — drift is "does the saved draft match the LIVE
      // book?", so the reference draft MUST carry the LIVE holdings fingerprint
      // (see the drift derivation below, which documents exactly this intent).
      // Use rawHoldingsSummary, NOT the presentation-gated `holdingsSummary`
      // memo: a gate=false holder now initializes to BLANK, which switches
      // `holdingsSummary` to [] (empty fingerprint) and would make EVERY reopen
      // look drifted — falsely suppressing the MEMBER-04 ineligible disclosure
      // for a book draft the live book still matches. In book mode the two are
      // identical, so this is a no-op there.
      // Phase 170.4 D-10: its fingerprint is the contributing row set's, the
      // same one the hook seeds from, so a book draft the live book still
      // matches is not drifted.
      const defaultDraft = defaultDraftFromHoldings(
        rawHoldingsSummary as Parameters<typeof defaultDraftFromHoldings>[0],
        computeHoldingsFingerprint(rawFingerprintRows),
      );
      // WR-04 (Phase 29 review): `row.draft` is `unknown`. The stringify→parse
      // roundtrip re-serializes data that was already a parsed object; a value
      // containing a BigInt throws a TypeError, and `JSON.stringify(undefined)`
      // returns the JS value `undefined` (not a string). The pre-fix code let
      // the TypeError escape and fed `undefined` into the codec's `string|null`
      // param (which treats null as "absent" → silently hydrates the DEFAULT
      // draft — masking the failure). Guard the serialization and route any
      // failure to the SAME honest "older format" reset notice (Rule 12: fail
      // loud, never a silent empty/default composer).
      let serializedDraft: string | undefined;
      try {
        serializedDraft = JSON.stringify(row.draft);
      } catch (err) {
        console.warn(
          "[ScenarioComposer] saved portfolio draft could not be serialized (WR-04)",
          err,
        );
        serializedDraft = undefined;
      }
      if (typeof serializedDraft !== "string") {
        setOpenNotice(
          "This saved scenario uses an older format and can't be reopened.",
        );
        return;
      }
      const decoded = scenarioDraftCodec(defaultDraft).decode(serializedDraft);

      if (decoded.outcome === "reset") {
        // Older incompatible / corrupt format — honest notice, no hydrate.
        setOpenNotice(
          "This saved scenario uses an older format and can't be reopened.",
        );
        return;
      }

      // Review WR-02 — every COMPLETED open (readonly or ok, below) is a new
      // per-open context for the ProvenanceNote: bump the nonce so the note's
      // key changes and it remounts un-dismissed, even when the SAME upgraded-v2
      // scenario is reopened back-to-back. Deliberately AFTER the reset-outcome
      // refusal above: a refused open changes nothing and must not resurrect a
      // dismissed note on the next render.
      setProvenanceOpenNonce((n) => n + 1);

      // Re-review WR-01 — drift is decided SYNCHRONOUSLY here, with the same
      // predicate the hook's storedMismatch derives on the next render: the
      // saved draft's fingerprint vs the LIVE holdings' (defaultDraft carries
      // the live fingerprint by construction). On a drifted open the hook's
      // working draft falls back to the windowless default — the saved draft,
      // window included, is NOT applied — so seeding the owner's window would
      // display/compute at a window the working draft does not carry, and a
      // save ("Update portfolio" is deliberately ungated on drift) would
      // persist something OTHER than what is shown. The owner's window is
      // seeded ONLY on the same condition that applies the saved draft's
      // strategies/weights: no drift. On drift the working draft did not change,
      // so its window (its own, or the common period) does not change either.
      // CR-01 (Phase 63 review) — drift via the SHARED `isDraftDrifted`
      // predicate, the SAME helper (and the same two fingerprints) the hook's
      // storedMismatch consumes, so the reopen decision and the hook's
      // apply/discard decision can never diverge. `defaultDraft` above carries
      // the LIVE-book fingerprint (built from rawHoldingsSummary); the gated
      // default carries the fingerprint of what the composer presents THIS
      // render (`[]` in forced-blank). A saved draft that matches EITHER is not
      // drifted → applied, its window seeded, its membership disclosed — all
      // consistently.
      // v1.6 MEMBER-04 (DERIVE-AND-STAMP, gate-only). An UPGRADED (v2/v3) or an
      // underived-v4 round-tripped draft decodes with `memberKeyIds === undefined`.
      // Resolve it from the live gate + eligible set and STAMP it into the WORKING
      // draft so the draft is self-describing IMMEDIATELY: the next localStorage
      // persist writes a v4-with-membership blob and `entryMode` stops being a
      // load-bearing signal (the blocker's spirit-of-(b) fix). A genuine-v4 draft
      // (membership already defined) hydrates UNCHANGED — its dropped members are
      // intersected out at compute and disclosed below. This is the gate-only
      // DERIVE, distinct from the entryMode-aware STAMP on the SAVE path.
      //
      // 151 review CR-02 — repointed onto the SPLIT gate + the CONTRIBUTING set.
      // Under a partial book the old flag is false, so an underived draft was
      // stamped `[]` — the schema's meaning for "blank-authored, no book
      // members" — even though the composer was about to blend the contributing
      // keys per-key. The derive must name what the engine actually blends, or
      // the reopened draft describes a portfolio it does not model.
      const hydratedValue =
        // 293 (D2): with no capital known the derive would say "blank"; left for a later open.
        decoded.value.memberKeyIds === undefined && !noKeyCapitalKnown
          ? setMemberKeyIds(
              decoded.value,
              deriveMembershipFromGate(
                payload.bookEntryGateSatisfied ?? false,
                payload.contributingApiKeyIds ?? [],
              ),
            )
          : decoded.value;

      // F-1 (red-team) — the entry mode the OPENED draft itself implies, keyed on
      // its OWN authored holdings basis (its `init_holdings_fingerprint`), NOT the
      // stale session mode. A draft whose fingerprint matches the LIVE book was
      // authored in book mode (seeded from holdings); one carrying the empty-
      // holdings fingerprint was authored blank (added-only, `[]` seed). Book is
      // only representable when a per-source engine exists, so a book-authored
      // draft under an engineless session stays blank — the pinned forced-blank
      // reopen (CR-01 case (a)) — and its persisted membership is then protected
      // on save by `memberKeyIdsForUpdate`.
      //
      // 151 review CR-02 (discharges DEF-151-05-B) — "a per-source engine
      // exists" is `bookEntryGateSatisfied`, NOT the all-or-nothing flag: a
      // PARTIAL book has a per-source engine over its contributing keys, and
      // `usePerKeySources` already runs on exactly that gate. Left frozen, a
      // partial-book allocator who saved a BOOK draft reopened it in BLANK mode
      // — `holdingsSummary` gated to `[]`, their book rows gone — while the
      // engine basis and the membership stamp disagreed with what was on screen.
      //
      // Keyed on the FINGERPRINT, deliberately NOT the membership: a book draft
      // can legitimately carry EMPTY membership (a pre-STAMP save, or a book save
      // made while the gate was off) yet must still reopen as book — keying on
      // membership would misclassify it as blank and strip its holdings basis
      // (regressing the Phase-59 reopen-window suite). Syncing the session to
      // THIS (below, on a non-drifted open) makes the engine basis
      // (`usePerKeySources`) and the save-time membership stamp both track what is
      // ACTUALLY modeled on screen, closing BOTH the composer-vs-compare number
      // divergence AND the silent membership wipe/stamp on "Update portfolio".
      const liveBookFingerprint = defaultDraft.init_holdings_fingerprint;
      const draftIsBookAuthored =
        liveBookFingerprint !== "" &&
        decoded.value.init_holdings_fingerprint === liveBookFingerprint;
      const targetEntryMode: "book" | "blank" =
        draftIsBookAuthored && (payload.bookEntryGateSatisfied ?? false)
          ? "book"
          : "blank";

      // Re-review WR-01 / CR-01 (Phase 63) — drift is decided against the mode we
      // are about to ADOPT, not the current session mode, so the reopen decision
      // and the hook's next-render `storedMismatch` (which recomputes at the
      // synced entryMode) can never diverge. The gated fingerprint for the target
      // mode: book → the LIVE-book fingerprint; blank → the empty-holdings
      // fingerprint (the composer seeds `[]` in blank mode). The live-book
      // fingerprint stays the second predicate arm, so a book draft matching the
      // live book is applied regardless of the mode we land in.
      const targetGatedFingerprint =
        targetEntryMode === "book"
          ? liveBookFingerprint
          : computeHoldingsFingerprint([]);
      const drifted = isDraftDrifted(
        decoded.value.init_holdings_fingerprint,
        targetGatedFingerprint,
        liveBookFingerprint,
      );

      // Sync the session mode to the opened draft — ONLY on a non-drifted open
      // (the saved draft is actually applied). On drift the working draft falls
      // back to the current-mode default (the saved draft is NOT applied), so its
      // mode must not change. React batches this with the hydrateFromSaved
      // setValue below into a single re-render, so `storedMismatch` recomputes at
      // the adopted mode in the same commit — no transient drift/apply flicker.
      if (!drifted) setEntryMode(targetEntryMode);

      if (decoded.outcome === "readonly") {
        // Newer-version blob: hydrate the user's real data but block edits.
        scenario.hydrateFromSaved(hydratedValue);
        // CONSTIT-03 — per-key exclusions live in the draft's toggleByScopeRef,
        // so hydrateFromSaved (draft replacement) adopts exactly the saved
        // scenario's per-source state; no separate ephemeral-map reset needed.
        // LEV-02 (T-90.5-12) — REPLACE leverage from the saved draft (never
        // merge): closes the latent session-bleed (leverageByRef was never reset
        // on open). sanitizeLeverageMap clamps a tampered/legacy value on read
        // (T-90.5-09); an absent field → {} (every ref back to the 1× default).
        // M-1 (round-2) — on DRIFT the saved draft is NOT applied (the hook falls
        // back to the windowless default working draft), so its leverage must NOT
        // seed either — mirror the window drift-branch below. Seeding refused-
        // draft multipliers onto the fresh default would project it under
        // leverage it never had, and an "Update" would persist default-draft +
        // stale leverage.
        // WEIGHTS-03 / F1 — clear the transient Target-mode UI state on open via
        // the unified reset (mode/solve never persist, so a reopened scenario
        // starts every row in Leverage mode), THEN reseed leverage from the saved
        // draft. The reset's leverage clear is immediately overridden by the
        // reseed below (direct value setter — last write wins); both twins are
        // cleared through the one shared path so neither can be dropped.
        resetAllTransientState();
        setLeverageByRef(
          drifted ? {} : sanitizeLeverageMap(decoded.value.leverageOverrides),
        );
        // The saved window (when there is one) is already in the hydrated draft,
        // which `coverageWindow` reads. A readonly blob is NOT the upgraded-v2 path,
        // so the provenance note never shows here (Pitfall 3).
        setShowProvenanceNote(false);
        // A readonly (newer-version) open is not an ineligible-member disclosure
        // path; clear any lingering flag from a prior open.
        setShowMembershipNote(false);
        setLoadedScenarioId(row.id);
        setLoadedScenarioName(row.name);
        setLoadedReadonly(true);
        setOpenNotice(
          "This scenario was saved by a newer version and is read-only here.",
        );
        setNameInputOpen(false);
        return;
      }

      // ok — adopt the draft + id; clear any prior notice / readonly flag. The
      // fingerprint-mismatch banner (drift) derives automatically from the
      // hydrated draft's fingerprint vs current holdings — no special-casing.
      // hydratedValue carries the DERIVE-AND-STAMP for an underived draft so the
      // reopened working draft is self-describing (v1.6 MEMBER-04).
      scenario.hydrateFromSaved(hydratedValue);
      // CONSTIT-03 — per-key exclusions live in the draft's toggleByScopeRef, so
      // hydrateFromSaved (draft replacement) adopts exactly the saved scenario's
      // per-source state; no separate ephemeral-map reset needed.
      // LEV-02 (T-90.5-12) — REPLACE leverage from the saved draft (never merge):
      // closes the latent session-bleed (leverageByRef was never reset on open).
      // sanitizeLeverageMap clamps a tampered/legacy value on read (T-90.5-09);
      // an absent field → {} (every ref back to the 1× default).
      // M-1 (round-2) — on DRIFT the saved draft is NOT applied (the working
      // draft is the windowless default), so its leverage must NOT seed either —
      // the SAME drift-branch rule the window below follows. Otherwise the fresh
      // default draft projects under the refused draft's multipliers, and an
      // "Update portfolio" would persist the default draft + stale leverage.
      // WEIGHTS-03 / F1 — clear the transient Target-mode UI state on open via the
      // unified reset (see the readonly branch above), THEN reseed leverage from
      // the saved draft: a reopened scenario starts every row in Leverage mode;
      // the solved L already rehydrated through leverageByRef.
      resetAllTransientState();
      setLeverageByRef(
        drifted ? {} : sanitizeLeverageMap(decoded.value.leverageOverrides),
      );
      // v1.5 PERSIST-01 — the window needs no step here: `coverageWindow` reads the
      // hydrated draft's window, or derives the common period when it has none, and
      // the engineState memo recomputes TODAY's numbers at it (no stored series is
      // replayed). On a DRIFTED open the saved draft is not applied, so neither is
      // its window (re-review WR-01).
      // The provenance note is raised only for an upgraded-v2 draft (decode reason
      // "upgraded_v2_chain", window absent): any other windowless "ok" does not
      // predate windows, and a note about a drifted draft would explain something
      // that was not applied.
      if (drifted) {
        setShowProvenanceNote(false);
        // On drift the saved draft is NOT applied (the working draft is the
        // windowless default), so its persisted membership is not in play — no
        // ineligible-member disclosure either.
        setShowMembershipNote(false);
      } else {
        if (decoded.value.window) {
          setShowProvenanceNote(false);
        } else {
          setShowProvenanceNote(decoded.reason === "upgraded_v2_chain");
        }
        // v1.6 MEMBER-04 ineligible disclosure — a PERSISTED member id no longer
        // in the SSR-eligible set drops at compute; disclose it (never silent).
        // Read the RAW decoded membership (not hydratedValue): an underived draft
        // has no persisted membership, so its derived set is eligible-only and
        // yields no dropped members (no false note).
        const eligibleSet = new Set(payload.eligibleApiKeyIds ?? []);
        const droppedMembers = (decoded.value.memberKeyIds ?? []).filter(
          (id) => !eligibleSet.has(id),
        );
        setShowMembershipNote(droppedMembers.length > 0);
      }
      setLoadedScenarioId(row.id);
      setLoadedScenarioName(row.name);
      setLoadedReadonly(false);
      setOpenNotice(null);
      setNameInputOpen(false);
    },
    // hydrateFromSaved/reset are
    // stable useCallbacks; the setters are stable; rawHoldingsSummary is the
    // LIVE-book drift reference. CR-01 — `holdingsSummary` (the presentation-
    // gated memo, `[]` in blank mode) is the GATED half of the shared drift
    // predicate, so the callback must re-create when the entry mode flips it,
    // else a forced-blank reopen would judge drift against a stale gated
    // fingerprint. v1.6 MEMBER-04 also reads the live gate + eligible set
    // (DERIVE-AND-STAMP + ineligible disclosure), so re-create when they change —
    // a stale eligible set would misjudge dropped members.
    // 151 review CR-02 — the mode-sync + DERIVE now read the SPLIT gate and the
    // contributing set, so both join the dep list. `eligibleApiKeyIds` stays: it
    // is still the basis of the ineligible-member disclosure below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      rawHoldingsSummary,
      rawFingerprintRows,
      holdingsSummary,
      scenario.hydrateFromSaved,
      payload.bookEntryGateSatisfied,
      noKeyCapitalKnown,
      payload.contributingApiKeyIds,
      payload.eligibleApiKeyIds,
    ],
  );

  // Register the imperative Open handler with the parent (the saved-scenarios
  // list, a later plan). Re-registers when the handler identity changes.
  // useEffectEvent reads the latest `onRegisterOpen` without a ref written
  // during render, which the react-hooks/refs lint forbids.
  const registerOpen = useEffectEvent((fn: typeof openSavedScenario) => {
    onRegisterOpen?.(fn);
  });
  useEffect(() => {
    registerOpen(openSavedScenario);
  }, [openSavedScenario]);

  // Phase 116 / ADDALLOC-01 — register the imperative open-Browse handler with
  // the host (AllocationsTabs), mirroring the onRegisterOpen seam above. The
  // handed-out function simply opens the StrategyBrowseDrawer; the host calls it
  // from the context-aware "+ Strategy" header button. Registered once on mount
  // (the handler only closes over the stable setBrowseOpen setter).
  // Same useEffectEvent seam as above (react-hooks/refs): no render-time ref.
  const registerOpenBrowse = useEffectEvent((fn: () => void) => {
    onRegisterOpenBrowse?.(fn);
  });
  useEffect(() => {
    const openBrowse = () => setBrowseOpen(true);
    registerOpenBrowse(openBrowse);
  }, []);

  // BENCH-01 — fetch the shared BTC closes once on mount. The route returns
  // `{ prices, dropped, through }` (Phase 169.4 D-67) and answers a no-store 503
  // on its own read errors (Phase 169.2), so any non-2xx / wrong-shape / no-close
  // / thrown result leaves `btc` null → the benchmark section shows the honest
  // empty state and the overlay is hidden (never a red alert). `parseBtcCloses`
  // is the shape guard: the OLD returns body (an array) is null, never misread.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/benchmark/btc/prices")
      .then((r) => {
        if (!r.ok) {
          // F-08: a persistent non-2xx (500 / CDN / route-contract break) is
          // otherwise invisible — the honest-degrade state hides it. Log so a
          // regression is visible in production console rather than silently
          // swallowed. Keep the degrade (null → btc stays null).
          console.warn(
            "[ScenarioComposer] /api/benchmark/btc/prices non-ok response",
            { status: r.status },
          );
          return null;
        }
        return r.json();
      })
      .then((d) => {
        if (cancelled) return;
        const closes = parseBtcCloses(d);
        if (d !== null && closes === null) {
          // F-08: a 2xx body of another shape (a stale cached returns array, a
          // contract break) degrades like a failed fetch; log it so it is seen.
          console.warn("[ScenarioComposer] /api/benchmark/btc/prices unexpected body shape");
        }
        setBtc(closes !== null && closes.prices.length > 0 ? closes : null);
      })
      .catch((err) => {
        if (cancelled) return;
        // F-08: a thrown fetch (network / abort / JSON parse) is also logged
        // so the silent degrade is observable. State stays honest.
        console.warn("[ScenarioComposer] /api/benchmark/btc/prices fetch failed", err);
        setBtc(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Validate the trimmed name against the SQL CHECK (1..120) mirrored in the
  // save route. Returns the trimmed name on success, or null after setting the
  // inline error copy (UI-SPEC §Copywriting).
  function validateName(raw: string): string | null {
    const trimmed = raw.trim();
    if (trimmed.length < 1) {
      setNameError("Enter a name to save this scenario.");
      return null;
    }
    if (trimmed.length > 120) {
      setNameError("Scenario names are limited to 120 characters.");
      return null;
    }
    setNameError(null);
    return trimmed;
  }

  // MEMBER-04 (STAMP — entryMode-aware). The membership a NEW save persists.
  // Book mode + a per-source engine ⇒ the ids that engine blends; anything else
  // (blank mode, OR a book with no engine) ⇒ [] EVEN when the gate is true — the
  // F5 STAMP closure: a blank draft must never inherit the book members. This is
  // DELIBERATELY the entryMode-aware rule, NOT the gate-only
  // `deriveMembershipFromGate` (which ignores entryMode and is the upgrade-READ
  // rule); using derive here would re-open F5 by stamping book members onto a
  // blank draft whenever the live gate happens to be satisfied.
  //
  // 151 review CR-02 + WR-07 — the stamp names WHAT THE ENGINE BLENDS, on the
  // same two signals `usePerKeySources` runs on:
  //   • the gate is `bookEntryGateSatisfied` (not the all-or-nothing flag), so a
  //     partial-book BOOK save stops persisting `[]`, the schema's meaning for
  //     "blank-authored" — a saved row that lied about what it models, and which
  //     compare then computed added-only while the composer blended per-key.
  //   • the id set is `contributingApiKeyIds` (not the role-BLIND
  //     `eligibleApiKeyIds`), which by construction still carries the owner's
  //     MANAGER-side keys. Those keys are not engine units (151 AUM-04 narrowed
  //     `perKeyAdapterOutput` to the contributing set), so stamping them would
  //     over-claim membership the projection never blended — and the phase's own
  //     partial-book note says a manager key "belongs to NEITHER count".
  // For a pre-split allocator (no manager keys, all-or-nothing gate true) the
  // two sets are identical, so nothing changes for the existing population.
  const memberKeyIdsForSave =
    entryMode === "book" && (payload.bookEntryGateSatisfied ?? false)
      ? (payload.contributingApiKeyIds ?? [])
      : [];

  // F-1 (red-team) — the membership an UPDATE (PUT) of the loaded scenario
  // persists. After `openSavedScenario` syncs the session mode to the reopened
  // draft, `memberKeyIdsForSave` (the entryMode-aware stamp) already matches
  // what is modeled, so an Update round-trips membership faithfully. The ONE
  // exception is the ~0-user edge the mode-sync cannot represent: a reopened
  // BOOK draft with NO per-source engine. Book mode is unrenderable there, so
  // the session is forced to blank and the blank stamp would be `[]` — silently
  // converting the persisted book draft to blank-authored. Preserve the working
  // draft's OWN existing membership instead: silent membership destruction must
  // be impossible. Guarded on the gate (not on entryMode) so a genuinely
  // blank-authored draft in a gate-off session — existing membership `[]` —
  // still saves `[]`, never resurrecting members. NEW saves (POST) keep using
  // `memberKeyIdsForSave` (MEMBER-04's entryMode-aware STAMP contract); this
  // only affects the reopen→Update seam.
  //
  // 151 review CR-02 — repointed to the SPLIT gate, in lockstep with the
  // mode-sync above. "Unrepresentable" now means `!bookEntryGateSatisfied`: with
  // the book gate TRUE and the all-or-nothing flag false (the partial book this
  // phase enables) the reopen lands in BOOK mode and the stamp is honest, so
  // freezing membership there would instead pin a stale member set — a key that
  // has since earned its per-key series would never join the saved membership.
  //
  // Review [5] — CR-02 was right that a hard freeze is wrong, but replacing the
  // freeze with a plain overwrite re-opened the hole it was guarding. Under the
  // OLD all-or-nothing gate the freeze engaged whenever ANY eligible key lacked
  // a series, which covered the transient case for free; under SOME-semantics
  // the gate stays TRUE while one key contributes, so an Update wrote
  // `contributingApiKeyIds` straight over the saved row. An allocator with 3
  // keys in a saved book scenario, one of whose per-key series is momentarily
  // empty (backfill lag, a sync gap, the derive-dailies backlog), reopens,
  // nudges a weight, presses Update — and that key is silently gone. It does
  // not come back when its series does: persisted membership is explicit, and
  // `computeMetricsForDraft` intersects it against the live set rather than
  // re-deriving it. No message, no undo.
  //
  // So: an Update may ADD, and may drop what is no longer ELIGIBLE, but may
  // never drop a still-eligible member merely for being quiet today. Both
  // failure modes close — the newly-earning key joins (it is in the
  // contributing stamp) and the transiently-empty one survives (it is still
  // eligible) — while a revoked or disconnected key still leaves, because
  // eligibility is what it lost.
  const memberKeyIdsForUpdate = (() => {
    const existing = scenario.draft.memberKeyIds ?? [];
    // A genuinely blank-authored draft has membership `[]` and must save `[]` —
    // never resurrect members.
    if (existing.length === 0) return memberKeyIdsForSave;
    // Book mode unrenderable: the blank stamp would be `[]` and would silently
    // convert a persisted book draft to blank-authored. Freeze (F-1).
    if (!(payload.bookEntryGateSatisfied ?? false)) return existing;
    // 151 red-team G2 — THE UNION IS A BOOK-MODE RULE, and only a book-mode
    // rule. The two intents that meet on this line are genuinely different, and
    // neither is a leftover:
    //   • Review [5] (below): while the session is modelling the BOOK, an Update
    //     may never drop a still-eligible member merely for being quiet today
    //     (an empty per-key series from backfill lag is transient) — so the
    //     union of "existing ∩ still-eligible" with the contributing stamp.
    //   • MEMBER-04 / F5: converting to BLANK SLATE is an explicit act of
    //     authorship — the allocator dropped the book off the screen (zero
    //     `scenario-constituent-perkey` rows render) and the honest stamp for
    //     what they are now modelling is `[]`. Union semantics can never SHRINK
    //     membership, so before this the conversion silently persisted the old
    //     book membership and `scenario-compare.ts:182`
    //     (`usePerKeySources = memberKeyIds.length > 0`) then projected the row
    //     as a per-key BOOK blend while the composer computed it added-only —
    //     the CR-02 two-projections-of-one-portfolio defect, re-imported.
    // They are reconciled by SCOPE, not by precedence: the union only speaks for
    // a session still in book mode. A blank session's stamp wins outright —
    // reachable only DELIBERATELY here, because the unrepresentable forced-blank
    // case (gate false) already returned above.
    if (entryMode !== "book") return memberKeyIdsForSave;
    const stillEligible = new Set(payload.allocatorEligibleApiKeyIds ?? []);
    return [
      ...new Set([
        ...existing.filter((id) => stillEligible.has(id)),
        ...memberKeyIdsForSave,
      ]),
    ];
  })();

  // POST a new scenario (first save OR "save as new"). On success adopt the
  // returned id as the loaded scenario (editable, not readonly).
  async function postNewScenario(name: string) {
    setSavePending(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/allocator/scenario/saved", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          draft: setLeverageOverrides(
            setMemberKeyIds(scenario.draft, memberKeyIdsForSave),
            // M-2 — prune stranded refs so a removed leg's leverage never persists.
            // WEIGHTS-02 (Pitfall 1) — keep eligible per-key leverage-only edits.
            pruneLeverageToDraftRefs(
              leverageByRef,
              scenario.draft,
              eligiblePerKeyIds,
            ),
          ),
        }),
      });
      if (!res.ok) {
        setSaveError(saveErrorMessage(res.status, await readSaveIssues(res)));
        return;
      }
      const data: { id?: string; name?: string } = await res.json();
      if (data.id) {
        setLoadedScenarioId(data.id);
        setLoadedScenarioName(data.name ?? name);
        setLoadedReadonly(false);
        setOpenNotice(null);
      }
      setNameInputOpen(false);
      setNameValue("");
      // PERSIST-03 — let a host's saved-scenarios list refetch the new row.
      onScenarioSaved?.();
    } catch {
      // A thrown fetch is a genuine network failure — the generic copy is honest.
      setSaveError(SAVE_ERROR_GENERIC);
    } finally {
      setSavePending(false);
    }
  }

  // PUT the current draft back to the open scenario row (the "Update scenario"
  // gesture). Blocked when the loaded scenario is readonly.
  async function putUpdateScenario() {
    if (!loadedScenarioId || loadedReadonly) return;
    setSavePending(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/allocator/scenario/saved/${loadedScenarioId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: loadedScenarioName ?? "Scenario",
            draft: setLeverageOverrides(
              setMemberKeyIds(scenario.draft, memberKeyIdsForUpdate),
              // M-2 — prune stranded refs so a removed leg's leverage never persists.
              // WEIGHTS-02 (Pitfall 1) — keep eligible per-key leverage-only edits.
              pruneLeverageToDraftRefs(
                leverageByRef,
                scenario.draft,
                eligiblePerKeyIds,
              ),
            ),
          }),
        },
      );
      if (!res.ok) {
        setSaveError(saveErrorMessage(res.status, await readSaveIssues(res)));
      } else {
        // PERSIST-03 — let a host's saved-scenarios list refetch (name/order).
        onScenarioSaved?.();
      }
    } catch {
      // A thrown fetch is a genuine network failure — the generic copy is honest.
      setSaveError(SAVE_ERROR_GENERIC);
    } finally {
      setSavePending(false);
    }
  }

  // Submit the inline name input (first save or save-as-new fork).
  function handleNameSubmit() {
    const name = validateName(nameValue);
    if (name === null || bookDraftWithoutCapital) return;
    void postNewScenario(name);
  }

  // M3 — Empty state computed flag. The early-return moves to the END of
  // the hook list so React's hook ordering invariant is preserved across
  // the empty → "added a strategy" transition (otherwise the second
  // render would call MORE hooks than the first, triggering React's
  // "Rendered more hooks than during the previous render" guard).
  //
  // UNIFY-02 — gate on the RAW book (`hasLiveBook`), NOT the mode-narrowed
  // `holdingsSummary`. The empty-state card is the front door for a genuinely
  // no-book allocator. A book allocator who toggles to "blank" mode with
  // nothing added yet must STILL reach the main body (so the entry-mode control
  // stays on-screen and they can toggle back) — otherwise blank mode would trap
  // them in the empty-state card with no way back to "From my book".
  const isEmptyState =
    !hasLiveBook && scenario.draft.addedStrategies.length === 0;

  // -------------------------------------------------------------------------
  // B4 — Build lookup maps from payload.strategies (NO pre-casting at the
  // call site). The maps are the canonical channel for added-strategy
  // returns + metadata; the adapter merges them with the lightweight
  // AddedStrategy[] coming from scenario.draft.
  // -------------------------------------------------------------------------
  // Note on the `as unknown as DailyPoint[]` cast: the upstream
  // StrategyAnalytics type declares `daily_returns: Record<string, Record<string,
  // number>>` (a year-keyed nested record), but the runtime payload from
  // queries.ts often surfaces it as `DailyPoint[]` for the scenario sandbox
  // path. The adapter (and downstream computeScenario engine) consume
  // `DailyPoint[]`. When the field is missing or shaped wrong at runtime, we
  // fall back to `[]`, which the frozen scenario-adapter warm-up gate
  // already excludes from the projection (Plan 01 D-01 + warm-up gate).
  // M-0100: index the catalog by strategy id ONCE so the two added-strategy
  // lookups below do O(1) Map.get per added strategy instead of an O(M)
  // `strategies.find(...)` over the full SSR-lifted catalog (the twin loops
  // were O(K·M) per run, re-scanning the whole catalog on every draft change).
  const strategyById = useMemo(
    () => new Map(strategies.map((s) => [s.strategy.id, s])),
    [strategies],
  );

  const addedStrategyReturnsLookup = useMemo<Record<string, DailyPoint[]>>(
    () => {
      const map: Record<string, DailyPoint[]> = {};
      for (const a of scenario.draft.addedStrategies) {
        const found = strategyById.get(a.id);
        const raw = found?.strategy.strategy_analytics?.daily_returns;
        // UNIFY-04 — payload (book) wins when present; otherwise the lazily-
        // fetched series fills the gap; otherwise [] (warm-up-gated out until a
        // real series arrives — NEVER a fabricated flat series). WR-05: normalize
        // the book series at this trust boundary via the canonical
        // normalizeDailyReturns (shared with the lazy /api/strategies/[id]/returns
        // route so the two boundaries can't drift) instead of a
        // `raw as unknown as DailyPoint[]` cast that silently dropped the
        // year-keyed shape to [].
        const fromBook = normalizeBookReturns(raw);
        // 164.6.6.2 plan 11 (D-18, D-22, D-23) — the conversion happens ONCE,
        // server-side, on the shared price window; this memo never converts and
        // never blends a raw BTC-unit series.
        //   - a BOOK leg: `fromBook` as delivered. The dashboard payload's
        //     `daily_returns` is ALREADY USD (plan 09), so converting it again
        //     here would apply BTC's own return twice.
        //   - a lazy NATIVE leg: the route's `daily_returns_usd`; absent (stale
        //     deploy) or `[]` (unpriced) is `[]`, warm-up-gated out like any leg
        //     without a series (T-164.6.6.2-32).
        //   - a lazy USD leg: the route's `daily_returns`, as before.
        const lazy =
          addedReturnsUnitById[a.id] != null
            ? (addedUsdReturnsById[a.id] ?? [])
            : addedReturnsById[a.id];
        map[a.id] = fromBook ?? lazy ?? [];
      }
      return map;
    },
    [
      scenario.draft.addedStrategies,
      strategyById,
      addedReturnsById,
      addedReturnsUnitById,
      addedUsdReturnsById,
    ],
  );

  // Phase 147 / SCEN-01 — the per-row `series_state` the chip + note render
  // from, merged across the SAME two supply lines as the returns lookup above
  // and in the SAME precedence: the book payload wins when the strategy is in
  // the book (that path never fires a lazy fetch), otherwise the lazily-fetched
  // value, otherwise "available" (nothing has told us anything yet → no chip).
  // Both branches narrow through the ONE shared helper, so the two paths cannot
  // disagree about what an empty series means (UI-SPEC §3 / SC2). ⛔ No branch
  // here consults the series itself — array length cannot tell computing from
  // terminal-empty, so the server owns the discriminator.
  const addedSeriesStateByRef = useMemo<Record<string, SeriesState>>(() => {
    const map: Record<string, SeriesState> = {};
    for (const a of scenario.draft.addedStrategies) {
      const found = strategyById.get(a.id);
      map[a.id] = found
        ? narrowSeriesState(found.strategy.series_state)
        : (addedSeriesStateById[a.id] ?? "available");
    }
    return map;
  }, [scenario.draft.addedStrategies, strategyById, addedSeriesStateById]);

  // Phase 237 / FACT-02 (UI-SPEC S8) — the per-row "is this strategy re-running
  // over its stored figures" flag the row's Updating line renders from, merged in
  // the SAME precedence as addedSeriesStateByRef: a strategy in the book takes the
  // book value (the My-allocation payload's `analytics_updating`, set server-side
  // by `analyticsHold`), otherwise the lazily-fetched value, otherwise false. The
  // book value wins even when it is false and a lazy body says true. ⛔ The
  // composer reads a boolean only; it never re-derives the verdict.
  const addedAnalyticsUpdatingByRef = useMemo<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const a of scenario.draft.addedStrategies) {
      const found = strategyById.get(a.id);
      map[a.id] = found
        ? found.strategy.analytics_updating === true
        : (addedAnalyticsUpdatingById[a.id] ?? false);
    }
    return map;
  }, [scenario.draft.addedStrategies, strategyById, addedAnalyticsUpdatingById]);

  // UNIFY-04 — the display names of added strategies whose lazy returns fetch
  // is still in flight, for the honest "loading returns…" affordance. Derived
  // from the loading-id set ∩ the current added strategies (an id that was
  // removed mid-flight drops out of the message).
  const loadingReturnsAddedNames = useMemo(() => {
    if (loadingReturnsIds.size === 0) return [] as string[];
    return scenario.draft.addedStrategies
      .filter((a) => loadingReturnsIds.has(a.id))
      .map((a) => a.name);
  }, [loadingReturnsIds, scenario.draft.addedStrategies]);

  // Phase 147 / SCEN-01 (RESEARCH P6) — the HYDRATION seam. `fetchAddedReturns`
  // used to have exactly two call sites, both ADD seams (handleAddStrategy just
  // below, and the BridgeDrawer onAdd) — so a strategy that entered the draft in
  // a PREVIOUS session never got fetched. `addedReturnsById` starts empty on
  // every fresh mount, so a page refresh or an `openSavedScenario` reopen left
  // every added leg contributing [] again and the SCEN-01 symptom survived the
  // phase's column fix one F5 later. This effect covers BOTH un-fixed entry
  // paths (reopen and localStorage-draft hydration) because both land their
  // strategies in `draft.addedStrategies` on a mount where `addedReturnsById` is
  // empty.
  //
  // It reuses the add seam's guard predicate VERBATIM — not in the book, and not
  // already resolved — and leans on `fetchAddedReturns`' own `lazyAbortRef`
  // in-flight guard (:1315) for idempotence. ⛔ Deliberately NO second dedup
  // mechanism (no ref flag, no mount-once latch): the fetch function already
  // dedupes, and a parallel mechanism is exactly the drift this phase exists to
  // prevent.
  //
  // Phase 213 F5 — a FAILED probe is terminal for this effect. A failure writes
  // only `addedMetricsById[id] = "unavailable"` and leaves `addedReturnsById[id]`
  // undefined (WR-01, so remove + re-add retries), which the guard above reads as
  // "not resolved" and would re-fetch whenever ANY dependency changed (another leg
  // added or settled). A figure could then render on the nullish => 365 rule, blank
  // when the silent retry put the leg back in flight, and return on a different
  // basis. The extra conjunct reads state that already exists; it is not a second
  // dedup mechanism. Removing the leg purges its `addedMetricsById` entry
  // (handleRemoveAdded), so remove + re-add is still the retry.
  useEffect(() => {
    for (const a of scenario.draft.addedStrategies) {
      if (
        !strategyById.has(a.id) &&
        addedReturnsById[a.id] === undefined &&
        addedMetricsById[a.id] !== "unavailable"
      ) {
        fetchAddedReturns(a.id);
      }
    }
  }, [
    scenario.draft.addedStrategies,
    strategyById,
    addedReturnsById,
    addedMetricsById,
    fetchAddedReturns,
  ]);

  // UNIFY-04 — the single add seam for catalog adds (empty-state drawer,
  // main-body drawer, Bridge). Appends to the draft via the hook mutator, THEN
  // — when the id is not already in the book (its series isn't in
  // payload.strategies) and hasn't been fetched yet — fires the lazy returns
  // fetch so the projection moves once it resolves.
  const handleAddStrategy = useCallback(
    (s: AddedStrategy) => {
      scenario.addStrategyBrowse(s);
      if (!strategyById.has(s.id) && addedReturnsById[s.id] === undefined) {
        fetchAddedReturns(s.id);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [strategyById, addedReturnsById, fetchAddedReturns, scenario.addStrategyBrowse],
  );

  // WR-02 — the single remove seam for added strategies. `scenario.removeAddedStrategy`
  // only mutates the draft; it does NOT touch the lazy-fetch bookkeeping. Wiring the
  // raw mutator into CompositionList's onRemoveAdded left three leaks: (1) an
  // in-flight fetch for the removed id was never aborted (only unmount aborted), so
  // the request ran to completion and wrote into state for a strategy no longer in
  // the draft; (2) `addedReturnsById` accumulated entries for removed ids across a
  // multi-add session; (3) a stale entry fed WR-01's poisoning on re-add. This
  // wrapper aborts the controller and purges all three structures for the id so a
  // subsequent re-add starts clean (and re-fetches via the add seam's
  // `addedReturnsById[s.id] === undefined` guard).
  const handleRemoveAdded = useCallback(
    (id: string) => {
      scenario.removeAddedStrategy(id);
      lazyAbortRef.current.get(id)?.abort();
      lazyAbortRef.current.delete(id);
      setLoadingReturnsIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setAddedReturnsById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _drop, ...rest } = prev;
        return rest;
      });
      // BLEND-01 — purge the fetched asset_class alongside the returns so a
      // remove + re-add starts clean (mirrors the addedReturnsById purge above).
      setAddedAssetClassById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropClass, ...rest } = prev;
        return rest;
      });
      // CONSTIT-02 — purge the fetched provenance identically (settle/purge
      // symmetry with asset_class; a remove + re-add starts clean).
      setAddedProvenanceById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropProv, ...rest } = prev;
        return rest;
      });
      // 164.6.6.2 plan 11 — purge the fetched unit and USD series identically,
      // or a re-add would blend (or label) the PREVIOUS answer while the retry is
      // still in flight.
      setAddedReturnsUnitById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropUnit, ...rest } = prev;
        return rest;
      });
      setAddedUsdReturnsById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropUsd, ...rest } = prev;
        return rest;
      });
      setAddedNativeUnpricedById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropUnpriced, ...rest } = prev;
        return rest;
      });
      setAddedTinyBaseDaysById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropTiny, ...rest } = prev;
        return rest;
      });
      setAddedWeekendMarketById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropMarker, ...rest } = prev;
        return rest;
      });
      // SCEN-01 — purge the fetched series_state identically, or a re-add would
      // render a STALE "Syncing" against a retry that has not answered yet.
      setAddedSeriesStateById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropState, ...rest } = prev;
        return rest;
      });
      // Phase 237 / FACT-02 — purge the fetched updating flag identically, or a
      // re-add would print a STALE "Updating" line against a retry that has not
      // answered yet.
      setAddedAnalyticsUpdatingById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropUpdating, ...rest } = prev;
        return rest;
      });
      // HONEST-05 — purge the fetched metric pair identically. Leaving it would
      // make a re-add render the PREVIOUS answer as settled while the retry is
      // still in flight — including a settled "no computed metrics" note over a
      // strategy whose fetch simply had not returned yet (C-4's in-flight row).
      setAddedMetricsById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _dropMetrics, ...rest } = prev;
        return rest;
      });
      // LEV-02 (round-2 M-2) + WEIGHTS-04 / F1 — purge the removed leg's ENTIRE
      // transient trio (leverage overlay AND the Target-mode/solve twins) via the
      // unified reset, or it strands: leverageByRef is folded into the draft at
      // Save (setLeverageOverrides), so a removed leg's multiplier would persist
      // into a scenario that no longer contains the leg AND re-apply the instant
      // the leg is re-added; the mode/solve twins (the F1 miss) would likewise
      // reopen a re-added id in stale Target mode with a stale solve note against
      // the purged leverage — a fabricated/stale value WEIGHTS-04 forbids. Mirrors
      // the draft mutator's toggle/weight prune (scenario-state.removeAddedStrategy).
      clearRowTransientState(id);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scenario.removeAddedStrategy, clearRowTransientState],
  );

  const addedStrategyMetadataLookup = useMemo<
    Record<
      string,
      Pick<
        StrategyForBuilder,
        "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market"
      > & {
        // CONSTIT-02 — presentation-only provenance metadata carried BESIDE the
        // engine-facing Pick fields. Deliberately NOT part of StrategyForBuilder
        // (Pitfall 3): the adapter reads only the Pick fields, so these ride the
        // lookup for the wave-3 badge (via deriveProvenance) without leaking into
        // the frozen engine. The cast to the bare Pick at the adapter call sites
        // erases them from the engine-input type.
        trust_tier: string | null;
        is_composite: boolean;
        // 164.6.6.2 plan 11 (D-12, UI-SPEC E1/E2/E5) — the unit this leg's OWN
        // stored figures are in (null = USD family). Presentation-only like
        // trust_tier: it labels the row and its CAGR, and is erased by the
        // bare-Pick cast at every engine call site. It never selects a series;
        // the conversion happened server-side (see addedStrategyReturnsLookup).
        returns_unit: string | null;
        // SFH-1 — true only for a native leg the BTC price source could not price
        // (it blends as [] and is left out). Presentation-only, like returns_unit.
        native_unpriced: boolean;
        // HONEST-05 — what happened to the metric pair for this leg: answered
        // ("settled"), still asking ("pending"), or the fetch failed
        // ("unavailable"). A book leg is answered by the SSR payload itself; a
        // drawer-added leg only once its lazy fetch resolves one way or the
        // other. Presentation-only, like trust_tier: it rides the lookup and is
        // erased by the bare-Pick cast at every engine call site (Pitfall 3).
        metricsState: AddedMetricsState;
      }
    >
  >(() => {
    const map: Record<
      string,
      Pick<
        StrategyForBuilder,
        "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market"
      > & {
        trust_tier: string | null;
        is_composite: boolean;
        returns_unit: string | null;
        native_unpriced: boolean;
        metricsState: AddedMetricsState;
      }
    > = {};
    for (const a of scenario.draft.addedStrategies) {
      const found = strategyById.get(a.id);
      // HONEST-05 — the lazily-fetched entry, and the PAIR narrowed out of it.
      // `"unavailable"` carries no figures by construction, so it collapses to
      // undefined here and every `?? …` below falls through to null exactly as
      // an unanswered fetch does. The distinction is not lost — it is carried
      // by `metricsState`, whose whole job is to keep the render from turning a
      // seam fault into a claim.
      const lazyMetrics = addedMetricsById[a.id];
      const lazyPair = lazyMetrics === "unavailable" ? undefined : lazyMetrics;
      const tinyBaseDays =
        found != null ? found.strategy.tiny_base_days : addedTinyBaseDaysById[a.id];
      const weekendMarket =
        found != null ? found.strategy.weekend_market : addedWeekendMarketById[a.id];
      // BLEND-01 — build an entry for EVERY added strategy, book or drawer.
      // Previously only book strategies (`if (found)`) got an entry and a
      // non-book leg fell through to the adapter's default meta (public / null
      // / null). We now always emit an entry so a non-book leg's lazily-fetched
      // asset_class reaches the blend basis. The disclosure_tier / cagr / sharpe
      // values are byte-identical to before: `found.strategy.*` for a book
      // strategy, and the adapter's old default (public / null / null) for a
      // non-book one via the `?? …` fallbacks.
      map[a.id] = {
        disclosure_tier: found?.strategy.disclosure_tier ?? "public",
        // HONEST-05 — book payload wins; else the lazily-fetched pair from the
        // widened /returns response; else null. The SAME book-wins precedence
        // the asset_class and provenance lines below already use. The route
        // withholds these under isRankableAnalyticsRow, so a dead run's
        // leftovers can never arrive here to be rendered as live figures.
        cagr:
          found?.strategy.strategy_analytics?.cagr ?? lazyPair?.cagr ?? null,
        sharpe:
          found?.strategy.strategy_analytics?.sharpe ??
          lazyPair?.sharpe ??
          null,
        // A book leg's pair is answered by the SSR payload, so it is settled
        // whatever the lazy fetch did (the book-wins precedence above already
        // ignored the fetch for the values). A non-book leg reports what its
        // fetch achieved: no entry → still asking; `"unavailable"` → the seam
        // failed; a pair → an answer, INCLUDING a pair of nulls, which is why
        // this can never be a truthiness or null check on the values (C-4).
        metricsState:
          found != null
            ? "settled"
            : lazyMetrics === undefined
              ? "pending"
              : lazyMetrics === "unavailable"
                ? "unavailable"
                : "settled",
        // Book payload asset_class (84-03) wins; else the lazily-fetched value;
        // else null (unknown → the conservative 252 blend default).
        asset_class:
          found?.strategy.asset_class ?? addedAssetClassById[a.id] ?? null,
        // CONSTIT-02 — book payload provenance wins; else the drawer-added
        // lazily-fetched value; else null / false (no badge — honest absence).
        // Same book-wins precedence as asset_class above.
        trust_tier:
          found?.strategy.trust_tier ??
          addedProvenanceById[a.id]?.trust_tier ??
          null,
        is_composite:
          found?.strategy.is_composite ??
          addedProvenanceById[a.id]?.is_composite ??
          false,
        // 164.6.6.2 plan 11 — book wins WHOLE (the payload's `returns_unit` is
        // authoritative for a book leg, null included: a book USD leg must not
        // inherit a lazily-fetched unit); a drawer-added leg reads the unit the
        // returns route named. Both pass the one validator, so a malformed value
        // is a USD row, never label text.
        returns_unit:
          found != null
            ? parseReturnsUnit(found.strategy.returns_unit)
            : (addedReturnsUnitById[a.id] ?? null),
        // SFH-1 — book wins WHOLE, exactly like returns_unit: the payload's flag
        // is authoritative for a book leg (a book USD or priced leg must not
        // inherit a lazily-fetched claim). Strict `=== true`.
        native_unpriced:
          found != null
            ? found.strategy.native_unpriced === true
            : (addedNativeUnpricedById[a.id] ?? false),
        // 188 D-07 — the days the tiny-base rule left out of this leg's series; book wins whole
        // (the payload is authoritative for a book leg), a drawer-added leg reads the route's.
        ...(tinyBaseDays?.length ? { undefined_return_days: tinyBaseDays } : {}),
        ...(weekendMarket ? { weekend_market: weekendMarket } : {}),
      };
    }
    return map;
  }, [
    scenario.draft.addedStrategies,
    strategyById,
    addedAssetClassById,
    addedProvenanceById,
    addedReturnsUnitById,
    addedNativeUnpricedById,
    addedTinyBaseDaysById,
    addedWeekendMarketById,
    addedMetricsById,
  ]);

  // CONSTIT-02 (wave-3 render) — the per-row provenance badge variant for each
  // ADDED constituent, derived from the metadata lookup's presentation-only
  // trust_tier / is_composite via the pure `deriveProvenance` helper (composite >
  // valid tier > null). Null = honest absence (no badge). Per-key legs do NOT
  // appear here — they are api_verified by construction and badged directly in
  // the row. Presentation-only: never enters the frozen engine (Pitfall 3).
  const addedProvenanceByRef = useMemo<Record<string, ProvenanceTier | null>>(
    () => {
      const out: Record<string, ProvenanceTier | null> = {};
      for (const [id, meta] of Object.entries(addedStrategyMetadataLookup)) {
        out[id] = deriveProvenance({
          trust_tier: meta.trust_tier,
          is_composite: meta.is_composite,
        });
      }
      return out;
    },
    [addedStrategyMetadataLookup],
  );

  // 164.6.6.2 plan 11 (UI-SPEC E1/E2/E5) — added-strategy id → the unit its own
  // figures are in, or null for the USD family. A narrow projection of the
  // metadata lookup, like addedProvenanceByRef: presentation-only, never engine.
  const addedReturnsUnitByRef = useMemo<Record<string, string | null>>(() => {
    const out: Record<string, string | null> = {};
    for (const [id, meta] of Object.entries(addedStrategyMetadataLookup)) {
      out[id] = meta.returns_unit;
    }
    return out;
  }, [addedStrategyMetadataLookup]);

  // SFH-1 — added-strategy id → true when the leg is native but could not be
  // priced (left out of the blend). Same narrow-projection idiom as above.
  /** The added strategies this viewer cannot open, from the book payload or the returns route. */
  const closedByRef = useMemo<Record<string, boolean>>(
    () =>
      Object.fromEntries(
        scenario.draft.addedStrategies.map((a) => [
          a.id,
          closedById[a.id] === true || strategyById.get(a.id)?.strategy.closed === true,
        ]),
      ),
    [scenario.draft.addedStrategies, closedById, strategyById],
  );
  const addedNativeUnpricedByRef = useMemo<Record<string, boolean>>(() => {
    const out: Record<string, boolean> = {};
    for (const [id, meta] of Object.entries(addedStrategyMetadataLookup)) {
      out[id] = meta.native_unpriced;
    }
    return out;
  }, [addedStrategyMetadataLookup]);

  /**
   * Phase 152 SCEN-03 — ref → the in-memory metrics the row-detail panel shows.
   *
   * A NARROW `{cagr, sharpe}` projection of `addedStrategyMetadataLookup`, not
   * the lookup itself: the lookup's other fields (disclosure_tier, asset_class)
   * are ENGINE inputs and have no business crossing into a presentation
   * component (PATTERNS "Presentation-only props never reach the engine"; same
   * isolation `addedProvenanceByRef` above applies to trust_tier/is_composite).
   *
   * ✅ Phase 162 / HONEST-05 — the WR-02 reachability problem this projection
   * used to document is CLOSED, and the note that described it has been
   * rewritten. The statement it carried was true when written: `strategyById`
   * is built from `payload.strategies`, which is BOOK-ONLY (the
   * portfolio_strategies join, :1075), and a strategy added from the Browse
   * drawer is BY CONSTRUCTION one the allocator does not already hold — so for
   * that entire population both values were null and the panel could only ever
   * show its absence note. The fix logged in TODOS.md under Phase 152 has now
   * landed: `/api/strategies/[id]/returns` co-serves `cagr` + `sharpe` from the
   * SAME row it already reads (same RLS, no new round-trip), and
   * `addedStrategyMetadataLookup` falls back to that settled pair.
   *
   * So: a book leg carries the SSR payload's values; a drawer-added leg carries
   * the lazily-fetched pair once it settles; either may still be `null`, which
   * the panel renders as honest absence — never a fabricated 0.
   *
   * `state` rides alongside because a null pair has THREE readings the values
   * alone cannot separate (UI-SPEC C-4, as amended by the 162 silent-failure
   * audit):
   *
   *   · "pending"     — no answer yet. Em-dashes, and SILENCE.
   *   · "settled"     — the route answered and withheld the scalars of a run
   *                     that did not finish (`isRankableAnalyticsRow`) or of a
   *                     row with no analytics at all. Em-dashes + the claim
   *                     "this strategy has no computed metrics", which is now
   *                     something we actually observed.
   *   · "unavailable" — the fetch FAILED. Em-dashes + a note that says only
   *                     that we could not load them. This state used to be
   *                     folded into "settled", which meant a 40-second
   *                     PostgREST wedge printed a false claim about every
   *                     strategy the allocator dragged in.
   */
  const addedMetricsByRef = useMemo<
    Record<
      string,
      { cagr: number | null; sharpe: number | null; state: AddedMetricsState } & ConstituentFigure
    >
  >(() => {
    const out: Record<
      string,
      { cagr: number | null; sharpe: number | null; state: AddedMetricsState } & ConstituentFigure
    > = {};
    for (const [id, meta] of Object.entries(addedStrategyMetadataLookup)) {
      // HONEST-05 — `state` rides alongside the pair because the panel needs to
      // tell "no metrics" from "no answer yet" from "we could not ask"; the
      // VALUES alone cannot (all three are null).
      out[id] = {
        cagr: meta.cagr,
        sharpe: meta.sharpe,
        state: meta.metricsState,
        ...constituentFigure(strategyById.get(id)?.strategy, addedMetricsById[id]),
      };
    }
    return out;
  }, [addedStrategyMetadataLookup, strategyById, addedMetricsById]);

  // -------------------------------------------------------------------------
  // Build scenario projection via the series-space adapter + frozen scenario.ts
  // engine. Read-only-tokens model: live holdings are FIXED context with no
  // per-holding toggle, and the holdings snapshot engine path was removed in
  // Phase 63 (ENGINE-01) — the engine set is per-key + added units only.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // DSRC-01/02/03 — per-data-source projection units (one per connected
  // exchange api_key) built from Plan-01's payload via the Plan-02 sibling
  // builder. This path is selected ONLY in book mode when the Phase-36 D3
  // per-key-dailies gate is satisfied; otherwise the composer builds an
  // added-only set (blank / gate=false). The frozen computeScenario pipeline
  // below is shared by both — the engine set is series-space only (ENGINE-01).
  // -------------------------------------------------------------------------
  // Each key's capital from the daily compose (293 D2), the weights of the live
  // strip and the compare panel too. This is the RAW weight source; the engine
  // renormalizes (Pitfall 1).
  const equityByApiKeyId = useMemo(
    () => capitalByKeyId(payload.keyTerminals, rawHoldingsSummary),
    [payload.keyTerminals, rawHoldingsSummary],
  );

  // CF-05 — api_key_id → friendly exchange/account label, built from the SAME
  // `payload.apiKeys` + `dataSourceLabel` idiom the per-key constituent rows
  // render (`${Exchange} — ${nickname|••••tail}`). No second label formatter.
  // Phase 167.1.2 plan 07 (SC-5): moved above `perKeyAdapterOutput` and passed
  // to buildPerKeyStrategyForBuilderSet as its label map, so each per-key unit
  // is NAMED by its label at the one place units are built. Every consumer that
  // reads `s.name` (the CorrelationHeatmap headers via `strategyNames`, the
  // shortest-history caveat via `coverageShortestName`, the gantt) inherits the
  // label; before, only the gantt resolved it and the other two showed
  // `key <api_key_id>`.
  // Phase 169.4-08 (D-69): the map comes from the shared helper, so the Risk
  // tab and this composer name a key by one rule.
  const apiKeyLabelById = useMemo(
    () => buildApiKeyLabelById(payload.apiKeys ?? []),
    [payload.apiKeys],
  );

  // 155.2 G2 — api_key_id → exchange, from the same `payload.apiKeys` the label
  // map reads. The venue decides each per-key leg's risk clock through
  // `assetClassForExchange` inside the builder, so a pure-MT5 book annualizes
  // at 252 and any crypto key keeps the blend at 365. The compare panel gets
  // the identical map (AllocationsTabs → ScenarioComparePanel), so both
  // surfaces annualize one book on one clock.
  const exchangeByApiKeyId = useMemo(
    () =>
      Object.fromEntries(
        (payload.apiKeys ?? []).map((k) => [k.id, k.exchange]),
      ),
    [payload.apiKeys],
  );

  // Per-key strategy set — wrapped in a useMemo on its inputs. One
  // StrategyForBuilder per api_key_id (id === api_key_id), RAW equity-share
  // weights, default selected=true.
  const perKeyAdapterOutput = useMemo(() => {
    // `?? {}` — fail safe if the payload omits the per-key channel (a partial/
    // legacy payload). An empty map yields zero per-key units (the per-key path
    // is also gated off via perKeyDailiesGateSatisfied in that case). The
    // builder Object.entries its input, so it must never receive undefined.
    const all = payload.perKeyReturnsByApiKeyId ?? {};
    // DSRC-03 honesty fix (review RT1) — blend ONLY eligible keys, the SAME set
    // that gets a toggle row (dataSourceKeys below). A soft-disconnected key
    // keeps is_active=true and retains holdings + csv residue, so the
    // allocator-scoped SSR read still carries its series even though it is NOT
    // in eligibleApiKeyIds. Without this filter that key would ride the engine
    // with no toggle row, letting "exclude all sources → honest empty" be
    // falsely satisfied by an undisclosed, untoggleable source.
    // Phase 151 AUM-04 — narrowed from `eligibleApiKeyIds` to
    // `contributingApiKeyIds` so this invariant SURVIVES the row narrowing
    // above. The legacy eligible set is role-BLIND: it still carries the owner's
    // MANAGER-side keys, and those DO have a per-key series (that is what makes
    // them manager-side). Left on the eligible set, they would ride the engine
    // with no toggle row — the undisclosed, untoggleable source this filter
    // exists to prevent. `contributingApiKeyIds` is `allocatorEligible ∩
    // has-series`, so this drops exactly the manager keys and nothing else.
    const contributing = new Set(payload.contributingApiKeyIds ?? []);
    const eligibleOnly = Object.fromEntries(
      Object.entries(all).filter(([id]) => contributing.has(id)),
    );
    // 188 D-07 (T-KL1-UNIT): the builder stamps each key's tiny-base days on its
    // unit, so the engine set, the solver and the diversification memo below
    // read the days as they are.
    return buildPerKeyStrategyForBuilderSet(
      eligibleOnly,
      equityByApiKeyId,
      apiKeyLabelById,
      payload.tinyBaseDaysByApiKeyId ?? {},
      exchangeByApiKeyId,
      payload.weekendMarketByApiKeyId ?? {},
    );
  }, [
    payload.perKeyReturnsByApiKeyId,
    payload.contributingApiKeyIds,
    payload.tinyBaseDaysByApiKeyId,
    payload.weekendMarketByApiKeyId,
    equityByApiKeyId,
    apiKeyLabelById,
    exchangeByApiKeyId,
  ]);

  // The per-key path is active only in book mode + the book gate satisfied. When
  // active, the per-key strategy set feeds the projectionState/engine pipeline;
  // otherwise the added-only set does.
  // Phase 151 AUM-04 (RESEARCH Open Q4) — repointed to the SPLIT gate: a book
  // mode running the ADDED-ONLY engine would be a "From my book" with none of
  // the book in it, which is a worse dead end than the refusal. Book mode and
  // the per-key engine must be reachable together or not at all.
  const usePerKeySources =
    entryMode === "book" && (payload.bookEntryGateSatisfied ?? false);

  // 293 (D2): a scenario built on the allocation, opened while no key's capital is known. The
  // engine would be left with its added strategies and print them as the whole scenario, and a
  // save would store it as a blank one. So it shows no figure and cannot be saved or committed.
  // A saved row with an explicitly empty membership is a blank one, as the comparison reads it.
  // Not in a "book" session: a scenario saved in it keeps an empty membership in memory only.
  const bookDraftWithoutCapital =
    noKeyCapitalKnown &&
    scenario.draft.init_holdings_fingerprint !== "" &&
    !(isBlankMode && loadedScenarioId !== null && scenario.draft.memberKeyIds?.length === 0);
  // The capital can come back without a reload. The session was forced to blank, so it goes back
  // to the allocation; left blank, the next Update would store the scenario without its keys.
  const [wasWithoutCapital, setWasWithoutCapital] = useState(bookDraftWithoutCapital);
  if (wasWithoutCapital !== bookDraftWithoutCapital) {
    setWasWithoutCapital(bookDraftWithoutCapital);
    if (!bookDraftWithoutCapital && canEnterBook) setEntryMode("book");
  }

  // The strategy set actually fed to the engine this render — the per-key units
  // (merged with added units) when the per-source path is active, else the
  // added-only units.
  //
  // P61-BUG-1 fix: the per-key set is MERGED with the draft's added-strategy
  // units (mergeAddedIntoPerKeySet — per-key USD weights normalized to shares
  // there so the fractional added weights are commensurable). Before this the
  // per-key path discarded `draft.addedStrategies` wholesale: a drawer-add in
  // book mode rendered a live-looking weight row while contributing NOTHING to
  // member_count / timeline / KPIs (the CSV-strategies + API-keys blend path).
  const activeAdapterOutput = useMemo(() => {
    if (bookDraftWithoutCapital) return buildAddedOnlySet([], {}, {});
    if (usePerKeySources) {
      return mergeAddedIntoPerKeySet(
        perKeyAdapterOutput,
        scenario.draft.addedStrategies,
        addedStrategyReturnsLookup as Record<
          import("../lib/scenario-adapter").StrategyForBuilderId,
          DailyPoint[]
        >,
        addedStrategyMetadataLookup as Record<
          import("../lib/scenario-adapter").StrategyForBuilderId,
          Pick<
            StrategyForBuilder,
            "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market"
          >
        >,
      );
    }
    // ENGINE-01 (Phase 63) — blank / gate=false is added-only. The holdings
    // snapshot branch (the removed symbol-keyed builder) is gone; the shared
    // added-only construction is the empty-per-key reduction of the merge above,
    // so book+gate and blank differ only by the per-key units they start from.
    return buildAddedOnlySet(
      scenario.draft.addedStrategies,
      addedStrategyReturnsLookup as Record<
        import("../lib/scenario-adapter").StrategyForBuilderId,
        DailyPoint[]
      >,
      addedStrategyMetadataLookup as Record<
        import("../lib/scenario-adapter").StrategyForBuilderId,
        Pick<
          StrategyForBuilder,
          "disclosure_tier" | "cagr" | "sharpe" | "asset_class" | "undefined_return_days" | "weekend_market"
        >
      >,
    );
  }, [
    bookDraftWithoutCapital,
    usePerKeySources,
    perKeyAdapterOutput,
    scenario.draft.addedStrategies,
    addedStrategyReturnsLookup,
    addedStrategyMetadataLookup,
  ]);

  // CONSTIT-01 — render-gating for the per-key constituent rows + honest states:
  //   showDataSources       → the per-key path is active → render per-key rows
  //                           inside the unified CompositionList.
  //   book mode + !gate      → render the calm InfoBanner fallback note.
  //   blank mode             → render nothing (no live book, no live keys).
  const showDataSources = usePerKeySources;
  // The fallback note explains that per-source modeling needs per-key history —
  // so it is only meaningful when the allocator actually HAS connected, eligible
  // keys whose series are incomplete. A book allocator with zero eligible keys
  // (e.g. keys removed but a holdings snapshot remains) has nothing to model per
  // source, so suppress the note there rather than show the misleading
  // "connected keys don't have a per-key series yet" copy (review WR-01).
  // ENGINE-03 (Pitfall 2) — repointed from `entryMode === "book"` to
  // `hasLiveBook`. A gate=false book holder now initializes to BLANK mode, so
  // keying the note on `entryMode === "book"` would silently kill it exactly
  // when it is most needed. Keying on the RAW book (hasLiveBook) keeps the calm
  // note rendered for the forced-blank holder while the `!gate && eligible > 0`
  // conjuncts still suppress it for gate-satisfied books and no-key books.
  // Phase 151 AUM-04 — the fallback now owns ONLY the zero-contributing state.
  // Under a PARTIAL book its central sentence ("this projection blends your
  // whole book") is false: the projection blends exactly the contributing keys.
  // That state is owned by the partial-book note rendered below the charts.
  const showDataSourcesFallback =
    hasLiveBook &&
    !capitalIsWhatIsMissing &&
    !payload.perKeyDailiesGateSatisfied &&
    !(payload.bookEntryGateSatisfied ?? false) &&
    (payload.eligibleApiKeyIds ?? []).length > 0;

  // Phase 199 plan 15 (D-04): the fallback names the keys it is about, those the
  // payload marks eligible that have no per-key series (not in
  // `contributingApiKeyIds`), labelled as the Data-sources rows label them. An
  // eligible id the owner's own key list does not carry names nothing (a raw key
  // id never prints), so the registry line then reads about the connected keys.
  const perSourceFallbackLabels = useMemo(() => {
    const eligible = new Set(payload.eligibleApiKeyIds ?? []);
    const contributing = new Set(payload.contributingApiKeyIds ?? []);
    const withoutSeries = (payload.apiKeys ?? []).filter(
      (k) => eligible.has(k.id) && !contributing.has(k.id),
    );
    return [...buildApiKeyLabelById(withoutSeries).values()].sort((a, b) =>
      a.localeCompare(b),
    );
  }, [payload.apiKeys, payload.eligibleApiKeyIds, payload.contributingApiKeyIds]);

  // The connected exchange keys eligible for per-source toggling — payload
  // apiKeys filtered to the SSR-computed eligible-key id set (SoT mirror; the
  // client never re-derives eligibility, RESEARCH §SoT-mirror). One row per key.
  // Phase 151 AUM-04 (Pitfall 4) — NARROWED from `eligibleApiKeyIds` to
  // `contributingApiKeyIds`. A non-contributing key has no per-key series and so
  // no engine unit: rendering its toggle row would show a dead 0.000 weight the
  // allocator cannot move. It would also skew the notional basis — `bookEquity`
  // below sums `equityByApiKeyId` over exactly this set, so the basis narrows
  // WITH the rows and stays consistent with what the engine actually blends.
  const dataSourceKeys = useMemo(() => {
    const contributing = payload.contributingApiKeyIds ?? [];
    return (payload.apiKeys ?? []).filter((k) => contributing.includes(k.id));
  }, [payload.apiKeys, payload.contributingApiKeyIds]);

  // Phase 151 AUM-04 — the partial-book note's counts. M = the allocator's own
  // eligible keys, N = those without a per-key series yet. MANAGER-side keys are
  // in NEITHER count: they are absent from `allocatorEligibleApiKeyIds` by
  // construction, and "not yet contributing" must never describe a key that will
  // never contribute (UI-SPEC partial-book invariant). Reading the role-blind
  // `eligibleApiKeyIds` or `apiKeys` here would turn the founder's "0 of 2" into
  // a bewildering "6 of 8".
  const allocatorEligibleCount = (payload.allocatorEligibleApiKeyIds ?? []).length;
  const notYetContributing =
    allocatorEligibleCount - (payload.contributingApiKeyIds ?? []).length;

  // WEIGHTS-00 (A1 locked) — the allocator's real book equity: Σ equityByApiKeyId
  // (the canonical D2 per-key equity, NEVER re-derived from value_usd) over the
  // eligible per-key ids, ONLY in the per-key book path. This is the base the
  // derived read-only Notional column (equity × L) reads against. In added-only /
  // blank / gate=false there is no book equity, so this is `null` and every
  // notional cell falls to an em-dash `—` (Numbers Contract) — never a fabricated
  // $0. A degenerate Σ ≤ 0 is also `null` (honest non-derivable, not a real book).
  const totalBookEquity = useMemo<number | null>(() => {
    if (!usePerKeySources) return null;
    let sum = 0;
    for (const k of dataSourceKeys) sum += equityByApiKeyId[k.id] ?? 0;
    return Number.isFinite(sum) && sum > 0 ? sum : null;
  }, [usePerKeySources, dataSourceKeys, equityByApiKeyId]);

  // All-excluded honest-empty trigger (DSRC-03): every eligible key toggled off
  // AND no live added strategy. Since P61-BUG-1 the merged engine set carries
  // the draft's added strategies, so all-keys-excluded with a live (toggled-on)
  // added leg is a legitimate added-only projection — the "nothing to project"
  // card must not contradict the live chart below it (red-team F1). The added
  // liveness check mirrors projectionState's draft-toggle rule (absent → on).
  // CONSTIT-03 — derived from the unified `toggleByScopeRef` channel (default
  // included), so re-including any source instantly flips this back to false and
  // restores the projection.
  // Phase 151 AUM-04 — this trigger narrows WITH `dataSourceKeys` (accepted, not
  // incidental): "every source excluded" must mean every source the allocator
  // can actually see and toggle. A non-contributing key has no row and no toggle,
  // so counting it here would make the honest-empty card unreachable — the
  // untoggleable-source failure mode, mirrored.
  const hasLiveAddedStrategy = scenario.draft.addedStrategies.some(
    (s) => scenario.draft.toggleByScopeRef[s.id] !== false,
  );
  const allDataSourcesExcluded =
    showDataSources &&
    !hasLiveAddedStrategy &&
    dataSourceKeys.length > 0 &&
    dataSourceKeys.every(
      (k) => scenario.draft.toggleByScopeRef[k.id] === false,
    );

  // -------------------------------------------------------------------------
  // H-0133 — wire the draft's weight + toggle state INTO the projection.
  // The adapter computes value-proportional default weights and marks every
  // added strategy weight 0 / selected=true; the user's slider edits live in
  // `scenario.draft.weightOverrides` and only ever reached the COMMIT diff, so
  // "the slider did not move the projection" (reweighting silently no-op'd).
  // Overlay the draft state — the canonical sum-to-1 map the CompositionList
  // input already DISPLAYS — onto the adapter strategies so computeScenario
  // reflects exactly what the UI shows. `selected` reads the toggle map for ALL
  // refs; in the read-only-tokens model holdings have no toggle UI, so a
  // current-schema (v2) draft never carries a disabled holding (legacy v1 drafts
  // that did are dropped on load by the SCENARIO_SCHEMA_VERSION bump) — a holding
  // therefore resolves selected=true, and only ADDED strategies can be toggled
  // off, which now actually excludes them (they carry a real weight post-fix).
  // R4 leverage rides the SAME projection state; holdings have no leverage UI so
  // their multiplier is always 1, while an added strategy's multiplier flows
  // through here, and computeScenario applies `wᵢ·Lᵢ·rᵢ` over the engine set.
  // The ids of the draft's added strategies — consumed by the WINDOW-06 outlier
  // machinery further down to tell an ADDED unit apart from a per-key unit when
  // rendering the outlier "Deselect {name}" affordance. (No longer read by
  // `projectionState`: CONSTIT-03 unified per-key + added onto the one
  // `toggleByScopeRef` selected channel.)
  const addedIdSet = useMemo(
    () => new Set<string>(scenario.draft.addedStrategies.map((a) => a.id)),
    [scenario.draft.addedStrategies],
  );

  const projectionState = useMemo(() => {
    const selected: Record<string, boolean> = {};
    const weights: Record<string, number> = {};
    const leverage: Record<string, number> = {};
    for (const s of activeAdapterOutput.strategies) {
      // CONSTIT-03 — ONE unified include/exclude channel for EVERY unit (per-key
      // + added + holding): read `draft.toggleByScopeRef[s.id]`, defaulting an
      // absent ref to the adapter's built-in selected state (per-key units are
      // selected=true by construction; added units too). A per-key `false` (from
      // `togglePerKeySource`) drops the key from the engine's activeStrategies and
      // the per-day weight mass; the engine renormalizes over the remaining
      // selected set — an honest recompute, never a hide. This is byte-identical
      // to the compare surface's selected-map derivation (scenario-compare.ts),
      // so composer and compare can no longer diverge on a per-key exclusion.
      const toggle = scenario.draft.toggleByScopeRef[s.id];
      selected[s.id] =
        toggle === undefined
          ? (activeAdapterOutput.state.selected[s.id] ?? true)
          : toggle;
      // WR-04 (Phase 21 review): narrow with `typeof` instead of `Number.isFinite`
      // + `as number` so the compiler keeps protecting these reads against future
      // value-type drift (e.g. a `null` "cleared" sentinel) rather than the cast
      // silently swallowing it. Behavior is identical: an absent/NaN override
      // falls back; an explicit finite 0 is honored. Per-key weights stay RAW
      // (no weightOverride entries exist for api_key_id units) so the engine
      // renormalizes (Pitfall 1 — NO sum-to-1 here).
      const ov = scenario.draft.weightOverrides[s.id];
      weights[s.id] =
        typeof ov === "number" && Number.isFinite(ov)
          ? ov
          : (activeAdapterOutput.state.weights[s.id] ?? 0);
      const L = leverageByRef[s.id];
      leverage[s.id] = typeof L === "number" && Number.isFinite(L) ? L : 1;
    }
    return {
      selected,
      weights,
      startDates: activeAdapterOutput.state.startDates,
      leverage,
    };
  }, [
    activeAdapterOutput,
    scenario.draft.toggleByScopeRef,
    scenario.draft.weightOverrides,
    leverageByRef,
  ]);

  // ENGINE-01 (Phase 63) — the engine set is the identity pair over the active
  // adapter output: strategies as-built, state = projectionState. The former
  // symbol-keyed alias collapse over holdings is gone — no holdings units reach
  // the engine any more, so there is nothing to collapse (every unit is a
  // distinct api_key or added-strategy id). projectionState already covers
  // selected/weights/leverage/startDates for every unit id, so this is a
  // byte-faithful passthrough of what computeScenario blends.
  const engineSet = useMemo(
    () => ({ strategies: activeAdapterOutput.strategies, state: projectionState }),
    [activeAdapterOutput.strategies, projectionState],
  );

  // COPY-01 (Phase 282) — a Scenario with no strategy in it. Zero engine units means
  // blank or forced-blank mode with nothing added: book mode has at least one
  // contributing key by its gate, an added strategy is a unit even while its returns
  // load, and an all-excluded book still has units. It is the ONE answer the blend
  // tiles (and the factsheet slot) read; never branch on `isBlankMode` or on the
  // live book's `snapshotCount` for this.
  const isBlankSlate = engineSet.strategies.length === 0;

  // WEIGHTS-01 (Phase 112) — the effective BLEND SHARE per engine unit: each
  // SELECTED unit's projection weight over the selected-weight mass. This is the
  // single display-and-edit basis for the per-key + added weight inputs — it
  // mirrors exactly how the engine renormalizes over the selected set, so a typed
  // per-key weight and the value the row shows agree. Σ ≤ 0 → empty map (never
  // fabricate a share — DESIGN.md Numbers Contract). The per-key weight writer in
  // handleWeightChange reads these effective shares to build a sum-1 vector over
  // the engine basis (WR-01).
  const blendShareByRef = useMemo(() => {
    const out: Record<string, number> = {};
    let sum = 0;
    for (const s of engineSet.strategies) {
      if (!projectionState.selected[s.id]) continue;
      sum += projectionState.weights[s.id] ?? 0;
    }
    if (sum <= 0) return out;
    for (const s of engineSet.strategies) {
      if (!projectionState.selected[s.id]) continue;
      out[s.id] = (projectionState.weights[s.id] ?? 0) / sum;
    }
    return out;
  }, [engineSet.strategies, projectionState]);

  // RT-02 (Phase 112 red team) — the ONE mixing condition, computed once and
  // shared by BOTH the weight EDIT path (handleWeightChange's `isMixedPerKeyBook`)
  // and the added-row DISPLAY basis (threaded to CompositionList). A "mixed book"
  // is one whose SELECTED engine basis actually carries a per-key (non-added) unit
  // — NOT merely `perKeySources.length > 0`, which is true even when every per-key
  // source is excluded. The weaker `perKeySources.length > 0` display switch made
  // the added input show `blendShareByRef` (a normalized 1.000 when the added row
  // is the sole selected unit) while the edit path stored the RAW typed value —
  // a controlled-input desync where the box snapped to a value that did not
  // reproduce on re-type. Deriving both from this single boolean keeps display
  // basis == edit basis in every selection state.
  const isMixedPerKeyBook = useMemo(
    () =>
      usePerKeySources &&
      engineSet.strategies.some(
        (s) => projectionState.selected[s.id] && !addedIdSet.has(s.id),
      ),
    [usePerKeySources, engineSet.strategies, projectionState, addedIdSet],
  );
  function handleWeightChange(scopeRef: string, weight: number) {
    if (!Number.isFinite(weight)) {
      // F-08: log non-finite weight so a regression (broken input component,
      // computation producing NaN/Infinity) is visible in production console
      // rather than silently swallowed.
      console.warn("[ScenarioComposer] handleWeightChange received non-finite weight", { scopeRef, weight });
      setCommitError(
        "Invalid weight — enter a value between 0 and 1. The previous value was kept.",
      );
      return;
    }
    // NEW-C18-07: surface an explicit error when the user enters a value >1
    // (e.g. via paste). Showing the error makes the clamping visible and
    // consistent with the non-finite path above.
    if (weight > 1) {
      setCommitError(
        "Weight clamped to 1 — the most one strategy can take is 100% of scenario AUM.",
      );
    } else {
      // IMP-3: unconditionally clear any stale clamp-error on in-range weights
      // (including weight === 1). The `else if (commitError)` pattern was
      // insufficient: after a >1 paste the state layer clamps to 1.0, triggering
      // another handleWeightChange(ref, 1.0) — weight > 1 is false, but the stale
      // "clamped" error message would persist until the next input event.
      setCommitError(null);
    }
    // WR-03 (Phase 21 review): clamp authoritatively at THIS boundary — the
    // boundary the "clamped to 1" message describes — instead of trusting the
    // state layer's clampWeight to use the same bound. Mirrors handleLeverageChange,
    // which clamps locally before dispatch. Keeps the message and the stored value
    // in lockstep even if the downstream clamp bound ever changes.
    const clampedWeight = Math.min(1, Math.max(0, weight));

    // WEIGHTS-01 (Phase 112) + CR-01 (Phase 112 review) — weight-sum basis
    // branch. In a MIXED book — one carrying at least one SELECTED per-key
    // engine unit — EVERY weight edit (per-key AND added) must renormalize over
    // the SELECTED ENGINE UNIT basis, NEVER setWeightOverride's `enabledIdsOf`
    // basis. That basis (holding refs + added ids) EXCLUDES the per-key units
    // (they are included-by-absence, never toggleByScopeRef === true), so
    // renormalizing an ADDED edit over it makes the typed fraction compete
    // against the raw per-key equity dollars still in projectionState: the typed
    // 0.5 renders ~0% (CR-01 failure A), and a second added edit pushes
    // `weightOverrides` past sum 1, silently dropping an untouched per-key row
    // (failure B). The engine basis is exactly the basis the per-key edit
    // already used; widening it to added edits closes the asymmetry and keeps
    // the mixed per-key + added set at sum 1 (Pitfall 2 / the #528 apply-back
    // drift class, D-locked decision 3).
    //
    // Keep the legacy `setWeightOverride` path for the NON-mixed case (no
    // selected per-key engine unit — blank mode, or a book+gate render whose
    // per-key returns are empty so the engine set is effectively added-only).
    // There `enabledIdsOf` is the correct, tested basis, and a lone added unit
    // must keep its RAW typed weight (the zero-size / >1 clamp gates read it)
    // rather than be renormalized to 1.0 by a single-unit engine basis.
    //
    // `togglePerKeySource` stays the include/exclude channel untouched; because
    // ALL mixed-book weight math now flows through this explicit engine-unit
    // basis, the toggle's delete-on-re-include semantics no longer govern the
    // weight — an exclusion honestly shrinks the denominator via the engine's
    // ephemeral renorm (scenario.ts:314-319, read-only reference) while a typed
    // weight persists in `weightOverrides` across exclude/re-include (Wave-0 pin
    // (d)).
    const basisIds = engineSet.strategies
      .filter((s) => engineSet.state.selected[s.id])
      .map((s) => s.id);
    // Mixed book ⇔ the engine basis carries a per-key (non-added) unit. A pure
    // added-only engine set (no per-key units) keeps the legacy path so a lone
    // added weight is not renormalized to 1.0. RT-02 (Phase 112 red team): read
    // the SHARED `isMixedPerKeyBook` memo — the identical condition the added-row
    // DISPLAY basis reads — so the edit basis and the display basis can never
    // diverge (the old inline `usePerKeySources && basisIds.some(...)` and the
    // display's weaker `perKeySources.length > 0` desynced when all per-key
    // sources were excluded).
    if (!isMixedPerKeyBook) {
      scenario.setWeightOverride(scopeRef, clampedWeight);
      return;
    }

    const otherIds = basisIds.filter((id) => id !== scopeRef);
    // RT-01 (Phase 112 red team) — a SOLE selected engine unit is trivially 100%.
    // Renormalizing the vector {scopeRef: w} over a single-unit basis makes
    // renormalizeWeights' sum-0 equal-split fallback lift ANY typed 0 ≤ w < 1 back
    // to 1.0, and applyWeightOverrides would then STAMP that lifted 1.0 into
    // userWeightOverrides — a poisoned override that survives exclude/re-include
    // and silently drifts the default blend when the other unit is re-included
    // (a gesture the UI rendered as a no-op). Refuse the edit visibly and write
    // NOTHING, mirroring the added-only carve-out's honesty (a single constituent
    // has no free weight to allocate).
    if (otherIds.length === 0) {
      setCommitError("A single constituent is always 100%.");
      return;
    }
    const otherSum = otherIds.reduce(
      (acc, id) => acc + (blendShareByRef[id] ?? 0),
      0,
    );
    const remainingMass = 1 - clampedWeight;
    const vector: Record<string, number> = { [scopeRef]: clampedWeight };
    // otherIds is guaranteed non-empty here: the `=== 0` case already returned
    // above. Distribute the remaining mass across the other constituents.
    if (otherSum <= 0) {
      // Mirror setWeightOverride's :599-602 equal-split fallback when the other
      // selected units carry no share mass to scale.
      const equal = remainingMass / otherIds.length;
      for (const id of otherIds) vector[id] = equal;
    } else {
      const scale = remainingMass / otherSum;
      for (const id of otherIds) {
        vector[id] = (blendShareByRef[id] ?? 0) * scale;
      }
    }
    // The vector sums to 1 over `basisIds`, so applyWeightOverrides reproduces the
    // typed value exactly; `[scopeRef]` stamps ONE user gesture into
    // userWeightOverrides (diffCount honesty — Task 1's parameter).
    scenario.applyWeightOverrides(vector, basisIds, [scopeRef]);
  }

  const dateMapCache = useMemo(
    // Reads ONLY strategies.daily_returns — key on the referentially-stable
    // `engineSet.strategies` (=== activeAdapterOutput.strategies) so a
    // weight/leverage/selection scrub (which rebuilds `engineSet` via
    // projectionState) does NOT rescan every series.
    () => buildDateMapCache(engineSet.strategies),
    [engineSet.strategies],
  );

  // Phase 57 (WINDOW-01) — coverage spans of the strategies actually fed to the
  // engine this render (the SELECTED set). Deriving spans from
  // `engineSet.strategies` — the exact set computeScenario blends — keeps the
  // UI's window derivation and the engine's membership on the SAME strategy set
  // (no derivation may drift off the blended set). All interval math delegates
  // to scenario-window.ts (Rule 2: never re-derive coverage math here).
  //
  // `selectedSpanById` is the ONE coverage-span scan per selected strategy,
  // shared by every window memo below (selectedSpans / coverageEligible /
  // autoExcluded / emptyIntersectionOutliers) so each strategy's daily_returns
  // is scanned once per recompute instead of four times. Null-span entries are
  // KEPT so the eligibility + drop-reason lookups can tell "has no data" apart
  // from "not selected". The `=== false` gate matches selectedSpans (the
  // broadest consumer); the narrower `!selected` consumers apply their own gate
  // before the lookup, so the map is a safe superset.
  const selectedSpanById = useMemo(() => {
    const m = new Map<string, CoverageSpan | null>();
    for (const s of engineSet.strategies) {
      if (engineSet.state.selected[s.id] === false) continue;
      m.set(s.id, coverageSpanOf(s.daily_returns));
    }
    return m;
  }, [engineSet]);

  const selectedSpans = useMemo<CoverageSpan[]>(() => {
    const spans: CoverageSpan[] = [];
    for (const span of selectedSpanById.values()) {
      if (span) spans.push(span);
    }
    return spans;
  }, [selectedSpanById]);

  // WINDOW-01/04 — the common period: the intersection of the selected spans, both
  // the default window and the "Common period (all in)" preset target. Null on an
  // empty intersection, which disables the preset (WINDOW-06 seam).
  const commonPeriodWindow = useMemo(
    () => defaultWindowFor(selectedSpans),
    [selectedSpans],
  );

  // The applied coverage window, or null on an empty intersection. Null means "no
  // window key": the engine stays on its own-book union-when-absent path.
  //
  // 311 D-01 — ONE rule, the one a saved scenario's compare row (scenario-compare.ts)
  // and the shared page (share-resolve.ts) apply to the same draft: the draft's own
  // window, else the common period of the selected strategies. The default used to be
  // copied into local state from the first render that had any span. Added strategies'
  // returns arrive one by one, so the copy held whichever arrived first, the later
  // ones fell out as "outside window", and the author read other figures than the
  // people the scenario was shared with.
  //
  // STICKY (adversarial review F1): a window the user applied is in `draft.window`
  // (applyWindow below) and nothing here moves it: not a selection change, not a
  // late series. Strategies that no longer cover it go to the auto-excluded group.
  const coverageWindow = useMemo(
    () => scenario.draft.window ?? commonPeriodWindow,
    [scenario.draft.window, commonPeriodWindow],
  );

  // WINDOW mount bounds — the union span of the selected set gives the picker's
  // min (earliest first) and max (latest last, or today when that is later, so a
  // still-running strategy can always be windowed to the present). Local-midnight
  // Dates ONLY at this picker boundary (dateday helpers, never `new Date(str)`).
  const windowBounds = useMemo(() => {
    const union = unionOf(selectedSpans);
    if (!union) return null;
    const minDay = parseIsoDay(union.start);
    const maxDay = parseIsoDay(union.end);
    if (!minDay || !maxDay) return null;
    const min = localMidnight(minDay);
    const unionMax = localMidnight(maxDay);
    const today = localMidnightToday();
    return { min, max: unionMax > today ? unionMax : today };
  }, [selectedSpans]);

  // Review CR-01 (v1.5 PERSIST-01) — the USER-GESTURE window setter: the
  // presets, the custom picker, and the notes' "Show full range" all route
  // here. It writes `scenario.draft`, so the localStorage autosave, the save
  // handlers' POST/PUT payload, a minted share, and compare all carry the applied
  // window. The common-period default is never written: a never-touched window
  // saves a WINDOWLESS draft, and every reader derives the same default.
  const applyWindow = scenario.setWindow;

  // Ship-review RT-5 — focus management for the auto-excluded Include click.
  // Clicking Include narrows the window, which re-admits the strategy: its row
  // (and possibly the whole auto-excluded group) UNMOUNTS with the focused
  // button, dropping keyboard focus to <body>. The include handler flags a
  // pending focus move; the effect below runs AFTER the re-render that removed
  // the row and lands focus deterministically on the coverage-window control —
  // the element whose value the click just changed (tabIndex={-1}: reachable
  // programmatically, never added to the tab order).
  const coverageWindowControlRef = useRef<HTMLDivElement | null>(null);
  const pendingWindowFocusRef = useRef(false);
  useEffect(() => {
    if (!pendingWindowFocusRef.current) return;
    pendingWindowFocusRef.current = false;
    coverageWindowControlRef.current?.focus();
  });

  // WINDOW-05 — "Full range (some drop out)" = the union (unionOf); strategies whose
  // span does not ⊇ the union drop out via the engine's `covers` gate.
  const fullRangeWindow = useMemo(() => unionOf(selectedSpans), [selectedSpans]);

  // Coverage window injection. With the alias-collapse removed (Phase 63
  // ENGINE-01) the engine set is the identity pair, so the window spreads
  // DIRECTLY onto `engineSet.state` (== projectionState) — there is no longer a
  // collapse step that reconstructs the state and drops a pre-set window, so no
  // post-collapse re-injection dance is needed. This memo remains the SINGLE
  // "state the engine sees": BOTH computeScenario (below) AND
  // alignConstituentReturns (the diversification panel — CORR-02/05/06) consume
  // it, so the windowed member set / axis can never desync between the blend
  // metrics and DR/ENB/PCR. Only the scenario-tab composed path attaches a
  // window — own-book callers stay on the union-when-absent path
  // (coverageWindow === null → no window key).
  const engineState = useMemo(
    () =>
      coverageWindow
        ? { ...engineSet.state, window: coverageWindow }
        : engineSet.state,
    [engineSet, coverageWindow],
  );

  // Phase 84 (BLEND-01) — the ONE blend basis for every DISPLAY KPI on this
  // surface. Derived from the SELECTED engine-set legs' asset_class via the
  // single blend rule (blendPeriodsPerYear, closed-sets.ts): √365 the moment any
  // selected leg is crypto (the blended daily series is then calendar-daily),
  // else √252. Unselected legs do NOT flip it. In book mode the per-key legs
  // carry asset_class 'crypto' (84-01), so every real book blend derives 365; a
  // blend whose selected legs all STATE 'traditional' derives 252 (byte-identical
  // to the pre-#597 default). RANK-06 (159-04): an added leg whose class never
  // resolved (the lazy /returns probe returned no row → null) is a PROJECTION
  // GAP, not a tradfi leg, and derives 365 — the conservative RISK clock.
  // Deps mirror engineState (the selected set + axis
  // the engine sees). NOTE: this is the DISPLAY basis only — the peer-rank path
  // below stays on the engine's RAW annualized values (see the fence there).
  // KNOWN NUANCE (documented, spec-compliant): the basis reads the SELECTED set,
  // not the engine's coverage-window `members`. A selected crypto leg whose span
  // does not bracket the analytical window contributes no in-window returns yet
  // still derives 365 — so a blend whose in-window series is effectively
  // pure-tradfi can annualize risk at √365. This only ever affects
  // crypto-selected scenarios (never breaks tradfi byte-identity); deriving over
  // `members` would mean replicating the engine's coverage filter caller-side.
  // The composer's auto-exclude UX makes a fully-out-of-window selected leg rare.
  const basisLegs = useMemo(
    () =>
      // A leg that answered with no returns, or is gone (404), is not in the blend, so it
      // has no say in its basis. One that never answered (a failed fetch) still reads 365 (213, decision d).
      engineSet.strategies.filter(
        (s) =>
          engineState.selected[s.id] &&
          (s.daily_returns.length > 0 ||
            !(
              strategyById.has(s.id) ||
              addedReturnsById[s.id] !== undefined ||
              closedById[s.id]
            )),
      ),
    [engineSet, engineState, strategyById, addedReturnsById, closedById],
  );
  const blendBasis = blendPeriodsPerYear(basisLegs);
  // What the blend's record length is judged on: the same legs without the MT5 weekend marker.
  const recordBasis = blendRecordPeriods(basisLegs);

  // Phase 213 decision (d) / SC-4 — the ONE pending boolean. A leg is pending
  // while its asset-class probe is open, so the basis above is still the interim
  // nullish => 365 rule and any basis-dependent figure computed on it could flip
  // under the user when the probe answers. EVERY leg of the engine set counts,
  // selected or not (UI-SPEC 4.1, the literal reading of "until every leg's asset
  // class resolves"). Only a drawer-added leg can be pending: a book leg arrives
  // resolved from the SSR payload (`metricsState` "settled"). A settled probe is
  // resolved whatever it answered: a class, null, or a failure ("unavailable"),
  // and a null or failure keeps the nullish => 365 rule, so pending always ends.
  // `loadingReturnsIds` stays in the predicate as a belt (F5). This reads the
  // basis' inputs and never derives a 365/252 choice of its own (MD-01):
  // `blendPeriodsPerYear` stays the single basis rule.
  const legsPending = useMemo(
    () =>
      engineSet.strategies.some((s) => {
        const meta = addedStrategyMetadataLookup[s.id];
        return (
          meta !== undefined &&
          (loadingReturnsIds.has(s.id) || meta.metricsState === "pending")
        );
      }),
    [engineSet.strategies, addedStrategyMetadataLookup, loadingReturnsIds],
  );

  const scenarioMetrics = useMemo(
    () =>
      computeScenario(engineSet.strategies, engineState, dateMapCache, blendBasis),
    [engineSet, engineState, dateMapCache, blendBasis],
  );
  const foldsWeekends = scenarioMetrics.folds_weekends === true;

  // Phase 308: the days the legs in the figures were left out, for the two BTC pairings below.
  const blendTinyBaseDays = useMemo(
    () =>
      engineSet.strategies
        .filter((s) => scenarioMetrics.member_ids?.includes(s.id))
        .flatMap((s) => s.undefined_return_days ?? []),
    [engineSet, scenarioMetrics],
  );

  // WEIGHTS-03 (Phase 113) — flip a row between Leverage (default) and Target
  // max-DD mode. Flipping OFF (back to Leverage) drops the row's solve outcome:
  // the derived L is now a normal Phase-112 leverage the allocator hand-tweaks,
  // so no stale honest-state line should linger.
  function handleSetTargetMode(scopeRef: string, on: boolean) {
    setTargetModeByRef((prev) => ({ ...prev, [scopeRef]: on }));
    if (!on) {
      setSolveResultByRef((prev) => {
        if (!(scopeRef in prev)) return prev;
        const { [scopeRef]: _drop, ...rest } = prev;
        return rest;
      });
    }
  }

  // WEIGHTS-03/04 (Phase 113) — the ONE-SHOT solve-on-commit handler (founder
  // lock: the SOLE `solveLeverageForMaxDD` call site — no effect/subscription
  // re-solves on other edits). Mirrors handleLeverageChange's fail-loud shape:
  // an out-of-range target (non-finite / ≤0 / ≥100) is an HONEST refusal that
  // keeps the prior value — NEVER a clamp, because a clamped target would solve
  // for a value the allocator never typed (T-113-05). The solver runs over the
  // MEMOIZED engine inputs (engineSet.strategies / engineState / dateMapCache /
  // blendBasis) — zero rebuilt caches, zero new computeScenario call sites. On a
  // reachable solve the derived L (3dp-rounded — the round shifts dd by ≪ DD_TOL)
  // routes through handleLeverageChange, so a solved L IS a leverage on the exact
  // same clamp + message + persistence path as a typed one. On any honest failure
  // it writes NOTHING to leverageByRef (Pitfall 3 — no fabricated L); the row's
  // solve-state line renders the reason + an em-dash.
  function handleTargetCommit(scopeRef: string, targetPct: number) {
    // RT113-02 — the target-DD out-of-range message, extracted so a valid commit
    // clears ONLY this specific range error (below), never an unrelated
    // commitError tenant (the leverage-clamp banner or handleCommit's AUM/size/
    // empty errors). The shared banner follows a last-gesture convention, but an
    // infeasible target commit is a no-op that must not evict another row's banner.
    const TARGET_DD_RANGE_ERROR =
      "Enter a max-drawdown target above 0% and below 100% — the previous value was kept.";
    if (!Number.isFinite(targetPct) || targetPct <= 0 || targetPct >= 100) {
      setCommitError(TARGET_DD_RANGE_ERROR);
      return;
    }
    const result = solveLeverageForMaxDD({
      strategies: engineSet.strategies,
      engineState,
      dateMapCache,
      periodsPerYear: blendBasis,
      ref: scopeRef,
      targetMaxDD: targetPct / 100,
    });
    // F3 + RT113-02 — a valid (in-range) target clears ONLY a PRIOR target-range
    // banner, whether the solve is feasible OR an honest-infeasible refusal, so
    // the infeasible state never sits beside a stale range error (F3). Scoped to
    // the target-range message (not setCommitError(null)) so an infeasible no-op
    // commit does NOT evict an UNRELATED banner tenant — the leverage-clamp
    // message or a handleCommit AUM/size/empty error (RT113-02). The infeasible
    // reason itself renders from the row's own solve-state line, never the banner.
    setCommitError((prev) => (prev === TARGET_DD_RANGE_ERROR ? null : prev));
    setSolveResultByRef((prev) => ({ ...prev, [scopeRef]: result }));
    if (result.ok) {
      handleLeverageChange(scopeRef, Math.round(result.leverage * 1000) / 1000);
    }
  }

  // Phase 57 Plan 03 (WINDOW-02/03, ADR §"UI state machine") — the pure
  // coverage-eligibility axis. For each SELECTED strategy (the manual subset),
  // `eligible[id] = covers(coverageSpanOf(returns), coverageWindow)` using the
  // SAME predicate the engine applies (scenario.ts:263-268), so the UI's
  // auto-excluded group and the engine's `member_ids` / divisor can never
  // disagree (Pitfall 2). In-blend iff `selected && coverageEligible`. Two hard
  // invariants encoded here:
  //   - SUBSET-ONLY (WINDOW-03): only SELECTED strategies are keyed — a narrow
  //     that would "cover" an unselected strategy never adds it (`selected` is
  //     the engine's activeStrategies gate; coverageEligible is consulted only
  //     within that subset). `selected` is NEVER mutated by a coverage change.
  //   - UNION PATH: when coverageWindow is null (untouched / empty-intersection),
  //     every selected strategy is eligible (the engine runs its union path, no
  //     drops) — mirrors the absent-window branch of the engine.
  // Never re-derives interval math (Rule 2): delegates to scenario-window.ts.
  // Keyed on `engineSet` (the set the engine blends) + the window.
  const coverageEligible = useMemo<Record<string, boolean>>(() => {
    const eligible: Record<string, boolean> = {};
    for (const s of engineSet.strategies) {
      if (!engineSet.state.selected[s.id]) continue; // subset-only (activeStrategies)
      if (!coverageWindow) {
        eligible[s.id] = true; // union path — no coverage drops
        continue;
      }
      // The SAME predicate the engine applies (scenario.ts:263-268): a null span
      // (no data) is never a member; otherwise INCLUSIVE-CLOSED containment via
      // covers(coverageSpanOf(...), window) — no inline interval math (Rule 2).
      // Span read from the shared selectedSpanById scan (Rule 2: computed once).
      const span = selectedSpanById.get(s.id) ?? null;
      eligible[s.id] = span !== null && covers(span, coverageWindow);
    }
    return eligible;
  }, [engineSet, coverageWindow, selectedSpanById]);

  // Phase 57 Plan 03 Task 2 (POLISH-02) — the coverage-auto-excluded rows:
  // SELECTED (in the subset) but NOT eligible for the current window. These are
  // the strategies the engine dropped from the blend for coverage — DISTINCT
  // from manual-off (`selected === false`, never here) and from in-blend. Each
  // carries a minimal honest reason derived from its span vs the window. Empty
  // when nothing is coverage-dropped (the group is then absent, not an empty
  // shell) and on the union path (coverageWindow === null → no drops).
  //
  // Phase 58 (COVERAGE-04) — each row also carries its `includeCost`: the window
  // to apply (`intersectionOf([currentWindow, span])`, delegated to
  // scenario-window.ts) plus the disclosed cost (moved bound date + whole-month
  // delta) the include text-button shows in its label BEFORE applying. Null when
  // there is no window that re-admits the strategy (no data / empty intersection)
  // — that row then offers no include button.
  const autoExcluded = useMemo<
    Array<{
      id: string;
      name: string;
      reason: string;
      includeCost: IncludeCost | null;
    }>
  >(() => {
    if (!coverageWindow) return [];
    const out: Array<{
      id: string;
      name: string;
      reason: string;
      includeCost: IncludeCost | null;
    }> = [];
    for (const s of engineSet.strategies) {
      if (!engineSet.state.selected[s.id]) continue; // manual-off is NOT here
      if (coverageEligible[s.id]) continue; // in-blend
      // Phase 147 SCEN-01 (review WR-02) — a row whose series is still syncing
      // or terminally absent is not "outside the window": there is nothing to
      // place in one. Its ONE signal is the main list's Syncing / No data chip
      // (147-UI-SPEC §2 precedence — one signal per row); rendering it here too
      // double-labels the row with a CONTRADICTORY caption ("no data — outside
      // window" vs "First metrics arrive in ~10–15 min"). Non-added rows have
      // no series_state entry → "available" → pre-147 behavior unchanged.
      if ((addedSeriesStateByRef[s.id] ?? "available") !== "available") continue;
      // 311 D-04: a strategy whose returns are still loading is not outside the
      // window either; the "Loading returns" note above the list names it.
      if (loadingReturnsIds.has(s.id)) continue;
      const span = selectedSpanById.get(s.id) ?? null;
      out.push({
        id: s.id,
        name: s.name,
        reason: coverageDropReason(span, coverageWindow),
        includeCost: includeCostFor(span, coverageWindow),
      });
    }
    return out;
  }, [
    engineSet,
    coverageWindow,
    coverageEligible,
    selectedSpanById,
    addedSeriesStateByRef,
    loadingReturnsIds,
  ]);

  // 311 D-04 — how many selected strategies are NOT in the figures, whatever the
  // reason. A strategy with no data counts on the union path too, where
  // `coverageEligible` is true for every selected one.
  const leftOutCount = engineSet.strategies.filter(
    (s) =>
      engineSet.state.selected[s.id] &&
      (!coverageEligible[s.id] || !selectedSpanById.get(s.id)),
  ).length;

  // Phase 58 (COVERAGE-01) — the mini-gantt rows: one per SELECTED strategy,
  // carrying its coverage span + the in-blend/auto-excluded flag read from the
  // SAME engine axis (`coverageEligible`) the coverageEligible↔member_ids dev
  // cross-check below reconciles.
  // Membership is NEVER re-derived here — CoverageTimeline receives `inBlend` as
  // a prop and never runs the containment predicate locally, so the gantt bars
  // agree with the row chips and the divisor by construction. Spans come from the
  // shared `selectedSpanById` scan (Rule 2: computed once).
  // CF-05 — the gantt rows resolve a per-key unit through `apiKeyLabelById`
  // (declared above `perKeyAdapterOutput`). Since Phase 167.1.2 plan 07 the
  // unit's own `name` already IS that label, so this lookup is redundant and
  // harmless; it stays so a strategy row (no apiKeys entry) keeps `s.name`.
  const timelineRows = useMemo(
    () =>
      engineSet.strategies
        .filter((s) => engineSet.state.selected[s.id])
        .map((s) => ({
          id: s.id,
          // Per-key rows resolve to the friendly data-source label; strategy
          // rows have no apiKeys entry and keep their own `s.name` unchanged.
          name: apiKeyLabelById.get(s.id) ?? s.name,
          span: selectedSpanById.get(s.id) ?? null,
          inBlend: coverageEligible[s.id] === true,
        })),
    [engineSet, selectedSpanById, coverageEligible, apiKeyLabelById],
  );

  // The ONE "active window IS the common period" equality — lexicographic
  // "YYYY-MM-DD" compare (never JS Date). Both "common period" notes gate on
  // it: the POLISH-03 DefaultChangeNote (via showingCommonPeriodTruncated
  // below) and, since ship-review RT-2, the PERSIST-01 ProvenanceNote — each
  // carries locked "showing the common period" copy that would lie over any
  // other window (Show full range / custom picker / Include all move the
  // window off the common period). Null active window (union path) or no
  // common period → false.
  const activeWindowIsCommonPeriod = useMemo(() => {
    if (!coverageWindow || !commonPeriodWindow) return false;
    return (
      coverageWindow.start === commonPeriodWindow.start &&
      coverageWindow.end === commonPeriodWindow.end
    );
  }, [coverageWindow, commonPeriodWindow]);

  // Phase 58 (POLISH-03) — the note's visibility gate, HONEST version (pre-
  // landing review I3): DefaultChangeNote's locked copy says "Now showing the
  // common period…", so it may render ONLY while the active window IS the
  // common period (activeWindowIsCommonPeriod above) AND that period truncates
  // the union. Gating on truncation alone rendered the "common period" copy
  // over a user's CUSTOM window (any window narrower than the union truncates
  // it). The SAME truncation shape BlendHeader uses. No union → no note.
  const showingCommonPeriodTruncated = useMemo(() => {
    if (!activeWindowIsCommonPeriod || !coverageWindow || !fullRangeWindow) {
      return false;
    }
    return (
      coverageWindow.start > fullRangeWindow.start ||
      coverageWindow.end < fullRangeWindow.end
    );
  }, [activeWindowIsCommonPeriod, coverageWindow, fullRangeWindow]);

  // The coverageEligible↔member_ids dev cross-check (Pitfall 2) — the anchor
  // other comments reference by name: on the passthrough (non-aliased) scenario
  // path the UI's in-blend set { selected && coverageEligible } must equal the
  // engine's `member_ids`. A mismatch means the UI group and the divisor have
  // desynced — surface it loudly in dev (never in prod). The aliased-collapse
  // seam (holdings merged pre-engine) is documented: for the scenario tab the
  // toggle-able added rows are passthrough, so they align 1:1.
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    if (!coverageWindow) return;
    const memberIds = scenarioMetrics.member_ids;
    if (!memberIds) return;
    const uiInBlend = engineSet.strategies
      .filter((s) => engineSet.state.selected[s.id] && coverageEligible[s.id])
      .map((s) => s.id)
      .sort();
    const engineMembers = [...memberIds].sort();
    if (
      uiInBlend.length !== engineMembers.length ||
      uiInBlend.some((id, i) => id !== engineMembers[i])
    ) {
      console.warn(
        "[ScenarioComposer] coverageEligible desync vs engine member_ids",
        { uiInBlend, engineMembers },
      );
    }
  }, [engineSet, coverageWindow, coverageEligible, scenarioMetrics.member_ids]);

  // Phase 57 Plan 03 Task 3 (WINDOW-06) — empty-intersection outlier detection.
  // When the SELECTED set shares no common window (defaultWindowFor === null),
  // `outlierIdsFor` names the strategy(ies) whose removal restores a valid
  // intersection (a guided fix, not a dead-end). The map is over SELECTED spans
  // only (subset-only, same axis as coverageEligible). Each outlier carries its
  // display name and a deselect handler: an ADDED strategy (a toggle-able unit)
  // is removed via handleRemoveAdded; a live HOLDING is toggled off via
  // scenario.toggleHolding (RESEARCH Open Question #2 — in practice the outlier
  // is an added strategy; a holding is handled honestly). All interval / outlier
  // math delegates to scenario-window.ts (Rule 2: never re-derive it here).
  // (P61-BUG-1: `addedIdSet` was hoisted above `projectionState`, which now
  // needs it to route added ids on the per-key path.)
  const emptyIntersectionOutliers = useMemo<
    Array<{ id: string; name: string; isAdded: boolean }>
  >(() => {
    // Only fires on a genuine empty intersection — a non-null default window
    // means a common window exists, so there is no outlier to name. Reuse the
    // memoized `commonPeriodWindow` (= defaultWindowFor(selectedSpans)) rather
    // than recomputing the same intersection a third time.
    if (commonPeriodWindow !== null) return [];
    const spansById: Record<string, CoverageSpan> = {};
    const nameById: Record<string, string> = {};
    for (const s of engineSet.strategies) {
      if (!engineSet.state.selected[s.id]) continue; // subset-only
      const span = selectedSpanById.get(s.id) ?? null;
      if (span) spansById[s.id] = span;
      nameById[s.id] = s.name;
    }
    return outlierIdsFor(spansById).map((id) => ({
      id,
      name: nameById[id] ?? "Unnamed strategy",
      isAdded: addedIdSet.has(id),
    }));
  }, [engineSet, commonPeriodWindow, selectedSpanById, addedIdSet]);

  // The deselect action for a WINDOW-06 outlier: an added strategy is removed
  // from the subset (handleRemoveAdded); a live holding is toggled off
  // (scenario.toggleHolding). Either removal drops the outlier from the selected
  // set, so `selectedSpans` recomputes to a non-null intersection — the banner
  // then disappears and a valid default window is available again.
  const deselectOutlier = useCallback(
    (outlier: { id: string; isAdded: boolean }) => {
      if (outlier.isAdded) handleRemoveAdded(outlier.id);
      else scenario.toggleHolding(outlier.id);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [handleRemoveAdded, scenario.toggleHolding],
  );

  // PEER-01/02/03 (Phase 42) — the blend's live peer rank vs the REAL verified
  // universe. Fetched from POST /api/scenario/peer-rank, feeding the ENGINE's
  // sample/252-basis sharpe/sortino/max_drawdown (scenario.ts:454-456 — NOT the
  // population headline), and threaded into the synth factsheet payload via the
  // ScenarioFactsheetChart `scenarioPeer` prop. Null when a ranking metric is
  // non-finite (a record under D-15's minimum still ranks Max DD), or when the route
  // returns { peer: null } (cohort below the RPC's min-N) → the peer panel is
  // silently absent. No cohort distribution ever reaches the client — only the
  // 3-percentile + count rank (T-42-13).
  // The rank is stored WITH the request key it answers; `scenarioPeer` (derived
  // below, after the peer inputs are declared) shows it only while that key is
  // the current request. react-hooks/set-state-in-effect forbids clearing state
  // at the top of the fetch effect, and the derivation makes the clear
  // unnecessary.
  const [peerResult, setPeerResult] = useState<{
    key: string;
    peer: PeerPercentilePayload | null;
  } | null>(null);

  // Fetch effect keyed on the engine metrics triple + n, so the SAME blend
  // produces the SAME request (reload-stable) and a changed blend re-fetches.
  // The `buildScenarioPeerRankRequest` gate owns the finite suppression only. A blend
  // under D-15's minimum is still ranked (D-18: Max DD keeps its rank); the peer panel
  // blanks Sharpe and Sortino from the blend's own record (194 review WR-02).
  //
  // DEBOUNCE (WR-01) — every distinct weight/leverage edit changes the rounded
  // metric triple and would otherwise fire one POST per edit, capped only by the
  // 60/min `scenarioPeerLimiter`. A user scrubbing several constituents in quick
  // succession issues a probe burst that amplifies egress and erodes the
  // probe-resistance budget the limiter is sized for. We coalesce rapid edits via
  // a PEER_RANK_DEBOUNCE_MS timer so only the SETTLED blend fetches.
  //
  // NO-STALE (intact) — the cleanup aborts both the pending timer AND the
  // in-flight request via an AbortController, so a superseded response can neither
  // resolve into `setPeerResult` nor complete server-side (also frees the
  // limiter token a `cancelled` boolean alone would still burn). A blend under
  // D-15's minimum / non-finite returns a null body → no timer,
  // no fetch, scenarioPeer derives to null.
  // BLEND-01 PEER-RANK FENCE (raw-value contract — DO NOT RESCALE). The peer
  // percentile ranks the engine's RAW annualized Sharpe/Sortino/maxDD verbatim.
  // Annualized Sharpe is FREQUENCY-INVARIANT, so a √(252/365) or (365/252)
  // "correction" here would double-penalize a 24/7 crypto sleeve (~17%) — it was
  // EXPLICITLY REJECTED in #597. The blend DISPLAY metrics (KPIs, panels, own-
  // book delta, factsheet preview, benchmark) move to `blendBasis`; the peer-rank
  // inputs below stay exactly `scenarioMetrics.*` with NO basis factor.
  //
  // 2026-11-14, Phase 213 decision (d), UI-SPEC 4.3: while ANY leg's asset-class
  // probe is open (`legsPending`) both ranked inputs are `null`, so
  // `buildScenarioPeerRankRequest` returns null and no request is made: a rank built
  // from the interim-basis Sharpe would be presented as the blend's. The hold only
  // nulls the inputs, it NEVER applies a basis factor. When the last leg settles the
  // inputs change and the effect below requests once, with the raw final values.
  const peerSharpe = legsPending ? null : scenarioMetrics.sharpe;
  const peerSortino = legsPending ? null : scenarioMetrics.sortino;
  const peerMaxDD = scenarioMetrics.max_drawdown;
  const peerN = scenarioMetrics.n;
  // 194 D-15 — the blend's record, built ONCE and read by both the annualised
  // KPI gate (the "Scenario blend" strip) and the peer-rank fetch below. Per
  // D-15 the blend's total record is its overlapping record, and `blendBasis`
  // already applies the any-crypto-leg rule, so the crypto flag is never
  // recomputed from asset classes here.
  const blendEffectiveStart = scenarioMetrics.effective_start;
  const blendEffectiveEnd = scenarioMetrics.effective_end;
  const blendRecord = useMemo(
    () =>
      figureRecord({
        seriesStart: blendEffectiveStart,
        seriesEnd: blendEffectiveEnd,
        headlineSince: null,
        observations: peerN,
        periodsPerYear: recordBasis,
      }),
    [blendEffectiveStart, blendEffectiveEnd, peerN, recordBasis],
  );
  const blendGateState = gateAnnualized(blendRecord);
  const peerRequestBody = buildScenarioPeerRankRequest({
    sharpe: peerSharpe,
    sortino: peerSortino,
    max_drawdown: peerMaxDD,
    n: peerN,
  });
  // Non-finite ranking metrics → no request → null key → no fetch, no panel.
  const peerRequestKey = peerRequestBody ? JSON.stringify(peerRequestBody) : null;
  // A NEW qualifying blend (the metric triple changed, hence a new key)
  // invalidates the previous blend's rank the moment it renders: the stored key
  // no longer matches, so the "Peer Percentile" panel honestly disappears until
  // the fresh rank resolves, and never keeps showing the PREVIOUS blend's real
  // decile rank as the current blend's. [red-team adversarial review]
  const scenarioPeer =
    peerRequestKey !== null && peerResult?.key === peerRequestKey
      ? peerResult.peer
      : null;
  useEffect(() => {
    if (peerRequestKey === null) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/scenario/peer-rank", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: peerRequestKey,
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (ctrl.signal.aborted) return;
          // The route returns { peer: PeerPercentilePayload | null }; any non-200
          // (d === null), a malformed body, or a null peer → suppress honestly.
          const peer =
            d && typeof d === "object" && "peer" in d
              ? (d as { peer: PeerPercentilePayload | null }).peer
              : null;
          setPeerResult({ key: peerRequestKey, peer: peer ?? null });
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          // Network / JSON-parse failure → honest absence (panel hidden). An
          // abort throws here too but is filtered by the `aborted` guard above.
          setPeerResult({ key: peerRequestKey, peer: null });
        });
    }, PEER_RANK_DEBOUNCE_MS);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [peerRequestKey]);

  // 194 D-04 as superseded by D-15 — the metrics the "Scenario blend" strip
  // renders. The annualised figures read `gatedValue` over the blend record, so
  // a record under D-15's minimum shows `—` and the caption says why. Every
  // other consumer of `scenarioMetrics` (peer rank, commit, compare) keeps the
  // raw engine values: the gate is a display rule.
  //
  // Phase 213 decision (d) (2026-11-14), superseding Phase 159-04's "render on the
  // interim basis": while ANY leg's asset-class probe is open (`legsPending`) the
  // four basis-dependent figures are null, so the strip's Sharpe cell (the only
  // one of these it paints; its cells are YTD TWR, Sharpe, Max DD 12m, Avg |rho|)
  // reads the silent em-dash and no later consumer of this object can paint an
  // interim-basis value. When the last leg settles Sharpe renders once, on the
  // final basis. Max drawdown and the rest are basis-invariant and stay raw.
  // The two calendar cells (311 D-02) read the unrounded daily series. With no common window
  // its days cover every selected leg, one with no weight included (U29), so it cannot say
  // which period the return covers: no calendar figure, and no days for the strip.
  const blendCalendarFigures = useMemo(
    () => calendarFigures(coverageWindow ? (scenarioMetrics.portfolio_daily_returns ?? []) : []),
    [scenarioMetrics.portfolio_daily_returns, coverageWindow],
  );
  // Every comparison with the current allocation (the strip, the footer, the "vs Your Allocation"
  // panel) reads it over the scenario's own window, never its whole record. Null leaves every
  // live figure empty, so they print a dash: a key does not cover the window, or the strategies
  // share no window.
  const currentAllocation = useMemo(() => {
    if (!payload.bookEntryGateSatisfied || !coverageWindow) return null;
    return currentAllocationOver(perKeyAdapterOutput, {
      ...coverageWindow,
      last_day: blendCalendarFigures.last_day,
    });
  }, [
    payload.bookEntryGateSatisfied,
    perKeyAdapterOutput,
    coverageWindow,
    blendCalendarFigures.last_day,
  ]);
  // The reason beside those dashes. A scenario without a figure of its own has nothing to compare.
  const noComparisonReason =
    !payload.bookEntryGateSatisfied || currentAllocation !== null || scenarioMetrics.n <= 0
      ? null
      : coverageWindow
        ? "one of its keys has no returns for part of this period"
        : "the selected strategies share no common period";

  // A key that holds money and has no return series at all is in neither side. It does not blank
  // the comparison (a new key with a few dollars would, for months), so the page names the gap.
  const unreadMoneyKeys = (payload.allocatorEligibleApiKeyIds ?? []).filter(
    (id) => !(payload.contributingApiKeyIds ?? []).includes(id) && (equityByApiKeyId[id] ?? 0) > 0,
  ).length;

  const gatedBlendMetrics = useMemo<KpiStripMetrics>(
    () => ({
      ...scenarioMetrics,
      ...blendCalendarFigures,
      cagr: legsPending ? null : gatedValue(scenarioMetrics.cagr, blendGateState),
      volatility: legsPending
        ? null
        : gatedValue(scenarioMetrics.volatility, blendGateState),
      sharpe: legsPending
        ? null
        : gatedValue(scenarioMetrics.sharpe, blendGateState),
      sortino: legsPending
        ? null
        : gatedValue(scenarioMetrics.sortino, blendGateState),
      portfolio_daily_returns: coverageWindow ? scenarioMetrics.portfolio_daily_returns : undefined,
    }),
    [scenarioMetrics, blendCalendarFigures, blendGateState, legsPending, coverageWindow],
  );
  // ONE muted caption: the withheld reason, or the short-track note. Absent for
  // a full record, an unknown record, and an empty blend (nothing to explain).
  const blendGateNote =
    scenarioMetrics.n <= 0
      ? null
      : blendGateState === "withheld"
        ? withheldReason("blend", blendRecord)
        : blendGateState === "short" && blendRecord.spanDays != null
          ? shortTrackNote("blend", blendRecord.spanDays)
          : null;

  // GRAPH-02 / GRAPH-03 — derive every blend-graph series from the SAME
  // unrounded `portfolio_daily_returns` the benchmark / stress / MC sections
  // read (never the rounded/downsampled `equity_curve`). `deriveBlendPanels` is
  // the single pure-TS adapter (Plan 30-01); the host stays props-only. Both
  // memos key on the ENGINE output reference (`scenarioMetrics.portfolio_daily_returns`)
  // — NOT a `?? []` expression that allocates a fresh array each render and would
  // defeat the memoization (react-hooks/exhaustive-deps).
  const portfolioDaily = useMemo(
    () => scenarioMetrics.portfolio_daily_returns ?? [],
    [scenarioMetrics.portfolio_daily_returns],
  );
  // BENCH-01 — the chart overlay series. `EquityChart.benchmark` runs
  // `anchorFromFirstPositive` (divide-by-first), so it expects a WEALTH-level
  // curve (~1.0 base), NOT raw daily returns. Phase 169.4 D-66: it is the close
  // LEVEL at each stored close (`btcLevelsFromCloses`), never compounded
  // returns, which would lose the move across a dropped close for good. 169.4
  // review WR-01: the base is the last close on or before the scenario's first
  // date, so BTC starts at 1.0 with the portfolio rather than at the served
  // series' first close (2023-04-26 once the fixture is prepended); the factsheet
  // chart never re-bases a comparator. Declared here, after `portfolioDaily`,
  // because it reads the scenario's first date. Suppressed (undefined) when the
  // toggle is off or the benchmark is unavailable, which hides the overlay.
  const scenarioFirstDate = portfolioDaily[0]?.date;
  const btcWealth = useMemo(
    () =>
      showBenchmark && btc !== null
        ? btcLevelsFromCloses(btc.prices, scenarioFirstDate)
        : undefined,
    [showBenchmark, btc, scenarioFirstDate],
  );
  // The days the blend's risk figures stand on (`folds_weekends`), for its rolling panels.
  const riskDaily = useMemo(
    () => (foldsWeekends ? foldWeekends(portfolioDaily) : portfolioDaily),
    [foldsWeekends, portfolioDaily],
  );
  const blendPanels = useMemo(() => {
    // BLEND-01 — the rolling-window blend panels ride the SAME derived blend
    // basis as the headline KPIs (√365 if any selected leg is crypto, else 252).
    const window =
      rollingWindow === ROLLING_1Y_ID ? { calendarDays: ROLL_WINDOW_1Y_DAYS } : rollingWindow;
    const panels = deriveBlendPanels(riskDaily, window, blendBasis);
    if (riskDaily === portfolioDaily) return panels;
    // The return distribution keeps every day.
    const { histogramSeries, quantiles } = deriveBlendPanels(portfolioDaily, window, blendBasis);
    return { ...panels, histogramSeries, quantiles };
  }, [riskDaily, portfolioDaily, rollingWindow, blendBasis]);
  // 194 D-11 / D-14 / D-15 — the rolling panel's verdict, once per render, on the blend's
  // TOTAL record (`blendRecord`, record check first): withheld when the record fails the gate
  // (cause `gate`) or holds no full window (cause `record`); short (window under one year)
  // draws with one muted note; the calendar window, once filled, draws plain. `enough` is
  // the row window's full-window count, or the dates spanning the calendar window.
  const rollingVerdict = useMemo(() => {
    const dates = riskDaily.map((p) => p.date);
    if (rollingWindow === ROLLING_1Y_ID) {
      const spans =
        dates.length >= 2 &&
        coveredDays(dates[0], dates[dates.length - 1]) >= ROLL_WINDOW_1Y_DAYS;
      return gateRollingWindow(
        blendRecord,
        dates,
        { calendarDays: ROLL_WINDOW_1Y_DAYS },
        spans,
      );
    }
    return gateRollingWindow(
      blendRecord,
      dates,
      { rows: rollingWindow },
      blendPanels.usableN >= rollingWindow,
    );
  }, [riskDaily, rollingWindow, blendRecord, blendPanels.usableN]);

  // PEER-04 (Phase 42) — per-constituent mandate chips for the blend. Built ONLY
  // from genuinely-available `StrategyForBuilder` fields (`strategy_types`,
  // `markets`) + the per-constituent leverage from `engineSet.state.leverage`
  // (id → L; default 1.0). NO fabricated aggregate; NOT leverage_range/description
  // (not on this type / free-text — out of v1.2.2 chip scope per CONTEXT D-07).
  // Honest-empty per constituent is the panel's job. Keyed on `engineSet` so a
  // weight/leverage scrub or a constituent add re-derives. Always non-empty when
  // the blend has constituents (the panel handles the all-empty-metadata case).
  const scenarioMandate = useMemo<ScenarioMandatePayload | undefined>(() => {
    const constituents = engineSet.strategies.map((s) => ({
      name: s.name,
      strategy_types: s.strategy_types ?? [],
      markets: s.markets ?? [],
      leverage: engineSet.state.leverage?.[s.id] ?? 1.0,
    }));
    return constituents.length > 0 ? { constituents } : undefined;
  }, [engineSet]);

  // PEER-05 (Phase 42) — the blend-vs-live-book signed delta on the sample basis
  // at the blend's periodsPerYear (like-for-like legs; #597 BLEND-01). The
  // allocation leg is `currentAllocation` (the keys at their current weights over the
  // scenario's window), recomputed via `sampleBasisRatios` at the
  // SAME `blendBasis` the engine used for the blend
  // leg (`scenarioMetrics`), so the delta stays like-for-like in BASIS at 365 as
  // well as 252 — a crypto book's blend and own-book legs both ride √365. Each
  // delta = blend − book; null when a leg is null. `null` (→ undefined) when
  // there is no live book series (blank mode or a no-book allocator) so the panel
  // is silently absent. Keyed on the engine output + the own-book series + basis.
  // The producer only emits finite returns (extractTrustworthyDerivedSeries).
  // 194 R3 SFH-M2: a series that is present but holds a non-finite return is an
  // UNREADABLE record, not an absent one. It fails the Sharpe delta closed to
  // withheld (`sharpeDeltaState`) and is reported once per transition below.
  // 194 R5 WR-01: this is for a non-finite RETURN only, which corrupts the drawdown as well as
  // the ratios, so the whole comparison is omitted. A malformed own-book DATE is not handled
  // here: `figureRecord` marks the book record `unreadable` (R4 WR-02), which withholds the
  // annualised Sharpe and Sortino through `gateDelta`/`gateAnnualized` and keeps the Max DD
  // delta, which needs no date.
  const ownBookUnreadable = useMemo(
    () => !baselineEquityDailyReturns.every((point) => Number.isFinite(point.value)),
    [baselineEquityDailyReturns],
  );
  useEffect(() => {
    if (!ownBookUnreadable) return;
    captureToSentry(
      new Error("ScenarioComposer: non-finite own-book return; the Sharpe delta is withheld"),
      {
        tags: { component: "ScenarioComposer", reason: "own-book-return-unreadable" },
        level: "error",
      },
    );
  }, [ownBookUnreadable]);
  const scenarioOwnBookDelta = useMemo<OwnBookDeltaPayload | undefined>(() => {
    // Review C2 SFH-11 (b): if that contract ever breaks, the book leg is
    // absent and the break is logged. Filtering the bad value out silently
    // would compute the Sharpe and Sortino on fewer observations with nothing
    // said. No book → absent.
    const bookReturns = baselineEquityDailyReturns.map((point) => point.value);
    if (ownBookUnreadable) {
      console.error(
        "[ScenarioComposer] non-finite own-book return in equityDailyReturns; the own-book comparison is omitted",
      );
      return undefined;
    }
    // One observation is not a Sharpe or Sortino worth showing.
    if (bookReturns.length < 2) return undefined;
    // The allocation side is the current allocation over the scenario's window, as on the strip.
    // The composed record still decides whether there is a book, and gates the Sharpe below.
    const bookDaily = currentAllocation?.portfolio_daily_returns ?? [];
    const bookInWindow = bookDaily.map((d) => d.value);
    const book = sampleBasisRatios(bookInWindow, blendBasis);
    // The ratios on the days the blend's stand on; the drawdown keeps every day.
    const bookRisk = foldsWeekends
      ? sampleBasisRatios(foldWeekends(bookDaily).map((d) => d.value), blendBasis)
      : book;
    // Blend ratios are the engine's already-rounded sample-basis output at the
    // SAME `blendBasis` — the SAME FORMULA as `book` (which `sampleBasisRatios`
    // rounds identically at that basis), so the subtraction is like-for-like in
    // BASIS. Both cover the scenario's window; a weekday record has fewer observations in it than
    // a daily one, so both counts are disclosed (blend_n + book_n).
    const blendSharpe = scenarioMetrics.sharpe;
    const blendSortino = scenarioMetrics.sortino;
    const blendMaxDD = scenarioMetrics.max_drawdown;
    const sub = (a: number | null, b: number | null): number | null =>
      a != null && b != null ? a - b : null;
    // 194 D-15: the delta is gated on the two TOTAL records, and its note is qualified by
    // the SHORTER of the two spans (never the longer, which would understate the shortfall).
    // The book's record is built at `recordBasis`, the blend record's own basis, so both
    // records read the same crypto flag.
    const bookFirst = baselineEquityDailyReturns[0].date;
    const bookLast = baselineEquityDailyReturns[baselineEquityDailyReturns.length - 1].date;
    // Phase 213 decision (d), UI-SPEC 4.3: while ANY leg's asset-class probe is
    // open (`legsPending`) the two annualized ratio deltas are read off the interim
    // `blendBasis` and are blanked to null (the panel prints its "—"), and the two
    // basis-built records (and the span they qualify) are not handed over, so no
    // withheld cause is read off an interim verdict. `max_dd` is annualization-
    // invariant and keeps rendering. Once the last leg settles every slot returns,
    // once, on the final basis.
    return {
      sharpe: legsPending ? null : sub(blendSharpe, bookRisk.sharpe),
      sortino: legsPending ? null : sub(blendSortino, bookRisk.sortino),
      max_dd: sub(blendMaxDD, book.max_drawdown),
      blend_n: scenarioMetrics.n,
      book_n: bookInWindow.length,
      ...(legsPending
        ? {}
        : {
            span_days: shorterSpan(blendRecord.spanDays, coveredDays(bookFirst, bookLast)),
            records: {
              blend: blendRecord,
              book: figureRecord({
                seriesStart: bookFirst,
                seriesEnd: bookLast,
                headlineSince: null,
                observations: bookReturns.length,
                periodsPerYear: recordBasis,
              }),
            },
          }),
    };
  }, [
    baselineEquityDailyReturns,
    ownBookUnreadable,
    currentAllocation,
    blendRecord,
    scenarioMetrics.n,
    scenarioMetrics.sharpe,
    scenarioMetrics.sortino,
    scenarioMetrics.max_drawdown,
    // BLEND-01 — the own-book leg is annualized at `blendBasis`, so a basis flip
    // (a crypto leg added/removed) must re-derive the like-for-like delta.
    blendBasis,
    recordBasis,
    foldsWeekends,
    legsPending,
  ]);

  // CORR-01 — axis labels for the CorrelationHeatmap. Keyed on the SAME engine
  // set computeScenario consumes, so the heatmap labels always match the matrix
  // the engine produced (label and matrix membership can never desync).
  const strategyNames = useMemo(() => {
    const out: Record<string, string> = {};
    for (const s of engineSet.strategies) out[s.id] = s.name;
    return out;
    // Reads ONLY strategies (id/name) — key on `engineSet.strategies` so a
    // weight/leverage scrub does not rebuild the label map.
  }, [engineSet.strategies]);

  // CORR-02/05/06 — the constituent diversification result (Plan 41-01 lib).
  // Re-aligns the per-constituent returns the FROZEN engine discards
  // (mirroring scenario.ts:199-236 inside `alignConstituentReturns`), normalizes
  // the ACTIVE weights to sum→1 (mirroring the engine's per-day renormalization
  // at scenario.ts:243-254), and feeds the engine's READ-ONLY `correlation_matrix`
  // / `n` / `portfolio_daily_returns` into `computeDiversification`. The lib owns
  // the global gate (ids<2 / n<10 / null matrix → all-null), so a degenerate or
  // zero-sum-weight blend returns a null DR/ENB/PCR and the section renders its
  // honest empty state, never NaN. Keyed on the engine set + the engine output.
  const diversification = useMemo(() => {
    // engineState (NOT the raw engineSet.state) so the constituent set + axis
    // match the windowed correlation_matrix / n the engine emits — a window-
    // excluded strategy must not dilute DR/ENB/PCR or the cluster order.
    const aligned = alignConstituentReturns(engineSet.strategies, engineState);
    // Normalize the active weights to sum→1 (engine renormalizes by the active
    // weight mass; a zero/negative total yields all-zero weights → the lib's PCR
    // guard nulls the result → honest empty).
    const rawWeights: Record<string, number> = {};
    let weightSum = 0;
    for (const id of aligned.ids) {
      const w = engineSet.state.weights[id] ?? 0;
      rawWeights[id] = w;
      weightSum += w;
    }
    const weights: Record<string, number> = {};
    for (const id of aligned.ids) {
      weights[id] = weightSum > 0 ? rawWeights[id] / weightSum : 0;
    }
    return computeDiversification({
      ids: aligned.ids,
      returnsById: aligned.returnsById,
      weights,
      // CR-01/WR-01 — thread the per-constituent leverage (Lᵢ,
      // default 1) so DR/PCR are computed on the SAME levered basis as the
      // engine's `portfolio_daily_returns` (`Σ ŵᵢ·Lᵢ·rᵢ`). Absent → all-1, i.e.
      // a correct un-levered computation. The ρ matrix stays leverage-invariant.
      leverage: engineSet.state.leverage,
      portfolioDailyReturns: (
        scenarioMetrics.portfolio_daily_returns ?? []
      ).map((p) => p.value),
      correlationMatrix: scenarioMetrics.correlation_matrix,
      n: scenarioMetrics.n,
    });
  }, [engineSet, engineState, scenarioMetrics]);

  // CORR-06 — the cluster-reordered matrix the (UNCHANGED) CorrelationHeatmap
  // receives. The heatmap renders axis/cell order from `Object.keys(matrix)` and
  // has NO custom-order prop, so the reorder happens HERE: rebuild the
  // Record<id, Record<id, number>> with insertion order = `clusterOrderIds`,
  // copying cells from the engine matrix. When the engine matrix is null or there
  // are <2 ids, pass it through unchanged so the heatmap's own reason-routed empty
  // state fires. `strategyNames` is keyed by id (order-independent) — unchanged.
  const reorderedMatrix = useMemo(() => {
    const matrix = scenarioMetrics.correlation_matrix;
    const order = diversification.clusterOrderIds;
    if (!matrix || order.length < 2) return matrix;
    const out: Record<string, Record<string, number>> = {};
    for (const rowId of order) {
      const row: Record<string, number> = {};
      for (const colId of order) {
        const v = matrix[rowId]?.[colId];
        if (v != null) row[colId] = v;
      }
      out[rowId] = row;
    }
    return out;
  }, [scenarioMetrics.correlation_matrix, diversification.clusterOrderIds]);

  // IMPACT-01 — the shortest-history strategy name for the coverage caveat.
  // Pure helper (unit-tested in scenario-history.test.ts); reads only the
  // engine set the composer already holds. null when the set is empty.
  const coverageShortestName = useMemo(
    // Reads ONLY strategies (daily_returns spans) — key on
    // `engineSet.strategies` so a weight/leverage scrub does not rescan.
    () => shortestHistoryName(engineSet.strategies),
    [engineSet.strategies],
  );

  // R4 — show the leverage caveat only when a non-default multiplier ACTUALLY
  // moves the projection: derive it from `projectionState` (the state fed to the
  // collapse + computeScenario) rather than the raw `leverageByRef`, so a stale
  // multiplier on a row that is toggled off or carries zero weight — which
  // contributes nothing to the curve — never surfaces a misleading caveat.
  const leverageApplied = Object.entries(projectionState.leverage).some(
    ([id, L]) =>
      Number.isFinite(L) &&
      L !== 1 &&
      projectionState.selected[id] === true &&
      (projectionState.weights[id] ?? 0) > 0,
  );

  // -------------------------------------------------------------------------
  // M4 — live baseline from payload (NOT recomputed here).
  // -------------------------------------------------------------------------
  const liveMetricsForKpi: ComputedMetrics = useMemo(
    () => liveBaselineToComputedMetrics(payload.liveBaselineMetrics),
    [payload.liveBaselineMetrics],
  );

  // Phase 198 plan 01 (D-06, research C6): the live strip's Sharpe is the shared module's
  // gated value, judged on the live baseline's own record (194 D-15), the same value the
  // Overview's at-a-glance panel prints. `liveMetricsForKpi` stays the ungated adapter
  // output the rest of the composer reads.
  const liveFigures = useMemo(
    () => liveBookFigures(payload.liveBaselineMetrics),
    [payload.liveBaselineMetrics],
  );
  // 311 D-03: the live side of the two calendar cells comes from the allocator's
  // composed daily returns, because the baseline's `ytdTwr` is a whole-period return
  // and its stored curve is downsampled. No own-book series (blank mode, rebuilding)
  // or an unreadable one means no figure and no delta.
  const liveCalendarFigures = useMemo(
    () => calendarFigures(baselineEquityDailyReturns),
    [baselineEquityDailyReturns],
  );
  const liveMetricsForStrip: KpiStripMetrics = useMemo(
    () => ({ ...liveMetricsForKpi, ...liveCalendarFigures, sharpe: liveFigures.sharpe }),
    [liveMetricsForKpi, liveCalendarFigures, liveFigures],
  );

  // 194 D-15 / D-11 (review CR-01, R3 WR-01): Sharpe is annualised, so its delta is judged
  // on the TOTAL records of both legs, exactly as the own-book delta is. The footer chip
  // reads `sharpeDeltaState`; the "Scenario blend" strip derives its pill and its "Current
  // book" tooltip from the same two operands, the gated blend Sharpe and `gatedLiveMetrics`
  // (the book's Sharpe, withheld when the book's own record is). So a short book beside a
  // long blend shows no annualised Sharpe delta or book figure in either place. An unknown
  // record keeps the figure (D-17: unknown is not reinterpreted as withheld). An unreadable
  // own-book series (SFH-M2) fails closed to withheld. With no book series there is only the
  // blend to judge, and the live Sharpe stays (blank mode, rebuilding and fewer than 2
  // returns, D-03).
  const deltaRecords = scenarioOwnBookDelta?.records;
  const sharpeDeltaState: FigureState = ownBookUnreadable
    ? "withheld"
    : deltaRecords !== undefined
      ? gateDelta(deltaRecords.blend, deltaRecords.book, scenarioOwnBookDelta?.span_days ?? null)
      : blendGateState;
  const liveSharpeState: FigureState = ownBookUnreadable
    ? "withheld"
    : deltaRecords !== undefined
      ? gateAnnualized(deltaRecords.book)
      : "null";
  const gatedLiveMetrics = useMemo<KpiStripMetrics>(
    () => ({
      ...(currentAllocation ?? NO_CURRENT_ALLOCATION),
      // Phase 213 decision (d), UI-SPEC 4.3: the "Current allocation" tooltip's book
      // Sharpe reads the dash while a leg's probe is open (the delta it sits beside
      // is held).
      sharpe:
        legsPending || liveFigures.sharpe === null
          ? null
          : gatedValue(currentAllocation?.sharpe ?? null, liveSharpeState),
    }),
    [currentAllocation, liveFigures, liveSharpeState, legsPending],
  );

  // -------------------------------------------------------------------------
  // Pitfall 1 — convert equity_curve cumulative RETURN → cumulative WEALTH
  // (start at 1.0). EquityChart needs wealth-form. DrawdownChart needs
  // wealth × scenarioAum (USD-scaled) so deriveSnapshotDrawdowns can
  // compute peak-anchored drawdown directly.
  //
  // NEW-C04-03: use toWealth() to produce a WealthPoint[] so the branded
  // type propagates to EquityChart.scenarioSeries, preventing raw
  // RETURN-form arrays from compiling at that boundary.
  // -------------------------------------------------------------------------
  const scenarioWealthSeries = useMemo(
    () =>
      toWealth(
        scenarioMetrics.equity_curve.map((p) => ({
          date: p.date,
          value: p.value + 1,
        })),
      ),
    [scenarioMetrics.equity_curve],
  );

  // audit-2026-05-07 H-0105 c9 performance — the previous body called
  // `holdingsSummary.find(x => buildHoldingRef({…}) === scopeRef)` inside
  // the outer loop, giving O(N²) string-formatting + Array.prototype.find
  // per render. Every toggle keystroke and every server-action parent
  // re-render (which produces a new `holdingsSummary` array reference)
  // busted the memo and re-ran the quadratic loop. Pre-build a
  // `Map<scopeRef, holding>` once per holdingsSummary so the lookup is
  // O(1) — same pattern as `flaggedByRef` (in `CompositionList`) and the
  // ScenarioCommitDrawer adapter Maps. The memo deps are unchanged.
  //
  // retro audit (red-team L9 c7): split into TWO memos so the O(N)
  // Map-build only re-runs when `holdingsSummary` reference identity
  // actually changes, while the cheap sum-loop re-runs on the much more
  // frequent toggleByScopeRef change. Pre-fix, both deps shared one
  // memo and the parent-rerender pattern (where holdingsSummary is a
  // new reference on every server-action settle) defeated the memo on
  // the hot path. Two memos > one big memo when the deps have different
  // cardinalities.
  // 170.4 D-08: ONE ROW PER KEY under a scope ref (`holdingsByRef` keeps every
  // row), so a second live key holding the same venue:symbol:type is summed in
  // the live total, never overwritten.
  const holdingsByScopeRef = useMemo(
    () => holdingsByRef(holdingsSummary),
    [holdingsSummary],
  );
  // Phase 151 AUM-01 — the DERIVED live-holdings total: what custody says the
  // modelled book is worth. It is one INPUT to the scenario's AUM, not the AUM
  // itself.
  //
  // Review round 2 F2 — NARROWED to the CONTRIBUTING key set, the same
  // narrowing `dataSourceKeys` and `totalBookEquity` already carry.
  //
  // Un-narrowed, this summed every `holding:` toggle in the draft — and
  // `defaultDraftFromHoldings` seeds ALL holdings true — so `scenarioAum` was
  // the WHOLE 8-key book while `totalBookEquity` (Σ equity over
  // `dataSourceKeys`) was the 2 contributing ones, and the weights renormalize
  // across just those 2 rows. One row then showed TWO dollar figures on the
  // same line: its USD cell `Math.round(weight × scenarioAum)` against the
  // whole book, its NOTIONAL cell `share × totalBookEquity × L` against the
  // modelled one, differing by the whole-book/contributing ratio.
  //
  // The basis chosen is the MODELLED book (founder's AUM model: scenario AUM
  // is the sum of what is actually being modelled, built bottom-up from the
  // per-strategy dollars). A key with no return series contributes no row, no
  // weight and no projection, so its custody value cannot be part of a number
  // the rows are supposed to add up to.
  //
  // ⚠️ This supersedes the "Pitfall 5 (recorded asymmetry)" note at the
  // `canEnterBook` gate above, which read "AUM is CUSTODY — the holdings of
  // every active key, manager-side included". That asymmetry is exactly the
  // defect: it put the manager-side and series-less keys' custody value into a
  // denominator the composer's own rows renormalize without them. Because the
  // headline SCENARIO AUM now means something narrower for a partial book, it
  // is DISCLOSED next to the field (`scenario-aum-modelled-note`) rather than
  // changed silently.
  //
  // Blank mode is unaffected: `holdingsSummary` is `[]` there, so this is 0 by
  // construction either way.
  //
  // 293 (D2): the value basis is each key's capital from the daily compose, here and in
  // `totalBookEquity` alike. The holdings basis below is the reading of a payload that does
  // not carry the capital, and the reason both must share one basis.
  //
  // Review round 3 E1 — the VALUE basis is now `holdingEquityContributionLocal`,
  // not `value_usd`. F2 closed the key-SET divergence; this closes the
  // remaining VALUE-basis one. `totalBookEquity` — the base the NOTIONAL column
  // divides against — is Σ `holdingEquityContributionLocal`, and the SSR
  // `liveBaselineMetrics.aum` is Σ `holdingEquityContribution` (queries.ts
  // NEW-C03-01). On a SPOT book the two definitions coincide exactly, so F2's
  // fixtures and the founder's spot venues see no change at all. On a
  // DERIVATIVES book they do not: `value_usd` there is the leveraged NOTIONAL
  // contract size while the equity at stake is `unrealized_pnl_usd`, so a 10x
  // perp put ~10x its own equity into the AUM. The founder's production book is
  // Deribit, i.e. exactly that case — the headline SCENARIO AUM and the
  // NOTIONAL cells were two different definitions of what a position is worth,
  // and the per-row dollars could not reconcile against the notionals no matter
  // how the key set was narrowed.
  //
  // ⚠️ BEHAVIOUR NOTE. `scenarioAum` falls back to this sum only when the
  // allocator has typed no manual AUM, and two gates ride on it: the commit
  // refusal (`scenarioAum <= 0` with voluntary adds) and the per-row size gate
  // (`weight × scenarioAum <= 0`). A derivatives book whose Σ unrealized P&L is
  // zero or negative therefore now REFUSES a commit that the notional-based sum
  // would have allowed — deliberately: `totalBookEquity` already returns `null`
  // on that same Σ ≤ 0 (every NOTIONAL cell an em-dash) and the SSR AUM already
  // reads the same 0-or-negative number, so refusing is the honest answer and
  // the remedy is one field away (type the size). The remedy is NAMED: the
  // refusal copy and the `liveHoldingsSum <= 0` hint next to the field both
  // point at the Scenario AUM input.
  //
  // Phase 167.1 AUMTRUST — the loop that computed this sum MOVED, unchanged in
  // walk order, filters and accumulation order, into `summarizeLiveHoldings`
  // (`../lib/live-holdings-summary`), which returns the total AND the part of
  // it sourced from keys needing attention from ONE pass, so the disclosure
  // beside the field can never drift from the number it qualifies. The
  // degrade-branch and E1 comments travelled with the loop. `liveHoldingsSum`
  // keeps its name and its value, so every reader below is untouched.
  //
  // Two memos, not one (the `holdingsByScopeRef` precedent above): the key-state
  // maps (sync status AND, since 167.1.1 D-02, `disconnected_at`, built together
  // by `keyStateMapsOf`) change only with the payload, the summary with every
  // toggle.
  const keyStates = useMemo(
    () => keyStateMapsOf(payload.apiKeys),
    [payload.apiKeys],
  );
  const liveHoldingsSummary = useMemo(
    () =>
      summarizeLiveHoldings({
        // 293 D2: sized by the same per-key capital as the weights.
        ...(entryMode === "book" && payload.keyTerminals !== undefined
          ? keyCapitalRows(payload.keyTerminals ?? [])
          : {
              toggleByScopeRef: scenario.draft.toggleByScopeRef,
              holdingsByRef: holdingsByScopeRef,
            }),
        contributingApiKeyIds: payload.contributingApiKeyIds ?? [],
        statusByKeyId: keyStates.statusByKeyId,
        disconnectedAtByKeyId: keyStates.disconnectedAtByKeyId,
        // Review C2 WR-03: the server-built eligible set, read raw (no
        // `?? []`): an absent one means "cannot tell", not "none eligible".
        eligibleApiKeyIds: payload.eligibleApiKeyIds,
      }),
    [
      entryMode,
      payload.keyTerminals,
      scenario.draft.toggleByScopeRef,
      holdingsByScopeRef,
      payload.contributingApiKeyIds,
      keyStates,
      payload.eligibleApiKeyIds,
    ],
  );
  const liveHoldingsSum = liveHoldingsSummary.total;
  // Review WR-05 — a summed holding whose key the key list dropped is a payload
  // the dashboard did not expect (only the degrade branch can sum one). The
  // marker discloses it; the console line is for local dev.
  //
  // Review round 2 WR-04 — a browser `console.error` reaches no operator
  // (Sentry runs without a console-capture integration), so the anomaly is
  // also captured, following the `ScenarioCommitDrawer` pattern: a
  // warning-level event with component and reason tags. ⛔ It carries the
  // COUNT only. No key id, holding or venue goes into the message, the tags or
  // `extra`, in either sink.
  const unknownStatusCount = liveHoldingsSummary.unknownStatus.count;
  useEffect(() => {
    if (unknownStatusCount > 0) {
      console.error(
        `[ScenarioComposer] ${unknownStatusCount} summed holding(s) reference a key missing from the key list; disclosed as an unknown sync status`,
      );
      captureToSentry(
        new Error(
          "ScenarioComposer: summed holding(s) reference a key missing from the key list",
        ),
        {
          tags: {
            component: "ScenarioComposer",
            reason: "holding_key_missing_from_key_list",
          },
          extra: { unknown_status_count: unknownStatusCount },
          level: "warning",
        },
      );
    }
  }, [unknownStatusCount]);

  // Phase 151 AUM-01 — SANITIZE-ON-READ (the sanitizeLeverageMap precedent at
  // the decode sites above). The persisted value is untrusted: the codec
  // deliberately carries no range refine, because a refine failure there routes
  // to the draft-DELETING reset. So the bound is applied HERE, at the point of
  // use. `isValidDollar` covers [0, 1e12) and rejects null/NaN/non-numbers; the
  // extra `> 0` treats a stored 0 as UNSET — a zero is a claim, not an absence
  // (UI-SPEC), and a 0 AUM must keep tripping the honest commit refusal.
  const sanitizedManualAum =
    isValidDollar(scenario.draft.manualAumUsd) && scenario.draft.manualAumUsd > 0
      ? scenario.draft.manualAumUsd
      : undefined;

  // Phase 151 AUM-01 — the scenario's AUM. MANUAL WINS IN BOTH MODES:
  // in book mode the live sum is a seed the allocator may override (they may be
  // modelling a different size than custody currently holds), and in blank mode
  // there is no live sum by construction (holdingsSummary is [] at the entryMode
  // switch), so the manual value is the ONLY possible source there — which is
  // exactly why a blank-slate scenario could not size or commit before this.
  //
  // Every pre-existing consumer keeps reading `scenarioAum` unchanged: the
  // drawdown USD scaling, the commit refusal gate, the per-row size gate, the
  // illustrative-shape note, and the ScenarioCommitDrawer prop.
  const scenarioAum = sanitizedManualAum ?? liveHoldingsSum;

  // 151 UAT (founder, 2026-08-07) — WHOLE DOLLARS. The live-holdings sum is a
  // float sum of custody values, so the seeded field read `39963.1076231` on
  // the founder's book: eleven digits of false precision on a money input, and
  // a number nobody would type. Round for DISPLAY only; the precise value stays
  // in state (`sanitizedManualAum ?? liveHoldingsSum` is what every consumer
  // reads, unchanged) — the exact discipline the per-strategy USD input already
  // uses (`Math.round(weight × scenarioAum)`, never written back).
  const displayDollars = (n: number) => String(Math.round(n));

  // The text the field SHOULD show for the currently-committed state — the one
  // place the seed rule and the refusal snap-back both read, so the displayed
  // value can never drift from the draft.
  const committedAumText = () =>
    sanitizedManualAum !== undefined
      ? displayDollars(sanitizedManualAum)
      : liveHoldingsSum > 0
        ? displayDollars(liveHoldingsSum)
        : "";

  // Seed the AUM input ONCE, then never again. Book
  // mode seeds from the live-holdings total — it is the allocator's real size,
  // and pre-filling it is what makes the field an OVERRIDE rather than a chore.
  // Blank mode seeds "" and NEVER "0": a zero is a claim (UI-SPEC), and a
  // pre-filled 0 would look like an answer to a question the user never
  // answered. A reopened draft carrying a manual value seeds that instead.
  useEffect(() => {
    if (aumTouchedRef.current) return;
    setAumInputText(committedAumText());
    // committedAumText is a render-local closure over exactly these two values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sanitizedManualAum, liveHoldingsSum]);

  // Commit the typed AUM on blur / Enter (never per keystroke — the :5456
  // blank-≠-zero recipe this mirrors). Three refusals, none of which write:
  //   • blank   — "no value entered", never 0 (the `raw.trim() !== ""` guard);
  //               a benign focus→blur of an empty field commits nothing.
  //   • invalid — non-finite / negative / >= $1e12 (isValidDollar). Mirrors
  //               handleWeightChange's fail-loud posture (console.warn + keep
  //               the previous value) rather than clamping to a number the
  //               allocator never typed.
  //   • zero    — an explicit 0 is refused for the same reason it reads as
  //               unset on the way in: a zero is a claim, not an absence.
  // Every refusal snaps the text back to the committed value, so the field can
  // never display a number the draft does not hold (the same displayed-vs-state
  // divergence the commitError banner exists to prevent for weights).
  function commitAumInput(raw: string) {
    // 151 red-team G1 — A REFUSAL IS NOT AN EDIT IN PROGRESS. `aumTouchedRef` is
    // armed by the input's onChange and answers "was there a keystroke behind
    // this blur?"; every arm that REFUSES the keystroke must therefore disarm
    // it, because the refusal snapped the text back to the committed value and
    // there is no longer an uncommitted edit for a later blur to commit. Leaving
    // it armed reopened WR-04 through a second door: type `0` → Enter (refused,
    // text snaps back to the derived "39963") → refocus and blur with NO
    // keystroke → the ref was still true, so the SNAPPED-BACK text committed as
    // `setManualAum(39963)`. That is the full WR-04 harm — the derived size
    // frozen (and QUANTIZED, 39963.1076231 → 39963), the "Overrides
    // live-holdings total" note for an override nobody made, and `manual_aum_usd`
    // newly on the commit body, moving the idempotency `request_hash` for a
    // caller T-151-21 deliberately left unchanged.
    if (raw.trim() === "") {
      aumTouchedRef.current = false;
      setAumInputText(committedAumText());
      return;
    }
    const parsed = Number(raw);
    if (!isValidDollar(parsed) || parsed <= 0) {
      console.warn("[ScenarioComposer] refused an invalid scenario AUM", {
        raw,
      });
      // Review round 2 F4 — SAY SO, for the same reason `commitDollarInput`'s
      // two refusal arms now route through `onRefuseEdit` → `setCommitError`: a
      // console.warn is invisible, and all the allocator sees is the field
      // snapping back to its previous figure with no explanation. This function
      // runs in the OUTER component, so it calls `setCommitError` directly
      // rather than through the `onRefuseEdit` prop the list rows use.
      //
      // Cause-accurate and range-naming, per the sibling arms: a zero is
      // refused for a DIFFERENT reason than a malformed number (a zero AUM is a
      // claim, not an absence — the same rule that makes a stored 0 read as
      // unset), so the two do not share one vague sentence.
      //
      // 151 red-team K1 — THE MESSAGE MAY NOT INSTRUCT WHAT THE CODE CANNOT DO.
      // The zero arm used to end "Clear the field instead to leave it unset.",
      // and that sentence is FALSE in exactly the state an allocator would
      // follow it from: book mode with a committed manual override they want to
      // remove. There is no `setManualAum(undefined)` caller anywhere in `src/`
      // — the blank arm above deliberately only snaps the text back, because it
      // is what makes "a benign focus→blur of an empty field commits nothing"
      // hold — so clearing a field showing `500000` and blurring re-displays
      // `500000` and the draft still holds the override. The copy now states
      // only what actually happened. (The missing capability itself — no UI
      // path to revert an override to the derived live-holdings size — is a
      // real gap, but closing it is a behaviour change on the AUM seam that has
      // already produced three regressions this session, so it is logged as a
      // follow-up rather than smuggled in behind a copy fix.)
      setCommitError(
        parsed === 0
          ? "Scenario AUM must be greater than $0 — a zero size cannot be allocated. The zero was not applied."
          : "Invalid scenario AUM — enter a positive amount under $1,000,000,000,000. The previous value was kept.",
      );
      // G1 — disarm (see the note at the top of this function): the snap-back
      // below restores the committed text, so a subsequent bare blur must not
      // write it.
      aumTouchedRef.current = false;
      setAumInputText(committedAumText());
      return;
    }
    // 151 review WR-04 — A BLUR IS NOT AN EDIT. In book mode the field is
    // SEEDED with the derived live-holdings sum, so tabbing through the form
    // without touching it used to write `manualAumUsd = liveHoldingsSum` and
    // silently convert a DERIVED size into a persisted manual OVERRIDE: the AUM
    // then froze (a later holdings sync moved the live sum while the scenario
    // stayed pinned), the "Overrides modelled equity $X" note appeared for
    // an override nobody made, and the drawer started sending `manual_aum_usd`
    // — changing the commit body bytes, and therefore the idempotency
    // `request_hash`, for a caller the design deliberately left unchanged
    // (T-151-21).
    //
    // Review [9] — ask whether a KEYSTROKE happened, not whether the number
    // came out the same. The previous guard compared `Math.round(parsed)`
    // against the ROUNDED displayed text, which cannot tell a bare blur apart
    // from a deliberate override that lands on the same integer: with
    // `liveHoldingsSum = 39963.1076231` the field shows "39963", so an
    // allocator who types 39963 precisely BECAUSE they want the scenario pinned
    // to a round number — so it stops moving when custody syncs — had the write
    // dropped. No `manualAumUsd`, no "Overrides modelled equity" note, no
    // `manual_aum_usd` in the commit body, and the field snapped back to the
    // same text they typed, so it looked like it had worked.
    //
    // `aumTouchedRef` is set by the input's onChange, so it answers the actual
    // WR-04 question ("is this a blur with no edit behind it?") exactly, with
    // no value comparison to alias over — and it holds on the manual-AUM side
    // too, where the old rounded comparison had the SAME hole in reverse: a
    // bottom-up resize stores an exact float (Σ of the row dollars), the field
    // shows `round()` of it, and a bare tab-through would have re-committed the
    // rounded integer and QUANTIZED the stored value. Both programmatic writers
    // (`setBottomUpAum`, the saved-scenario reopen) clear this ref precisely so
    // a derived figure they seeded can never be written back by a blur.
    if (!aumTouchedRef.current) {
      setAumInputText(committedAumText());
      return;
    }
    scenario.setManualAum(parsed);
    // Review round 2 F4 — clear on success, the `handleWeightChange` arm's own
    // discipline. The banner has no dismiss control, so a refusal message that
    // outlived the value it described would sit under a now-valid AUM until an
    // unrelated weight edit happened to clear it.
    setCommitError(null);
    // The typed value IS the committed value now, so let the mirror resume
    // tracking (a later holdings refresh should re-seed the field again).
    aumTouchedRef.current = false;
  }

  /**
   * 151 UAT — the BOTTOM-UP AUM writer handed to the constituent list.
   *
   * A bottom-up dollar edit resizes the portfolio from a DIFFERENT control than
   * the AUM field, so the field's seeded-once mirror must be released or it
   * keeps displaying the last number typed INTO it while the draft holds the
   * new one — the exact displayed-vs-draft divergence SP-C1 fixed on the reopen
   * seam, arriving through another door (and with the same consequence: a bare
   * blur would then write the stale figure back).
   *
   * Releasing the gate is right, not merely convenient: the gate exists to stop
   * a HOLDINGS REFRESH from re-snapping text the allocator is still typing. An
   * explicit resize by the allocator's own other gesture is not that — their
   * uncommitted AUM keystrokes are superseded by it.
   */
  function setBottomUpAum(value: number) {
    aumTouchedRef.current = false;
    // Like the AUM field: the size is set now, so "AUM is not set" must go. The caller writes the
    // weight after this, so a refusal of the weight still shows.
    setCommitError(null);
    scenario.setManualAum(value);
  }


  // -------------------------------------------------------------------------
  // Build delta summary for footer (top 3 above noise floor).
  // Direction-aware mapping per CONTEXT D-16. Plan 07 may extend this; v0
  // ships a simple Sharpe + Max DD + TWR projection.
  // -------------------------------------------------------------------------
  const deltaSummary = useMemo(() => {
    const items: Array<{
      label: string;
      value: string;
      tier: "positive" | "negative" | "muted";
    }> = [];
    const live = currentAllocation ?? NO_CURRENT_ALLOCATION;
    const sc = scenarioMetrics;
    // The Sharpe chip reads the one `sharpeDeltaState` above (the strip reads it too).
    function pushDelta(
      label: string,
      direction: "up-good" | "down-good",
      noise: number,
      printed: { dp: number; scale?: number; suffix?: string },
      liveVal: number | null,
      scVal: number | null,
    ) {
      if (liveVal == null || scVal == null) return;
      const d = scVal - liveVal;
      let tier: "positive" | "negative" | "muted" = "muted";
      if (Math.abs(d) >= noise) {
        const improved = direction === "up-good" ? d > 0 : d < 0;
        tier = improved ? "positive" : "negative";
      }
      // Sign convention matches KpiStrip.formatSignedDelta: ASCII '+' for a
      // positive figure, Unicode minus '−' (U+2212) for a negative one, and no
      // sign at all when the figure rounds to zero (170.6 D-02). Both call the
      // one implementation in display-sign with the same options.
      items.push({
        label,
        value: formatFixedSigned(d, { ...printed, plus: true, minus: "−" }),
        tier,
      });
    }
    pushDelta(
      "Sharpe",
      "up-good",
      0.01,
      { dp: 2 },
      live.sharpe,
      // Phase 213 decision (d), UI-SPEC 4.3: no Sharpe delta item while a leg's
      // probe is open (`pushDelta` skips a null operand).
      legsPending ? null : gatedValue(sc.sharpe, sharpeDeltaState),
    );
    pushDelta(
      "Max DD",
      "up-good",
      0.01,
      { dp: 1, scale: 100, suffix: "%" },
      live.max_drawdown,
      sc.max_drawdown,
    );
    pushDelta(
      "TWR",
      "up-good",
      0.01,
      { dp: 1, scale: 100, suffix: "%" },
      live.twr,
      sc.twr,
    );
    return items;
  }, [currentAllocation, scenarioMetrics, sharpeDeltaState, legsPending]);

  // The adds a commit records. A strategy that is switched off is not in the scenario.
  const committableAdds = scenario.draft.addedStrategies.filter(
    (a) => scenario.draft.toggleByScopeRef[a.id] !== false,
  );

  // -------------------------------------------------------------------------
  // Build commit diffs and route to the ScenarioCommitDrawer (Plan 07).
  // -------------------------------------------------------------------------
  function handleCommit() {
    // Read-only-tokens model: live holdings are FIXED context — they cannot be
    // toggled off or reweighted in the UI, so they never produce a
    // voluntary_remove or voluntary_modify decision. (Adding a strategy still
    // renormalizes holding weights for the blend, but that dilution is a
    // mechanical consequence of the add, not a holding decision the allocator
    // made.) The only committable decision is adding a strategy → voluntary_add.
    const diffs: ComposerProducedDiff[] = [];

    // Refuse the commit when scenarioAum<=0 with voluntary_adds present:
    // every add row would land with size_at_decision_usd:0, a decision
    // recorded with no magnitude. (167.1.1.2 P-01: the size is recorded only
    // in `audit_log.metadata` and nothing reads it after the commit, so this
    // is not guarding a downstream divide.) The setWeightOverride clamp + this
    // gate together guarantee a finite, non-negative product below.
    const hasVoluntaryAdds = committableAdds.length > 0;
    if (hasVoluntaryAdds && (!Number.isFinite(scenarioAum) || scenarioAum <= 0)) {
      // Phase 151 AUM-03 — name only affordances that EXIST on this screen. The
      // book clause is offered only when the segment genuinely renders, so the
      // refusal can never point at a control the allocator cannot see.
      setCommitError(
        canEnterBook ? AUM_REFUSAL_BOOK_REACHABLE : AUM_REFUSAL_NO_BOOK,
      );
      return;
    }

    for (const a of committableAdds) {
      // The share the row shows (`weightForRef`). The stored weight is another number: an add
      // stores it against the holdings rows, and a key can be out of the blend (293 D2).
      const weight =
        (isMixedPerKeyBook ? blendShareByRef[a.id] : undefined) ??
        scenario.draft.weightOverrides[a.id] ??
        0;
      // NEW-C18-05: per-row size gate — reject a voluntary_add whose computed
      // size is zero or non-finite. The existing scenarioAum>0 guard does not
      // stop a weight=0 add, which would still land with size:0 (a decision
      // recorded with no magnitude). Gate on the product to close that gap.
      const size = weight * scenarioAum;
      if (!Number.isFinite(size) || size <= 0) {
        setCommitError(
          `Can't record a scenario commit: strategy "${a.name}" has a zero allocation size. Set a non-zero weight before submitting.`,
        );
        return;
      }
      diffs.push({
        kind: "voluntary_add",
        strategy_id: a.id,
        size_at_decision_usd: size,
      });
    }

    // NEW-C18-13: guard empty diff set — nothing to commit.
    // F-01: replace the silent return with a user-facing error. A zero-diff
    // commit can happen legitimately (e.g. all weight changes within epsilon),
    // but if scenario.diffCount > 0 the footer reported pending changes that
    // handleCommit computed as empty — that specific case is a data-model
    // inconsistency worth surfacing to the user.
    if (diffs.length === 0) {
      setCommitError(
        "Nothing to commit — add a strategy to record a scenario change. (If a stale draft is stuck, use Reset to start from your current holdings.)",
      );
      return;
    }

    // Review-pass P2 fix — single-source the commit-drawer surface. When
    // `useInternalCommitDrawer === true` (default) the composer owns the
    // drawer and SUPPRESSES the legacy onCommitRequested callback so a
    // host that wires onCommitRequested to also open a modal cannot stack
    // two confirmation surfaces on top of each other. When `false`, the
    // host is signalling "I own the commit UI" — fire onCommitRequested
    // and skip opening the internal drawer.
    setCommitError(null);
    setCommitDiffs(diffs);
    // B11 / NEW-C18-10: freeze the draft's holdings fingerprint with the diffs.
    // scenario.draft is the working draft the diffs were derived from; its
    // init_holdings_fingerprint identifies the holdings shape those diffs
    // correspond to. Capturing it HERE (not at POST time) is load-bearing — a
    // holdings refresh during drawer-dwell must not retroactively make the
    // stale commit look current.
    // 151 review CR-01 — an EMPTY fingerprint is "this draft was NOT authored
    // against a holdings basis" (blank mode seeds `[]`, so
    // computeHoldingsFingerprint([]) === ""), never "this allocator holds
    // nothing". Sending "" made the RPC precondition compare the empty token
    // set against the allocator's REAL holdings and 409 every blank-mode
    // commit — the phase's headline flow (blank slate + a manual AUM + commit)
    // was a dead end for anyone with a live book. `null` is the explicit "no
    // basis to be stale against"; a book-authored draft still sends its real
    // fingerprint, so the anti-stale guarantee is untouched where it applies.
    setCommitFingerprint(
      scenario.draft.init_holdings_fingerprint === ""
        ? null
        : scenario.draft.init_holdings_fingerprint,
    );
    if (useInternalCommitDrawer) {
      setCommitDrawerOpen(true);
    } else {
      onCommitRequested?.(diffs);
    }
  }

  // -------------------------------------------------------------------------
  // Render — M3 empty-state branch first (after ALL hooks have run, so
  // React's hooks-order invariant holds when the user adds a strategy from
  // the empty state and the composer transitions to its main body).
  // -------------------------------------------------------------------------
  if (isEmptyState) {
    return (
      <div
        data-widget-id="scenario-composer"
        // 153.2 review WR-02 — NO px CAP. This body is the Scenario tab of
        // `/allocations`, an `isWide` dense-table surface, and the shell went
        // fluid on 2026-08-09. A 1440px cap here silently re-clamped it, so the
        // founder's dead-margin report survived on the very surface they filed
        // it against while DESIGN.md recorded `/allocations` as fixed.
        className="mx-auto py-12"
      >
        <div className="rounded-lg border border-border bg-surface p-12 text-center">
          <h2
            className="mb-2 text-2xl text-text-primary"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            Start a scenario
          </h2>
          <p className="mx-auto max-w-md text-sm text-text-secondary">
            {hasConnectedKeys
              ? "Your connected exchange accounts hold no open positions yet. Start from a blank slate and browse strategies to compose one."
              : "Connect a read-only exchange API key to project scenarios from your live allocation — or start from a blank slate and browse strategies to compose one."}
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link
              href="/profile?tab=exchanges"
              className="inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              {hasConnectedKeys ? "Manage exchanges →" : "Connect Exchange →"}
            </Link>
            <button
              type="button"
              onClick={() => setBrowseOpen(true)}
              className="inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-primary hover:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              Browse strategies
            </button>
          </div>
        </div>
        <StrategyBrowseDrawer
          isOpen={browseOpen}
          onClose={() => {
            setBrowseOpen(false);
            // Phase 116 / ADDALLOC-01 — notify the host so a header-initiated
            // Browse open returns focus to the "+ Strategy" trigger on close.
            onBrowseClosed?.();
          }}
          onAdd={(s) =>
            handleAddStrategy({
              id: s.id as AddedStrategy["id"],
              name: s.name,
              markets: s.markets,
              strategy_types: s.strategy_types,
              // Phase 152 SCEN-02 — TWIN SEAM A (empty-state mount). Its
              // byte-identical twin is the main-body <StrategyBrowseDrawer>
              // below; edit BOTH or an allocator who adds from the blank slate
              // silently loses the ownership bit. Straight pass-through: the
              // drawer forwards what GET /api/strategies/browse said, and
              // absent stays absent (never coerced to false or true).
              isOwn: s.isOwn,
            })
          }
          onAddOwn={() => {
            setBrowseOpen(false);
            setContributeOpen(true);
            // Phase 116 review WR-01 — modal-to-modal handoff (Browse → wizard),
            // NOT a close, so onBrowseClosed intentionally does not fire. Signal
            // the host so a header-initiated Browse open disarms its focus-return
            // flag instead of leaving it armed for a later in-composer close.
            onBrowseHandoff?.();
          }}
          allocatorMandate={allocatorMandate}
        />
        {/* Phase 110 CONTRIB-05 — reused overlay; onSuccess reopens Browse so
            the new private row (refetched on open) is selectable. */}
        <ContributionWizardOverlay
          isOpen={contributeOpen}
          onClose={() => setContributeOpen(false)}
          onSuccess={() => {
            setContributeOpen(false);
            setBrowseOpen(true);
          }}
        />
      </div>
    );
  }

  // Phase 167.1 AUMTRUST — WHERE the live-holdings total is on screen, computed
  // ONCE from the committed state (`sanitizedManualAum`, never the per-keystroke
  // `aumInputText`) and read by the AUM row below, so the untrusted-key marker
  // and the existing notes cannot disagree about it.
  //   • fieldShowsLive        — the field's number IS the live total: no
  //                             manual value (UI-SPEC state 3), or a manual
  //                             value exactly equal to it (state 6).
  //                             ⚠️ Review round 3 IN-03: "equal" is EXACT
  //                             float equality, kept deliberately (review
  //                             [9]). The live total is a float sum of
  //                             custody values, a typed value is usually a
  //                             whole number, so typing the rounded live
  //                             figure lands in State B (a true override
  //                             note), not here. State 6 is reached when the
  //                             summed values are whole or a resize matches
  //                             the sum exactly.
  //   • overrideNoteShowsLive — a manual value differs from a positive live
  //                             total, so only the override note quotes it.
  //   • fieldBlankHintShows   — no manual value and a live total <= 0: the
  //                             field is blank and the "Required to size and
  //                             commit." hint shows (state 4). With a marker
  //                             the hint names the live total itself, so the
  //                             clause has a number to qualify. ⚠️ Review
  //                             round 3 IN-02: this flag says the HINT
  //                             renders, in any mode, and NOT that the live
  //                             total is on screen. The hint names the live
  //                             total only when `showUntrustedMarker` is also
  //                             true (which requires book mode). It was named
  //                             `hintShowsLive` until 2026-09-24.
  // ⛔ D-18 REOPENED 2026-09-24 by the founder ("Reopen, show the marker"):
  // whenever the figure on screen includes untrusted dollars, the marker
  // shows. Until then state 6 (review IN-06) and state 4 (review WR-04) were
  // absent by D-18's "live > 0" and "the two differ" conditions. State 7 (a
  // manual value with a live total <= 0) stays absent: the field shows the
  // allocator's own number and nothing on screen contains the live total.
  // The marker renders iff one of those three holds AND at least one part has
  // a count — gated on the COUNT, never on the amount, because a derivative's
  // contribution can be <= 0 and still come from a key whose numbers are not
  // current (D-07). D-06 (b), 2026-09-24: the excluded part (D-20's `$Y`)
  // counts toward the gate too, so an exclusion is never silent. Review round
  // 3 WR-01, 2026-09-24: so does the excluded unknown-status part. Phase
  // 167.1.2 SC-4: so does the excluded trusted (no return history) part.
  const fieldShowsLive =
    liveHoldingsSum > 0 &&
    (sanitizedManualAum === undefined || sanitizedManualAum === liveHoldingsSum);
  const overrideNoteShowsLive =
    sanitizedManualAum !== undefined &&
    liveHoldingsSum > 0 &&
    sanitizedManualAum !== liveHoldingsSum;
  const fieldBlankHintShows =
    sanitizedManualAum === undefined && liveHoldingsSum <= 0;
  const showUntrustedMarker =
    entryMode === "book" &&
    (liveHoldingsSummary.untrusted.count > 0 ||
      liveHoldingsSummary.unknownStatus.count > 0 ||
      liveHoldingsSummary.excludedUntrusted.count > 0 ||
      liveHoldingsSummary.excludedUnknownStatus.count > 0 ||
      liveHoldingsSummary.excludedTrusted.count > 0 ||
      liveHoldingsSummary.excludedNotConnected.count > 0) &&
    (fieldShowsLive || overrideNoteShowsLive || fieldBlankHintShows);
  // Phase 167.1.1.2 D-06 (UI-SPEC P1) — how many derivatives the live-holdings
  // total LEFT OUT because the venue reported no unrealized P&L for them. It is
  // counted by `summarizeLiveHoldings` in the same pass as `total`, so the
  // sentence can never describe a different set of rows than the total skipped.
  // Book mode only: in blank mode `holdingsSummary` is not read, so the count
  // is 0 by construction (the guard just says so). Placement reuses the three
  // flags above, so it follows the COMMITTED `sanitizedManualAum` exactly as the
  // key-trust marker does, and state 7 (a manual value with a live total <= 0,
  // none of the three flags) shows nothing: no figure on screen holds the live
  // total there, so the sentence would qualify the allocator's own number.
  const pnlMissingCount =
    entryMode === "book" ? liveHoldingsSummary.pnlMissing : 0;
  // Phase 167.2.1.1.1.1 D-07 (UI-SPEC P2) — how many spot holdings the total
  // LEFT OUT because the book stores no usable price for them. Same pass as
  // the total and same placement as `pnlMissingCount` above: book mode only,
  // and the sentence follows the committed `sanitizedManualAum` through the
  // three flags, so state 7 shows nothing. The total does not move: a gap
  // row's equity was 0.
  const priceGapCount =
    entryMode === "book" ? liveHoldingsSummary.priceGap : 0;
  // Review WR-02 — the note that qualifies the field's value is its accessible
  // description, so a screen-reader user who tabs to SCENARIO AUM hears the
  // qualification with the number and not only in linear reading order.
  // Derived from the SAME flags that render the notes, so it can never point
  // at an element that is not on screen. Review round 3 IN-01: that is three
  // contributors since the D-18 reopen, not two: State A, the override note,
  // and State C's hint. No role or live region is
  // added (D-09); this supersedes UI-SPEC U-07's "no aria-describedby".
  // D-18 REOPENED: in state 4 the blank field's description is the hint that
  // now names the live total and its untrusted part (only when it does, so a
  // plain hint stays undescribed, as before).
  // Phase 167.1.1.2 D-06 (UI-SPEC U-07): State A also names the left-out
  // derivatives note, after the untrusted one when both render; State C's
  // hint names the live total when the marker shows OR the count is 1 or more,
  // so it is the field's description under the same widening.
  const aumInputDescribedBy =
    [
      showUntrustedMarker && fieldShowsLive
        ? "scenario-aum-untrusted-note"
        : null,
      pnlMissingCount > 0 && fieldShowsLive
        ? "scenario-aum-pnl-missing-note"
        : null,
      priceGapCount > 0 && fieldShowsLive
        ? "scenario-aum-price-gap-note"
        : null,
      overrideNoteShowsLive ? "scenario-aum-override-note" : null,
      (showUntrustedMarker || pnlMissingCount > 0 || priceGapCount > 0) &&
      fieldBlankHintShows
        ? "scenario-aum-required-note"
        : null,
    ]
      .filter((id): id is string => id !== null)
      .join(" ") || undefined;

  return (
    <div
      data-widget-id="scenario-composer"
      // 153.2 review WR-02 — NO px CAP; see the empty-state branch above. This
      // is the shell that holds the constituent and coverage tables, i.e. the
      // exact content the fluid decision exists for.
      className="mx-auto flex flex-col"
    >
      {/* IMPACT-01 — persistent PROJECTED honesty pill. Always rendered (NOT a
          tooltip/hover), plain text, NO role="alert". Neutral-outline token per
          UI-SPEC §4 — calm "label/metadata" signal, deliberately NOT bg-accent
          (= verified/action), NOT warning-amber (= transient error), NOT the
          filled <Badge> primitive. A projection is a hypothetical, not your
          live book — the badge says so unconditionally. */}
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-semibold text-text-primary"><Term k="scenario">Scenario</Term> draft</h2>
        <span
          data-testid="scenario-projected-badge"
          className="inline-flex items-center rounded-sm border border-text-muted px-2 py-0.5 text-fixed-10 uppercase tracking-wide font-semibold text-text-muted"
        >
          PROJECTED — hypothetical, not your live allocation
        </span>

        {/* UNIFY-01/02 — entry-mode segmented control (29-UI-SPEC §1). Two
            segments: "From my book" (seed from live holdings) / "Blank slate"
            (empty working composition). Active = border-accent text-accent (NO
            accent FILL — accent = action/verified; a mode toggle is neither;
            mirrors the drawer FilterPill recipe). Inactive = neutral. A
            radiogroup with arrow-key navigation + a visible accent focus ring.
            "From my book" is offered only when a live book exists (a no-book
            allocator gets Blank-slate-only — never a dead default). A
            dirty-draft switch routes through the reset confirmation
            (handleEntryModeSelect), never a silent wipe. */}
        <div
          role="radiogroup"
          aria-label="Composition entry mode"
          data-testid="scenario-entry-mode"
          className="inline-flex items-center gap-1 rounded-md border border-border p-0.5"
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            // ENGINE-03 — only arrow between segments when book entry is
            // actually available (live book AND per-key gate). Otherwise Blank
            // slate is the only option — nothing to arrow to, and an arrow must
            // never land focus in the (hidden, engineless) book mode.
            if (!canEnterBook) return;
            e.preventDefault();
            handleEntryModeSelect(entryMode === "book" ? "blank" : "book");
          }}
        >
          {canEnterBook && (
            <button
              type="button"
              role="radio"
              aria-checked={entryMode === "book"}
              tabIndex={entryMode === "book" ? 0 : -1}
              data-testid="scenario-entry-mode-book"
              onClick={() => handleEntryModeSelect("book")}
              className={`rounded-sm px-3 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                entryMode === "book"
                  ? "border border-accent text-accent"
                  : "border border-transparent text-text-secondary"
              }`}
            >
              From my allocation
            </button>
          )}
          <button
            type="button"
            role="radio"
            aria-checked={entryMode === "blank"}
            tabIndex={entryMode === "blank" || !canEnterBook ? 0 : -1}
            data-testid="scenario-entry-mode-blank"
            onClick={() => handleEntryModeSelect("blank")}
            className={`rounded-sm px-3 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
              entryMode === "blank"
                ? "border border-accent text-accent"
                : "border border-transparent text-text-secondary"
            }`}
          >
            Blank slate
          </button>
        </div>

        {/* Phase 23 / PERSIST-02 — Save / Update / Save-as-new toolbar. Lives
            in this same header row per UI-SPEC §Component Inventory 1. Inline
            name input (NOT a modal). The control set keys off loadedScenarioId:
            no scenario open → "Save scenario"; a saved scenario open → "Update
            scenario" + "Save as new scenario" (a readonly open omits the
            editable Update and offers only the fork). */}
        <div
          data-testid="scenario-save-toolbar"
          className="ml-auto flex flex-wrap items-center gap-2"
        >
          {loadedScenarioId === null ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={bookDraftWithoutCapital}
              onClick={() => {
                setNameError(null);
                setNameValue("");
                setNameInputOpen(true);
              }}
            >
              Save scenario
            </Button>
          ) : (
            <>
              {!loadedReadonly && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={savePending || bookDraftWithoutCapital}
                  onClick={() => {
                    void putUpdateScenario();
                  }}
                >
                  Update scenario
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={bookDraftWithoutCapital}
                onClick={() => {
                  setNameError(null);
                  setNameValue("");
                  setNameInputOpen(true);
                }}
              >
                Save as new scenario
              </Button>
            </>
          )}
        </div>
      </div>

      {nameInputOpen && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={nameValue}
            onChange={(e) => setNameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !savePending) handleNameSubmit();
            }}
            placeholder="Name this scenario"
            aria-label="Name this scenario"
            className="min-w-[220px] rounded-md border border-border px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/50"
          />
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={savePending}
            onClick={handleNameSubmit}
          >
            Save
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setNameInputOpen(false);
              setNameError(null);
            }}
          >
            Cancel
          </Button>
        </div>
      )}
      {nameError && (
        <p className="mt-1 text-xs text-negative">{nameError}</p>
      )}
      {openNotice && (
        <p
          data-testid="scenario-open-notice"
          className="mt-2 text-xs text-text-muted"
        >
          {openNotice}
        </p>
      )}
      {saveError && (
        <div
          role="alert"
          data-testid="scenario-save-error"
          className="mt-2 rounded-md border border-negative bg-[rgba(220,38,38,0.05)] p-3 text-sm text-negative"
        >
          {saveError}
        </div>
      )}

      <p className="mt-1 text-sm text-text-muted">
        Compose a draft scenario and project KPI / equity / drawdown impact vs
        your live baseline.
      </p>

      {/* Phase 151 AUM-01 — the ONE Scenario AUM field, present in BOTH entry
          modes (UI-SPEC §1). Blank mode starts empty; book mode pre-fills from
          the live-holdings total and stays editable as an override. Weights
          remain the single source of truth — editing this rescales the DOLLAR
          figures and changes no return, so `scenarioMetrics` is untouched.
          Reuses the composer's existing number-input recipe verbatim (no new
          visual primitive) and the `text-fixed-10` mono eyebrow the PROJECTED
          pill above already uses — deliberately the FIXED 10px token, not the
          fluid `text-micro` clamp, so this stays a four-size surface. */}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label
          htmlFor="scenario-aum"
          className="font-mono text-fixed-10 uppercase tracking-[0.18em] text-text-muted"
        >
          {/* 194 D-08: book mode shows a MEASURED figure, the modelled book (the
              keys carrying a return series, see the Models-N-of-M note below),
              so it names that quantity. Blank mode is a typed input and keeps
              its label. */}
          {entryMode === "book" ? "Modelled equity (USD)" : "SCENARIO AUM (USD)"}
        </label>
        <input
          id="scenario-aum"
          aria-describedby={aumInputDescribedBy}
          data-testid="scenario-aum-input"
          type="number"
          min="0"
          step="1"
          inputMode="numeric"
          value={aumInputText}
          onChange={(e) => {
            // Mark touched on the FIRST keystroke, not at commit time: a
            // holdings refresh mid-typing must not re-seed the field out from
            // under the allocator.
            aumTouchedRef.current = true;
            setAumInputText(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitAumInput((e.target as HTMLInputElement).value);
            }
          }}
          onBlur={(e) => {
            commitAumInput(e.target.value);
          }}
          className="w-32 rounded border border-border bg-surface px-2 py-1 text-right font-mono text-xs"
        />
        {/* Phase 167.1 AUMTRUST — State A: the field shows the live total, and
            part of that total comes from keys needing attention (a `revoked` or
            `sign_in_failed` sync, whose numbers are not current). A headline
            money figure may not change meaning silently, so the sentence sits
            right beside the number it qualifies. It DISCLOSES and never
            subtracts: the founder's decision (2026-09-22) is to keep the total
            and flag it, because excluding those holdings would make a password
            rotation read as an AUM loss (D-02 / D-03).

            Same muted steady-state voice as the sibling notes in this row: no
            role, no aria-live, no glyph, no sign colour. The remedy lives on
            the Holdings tab and the key card, not here (D-09). */}
        {showUntrustedMarker && fieldShowsLive && (
          <span
            id="scenario-aum-untrusted-note"
            data-testid="scenario-aum-untrusted-note"
            className="text-xs text-text-muted"
          >
            {capitalizeFirst(buildUntrustedAumClause(liveHoldingsSummary))}.
          </span>
        )}
        {/* Phase 167.1.1.2 D-06 (UI-SPEC P1) — State A: the field shows the live
            total, and some derivatives were LEFT OUT of it because the venue
            reported no P&L for them. The sentence comes from the ONE builder
            (`pnlMissingSentence`) the Open Positions footer also calls, and
            sits after the untrusted note when that renders, before the modelled
            note. Muted like its siblings: no role, no aria-live, no glyph, no
            link (nothing the allocator does makes a venue report P&L). A count
            of 0 renders nothing. */}
        {pnlMissingCount > 0 && fieldShowsLive && (
          <span
            id="scenario-aum-pnl-missing-note"
            data-testid="scenario-aum-pnl-missing-note"
            className="text-xs text-text-muted"
          >
            {pnlMissingSentence(pnlMissingCount)}
          </span>
        )}
        {/* Phase 167.2.1.1.1.1 D-07 (UI-SPEC P2) — State A twin of the sentence
            above: holdings the book stores no price for, left out of the live
            total. The wording comes from `priceGapSentence`. Sits after the
            derivative sentence when both render, before the modelled note.
            Muted like its siblings: no role, no aria-live, no glyph, no link
            (nothing the allocator does makes a venue quote a price). A count
            of 0 renders nothing. */}
        {priceGapCount > 0 && fieldShowsLive && (
          <span
            id="scenario-aum-price-gap-note"
            data-testid="scenario-aum-price-gap-note"
            className="text-xs text-text-muted"
          >
            {priceGapSentence(priceGapCount)}
          </span>
        )}
        {/* Phase 167.1 AUMTRUST — State C (D-18 REOPENED 2026-09-24, review
            WR-04): the field is blank because the live total is <= 0. Before
            the reopen the marker vanished here, so a non-positive total driven
            by keys needing attention read as an unexplained blank. With a
            marker, the hint names the live total and carries the clause on it,
            the State B construction; without one it is byte-identical to
            before. The nested span has no class, as in State B (D-09).

            Phase 167.1.1.2 D-06 (UI-SPEC P1 State C, U-07): the hint ALSO names
            the live total when at least one derivative was left out of it, with
            or without a marker, so a $0 total produced only by left-out
            derivatives is explained instead of reading as an unexplained blank.
            Without the marker the live-total sentence ends in a period; the
            left-out sentence (`pnlMissingSentence`) follows it. */}
        {fieldBlankHintShows && (
          <span
            id="scenario-aum-required-note"
            data-testid="scenario-aum-required-note"
            className="text-xs text-text-muted"
          >
            Required to size and commit.
            {(showUntrustedMarker || pnlMissingCount > 0 || priceGapCount > 0) && (
              <>
                {" "}The modelled equity is {formatUsd(liveHoldingsSum)}
                {showUntrustedMarker && (
                  <>
                    , which{" "}
                    <span data-testid="scenario-aum-untrusted-note">
                      {buildUntrustedAumClause(liveHoldingsSummary)}
                    </span>
                  </>
                )}
                .
              </>
            )}
            {pnlMissingCount > 0 && (
              <>
                {" "}
                <span data-testid="scenario-aum-pnl-missing-note">
                  {pnlMissingSentence(pnlMissingCount)}
                </span>
              </>
            )}
            {priceGapCount > 0 && (
              <>
                {" "}
                <span data-testid="scenario-aum-price-gap-note">
                  {priceGapSentence(priceGapCount)}
                </span>
              </>
            )}
          </span>
        )}
        {/* Phase 167.1 AUMTRUST — State B: a committed manual value differs from
            the live total, so the field shows the allocator's own number and
            only this note quotes the live total. A standalone "Includes …"
            beside the field would then read as qualifying the MANUAL value,
            which is false, so the disclosure follows the live total in here as
            a relative clause on it (D-18). State A above renders only when the
            field shows the live total, so one number never carries two markers
            (D-08). The nested span has no class: it inherits this note's muted
            voice (D-09). With no untrusted holding the text is byte-identical
            to before: `Overrides modelled equity $X.`

            Phase 167.1.1.2 D-06 (UI-SPEC P1 State B): when derivatives were
            left out of the live total, `pnlMissingSentence` follows the closing
            period, so "left out" reads as being about the total this note
            quotes and never about the allocator's typed number. */}
        {overrideNoteShowsLive && (
          <span
            id="scenario-aum-override-note"
            data-testid="scenario-aum-override-note"
            className="text-xs text-text-muted"
          >
            Overrides modelled equity {formatUsd(liveHoldingsSum)}
            {showUntrustedMarker && (
              <>
                , which{" "}
                <span data-testid="scenario-aum-untrusted-note">
                  {buildUntrustedAumClause(liveHoldingsSummary)}
                </span>
              </>
            )}
            .
            {pnlMissingCount > 0 && (
              <>
                {" "}
                <span data-testid="scenario-aum-pnl-missing-note">
                  {pnlMissingSentence(pnlMissingCount)}
                </span>
              </>
            )}
            {priceGapCount > 0 && (
              <>
                {" "}
                <span data-testid="scenario-aum-price-gap-note">
                  {priceGapSentence(priceGapCount)}
                </span>
              </>
            )}
          </span>
        )}
        {/* Review round 2 F2 — the DISCLOSURE that pays for the narrowing above.
            The book-mode AUM now describes the MODELLED book (the keys carrying
            a return series), not custody's whole-book total, and a headline
            money figure may not change meaning silently. Rendered next to the
            field it qualifies, because that is the number it is about.

            NOT a second copy of `scenario-partial-book-note`: that one sits
            above the constituent list and explains MISSING ROWS ("N of M keys
            not yet contributing"); this one explains the MONEY BASIS ("models N
            of M"). Same two integers, same muted voice, two different questions
            — and neither is stated twice. Book mode only: in blank mode the AUM
            is whatever the allocator typed and has no key basis to disclose. */}
        {entryMode === "book" && notYetContributing > 0 && (
          <span
            data-testid="scenario-aum-modelled-note"
            className="text-xs text-text-muted"
          >
            Models {allocatorEligibleCount - notYetContributing} of{" "}
            {allocatorEligibleCount} keys — the ones with a return series and capital in your allocation.
          </span>
        )}
      </div>

      {/* IMPACT-01 — coverage caveat. Names the live overlapping-day count
          (scenarioMetrics.n) AND the shortest-history strategy via the
          unit-tested shortestHistoryName helper — no invented numbers, no
          re-implemented helper. Reuses the leverage-caveat typography. The
          "Shortest history" half is omitted when the engine set is empty
          (helper → null), so the caveat never names a phantom strategy. */}
      <p
        data-testid="scenario-coverage-caveat"
        className="mt-2 text-fixed-11 text-text-muted"
      >
        {methodologyLine(scenarioMetrics.n)}
        {coverageShortestName !== null
          ? ` Shortest history: ${coverageShortestName}.`
          : ""}
      </p>

      {scenario.fingerprintMismatch && (
        <div
          id="scenario-fingerprint-mismatch-banner"
          role="alert"
          className="mt-4 rounded-md border border-warning bg-[rgba(217,119,6,0.08)] p-3 text-sm text-text-primary"
        >
          <div className="font-medium">
            Your live holdings have changed since you last edited the scenario.
          </div>
          <div className="mt-1 text-xs text-text-secondary">
            Reset and start from current holdings, or keep your draft for now.
          </div>
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              onClick={() => {
                handleReset();
              }}
              className="rounded-md border border-border px-3 py-1 text-xs text-text-secondary hover:border-negative hover:text-negative"
            >
              Reset and start over
            </button>
            <button
              type="button"
              autoFocus
              onClick={scenario.dismissFingerprintMismatchBanner}
              className="rounded-md border border-border px-3 py-1 text-xs"
            >
              Keep my draft
            </button>
          </div>
        </div>
      )}

      {/* CONSTIT-01 — the separate "Data sources" section is DELETED. Per-key
          exchange sources now render as uniform constituent rows inside the ONE
          unified CompositionList (below), interleaved with added strategies —
          one row anatomy, one include/exclude channel, one provenance badge per
          row. The former per-key toggle rows moved verbatim (same handlers, same
          accessible names) into that list. Only the book-level honest states
          re-home here: the per-key-history-missing fallback (below) and the
          all-constituents-excluded empty card (further down). */}
      {(bookDraftWithoutCapital || (capitalIsWhatIsMissing && !isOwnBookRebuilding)) && (
        <p data-testid="scenario-capital-unknown" className="mt-4 text-sm text-text-secondary">
          {bookDraftWithoutCapital
            ? "This scenario is built on your allocation, and the capital in your accounts is not known yet. Its figures return, and it can be saved again, once it is. Reset starts a blank one."
            : "None of your accounts with returns has a known capital in your allocation yet, so a scenario cannot start from it."}
        </p>
      )}
      {showDataSourcesFallback && (
        <div className="mt-4" data-testid="scenario-constituent-fallback">
          <InfoBanner>
            <span className="font-semibold text-text-primary">
              Per-source modeling needs per-key history.
            </span>{" "}
            <DegradeLine
              id="scenario.per-source-fallback"
              segments={degradeSegments("scenario.per-source-fallback", {
                labels: perSourceFallbackLabels,
              })}
            />
          </InfoBanner>
        </div>
      )}

      {/* Phase 57 Plan 03 Task 3 (WINDOW-06) — empty-intersection guided fix.
          When the selected set shares NO common window, this inline warning
          banner sits ABOVE the window control (not a modal), names the
          outlier(s) via outlierIdsFor, and offers a one-click "Deselect {name}"
          that restores a valid intersection. It does NOT block the rest of the
          composer — a guided fix, not a hard stop. DESIGN.md warning tokens
          (AA-verified); role=status + aria-live=polite per DESIGN-05
          (role=status on non-blocking state changes; role=alert is reserved for
          blocking errors) — this banner is an explicitly non-blocking guided
          fix, so it is announced politely, not assertively. */}
      {emptyIntersectionOutliers.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          data-testid="scenario-empty-intersection-banner"
          data-degrade-id="scenario.empty-intersection"
          className="mt-6 rounded-md border border-warning-border bg-warning-bg px-4 py-3"
        >
          <p className="text-fixed-13 font-medium text-warning">
            No common period across the selected strategies
          </p>
          <p className="mt-1 text-fixed-11 text-text-secondary">
            {emptyIntersectionOutliers.length === 1
              ? `${emptyIntersectionOutliers[0].name} does not overlap the rest — deselect it to restore a common coverage window.`
              : "Some selected strategies do not overlap — deselect an outlier to restore a common coverage window."}
            {" The figures below cover all history and count a strategy as 0% after its record ends or while its returns are missing."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {emptyIntersectionOutliers.map((outlier) => (
              <button
                key={outlier.id}
                type="button"
                onClick={() => deselectOutlier(outlier)}
                aria-label={`Deselect ${outlier.name}${outlier.isAdded ? "" : " (live holding)"}`}
                className="rounded-md border border-warning-border bg-surface px-3 py-1.5 text-fixed-13 font-medium text-warning transition-colors duration-150 ease-out hover:border-warning focus:outline-none focus-visible:ring-2 focus-visible:ring-warning/50 motion-reduce:transition-none"
              >
                Deselect {outlier.name}
                {outlier.isAdded ? "" : " (holding)"}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* v1.5 PERSIST-01 — the pre-coverage-window provenance note. Shown ONLY
          right after reopening a pre-v1.5 (v2, windowless) saved draft that the
          codec upgraded on read and whose window defaulted to the intersection
          (showProvenanceNote). SAME placement slot as the POLISH-03 note, above
          the blend header / window control. Dismissal is EPHEMERAL per-open
          (component-local useState); the key combines loadedScenarioId with the
          per-open nonce (review WR-02) so EVERY completed open — including
          reopening the SAME old draft after a dismissal — remounts a fresh,
          un-dismissed note (Phase-59 Pitfall 3). Gated on
          activeWindowIsCommonPeriod (review WR-03 + ship-review RT-2): the
          note's locked copy claims "showing the common period", so it renders
          ONLY while the ACTIVE window IS the common period — the same equality
          the DefaultChangeNote honest-gate uses. This covers BOTH honesty
          holes: a reopened set with NO common period (WR-03 — there is no
          default window, the engine runs the UNION path, the Phase-57
          empty-intersection banner guides the user) AND any window move AFTER
          the note showed (RT-2 — Show full range / Full-range preset / custom
          picker / Include all leave the common period; the stale banner would
          lie over the new window). "Show full range" reuses the existing
          Full-range preset and also self-dismisses inside ProvenanceNote. */}
      {/* v1.6 MEMBER-04 — ineligible persisted-member disclosure. A DISTINCT
          ephemeral note (reusing the parameterized ProvenanceNote shell) shown
          when a reopened v4 draft carries a member id no longer eligible; that
          member drops at compute and the recompute over the remainder proceeds
          WITH this note visible (MEMBER-04 forbids the silence, not the
          recompute). Keyed on the same loadedScenarioId-nonce as the window note
          so it re-shows per affected draft (component-local dismissal remounts
          fresh). Independent of windowBounds — a dropped data source is
          orthogonal to coverage windows. Takes PRIORITY over / suppresses the
          window + default notes (below, gated on !showMembershipNote) so the two
          note families never stack. NO action prop (a dropped source has no
          "full range" to restore). */}
      {showMembershipNote && (
        <ProvenanceNote
          key={`membership-${loadedScenarioId ?? "note"}-${provenanceOpenNonce}`}
          testId="scenario-membership-note"
          message="A data source saved with this scenario is no longer available — showing the remaining sources."
        />
      )}

      {windowBounds &&
        showProvenanceNote &&
        activeWindowIsCommonPeriod &&
        !showMembershipNote && (
          <ProvenanceNote
            key={`${loadedScenarioId ?? "provenance"}-${provenanceOpenNonce}`}
            onShowFullRange={() => fullRangeWindow && applyWindow(fullRangeWindow)}
          />
        )}

      {/* Phase 58 (POLISH-03) — the one-time union→intersection default-change
          note. Placed ABOVE the blend header / window control (58-UI-SPEC
          placement). Self-gates: it renders only while the ACTIVE window is the
          common period AND that period truly truncates the union (the honest
          showingCommonPeriodTruncated gate — never over a custom window) AND
          the user has not dismissed it; SSR-safe (no flash). Suppressed while
          the ProvenanceNote is up (pre-landing review I4): on first reopen of
          an upgraded-v2 draft both notes would otherwise stack with duplicate
          "common period" messaging. "Show full range" reuses the existing
          Full-range preset via applyWindow(fullRangeWindow) — no new logic. */}
      {windowBounds && !showProvenanceNote && !showMembershipNote && (
        <DefaultChangeNote
          memberCount={scenarioMetrics.member_count ?? 0}
          intersectionTruncatesUnion={showingCommonPeriodTruncated}
          onShowFullRange={() => fullRangeWindow && applyWindow(fullRangeWindow)}
        />
      )}

      {/* Phase 170 / SC1-LAYERS (C1-A1 + C1-A2, 2026-09-28) — one square
          Blend-window data panel. Row 1 header, row 2 window control, row 3
          timeline, row 4 the scenario KPI strip. Rows 1–3 still mount only
          when windowBounds is set; with no bounds the panel is row 4 alone
          and that row has no leading hairline. The eyebrow is the same
          non-comparative label in every state (frozen 170.1 COPY item (b)). */}
      <div
        className="mt-6 border border-border bg-surface"
        data-testid="scenario-blend-window"
      >
      {/* Phase 58 (COVERAGE-03) — the honest blend header is the PRIMARY visual
          anchor of this surface (58-UI-SPEC §Interaction): it states the engine's
          member_count · effective window ABOVE the coverage-window control, so
          the allocator reads the honest N/window before steering membership.
          Reads scenarioMetrics.member_count / effective_* + fullRangeWindow ONLY
          — never re-derives the blend (the coverageEligible↔member_ids dev
          cross-check reconciles the same axis). Mounts alongside the window
          control (a selected set to describe). */}
      {windowBounds && (
        <div className="px-4 py-3">
          <BlendHeader
            metrics={scenarioMetrics}
            unionSpan={fullRangeWindow}
            leftOutCount={leftOutCount}
            emptyMemberCount={
              scenarioMetrics.member_ids?.filter((id) => !selectedSpanById.get(id)).length
            }
          />
        </div>
      )}

      {/* Phase 57 (WINDOW-01/04/05) — coverage-window control. The ANALYTICAL
          blend window is set HERE, above the KPIs, so the allocator steers
          membership before reading the blend (mirrors how the rolling-window
          control sits above its graph). Only mounts when the selected set has a
          span to window (windowBounds !== null). A distinct axis from the
          rolling-metrics window / factsheet brush-zoom / startDates (POLISH-01).
          Phase 170 C1-A1 — its own rounded box is gone; it is a hairline row
          of the Blend-window panel. ref / tabIndex / testid stay (RT-5). */}
      {windowBounds && (
        <div
          // RT-5 — the Include-click focus target (see pendingWindowFocusRef).
          ref={coverageWindowControlRef}
          tabIndex={-1}
          className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3"
          data-testid="scenario-coverage-window"
        >
          <span className="text-fixed-11 font-medium uppercase tracking-wide text-text-muted">
            Coverage window
          </span>
          <span
            className="font-mono text-fixed-13 text-text-primary"
            data-testid="scenario-coverage-window-value"
          >
            {coverageWindow
              ? `${formatDay(coverageWindow.start)} – ${formatDay(coverageWindow.end)}`
              : "All history"}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {/* WINDOW-04 — "Common period (all in)" snaps to the intersection so
                every selected strategy is a member. Disabled (aria-disabled +
                explainer) when the selected set shares no common window
                (defaultWindowFor === null); the WINDOW-06 guided-fix banner is
                Plan 03. Secondary button per DESIGN.md (transparent + border). */}
            <button
              type="button"
              onClick={() =>
                commonPeriodWindow && applyWindow(commonPeriodWindow)
              }
              disabled={!commonPeriodWindow}
              aria-disabled={!commonPeriodWindow}
              title={
                commonPeriodWindow
                  ? undefined
                  : "The selected strategies share no common period — widen the set or use Full range."
              }
              className="rounded-md border border-border px-3 py-1.5 text-fixed-13 font-medium text-text-primary transition-colors duration-150 ease-out hover:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border motion-reduce:transition-none"
            >
              Common period (all in)
            </button>
            {/* WINDOW-05 — "Full range (some drop out)" widens to the union;
                non-covering strategies auto-drop via the engine's coverage gate.
                A union always exists for a non-empty set, so this stays enabled
                even when the intersection is empty.

                Ship-review RT-3 (accepted): applying Full range persists
                TODAY's union VERBATIM via applyWindow — a {start,end} SNAPSHOT,
                not a "full range" mode. New data tomorrow extends spans past
                the frozen end, so on reopen/share/compare the saved window is
                NARROWER than the new union and later data is excluded —
                disclosed by BlendHeader's "window truncated from full range"
                suffix. Deliberate: the window is an explicit compute input
                everywhere (locked v1.5 design); a window-MODE variant was
                considered and rejected at ship review (schema ripple). */}
            <button
              type="button"
              onClick={() => fullRangeWindow && applyWindow(fullRangeWindow)}
              disabled={!fullRangeWindow}
              aria-disabled={!fullRangeWindow}
              className="rounded-md border border-border px-3 py-1.5 text-fixed-13 font-medium text-text-primary transition-colors duration-150 ease-out hover:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border motion-reduce:transition-none"
            >
              Full range (some drop out)
            </button>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              aria-label="Set coverage window"
              className="rounded-md border border-border px-3 py-1.5 text-fixed-13 font-medium text-text-primary transition-colors duration-150 ease-out hover:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 motion-reduce:transition-none"
            >
              Set window
            </button>
          </div>
          {pickerOpen && (
            <CustomRangePicker
              isOpen={pickerOpen}
              onClose={() => setPickerOpen(false)}
              onApply={(range) => {
                applyWindow(range);
                setPickerOpen(false);
              }}
              min={windowBounds.min}
              max={windowBounds.max}
              initialRange={coverageWindow}
            />
          )}
        </div>
      )}

      {/* Phase 58 (COVERAGE-01) — the collapsed-by-default coverage timeline
          (tertiary disclosure, 58-UI-SPEC §Interaction): within/after the window
          control so the allocator can reveal "why did X drop / how much history
          keeps it?" on demand. Rows carry the in-blend/auto-excluded flag from
          the SAME `coverageEligible` axis (never re-derived); the bars agree with
          the row chips by construction. Only mounts when there is a windowed set
          to plot. */}
      {windowBounds && (
        <div className="border-t border-border px-4 py-3">
          <CoverageTimeline
            rows={timelineRows}
            unionWindow={fullRangeWindow}
            activeWindow={coverageWindow}
          />
        </div>
      )}

      {/* Row 4 — the hairline is absent when rows 1–3 did not render. */}
      <div className={windowBounds ? "border-t border-border" : undefined}>
        <p className="text-micro font-mono uppercase tracking-[0.18em] text-text-muted px-4 pt-3">
          <Term k="scenario">Scenario</Term> blend
        </p>
        <KpiStrip
          mode="scenario"
          variant="panel"
          scenarioMetrics={gatedBlendMetrics}
          liveMetrics={gatedLiveMetrics}
          sharpeDeltaHeld={legsPending}
          metrics={liveMetricsForStrip}
          analytics={{}}
          snapshotCount={snapshotCount}
          allKeysStale={allKeysStale}
          blankSlate={isBlankSlate && !bookDraftWithoutCapital}
        />
        {/* Phase 213 decision (d), UI-SPEC 4.3: the caption's verdict reads
            `blendRecord`, built at `blendBasis`, so while any leg's probe is open its
            text is basis-dependent. Silent until the last leg settles. */}
        {currentAllocation !== null && scenarioMetrics.n > 0 && unreadMoneyKeys > 0 && (
          <p data-testid="scenario-comparison-gap-note" className="px-4 pb-3 text-xs text-text-muted">
            Compared without {unreadMoneyKeys === 1 ? "1 key" : `${unreadMoneyKeys} keys`} of your current
            allocation that {unreadMoneyKeys === 1 ? "has" : "have"} no returns yet.
          </p>
        )}
        {noComparisonReason !== null && (
          <p data-testid="scenario-no-comparison-note" className="px-4 pb-3 text-xs text-text-muted">
            No comparison with your current allocation: {noComparisonReason}.
          </p>
        )}
        {blendGateNote !== null && !legsPending && (
          <p
            data-testid="scenario-figure-gate-note"
            className="px-4 pb-3 text-xs text-text-muted"
          >
            {blendGateNote}
          </p>
        )}
      </div>
      </div>

      {/* CONSTIT-01 (Pitfall 5) — all-constituents-excluded honest empty,
          re-homed from the deleted Data-Sources section onto the unified
          constituent model. When every per-key source is toggled off (and no
          live added leg) the engine returns null KPIs + an empty curve (KpiStrip
          above falls to its degenerate "—" convention, never a stale number),
          and the projection region renders this honest-absence card. Re-including
          any source instantly restores the live projection. Neutral/calm, no
          role="alert", no red (honesty-color rule, UI-SPEC §4). */}
      {allDataSourcesExcluded && (
        <div className="mt-4" data-testid="scenario-constituent-empty">
          <EmptyStateCard
            heading="Select at least one source"
            body="Every source is excluded — there's nothing to project. Re-include a source to see the curve and metrics."
          />
        </div>
      )}

      {leverageApplied && (
        <p
          data-testid="scenario-leverage-caveat"
          className="mt-2 text-fixed-11 text-text-muted"
        >
          Leverage modeled as daily-return scaling; excludes borrow / funding
          cost. The correlation matrix is leverage-invariant; risk-adjusted
          ratios (Sharpe, Sortino) shift when you lever individual legs, since
          per-leg leverage re-tilts the blend. This is a modeled what-if overlay;
          it is saved with the scenario but is not part of the committed mandate.
        </p>
      )}

      {/* Phase 38-03 (PARITY-01): the scenario equity + drawdown now render
          through the REAL factsheet TimeSeriesChart + MasterBrush under ONE
          provider (ScenarioFactsheetChart) — "the scenario should look exactly
          the same and use the same factsheet assets." The two panels share ONE
          brush-zoom window (Q4); the SegmentedControl drives it (Q3). The mount
          is persist=false so a scenario pan never rewrites the dashboard URL or
          writes a factsheet-v2: localStorage blob. The Overview EquityChartWidget
          stays on the legacy render (scope boundary). */}
      {/* GUARD-01 / P40-W2 (43-01) — mount-seam padding compensated on the
          COMPOSER side only. The mounted factsheet <article> carries its own
          responsive top padding (`py-6 sm:py-10 lg:py-12`, FactsheetView.tsx:192);
          the previous `mt-6` on this wrapper stacked ON TOP of that, double-padding
          the seam. Drop the wrapper margin to 0 so the article's own top padding is
          the SINGLE seam gap. The factsheet article class is NOT touched
          (byte-identity preserved). */}
      <div className="relative mt-0">
        {/* BENCH-01 — the BTC overlay rides the synth payload's `benchmark`
            (the close-level form via `btcWealth`, D-66). `btcWealth` is undefined
            when the toggle is off or the benchmark is unavailable, which hides
            the overlay. */}
        {/* COPY-01 (Phase 282): a Scenario with no strategy has no projected curve, so
            the factsheet (which would print "0 observations" and a generic
            thesis) is not mounted. The slot reads the same isBlankSlate the blend
            tiles read. Adding the first strategy mounts the chart on the next
            render. */}
        {bookDraftWithoutCapital ? null : isBlankSlate ? (
          <EmptyStateCard heading={BLANK_FACTSHEET_HEADING} body={BLANK_FACTSHEET_BODY} />
        ) : (
          <ScenarioFactsheetChart
            equityDailyPoints={baselineEquityDailyPoints}
            scenarioSeries={scenarioWealthSeries}
            benchmark={btcWealth}
            portfolioDaily={scenarioMetrics.portfolio_daily_returns ?? []}
            // BLEND-01 — the factsheet-preview KPIs ride the same derived blend
            // basis (√365 if any selected leg is crypto, else 252).
            periodsPerYear={blendBasis}
            recordPeriodsPerYear={recordBasis}
            foldsWeekends={foldsWeekends}
            // Phase 213 decision (d): while a leg's asset-class probe is open the basis
            // is interim, so the preview's annualized-risk slots are held silently
            // (a dash, no basis caption) and render once on the final basis.
            basisPending={legsPending}
            // PEER-01: the live peer rank (or null below the sample floor / min-N)
            // flows onto the synth csv payload's scenarioPeer carve-out.
            scenarioPeer={scenarioPeer ?? undefined}
            // PEER-04: per-constituent mandate chips (strategy_types / markets /
            // leverage); undefined when the blend has no constituents.
            scenarioMandate={scenarioMandate}
            // PEER-05: blend-vs-live-book sample/252 delta; undefined (silently
            // absent) when there is no live book series.
            scenarioOwnBookDelta={scenarioOwnBookDelta}
          />
        )}
        {/* Phase 167.1.2 / D-02: the own-book comparison is withheld while the
            equity history is rebuilt; say so rather than leave a silent gap.
            Not in blank mode, where there is no own book to compare with.
            Phase 167.1.2 / D-15 (supersedes IN-01): the Overview and the
            Scenario gate on the same state. The earlier extra condition on the
            history's size or source is removed, so in book mode a book with no
            snapshot yet reads here as it does on the Overview's rebuilding
            panel. Review C3 SFH-C3-04: that parity holds only in book mode. In
            blank mode, chosen or forced (no live book, or no allocator key
            with a per-key series yet, so `bookEntryGateSatisfied` is false),
            no own-book line is drawn and there is no comparison to disclose.
            That is D-15's blank-mode exception, and the Overview may still
            show its rebuilding panel for the same book. 293 (D2): except when
            the rebuild itself is why "From my allocation" is not offered.
            Review C3 SFH-C3-01, Phase 199 plan 15 (D-04): the sentence is the
            registry line the Overview's missing-data message prints for the
            same reason (`OwnBookRebuildingLine`), not a string of this file's. */}
        {isOwnBookRebuilding && (!isBlankMode || bookCapitalUnknown) && (
          <p
            data-testid="scenario-ownbook-rebuilding"
            className="mt-2 text-fixed-11 text-text-muted"
          >
            <OwnBookRebuildingLine reason={equityHistoryRebuildReason} />
          </p>
        )}
        {/* Overlay toggle — verbatim "BTC Benchmark" copy + a muted line
            swatch via the `--color-chart-benchmark` token (UI-SPEC §Copywriting
            / §Color). Disabled when the
            benchmark series is unavailable so the control can't promise an
            overlay there is no data for. Composer-owned chrome — NOT pushed
            into the factsheet engine. Not rendered on a blank slate (COPY-01,
            UI-SPEC): there is no curve to overlay. */}
        {!isBlankSlate && (
          <label className="mt-2 flex items-center gap-1.5 text-xs text-text-muted">
            <input
              type="checkbox"
              checked={showBenchmark}
              disabled={!btcAvailable}
              onChange={(e) => setShowBenchmark(e.target.checked)}
            />
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-4"
              style={{ backgroundColor: "var(--color-chart-benchmark)" }}
            />
            BTC Benchmark
          </label>
        )}
        {/* NEW-C18-14: the factsheet-backed chart renders the projected SHAPE
            from the normalized scenario wealth (no live capital scaling). When
            scenarioAum=0 there is no real book behind the curve, so disclose
            that it is illustrative — allocators must not mistake the shape for
            one backed by real capital. A blank slate draws no curve at all
            (COPY-01 empty card above), so there is nothing to disclose. */}
        {!isBlankSlate && scenarioAum <= 0 && (
          <div
            aria-live="polite"
            className="mt-2 text-center text-fixed-11 text-text-muted"
          >
            {bookCapitalUnknown
              ? "Illustrative shape only — this scenario has no size"
              : "Illustrative shape only — no live capital connected"}
          </div>
        )}
      </div>

      {/* BENCH-01 — "vs BTC" active-return section. Reads the active scenario's
          full daily portfolio returns (`scenarioMetrics.portfolio_daily_returns`
          — OPTIONAL, so `?? []`) + the fetched BTC closes, pairs them through
          the one pairing function (Phase 169.4 D-68), and renders
          TE/IR/alpha/beta over the paired window OR the honest "unavailable"
          empty state (below the 30-day floor, no overlap, or a failed fetch via
          `btc` null). */}
      <Card className="mt-6">
        <ScenarioBenchmarkSection
          portfolioDaily={scenarioMetrics.portfolio_daily_returns ?? []}
          btc={btc}
          tinyBaseDays={blendTinyBaseDays}
          // BLEND-01 — TE/IR/alpha ride the same derived blend basis
          // (√periodsPerYear); the correlation/beta terms are basis-invariant.
          periodsPerYear={blendBasis}
          recordPeriodsPerYear={recordBasis}
          foldsWeekends={foldsWeekends}
          // Phase 213 decision (d): while a leg's asset-class probe is open the
          // basis is interim, so TE/IR/alpha print the dash and no basis text
          // is shown (beta and the empty-state causes are unaffected).
          basisPending={legsPending}
        />
      </Card>

      {/* STRESS-01 / STRESS-02 (Plan 26-02) — the "Stress & VaR" section on the
          own-book scenario surface. A sibling of the benchmark section above:
          props-only over the same already-leveraged portfolio_daily_returns + the
          fetched BTC factor closes, it lets the allocator pick a BTC shock preset
          and read the β-propagated projected impact + historical VaR(95%)/CVaR with
          a mandatory inline disclosure, OR the honest empty state (degenerate
          scenario / BTC unavailable / below the Phase-22 sample floor). Own-book
          composer ONLY — stress/VaR over an arbitrary example universe is
          deferred. Every prop is already in scope; no new state/fetch/memo. */}
      <Card className="mt-6">
        <StressVarSection
          portfolioDaily={scenarioMetrics.portfolio_daily_returns ?? []}
          btc={btc}
          tinyBaseDays={blendTinyBaseDays}
          foldsWeekends={foldsWeekends}
          n={scenarioMetrics.n}
          strategyCount={engineSet.strategies.length}
        />
      </Card>

      {/* SIM-01 (Plan 27-02) — the "Forward uncertainty" Monte-Carlo section on
          the own-book scenario surface. A sibling of the Stress & VaR section
          above: it block-bootstraps the same already-leveraged
          portfolio_daily_returns OFF THE MAIN THREAD (a Web Worker) into forward
          confidence bands with a mandatory method/paths/N disclosure, OR the
          honest empty/computing/error state (degenerate scenario / below the
          Phase-22 sample floor / worker failure). Own-book composer ONLY —
          forward bands over an arbitrary example universe are deferred. Every prop is
          already in scope; the section owns the worker lifecycle internally. */}
      <Card className="mt-6">
        <MonteCarloSection
          portfolioDaily={scenarioMetrics.portfolio_daily_returns ?? []}
          n={scenarioMetrics.n}
          strategyCount={engineSet.strategies.length}
        />
      </Card>

      {/* OPT-01 / OPT-02 (Plan 28-02) — the "Suggested weights" optimizer on the
          own-book scenario surface. Allocates long-only across the ACTIVE
          strategies (the same set the projection blends) via the Python
          analytics-service (min-vol default / max-Sharpe gated, Ledoit-Wolf
          shrinkage). Suggested weights write to the editable DRAFT only on an
          explicit Apply (via scenario.setWeightOverride) — never auto-committed.
          Own-book composer ONLY; the example-universe Sandbox optimizer is
          deferred. */}
      <Card className="mt-6">
        <WeightOptimizerSection
          strategies={engineSet.strategies
            .filter((s) => engineSet.state.selected[s.id])
            .map((s) => ({
              id: s.id,
              name: s.name,
              dailyReturns: s.daily_returns,
              asset_class: s.asset_class,
              weekend_market: s.weekend_market,
            }))}
          onApply={(weights) => {
            // WR-01 (Phase 63 review) — renormalize the applied vector over the
            // ENGINE universe, NOT the draft's `holding:` toggle basis. In
            // book+gate mode the engine units are the per-key api_key ids + added
            // ids; `applyWeightOverrides`'s default basis (enabledIdsOf(draft)) is
            // the toggle map (`holding:` refs + added ids), which still carries
            // the stale value-proportional holding overrides — renormalizing over
            // it dilutes the added sleeve (#528). Pass the SELECTED engine ids —
            // the same universe fed to WeightOptimizerSection above — so the
            // applied blend reproduces the suggestion exactly. Atomic full-vector
            // apply — NOT a loop of setWeightOverride (which renormalizes the
            // others on each call and would land a different allocation than the
            // optimizer suggested).
            const basisIds = engineSet.strategies
              .filter((s) => engineSet.state.selected[s.id])
              .map((s) => s.id);
            scenario.applyWeightOverrides(weights, basisIds);
          }}
        />
      </Card>

      {/* CORR-01..06 — the factsheet-shaped "Diversification" section on the
          own-book scenario surface. ENHANCED IN PLACE (41-CONTEXT refined
          decision): the existing CorrelationHeatmap is wrapped in a NEW
          CollapsibleSection and the new elements are added around it — a ρ≥0.85
          "too similar" warning badge, the Choueifaty Diversification Ratio +
          risk-based Effective-Number-of-Bets headline (formula disclosed), and a
          descending per-constituent percent-contribution-to-risk list — all driven
          by the `diversification` memo (Plan 41-01 lib). The matrix is cluster-
          reordered (CORR-06) BEFORE the heatmap (which has no custom-order prop);
          the heatmap stays UNCHANGED. `storageKey` is OMITTED on purpose (locked
          decision: avoid the Phase-38 RT2 cross-tab-bleed class on the shared
          /allocations URL). The subtitle reaffirms leverage-invariance. The
          0/1-constituent case renders an honest EmptyStateCard; n<10 / engine-null
          delegate to the heatmap's own reason-routed empty (never a 1×1 grid). */}
      <Card className="mt-6">
        <CollapsibleSection
          id="factsheet-diversification"
          title="Diversification"
          subtitle="Correlation does not shift with per-strategy leverage"
          defaultOpen
        >
          {diversification.clusterOrderIds.length < 2 ? (
            <EmptyStateCard
              heading="Add a second strategy to see diversification"
              body="Select at least 2 strategies to compare their pairwise correlation and see how diversified the blend is."
            />
          ) : (
            <>
              {/* CORR-02 — aggregate "too similar" warning badge. Renders ONLY
                  when ≥1 pair reaches ρ≥0.85 (absence is the signal — no
                  "all clear" affirmative). Amber per DESIGN.md warning chip
                  (NO red, NO icon). */}
              {diversification.tooSimilarPairs.length > 0 && (
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-sm border bg-warning-bg border-warning-border px-2 py-0.5 text-fixed-10 font-medium uppercase tracking-wider text-warning">
                    {diversification.tooSimilarPairs.length}{" "}
                    {diversification.tooSimilarPairs.length === 1
                      ? "pair"
                      : "pairs"}{" "}
                    above the {TOO_SIMILAR_THRESHOLD} similarity threshold
                  </span>
                </div>
              )}

              {/* CORR-01/06 — the cluster-reordered heatmap (engine-set labels).
                  The heatmap's reason-routed empties (n<10 / non-finite), its
                  missing-cell "—", and its single-sourced Avg |ρ| caption are ALL
                  inherited; do NOT duplicate empty logic or recompute the average. */}
              <div>
                <CorrelationHeatmap
                  correlationMatrix={reorderedMatrix}
                  strategyNames={strategyNames}
                  overlappingDays={scenarioMetrics.n}
                  avgAbsCorrelation={scenarioMetrics.avg_pairwise_correlation}
                />
                {scenarioMetrics.correlation_matrix && (
                  <p className="text-fixed-11 text-text-muted mt-2">
                    Burnt orange = positive correlation (concentration risk).
                    Pairs ≥ {TOO_SIMILAR_THRESHOLD} are flagged above.
                  </p>
                )}
              </div>

              {/* DR + ENB headline. Hidden entirely when both are null (never
                  render "0.00"/"NaN"); each value renders only when non-null. */}
              {(diversification.diversificationRatio != null ||
                diversification.effectiveNumberOfBets != null) && (
                <div className="flex flex-wrap gap-8 items-start">
                  {diversification.diversificationRatio != null && (
                    <div className="flex flex-col gap-1">
                      <span className="text-fixed-12 text-text-muted">
                        Diversification Ratio
                      </span>
                      <span className="text-fixed-18 font-metric font-semibold tabular-nums text-text-primary">
                        {diversification.diversificationRatio.toFixed(2)}
                      </span>
                    </div>
                  )}
                  {diversification.effectiveNumberOfBets != null && (
                    <div className="flex flex-col gap-1">
                      <span className="text-fixed-12 text-text-muted">
                        Effective Bets
                      </span>
                      <span className="text-fixed-18 font-metric font-semibold tabular-nums text-text-primary">
                        {diversification.effectiveNumberOfBets.toFixed(1)}
                      </span>
                      <span className="text-fixed-11 text-text-muted">
                        ENB = 1 / Σ PCRᵢ²
                      </span>
                      <span className="text-fixed-12 text-text-secondary">
                        {diversification.effectiveNumberOfBets.toFixed(1)}{" "}
                        effective{" "}
                        {diversification.effectiveNumberOfBets < 1.5
                          ? "bet"
                          : "bets"}{" "}
                        across {diversification.clusterOrderIds.length}{" "}
                        {diversification.clusterOrderIds.length === 1
                          ? "constituent"
                          : "constituents"}
                      </span>
                      {/* IN-01 — surface the sub-1 disclosure the lib promises
                          (diversification.ts: "honest, do NOT clamp … DISCLOSED
                          on the panel"). With a hedge, Σ PCRᵢ² can exceed 1 →
                          ENB < 1; an unexplained "0.4 effective bets" reads as
                          nonsense, so caption WHY. */}
                      {diversification.effectiveNumberOfBets < 1 && (
                        <span
                          data-testid="enb-below-one-disclosure"
                          className="text-fixed-11 text-text-muted"
                        >
                          Below 1 — a hedge offsets risk, so the blend behaves
                          like less than one independent bet.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* CORR-05 — per-constituent risk contribution, sorted DESCENDING.
                  The bar is decorative (aria-hidden); the % text carries the
                  accessible value. PCR is signed:
                  • WR-02 — the bar width is clamped to [0,100]% AND the track is
                    `overflow-hidden`, so a hedge that pushes another leg's PCR
                    above 100% can never bleed the fill out of its track.
                  • WR-03 — a NEGATIVE (risk-reducing) leg gets a positive-token
                    "risk-reducing" tag + a teal/positive mini-bar (scaled by
                    |PCR|, clamped) instead of an empty 0-width bar that reads as
                    "broken". The signed % text is preserved either way. */}
              {diversification.pcr != null && (
                <div>
                  <p className="text-fixed-12 text-text-muted mb-2">
                    Risk contribution per constituent (% of total)
                  </p>
                  <ul role="list" className="divide-y divide-border">
                    {Object.entries(diversification.pcr)
                      .sort(([, a], [, b]) => b - a)
                      .map(([id, pcr]) => {
                        // D-03: a hedge is a figure that PRINTS below zero. The sign is read from
                        // the value rounded to the 1 dp / percent precision `formatPcrPercent`
                        // prints at, so a PCR that prints "0.0%" is neither tagged nor green.
                        const isHedge = signTone(pcr, 1, 100) === "negative";
                        // Bar magnitude clamped to [0,100]% (decorative). The
                        // signed % text below carries the true value.
                        const barWidth = Math.min(
                          100,
                          Math.abs(pcr) * 100,
                        ).toFixed(1);
                        return (
                          <li
                            key={id}
                            role="listitem"
                            className="flex items-center gap-2 py-2"
                          >
                            {/* TYPE-02 (truncation-audit ScenarioComposer:2779)
                                — table-aligned <li>, so keep single-line but add
                                a `title` for full-text recovery; the title
                                exposes only the already-rendered constituent
                                name (T-52-06). text-[12px] → text-caption tier. */}
                            <span
                              className="text-caption text-text-primary truncate max-w-[160px]"
                              title={strategyNames[id] ?? "Unnamed strategy"}
                            >
                              {strategyNames[id] ?? "Unnamed strategy"}
                            </span>
                            {isHedge && (
                              <span
                                data-testid="pcr-risk-reducing-tag"
                                className="inline-flex items-center rounded-sm bg-accent/10 px-1.5 py-0.5 text-fixed-10 font-medium uppercase tracking-wider text-accent"
                              >
                                risk-reducing
                              </span>
                            )}
                            <div
                              className="flex-1 min-w-[60px] h-1.5 rounded-full bg-border overflow-hidden"
                              aria-hidden
                            >
                              <div
                                className={`h-full rounded-full ${
                                  isHedge ? "bg-positive" : "bg-accent"
                                }`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                            <span className="text-fixed-12 font-metric tabular-nums text-text-primary w-[48px] text-right">
                              {formatPcrPercent(pcr)}
                            </span>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              )}
            </>
          )}
        </CollapsibleSection>
      </Card>

      {/* GRAPH-02 — Returns distribution of the BLEND. Histogram (fed the
          CUMULATIVE-wealth series the adapter builds — ReturnHistogram derives
          daily internally) + 5-number quantile box, both off the same
          `portfolio_daily_returns` the sections above read. Owns its own
          method/overlap-N/horizon disclosure (the page PROJECTED badge is NOT
          sufficient — GRAPH-04); below the 10-point floor the body swaps to a
          neutral role="status" PartialDataBanner (never role="alert" — absence
          on a derived-client panel is honest-neutral, not an error). LEAF charts
          only — no per-strategy panel wrapper, no factsheet body / metrics
          column / allocator-portfolio payload builder / percentile-rank badge,
          no api-ingest literal (LOCKED honesty invariant — a what-if has no
          verified track record to peer-rank). */}
      {/* Phase 170 / SC1-LAYERS (C1-A3, 2026-09-28) — the two repeat cards
          are one closed section. Bodies, disclosures, the 10-point floor, the
          3M/6M/12M control and both data-panel attributes are unchanged. The
          card headings are h3 under the section title; size and weight stay. */}
      <CollapsibleSection
        id="composer-blend-detail"
        title="Blend distribution and rolling windows"
        defaultOpen={false}
        storageKey="composer-collapse:blend-detail"
      >
      <Card className="mt-6" data-panel="blend-returns-distribution" aria-label="Returns distribution">
        <div className="mb-3">
          <h3 className="text-base font-semibold text-text-primary">
            Returns distribution
          </h3>
        </div>
        {blendPanels.histogramSeries.length === 0 ? (
          // WR-02 — gate on the ADAPTER's actual degenerate verdict, not a
          // re-derived `portfolioDaily.length < 10`. The adapter collapses every
          // series on a STRICTER condition (`hasNonFinite || length < MIN_USABLE
          // || length < window`), so a ≥10-length series carrying a non-finite
          // point (realistic at the 10x leverage ceiling) yields an empty
          // histogramSeries. Keying the empty branch off that signal keeps the
          // two predicates from ever diverging into a headed-but-empty panel.
          <PartialDataBanner
            heading="Awaiting more data"
            body="This scenario needs at least 10 overlapping daily returns to chart its distribution."
          />
        ) : (
          <div className="space-y-6">
            <div>
              <h3 className="mb-4 text-xs font-normal uppercase tracking-wider text-text-secondary">
                Return histogram
              </h3>
              <ReturnHistogram returns={blendPanels.histogramSeries} bins={20} />
            </div>
            <div>
              <h3 className="mb-4 text-xs font-normal uppercase tracking-wider text-text-secondary">
                Return quantiles
              </h3>
              <ReturnQuantiles data={blendPanels.quantiles} />
            </div>
            <p className="text-xs text-text-muted">
              Distribution of {scenarioMetrics.n} overlapping daily returns ·
              historical realized · not a forecast.
            </p>
          </div>
        )}
      </Card>

      {/* GRAPH-03 — Rolling metrics of the BLEND. SegmentedControl (3M/6M/12M →
          63/126/252-day windows, default 6M=126; an option is disabled when the
          usable history is shorter than its window) + rolling Sharpe (keyed
          sharpe_365d so RollingMetrics resolves the CHART_ACCENT stroke; we pass
          daysOfHistory={usableN} so the avg reference line self-suppresses below
          365 days rather than disabling the whole chart) + rolling volatility +
          rolling Sortino, all from the same adapter. Owns its own
          window/method/horizon disclosure (GRAPH-04); below the selected window's
          floor the body swaps to the neutral role="status" PartialDataBanner —
          never role="alert". */}
      <Card className="mt-6" data-panel="blend-rolling" aria-label="Rolling metrics">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-text-primary">
            Rolling metrics
          </h3>
          <SegmentedControl
            ariaLabel="Rolling window"
            activeId={String(rollingWindow)}
            onChange={(id) =>
              setRollingWindow(id === ROLLING_1Y_ID ? ROLLING_1Y_ID : Number(id))
            }
            options={[
              ...Object.keys(WINDOW_LABEL).map((w) => ({
                id: w,
                label: WINDOW_LABEL[Number(w)],
                disabled: blendPanels.usableN < Number(w),
              })),
              // 194 D-14: the one added option, after the three row windows. Never
              // disabled: a record too short for it says so in the body, as the row
              // windows' withheld reason does for the one already selected.
              { id: ROLLING_1Y_ID, label: "365D", disabled: false },
            ]}
          />
        </div>
        {/* Phase 213 decision (d), UI-SPEC 4.2/4.3: while ANY leg's asset-class
            probe is open (`legsPending`) `blendPanels` and `rollingVerdict` are
            built on the interim `blendBasis`, so the panel holds its populated
            layout (headings kept) with held data: RollingMetrics gets `{}` (it
            returns null only for an EMPTY OBJECT; `{ sharpe_365d: [] }` still
            draws), the volatility and Sortino charts get `[]`, and neither the
            withheld EmptyState (it names a cause), the annualization note nor the
            "{N}-day annualized" caption is rendered. The held form prints no
            reason text. Once the last leg settles all of them return, once, on
            the final basis. */}
        {rollingVerdict.state === "withheld" && !legsPending ? (
          <PartialDataBanner
            heading="Awaiting more data"
            body={widenedWithheldReason(
              rollingVerdict.cause === "record" ? "rolling-record" : "rolling",
              blendRecord,
            )}
          />
        ) : (
          <div className="space-y-6">
            {!legsPending &&
            rollingVerdict.state === "short" &&
            rollingVerdict.days != null ? (
              <p
                data-testid="blend-rolling-annualization-note"
                className="text-xs text-text-muted"
              >
                {widenedShortNote("rolling", rollingVerdict.days)}
              </p>
            ) : null}
            <div>
              <h3 className="mb-4 text-xs font-normal uppercase tracking-wider text-text-secondary">
                Rolling Sharpe
              </h3>
              <RollingMetrics
                data={legsPending ? {} : blendPanels.rollingSharpe}
                daysOfHistory={blendPanels.usableN}
                // WR-01 — the series is keyed `sharpe_365d` ONLY so RollingMetrics
                // resolves the CHART_ACCENT stroke; that key's default LABELS text
                // ("365d") would lie about the selected window. Override the visible
                // legend/tooltip label with the true window count (matches the
                // "{rollingWindow}-day rolling window" disclosure below).
                seriesLabels={{
                  sharpe_365d: `${rollingWindow === ROLLING_1Y_ID ? ROLL_WINDOW_1Y_DAYS : rollingWindow}d`,
                }}
              />
            </div>
            <div>
              <h3 className="mb-4 text-xs font-normal uppercase tracking-wider text-text-secondary">
                Rolling volatility
              </h3>
              <RollingVolatilityChart data={legsPending ? [] : blendPanels.rollingVol} />
            </div>
            <div>
              <h3 className="mb-4 text-xs font-normal uppercase tracking-wider text-text-secondary">
                Rolling Sortino
              </h3>
              <RollingSortinoChart data={legsPending ? [] : blendPanels.rollingSortino} />
            </div>
            {!legsPending && (
              <p className="text-xs text-text-muted">
                {rollingWindow === ROLLING_1Y_ID ? ROLL_WINDOW_1Y_DAYS : rollingWindow}
                -day rolling window · {blendBasis}-day annualized ·{" "}
                {scenarioMetrics.n} overlapping days · not a forecast.
              </p>
            )}
          </div>
        )}
      </Card>
      </CollapsibleSection>

      {flaggedHoldings.length > 0 && (
        <div className="mt-8 rounded-lg border border-border bg-surface p-4">
          <div className="text-base font-semibold text-text-primary">
            {flaggedHoldings.length} holding
            {flaggedHoldings.length === 1 ? "" : "s"} outside your mandate
          </div>
          <p className="mt-1 text-xs text-text-muted">
            Review the recommended replacement
            {flaggedHoldings.length === 1 ? "" : "s"} below — add any to the
            scenario at a swap-in weight.
          </p>
          <button
            type="button"
            onClick={() => setBridgeOpen(true)}
            className="mt-3 rounded-md bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent/90"
          >
            Review replacements
          </button>
          <div className="mt-4">
            <ScenarioFlaggedHoldingsList
              flaggedHoldings={flaggedHoldings}
              matchDecisionsByHoldingRef={matchDecisionsByHoldingRef}
              existingOutcomesByHoldingRef={
                (existingOutcomesByHoldingRef ?? {}) as Record<
                  string,
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  any
                >
              }
              allocatorPreferences={null}
            />
          </div>
        </div>
      )}

      {/* UNIFY-04 — honest in-flight affordance. While an added strategy's
          daily_returns are still being fetched it contributes [] (warm-up-gated
          out of the projection) — we say so plainly rather than render a
          fabricated flat curve (Pitfall 4). role="status" + aria-live polite:
          a non-blocking transition, never a red alert. */}
      {loadingReturnsAddedNames.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          data-testid="scenario-loading-returns"
          data-degrade-id="scenario.loading-returns"
          className="mt-4 rounded-md border border-border bg-surface-subtle px-3 py-2 text-xs text-text-muted"
        >
          Loading returns… {loadingReturnsAddedNames.join(", ")} not yet in the
          projection.
        </div>
      )}

      {/* LAYOUT-01 / LAYOUT-02 (Pitfall 5) — the composition controls
          (toggle / weight / leverage) become the collapsible section so the
          factsheet-grade graphs rendered ABOVE in DOM order lead the surface
          when an allocator collapses to focus on the projection. The lifted
          CollapsibleSection is a native <details>: CompositionList stays MOUNTED
          when collapsed (the browser only HIDES it), and every in-progress edit
          survives collapse→expand because the edit state (`leverageByRef`,
          `scenario.draft.weightOverrides`) lives in THIS parent, ABOVE the
          collapsible boundary — never moved down into CompositionList. The list
          is an UNCONDITIONAL child: never gate it behind an open-flag conditional
          (that would unmount it on collapse and wipe the edits — the
          silent-failure surface the phase-31 guard enforces against).
          Default-EXPANDED — an allocator composing needs the
          controls visible; hiding to focus on the graphs is opt-in. Composer-
          scoped storageKey (independent of the factsheet `factsheet-collapse:`
          namespace) persists the choice across reloads. No onToggle — composer
          collapse analytics are out of scope this phase. */}
      {/* Phase 151 AUM-04 — the partial-book note. Book mode renders toggle rows
          for CONTRIBUTING keys only; this says so plainly rather than leaving the
          allocator to wonder where their other keys went (never silent).
          UI-SPEC color gate: MUTED, never amber, never red — a key with no
          per-key history is an honest steady state, not a recoverable transient
          and not a failure. Plain static text with no role="alert" and no
          aria-live: steady-state disclosure, not an event.
          Placed OUTSIDE the CollapsibleSection, immediately above the list it
          describes: inside, a collapsed section would hide it and break the
          never-silent invariant. */}
      {entryMode === "book" && notYetContributing > 0 && (
        <div
          data-testid="scenario-partial-book-note"
          className="mt-2 text-xs text-text-muted"
        >
          {notYetContributing} of {allocatorEligibleCount} keys not yet
          contributing — no per-key history or no capital in your allocation yet.
        </div>
      )}

      <CollapsibleSection
        id="composer-composition-controls"
        title="Strategies & weights"
        defaultOpen
        storageKey="composer-collapse:controls"
      >
        <CompositionList
          draft={scenario.draft}
          perKeySources={usePerKeySources ? dataSourceKeys : EMPTY_PER_KEY_SOURCES}
          mixedPerKeyBook={isMixedPerKeyBook}
          onTogglePerKey={scenario.togglePerKeySource}
          addedProvenanceByRef={addedProvenanceByRef}
          addedReturnsUnitByRef={addedReturnsUnitByRef}
          addedNativeUnpricedByRef={addedNativeUnpricedByRef}
          closedByRef={closedByRef}
          addedMetricsByRef={addedMetricsByRef}
          onToggle={scenario.toggleHolding}
          onSetWeight={handleWeightChange}
          blendShareByRef={blendShareByRef}
          totalBookEquity={totalBookEquity}
          scenarioAum={scenarioAum}
          // 151 UAT (founder, 2026-08-07) — BOTTOM-UP AUM, blank mode only.
          // In book mode the AUM comes from live holdings (overridable) and a
          // dollar edit back-computes a weight WITHIN it — unchanged this round.
          bottomUpAum={isBlankMode}
          onSetManualAum={setBottomUpAum}
          onRefuseEdit={setCommitError}
          leverageByRef={leverageByRef}
          onSetLeverage={handleLeverageChange}
          targetModeByRef={targetModeByRef}
          onSetTargetMode={handleSetTargetMode}
          onCommitTarget={handleTargetCommit}
          solveResultByRef={solveResultByRef}
          portfolioMaxDrawdown={scenarioMetrics.max_drawdown}
          onRemoveAdded={handleRemoveAdded}
          coverageEligible={coverageEligible}
          addedSeriesStateByRef={addedSeriesStateByRef}
          addedAnalyticsUpdatingByRef={addedAnalyticsUpdatingByRef}
        />
      </CollapsibleSection>

      {/* Phase 57 Plan 03 Task 2 (POLISH-02) — the auto-excluded (outside window)
          group. Renders adjacent to the composition list ONLY when a SELECTED
          strategy was coverage-dropped for the current window (autoExcluded
          non-empty). Each row animates (fade + slide) into place and carries a
          minimal honest inline reason (real text, not color-only). DESIGN.md
          warning tokens (bg-warning-bg / border-warning-border / text-warning,
          AA-verified). Distinct from manual-off (never here) and from in-blend.
          The rich three-state chips / gantt are Phase 58 — this is the FUNCTIONAL
          group + minimal label + animation only. */}
      {autoExcluded.length > 0 && (
        <section
          data-testid="scenario-auto-excluded-group"
          data-degrade-id="scenario.auto-excluded"
          aria-labelledby="scenario-auto-excluded-heading"
          className="mt-4 rounded-md border border-warning-border bg-warning-bg p-4"
        >
          <h3
            id="scenario-auto-excluded-heading"
            className="text-fixed-11 font-medium uppercase tracking-wider text-warning"
          >
            Auto-excluded (outside window)
          </h3>
          <p className="mt-1 text-fixed-11 text-text-secondary">
            These selected strategies do not span the entire coverage window
            (they start after it begins or end before it ends), so they are
            excluded from the blend and its divisor. Narrow the window (or use
            Common period) to include them.
          </p>
          <ul className="mt-3 grid gap-2">
            {autoExcluded.map((row) => (
              <AutoExcludedRow
                key={row.id}
                id={row.id}
                name={row.name}
                reason={row.reason}
                includeCost={row.includeCost}
                // COVERAGE-04 — one reversible click narrows the window to the
                // intersection that re-admits this strategy. onInclude MUST call
                // ONLY applyWindow — it never touches `selected`, so a
                // manually-off strategy is never reselected (T-58-05). The
                // window-move is reversible via the Common-period / Full-range
                // presets (no bespoke undo needed).
                onInclude={
                  row.includeCost
                    ? () => {
                        // RT-5 — the clicked button unmounts with its row once
                        // the narrowed window re-admits the strategy; flag the
                        // post-render focus move to the coverage-window
                        // control (effect by pendingWindowFocusRef).
                        pendingWindowFocusRef.current = true;
                        applyWindow(row.includeCost!.target);
                      }
                    : undefined
                }
              />
            ))}
          </ul>
        </section>
      )}

      <div className="mt-8 rounded-lg border border-border bg-surface p-4">
        <div className="text-base font-semibold text-text-primary">
          Add more strategies
        </div>
        <p className="mt-1 text-xs text-text-muted">
          Browse the verified-strategies catalog to add candidates beyond the suggested replacements.
        </p>
        <button
          type="button"
          onClick={() => setBrowseOpen(true)}
          className="mt-3 rounded-md bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent/90"
        >
          Browse strategies
        </button>
      </div>

      <ScenarioFooter
        error={commitError}
        diffCount={scenario.diffCount}
        // 111-05 (red-team HIGH fix): Commit gates on COMMITTABLE diffs, not the
        // raw dirty count. `handleCommit` emits a diff ONLY per added strategy that
        // is on (voluntary_add) — exclusions produce none. So the committable count is
        // exactly `committableAdds.length`. An exclusion-only draft is dirty
        // (diffCount>0, CF-05) but has zero committable diffs → Commit stays
        // disabled instead of advertising a change the commit path dead-ends on
        // (the F-01 "Nothing to commit" error remains as the backstop guard).
        committableCount={bookDraftWithoutCapital ? 0 : committableAdds.length}
        deltaSummary={deltaSummary}
        pending={legsPending}
        noComparisonReason={noComparisonReason}
        legMissing={engineSet.strategies.some(
          (s) => engineState.selected[s.id] && s.daily_returns.length === 0,
        )}
        onResetRequested={() => setResetModalOpen(true)}
        onCommitRequested={handleCommit}
        // NEW-C18-10: block commit while a fingerprint mismatch is unresolved.
        // The user has been shown a banner and must choose Reset or Keep before
        // committing against a potentially stale snapshot.
        commitBlocked={scenario.fingerprintMismatch}
      />

      <StrategyBrowseDrawer
        isOpen={browseOpen}
        onClose={() => {
          setBrowseOpen(false);
          // Phase 116 / ADDALLOC-01 — notify the host so a header-initiated
          // Browse open returns focus to the "+ Strategy" trigger on close.
          onBrowseClosed?.();
        }}
        onAdd={(s) =>
          handleAddStrategy({
            id: s.id as AddedStrategy["id"],
            name: s.name,
            markets: s.markets,
            strategy_types: s.strategy_types,
            // Phase 152 SCEN-02 — TWIN SEAM B (main-body mount). Its
            // byte-identical twin is the empty-state <StrategyBrowseDrawer>
            // above; edit BOTH or an allocator with a live book silently loses
            // the ownership bit. Straight pass-through: the drawer forwards
            // what GET /api/strategies/browse said, and absent stays absent
            // (never coerced to false or true).
            isOwn: s.isOwn,
          })
        }
        onAddOwn={() => {
          setBrowseOpen(false);
          setContributeOpen(true);
          // Phase 116 review WR-01 — modal-to-modal handoff (Browse → wizard),
          // NOT a close, so onBrowseClosed intentionally does not fire. Signal
          // the host so a header-initiated Browse open disarms its focus-return
          // flag instead of leaving it armed for a later in-composer close.
          onBrowseHandoff?.();
        }}
        allocatorMandate={allocatorMandate}
      />
      {/* Phase 110 CONTRIB-05 — reused overlay; onSuccess reopens Browse so
          the new private row (refetched on open) is selectable. */}
      <ContributionWizardOverlay
        isOpen={contributeOpen}
        onClose={() => setContributeOpen(false)}
        onSuccess={() => {
          setContributeOpen(false);
          setBrowseOpen(true);
        }}
      />
      <BridgeDrawer
        isOpen={bridgeOpen}
        onClose={() => setBridgeOpen(false)}
        flaggedHoldings={flaggedHoldings}
        matchDecisionsByHoldingRef={matchDecisionsByHoldingRef}
        onAddToScenario={(holdingScopeRef, candidate) => {
          const id = candidate.id as AddedStrategy["id"];
          scenario.addStrategyBridge(holdingScopeRef, {
            id,
            name: candidate.name,
            markets: candidate.markets,
            strategy_types: candidate.strategy_types,
            // Phase 152 SCEN-02 — deliberately NO isOwn: a Bridge candidate
            // comes from the match engine and carries no ownership signal;
            // absent = no chip (never fabricate ownership — CONTEXT lock).
            // This is the THIRD add seam and the one that must NOT match the
            // twins above; if a future edit "completes the set" here, it turns
            // a match-engine suggestion into a claim the user authored it.
          });
          // UNIFY-04 — a Bridge candidate is also a catalog strategy not in the
          // book; lazy-fetch its series so the projection moves on add.
          if (!strategyById.has(id) && addedReturnsById[id] === undefined) {
            fetchAddedReturns(id);
          }
        }}
      />

      {resetModalOpen && (
        <ResetConfirmationModal
          onConfirm={() => {
            handleReset();
            setResetModalOpen(false);
          }}
          onCancel={() => {
            // UNIFY-02 — cancelling the confirmation abandons any parked mode
            // switch so a later footer-Reset never silently flips the mode.
            setPendingMode(null);
            setResetModalOpen(false);
          }}
        />
      )}

      {/* Plan 07 — Scenario commit pipeline. The drawer fires the actual
          POST /api/allocator/scenario/commit; on FULL-SUCCESS only it
          invokes onSubmitSuccess (which calls scenario.reset() to clear
          the draft + reinitialize from the new live holdings). Full-failure
          keeps the drawer open with per-row errors and does NOT reset the
          draft (the user can fix and retry). */}
      <ScenarioCommitDrawer
        isOpen={commitDrawerOpen}
        onClose={() => setCommitDrawerOpen(false)}
        diffs={commitDiffs}
        scenarioAum={scenarioAum}
        strategyNames={Object.fromEntries(
          scenario.draft.addedStrategies.map((s) => [s.id, s.name]),
        )}
        // Phase 151 AUM-01 — the MANUAL value only, never `scenarioAum`. A
        // book-mode commit that never touched the AUM field passes undefined,
        // so the drawer omits the key and the audit row stays on the
        // server-recomputed path (NEW-C18-04) instead of being re-labelled a
        // client assertion carrying the live-holdings sum.
        manualAumUsd={sanitizedManualAum}
        // 293 (D2): the size shown rests on the allocation's capital, so the record does too. The
        // record takes the whole AUM: it is larger than the size shown while a key with capital
        // has no returns yet. The figure shown is stored beside it.
        sizedOnAllocationAum={
          entryMode === "book" && payload.keyTerminals != null && sanitizedManualAum === undefined
        }
        // B11 / NEW-C18-10: the holdings fingerprint frozen with these diffs.
        initHoldingsFingerprint={commitFingerprint}
        onSubmitSuccess={() => {
          // NEW-C18-13: clear stale commitDiffs so a subsequent drawer open
          // does not re-submit already-committed rows under a fresh key.
          setCommitDiffs([]);
          // B11 / NEW-C18-10: clear the frozen fingerprint alongside the diffs.
          setCommitFingerprint(null);
          handleReset();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// AutoExcludedRow — sub-component (POLISH-02)
// ---------------------------------------------------------------------------

/**
 * A single coverage-auto-excluded strategy row. Animates (fade + slide) into the
 * "Auto-excluded (outside window)" group on mount so the drop is a VISIBLE
 * relocation, not a silent vanish (T-57-06). The move is comprehension-aiding
 * only (DESIGN.md: no decorative animation): opacity 0→1 + a small translate.
 * DESIGN.md Motion — medium 250ms → Tailwind `duration-300` (`duration-250` is
 * not a valid v4 token) + `ease-out` (enter). `motion-reduce:transition-none`
 * honours prefers-reduced-motion on the SINGLE transition-carrying element
 * (Pitfall 5 — no residual transition elsewhere). The reason is real text
 * (never color-only), read out with the strategy name for the group's a11y.
 *
 * Phase 58 (COVERAGE-02, COVERAGE-04) — additively gains (Rule 3, surgical):
 *   - the amber `CoverageStateChip state="auto-excluded"` ("Outside window") next
 *     to the existing reason text — the third visually-distinct state; and
 *   - a one-click "Include → shortens window to {date} (−{N} mo)" accent
 *     text-button that DISCLOSES the cost in its label before applying and, on
 *     click, narrows the window via the composer's `applyWindow` path (`onInclude`)
 *     so the strategy becomes a member. The button is omitted when there is no
 *     window that re-admits the row (`includeCost === null`). Never reselects a
 *     manually-off strategy — `onInclude` only moves the window (T-58-05).
 */
function AutoExcludedRow({
  id,
  name,
  reason,
  includeCost,
  onInclude,
}: {
  id: string;
  name: string;
  reason: string;
  includeCost: IncludeCost | null;
  onInclude?: () => void;
}) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    // Trigger the enter transition on the frame after mount so the browser
    // paints the pre-transition state first (opacity-0 + translated), then
    // animates to the settled state. Reduced-motion users skip the tween via
    // the `motion-reduce:transition-none` class (the class, not JS, gates it).
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <li
      data-testid={`auto-excluded-row-${id}`}
      className={`flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-md border border-warning-border bg-surface p-3 transition-all duration-300 ease-out motion-reduce:transition-none ${
        entered ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"
      }`}
    >
      <span className="mt-0.5 max-w-full truncate text-sm text-text-primary">{name}</span>
      <div className="flex max-w-full flex-col items-start gap-1 sm:items-end">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {/* COVERAGE-02 — the amber "Outside window" chip (the third state),
              alongside the existing honest reason text (never color-only). */}
          <CoverageStateChip state="auto-excluded" />
          <span
            data-testid="auto-excluded-reason"
            className="text-fixed-11 font-medium text-warning"
          >
            {reason}
          </span>
        </div>
        {includeCost && onInclude && (
          // COVERAGE-04 — the cost-disclosing include text-button. The disclosed
          // date(s) + `−{N} mo` render in font-mono tabular-nums (DESIGN.md
          // numbers). No modal — the cost is in the label and the apply is
          // reversible. The verb agrees with the bound(s) that actually move
          // (WR-01/WR-02): a tail move "shortens window to {end}", a head move
          // "moves window start to {start}", a both-ends move names both dates so
          // the shown date(s) and the `−{N} mo` cost always reconcile.
          // `min-h-6 inline-flex items-center` = the F1 tap-target idiom
          // (WCAG 2.5.8 24px minimum — a bare text button at the 11px tier
          // renders ~15px); gap-1 restores the inter-fragment spacing flex
          // layout collapses; flex-wrap lets the label break on narrow phones.
          <button
            type="button"
            data-testid={`auto-excluded-include-${id}`}
            onClick={onInclude}
            className="min-h-6 inline-flex flex-wrap items-center gap-1 rounded-sm text-fixed-11 font-medium text-accent transition-colors duration-150 ease-out hover:text-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 motion-reduce:transition-none"
          >
            {includeCost.movedBound === "start" ? (
              <>
                Include → moves window start to{" "}
                <span className="font-mono tabular-nums">
                  {formatDay(includeCost.target.start)}
                </span>{" "}
              </>
            ) : includeCost.movedBound === "both" ? (
              <>
                Include → shortens window to{" "}
                <span className="font-mono tabular-nums">
                  {formatDay(includeCost.target.start)} – {formatDay(includeCost.target.end)}
                </span>{" "}
              </>
            ) : (
              <>
                Include → shortens window to{" "}
                <span className="font-mono tabular-nums">
                  {formatDay(includeCost.target.end)}
                </span>{" "}
              </>
            )}
            <span className="font-mono tabular-nums">
              (−{includeCost.months} mo)
            </span>
          </button>
        )}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// CompositionList — sub-component
// ---------------------------------------------------------------------------

/** CONSTIT-01 — a per-key exchange source rendered as a uniform constituent row
 *  (one per eligible connected api_key). Shape = the SSR payload's apiKeys row,
 *  labelled via `dataSourceLabel`. */
type PerKeySource = MyAllocationDashboardPayload["apiKeys"][number];

/** Stable empty per-key source list — passed when the per-key path is inactive
 *  so CompositionList's props stay referentially stable across renders. */
const EMPTY_PER_KEY_SOURCES: PerKeySource[] = [];

/** WEIGHTS-00 — the sentence a DERIVED notional carries. Byte-verbatim from the
 *  pre-152 tree: a cell that already shows a number explains what the number is,
 *  never a remedy. */
const NOTIONAL_DERIVED_NOTE =
  "Notional = equity × blend share × leverage — derived, informative only (minimum-investment check); never a weight input";

/**
 * Phase 152 SCEN-04 (decision D-3, corrected by review CR-01) — the em-dash
 * sentences, ONE PER CAUSE.
 *
 * SCEN-04 shipped a single string for all three causes, which made the note a
 * DIAGNOSIS that was wrong in the most common em-dash state. The set below is
 * cause-accurate by construction: `notionalCell` returns the cause from the same
 * expression that returns the text, and the renderer indexes this map with it.
 *
 * None of these is the AUM sentence (`AUM_UNSET_REMEDY`), and re-unifying them
 * with it is the named regression: this cell's em-dash is never caused by
 * `scenarioAum`, so "set scenario AUM" would name a remedy that cannot make the
 * cell derivable. The AUM sentence stays on the USD cell, where it is true.
 */
const NOTIONAL_NOTE_BY_CAUSE = {
  /** `totalBookEquity == null` — there is no live book equity to size against.
   *  True for a book-less allocator and for a degenerate Σ ≤ 0 book. */
  equity: "Notional needs live allocation equity — not derivable in this scenario",
  /** The ref is absent from `blendShareByRef`: the row is toggled OFF, or the
   *  selected weight mass is 0 so the map is empty for EVERY row, or the ref is
   *  not in this render's engine set. In all three the row genuinely carries no
   *  blend share, and re-including it (or giving the selected set a non-zero
   *  weight) is a remedy that CAN make the cell derivable. */
  "not-in-blend":
    "Notional needs a blend share — this row is not in the blend",
  /** Finite equity and share, non-finite product — reachable only through a
   *  non-finite leverage, which the validated inputs do not produce. A bare
   *  statement of fact rather than a guessed remedy: naming a blocker we cannot
   *  prove is the very thing CR-01 is about. */
  indeterminate: "Notional is not derivable for this row",
} as const;

type NotionalCause = keyof typeof NOTIONAL_NOTE_BY_CAUSE;

/** Names a row's field while the row wraps; from 48rem the column header does. */
function RowField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className="text-caption text-text-muted @3xl:hidden">
        {label}
      </span>
      {children}
    </span>
  );
}

interface CompositionListProps {
  draft: ReturnType<typeof useScenarioState>["draft"];
  /**
   * CONSTIT-01 — the eligible per-key exchange sources (empty when the per-key
   * path is inactive). Rendered as uniform constituent rows ABOVE the added
   * strategies in the ONE list — the deleted "Data sources" section's rows,
   * re-homed. Per-coin holdings are deliberately NOT rendered here (CONSTIT-03 —
   * they live on the Holdings tab).
   */
  perKeySources: PerKeySource[];
  /**
   * RT-02 (Phase 112 red team) — TRUE ⇔ the SELECTED engine basis carries a
   * per-key (non-added) unit (the exact `isMixedPerKeyBook` condition the weight
   * EDIT path uses). The added-row weight input reads its display basis from THIS
   * — normalized blend share when mixed, raw stored weight otherwise — so the
   * displayed value always matches what an edit would store. Deliberately NOT
   * `perKeySources.length > 0`, which stays true even when every per-key source
   * is excluded (the desync bug).
   */
  mixedPerKeyBook: boolean;
  /** CONSTIT-03 — toggle a per-key source through the shared toggleByScopeRef
   *  channel (never rescales weightOverrides). */
  onTogglePerKey: (ref: string) => void;
  /**
   * CONSTIT-02 — added-strategy id → provenance badge variant (or null for
   * honest absence), derived in the parent via `deriveProvenance`. Per-key rows
   * are `api_verified` by construction and badged directly, so they are not in
   * this map.
   */
  addedProvenanceByRef: Record<string, ProvenanceTier | null>;
  /**
   * 164.6.6.2 plan 11 — added-strategy id → the unit its own figures are in
   * (`"BTC"`), or null for the USD family. Drives the row chip, the detail CAGR
   * eyebrow and the blend line; never reaches the engine.
   */
  addedReturnsUnitByRef: Record<string, string | null>;
  /**
   * SFH-1 (164.6.6.2 review) — added-strategy id → true when the leg is
   * native-unit but its BTC price could not be read, so it blends as [] and is
   * LEFT OUT. Swaps the "Blended in USD" line for a muted note saying so.
   */
  addedNativeUnpricedByRef: Record<string, boolean>;
  /** Added strategies this viewer cannot open: the row says so and has no factsheet link. */
  closedByRef: Record<string, boolean>;
  /**
   * Phase 152 SCEN-03 — added-strategy id → the in-memory metrics the row's
   * detail panel renders. A NARROW `{cagr, sharpe}` projection of the parent's
   * metadata lookup: book strategies carry values, drawer-added legs carry
   * `null` for both (the returns route does not serve them and CONTEXT locks NO
   * new fetches this phase). Presentation-only — this map never reaches the
   * frozen engine, and the panel renders honest absence rather than a 0.
   */
  addedMetricsByRef: Record<
    string,
    { cagr: number | null; sharpe: number | null; state: AddedMetricsState } & ConstituentFigure
  >;
  onToggle: (scopeRef: string) => void;
  onSetWeight: (scopeRef: string, weight: number) => void;
  /**
   * WEIGHTS-01 (Phase 112) — ref → effective blend share (each SELECTED engine
   * unit's weight over the selected-weight mass). The per-key row's weight input
   * displays this so a typed 30% renders as 30% of the blend; an EXCLUDED per-key
   * row is absent here and falls back to its preserved stored weightOverride.
   */
  blendShareByRef: Record<string, number>;
  /**
   * WEIGHTS-00 (A1 locked) — the allocator's total book equity, or `null` when
   * there is no book (added-only / blank / gate=false). The base for the derived
   * read-only Notional column (equity × L). Null → every notional cell is an
   * em-dash `—` (Numbers Contract), never a fabricated $0.
   */
  totalBookEquity: number | null;
  /**
   * Phase 151 AUM-01 — the scenario's AUM (`sanitizedManualAum ??
   * liveHoldingsSum`). The base for the per-strategy DOLLAR input: a row's
   * allocation in dollars is `weight × scenarioAum`, and a typed amount
   * back-computes `weight = amount / scenarioAum`. `<= 0` (nothing set, no
   * live book) → the dollar cell renders the em-dash read-only state and NO
   * division executes. Distinct from `totalBookEquity`, which bases the
   * derived Notional column (a DIFFERENT number — equity × share × leverage).
   */
  scenarioAum: number;
  /**
   * 151 UAT (founder, 2026-08-07) — BOTTOM-UP AUM. True in BLANK mode, where
   * the per-strategy USD input is THE entry point on which weight is built:
   * there is no live book, so the portfolio's size is whatever the allocator
   * allocates. Editing row i's dollar to `d_i'` holds every OTHER row's current
   * derived dollar FIXED and grows/shrinks the portfolio instead —
   * `manualAumUsd = Σ_{j≠i} d_j + d_i'` — then every weight is `d_j / AUM'`.
   *
   * False in BOOK mode, where the AUM is what custody says the book is worth
   * (overridable) and a dollar edit back-computes a weight WITHIN that fixed
   * size. Unchanged this round.
   */
  bottomUpAum: boolean;
  /**
   * 151 UAT — the manual-AUM writer, used ONLY on the bottom-up path, in the
   * same event handler as the weight write (React batches both into one render,
   * so the pair lands atomically). Never a second weight-write channel.
   */
  onSetManualAum: (value: number) => void;
  /**
   * Review [10] — the list's channel to the composer's ONE refusal banner
   * (`setCommitError`). `onSetWeight`'s own refusals already surface, but a
   * dollar edit can be refused BEFORE it reaches the weight path (an all-zero
   * portfolio has no size to divide by, and an invalid amount never gets that
   * far), and those two arms were console-only — the field silently snapped
   * back. Same sink, so a refusal from either source reads identically.
   */
  onRefuseEdit: (message: string) => void;
  /** R4 — ref → leverage multiplier (default 1.0 when absent). */
  leverageByRef: Record<string, number>;
  onSetLeverage: (scopeRef: string, leverage: number) => void;
  /**
   * WEIGHTS-03 (Phase 113) — TRANSIENT per-row Target-max-DD UI wiring.
   * `targetModeByRef[ref] === true` ⇒ the row is in Target mode (absent/false =
   * the DEFAULT Leverage mode). `onSetTargetMode` flips the mode; `onCommitTarget`
   * runs the one-shot solve on blur/Enter (percent units). `solveResultByRef[ref]`
   * drives the honest state line; `portfolioMaxDrawdown` is the full-book computed
   * max-DD (the existing scenarioMetrics memo) shown for the solved L — a COMPUTED
   * readout, never "solved", em-dash when null.
   */
  targetModeByRef: Record<string, boolean>;
  onSetTargetMode: (scopeRef: string, on: boolean) => void;
  onCommitTarget: (scopeRef: string, targetPct: number) => void;
  solveResultByRef: Record<string, SolveLeverageResult>;
  portfolioMaxDrawdown: number | null;
  onRemoveAdded: (id: string) => void;
  /**
   * Phase 58 COVERAGE-02 — the coverage-eligibility axis (the `coverageEligible`
   * memo in ScenarioComposer). Threaded READ-ONLY so each constituent row (per-key
   * + added) can render its three-state chip from the SAME axis the engine's
   * divisor and the coverageEligible↔member_ids dev cross-check read. The chip
   * state is NOT re-derived here — it is a projection of `selected` (row `enabled`)
   * + this map.
   */
  coverageEligible: Record<string, boolean>;
  /**
   * Phase 147 / SCEN-01 — the SERVER-derived per-row answer to "what does an
   * empty series mean here?" ("available" | "computing" | "empty"), merged from
   * the book payload and the lazy returns route by the composer's ONE narrowing
   * helper. Threaded READ-ONLY: this list renders the chip + note from it and
   * never re-derives it (least of all from `daily_returns.length`, which cannot
   * tell a running job from terminal absence — UI-SPEC §3).
   */
  addedSeriesStateByRef: Record<string, SeriesState>;
  /**
   * Phase 237 / FACT-02 (UI-SPEC S8) — "is this strategy's analytics re-running
   * over its stored figures", merged from the lazy returns route (book value
   * wins, arriving in plan 13). Threaded READ-ONLY: the row prints the Updating
   * line from it and never re-derives it.
   */
  addedAnalyticsUpdatingByRef: Record<string, boolean>;
}

/**
 * A strategy's percent contribution to risk, 1 dp. It is SIGNED: a negative value is a
 * hedge taking risk out of the book.
 */
export function formatPcrPercent(pcr: number): string {
  return formatFixedSigned(pcr, { dp: 1, scale: 100, suffix: "%" });
}

// WEIGHTS-04 (Phase 113) — the honest failure copy for a `!ok` solve. Mirrors
// the reason enum's TSDoc contract in solve-leverage.ts (the single source of the
// pinned copy). `unreachable` interpolates the domain-ceiling leverage.
function solveReasonCopy(
  result: Extract<SolveLeverageResult, { ok: false }>,
): string {
  switch (result.reason) {
    case "unreachable":
      return `Unreachable at ${(result.ceiling ?? MAX_LEVERAGE).toFixed(2)}×`;
    case "no-drawdown":
      return "No drawdown in this series";
    case "insufficient-history":
      return "Insufficient history to model drawdown";
    case "degenerate":
      return "Series can't be modeled (data quality)";
  }
}

function CompositionList({
  draft,
  perKeySources,
  mixedPerKeyBook,
  onTogglePerKey,
  addedProvenanceByRef,
  addedReturnsUnitByRef,
  addedNativeUnpricedByRef,
  closedByRef,
  addedMetricsByRef,
  onToggle,
  onSetWeight,
  blendShareByRef,
  totalBookEquity,
  scenarioAum,
  bottomUpAum,
  onSetManualAum,
  onRefuseEdit,
  leverageByRef,
  onSetLeverage,
  targetModeByRef,
  onSetTargetMode,
  onCommitTarget,
  solveResultByRef,
  portfolioMaxDrawdown,
  onRemoveAdded,
  coverageEligible,
  addedSeriesStateByRef,
  addedAnalyticsUpdatingByRef,
}: CompositionListProps) {
  /**
   * Phase 152 SCEN-03 — the id of the ONE added row whose detail panel is open,
   * or null when every row is collapsed.
   *
   * A single `string | null`, deliberately NOT a `Set`: one-open-at-a-time is
   * owned by the list parent (the HoldingsTable → HoldingDetail idiom this
   * mirrors). A Set would let two panels stand open, which turns a list of rows
   * into a stack of expanded cards and loses the comparison the composer exists
   * for. The toggle is `prev === id ? null : id` — the same functional form the
   * holdings host uses.
   *
   * Only the HOST idiom is reused, not HoldingsTable's a11y: that table toggles
   * from a `<tr onClick>` carrying aria-expanded, which is pointer-only and
   * invalid ARIA on a bare row. Here the keyboard-reachable affordance is a real
   * `<button>` on the strategy name (Enter/Space work natively), and the row
   * surface is pointer AMPLIFICATION only.
   */
  const [expandedAddedId, setExpandedAddedId] = useState<string | null>(null);
  /** The functional toggle, shared byte-for-byte by the name button and the
   *  row-surface amplification handler — two call sites, one behaviour. */
  const toggleAddedDetail = (id: string) =>
    setExpandedAddedId((prev) => (prev === id ? null : id));

  /**
   * Phase 152 review WR-03 — release the id when the row it names leaves the
   * draft.
   *
   * The state is keyed by strategy id, not by position, so removing an EXPANDED
   * row left the id held. Adding the same strategy back in the same session then
   * mounted its row with the detail panel already open and
   * `aria-expanded="true"` on first render — a state no user gesture asked for,
   * that the one-open-at-a-time contract did not intend, and that a screen
   * reader announces as expanded on first encounter.
   *
   * ⚠️ Deliberately React's "adjust state during render" idiom, NOT a
   * `useEffect` that watches `draft.addedStrategies`. That effect is a
   * `react-hooks/set-state-in-effect` lint ERROR in this repo — and it would be
   * the worse mechanism anyway: it commits the stale-open render FIRST and
   * corrects it on a second pass, so the pre-expanded panel really exists in the
   * DOM (long enough for a screen reader to reach it) before collapsing.
   * Adjusting here re-runs the component before anything commits, so the wrong
   * state is never observable.
   *
   * Deliberately not a release on the remove handler either: that closes only
   * the `×` seam. Any path that drops a row while this list stays mounted (a
   * draft reset, a saved-scenario open) leaves the same stale id behind. ONE
   * condition on the row's ABSENCE covers every such path — the project's
   * "close the whole class, not the point case" rule.
   *
   * The `!= null` guard is the loop fence: after the write the condition is
   * false, so this settles in one extra pass. An id still in the draft is
   * untouched, so an unrelated re-render (weight edit, toggle, autosave) never
   * collapses an open panel.
   */
  if (
    expandedAddedId != null &&
    !draft.addedStrategies.some((a) => a.id === expandedAddedId)
  ) {
    setExpandedAddedId(null);
  }

  /** Phase 152 SCEN-03 — the composer's mono-eyebrow recipe, byte-verbatim from
   *  the SCENARIO AUM label (152-UI-SPEC reuse rule: no new visual primitives). */
  const DETAIL_EYEBROW =
    "font-mono text-fixed-10 uppercase tracking-[0.18em] text-text-muted";

  // WEIGHTS-00 (A1 locked) — the DERIVED, read-only notional for a row:
  // equity × blend-share × leverage. It is purely informative (a
  // clears-minimum-invest readout) and STRUCTURALLY never a weight input. Any
  // factor missing/non-finite (no book equity; an EXCLUDED row absent from
  // blendShareByRef; a degenerate share) → em-dash `—` per the Numbers Contract
  // — never 0, never a fabricated dollar figure an LP could act on.
  //
  // Phase 152 review CR-01 — the returned `cause` is the HONESTY INVARIANT, not
  // decoration. The em-dash has three independent causes and they demand three
  // different sentences. Pinning one string (the shipped
  // "Notional needs live allocation equity …") told an allocator who HAS a live book
  // that the blocker was missing equity whenever they simply toggled the row
  // off — a false blocker whose implied remedy (get a live book) CANNOT make the
  // cell derivable. That is the exact defect class this phase exists to remove,
  // committed against a different cause. The cause is therefore derived HERE, in
  // the same expression that produces the text, so an edit to one can never
  // leave the other behind.
  const notionalCell = (
    ref: string,
  ): { text: string; cause: NotionalCause | null } => {
    // Precedence mirrors the original guard's `||` order: no book equity is the
    // structural blocker and outranks a per-row blend-share miss.
    if (totalBookEquity == null) return { text: "—", cause: "equity" };
    const share = blendShareByRef[ref];
    if (typeof share !== "number" || !Number.isFinite(share)) {
      return { text: "—", cause: "not-in-blend" };
    }
    const notional = share * totalBookEquity * (leverageByRef[ref] ?? 1);
    return Number.isFinite(notional)
      ? { text: formatCurrency(notional), cause: null }
      : { text: "—", cause: "indeterminate" };
  };

  /**
   * Phase 152 SCEN-04 (review CR-01 + WR-06) — the notional span, rendered by
   * BOTH row kinds (per-key and added) from this ONE helper.
   *
   * WR-06: SCEN-04 originally explained the em-dash on added rows only, leaving
   * the identical em-dash on the per-key half of the same list un-explained —
   * the original "what does this mean?" complaint still standing immediately
   * above the rows that now answered it. Both call sites now route through here,
   * so the two halves cannot drift again.
   *
   * The sentence is duplicated into `sr-only` text because a `title` alone is
   * unreachable by keyboard/touch and is not announced by every screen reader
   * (151's renderDollarInput pattern). The DERIVED branch keeps its original
   * sentence byte-verbatim and grows NO sr-only text — a remedy note on a cell
   * that already shows a number would be noise.
   */
  const renderNotional = (ref: string, labelText: string) => {
    const { text, cause } = notionalCell(ref);
    const note = cause == null ? NOTIONAL_DERIVED_NOTE : NOTIONAL_NOTE_BY_CAUSE[cause];
    return (
      <span
        data-testid="scenario-constituent-notional"
        title={note}
        className="w-20 text-right font-mono text-xs text-text-muted"
      >
        {/* Review round 2 F5 — the COLUMN NAME, on BOTH branches.
            SCEN-04 attached sr-only text only to the em-dash branch, so the
            DERIVED branch — a real currency figure — had no accessible name at
            all, and BOTH column-label strips are `aria-hidden="true"`. A screen
            reader announced a bare "$1,234" with no idea which column it came
            from, in a row of five numeric columns. Every neighbouring control
            already carries one (the weight input's sr-only label, the dollar
            input's sr-only label, the leverage input's aria-label), so this was
            the one unlabelled cell in the row — and an unlabelled NOTIONAL
            column is the founder complaint that drove the phase. Fixing it for
            sighted users only is half a fix.

            Name first, then the note: the em-dash branch keeps its
            cause-accurate sentence, the derived branch keeps having no remedy
            text (a cell that already shows a number explains what the number
            is via `title`, and the sr-only name supplies the column). */}
        <span className="sr-only">{labelText} notional. </span>
        {text}
        {cause != null && <span className="sr-only">{note}</span>}
      </span>
    );
  };

  // -------------------------------------------------------------------------
  // Phase 151 AUM-01 — the per-strategy DOLLAR input ("allocate $500k to this
  // strategy"). It is a second VIEW of the weight, NEVER a second weight-WRITE
  // path.
  //
  // ⚠️ v1.11 weight-basis landmines (binding): the commit below calls
  // `onSetWeight` — the composer's ONE `handleWeightChange` — so the >1 clamp
  // and its "Weight clamped to 1 …" banner, the mixed-book engine-unit basis
  // choice, and the sole-unit refusal ("A single constituent is always 100%.")
  // are all INHERITED. Forking a second weight-write path for dollars (a direct
  // setWeightOverride / applyWeightOverrides call from here) is the named defect
  // class — a typed fraction that renders as ~0% against raw per-key equity
  // dollars, and a poisoned override that survives exclude/re-include.
  //
  // The adjacent Notional span is a DIFFERENT number (equity × share × leverage)
  // and is untouched by any of this.
  // -------------------------------------------------------------------------
  const AUM_UNSET_REMEDY = "Set scenario AUM to size in dollars";

  /**
   * A ref's weight, derived EXACTLY as the row that renders it does. ONE
   * derivation shared by the row display and the bottom-up sum below, so the
   * dollars the allocator is looking at and the dollars the AUM is built from
   * can never drift (the RT-02 lesson: an edit basis and a display basis that
   * are written twice WILL desync).
   */
  const weightForRef = (ref: string): number =>
    mixedPerKeyBook
      ? (blendShareByRef[ref] ?? draft.weightOverrides[ref] ?? 0)
      : (draft.weightOverrides[ref] ?? 0);

  /**
   * 151 UAT — the bottom-up AUM for an edit of `ref` to `amount`.
   *
   * HOLD EVERY OTHER ROW'S DOLLAR FIXED and let the portfolio resize:
   *   AUM' = Σ_{j≠i} d_j + d_i'   where d_j = w_j × AUM
   *
   * Summed over the OTHER rows explicitly rather than as `AUM − d_i`. Those two
   * are equal only when the weights sum to 1, and they do not always: the
   * added-only carve-out deliberately lets a LONE added unit keep its RAW typed
   * weight rather than be renormalized to 1.0. With a sole row at w=0.5 and
   * AUM 1,000,000, `AUM − d_i` would compute 500,000 of phantom "other" money
   * and land the portfolio at 1,100,000 for a $600k edit instead of $600k.
   *
   * Returns null when the result is not a usable size (all-zero portfolio, or a
   * non-finite from a degenerate draft) — the caller then refuses the edit
   * rather than writing a zero/NaN AUM.
   */
  const bottomUpAumFor = (ref: string, amount: number): number | null => {
    const otherRefs = [
      ...perKeySources.map((k) => k.id),
      ...draft.addedStrategies.map((a) => a.id),
    ].filter(
      // The BASIS is the enabled set — the same set `setWeightOverride`
      // renormalizes over. An excluded row is not in the blend, so its dollars
      // are not part of the portfolio's size.
      (id) => id !== ref && draft.toggleByScopeRef[id] !== false,
    );
    const otherDollars = otherRefs.reduce(
      (sum, id) => sum + weightForRef(id) * scenarioAum,
      0,
    );
    const nextAum = Math.max(0, otherDollars) + amount;
    // Review [7] — validate against the SAME shared bound `commitAumInput`
    // enforces, not merely finite/positive. `isValidDollar` is [0, 1e12), and
    // `sanitizedManualAum` re-reads the stored value through it on every render
    // (:3837). A sum that clears `Number.isFinite` but not `isValidDollar` gets
    // written into the draft and then discarded by the read side one render
    // later: `scenarioAum` falls back to `liveHoldingsSum` (0 in blank mode),
    // every dollar cell collapses to the em-dash and Commit refuses — while the
    // autosave and the saved-scenario PUT still carry the out-of-range number.
    // Refusing here keeps the write side and the read side agreeing.
    if (!isValidDollar(nextAum) || nextAum <= 0) return null;
    return nextAum;
  };

  const commitDollarInput = (
    ref: string,
    el: HTMLInputElement,
    displayed: number,
  ) => {
    const raw = el.value;
    // Blank ≠ zero (the composer's shared blank-guard, mirrored from the
    // target-DD and AUM inputs): a benign focus→blur of an emptied field
    // commits nothing rather than committing a Number("") === 0.
    if (raw.trim() !== "") {
      const amount = Number(raw);
      if (isValidDollar(amount)) {
        // 151 review WR-05 — A BLUR IS NOT AN EDIT. The field displays
        // `Math.round(weight × AUM)`, so committing the DISPLAYED figure writes
        // `round(w·A)/A` back: a lossy round-trip that moves the weight by up to
        // `0.5 / AUM`. Immaterial at $460k, visible at a modelling AUM of a few
        // thousand (the field accepts any positive value under $1e12) — and
        // `handleWeightChange` rescales every OTHER constituent to match. Worse,
        // in a MIXED book `weightValue` is the DERIVED blend share, so the write
        // stamps `userWeightOverrides[ref]` and permanently pins a row that was
        // riding the blend — by a keyboard tab. Compare against the rendered
        // integer (what the user is looking at), not against the float.
        if (Math.round(amount) === displayed) {
          el.value = String(displayed);
          return;
        }
        // 151 UAT — BOTTOM-UP (blank mode): the portfolio resizes around the
        // typed amount instead of the amount competing for a fixed pie.
        //
        // ⚠️ STILL THE ONE WEIGHT-WRITE PATH. This does NOT fork a second
        // writer: it changes only the DENOMINATOR handed to `onSetWeight`
        // (= handleWeightChange), so the >1 clamp + banner, the mixed-book
        // engine-unit basis and the sole-unit refusal are all still inherited.
        //
        // Why the proportional redistribution inside handleWeightChange /
        // setWeightOverride already produces exactly the bottom-up weights, so
        // no second pass is needed and no other row has to be written here:
        //   the redistribution gives  w_j' = w_j · (1 − w_i')/(1 − w_i)
        //   and                       1 − w_i' = (AUM' − d_i')/AUM'
        //                                      = (AUM − d_i)/AUM'
        //   so with Σw = 1:           w_j' = w_j · AUM/AUM' = d_j/AUM'
        // — i.e. every OTHER row's DOLLAR figure is unchanged, which is the
        // founder's "hold every other row fixed" rule stated in weight space.
        if (bottomUpAum) {
          const nextAum = bottomUpAumFor(ref, amount);
          if (nextAum === null) {
            // An all-zero portfolio has no size to divide by. Refuse rather
            // than write a 0/NaN AUM — the same fail-loud posture as the
            // invalid-amount arm above.
            //
            // Review [10] — SAY SO. A console.warn is invisible: the field just
            // snapped back to its previous figure with no explanation, and the
            // gesture that reaches here most often is the ordinary one of
            // typing 0 to drop the last funded row. Every other refusal on this
            // surface (the >1 weight clamp, the non-finite weight arm, the
            // leverage clamp) surfaces a message; this one now does too.
            console.warn(
              "[ScenarioComposer] refused a dollar edit that yields no portfolio size",
              { ref, amount },
            );
            onRefuseEdit(
              "A scenario needs a size — zeroing the last funded strategy would leave nothing to allocate. Set another strategy's dollars first, or exclude this row instead.",
            );

            el.value = String(displayed);
            return;
          }
          // Both writes ride the SAME event handler, so React batches them into
          // one render and the pair lands atomically: no frame exists in which
          // the new weight is read against the old AUM.
          onSetManualAum(nextAum);
          // Review [8] follow-on — a SOLE constituent is already 100%, so the
          // resize alone expresses the edit and `handleWeightChange` would
          // refuse the (unchanged) 1.0 write with "A single constituent is
          // always 100%." — a banner for a gesture that in fact succeeded.
          // Skip the no-op write; a real weight move still goes through the one
          // weight-write path and still inherits every refusal it carries.
          const nextWeight = amount / nextAum;
          if (Math.abs(nextWeight - weightForRef(ref)) > 1e-9) {
            onSetWeight(ref, nextWeight);
          }
          el.value = String(displayed);
          return;
        }
        // BOOK mode — unchanged. THE one weight-write path. `scenarioAum > 0`
        // is still guaranteed here: the em-dash branch below relaxes only for
        // `bottomUpAum`, and that path returned above — so on this line the
        // guard is intact and no division by zero can reach handleWeightChange.
        onSetWeight(ref, amount / scenarioAum);
      } else {
        // Fail-loud + keep the previous value, mirroring handleWeightChange's
        // non-finite posture — never clamp to a number the allocator never
        // typed.
        console.warn(
          "[ScenarioComposer] refused an invalid dollar allocation",
          { ref, raw },
        );
        // Review [10] — and say so, for the same reason as the no-size arm.
        onRefuseEdit(
          "Invalid dollar allocation — enter a positive amount under $1,000,000,000,000. The previous value was kept.",
        );

      }
    }
    // Snap the text back to the DERIVED figure so the field can never display a
    // number the draft does not hold. Correct in both branches: when the commit
    // moves the derived dollar, the `key` remount replaces this with the fresh
    // defaultValue; when it does not move, `displayed` IS the post-commit value.
    el.value = String(displayed);
  };

  const renderDollarInput = (
    ref: string,
    labelText: string,
    weightValue: number,
    disabled: boolean,
  ) => {
    // AUM unset — an honest non-derivable state, the notionalText recipe: the
    // em-dash, never a silently disabled input and never a fabricated $0. The
    // title is duplicated into an sr-only span because a title alone is
    // unreachable by keyboard/touch and is not announced by every screen reader
    // (UI-SPEC §2). No division executes on this branch.
    // Review [8] — the em-dash is the honest state ONLY when the dollar figure
    // is genuinely non-derivable, i.e. in BOOK mode, where the portfolio's size
    // is custody's answer and a row's dollars cannot exist before it.
    //
    // In BOTTOM-UP (blank) mode the causality is the other way round: the row's
    // dollars are the INPUT and the portfolio's size is their sum, so a zero
    // AUM is not "unset, come back later" — it is the empty portfolio the
    // allocator is about to fill. Rendering the em-dash here made the bottom-up
    // path unreachable from a fresh blank scenario (`liveHoldingsSum` is 0 by
    // construction and nothing has been typed, so `scenarioAum` is 0 and EVERY
    // row rendered the em-dash): the allocator had to seed a Scenario AUM
    // top-down first — exactly the flow UAT-1 replaced. `bottomUpAumFor` needs
    // no non-zero AUM to work (the other rows contribute Σ w_j × 0 = 0, so the
    // first amount typed simply becomes the portfolio), and every division
    // below is by `nextAum`, never by this zero.
    if (!Number.isFinite(scenarioAum) || (scenarioAum <= 0 && !bottomUpAum)) {
      return (
        <span
          data-testid="scenario-constituent-usd-unset"
          title={AUM_UNSET_REMEDY}
          className="w-24 text-right font-mono text-xs text-text-muted"
        >
          —<span className="sr-only">{AUM_UNSET_REMEDY}</span>
        </span>
      );
    }
    // Display rounds to whole dollars (UI-SPEC); the rounded value is NEVER
    // written back — the stored weight changes only on a user edit, so a
    // re-render can never drift the draft.
    const displayed = Math.round(weightValue * scenarioAum);
    return (
      <>
        <label className="sr-only" htmlFor={`alloc-usd-${ref}`}>
          {labelText} allocation (USD)
        </label>
        <input
          // Re-key on the derived dollar: a weight or AUM change refreshes the
          // field, while keystrokes between commits are left alone (the
          // uncontrolled half of the composer's blur/Enter recipe — a controlled
          // mirror would fight the user mid-type).
          key={displayed}
          id={`alloc-usd-${ref}`}
          data-testid="scenario-constituent-dollar"
          type="number"
          min="0"
          step="1"
          inputMode="numeric"
          defaultValue={String(displayed)}
          disabled={disabled}
          title="Amount in dollars = weight × scenario AUM. Commits on blur/Enter and back-computes the weight."
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitDollarInput(ref, e.target as HTMLInputElement, displayed);
            }
          }}
          onBlur={(e) => {
            commitDollarInput(ref, e.target, displayed);
          }}
          className="w-24 rounded border border-border bg-surface px-2 py-1 text-right font-mono text-xs disabled:opacity-50"
        />
      </>
    );
  };

  // WEIGHTS-03/04 (Phase 113) — the shared Target-max-DD row surface. ONE
  // definition, rendered identically into BOTH row types (per-key + added):
  // WEIGHTS-03 is per-row and Phase 112 gave both a leverage input.

  // The per-row mode toggle: Leverage (default) ⇄ Target max-DD. `data-mode`
  // exposes the current mode; disabled mirrors the row's inputs (excluded rows).
  const renderModeToggle = (
    ref: string,
    labelText: string,
    disabled: boolean,
  ) => {
    const isTarget = targetModeByRef[ref] === true;
    return (
      <button
        type="button"
        data-testid="scenario-leverage-mode-toggle"
        data-mode={isTarget ? "target" : "leverage"}
        aria-label={`${labelText} — input mode (currently ${
          isTarget ? "Target max-drawdown" : "Leverage"
        }); switch to ${isTarget ? "Leverage" : "Target max-drawdown"}`}
        disabled={disabled}
        onClick={() => onSetTargetMode(ref, !isTarget)}
        className="shrink-0 rounded border border-border bg-surface px-2 py-1 font-metric text-fixed-11 uppercase tracking-wider text-text-muted transition-colors hover:border-accent disabled:opacity-50"
      >
        {isTarget ? "Target DD" : "Leverage"}
      </button>
    );
  };

  // The Target-mode drawdown input (percent). Uncontrolled + solve-on-COMMIT
  // (blur / Enter) — never per keystroke (Pitfall 5). The title/label copy is
  // load-bearing: the target is THIS constituent's OWN standalone max drawdown
  // (the sleeve), not the portfolio's.
  const renderTargetInput = (
    ref: string,
    labelText: string,
    disabled: boolean,
  ) => (
    <>
      <label className="sr-only" htmlFor={`target-dd-${ref}`}>
        {labelText} target max drawdown (percent) — this constituent&apos;s own
        standalone drawdown, not the whole scenario&apos;s
      </label>
      <input
        id={`target-dd-${ref}`}
        type="number"
        step="0.1"
        min="0"
        max="100"
        disabled={disabled}
        title="Target this constituent's OWN standalone max drawdown (the sleeve, not the whole scenario). Commits on blur/Enter and back-solves the leverage."
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            const raw = (e.target as HTMLInputElement).value;
            // F2 — a blank field is "no target entered", not a 0% target: skip
            // the commit so Number("") === 0 never trips the out-of-range banner.
            // Real out-of-range values still commit and honestly refuse.
            if (raw.trim() !== "") onCommitTarget(ref, Number(raw));
          }
        }}
        onBlur={(e) => {
          const raw = e.target.value;
          // F2 — a benign focus→blur of an empty input is a no-op (no commit, no
          // error banner); real out-of-range values still commit and refuse.
          if (raw.trim() !== "") onCommitTarget(ref, Number(raw));
        }}
        className="w-16 rounded border border-accent bg-surface px-2 py-1 text-right font-mono text-xs disabled:opacity-50"
      />
    </>
  );

  // The honest solve-state line under the row controls (WEIGHTS-04). ok → the
  // COMPUTED full-book portfolio max-DD at the solved L (never "solved"); failure
  // → the reason copy + an em-dash where a derived value would sit (no fabricated
  // value, no semantic color on the dash — DESIGN.md Numbers Contract).
  const renderSolveState = (ref: string) => {
    if (targetModeByRef[ref] !== true) return null;
    // RT113-01 — an EXCLUDED row shows NO solve note. The mode toggle + target
    // input are DISABLED while excluded, so a lingering "Portfolio max-DD at N×"
    // note would strand a value computed for a book the row is no longer in
    // (e.g. +0.00% with a drawdown leg toggled out) that the user cannot clear or
    // refresh without re-including — the value-shaped ambiguity WEIGHTS-04 bars.
    // Inclusion mirrors the toggle's own predicate at both call sites
    // (draft.toggleByScopeRef[ref] !== false). Exclusion is REVERSIBLE, so the
    // transient twins are deliberately NOT cleared (the solved L persists via
    // leverageByRef): re-including reopens the gate and the note recomputes
    // against the live full-book DD (scenarioMetrics.max_drawdown) with the row
    // back in the book.
    if (draft.toggleByScopeRef[ref] === false) return null;
    const result = solveResultByRef[ref];
    if (!result) return null;
    if (result.ok) {
      return (
        <p
          data-testid="scenario-target-dd-portfolio-note"
          className="mt-2 text-fixed-11 text-text-muted"
        >
          <Term k="scenario">Scenario</Term> max-DD at {result.leverage.toFixed(2)}× (computed for the
          whole scenario):{" "}
          <span className="font-metric">
            {formatPercent(portfolioMaxDrawdown, 2)}
          </span>
        </p>
      );
    }
    return (
      <p
        data-testid="scenario-target-dd-state"
        className="mt-2 text-fixed-11 text-text-muted"
      >
        {solveReasonCopy(result)} <span className="font-metric">—</span>
      </p>
    );
  };
  // Whether ANY included row carries a non-1× leverage — gates the honest
  // leverage-invariance caveat (Sharpe/Sortino/Calmar do not shift with leverage).
  const perKeyIncludedLevered = perKeySources.some(
    (k) =>
      draft.toggleByScopeRef[k.id] !== false &&
      (leverageByRef[k.id] ?? 1) !== 1,
  );
  const addedIncludedLevered = draft.addedStrategies.some(
    (a) =>
      draft.toggleByScopeRef[a.id] !== false &&
      (leverageByRef[a.id] ?? 1) !== 1,
  );
  const anyLevered = perKeyIncludedLevered || addedIncludedLevered;
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      {/* No inner "Composition" heading: the enclosing CollapsibleSection summary
          ("Strategies & weights") is the single section label — a second synonym
          here double-labels the same content. No top margin on the card either:
          the list is the sole child inside the collapsible's <details> body, so
          spacing comes from the summary's border + mb-4, not a sibling-era mt-8. */}
      <ResponsiveTable label="Strategies and weights" className="@container">
      <ul className="grid grid-cols-1 gap-2 @3xl:min-w-max @3xl:grid-cols-none" data-testid="scenario-constituent-list">
        {/* CONSTIT-01/02/03 — per-key exchange sources as uniform constituent
            rows, interleaved ABOVE the added strategies in the ONE list. Same row
            anatomy as an added row: an include/exclude toggle (the shared
            toggleByScopeRef channel via onTogglePerKey), the source label, a
            provenance badge (api_verified by construction — a per-key unit IS a
            connected-exchange api-key), and the coverage chip. Final column
            anatomy per WEIGHTS-00 Route 1 / Option A (A1 locked 2026-07-17):
            {equity-share weight — editable, engine-unit-basis writer
            handleWeightChange} × {leverage — editable, handleLeverageChange
            clamp} → {notional — derived read-only, equity × L, informative only}.
            Both inputs key strictly by api_key_id (the engine unit id) — never a
            symbol/coin (Pitfall 3, CONSTIT-04 grep gate). A per-key source still
            has NO remove button (it is toggled, not removed). Per-coin holdings
            are NOT rendered — they live on the Holdings tab (CONSTIT-03). */}
        {/* 151/152 UAT (founder, 2026-08-07) — the PER-KEY column-label strip.
            This SUPERSEDES the 152 scope call that per-key rows "deliberately
            get none": on the founder's deribit book the row read `0.000` and
            `1` with nothing to say what either number was. Phase 152 declined a
            SHARED header because the two row types have different column sets
            (a per-key row has no dollar input and no remove button, so one strip
            would drift ~104px); the answer is a SECOND variant sized to THIS
            cluster — WEIGHT (w-20) · MODE (invisible-sizer) · LEV (w-16) ·
            NOTIONAL (w-20), no USD column and no trailing × spacer.

            Same recipe as `scenario-added-header` otherwise: the mono eyebrow,
            the row's horizontal inset without a rule, and aria-hidden (every
            control below already carries its own accessible name, so announcing
            the strip would double-label the group).

            Pitfall 3 carries over verbatim: the strip is sized for the DEFAULT
            Leverage mode. A row switched to Target max-DD injects an extra w-16
            drawdown sub-control and drifts the labels on THAT row only — do not
            "fix" per-row; a conditional header would relabel columns as the user
            toggles. */}
        {perKeySources.length > 0 && (
          <li
            aria-hidden="true"
            data-testid="scenario-perkey-header"
            className="mb-1 hidden border border-transparent px-3 @3xl:block"
          >
            <div className="flex w-full items-center justify-between gap-3">
              {/* Spacer over the name cluster — the labels describe the numeric
                  columns only. */}
              <span />
              <div className="flex items-center gap-2 font-mono text-fixed-10 uppercase tracking-[0.18em] text-text-muted">
                <span
                  data-testid="scenario-perkey-header-label"
                  className="w-20 text-right"
                >
                  WEIGHT
                </span>
                {/* MODE has no fixed width — the toggle is content-sized. The
                    invisible-sizer idiom reproduces the DEFAULT toggle's box
                    byte-for-byte (renderModeToggle's border/padding/type classes
                    around an invisible "Leverage") and overlays the label, so
                    the column cannot drift from the live control. */}
                <span className="relative shrink-0 rounded border border-transparent px-2 py-1 font-metric text-fixed-11 uppercase tracking-wider">
                  <span className="invisible">Leverage</span>
                  <span
                    data-testid="scenario-perkey-header-label"
                    className="absolute inset-0 flex items-center justify-center font-mono text-fixed-10 uppercase tracking-[0.18em] text-text-muted"
                  >
                    MODE
                  </span>
                </span>
                <span
                  data-testid="scenario-perkey-header-label"
                  className="w-16 text-right"
                >
                  LEV
                </span>
                <span
                  data-testid="scenario-perkey-header-label"
                  className="w-20 text-right"
                >
                  NOTIONAL
                </span>
              </div>
            </div>
          </li>
        )}
        {perKeySources.map((k) => {
          const included = draft.toggleByScopeRef[k.id] !== false;
          const { exchange, nickname, maskedTail } = dataSourceLabel(k);
          const labelText = nickname ?? maskedTail;
          const chipState: CoverageState | null = !included
            ? "manually-excluded"
            : coverageEligible[k.id]
              ? "in-blend"
              : null;
          return (
            <li
              key={k.id}
              data-scope-ref={k.id}
              data-testid="scenario-constituent-perkey"
              className={`flex flex-col gap-2 rounded-md border border-border p-3 ${
                included ? "" : "opacity-50 line-through"
              }`}
            >
              <div className="flex w-full flex-wrap @3xl:flex-nowrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap @3xl:flex-nowrap items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={included}
                  aria-label={`Include ${exchange} — ${labelText} in projection`}
                  onClick={() => onTogglePerKey(k.id)}
                  className={`flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    included ? "bg-accent" : "bg-border"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`h-4 w-4 rounded-full bg-white transition-transform ${
                      included ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </button>
                <span className="text-sm text-text-primary">
                  {exchange}
                  {" — "}
                  {nickname ? (
                    nickname
                  ) : (
                    <span className="font-mono text-text-muted">
                      {maskedTail}
                    </span>
                  )}
                </span>
                <TrustTierLabel trustTier="api_verified" className="shrink-0" />
                {chipState && (
                  <CoverageStateChip state={chipState} className="shrink-0" />
                )}
              </div>
              {/* WEIGHTS-01/02 — per-key weight + leverage inputs, mirroring the
                  added-row inputs exactly. WEIGHT (id `weight-<api_key_id>`, step
                  0.001, [0,1]): value shows the EFFECTIVE blend share
                  (blendShareByRef); an excluded row is absent from that map and
                  falls back to its PRESERVED stored weightOverride (Wave-0 pin
                  (d)). LEVERAGE (id `leverage-<api_key_id>`, step 0.1, [0,
                  MAX_LEVERAGE]): reuses leverageByRef + handleLeverageChange
                  VERBATIM (locked decision 4 — no new leverage map, no new
                  handler, no zod refine). Both disabled when excluded — no
                  onChange fires, so an excluded row never routes an edit. */}
              <div className="flex flex-wrap @3xl:flex-nowrap items-center gap-x-4 gap-y-2 @3xl:gap-2">
                <RowField label="Weight">
                  <label className="sr-only" htmlFor={`weight-${k.id}`}>
                    {labelText} weight
                  </label>
                  <input
                    id={`weight-${k.id}`}
                    type="number"
                    step="0.001"
                    min="0"
                    max="1"
                    value={(
                      blendShareByRef[k.id] ??
                      draft.weightOverrides[k.id] ??
                      0
                    ).toFixed(3)}
                    disabled={!included}
                    onChange={(e) => onSetWeight(k.id, Number(e.target.value))}
                    className="w-20 rounded border border-border bg-surface px-2 py-1 text-right font-mono text-xs disabled:opacity-50"
                  />
                </RowField>
                {/* WEIGHTS-03 — per-row mode toggle + (Target mode) drawdown
                    input. In Target mode the leverage input below is READ-ONLY
                    (never disabled — the derived L stays visible). */}
                {renderModeToggle(k.id, labelText, !included)}
                {targetModeByRef[k.id] === true &&
                  renderTargetInput(k.id, labelText, !included)}
                <RowField label="Leverage ×">
                  <label className="sr-only" htmlFor={`leverage-${k.id}`}>
                    {labelText} leverage
                  </label>
                  <input
                    id={`leverage-${k.id}`}
                    type="number"
                    step="0.1"
                    min="0"
                    max={MAX_LEVERAGE}
                    value={(leverageByRef[k.id] ?? 1).toString()}
                    disabled={!included}
                    readOnly={targetModeByRef[k.id] === true}
                    title="Leverage multiplier (1× = unlevered; excludes borrow cost)"
                    aria-label={`${labelText} leverage multiplier`}
                    onChange={(e) => onSetLeverage(k.id, Number(e.target.value))}
                    className="w-16 rounded border border-border bg-surface px-2 py-1 text-right font-mono text-xs disabled:opacity-50 read-only:bg-surface-muted read-only:text-text-muted"
                  />
                </RowField>
                {/* WEIGHTS-00 notional — DERIVED read-only text (equity × L),
                    never a weight input. Em-dash when non-derivable.
                    Phase 152 review WR-06 — the per-key half of the list now
                    explains its em-dash through the SAME renderer the added
                    rows use, with ITS cause-accurate sentence (an excluded key
                    reads "not in the blend", not "needs live book equity").
                    Before this, SCEN-04's explanation stopped halfway down the
                    list. */}
                <RowField label="Notional">
                  {renderNotional(k.id, labelText)}
                </RowField>
              </div>
              </div>
              {renderSolveState(k.id)}
            </li>
          );
        })}
        {draft.addedStrategies.length > 0 && (
          <>
            <li className="mt-2 px-1 text-xs uppercase tracking-wider text-text-muted">
              Strategies added · {draft.addedStrategies.length}
            </li>
            {/* Phase 152 SCEN-04 — the column-label strip. The founder's
                verbatim complaint was "What do the numbers actually mean?": the
                added row is five unlabelled numeric columns. ONE strip labels
                the group it aligns with (152-UI-SPEC Contract 3) — per-key rows
                deliberately get none, because post-151 they have neither a
                dollar input nor a remove button and a shared header would drift
                ~104px off their columns.

                aria-hidden: presentational only. Every control below already
                carries its own accessible name (sr-only <label> / aria-label),
                so announcing the eyebrow strip would double-label the whole
                group rather than add information.

                Pitfall 3 (accepted limitation, UI-SPEC Contract 3): the strip is
                sized for the DEFAULT Leverage mode. A row switched to Target
                max-DD injects an extra w-16 drawdown sub-control and drifts the
                labels on THAT row only — do not "fix" this per-row; a
                conditional header would relabel columns as the user toggles. */}
            <li
              aria-hidden="true"
              data-testid="scenario-added-header"
              // Reproduces the row's horizontal inset (rows are `p-3 border`, so
              // 12px padding + 1px border) without drawing a rule — vertical
              // spacing comes from the ul's gap-2 plus mb-1.
              className="mb-1 hidden border border-transparent px-3 @3xl:block"
            >
              <div className="flex w-full items-center justify-between gap-3">
                {/* Spacer over the name cluster — the labels describe the
                    numeric columns only. */}
                <span />
                <div className="flex items-center gap-2 font-mono text-fixed-10 uppercase tracking-[0.18em] text-text-muted">
                  <span
                    data-testid="scenario-added-header-label"
                    className="w-20 text-right"
                  >
                    WEIGHT
                  </span>
                  <span
                    data-testid="scenario-added-header-label"
                    className="w-24 text-right"
                  >
                    USD
                  </span>
                  {/* MODE has no fixed width — the toggle is content-sized. The
                      invisible-sizer idiom reproduces the DEFAULT toggle's box
                      byte-for-byte (renderModeToggle's border/padding/type
                      classes around an invisible "Leverage") and overlays the
                      label, so the column cannot drift from the live control. */}
                  <span className="relative shrink-0 rounded border border-transparent px-2 py-1 font-metric text-fixed-11 uppercase tracking-wider">
                    <span className="invisible">Leverage</span>
                    <span
                      data-testid="scenario-added-header-label"
                      className="absolute inset-0 flex items-center justify-center font-mono text-fixed-10 uppercase tracking-[0.18em] text-text-muted"
                    >
                      MODE
                    </span>
                  </span>
                  <span
                    data-testid="scenario-added-header-label"
                    className="w-16 text-right"
                  >
                    LEV
                  </span>
                  <span
                    data-testid="scenario-added-header-label"
                    className="w-20 text-right"
                  >
                    NOTIONAL
                  </span>
                  {/* Trailing spacer sized like the remove (×) button so every
                      label stays over its own column. */}
                  <span className="invisible rounded-md border border-transparent px-2 py-1 text-xs">
                    ×
                  </span>
                </div>
              </div>
            </li>
          </>
        )}
        {draft.addedStrategies.map((a) => {
          const enabled = draft.toggleByScopeRef[a.id] !== false;
          // CR-01 (Phase 112 review) — in a MIXED book (a SELECTED per-key engine
          // unit exists) show the NORMALIZED blend share so the added row reads the
          // SAME basis the per-key rows do (both are engine units renormalized to
          // sum 1); a raw `weightOverrides` value would display a different basis
          // than the per-key rows even before an edit. Added-only keeps the raw
          // value byte-identical — the zero-size / clamp gates and their tests read
          // it. RT-02 (Phase 112 red team): switch on the SHARED `mixedPerKeyBook`
          // (the exact edit-path condition), NOT `perKeySources.length > 0` — the
          // latter stayed true when every per-key source was excluded, so the
          // display showed a normalized 1.000 while the edit path stored the raw
          // typed value (a controlled-input desync).
          const weight = mixedPerKeyBook
            ? (blendShareByRef[a.id] ?? draft.weightOverrides[a.id] ?? 0)
            : (draft.weightOverrides[a.id] ?? 0);
          // Phase 58 COVERAGE-02 + Phase 147 SCEN-01 — the row's ONE chip,
          // derived (NOT re-computed) from the row's `enabled` (the `selected`
          // axis), the SERVER-derived `series_state`, and the threaded
          // `coverageEligible` map. Precedence is locked by 147-UI-SPEC §2 and a
          // row is never double-labelled:
          //   enabled === false            → manually-excluded  (user intent is the
          //                                  most recent + most explicit signal)
          //   series_state "computing"     → syncing
          //   series_state "empty"         → no-series
          //   coverageEligible             → in-blend
          // Series availability outranks coverage because a row with no series
          // is not "outside the window" — it has nothing to place in a window.
          // The enabled-but-not-eligible (auto-excluded, amber) state is rendered
          // by its own group + Plan 02 — no chip here for it, so the main list
          // never mislabels an outside-window row as in-blend.
          const seriesState = addedSeriesStateByRef[a.id] ?? "available";
          const chipState: CoverageState | null = !enabled
            ? "manually-excluded"
            : seriesState === "computing"
              ? "syncing"
              : seriesState === "empty"
                ? "no-series"
                : coverageEligible[a.id]
                  ? "in-blend"
                  : null;
          // Phase 152 SCEN-03 — the row's in-memory metrics + whether BOTH are
          // missing (the only state that earns the absence NOTE; a single miss
          // is an em-dash beside its live sibling).
          const metrics = addedMetricsByRef[a.id] ?? {
            cagr: null,
            sharpe: null,
            state: "pending" as AddedMetricsState,
            ...UNKNOWN_CONSTITUENT_FIGURE,
          };
          const metricsAbsent = metrics.cagr == null && metrics.sharpe == null;
          // 164.6.6.2 plan 11 (D-12, UI-SPEC E1/E2/E5) — the unit this row's own
          // figures are in. null (USD) renders none of the chip, the eyebrow
          // suffix or the blend line.
          const unit = addedReturnsUnitByRef[a.id] ?? null;
          // SFH-1 — a native leg whose BTC price could not be read blends as []
          // and is left out; the row must say so, not claim it is blended.
          const nativeUnpriced =
            unit != null && addedNativeUnpricedByRef[a.id] === true;
          // Phase 162 HONEST-05 (UI-SPEC C-4) — the note is a CLAIM about this
          // strategy ("it has no computed metrics"), so it may only render once
          // the answer is in, and only when the answer came from a request that
          // actually REACHED the strategy. All three states render the same two
          // em-dashes — the honest render of "unknown" — and differ only in what
          // they are entitled to say underneath:
          //   pending      → nothing (the claim must not flash on every add)
          //   settled      → the strategy has no computed metrics
          //   unavailable  → we could not load them (says nothing about the
          //                  strategy: the fetch never observed it)
          const metricsAbsentSettled =
            metricsAbsent && metrics.state === "settled";
          // Gated on `metricsAbsent` too, so this note can never appear beside a
          // live figure. It cannot today — an "unavailable" entry carries no
          // pair — but the note's wording ("could not load metrics") would be
          // false next to one, and a render guard is cheaper than the assumption.
          const metricsUnavailable =
            metricsAbsent && metrics.state === "unavailable";
          // Phase 237 / FACT-02 (UI-SPEC S8) — the Updating line is a claim about
          // the figures ABOVE it ("these are from the last completed
          // computation"), so it needs figures to qualify: it never renders
          // beside the absent or unavailable notes, which say there are none.
          const analyticsUpdating =
            addedAnalyticsUpdatingByRef[a.id] === true &&
            !metricsAbsentSettled &&
            !metricsUnavailable;
          const detailOpen = expandedAddedId === a.id;
          return (
            <li
              key={a.id}
              data-scope-ref={a.id}
              data-testid="scenario-constituent-added"
              data-series-state={seriesState}
              // Phase 152 SCEN-03 — POINTER AMPLIFICATION (152-UI-SPEC Contract
              // 2). The keyboard-reachable affordance is the strategy-name
              // BUTTON below; this handler only widens the pointer target to the
              // whole row. Deliberately NO role="button"/tabIndex on the li —
              // that would nest the toggle, five inputs and the remove button
              // inside an interactive role (an a11y violation), which is exactly
              // why HoldingsTable's `<tr onClick>` idiom is NOT mirrored here.
              // Every interactive descendant stops propagation (three sites:
              // the name button, the include/exclude switch, and the
              // control-cluster wrapper) so a click on a control never toggles.
              onClick={() => toggleAddedDetail(a.id)}
              className={`flex flex-col gap-2 rounded-md border border-border p-3 ${
                enabled ? "" : "opacity-50 line-through"
              }`}
            >
              <div className="flex w-full flex-wrap @3xl:flex-nowrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap @3xl:flex-nowrap items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Toggle ${a.name} on/off in scenario`}
                  // Phase 152 SCEN-03 (checker B-2) — the include/exclude switch
                  // is an EXCLUDED control, but it lives in this LEFT cluster,
                  // outside the control-cluster stopPropagation wrapper below.
                  // Without its own stop, excluding a row would also expand it.
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggle(a.id);
                  }}
                  className={`flex h-5 w-9 items-center rounded-full transition-colors ${
                    enabled ? "bg-accent" : "bg-border"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`h-4 w-4 rounded-full bg-white transition-transform ${
                      enabled ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </button>
                {/* Phase 152 SCEN-03 — the name is the DETAIL AFFORDANCE. A real
                    <button> (not a div with role/tabIndex) so Enter and Space
                    activate it natively and the expanded/collapsed state is
                    announced through aria-expanded + aria-controls. */}
                <button
                  type="button"
                  aria-expanded={detailOpen}
                  aria-controls={`scenario-detail-${a.id}`}
                  onClick={(e) => {
                    // stopPropagation FIRST (checker B-1). This button sits in
                    // the row's LEFT cluster, OUTSIDE the control-cluster
                    // wrapper, so its click bubbles to the li's pointer
                    // amplification handler — which runs the SAME functional
                    // toggle. Without this line one click toggles twice and nets
                    // to a no-op: the panel would never open by pointer OR by
                    // keyboard, since a native button dispatches click for
                    // Enter/Space. Stopping here (rather than gating the li
                    // handler on event.target) keeps the li handler a one-liner
                    // with no DOM introspection to drift.
                    e.stopPropagation();
                    toggleAddedDetail(a.id);
                  }}
                  className="truncate text-left text-sm text-text-primary transition-colors hover:text-accent"
                >
                  {a.name}
                </button>
                {/* CONSTIT-02 — per-row provenance badge (api_verified / csv /
                    self_reported / composite). Null → no badge (honest absence). */}
                <TrustTierLabel
                  trustTier={addedProvenanceByRef[a.id] ?? null}
                  className="shrink-0"
                />
                {/* 164.6.6.2 plan 11 (D-09, UI-SPEC E1) — the unit is a persistent
                    identity fact about the strategy, so it sits with the other
                    identity facts: after provenance, before ownership and before
                    coverage state. Null (USD) renders zero nodes. */}
                <ReturnsUnitChip unit={unit} className="shrink-0" />
                {/* Phase 152 SCEN-02 — ownership is a persistent FACT, so it
                    wears the rounded-md badge family (the uppercase rounded-sm
                    family next to it is DERIVED state that changes on its own;
                    ownership never does). Placed after provenance and the unit
                    chip, and before coverage: identity facts first, derived
                    state last.

                    The gate is `=== true`, never `!== false` and never bare
                    truthiness. `false`, `null` and an ABSENT key are three
                    different wire shapes — a legacy persisted draft written
                    before 152-02 declared the field carries no `isOwn` at all,
                    and a `!== false` gate would decorate every one of those
                    rows with a claim the wire never made. Absence is honest;
                    such rows go un-marked until the strategy is added again
                    from Browse, whose dedupe branch backfills the bit
                    (scenario-state.ts `addStrategyBrowse`). Review WR-01: that
                    branch used to return the draft untouched, so this sentence
                    named a refresh path that did not exist and a pre-152 draft
                    stayed chip-less permanently. An ABSENT bit on the incoming
                    payload still backfills nothing (CONTEXT lock: never
                    fabricate ownership).

                    Same YoursChip component the browse drawer renders (152-04)
                    — one recipe, so the two surfaces cannot drift. */}
                {a.isOwn === true && (
                  <YoursChip
                    data-testid={`scenario-yours-${a.id}`}
                    className="shrink-0"
                  />
                )}
                {chipState && (
                  <CoverageStateChip state={chipState} className="shrink-0" />
                )}
              </div>
              {/* Phase 152 SCEN-03 — the ONE stopPropagation wrapper over the
                  control cluster (152-UI-SPEC Contract 2): weight input, dollar
                  input, mode toggle, target input, leverage input and the remove
                  button all sit inside it, so editing a number never expands the
                  row. Deliberately one wrapper rather than six per-control
                  handlers — a per-control list is a set someone forgets to
                  extend when a seventh control lands. */}
              <div
                className="flex flex-wrap @3xl:flex-nowrap items-center gap-x-4 gap-y-2 @3xl:gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                <RowField label="Weight">
                  <label className="sr-only" htmlFor={`weight-${a.id}`}>
                    {a.name} weight
                  </label>
                  <input
                    id={`weight-${a.id}`}
                    type="number"
                    step="0.001"
                    min="0"
                    max="1"
                    value={weight.toFixed(3)}
                    disabled={!enabled}
                    onChange={(e) => onSetWeight(a.id, Number(e.target.value))}
                    className="w-20 rounded border border-border bg-surface px-2 py-1 text-right font-mono text-xs disabled:opacity-50"
                  />
                </RowField>
                {/* AUM-01 — the same weight, expressed in dollars. Routes back
                    through onSetWeight (handleWeightChange), so every guard is
                    inherited; em-dash when AUM is unset. */}
                <RowField label="USD">
                  {renderDollarInput(a.id, a.name, weight, !enabled)}
                </RowField>
                {/* WEIGHTS-03 — per-row mode toggle + (Target mode) drawdown
                    input; the leverage input below goes READ-ONLY in Target mode
                    (never disabled — the derived L stays visible). */}
                {renderModeToggle(a.id, a.name, !enabled)}
                {targetModeByRef[a.id] === true &&
                  renderTargetInput(a.id, a.name, !enabled)}
                <RowField label="Leverage ×">
                  <label className="sr-only" htmlFor={`leverage-${a.id}`}>
                    {a.name} leverage
                  </label>
                  <input
                    id={`leverage-${a.id}`}
                    type="number"
                    step="0.1"
                    min="0"
                    max={MAX_LEVERAGE}
                    value={(leverageByRef[a.id] ?? 1).toString()}
                    disabled={!enabled}
                    readOnly={targetModeByRef[a.id] === true}
                    title="Leverage multiplier (1× = unlevered; excludes borrow cost)"
                    aria-label={`${a.name} leverage multiplier`}
                    onChange={(e) => onSetLeverage(a.id, Number(e.target.value))}
                    className="w-16 rounded border border-border bg-surface px-2 py-1 text-right font-mono text-xs disabled:opacity-50 read-only:bg-surface-muted read-only:text-text-muted"
                  />
                </RowField>
                {/* WEIGHTS-00 notional — DERIVED read-only text (equity × L),
                    never a weight input. Em-dash when non-derivable.
                    Phase 152 SCEN-04 — the em-dash branch explains itself: the
                    title names the ACTUAL cause (review CR-01: one sentence per
                    cause, not one sentence for all three) and is duplicated into
                    an sr-only span. Same renderer as the per-key rows above. */}
                <RowField label="Notional">
                  {renderNotional(a.id, a.name)}
                </RowField>
                <button
                  type="button"
                  aria-label="Remove from scenario"
                  onClick={() => onRemoveAdded(a.id)}
                  className="rounded-md border border-border px-2 py-1 text-xs text-text-muted hover:border-negative hover:text-negative"
                >
                  ×
                </button>
              </div>
              </div>
              {/* Phase 152 SCEN-03 — the inline detail panel. Mounted INSIDE the
                  row li, directly below the main row line, behind an interior
                  hairline (152-UI-SPEC Contract 2's host anatomy: the li already
                  supplies bg-surface + p-3, so the panel adds only the rule and
                  its own top padding — a data panel, not a nested card).

                  Everything it shows is ALREADY IN MEMORY. CONTEXT locks NO new
                  fetches this phase, which is why there is no loading state and
                  no error state here: by construction there is nothing to load
                  and nothing that can fail. Absence is rendered honestly instead
                  — an em-dash per field, or the metrics note when BOTH figures
                  are missing.

                  Its own stopPropagation is a deliberate addition beyond
                  UI-SPEC's enumerated exclusions: the panel is new DOM inside a
                  clickable li, and a panel that collapses when you click its own
                  content (selecting a figure to copy, say) defeats its purpose.
                  The factsheet link inside it stays clickable — stopping
                  propagation does not prevent the default navigation. */}
              {detailOpen && (
                <div
                  id={`scenario-detail-${a.id}`}
                  data-testid={`scenario-detail-${a.id}`}
                  className="mt-2 border-t border-border pt-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <div className="flex items-center gap-2">
                      <span className={DETAIL_EYEBROW}>PROVENANCE</span>
                      <span
                        data-testid={`scenario-detail-provenance-${a.id}`}
                        className="inline-flex items-center text-xs text-text-muted"
                      >
                        {/* TrustTierLabel renders NOTHING for a null tier, so a
                            bare mount would leave a labelled empty space — which
                            reads as a rendering bug, not as absence. The panel
                            writes the em-dash itself. */}
                        {addedProvenanceByRef[a.id] != null ? (
                          <TrustTierLabel
                            trustTier={addedProvenanceByRef[a.id]}
                            className="shrink-0"
                          />
                        ) : (
                          "—"
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={DETAIL_EYEBROW}>MARKETS</span>
                      <span
                        data-testid={`scenario-detail-markets-${a.id}`}
                        className="text-xs text-text-primary"
                      >
                        {a.markets.length > 0 ? a.markets.join(" · ") : "—"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={DETAIL_EYEBROW}>TYPES</span>
                      <span
                        data-testid={`scenario-detail-types-${a.id}`}
                        className="text-xs text-text-primary"
                      >
                        {a.strategy_types.length > 0
                          ? a.strategy_types.join(" · ")
                          : "—"}
                      </span>
                    </div>
                    {/* Phase 162 / HONEST-05 (UI-SPEC C-4) — the metric pair
                        renders ALWAYS, in every one of C-4's five states. Both
                        formatters return "—" for null, so a half-known row shows
                        its live figure beside a dash and a wholly-unknown row
                        shows two dashes — never a fabricated 0.00, and never an
                        inline toFixed.

                        It used to be hidden entirely when both were null, which
                        was defensible only while that state was permanent and
                        the note was the whole answer. Now the pair fills in
                        after a lazy fetch, so the eyebrows have to be there
                        BEFORE it settles or the panel would visibly reflow the
                        moment the answer arrived — and, worse, the pre-settle
                        row would render no metric affordance at all while
                        claiming nothing, leaving the user unable to tell "still
                        loading" from "nothing to show". Two dashes say
                        "unknown", which is the true statement in both. */}
                    {(
                      <>
                        {/* Founder 2026-12-30: a strategy under one year has no CAGR on any page. */}
                        {!isUnderOneYear(metrics.figureRecord) && <div className="flex items-center gap-2">
                          {/* UI-SPEC E2 — the value is this strategy's OWN stored
                              CAGR, in its own unit; the eyebrow says so. The
                              literal is upper-case (DETAIL_EYEBROW voice). */}
                          <span className={DETAIL_EYEBROW}>
                            {withUnit("CAGR", unit).toUpperCase()}
                          </span>
                          <span
                            data-testid={`scenario-detail-cagr-${a.id}`}
                            // C-4 / Numbers Contract: a real magnitude reads in
                            // primary ink (sign-only colour rule — never green
                            // for positive); an em-dash is muted, because a
                            // missing value must not compete with a present one.
                            className={`font-mono text-xs tabular-nums ${
                              gatedValue(metrics.cagr, metrics.figureState) == null
                                ? "text-text-muted"
                                : "text-text-primary"
                            }`}
                          >
                            {constituentCell(metrics.cagr, metrics, (v) => formatPercent(v, 1))}
                          </span>
                        </div>}
                        <div className="flex items-center gap-2">
                          <span className={DETAIL_EYEBROW}>SHARPE</span>
                          <span
                            data-testid={`scenario-detail-sharpe-${a.id}`}
                            className={`font-mono text-xs tabular-nums ${
                              gatedValue(metrics.sharpe, metrics.figureState) == null
                                ? "text-text-muted"
                                : "text-text-primary"
                            }`}
                          >
                            {constituentCell(metrics.sharpe, metrics, (v) => formatNumber(v, 2))}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                  {/* UI-SPEC E5 (D-18) — how a native-unit row enters the blend.
                      Directly below the CAGR / SHARPE pair; neutral, never
                      amber (a denomination is a steady fact, not a warning).
                      Composed from the unit so the next unit adds no copy. */}
                  {unit != null && !nativeUnpriced && (
                    <div className="mt-2">
                      <p
                        className="text-xs text-text-muted"
                        data-testid={`scenario-detail-usd-blend-${a.id}`}
                      >
                        {`Blended in USD at the daily ${unit} price.`}
                      </p>
                    </div>
                  )}
                  {/* SFH-1 (164.6.6.2 review) — same slot, same muted voice,
                      swapped in when the leg could not be priced. It is a
                      steady fact about the data, not a warning, so no amber.
                      The row's own weight stays editable; it simply
                      contributes nothing until a price source exists. */}
                  {nativeUnpriced && (
                    <div className="mt-2">
                      <p
                        className="text-xs text-text-muted"
                        data-testid={`scenario-detail-usd-unpriced-${a.id}`}
                      >
                        {`No ${unit} price available, so this strategy is left out of the USD blend.`}
                      </p>
                    </div>
                  )}
                  {/* Phase 237 / FACT-02 (UI-SPEC S8) — a held re-run: the row
                      shows its stored figures and says they are the last
                      completed computation. Same slot and muted voice as the
                      notes around it, AFTER the unpriced note, and never beside
                      the absent / unavailable notes (see `analyticsUpdating`). */}
                  {analyticsUpdating && (
                    <p
                      className="mt-2 text-xs text-text-muted"
                      data-degrade-id="scenario.analytics-updating"
                      data-testid={`scenario-detail-analytics-updating-${a.id}`}
                    >
                      {ANALYTICS_UPDATING_LINE}
                    </p>
                  )}
                  {/* BOTH missing AND settled → one sentence that names the
                      remedy, instead of two dashes that name nothing.

                      Phase 162 / HONEST-05 — the copy CHANGED, because the old
                      copy stopped being true here. It read "Metrics not
                      available in the composer" and its comment called this the
                      panel's PERMANENT metrics statement: at the time, a
                      drawer-added leg's pair really was structurally
                      unreachable — `addedStrategyMetadataLookup` sourced
                      cagr/sharpe from the BOOK payload alone and the lazy
                      /api/strategies/[id]/returns route did not serve them.
                      This phase widened that route to co-serve the pair from
                      the same row, so a drawer-added leg with computed
                      analytics now renders real figures. A note still claiming
                      the composer cannot show metrics would be a lie sitting
                      next to the fix.

                      What remains true is narrower and belongs to the STRATEGY,
                      not the surface: this row has no computed metrics (no
                      analytics row, or a run that did not finish — the route
                      withholds those under isRankableAnalyticsRow). The
                      factsheet remedy is real and always resolves (OWN-02).

                      Gated on `metricsAbsentSettled`, never bare
                      `metricsAbsent`: an in-flight fetch has the same two nulls
                      and must not be described, and NEITHER may a failed one —
                      see the sibling note below (C-4). */}
                  {closedByRef[a.id] && (
                    <p className="mt-2 text-xs text-text-muted">
                      This strategy is no longer published.
                    </p>
                  )}
                  {metricsAbsentSettled && !closedByRef[a.id] && (
                    <p className="mt-2 text-xs text-text-muted">
                      No computed metrics for this strategy — open the factsheet
                      for detail.
                    </p>
                  )}
                  {/* The SEAM-fault note (Phase 162 silent-failure audit).

                      Same slot, same muted treatment, same single-note
                      discipline — and deliberately a DIFFERENT sentence,
                      because the sentence above is a claim about the strategy
                      and this row has no standing to make it. What reached here
                      is a non-ok response (our own route returns 500 from its
                      select-error arm), a network throw, or a malformed body:
                      the app failed to ASK, and never observed the strategy at
                      all.

                      This is the fix for a measured falsehood, not a
                      hypothetical: with PostgREST wedged — a recurring failure
                      mode on this stack — an allocator dragging in three
                      strategies was told all three have no computed metrics,
                      then found full CAGR and Sharpe on each factsheet one
                      click away. We told them something false about someone
                      else's track record, on a money surface.

                      So the copy attributes NOTHING: no cause, no claim about
                      the strategy's analytics, and no invitation to conclude
                      anything from the em-dashes. "Right now" is the only
                      inference offered, and it is the one that is true — the
                      remove + re-add retry (WR-01) really does re-fire the
                      fetch. No red: a failure to load is still absence, and
                      absence is not an error (DESIGN.md gates). */}
                  {metricsUnavailable && !closedByRef[a.id] && (
                    <p className="mt-2 text-xs text-text-muted">
                      We could not load metrics for this strategy right now.
                    </p>
                  )}
                  {/* The panel's single action and its only accent element
                      (152-UI-SPEC Contract 2: the link is the focal point,
                      everything above it is context leading to it). Access
                      control lives server-side in the factsheet's own two-lane
                      selection — this is an href for an id the viewer's draft
                      already contains, never a disclosure. */}
                  {!closedByRef[a.id] && (
                    <Link
                      href={buildFactsheetHref(a.id, { key: "allocations" })}
                      className="mt-3 inline-block text-sm text-accent transition-colors hover:text-accent-hover"
                    >
                      View factsheet →
                    </Link>
                  )}
                </div>
              )}
              {/* Phase 147 / SCEN-01 — the excluded-from-blend note, keyed off
                  the SAME chipState as the chip so a row carries exactly one
                  signal (a manually-excluded row says "Excluded" and stops —
                  the note would be a second, competing explanation).
                  Chip-then-note reads as a complete sentence: what the state is,
                  then what it means for the blend. The syncing note carries a
                  polite live region because it resolves on its own without any
                  user action (DESIGN-05); the terminal note does NOT — an idle
                  live region on every no-series row is announcement spam. */}
              {chipState === "syncing" && (
                <p
                  role="status"
                  aria-live="polite"
                  data-testid="scenario-series-state-note"
                  data-degrade-id="scenario.series-syncing"
                  className="text-fixed-11 font-medium text-warning"
                >
                  First metrics arrive in ~10–15 min — not in the blend yet
                </p>
              )}
              {chipState === "no-series" && (
                <p
                  data-testid="scenario-series-state-note"
                  className="text-fixed-11 font-medium text-text-muted"
                >
                  No return series available — not in the blend
                </p>
              )}
              {renderSolveState(a.id)}
            </li>
          );
        })}
      </ul>
      </ResponsiveTable>
      {/* WEIGHTS-00 honesty caveat (A1 locked) — leverage scales return, vol and
          max drawdown but the risk-adjusted ratios and correlation are
          leverage-INVARIANT (no borrow cost modeled). Mirrors the
          Diversification subtitle precedent; renders ONLY when a selected row is
          levered so the surface never implies leverage improves Sharpe. */}
      {anyLevered && (
        <p
          data-testid="scenario-leverage-invariance-note"
          className="mt-3 text-xs text-text-muted"
        >
          Leverage scales return, volatility and max drawdown. Risk-adjusted
          ratios (Sharpe, Sortino, Calmar) and correlation do not shift with
          leverage — borrow cost is not modeled.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ResetConfirmationModal — sub-component
// ---------------------------------------------------------------------------

interface ResetConfirmationModalProps {
  onConfirm: () => void;
  onCancel: () => void;
}

function ResetConfirmationModal({
  onConfirm,
  onCancel,
}: ResetConfirmationModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-modal-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15,23,42,0.32)",
        zIndex: 200,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: 480,
          maxWidth: "96vw",
          background: "var(--color-surface, white)",
          borderRadius: 8,
          padding: 24,
          boxShadow: "0 12px 32px rgba(0,0,0,0.18)",
        }}
      >
        <h3
          id="reset-modal-title"
          className="text-lg font-semibold text-text-primary"
        >
          Discard your scenario draft?
        </h3>
        <p className="mt-2 text-sm text-text-secondary">
          This reinitializes the scenario from your current live holdings. Any
          added strategies and their weight / leverage changes in the draft will
          be lost. This can&apos;t be undone.
        </p>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            className="rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary hover:border-accent hover:text-text-primary"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-md bg-negative px-4 py-1.5 text-sm font-medium text-white hover:bg-negative/90"
            style={{ background: "var(--color-negative, #DC2626)" }}
          >
            Discard draft
          </button>
        </div>
      </div>
    </div>
  );
}
