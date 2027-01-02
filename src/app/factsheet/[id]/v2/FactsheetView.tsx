"use client";

import React, { type ReactNode } from "react";
import dynamic from "next/dynamic";
import { revokeFailure } from "@/lib/share-revoke-failure";
import type { FactsheetPayload, FactsheetUsdView, RollWindowPick } from "@/lib/factsheet/types";
import { COMPARATOR_CALENDARS } from "@/lib/factsheet/align";
import { flatLegReason, jointScope, jointSessionsNote, pairedFloorReason } from "@/lib/factsheet/joint";
import { ROLL_WINDOW_6MO, ROLL_WINDOW_90D } from "@/lib/factsheet/rolling";
// Phase 163 / HONEST-08 — the SERIES ladder (3d/7d) is shared with the
// discovery-list badge, which must judge the same fact about the same rows.
// WR-06-UTC — and the future ALLOWANCE for the series arm, for the same
// reason: two bucketers judge one fact, so the number lives in one file.
import {
  coveredSeriesEnd,
  SERIES_FRESH_DAYS,
  SERIES_STALE_DAYS,
  SERIES_END_FUTURE_ALLOWANCE_DAYS,
} from "@/lib/freshness";
import {
  ReconstructedRangeLines,
  TradeFetchLineView,
  UnrecoveredGapLines,
  formatIsoDate,
} from "../trade-fetch-lines";
import { TrustTierLabel } from "@/components/strategy/TrustTierLabel";
import { sourceTier } from "@/lib/design-tokens/trust-tier";
import { ContactPointerText } from "@/components/contact/ContactPointerText";
import { contactHref } from "@/lib/contact";
import { OwnershipTag } from "@/components/strategy/OwnershipTag";
import { ReturnsUnitChip } from "@/components/strategy/ReturnsUnitChip";
import { PeerRanksSection, hasPeerRanks } from "@/components/strategy/PeerRanksSection";
import { formatCloseDay, formatUnpricedDays, withUnit } from "@/lib/factsheet/returns-unit";
import {
  unitSwitchEstimatedNote,
  unitSwitchLeverageReason,
  unitSwitchMastheadLine,
  unitSwitchSegmentsUnavailableNote,
  unitSwitchUnpricedNote,
  unitSwitchWithheldNote,
  type UnitSegmentsView,
  type UnitSwitchView,
} from "@/lib/factsheet/unit-segments";
import {
  TINY_BASE_FLOOR_BTC,
  TINY_BASE_FLOOR_USD,
  TINY_BASE_PERCENT,
  TINY_BASE_ALL_TIME_FROM,
  TINY_BASE_WINDOW_DAYS,
} from "@/lib/tiny-base-flag";
// Phase 164 (SHARE-04) — THE ONE SHARE PREDICATE, shared with the other two
// affordance sites (the strategies page and discovery detail, both of which go
// through `ShareableLink` in the same module). Importing the decision rather
// than restating it is what makes "one predicate, three sites" a fact a grep can
// check instead of a promise in a comment.
import {
  shareAffordanceMode,
  mintShareUrl,
  copyTextBounded,
  type ShareAffordanceMode,
} from "@/components/strategy/ShareableLink";
import type { CapitalOwnership } from "@/lib/capital-ownership";
import { FactsheetProvider, useActiveComparator, useComparator, useDisplay, usePayload, useToggles, useXRange } from "./factsheet-context";
import { UnitViewProvider, useUnitView } from "./unit-view";
import { BasisProvider, useBasis, useBasisMetrics, useBasisOrCash, useBasisSeriesView, useWindowedView, resolveRangeScope, useAppliedLeverage, leverageApplies, leverageEligibleFor, mtmDisabledReasonCopy, mtmReasonTone, smoothedDisabledReasonCopy, type Basis } from "./basis-context";
// Phase 90.5 (LEV-01, D1/D2) + Phase 107 (LEV-BB): ephemeral single-key leverage.
// LeverageProvider wraps the body (transparent to GUARD-02); useLeverage drives the
// ControlBar input AND the KpiStrip's levered-view gate. The KpiStrip now reads the
// leverage-composed useBasisSeriesView (plan 01), so the derived metrics hooks are gone.
import { LeverageContext, LeverageProvider, useLeverage } from "./leverage-context";
/**
 * 151 UAT — the shared CONTRACT ceiling (`MAX_LEVERAGE`, src/lib/leverage.ts)
 * was raised 10 → 200 for the Scenario Composer's strategy rows, which is what
 * the founder asked for. This PUBLIC, anonymous what-if projection was NOT in
 * that ask, so it keeps its own, narrower input bound.
 *
 * That direction is the safe one and only that direction: the sanitizer's
 * ceiling stays the WIDEST bound in the system, so nothing a viewer can set
 * here is ever silently reduced on read. (Do not invert this — a surface bound
 * ABOVE the contract ceiling would be silently truncated by `sanitizeLeverage`.)
 *
 * 151 review A6 — the constant is IMPORTED from the contract module rather than
 * declared here, because a module-private literal made that ordering rule
 * unenforceable: `leverage.test.ts` now pins
 * `FACTSHEET_MAX_LEVERAGE <= MAX_LEVERAGE` directly. The value is unchanged, so
 * this surface's behaviour and copy are byte-identical.
 */
import { FACTSHEET_MAX_LEVERAGE } from "@/lib/leverage";
import { formatDay } from "@/lib/utils";
import { SegmentedControl } from "@/components/strategy-v2/SegmentedControl";
import { Term, PlainTerms } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";
import { SMOOTHED_MTM_UI_ENABLED } from "@/lib/closed-sets";
import { HEADLINE_BASIS_SMOOTHED } from "@/lib/factsheet/headline-basis";
import { ComparatorPicker } from "./ComparatorPicker";
import { TimeSeriesChart } from "./TimeSeriesChart";
import { HistogramChart } from "./HistogramChart";
import {
  MetricsColumn,
  type MetricsPart,
  RangeEyebrow,
  comparatorPartialThrough,
  headlineCoverageNote,
  headlineNoteColor,
  headlineBenchSource,
  headlineNoteGlyph,
  isHeadlineWithheld,
  isRangeWithheld,
  useFullHistoryWithheld,
  windowCoverageNote,
} from "./MetricsColumn";
import { StreakDistributionPanel } from "./AnalyticalPanels";
import { TradesAndPositionsPanel } from "./TradesAndPositionsPanel";
import { ExposureAndGreeksPanel } from "./ExposureAndGreeksPanel";
import { EndOfYearBarsPanel, QuantileBoxPlotPanel, CorrelationStripPanel, CorrelationsMatrixPanel } from "./DistributionPanels";
import { MasterBrush } from "./MasterBrush";
import { StressWindowsPanel } from "./StressWindowsPanel";
import { CollapsibleSection, COLLAPSIBLE_OPEN_ALL_EVENT } from "@/components/ui/CollapsibleSection";
import { LazyMount } from "./LazyMount";
import { SignaturesSection } from "./SignaturePanels";
import { CrossSignaturesSection } from "./CrossSignaturePanels";
import { AdvancedDisclosure } from "./AdvancedDisclosure";
import { relativeFiguresShown } from "./benchmark-joint-state";
import { CHART_HINT_ID, ChartHint, ChartHintContext } from "./chart-hint";
import { buildTearsheetHref } from "@/lib/factsheet/origin";
// IMPORTANT-1/FINDING-8 (b06-codereview/silentfailure): Import the single-source
// formatters from format.ts so FactsheetView uses the same implementation that
// the audit tests cover. The private pct/pctSigned/num copies below were
// equivalent today but divergences would silently escape test coverage.
import { documentStamp, pct, ratio as num } from "./format";
// Phase 164.6.6.3.3 (plan 09, B1-B6, UI-SPEC 3.4): the strip's five toned cells take their
// printed sign and tone from the value rounded to the cell's precision, the same helper
// the OG share card uses, so the two surfaces print and colour a rounded zero alike.
import {
  formatRatio,
  formatSignedPercent,
  formatUnsignedPercent,
  percentTone,
} from "@/lib/factsheet/display-sign";

/**
 * Code-split the heatmap panels off the initial route bundle: next/dynamic
 * creates a separate chunk that the client only fetches when the component is
 * about to render.
 *
 * ssr:false is safe because the entire factsheet view is "use client" —
 * server-render of these panels is already a no-op via the parent context.
 */
const MonthlyReturnsHeatmap = dynamic(
  () => import("./HeatmapPanels").then(m => ({ default: m.MonthlyReturnsHeatmap })),
  { ssr: false, loading: () => <PanelSkeleton h={400} /> },
);
const DailyReturnsHeatmap = dynamic(
  () => import("./HeatmapPanels").then(m => ({ default: m.DailyReturnsHeatmap })),
  { ssr: false, loading: () => <PanelSkeleton h={600} /> },
);
// The signature panels are NOT dynamic: they sit behind LazyMount, which mounts them inside the
// `beforeprint` event. A code chunk cannot load in there, so they would print as skeletons.

function PanelSkeleton({ h }: { h: number }) {
  return (
    <div
      className="rounded-sm border border-border bg-surface-subtle animate-pulse"
      style={{ height: h }}
      aria-hidden
    />
  );
}
import { venueLabel as venueDisplayName } from "@/lib/display-labels";
import { isNeverComputedStamp } from "@/lib/factsheet/never-computed-stamp";
import { resolvePalette, paletteToCssVars } from "./palette";
import { trackFactsheetEvent } from "./factsheet-analytics";
import { CHART_CONFIGS, applyChartUnit } from "./chart-configs";
import { RollingWindowChoice, applyRollingWindowChoice, type RollingChoice } from "./rolling-window-choice";
import {
  gateAnnualized,
  isUnderOneYear,
  gatedValue,
  shortTrackNote,
  coveredDays,
  widenedShortNote,
  widenedWithheldReason,
  withheldReason,
} from "@/lib/figure-gate";
import { ANALYTICS_UPDATING_LINE } from "@/lib/status-surface-copy";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { degradeSegments } from "@/lib/degrade-warnings";

/**
 * Editorial layout — refined-minimalism inside the institutional/utilitarian
 * direction set by DESIGN.md. Instrument Serif for the strategy name + section
 * eyebrows, DM Sans for body and labels, Geist Mono tabular-nums for every
 * numeric. No decoration, no shadows, only hairline dividers carrying the
 * structure. Reference: FactSet quarterly factsheets.
 */
// One section-toggle tracker — `section` is always the section's own id, so a
// single helper avoids six near-identical inline closures (and id/section drift).
const trackSectionToggle = (section: string) => (open: boolean) =>
  trackFactsheetEvent("factsheet_v2_section_toggle", { section, open });

/**
 * Phase 148 + 150 — the LANE render props, threaded together because they share
 * one rule: every one of them is derived from the route's lane decision and NONE
 * of them may live on `FactsheetPayload`. The payload is the object the shared,
 * id-keyed public cache serves; lane state inside it would be handed to
 * anonymous readers for the full TTL (T-150-27, and the phase-148 pins are the
 * regression gate).
 *
 * All of them are `undefined` on every default mount, and each renders ZERO
 * nodes (or suppresses none) when absent — no wrapper, no reserved space — so
 * the public masthead is byte-identical to today.
 *
 * ⚠️ The name is now narrower than the contents: phase 164 added
 * `recipientShare`, which is set by the tokenized RECIPIENT lane, not by an
 * owner. The interface was not renamed because the rule it encodes — lane state
 * rides the render props, never the payload — is unchanged, and a rename would
 * churn five call sites for no invariant. Read "OwnerLane" as "lane".
 */
interface OwnerLaneProps {
  /** Viewer-context notice rendered ABOVE the masthead (default undefined).
   *  Phase 148 (OWN-02): the v2 page's OWNER lane — and only that lane — passes
   *  "owner_unpublished" so the owner of an unpublished strategy sees why the
   *  link 404s for everybody else. Undefined on every other call site
   *  (AllocationDashboardV2.tsx:162, ScenarioFactsheetChart.tsx:237).
   *
   *  A string union rather than a boolean so later phases can add notice kinds
   *  without a second prop. Phase 164 (SHARE-01) is that later phase:
   *  "shared_privately" is passed by the tokenized RECIPIENT lane
   *  (`/factsheet-share/[token]`). Phase 311 (D-08): "admin_review" is passed by the
   *  id route's admin lane, a strategy opened from the review queue. */
  viewerNotice?: "owner_unpublished" | "shared_privately" | "admin_review";
  /**
   * Phase 164 (SHARE-01) — the viewer arrived via a private share TOKEN, so
   * every affordance that hands out or rebuilds a URL must be suppressed.
   *
   * ⛔ A RENDER PROP, NEVER A PAYLOAD FIELD. `FactsheetPayload` is the object
   * the shared id-keyed cache serves, so lane state folded into it would be
   * cached once and published to every subsequent reader — the T-150-27 rule
   * that `viewerNotice` and `ownershipMark` already follow.
   *
   * ⛔ This does NOT replace `useShareMode()` (D-09). The `?share=1` mechanism
   * on the id route stays byte-identical and keeps serving PUBLISHED strategies;
   * this flag is the token route's structural equivalent, because that URL has
   * no query param to sniff. Both are true share mode; see `ControlBar`.
   */
  recipientShare?: boolean;
  /**
   * Phase 150 / OWN-03 — the capital mark, READ-ONLY here. The mark is SET from
   * /my-strategies (D-09); the factsheet only shows it, so there is deliberately
   * no set/change affordance on this surface. `null` (never asked) renders
   * nothing.
   */
  ownershipMark?: CapitalOwnership | null;
  /**
   * Phase 164 / SHARE-04 — the owner-lane SHARE state, and the reason the Copy
   * Link control stops lying.
   *
   * PRESENCE IS THE PREDICATE. The v2 page passes this only on `lane === "owner"`,
   * which is reachable only for an UNPUBLISHED row the session owns (the
   * owner lane is the gate). So `ownerShare !== undefined` ⇔ "not
   * published", which is exactly the input `shareAffordanceMode` needs, with no
   * second predicate to keep in sync. Absent ⇒ the published lane, whose URL is
   * byte-identical to before this phase (D-09).
   *
   * `hasActiveShare` is the live-link half: it decides whether the revoke control
   * renders at all, and which of the owner notice's two TRUE sentences is shown.
   *
   * ⛔ A RENDER PROP, NEVER A PAYLOAD FIELD — T-164-01. `FactsheetPayload` is the
   * object the shared id-keyed cache serves; owner share state folded into it
   * would be cached once and handed to anonymous readers for the full TTL.
   *
   * ⛔ It carries NO token and NO `generation`. The URL is obtained by the CLIENT
   * calling the idempotent mint route, which returns the same url every time.
   */
  ownerShare?: { hasActiveShare: boolean };
  /**
   * 194 D-22 — whether this viewer may see AUM (the header's AUM chip): a signed-in
   * allocator or the strategy's own manager, decided per request on the server by
   * `canViewAum`. Absent or false hides the chip, so a mount that never decided fails closed.
   *
   * ⛔ A RENDER PROP, NEVER A PAYLOAD FIELD: `payload.aum` rides the shared id-keyed cache,
   * and a per-viewer decision folded into it would be served to everyone.
   */
  showAum?: boolean;
}

/** The masthead H1's class string, extracted so the owner and public arms of
 *  the baseline row below cannot drift apart. */
const MASTHEAD_H1 =
  "font-serif text-page-title leading-tight sm:leading-none text-text-primary";

export function FactsheetView({
  payload,
  viewerNotice,
  recipientShare,
  ownershipMark,
  ownerShare,
  showAum,
  beforeFooterSlot,
  printView,
}: { payload: FactsheetPayload } & OwnerLaneProps & Pick<FactsheetBodyOptions, "beforeFooterSlot" | "printView">) {
  return (
    // Phase 164.6.6.2.1 (D-01, D-18): the Units toggle lives HERE and nowhere
    // else, so `/strategy/[id]/v2` and the composer, which mount FactsheetBody
    // under their own FactsheetProvider, stay native-only. `payload` is the NATIVE
    // payload: the masthead reads it directly, and the frozen provider is handed
    // whichever payload the viewer selected.
    <UnitViewProvider payload={payload}>
      <SelectedPayloadProvider>
        <FactsheetShell
          payload={payload}
          viewerNotice={viewerNotice}
          recipientShare={recipientShare}
          ownershipMark={ownershipMark}
          ownerShare={ownerShare}
          showAum={showAum}
          beforeFooterSlot={beforeFooterSlot}
          printView={printView}
        />
      </SelectedPayloadProvider>
    </UnitViewProvider>
  );
}

/**
 * Feeds the frozen `FactsheetProvider` the payload for the selected unit view.
 * It is the same provider element in the same tree position in both views, so a
 * switch is a prop change, never a remount (focus on the toggle survives).
 */
function SelectedPayloadProvider({ children }: { children: ReactNode }) {
  const unitView = useUnitView();
  // Always inside UnitViewProvider (FactsheetView above is the only caller).
  return <FactsheetProvider payload={unitView!.selectedPayload}>{children}</FactsheetProvider>;
}

/**
 * Phase 164.6.6.2.1 (D-16, UI-SPEC A switch effect 4) — in the USD view the
 * leverage every consumer reads is 1, and the native multiplier is held untouched.
 *
 * The USD payload is converted by the server at 1x. Scaling that series by L would
 * lever the BTC price leg as well as the strategy, so the USD view must never see
 * L != 1. Every view hook reads leverage through `LeverageContext`, so shadowing the
 * context here covers the KPI strip, the charts, the rail and the caption in one
 * place, with no per-consumer wiring (the Phase 107 backbone). The real state lives
 * in the `LeverageProvider` above and is never written while the shadow is up, so
 * the switch back to the native unit restores the prior multiplier by construction.
 *
 * The Provider element is rendered in BOTH views, only its value differs, so a
 * switch never remounts the subtree (focus on the Units toggle survives).
 * Outside a `UnitViewProvider` (the composer, `/strategy/[id]/v2`) the value is the
 * real context, passed through.
 */
function UsdViewLeverageHold({ children }: { children: ReactNode }) {
  const real = React.useContext(LeverageContext);
  const inUsd = useUnitView()?.view === "usd";
  const held = React.useMemo(() => ({ leverage: 1, setLeverage: () => {} }), []);
  return <LeverageContext.Provider value={inUsd ? held : real}>{children}</LeverageContext.Provider>;
}

/**
 * Phase 256 (OKXUNITSWITCH) plan 07, UI-SPEC surface table "Leverage control" — for a strategy
 * whose unit switched, the leverage every consumer reads is 1.
 *
 * The headline series of a switched strategy is USD with the coin part converted at the stored
 * daily close (Phase 164.6.6.2.1's conversion). Scaling it by L would also lever the coin price
 * leg of that conversion, the reason `UsdViewLeverageHold` holds the USD view at 1x. Same
 * mechanism: shadow `LeverageContext` with a held value, so the KPI strip, the charts, the rail
 * and the cumulative segments all read 1 in one place with no per-consumer wiring. The real state
 * lives in the `LeverageProvider` above and is never written while the shadow is up. The Provider
 * element is rendered whether or not `held` is set, so the subtree never remounts.
 */
function UnitSwitchLeverageHold({ held, children }: { held: boolean; children: ReactNode }) {
  const real = React.useContext(LeverageContext);
  const heldValue = React.useMemo(() => ({ leverage: 1, setLeverage: () => {} }), []);
  return <LeverageContext.Provider value={held ? heldValue : real}>{children}</LeverageContext.Provider>;
}

/**
 * Every collapsed SECTION, which the print hardening forces open. Not the Advanced disclosure, and
 * not a popover (Export, Display, the "?" explainer): those carry `factsheet-v2-no-print`, and an
 * open popover prints on top of the chart under it.
 */
const PRINT_FORCE_OPEN_SELECTOR = "details:not(#factsheet-advanced):not(.factsheet-v2-no-print)";

/**
 * Shell that reads the colorblind toggle from context and applies the FT
 * Oxford Blue / Claret palette overrides via CSS custom property scoping on
 * the article container. Lives inside the provider so it can subscribe.
 */
function FactsheetShell({
  payload,
  viewerNotice,
  recipientShare,
  ownershipMark,
  ownerShare,
  showAum,
  beforeFooterSlot,
  printView,
}: { payload: FactsheetPayload } & OwnerLaneProps & Pick<FactsheetBodyOptions, "beforeFooterSlot" | "printView">) {

  // One-shot view event when the page mounts so adoption of the new
  // surface can be measured cleanly without folding into the v1 funnel.
  React.useEffect(() => {
    trackFactsheetEvent("factsheet_v2_view", {
      strategy_id: payload.strategyId,
      trust_tier: payload.trustTier ?? "none",
      observations: payload.strategyMetrics.n,
    });
  }, [payload.strategyId, payload.trustTier, payload.strategyMetrics.n]);

  // Print hardening: collapsed <details> sections are hidden by default
  // browser behavior, so a print would lose any section the user closed.
  // beforeprint forces every section open EXCEPT #factsheet-advanced (Phase 196, D-04: it prints in the
  // state the reader left it; closed prints the opening view only). The sections INSIDE an
  // open Advanced are still forced open. afterprint restores prior state.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    let previous: WeakMap<HTMLDetailsElement, boolean> | null = null;
    const beforeprint = () => {
      previous = new WeakMap();
      document.querySelectorAll<HTMLDetailsElement>(PRINT_FORCE_OPEN_SELECTOR).forEach(el => {
        previous!.set(el, el.open);
        el.open = true;
      });
    };
    const afterprint = () => {
      if (!previous) return;
      document.querySelectorAll<HTMLDetailsElement>(PRINT_FORCE_OPEN_SELECTOR).forEach(el => {
        const prior = previous!.get(el);
        if (prior != null) el.open = prior;
      });
      previous = null;
    };
    window.addEventListener("beforeprint", beforeprint);
    window.addEventListener("afterprint", afterprint);
    return () => {
      window.removeEventListener("beforeprint", beforeprint);
      window.removeEventListener("afterprint", afterprint);
    };
  }, []);
  return (
    <FactsheetBody
      payload={payload}
      viewerNotice={viewerNotice}
      recipientShare={recipientShare}
      ownershipMark={ownershipMark}
      ownerShare={ownerShare}
      showAum={showAum}
      beforeFooterSlot={beforeFooterSlot}
      // Phase 196 (D-04, OQ-4): this is the factsheet / share / print mount, the
      // document layout. The allocator mounts call FactsheetBody directly and keep
      // the default "full".
      layout="document"
      printView={printView}
    />
  );
}

export interface FactsheetBodyOptions extends OwnerLaneProps {
  /** Suppress the strategy-name header (caller already provides its own). */
  hideHeader?: boolean;
  /** Suppress the QSF footer + disclaimer (caller already provides closing chrome). */
  hideFooter?: boolean;
  /** Render an optional slot above the KpiStrip — used to inject a live
   *  equity curve at the top of the allocator's Overview without
   *  reordering the rest of the factsheet body. */
  topSlot?: ReactNode;
  /** Composer-mount flag (default false). When true, suppresses the ControlBar
   *  Share-link + Compare-strategies actions (a hypothetical scenario blend is
   *  not a shareable/comparable real strategy) and threads to MetricsColumn as
   *  the Phase-42 peer-carve-out seam. Default false keeps every existing call
   *  site (page.tsx, the Discovery detail page, the Overview EquityChartWidget)
   *  byte-identical. */
  scenarioMode?: boolean;
  /** Phase 196 (D-05, OQ-6) — chrome the PAGE builds for the viewer, rendered
   *  immediately before the footer so the footer stamp and the page's one
   *  disclaimer stay last: the sign-up line for a reader with no session, the
   *  viewer's own note card for a signed-in one. Absent on every other mount.
   *
   *  ⛔ A RENDER PROP (a ReactNode), NEVER A PAYLOAD FIELD: the payload is the
   *  object the shared id-keyed cache serves, so anything decided per viewer
   *  that rode it would be published to every later reader (T-150-27). */
  beforeFooterSlot?: ReactNode;
  /** Phase 196 (D-04, LEAN-05, OQ-4) — which body to render.
   *
   *  - `"full"` (default): the whole factsheet, as before: SectionNav, the six
   *    sections beside the metrics rail. The two allocator mounts (My allocation
   *    Overview, the Scenario composer chart) take this.
   *  - `"document"`: the opening view — summary strip, ControlBar, one equity figure
   *    (curve + drawdown), one Main metrics table — then everything else behind one
   *    collapsed "Advanced" disclosure. `FactsheetView` (factsheet, share, print)
   *    passes this. SectionNav is not rendered: its anchors would point into hidden
   *    content. */
  layout?: "document" | "full";
  /** Print view (document layout only): the opening view without the ControlBar,
   *  Advanced, the before-footer slot or the footer. The tearsheet page brings its own
   *  Risk Disclosure as the page's one disclaimer (Phase 195 D-09). */
  printView?: boolean;
}

/**
 * Full factsheet article body — strategy header + KpiStrip + SectionNav +
 * ControlBar + MasterBrush + all panel sections + MetricsColumn + Footer. Pure JSX with the palette + skip-link wrapper.
 *
 * Must be mounted inside a FactsheetProvider. `factsheet-context.tsx`
 * exports both pieces.
 */
export function FactsheetBody({
  payload,
  hideHeader = false,
  hideFooter = false,
  topSlot,
  scenarioMode = false,
  viewerNotice,
  recipientShare = false,
  ownershipMark,
  ownerShare,
  showAum = false,
  beforeFooterSlot,
  layout = "full",
  printView = false,
}: { payload: FactsheetPayload } & FactsheetBodyOptions) {
  const isDocument = layout === "document";
  // Phase 199 plan 18 (T-199-22): whose view this is, for the one line that would name an owner's
  // key. The owner view is the owner lane (`ownerShare` is its presence predicate, below) and the
  // two allocator mounts, which call this body with the default "full" layout over the allocator's
  // OWN data. Every other mount (the public factsheet, the tearsheet, the share-link recipient)
  // passes layout="document" with no `ownerShare`, so the answer fails CLOSED to the recipient
  // wording: a mount that decides nothing never names a key. Derived from render props the lane
  // already decides, never from the payload (T-150-27).
  const ownerView = !recipientShare && (ownerShare !== undefined || layout === "full");
  const { colorblind } = useDisplay();
  // Phase 164 / SHARE-04 — the live-link fact, held HERE because two children on
  // opposite sides of the tree read it (the notice above the masthead, the share
  // + revoke controls in the ControlBar) and because minting or revoking must
  // update BOTH in the same tick. The server value seeds it; a successful mint
  // flips it true and a converged revoke flips it false, with no refetch — the
  // route's answer is already known at that point, so re-reading it would only
  // add a window in which the page contradicts what the user just did.
  //
  // ⛔ Not `useEffect`-synced from the prop. A prop change only arrives with a
  // fresh server render, which already remounts this subtree; an effect would
  // additionally clobber a just-minted `true` on any unrelated re-render.
  const [shareLive, setShareLive] = React.useState(
    ownerShare?.hasActiveShare ?? false,
  );
  // Centralised palette — resolve once, apply as CSS custom properties on
  // the article container so descendants pick up the new tokens via var().
  const resolved = resolvePalette({ colorblind });
  const shellStyle = paletteToCssVars(resolved);
  // 2026-05-20: gate event-study panels on having a comparator. The
  // Win/Loss-Event signature panels render "of —" with empty bands when
  // no benchmark is selected because they aggregate the BENCHMARK
  // trajectory around strategy events. Same for the cross-signatures
  // section (strategy events × benchmark). Without a comparator both
  // sections show 0 wins · 0 losses · blank bands, which reads as
  // broken; hide the entire Returns Signatures collapsible instead.
  const { key: cmpKey } = useActiveComparator();
  const hasComparator = cmpKey !== "none";
  const showSignatures = signaturesSectionRenders(payload, hasComparator);
  const tree = (
    // Phase 90 (FS-03): BasisProvider wraps the tree so useBasis() resolves in
    // KpiStrip + ControlBar. It renders children only (no DOM) → transparent to
    // the GUARD-02 byte-identity gate; basis is ephemeral (GUARD-04).
    // Phase 252 G252-MTM-PROMOTION: a promoted composite opens on the basis its stored headline is
    // measured on (`payload.headlineBasis`, set only by the composite read path); every other row opens on cash.
    <LeverageProvider>
    <UsdViewLeverageHold>
    <UnitSwitchLeverageHold held={payload.unitSwitch != null}>
    <BasisProvider initialBasis={payload.headlineBasis ?? "cash_settlement"}>
      <article
        id="factsheet-main"
        tabIndex={-1}
        data-theme="light"
        data-colorblind={colorblind ? "1" : "0"}
        // The two columns split on THIS box's width (`/page`), not the screen's alone: beside the app's
        // sidebar a 1024 px screen leaves 570 px here, and the charts were 135 px wide.
        // 48rem (`@3xl`) and not more: a 1280 px screen leaves 828 px, about 811 beside a Windows scrollbar.
        className="factsheet-v2-shell @container/page print:[container-type:normal] mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 py-6 sm:py-10 lg:py-12"
        style={{ background: "var(--color-page)", ...shellStyle }}
      >
        {/* Phase 148 (OWN-02): viewer context ("who can see this") precedes
            document content, so the notice is the article's FIRST child — above
            the masthead, before any number. NOT `topSlot`, which renders BELOW
            the masthead (UI-SPEC:97). Absent prop ⇒ zero nodes (GUARD-02). */}
        {viewerNotice === "owner_unpublished" && (
          <OwnerUnpublishedNotice hasActiveShare={shareLive} />
        )}
        {viewerNotice === "shared_privately" && <SharedPrivatelyNotice />}
        {viewerNotice === "admin_review" && <AdminReviewNotice />}
        {!hideHeader && (
          <FactsheetHeader
            payload={payload}
            ownershipMark={ownershipMark}
            showAum={showAum}
          />
        )}
        {topSlot}
        <KpiStrip
          scenarioMode={scenarioMode}
          comparatorLine={isDocument}
          degradedMembersOwnerView={ownerView}
        />
        {isDocument ? (
          <ChartHintContext.Provider value={CHART_HINT_ID}>
            {!printView && (
              <ControlBar
                scenarioMode={scenarioMode}
                recipientShare={recipientShare}
                ownerShare={ownerShare ? { hasActiveShare: shareLive } : undefined}
                onShareLiveChange={setShareLive}
                // Presence of `ownerShare` means an unpublished row; the print view
                // route is published-only (D-09), so no link there.
                showPrintView={ownerShare === undefined}
              />
            )}

            {/* The opening view: one equity figure (curve, drawdown beneath) beside
                one Main metrics table. data-census-section is the DOM contract the
                SC-5 census counts (scripts/factsheet-census/count.ts). */}
            <div className="mt-6 grid grid-cols-1 lg:@3xl/page:grid-cols-[1fr_380px] gap-x-12 gap-y-10">
              <div data-census-section="equity" className="flex flex-col gap-10 min-w-0">
                {/* The full layout's Performance <h2> sits on its CollapsibleSection, which this
                    layout does not render; without one the figure's <h3> skips a level
                    (axe heading-order). Screen-reader only: the census and the eye see no change. */}
                <h2 className="sr-only">Performance</h2>
                <MasterBrush />
                <PerformanceCharts variant="equity" />
                {/* The page's one chart hint (D-04): every chart below points at it. The
                    wrapper cancels the column's gap so the hint sits under the drawdown
                    chart at the UI-SPEC's `mt-2` offset. */}
                <div className="factsheet-v2-no-print -mt-10">
                  <ChartHint />
                </div>
              </div>
              <div data-census-section="main-metrics" className="min-w-0">
                <MetricsColumnWithBasis scenarioMode={scenarioMode} part="main" />
              </div>
            </div>

            {!printView && (
              <DocumentAdvanced payload={payload} showSignatures={showSignatures} scenarioMode={scenarioMode} />
            )}
          </ChartHintContext.Provider>
        ) : (
          <>
            <SectionNav />
            <ControlBar
              scenarioMode={scenarioMode}
              recipientShare={recipientShare}
              ownerShare={ownerShare ? { hasActiveShare: shareLive } : undefined}
              onShareLiveChange={setShareLive}
            />

            <div className="mt-6 grid grid-cols-1 lg:@3xl/page:grid-cols-[1fr_380px] gap-x-12 gap-y-10">
              <section className="flex flex-col gap-10 min-w-0">
                <MasterBrush />
                <FactsheetSections
                  payload={payload}
                  showSignatures={showSignatures}
                  performanceVariant="all"
                />
              </section>
              <div id="factsheet-metrics" className="contents" />
              <MetricsColumnWithBasis scenarioMode={scenarioMode} />
            </div>
          </>
        )}

        {!printView && beforeFooterSlot}
        {!printView && !hideFooter && <FactsheetFooter payload={payload} />}
      </article>
    </BasisProvider>
    </UnitSwitchLeverageHold>
    </UsdViewLeverageHold>
    </LeverageProvider>
  );
  // Phase 201 plan 09 (D-20, U-03): the tearsheet mounts this body with `printView`; every Term
  // below renders as its plain label there (no dotted underline, no tab stop, no bubble on paper).
  return printView ? <PlainTerms>{tree}</PlainTerms> : tree;
}

/**
 * Phase 164.6.6.2 (D-10, UI-SPEC A16) + FINDING-2 — the one predicate for whether the
 * Returns Signatures section renders. A strategy whose returns are in a native unit renders
 * it whatever the comparator (its panels are the withheld form with the stated reason); any
 * other needs a comparator, and an API source (event signatures stitch the internal BTC
 * fixture, which a CSV strategy's too-few observations would turn into a fabricated flat
 * band). Extracted so the section's mount and Advanced's contents line read ONE condition.
 */
function signaturesSectionRenders(payload: FactsheetPayload, hasComparator: boolean): boolean {
  return (hasComparator || payload.returnsUnit != null) && payload.ingestSource === "api";
}

/**
 * The sections Advanced holds, in render order. The contents line names exactly these, so it
 * is built from the SAME `showSignatures` the section mount reads; `FactsheetSections` below
 * renders the same ids (an arm in FactsheetBody.advanced.test.tsx pins the two together).
 */
function advancedSectionList(present: AdvancedPresence): { id: string; title: string }[] {
  return [
    { id: "factsheet-perf", title: "Performance" },
    { id: "factsheet-dist", title: "Distribution" },
    { id: "factsheet-heatmaps", title: "Heatmaps" },
    { id: "factsheet-stress", title: "Stress Windows" },
    { id: "factsheet-signatures", title: "Returns Signatures" },
    { id: "factsheet-streak", title: "Streaks" },
    { id: "factsheet-trades", title: "Trades & positions" },
    { id: "factsheet-exposure", title: "Exposure & benchmark greeks" },
  ].filter((section) => present[section.id as AdvancedSectionId]);
}

type AdvancedSectionId =
  | "factsheet-perf"
  | "factsheet-dist"
  | "factsheet-heatmaps"
  | "factsheet-stress"
  | "factsheet-signatures"
  | "factsheet-streak"
  | "factsheet-trades"
  | "factsheet-exposure";
type AdvancedPresence = Record<AdvancedSectionId, boolean>;

/**
 * Every section present: the full layout, which never hides a section. The exception is the
 * Phase 283 panels, "Trades & positions" and "Exposure & benchmark greeks": UPKP-02 places them in
 * the document layout only, and a scenario blend has no trades or positions, so the full layout
 * never mounts them (and so never names them).
 */
const ALL_SECTIONS_PRESENT: AdvancedPresence = {
  "factsheet-perf": true,
  "factsheet-dist": true,
  "factsheet-heatmaps": true,
  "factsheet-stress": true,
  "factsheet-signatures": true,
  "factsheet-streak": true,
  "factsheet-trades": false,
  "factsheet-exposure": false,
};

/**
 * Phase 196 (D-04, UI-SPEC "Empty sections", T-196-26) — the content predicates for the
 * sections inside Advanced. A section is mounted, and named in the contents line, only when at
 * least one figure in it would draw something. A figure that would draw only its own placeholder
 * (a withheld frame, a one-line "nothing to evaluate", a "no usable daily returns" box) counts as
 * absent: the section is a frame around nothing, which the document layout never shows.
 *
 * Each predicate reads the SAME basis view its panels read (`useBasisSeriesView`), and the same
 * field the panel itself tests before it renders its empty or placeholder branch, so a section
 * can never be hidden while a panel inside it has a figure, nor shown with only placeholders.
 * The full layout ignores all of this (`ALL_SECTIONS_PRESENT`).
 *
 *   - Performance      `dates` and `strategyReturns` (the rest charts: daily returns, worst
 *                      drawdowns, the rolling charts the rolling gates leave in)
 *   - Distribution     a finite `strategyReturns` value (the histogram bins them), or
 *                      `strategyMetrics.yearly` (EOY bars), `correlations` (strip) or
 *                      `correlationMatrix.labels` (matrix)
 *   - Heatmaps         `monthlyReturns` (monthly grid) or `dailyHeatmap` (calendars)
 *   - Stress Windows   `stressWindows.windows` (the panel's one-line "all outside the record"
 *                      state is a placeholder, so it does not count; the withheld line of an
 *                      unreadable record is a fact about the record, so it does)
 *   - Returns Signatures  `signaturesSectionRenders` (the section's own gate, unchanged)
 *   - Streaks          `streaks.totalWins + totalLosses` (an all-zero streak count draws two
 *                      empty histograms)
 *   - Trades & positions  Phase 283 (UPKP-02), recorded founder deviation (CONTEXT and ROADMAP
 *                      Phase 283, 2026-12-09): the document layout, not `scenarioMode` (a blend has
 *                      no trades), a record with observations, and an API-sourced record OR one
 *                      whose stored trade metrics show at least one position. An API record is
 *                      built from trades, so their absence is a fact the section states in one
 *                      line; a CSV record of daily returns never had trades, and mounting a
 *                      one-line section for every one would be the frame around nothing this
 *                      rule exists to remove. The observations clause keeps 196 D-04: a record
 *                      with no observations has no section with content (the census arm that
 *                      pins it), API or not.
 *   - Exposure & benchmark greeks  Phase 283 plan 09 (UPKP-02), the same recorded founder deviation:
 *                      the document layout, not `scenarioMode`, and a record with observations
 *                      (`view.dates.length > 0`, the Detailed metrics rail's own condition). Every
 *                      block inside it then has a figure or a stated cause (the greeks block always
 *                      does: figures, the rail's reason, or its no-comparator line), so it is never
 *                      a frame around nothing, API or CSV alike.
 */
export function advancedSectionContent(
  view: FactsheetPayload,
  showSignatures: boolean,
  scenarioMode = false,
): AdvancedPresence {
  const hasReturns = view.strategyReturns.some((v) => Number.isFinite(v));
  return {
    "factsheet-perf": view.dates.length > 0 && view.strategyReturns.length > 0,
    "factsheet-dist":
      hasReturns ||
      Object.keys(view.strategyMetrics.yearly).length > 0 ||
      view.correlations.length > 0 ||
      view.correlationMatrix.labels.length > 0,
    "factsheet-heatmaps": view.monthlyReturns.length > 0 || view.dailyHeatmap.length > 0,
    "factsheet-stress": view.stressWindows.windows.length > 0 || view.stressWindows.unreadable === true,
    "factsheet-signatures": showSignatures,
    "factsheet-streak": view.streaks.totalWins + view.streaks.totalLosses > 0,
    "factsheet-trades":
      !scenarioMode &&
      view.dates.length > 0 &&
      (view.ingestSource === "api" || (view.tradeStats?.total_positions ?? 0) >= 1),
    "factsheet-exposure": !scenarioMode && view.dates.length > 0,
  };
}

/**
 * The Advanced disclosure of the document layout, with the sections that have content. Lives
 * inside BasisProvider so its predicates read the same basis view the panels do. Renders
 * nothing when there is neither a section nor a rail.
 */
function DocumentAdvanced({
  payload,
  showSignatures,
  scenarioMode,
}: {
  payload: FactsheetPayload;
  showSignatures: boolean;
  scenarioMode: boolean;
}) {
  const view = useBasisSeriesView(payload);
  const present = advancedSectionContent(view, showSignatures, scenarioMode);
  const sections = advancedSectionList(present);
  // The Detailed metrics rail derives every figure from the record: with no observations there
  // is no rail. (With any record it always carries its Extended Metrics and Terms rows.)
  // Phase 196 plan 16: the peer ranks sit at the end of the rail, so they count as rail content
  // (D-04: an empty Advanced is omitted, a non-empty one is not). `hasPeerRanks` is the section's
  // own predicate, gated on the same `figureRecord` it renders with.
  const peerRankPercentiles = payload.peerRanks?.percentiles ?? null;
  const peerRankRecord = payload.figureRecord ?? null;
  const hasRanks = hasPeerRanks(peerRankPercentiles, peerRankRecord);
  const hasRailContent = view.dates.length > 0 || hasRanks;
  if (sections.length === 0 && !hasRailContent) return null;
  return (
    <AdvancedDisclosure sections={sections} hasRailContent={hasRailContent}>
      <div className="grid grid-cols-1 lg:@3xl/page:grid-cols-[1fr_380px] gap-x-12 gap-y-10">
        <section className="flex flex-col gap-10 min-w-0">
          <FactsheetSections
            payload={payload}
            showSignatures={showSignatures}
            performanceVariant="rest"
            present={present}
          />
        </section>
        {hasRailContent && (
          <div className="flex min-w-0 flex-col gap-12">
            {view.dates.length > 0 && <MetricsColumnWithBasis scenarioMode={scenarioMode} part="detailed" />}
            {/* Phase 196 plan 16 (LEAN-02): the tear sheet's peer-relative ranks, kept on the
                strategy's one page at the end of the Detailed metrics rail. Base cohort ranks
                like the other pre-computed peer panels, so basis, leverage and the USD view do
                not move them: read from the native payload, gated on its `figureRecord`. A rank
                badge is not a Row, strip cell or KPI tile, so the census counts nothing here. */}
            <PeerRanksSection
              percentiles={peerRankPercentiles}
              categoryLabel={payload.peerRanks?.categorySlug ?? undefined}
              record={peerRankRecord}
            />
          </div>
        )}
      </div>
    </AdvancedDisclosure>
  );
}

/**
 * The six collapsible sections (Performance ... Streaks), shared by both layouts so the
 * full body's output is unchanged and Advanced mounts the same sections with the same
 * storage keys, defaults and gates. `performanceVariant` is "all" in the full layout and
 * "rest" inside Advanced (the equity pair already sits in the opening view).
 */
function FactsheetSections({
  payload,
  showSignatures,
  performanceVariant,
  present = ALL_SECTIONS_PRESENT,
}: {
  payload: FactsheetPayload;
  showSignatures: boolean;
  performanceVariant: PerformanceVariant;
  /** Which sections have content (document layout, `advancedSectionContent`). Default: all. */
  present?: AdvancedPresence;
}) {
  return (
    <>
      {present["factsheet-perf"] && (
        <CollapsibleSection
          id="factsheet-perf"
          title="Performance"
          storageKey={`factsheet-collapse:${payload.strategyId}:perf`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-perf")}
        >
          <PerformanceCharts variant={performanceVariant} />
        </CollapsibleSection>
      )}
      {present["factsheet-dist"] && (
        <CollapsibleSection
          id="factsheet-dist"
          title="Distribution"
          storageKey={`factsheet-collapse:${payload.strategyId}:dist`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-dist")}
        >
          <HistogramChart />
          <QuantileBoxPlotPanel />
          <EndOfYearBars />
          <CorrelationStripPanel />
          <CorrelationsMatrixPanel />
        </CollapsibleSection>
      )}
      {present["factsheet-heatmaps"] && (
        <CollapsibleSection
          id="factsheet-heatmaps"
          title="Heatmaps"
          storageKey={`factsheet-collapse:${payload.strategyId}:heatmaps`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-heatmaps")}
        >
          <MonthlyReturns />
          <DailyReturnsHeatmap />
        </CollapsibleSection>
      )}
      {present["factsheet-stress"] && (
        <CollapsibleSection
          id="factsheet-stress"
          title="Stress Windows"
          storageKey={`factsheet-collapse:${payload.strategyId}:stress`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-stress")}
        >
          <StressWindowsPanel />
        </CollapsibleSection>
      )}
      {/* FINDING-2 (b06-silentfailure): Gate signatures on ingestSource === "api"
          in addition to hasComparator. Event signatures stitch the internal BTC
          fixture alongside the strategy returns; for CSV strategies with too few
          observations aggregate() filled empty trace populations with all-zero
          arrays — fabricating a flat zero band line indistinguishable from a
          real observation at 0% delta. Suppress for CSV to prevent false panels.
          (Phase 169.4 CR-01: aggregate() now returns null for an empty population
          and the panels render the em-dash state; the api-arm gate stands.) */}
      {/* Phase 164.6.6.2 (D-10, UI-SPEC A16): a strategy whose returns are in a native
          unit renders the section whatever the comparator, because its panels are
          the withheld form with the stated reason, not an empty page. */}
      {showSignatures && (
        <CollapsibleSection
          id="factsheet-signatures"
          title="Returns Signatures"
          term="returns_signature"
          subtitle="how the strategy and BTC moved around its winning and losing days and 7-day periods"
          storageKey={`factsheet-collapse:${payload.strategyId}:signatures`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-signatures")}
        >
          <LazyMount minHeight={500}>
            <SignaturesSection />
          </LazyMount>
          <LazyMount minHeight={500}>
            <CrossSignaturesSection />
          </LazyMount>
        </CollapsibleSection>
      )}
      {present["factsheet-streak"] && (
        <CollapsibleSection
          id="factsheet-streak"
          title="Streaks"
          storageKey={`factsheet-collapse:${payload.strategyId}:streak`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-streak")}
        >
          <StreakDistributionPanel />
        </CollapsibleSection>
      )}
      {/* Phase 283 (UPKP-02): no LazyMount. The data is in the payload and the contents mount on
          Advanced's first open (UI-SPEC "Placement and Mounting"). */}
      {present["factsheet-trades"] && (
        <CollapsibleSection
          id="factsheet-trades"
          title="Trades & positions"
          storageKey={`factsheet-collapse:${payload.strategyId}:trades`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-trades")}
        >
          <TradesAndPositionsPanel />
        </CollapsibleSection>
      )}
      {/* Phase 283 plan 09 (UPKP-02): after Trades & positions, before the Detailed metrics rail.
          No LazyMount, for the same reason as Trades. */}
      {present["factsheet-exposure"] && (
        <CollapsibleSection
          id="factsheet-exposure"
          title="Exposure & benchmark greeks"
          storageKey={`factsheet-collapse:${payload.strategyId}:exposure`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-exposure")}
        >
          <ExposureAndGreeksPanel />
        </CollapsibleSection>
      )}
    </>
  );
}

/**
 * Phase 90 (FS-03, D5) / Phase 103 (MTM-04 correction + root-cause flip + F3) — the
 * right-rail MetricsColumn now FOLLOWS the active basis for EVERY surface, including
 * the §I/§II Main-Metrics HEADLINE scalars: MetricsColumn reads `view.strategyMetrics`
 * (the root-cause flip), and the F3 overlay in `useBasisSeriesView` rewrites its seven
 * headline scalars from the PERSISTED `metrics_json_by_basis.mark_to_market`, so the
 * rail's seven == the KpiStrip's seven by construction (both trace to the persisted
 * dense-Python cache). The dailies-derivable surfaces (charts, correlations, §IV
 * α/β/IR, extended distribution scalars, quantiles, calmar-by-year, bootstrap,
 * worst-10, style-drift) follow the bundle; the extended/series-derived rail-only
 * fields stay bundle-TS-derived (no cross-surface counterpart). So under MTM the whole
 * rail is uniformly mark-to-market and we surface a "BASIS · MARK-TO-MARKET" eyebrow
 * atop the column (gated on bundle presence, F4). Composite-only;
 * when the eyebrow is not shown (single-key OR composite-cash) this renders EXACTLY
 * the bare <MetricsColumn> — byte-identical to before (GUARD-02).
 */
function MetricsColumnWithBasis({ scenarioMode, part = "all" }: { scenarioMode: boolean; part?: MetricsPart }) {
  const payload = usePayload();
  const { basis } = useBasis();
  const composite = payload.dataQuality?.composite === true;
  // F4 (phase 103): the eyebrow reads "BASIS · MARK-TO-MARKET" ONLY when the MTM
  // SERIES BUNDLE is present — i.e. the rail's dailies-derivable panels actually
  // followed MTM. On a bundle-absent read under MTM (pre-backfill / stale cache /
  // degraded), `useBasisSeriesView` returns the payload by reference so the rail
  // renders CASH; gating on `basis` alone would label that cash rail
  // "MARK-TO-MARKET" (the mislabel). This mirrors the PerformanceCharts caption,
  // which is already gated on the same bundle presence.
  // Phase 133 (SMTM-01): the eyebrow follows whichever persisted-overlay basis is
  // ACTIVE with its bundle present — mark_to_market OR smoothed_mtm. Same F4 discipline
  // as the MTM arm: gated on the ACTIVE basis's bundle presence so a bundle-absent read
  // (rail renders cash) never earns a mislabeled non-cash eyebrow.
  const onMtm =
    (basis === "mark_to_market" && payload.seriesByBasis?.mark_to_market != null) ||
    (basis === "smoothed_mtm" && payload.seriesByBasis?.smoothed_mtm != null);
  const basisEyebrowLabel =
    basis === "smoothed_mtm" ? "BASIS · SMOOTHED MARK-TO-MARKET" : "BASIS · MARK-TO-MARKET";
  // A single-key options book that participates in the MTM basis story carries a
  // gate; every other single-key strategy has none. Gating the basis eyebrow on
  // this keeps NON-participants byte-identical (GUARD-02) — no reserved line.
  const mtmParticipant = payload.mtmGate != null;
  // Non-composite: bare column when no MTM-participant eyebrow applies — byte-identical
  // to before (GUARD-02). Phase 103 (MTM-04, root-cause flip): the rail FOLLOWS the
  // active basis (MetricsColumn reads view.strategyMetrics), so a single-key options
  // book toggled to MTM earns an honest "BASIS · MARK-TO-MARKET" eyebrow. Phase 107
  // (LEV-BB, D4): the old base-track leverage eyebrow is GONE — the rail now levers
  // with the rest of the return-derived backbone (metrics/charts/rail re-derive via
  // useBasisSeriesView; the pre-computed peer/allocator/event-study panels stay at
  // base 1× and carry their own H-1 note), so there is nothing to bridge against here.
  // A plain single-key non-MTM-participant strategy
  // therefore returns the BARE <MetricsColumn> — no wrapper div, no empty eyebrow gap.
  if (!composite) {
    if (!mtmParticipant) return <MetricsColumn scenarioMode={scenarioMode} part={part} />;
    return (
      <div className="flex flex-col gap-4 min-w-0">
        <p
          aria-hidden={!onMtm}
          className="text-micro uppercase tracking-[0.14em] text-text-muted"
        >
          {onMtm ? basisEyebrowLabel : " "}
        </p>
        <MetricsColumn scenarioMode={scenarioMode} part={part} />
      </div>
    );
  }
  // F4 (UI-SPEC §4 zero-shift): render the eyebrow PERSISTENTLY (reserved line
  // height) so toggling cash↔MTM no longer pops it in/out and reflows the right
  // rail. It holds a blank line under cash and "BASIS · MARK-TO-MARKET" under MTM.
  //
  // Phase 103 (MTM-04, root-cause flip): the ENTIRE rail now follows the active
  // basis — after MetricsColumn switched §I/§II + the Cumulative/EoY panels to
  // view.strategyMetrics, the SCALAR tables (Compound/Main/Returns/Risk/Extended
  // scalars/Benchmark α·β·IR) join the already-following dailies-derivable panels
  // (Calmar-by-year, Bootstrap CI, Worst-10, Style Drift, quantile rows). So the
  // rail is UNIFORMLY mark-to-market under MTM, and the eyebrow now honestly reads
  // "BASIS · MARK-TO-MARKET" (the old "CASH SETTLEMENT" wording — which claimed
  // the rail stayed cash — is retired). The single-key branch above carries the
  // matching eyebrow for options books that toggle MTM.
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <p
        aria-hidden={!onMtm}
        className="text-micro uppercase tracking-[0.14em] text-text-muted"
      >
        {onMtm ? "BASIS · MARK-TO-MARKET" : " "}
      </p>
      <MetricsColumn scenarioMode={scenarioMode} part={part} />
    </div>
  );
}

/**
 * Performance charts — driven by CHART_CONFIGS, then specialized at runtime:
 *
 *   1. Comparator filter: two configs (`cumVsBench`, `rollingBeta`) have no
 *      strategy series of their own — only `strategy ÷ comparator` content.
 *      When no comparator is selected, rendering them gives an empty axis,
 *      so drop them from the list.
 *   2. Rolling-window relabel: when the data was too short for a 6mo window
 *      and we fell back to 30d, the rolling-{vol,sharpe,sortino} titles must
 *      reflect the real window. Also bump the warmup overlay's width to match
 *      so it doesn't paint a 126-day band over a 30-day series.
 */
const ROLLING_CHART_KEYS = new Set(["rollingVol", "rollingSharpe", "rollingSortino"]);

/**
 * Plan 15 round 3 (WR-02, WR-03, founder rule 2026-10-15): the full-history panels outside the
 * rail read the Withheld verdict from `useFullHistoryWithheld`, the one hook the rail's own gate
 * is built on, and take it as a required prop. A zoom does not switch it off: these panels show
 * the whole record inside a zoom too.
 */
function EndOfYearBars() {
  const fullHistoryWithheld = useFullHistoryWithheld();
  return <EndOfYearBarsPanel fullHistoryWithheld={fullHistoryWithheld} />;
}

function MonthlyReturns() {
  const fullHistoryWithheld = useFullHistoryWithheld();
  return <MonthlyReturnsHeatmap fullHistoryWithheld={fullHistoryWithheld} />;
}

type PerformanceVariant = "all" | "equity" | "rest";

/** The two charts the opening view keeps: the equity curve and the drawdown beneath it. */
const EQUITY_CHART_KEYS = new Set(["cumulative", "underwaterAcc"]);

/**
 * `variant` (Phase 196, D-04): "all" (default) is every chart and panel, unchanged; "equity"
 * is the opening view's pair (cumulative + underwater) with the basis caption and its status
 * region, which describe the series those charts draw; "rest" is the remaining charts, the
 * rolling-window choice and the not-enough-data panels, which live inside Advanced.
 */
function PerformanceCharts({ variant = "all" }: { variant?: PerformanceVariant }) {
  const payload = usePayload();
  const { key: cmpKey } = useActiveComparator();
  // Phase 103 (MTM-04): charts NOW follow the basis (each chart reads through
  // useBasisSeriesView). This component owns the basis-aware caption + the FS-01/02
  // AT gap summary — both keyed on the ACTIVE view so the a11y gap count matches
  // exactly what the charts render.
  const { basis } = useBasis();
  const view = useBasisSeriesView(payload);
  // Plan 15 round 3 (WR-04, founder rule 2026-10-15): the rolling charts' "avg" label averages
  // every warm window over the visible range. At full history that IS the rail's Rolling
  // Metrics Avg, which a Withheld row dashes, so the label goes with it. This is the rail's own
  // slice-aware gate (`wholeRecordWithheld`): a zoom keeps the label, because there it is the
  // visible range's average, a slice figure (D-78). The crosshair tooltip on the last point is
  // out of scope (hover, interactive; booked with the residue).
  const fullHistoryWithheld = useFullHistoryWithheld();
  const basisForNote = useBasisOrCash();
  // Round 4 (MEDIUM 2): "zoomed" is decided from the LIVE range, the one the chart computes its
  // avg over (`TimeSeriesChart` follows the live `xRange`), not from `useWindowedView`, whose
  // scope is the held (gesture start) or deferred range. During a zoom-out gesture that reaches
  // the whole record the held range is still the slice, so reading it printed the whole-record
  // avg the rail dashes. The `view` passed is the basis view `TimeSeriesChart` slices over.
  const { xRange } = useXRange();
  const zoomed = resolveRangeScope(xRange, payload.dates.length, view).kind === "selected";
  // Phase 252 (review WR-02): the options-book cause also holds inside a range (`isRangeWithheld`),
  // the rail's own `wholeRecordWithheld` term, so the label and the rail dash the same figure.
  const railAvgWithheld = fullHistoryWithheld && (!zoomed || isRangeWithheld(payload.dataQuality, basisForNote));
  // Phase 237 FACT-01 (CONTEXT "Follow-ons of the FACT-01 ruling", UI-SPEC 1.6 rows 3 and 4): the
  // Worst 10 chart's bands are the whole record even inside a zoom, the same drawdowns the rail's
  // Worst 10 table withholds at full history, so its gate is `fullHistoryWithheld` (NOT the
  // slice-aware `railAvgWithheld`). The note is the plan-03 "panel" sentence by cause; null on the
  // failed cause, where the chart is not drawn at all.
  // Memoised: the note is an object, and a fresh one each render would rebuild every chart config.
  const worstDDsNote = React.useMemo(
    () => (fullHistoryWithheld ? headlineCoverageNote(payload.dataQuality, basisForNote, "panel") : null),
    [fullHistoryWithheld, payload.dataQuality, basisForNote],
  );
  const worstDDsOmitted = fullHistoryWithheld && worstDDsNote === null;
  const composite = payload.dataQuality?.composite === true;
  // The MTM toggle renders for a composite OR any single-key options strategy in
  // the MTM basis story (mtmGate present) — the SAME predicate as the ControlBar
  // SegmentedControl gate. The caption region pre-mounts on this (F5 discipline).
  const mtmToggleAvailable = composite || payload.mtmGate != null;
  // Bundle presence decides the honest three-state caption: absent (stale cache /
  // not-yet-backfilled / gated) → charts fall back to cash + the "showing cash" copy.
  const mtmBundlePresent = payload.seriesByBasis?.mark_to_market != null;
  // Phase 133 (SMTM-01): the smoothed sibling — bundle present ⇒ charts followed the
  // smoothed series; absent ⇒ the honest cash fallback (summary-metrics-only) copy.
  const smoothedBundlePresent = payload.seriesByBasis?.smoothed_mtm != null;
  // Defensive fallbacks: a cache entry created before the rollingWindow
  // fields were added would crash readers. The cache key was bumped in
  // the same commit so this should only hit during the 1h TTL drain; if
  // it ever fires steady-state, the warn below surfaces the schema drift.
  // Conservative fallback: `enough: false` so panels hide + "Not enough data"
  // shows when the window is unknown. The old `enough: true` default caused
  // rolling panels to render with a fabricated warmup label for any payload
  // that predated the rollingWindow field. (NEW-C20-03)
  // D-51: a record that ends in a total loss can be too short for the payload's windows.
  const windows = view.wipedOutOn != null ? view : payload;
  const roll: RollWindowPick = windows.rollingWindow
    ?? { window: ROLL_WINDOW_6MO, label: "6mo", enough: false };
  const beta: RollWindowPick = windows.rollingBetaWindow
    ?? { window: ROLL_WINDOW_90D, label: "90d", enough: false };
  React.useEffect(() => {
    if (!payload.rollingWindow || !payload.rollingBetaWindow) {
      console.error(
        "[factsheet/v2] PerformanceCharts — payload missing rollingWindow/rollingBetaWindow; rendering with defaults. Bump factsheet-v2-payload cache key if this persists.",
        { strategyId: payload.strategyId },
      );
    }
  }, [payload.rollingWindow, payload.rollingBetaWindow, payload.strategyId]);

  const returnsUnit = payload.returnsUnit ?? null;
  const volMatchedAbsent = view.comparators[cmpKey]?.volMatched == null;
  // The reason line below is shown only when the comparator HAS a summary, so it
  // has covered returns and the match was skipped for want of a measurable vol.
  // A comparator with no summary (prices unavailable, no covered day, or the
  // composer's inert block) is hidden without it: the picker already names the
  // unavailable case, and "no measurable volatility" would misstate the others.
  const volMatchedNoVol =
    cmpKey !== "none" && volMatchedAbsent && view.comparators[cmpKey]?.summary != null;
  // 194 D-11 as superseded by D-15: the rolling verdict plan 14 computes once where the window
  // is picked. Withheld (`gate`: the TOTAL record fails the minimum; `record`: no full window)
  // draws nothing; short qualifies each chart with a note; absent draws as before.
  const rollVerdict = roll.annualization;
  const rollWithheld = rollVerdict?.state === "withheld";
  // Phase 196 (D-04, UI-SPEC "One small-sample warning"): the document layout ("equity" and
  // "rest") states a short record ONCE, in the KPI strip's figure-gate note. So here the rolling
  // charts carry no short-track subtitle suffix and the "Not enough data" / "Not available"
  // cards are not drawn (their panels are simply absent; see `advancedSectionContent`). Only
  // the full layout ("all", the allocator mounts) keeps both, unchanged.
  const documentLayout = variant !== "all";
  const rollShortDays = rollVerdict?.state === "short" && !documentLayout ? rollVerdict.days : null;
  // 194 D-14 (additive): the row window stays the chart default on every record; `1y` is an
  // option beside it, and only when the view carries the 365-day window. A basis switch can
  // leave the state at `1y` on a view without it, so the effective choice falls back to the row.
  const [rollChoice, setRollChoice] = React.useState<RollingChoice>("row");
  const roll1y = view.rollingWindow1y ?? null;
  const effectiveRollChoice: RollingChoice = rollChoice === "1y" && roll1y ? "1y" : "row";
  const configs = React.useMemo(() => {
    return CHART_CONFIGS
      .filter(cfg => variant === "all" || EQUITY_CHART_KEYS.has(cfg.key) === (variant === "equity"))
      .filter(cfg => !(cmpKey === "none" && cfg.stratField === null && cfg.comparatorAsPrimary))
      // Phase 315: a scenario's BTC has a curve but no beta, so there is nothing to draw.
      .filter(cfg => !(cfg.key === "rollingBeta" && view.comparators[cmpKey]?.cumulative != null &&
        view.comparators[cmpKey]?.rollingBeta == null))
      // 2026-05-20: drop volMatched too when no comparator. Without one the
      // "Cumulative Returns — Volatility Matched" panel renders just the raw
      // strategy line (the comparator is what gets vol-scaled), which is
      // visually identical to the Equity Curve panel above it. Show it only
      // when there's an actual comparator to scale.
      .filter(cfg => !(cmpKey === "none" && cfg.key === "volMatched"))
      // 169.1 review-fix E (SFH-R2 MEDIUM-1): the same panel, for the same
      // reason, when a comparator IS selected but has nothing to match (the
      // strategy or the comparator has no finite, non-zero vol on this basis):
      // its volMatched is null and the panel would draw the strategy line alone.
      // Read from the basis view, the block TimeSeriesChart draws, not the cash
      // payload: the strategy-side null shows up on the MTM / smoothed bundles.
      .filter(cfg => !(volMatchedAbsent && cfg.key === "volMatched"))
      .filter(cfg => !(cfg.key === "rollingBeta" && !beta.enough))
      .filter(cfg => !(ROLLING_CHART_KEYS.has(cfg.key) && (!roll.enough || rollWithheld)))
      .filter(cfg => !(cfg.key === "worstDDs" && worstDDsOmitted))
      .map(cfg => {
        if (cfg.key === "worstDDs" && worstDDsNote !== null) {
          return { ...applyChartUnit(cfg, returnsUnit), withheldNote: worstDDsNote };
        }
        if (ROLLING_CHART_KEYS.has(cfg.key)) {
          // The hover note (UI-SPEC 1.6 row 4): the same slice-aware gate as the avg label, so the
          // last point's value dashes at full history and prints inside a zoom.
          const avg = railAvgWithheld ? { showStratAverage: false, lastPointWithheld: true } : {};
          if (effectiveRollChoice === "1y") {
            return { ...applyRollingWindowChoice(cfg, "1y", roll1y), ...avg };
          }
          const title = cfg.title.replace(ROLL_LABEL_RE, `(${roll.label})`);
          const note = rollShortDays === null ? null : widenedShortNote("rolling", rollShortDays);
          const subtitle = note === null ? cfg.subtitle : cfg.subtitle ? `${cfg.subtitle} · ${note}` : note;
          return { ...cfg, title, ...(subtitle === undefined ? {} : { subtitle }), warmup: roll.window, ...avg };
        }
        if (cfg.key === "rollingBeta") {
          const title = cfg.title.replace(ROLL_LABEL_RE, `(${beta.label})`);
          return { ...cfg, title, warmup: beta.window };
        }
        // Phase 164.6.6.2 (D-09): the three equity charts name the returns unit.
        // `null` returns `cfg` itself, so a USD chart is the config it always was.
        return applyChartUnit(cfg, returnsUnit);
      });
  }, [cmpKey, view.comparators, volMatchedAbsent, roll.enough, roll.label, roll.window, beta.enough, beta.label, beta.window, returnsUnit, railAvgWithheld, worstDDsNote, worstDDsOmitted, rollWithheld, rollShortDays, effectiveRollChoice, roll1y, variant]);

  const firstRollingKey = configs.find(cfg => ROLLING_CHART_KEYS.has(cfg.key))?.key;
  const rollingRecord = payload.figureRecord ?? null;

  return (
    <>
      {configs.map(cfg => (
        <React.Fragment key={cfg.key}>
          {roll1y && cfg.key === firstRollingKey && (
            <RollingWindowChoice rowLabel={roll.label} value={effectiveRollChoice} onChange={setRollChoice} />
          )}
          <TimeSeriesChart config={cfg} />
        </React.Fragment>
      ))}
      {/* FS-01/02 (composite-only): visually-hidden AT summary for the sparse
          stitched cumulative track. The seam/gap markers are pointerEvents-none,
          so this is the authoritative AT surface. */}
      {variant !== "rest" && composite && (() => {
        // F6 (IN-05): N boundaries ⇒ N+1 keys, but a 1-member composite has 0
        // boundaries and therefore NO handoffs — don't claim "1 keys" or "seam
        // markers at each key handoff". Pluralize and guard the handoff clause.
        const nBoundaries = view.segmentBoundaries?.length ?? 0;
        const nKeys = nBoundaries + 1;
        // Count the ACTIVE view's gaps — MTM gaps ≠ cash gaps (an MTM axis carries
        // its own coverage mask), so the AT summary matches the rendered charts.
        const nGaps = (view.chartGaps ?? view.missingSegments)?.length ?? 0;
        return (
          <span className="sr-only">
            Stitched from {nKeys} key{nKeys === 1 ? "" : "s"}.
            {nBoundaries > 0 ? " Seam markers at each key handoff;" : ""} {nGaps}{" "}
            gap{nGaps === 1 ? "" : "s"} shown as breaks, never as zero returns.
          </span>
        );
      })()}
      {/* Phase 103 (MTM-04): charts NOW follow the toggle, so the caption is
          basis-aware three-state (was the stale cash-only copy). F5 (IN-03):
          PRE-MOUNT this role=status region whenever the MTM toggle can render
          (composite OR single-key options) — empty under cash — so the caption is
          a CONTENT change on an existing live region, never a mount-on-toggle
          region (several SRs do not reliably announce a live region that appears at
          the same instant as its content). role="status" carries an implicit
          aria-live="polite"; it is the SINGLE authoritative announcer for the basis
          switch (the KpiStrip eyebrow's redundant aria-live was dropped).
          Three states:
            - cash                     → "" (empty, unchanged idiom)
            - MTM + bundle present     → charts DID follow → mark-to-market copy
            - MTM + bundle ABSENT      → honest fallback (stale cache / not yet
              re-derived/backfilled — Zavara pre-backfill) → cash charts + cash copy */}
      {variant !== "rest" && mtmToggleAvailable && (
        <p role="status" className="text-caption text-text-secondary">
          {/* Phase 133 (SMTM-01): the caption is now per-basis three-state. Cash → ""
              (unchanged idiom); MTM → its byte-identical two copies; smoothed → the
              smoothed sibling (present → smoothed-series copy; absent → the honest
              cash-fallback "applies to summary metrics only" copy). */}
          {basis === "mark_to_market"
            ? mtmBundlePresent
              ? "Charts show the mark-to-market series."
              : "Charts show the cash-settlement series. Mark-to-market applies to summary metrics only."
            : basis === "smoothed_mtm"
              ? smoothedBundlePresent
                ? "Charts show the smoothed mark-to-market series."
                : "Charts show the cash-settlement series. Smoothed mark-to-market applies to summary metrics only."
              : payload.dataQuality?.chartsAtMarketValue
                ? "Charts show market values, including open option positions."
                : ""}
        </p>
      )}
      {variant === "all" && (!roll.enough || rollWithheld) && (
        <NotEnoughDataPanel
          title="Rolling Metrics — Not enough data"
          body={
            rollingRecord == null
              ? "Rolling annualized figures appear once the record covers one full rolling window."
              : widenedWithheldReason(rollVerdict?.cause === "gate" ? "rolling" : "rolling-record", rollingRecord)
          }
        />
      )}
      {variant === "all" && !beta.enough && cmpKey !== "none" && (
        <NotEnoughDataPanel
          title="Rolling β — Not enough data"
          body="Strategy history is too short to compute even a 30-day rolling beta against the comparator. This panel will appear once the strategy has at least ~35 observations."
        />
      )}
      {variant === "all" && volMatchedNoVol && (
        <NotEnoughDataPanel
          title={<><Term k="volatility_matched">Volatility Matched</Term> — Not available</>}
          body="The strategy or the comparator has no measurable volatility on this basis, so there is no scale to match the comparator to. This panel will appear once both do."
        />
      )}
    </>
  );
}

const ROLL_LABEL_RE = /\((6mo|30d|90d)\)/i;

function NotEnoughDataPanel({ title, body }: { title: ReactNode; body: string }) {
  return (
    <section className="border border-border bg-surface-subtle px-4 py-3">
      <h3 className="text-caption font-semibold uppercase tracking-[0.18em] text-text-primary">
        {title}
      </h3>
      <p className="mt-1 text-micro text-text-muted">{body}</p>
    </section>
  );
}

/**
 * Phase 148 (OWN-02) — owner-lane visibility notice, rendered ONLY when the v2
 * page resolved via the owner probe (`viewerNotice="owner_unpublished"`).
 *
 * Reuses the NotEnoughDataPanel data-panel treatment (square, flat, hairline
 * border, subtle surface) with the three UI-SPEC deltas:
 *   - body is `text-caption` (12px), NOT `text-micro` — 10-11px is too small for
 *     a load-bearing disclosure (UI-SPEC:66);
 *   - `role="note"` + `aria-label` (UI-SPEC:110) — NOT `role="alert"` (nothing
 *     went wrong) and NOT `aria-live` (server-rendered, present at load);
 *   - `mb-6` before the masthead, and `h2` because it precedes the masthead h1.
 *
 * Muted neutral by the DESIGN.md semantic-color gates: never red (a draft is
 * absence, not failure) and not amber (amber promises a one-click remedy, but
 * publication is admin-only — the owner has no action that flips it).
 *
 * Not dismissible, and it carries no print-hiding class on purpose (UI-SPEC:108):
 * a draft screenshotted or handed to an LP on paper must still carry its
 * unpublished status.
 *
 * EXPORTED (review WR-02): page.tsx's payload-pending placeholder arm renders
 * this same component when `lane === "owner"` — a draft mid-recompute is when
 * an owner is MOST likely to share the URL "for when it's ready", so the
 * placeholder must carry the disclosure too. One exported component keeps the
 * UI-SPEC copy single-sourced; do NOT inline a second copy of the banner.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * Phase 164 (SHARE-04) — TWO VARIANTS, BOTH TRUE, BECAUSE ONE SENTENCE STOPPED
 * BEING TRUE.
 *
 * The original copy said "only you can see this … anyone else who opens this
 * link sees a 404". Both clauses become FALSE the moment the owner mints a share
 * token: someone else CAN see the factsheet, and they do not get a 404. That is
 * not a cosmetic staleness — it is the platform telling an owner their draft is
 * unreachable while a recipient is reading it, which is precisely the class of
 * dishonest affordance this milestone exists to remove. The 404 sentence must
 * therefore not merely be softened; in the live-link state it must not render.
 *
 * The heading branches for the same reason. "only you can see this" is a
 * disclosure claim, not a label, and a live link falsifies it exactly as it
 * falsifies the body.
 *
 * ⚠️ `hasActiveShare` defaults FALSE, so every call site that does not pass it
 * gets the pre-phase-164 copy verbatim — the placeholder arm, and any future
 * caller that has no share state to offer. Absence of knowledge renders the
 * conservative sentence, never the permissive one.
 */
export function OwnerUnpublishedNotice({
  hasActiveShare = false,
  children,
}: {
  hasActiveShare?: boolean;
  /**
   * Phase 170 C1-F3 — a last row INSIDE the notice box. Only
   * `OwnerUnpublishedPanel` passes it (its share controls); absent, nothing
   * renders, so the full-factsheet mount is byte-identical.
   */
  children?: React.ReactNode;
}) {
  return (
    <section
      role="note"
      aria-label="Visibility notice"
      className="mb-6 border border-border bg-surface-subtle px-4 py-3"
    >
      <h2 className="text-caption font-semibold uppercase tracking-[0.18em] text-text-primary">
        {hasActiveShare
          ? "Unpublished — shared through your private link"
          : "Unpublished — only you can see this"}
      </h2>
      {hasActiveShare ? (
        <p className="mt-1 text-caption text-text-muted">
          This factsheet is not published, so it is not listed on Quantalyze. A private share
          link is live: anyone holding that link can view this factsheet until you revoke it.
        </p>
      ) : (
        <p className="mt-1 text-caption text-text-muted">
          This factsheet is visible only from the account that uploaded the strategy. Anyone else who
          opens this link sees a 404 until Quantalyze review publishes it. You can create a private
          share link to let someone view it without publishing.
        </p>
      )}
      {children}
    </section>
  );
}

/**
 * Phase 164 (SHARE-04) — the owner's visibility notice WITH the controls it
 * talks about, for render paths that never reach `<FactsheetView>`.
 *
 * ⛔ WHY THIS EXISTS. `page.tsx`'s pending-state early return (the "still
 * computing" placeholder) rendered `OwnerUnpublishedNotice` alone. That notice
 * ends with "You can create a private share link to let someone view it without
 * publishing" — and on that path there was no control to do it. MEASURED
 * 2026-08-28 in the browser: zero clickable elements on the whole page, under a
 * sentence promising a capability. That is the same dishonesty class SHARE-04
 * exists to close, reappearing on the one render the class review did not walk.
 * The placeholder's own comment says the pending state "is when an owner is MOST
 * likely to share the URL", which makes the omission worse, not incidental.
 *
 * ⛔ WHY THE NOTICE AND THE CONTROLS SHARE ONE STATE, rather than the caller
 * passing `hasActiveShare` to a notice and mounting buttons beside it. Minting
 * flips the notice's own text to "shared through your private link … until you
 * revoke it". If the controls were not driven by the SAME `shareLive`, fixing
 * the missing mint button would have manufactured a second false claim on the
 * next render: a notice promising revocation with no revoke control. Both
 * controls hang off this one state, exactly as `FactsheetView` does.
 */
export function OwnerUnpublishedPanel({
  strategyId,
  hasActiveShare = false,
  onShareLiveChange,
  shareNote,
}: {
  strategyId: string;
  hasActiveShare?: boolean;
  /**
   * Phase 164.6.6.3.1 D-05 — a host keeps its OWN label in step with the panel
   * (the /strategies row's "Manage private link" Modal). Called with the new
   * live state after a mint (true) and after a revoke 2xx or 404 (false), on
   * the event path only: never at mount, never inside a state updater, never on
   * a failed revoke. Absent, nothing is called and every other mount is
   * byte-identical.
   */
  onShareLiveChange?: (live: boolean) => void;
  /**
   * Phase 167.2 / KCS-12 (S7) — what a recipient of this strategy's private
   * link sees right now, rendered as the panel's last child. Only the owner
   * pending page passes it; absent, no element renders, so every other mount
   * is byte-identical.
   *
   * Phase 238 (FACT-05): a string keeps the `ContactPointerText` path (its
   * "contact form" phrase links the support topic with this strategy's id). A
   * node, built on the server (the lead plus the action's own renderer), is
   * rendered as is inside the same `p`.
   */
  shareNote?: string | ReactNode;
}) {
  const [shareLive, setShareLiveState] = React.useState(hasActiveShare);
  // One setter for both children: the panel's own state and the host stay on the
  // same value. The host callback runs here, on the event path.
  const setShareLive = React.useCallback(
    (live: boolean) => {
      setShareLiveState(live);
      onShareLiveChange?.(live);
    },
    [onShareLiveChange],
  );

  return (
    <div className="mb-6">
      {/* Phase 170 C1-F3 — the controls are the notice's own last row, one
          layer, instead of a separate row pulled up under the box by a
          negative margin. */}
      <OwnerUnpublishedNotice hasActiveShare={shareLive}>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <ShareLinkButton
            strategyId={strategyId}
            ownerShare={{ hasActiveShare: shareLive }}
            onShareLiveChange={setShareLive}
          />
          {shareLive && (
            <ShareRevokeControl
              strategyId={strategyId}
              onShareLiveChange={setShareLive}
            />
          )}
        </div>
      </OwnerUnpublishedNotice>
      {shareNote && (
        <p className="mt-2 text-fixed-12 text-text-muted">
          {typeof shareNote === "string" ? (
            <ContactPointerText
              text={shareNote}
              href={contactHref({ topic: "support", strategy: strategyId })}
            />
          ) : (
            shareNote
          )}
        </p>
      )}
    </div>
  );
}

/**
 * Phase 164 (SHARE-01) — the RECIPIENT-lane visibility notice, rendered only
 * when the tokenized route passes `viewerNotice="shared_privately"`.
 *
 * Deliberately the SAME visual shape as `OwnerUnpublishedNotice` (square, flat,
 * hairline border, subtle surface, `role="note"`, muted neutral, `mb-6` before
 * the masthead, `h2` because it precedes the masthead h1) — the two are the same
 * KIND of statement, "here is who can see this document", and rendering them
 * differently would imply a distinction that does not exist.
 *
 * The copy does two jobs and neither is optional. It tells the recipient the
 * document is private, so they understand this is not a public listing they
 * stumbled onto. And it says Quantalyze has not published or reviewed it, so a
 * strategy that never passed review cannot borrow the platform's credibility
 * from the surrounding chrome. Muted neutral by the DESIGN.md semantic-color
 * gates: not red (nothing failed) and not amber (there is no one-click remedy).
 */
export function SharedPrivatelyNotice() {
  return (
    <section
      role="note"
      aria-label="Visibility notice"
      className="mb-6 border border-border bg-surface-subtle px-4 py-3"
    >
      <h2 className="text-caption font-semibold uppercase tracking-[0.18em] text-text-primary">
        Shared privately
      </h2>
      <p className="mt-1 text-caption text-text-muted">
        The owner of this strategy shared this factsheet with you through a private link.
        It is not published on Quantalyze and has not been reviewed by Quantalyze. The owner
        can turn the link off at any time.
      </p>
    </section>
  );
}

/**
 * 311 D-08 — the admin lane's visibility notice, same shape as the two above for the same
 * reason. Without it an admin reads a strategy nobody approved as a published one.
 */
export function AdminReviewNotice() {
  return (
    <section
      role="note"
      aria-label="Visibility notice"
      className="mb-6 border border-border bg-surface-subtle px-4 py-3"
    >
      <h2 className="text-caption font-semibold uppercase tracking-[0.18em] text-text-primary">
        Waiting for review
      </h2>
      <p className="mt-1 text-caption text-text-muted">
        This factsheet is not published. You can open it because you are an admin. Allocators and
        visitors who open this link see a 404 until the strategy is approved.
      </p>
    </section>
  );
}

/**
 * Phase 164.6.6.2.1 (D-06, UI-SPEC B): the sentence under the USD view's masthead
 * that says how the figures were made and which days they leave out. Prints, so
 * it lives in the masthead rather than the (non-printing) ControlBar.
 */
function UsdDisclosure({ usdView }: { usdView: FactsheetUsdView }) {
  const end = formatCloseDay(usdView.usdEnd);
  const priced = usdView.leadingHole ? `Priced from ${formatCloseDay(usdView.usdStart)} through ${end}.` : `Priced through ${end}.`;
  const m = usdView.unpricedDays.length;
  const k = usdView.removedReturns;
  const note =
    m > 0
      ? `No ${usdView.convertedFrom} close for ${m} ${m === 1 ? "day" : "days"}: ${formatUnpricedDays(usdView.unpricedDays)}. ` +
        `${k} daily USD ${k === 1 ? "return that needs" : "returns that need"} ${m === 1 ? "that close" : "those closes"} ` +
        `${k === 1 ? "is" : "are"} left out, so every USD figure here is computed over priced days only.`
      : null;
  return (
    <div className="mt-4 flex max-w-3xl flex-col gap-1" data-image-note data-testid="factsheet-usd-disclosure">
      <p className="text-caption text-text-muted">
        Shown in USD, converted from {usdView.convertedFrom} at the stored daily {usdView.convertedFrom} close. {priced}
      </p>
      {note && (
        <p className="text-caption text-text-muted" data-testid="factsheet-usd-unpriced-note">
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * Phase 256 OKXUNITSWITCH (SC-3, UI-SPEC B): the sentence under the masthead that says an
 * account moved from one unit into another, and, when the USD figures leave coin-segment days
 * out for want of a stored close, which days. It prints, because the masthead prints. Neutral
 * tone only (UI-SPEC rule 5): a denomination is a fact, not a warning. It never renders with
 * a `UsdDisclosure` (a switched strategy has no `usdView`). Phase 261 R3-07 adds one more
 * neutral line naming the days whose USD return is estimated from daily holdings.
 */
function UnitSwitchDisclosure({ unitSwitch, unitSegments }: { unitSwitch: UnitSwitchView; unitSegments: UnitSegmentsView | undefined }) {
  const unpricedNote = unitSegments ? unitSwitchUnpricedNote(unitSwitch, unitSegments.unpricedDays) : "";
  const withheldNote = unitSegments ? unitSwitchWithheldNote(unitSwitch, unitSegments.withheldDays) : "";
  const estimatedNote = unitSegments ? unitSwitchEstimatedNote(unitSwitch, unitSegments.estimatedDays) : "";
  return (
    <div className="mt-4 flex max-w-3xl flex-col gap-1" data-image-note data-testid="factsheet-unit-switch-disclosure">
      <p className="text-caption text-text-muted">{unitSwitchMastheadLine(unitSwitch)}</p>
      {unpricedNote !== "" && (
        <p className="text-caption text-text-muted" data-testid="factsheet-unit-switch-unpriced-note">
          {unpricedNote}
        </p>
      )}
      {withheldNote !== "" && (
        <p className="text-caption text-text-muted" data-testid="factsheet-unit-switch-withheld-note">
          {withheldNote}
        </p>
      )}
      {estimatedNote !== "" && (
        <p className="text-caption text-text-muted" data-testid="factsheet-unit-switch-estimated-note">
          {estimatedNote}
        </p>
      )}
      {!unitSegments && (
        <p className="text-caption text-text-muted" data-testid="factsheet-unit-switch-segments-unavailable">
          {unitSwitchSegmentsUnavailableNote(unitSwitch)}
        </p>
      )}
    </div>
  );
}

function FactsheetHeader({
  payload: payloadProp,
  ownershipMark,
  showAum = false,
}: {
  payload: FactsheetPayload;
} & Pick<OwnerLaneProps, "ownershipMark" | "showAum">) {
  // Phase 164.6.6.2.1 (D-19, UI-SPEC rule 4): every identity element below (H1,
  // unit chip, trust tier, FreshnessChip, SeriesRecencyLine, CapacityChip) reads
  // the NATIVE payload, in both views. The frozen provider is handed the selected
  // payload, so `usePayload()` must never be used in this component. Outside a
  // UnitViewProvider (composer, `/strategy/[id]/v2`) the prop is the only payload.
  const unitView = useUnitView();
  const payload = unitView?.nativePayload ?? payloadProp;
  // Phase 164.6.6.2 (D-08, D-09): the ONE field every unit surface reads.
  const returnsUnit = payload.returnsUnit ?? null;
  const exchanges = payload.supportedExchanges.length > 0 ? payload.supportedExchanges.join(", ") : null;
  // Phase 170.2 (SC-4, D-09, UI-SPEC M-1..M-3): a CSV-ingested strategy that
  // declares a venue states it once, in the tier row. The marker is the STORED
  // `strategies.source` (payload.source), NOT `ingestSource`, which is derived
  // from `daily_returns` (NULL on every PROD strategy, so "api") and forced to
  // "csv" for composites. The venue is verbatim and in stored order, exactly as
  // the chip line prints exchanges.
  const venueLabel = payload.source === "csv" ? exchanges : null;
  const leverage = payload.leverageRange;
  // Lead chip line — types / markets / subtypes / exchanges / leverage. Drop
  // empty members so the line stays tight when the registry row is sparse.
  const chips: string[] = [];
  if (payload.strategyTypes.length > 0) chips.push(payload.strategyTypes.join(", ").replace(/_/g, " "));
  if (payload.subtypes.length > 0) chips.push(payload.subtypes.map(s => s.replace(/_/g, " ")).join(", "));
  if (payload.markets.length > 0) chips.push(payload.markets.join(" · "));
  // M-5: when the venue label renders, the venue is stated there and leaves the
  // chip line, so it is stated once.
  if (exchanges && !venueLabel) chips.push(exchanges);
  if (leverage) chips.push(`leverage ${leverage}`);

  // On a CSV record the AUM, capacity, leverage and exchanges are the manager's own
  // words — say so beside the chip line and the AUM/capacity chip so readers aren't
  // misled into treating them as verified facts. (NEW-C20-02) A record without a
  // source gets no qualifier (FINDING-3, b06-silentfailure).
  const statedByManager = payload.trustTier === "csv_uploaded";
  // One tag for the venue and the chip line together; the venue says it itself only without the tag.
  const managerTag = statedByManager && chips.length > 0;

  return (
    <header className="border-b border-text pb-6">
      <p className="text-micro font-mono uppercase tracking-[0.22em] text-text-muted">
        Institutional Factsheet ·{" "}
        <span className="font-semibold text-accent">Quantalyze</span>
      </p>
      <div className="mt-2 flex flex-col sm:flex-row sm:flex-wrap sm:items-end sm:justify-between gap-4">
        {/* Grows and shrinks, so a long description never pushes the dates onto a line of their own. */}
        <div className="min-w-0 max-w-3xl sm:flex-1 sm:basis-80">
          {returnsUnit ? (
            // Phase 164.6.6.2 (D-09, UI-SPEC A1): the unit sits WITH the name, in a
            // flex wrapper. Only when a unit is set: a USD render keeps the bare <h1>
            // with no wrapper, byte-for-byte. (Phase 200 D-09: the owner arm that also
            // carried `Rename…` is gone; renaming lives on the edit page only.)
            <div className="flex flex-wrap items-baseline gap-3">
              <h1 className={MASTHEAD_H1}>{payload.strategyName}</h1>
              <ReturnsUnitChip unit={returnsUnit} />
            </div>
          ) : (
            <h1 className={MASTHEAD_H1}>{payload.strategyName}</h1>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2 sm:gap-3">
            <TrustTierLabel trustTier={sourceTier(payload.trustTier, payload.dataQuality?.composite)} />
            {/* READ-ONLY here (D-09: the mark is SET from /my-strategies).
                Absent prop or an unmarked row ⇒ zero nodes. */}
            <OwnershipTag mark={ownershipMark} />
            {venueLabel && (
              <span data-testid="masthead-venue-label" className="text-caption text-text-secondary">
                {managerTag ? venueLabel : `${venueLabel} · stated by the manager`}
              </span>
            )}
            {/* M-5: with the venue label present, an emptied chip line is omitted
                rather than printing "—". Every masthead without the label keeps
                today's "—" fallback byte-for-byte. */}
            {(chips.length > 0 || !venueLabel) && (
              <span className="text-caption text-text-secondary">{chips.length > 0 ? chips.join(" · ") : "—"}</span>
            )}
            {managerTag && (
              <span
                className="text-micro font-mono uppercase tracking-[0.14em] px-1.5 py-0.5 rounded-sm"
                style={{
                  color: "var(--color-warning, #B45309)",
                  background: "color-mix(in srgb, var(--color-warning, #B45309) 12%, transparent)",
                }}
                title="These fields (exchanges, leverage, markets) are author-declared and have not been verified by Quantalyze"
              >
                stated by the manager
              </span>
            )}
          </div>
          {payload.description && (
            <p className="mt-3 sm:mt-4 text-body leading-relaxed text-text-2">
              {payload.description}
            </p>
          )}
        </div>
        <div className="text-left sm:text-right flex flex-row sm:flex-col items-start sm:items-end gap-6 sm:gap-3 flex-wrap">
          {/* Phase 162 / HONEST-02 (D-162-2, UI-SPEC C-1) — the recency line
              stacks DIRECTLY BELOW the chip's date line, so the wrapper (not
              FreshnessChip) owns the pairing. Putting the line INSIDE the chip
              would have been the shorter diff and is still the wrong one: the
              chip's anatomy is one label row + one date line, and the line is a
              sentence in its own right (pinned by
              FactsheetView.recency-line.test.tsx F-1 and F-4).

              ⚠️ Both components now read `payload.dates`, and that is the point,
              not a leak: the founder's 2026-08-26 ruling superseded D-162-2's
              "existing badge logic is untouched" half, so the chip's TONE and
              the line's sentence state one fact from one derivation
              (`resolveSeriesEnd`). READ F-4 ACCORDINGLY — its prose still says
              the chip "consumes only computedAt", which is no longer true. It
              passes because its two fixtures share a 112-day-old `computedAt`,
              which is stale enough to bind the verdict on BOTH sides (series
              known-old vs series unknown → same "Computed · old"). It is a
              structural-independence pin now, not a data-independence one. */}
          <div>
            <FreshnessChip
              computedAt={payload.computedAt}
              seriesDates={payload.dates}
              lastStatedDay={payload.dataQuality?.tinyBaseDays?.at(-1)}
            />
            <SeriesRecencyLine seriesDates={payload.dates} />
          </div>
          {showAum && payload.aum != null && (
            <CapacityChip
              aum={payload.aum}
              maxCapacity={payload.maxCapacity}
              statedByManager={statedByManager}
              unit={returnsUnit}
            />
          )}
        </div>
      </div>
      {/* Phase 313 (DP S8): what is true of the whole record, read left to right across the page. These
          sentences used to stack in the narrow, right-aligned date column. The block takes no room when
          no line in it renders. */}
      <div data-testid="data-notes" className="mt-5 hidden gap-x-6 gap-y-1 has-[p]:grid sm:grid-cols-[7rem_1fr]">
        <h2 className="pt-1 font-mono text-micro uppercase tracking-[0.18em] text-text-muted">Data notes</h2>
        <div className="max-w-3xl">
        {/* Phase 190 D-03 / D-06 (FQ190-UPDATING): a re-run is in progress
            over a stored result, so the figures below are from the last
            completed computation. It sits after the recency line so the
            chip + recency pair stays adjacent (F-1/F-4 above), and before
            the trade-fetch line. No live region: it is server-rendered and
            present at load, like OwnerUnpublishedNotice, so there is
            nothing to announce. Renders from the payload alone, so every
            lane (public, owner, share link, discovery) shows it. */}
        {payload.analyticsUpdating === true && (
          <p
            data-testid="factsheet-analytics-updating"
            data-degrade-id="factsheet.analytics-updating"
            className="mt-1 text-caption text-text-muted"
          >
            {ANALYTICS_UPDATING_LINE}
          </p>
        )}
        {/* Phase 167.1.2.2.2 (TRADESYNC, D-06/D-10): the last successful
            trade fetch, a sentence of its own directly after the series
            line, shown to EVERY viewer (anon on a published strategy,
            allocator, owner) and not hidden in print. NOT inside
            FreshnessChip: its "Computed" eyebrow names `computed_at`
            correctly and was never a "Synced" claim. */}
        <TradeFetchLine
          tradesFetchedAt={payload.tradesFetchedAt}
          tradeFetchVenue={payload.tradeFetchVenue}
        />
        {/* D-02 / F1: each named unrecovered gap, newest first, directly
            after the trade-fetch line. A statement about the whole record,
            so it sits in the header (what survives printing), not in the
            chart seam. Server truth only (`payload.unrecoveredGaps`). */}
        <UnrecoveredGapLines
          gaps={payload.unrecoveredGaps}
          unavailable={payload.unrecoveredGapsUnavailable}
        />
        {/* D-06: each range rebuilt from OKX's quarterly statement, directly
            after the gap lines so a partly rebuilt gap shows both (SC-4).
            Shown to every viewer; server truth only
            (`payload.reconstructedRanges`). */}
        <ReconstructedRangeLines
          ranges={payload.reconstructedRanges}
          unavailable={payload.reconstructedRangesUnavailable}
        />
        </div>
      </div>
      {unitView?.view === "usd" && unitView.nativePayload.usdView && (
        <UsdDisclosure usdView={unitView.nativePayload.usdView} />
      )}
      {payload.unitSwitch && (
        <UnitSwitchDisclosure unitSwitch={payload.unitSwitch} unitSegments={payload.unitSegments} />
      )}
    </header>
  );
}

function formatUsdCompact(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
}

/**
 * The resolved return series' END — the ONE derivation of "how far does the
 * track record run", shared by `FreshnessChip` and `SeriesRecencyLine` below.
 *
 * It exists as a shared function rather than twice inline for the same reason
 * F-2 compares two RENDERED dates: the chip's tone and the line's sentence now
 * state one fact, and two independent derivations of one fact are how a number
 * and a picture drift apart. Returns null when there is no resolvable end —
 * empty series, or a last point `formatIsoDate` cannot parse (it answers "—").
 * Callers must treat null as "unknown", never as "fine".
 */
function resolveSeriesEnd(seriesDates: string[]): { iso: string; formatted: string } | null {
  const last = seriesDates.length > 0 ? seriesDates[seriesDates.length - 1] : null;
  if (!last) return null;
  const formatted = formatIsoDate(last);
  if (formatted === "—") return null;
  return { iso: last, formatted };
}

/** The chip's freshness verdicts, plus `unknown` (Phase 162 / HONEST-02). */
type FreshnessTone = "fresh" | "unknown" | "stale" | "old" | "future" | "neutral";

/**
 * THE chip ladder — 3d / 7d — applied to an age in days. Extracted verbatim
 * from the tone ternary it replaces so the series arm below reuses the SAME
 * thresholds. HONEST-02 deliberately introduces NO new threshold: UI-SPEC C-1
 * records that `computeFreshness` (12h/48h) and this chip (3d/7d) already
 * disagree, and a fourth ladder for the series would compound it.
 *
 * Phase 163 / HONEST-08 — the two numbers now LIVE in lib/freshness.ts and are
 * imported here. The discovery-list badge had to judge a return series too,
 * and transcribing 3 and 7 into a second file is how the list and this chip
 * came to disagree about the same strategy in the first place (a row reading
 * "Synced 7h ago" beside a factsheet reading `Track record · old`). The
 * literals moved; the ladder did not change.
 */
function bucketByAge(days: number, arm: "sync" | "series"): FreshnessTone {
  // A future date (days < 0) means the timestamp is ahead of now — treat as
  // neutral/suspicious, never "fresh". (NEW-C20-07)
  //
  // ⛔ THE FUTURE ALLOWANCE IS DERIVED FROM THE ARM, NOT PASSED IN (WR-06-UTC,
  // Phase 164.2). This function is called TWICE and the two calls must NOT get
  // the same tolerance: the `"sync"` arm judges `computedAt` — an INSTANT our
  // own pipeline wrote, where NEW-C20-07's bare zero is exactly right and C-10
  // is the tripwire that says so — while the `"series"` arm judges the SERIES
  // end, which is a UTC DATE and can legitimately sit a calendar day ahead of a
  // browser west of UTC.
  //
  // That split used to ride on a `futureAllowanceDays = 0` default, i.e. on
  // every caller remembering not to pass a number to the sync arm. It is now
  // carried by the TYPE: the allowance is not a parameter at all, so widening
  // the series tolerance cannot reach `computedAt`, and a future compute
  // timestamp stays `future — check data` no matter how far the series arm's
  // tolerance ever moves. The only remaining mistake — naming the wrong arm —
  // is a discriminant a reader can check at the call site.
  const futureAllowanceDays = arm === "series" ? SERIES_END_FUTURE_ALLOWANCE_DAYS : 0;
  if (!Number.isFinite(days)) return "neutral";
  if (days < 0) return -days <= futureAllowanceDays ? "fresh" : "future";
  if (days <= SERIES_FRESH_DAYS) return "fresh";
  if (days <= SERIES_STALE_DAYS) return "stale";
  return "old";
}

/**
 * How pessimistic each verdict is. The chip states the WORST of what it knows,
 * so this ordering is load-bearing, not cosmetic:
 *
 *   `unknown` sits ABOVE `fresh` — an unresolvable series end cannot support a
 *   freshness claim, so a fresh job over an unknown track reads "—", not green.
 *
 *   `unknown` sits BELOW `stale`/`old` — those are DEFINITE claims the chip has
 *   evidence for ("this job last ran 112 days ago"). Letting a mere absence of
 *   series data erase a known-bad job age would trade a fact for a shrug.
 */
const TONE_RANK: Record<Exclude<FreshnessTone, "neutral">, number> = {
  fresh: 0,
  unknown: 1,
  stale: 2,
  old: 3,
  future: 4,
};

/**
 * Data freshness — institutional buyers reject stale reports.
 * Green ≤ 3d, amber 3-7d, red >7d. Date below.
 *
 * Phase 162 / HONEST-02 (founder ruling 2026-08-26) — THE CHIP BUCKETS ON THE
 * STALER OF TWO FACTS: when the analytics job last RAN (`computedAt`) and where
 * the TRACK RECORD ends (last point of the resolved return series). Before this,
 * it read `computedAt` alone, so the 162 census subject — a live, error-free,
 * still-polling key whose venue-side watermark had not moved in 111 days —
 * rendered `Computed · fresh` in green one line above "Track record through
 * May 6, 2026". Both statements were literally true and the pair was a lie: the
 * chip is a claim about the JOB and every reader takes it as a claim about the
 * STRATEGY. 162-07 shipped the line beside it on the additive contract D-162-2;
 * the founder then ruled the badge itself must stop making the claim.
 *
 * THE SUBJECT IS NAMED, NOT ASSUMED. "Computed · old" beside a date computed an
 * hour ago would just move the contradiction. So the eyebrow names whichever
 * fact is driving the verdict: `Computed · …` while the job is the stalest
 * thing here (unchanged — every previously-shipped render still reads exactly
 * this), and `Track record · …` on the one new arm, where a recent job sits over
 * a dead track.
 *
 * THE DATE LINE ALWAYS BELONGS TO THE SUBJECT (Phase 169 D-16, SC5). Until 169
 * the date line kept stamping the compute date even under "Track record", so
 * the chip said "track record: old" over a date from this morning. On the
 * "Track record" arm the date line now shows the series end and its age, and
 * the compute date moves to its own line labelled "Computed", so provenance is
 * kept and every date on the chip names what it is a date of. On the
 * "Computed" arm the render is exactly what it was. No threshold, tone or
 * formatter was added: the ladder is the 3d / 7d one above.
 */
function FreshnessChip({
  computedAt,
  seriesDates,
  lastStatedDay,
}: {
  computedAt: string;
  seriesDates: string[];
  /** Phase 302: the last day measured on a near-empty account, which has no return row. */
  lastStatedDay?: string;
}) {
  // Hooks must run unconditionally and in the same order every render, so this
  // useState is hoisted ABOVE the never-computed early-return below
  // (react-hooks/rules-of-hooks). The initializer runs once per mount so render
  // stays pure — Date.now() inline would be flagged impure-in-render. Hour
  // resolution is fine for the "fresh / stale / old" bucketing; nowMs is only
  // consumed on the non-sentinel path.
  const [nowMs] = React.useState(() => Date.now());
  // The never-computed stamp (`NEVER_COMPUTED_STAMP`, the server's stand-in for a NULL
  // analytics.computed_at, Phase 238 FACT-03) means the strategy has no compute date. Render a
  // graceful "not computed" chip rather than "Jan 1, 1970 (~20000d)", which looks like a data
  // bug to institutional viewers. (RED-TEAM-M4)
  if (isNeverComputedStamp(computedAt)) {
    return (
      <div>
        <div className="flex items-center sm:justify-end gap-1.5 text-micro font-mono uppercase tracking-[0.18em] text-text-muted">
          <span aria-hidden className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: "var(--color-text-muted)" }} />
          Computed · not yet
        </div>
        <p className="mt-1 text-small font-mono tabular-nums text-text-secondary">
          —
        </p>
      </div>
    );
  }
  const d = new Date(computedAt);
  // Whole elapsed days, like "Last trades fetched", and the same number for the colour and the text.
  const days = Math.floor((nowMs - d.getTime()) / 86_400_000);
  const jobTone = bucketByAge(days, "sync");
  // The series arm. `resolveSeriesEnd` is the SAME derivation SeriesRecencyLine
  // renders, so the chip and the sentence below it can never disagree about
  // where the track record ends.
  // Phase 302: unless the run states a LATER day as measured without a return row. The chip then
  // judges and dates that day and calls it "Data"; the sentence below keeps the last day that has
  // a return.
  const lastRow = resolveSeriesEnd(seriesDates)?.iso;
  const covered = coveredSeriesEnd(lastRow, lastStatedDay);
  const seriesEnd = resolveSeriesEnd(covered ? [covered] : []);
  // 169 review WR-04: the series end is a UTC DATE, so its age is whole elapsed
  // days (floor), and the tone is bucketed on the SAME number the date line
  // prints. Bucketing the fractional age while printing the floored one read
  // "old (7d)" and "stale (3d)" for most of each boundary day, against the
  // ladder above. The future allowance holds: a bar dated tomorrow west of UTC
  // is floor(-0.4) = -1, within SERIES_END_FUTURE_ALLOWANCE_DAYS; two days
  // ahead is -2, still `future`.
  const seriesAgeDays = seriesEnd
    ? Math.floor((nowMs - new Date(seriesEnd.iso).getTime()) / 86_400_000)
    : NaN;
  const seriesAgeTone: FreshnessTone = seriesEnd
    ? bucketByAge(
        seriesAgeDays,
        // WR-06-UTC — the SERIES arm, and the only one whose discriminant
        // unlocks `SERIES_END_FUTURE_ALLOWANCE_DAYS`. The badge's
        // `bucketSeriesAge` reads the same constant from the same file, so
        // tomorrow's bar cannot read `fresh` on the discovery list and
        // `future — check data` here.
        "series",
      )
    : "unknown";
  // `resolveSeriesEnd` only ever returns a date `formatIsoDate` already parsed,
  // so `bucketByAge` cannot answer "neutral" here. Mapped rather than asserted:
  // if that ever stopped holding, the honest read of an unreadable series end
  // is "unknown", and NEVER a freshness claim.
  const seriesTone: Exclude<FreshnessTone, "neutral"> =
    seriesAgeTone === "neutral" ? "unknown" : seriesAgeTone;
  // An unparseable `computedAt` keeps its own arm: "—", muted, no claim. It is
  // already the most cautious render, and a series cannot make it worse.
  // Otherwise the verdict is the STALER of the two, and the eyebrow's subject
  // is whichever fact carried it there.
  const seriesIsBinding =
    jobTone !== "neutral" && TONE_RANK[seriesTone] > TONE_RANK[jobTone];
  const tone: FreshnessTone = seriesIsBinding ? seriesTone : jobTone;
  // Phase 302: the track record ends at its last return, so a later covered day is "Data".
  const seriesSubject = covered !== null && covered !== lastRow ? "Data" : "Track record";
  const subject = seriesIsBinding ? seriesSubject : "Computed";
  const toneColor =
    tone === "fresh" ? "var(--color-positive)" :
    tone === "stale" ? "var(--color-warning, #B45309)" :
    tone === "old" ? "var(--color-negative)" : "var(--color-text-muted)";
  const label =
    tone === "fresh" ? "fresh"
    : tone === "stale" ? "stale"
    : tone === "old" ? "old"
    : tone === "future" ? "future — check data"
    : "—";
  // Phase 169 D-16 (SC5): the date line belongs to the SUBJECT. Under
  // "Track record" it is the series end and its age, read from the same
  // `seriesEnd` the tone used (one derivation, so it matches SeriesRecencyLine
  // byte for byte); an unknown end prints "—", never the compute date. The
  // series age is already whole elapsed days (floor, above), the same value the
  // tone was bucketed on: Math.round would call a bar dated 120 days ago "121d"
  // every afternoon UTC.
  const dateText = seriesIsBinding ? (seriesEnd?.formatted ?? "—") : formatIsoDate(computedAt);
  const ageDays = seriesIsBinding ? seriesAgeDays : days;
  return (
    <div>
      <div className="flex items-center sm:justify-end gap-1.5 text-micro font-mono uppercase tracking-[0.18em] text-text-muted">
        <span aria-hidden className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: toneColor }} />
        {subject} · {label}
      </div>
      <p className="mt-1 text-small font-mono tabular-nums text-text-secondary">
        {dateText}
        {Number.isFinite(ageDays) && ageDays >= 0 && <span className="ml-1 text-text-muted">({ageDays}d)</span>}
      </p>
      {seriesIsBinding && (
        <p className="mt-0.5 text-caption font-mono tabular-nums text-text-muted">
          Computed {formatIsoDate(computedAt)}
        </p>
      )}
    </div>
  );
}

/**
 * Series-recency line — Phase 162 / HONEST-02 (D-162-2, UI-SPEC § C-1).
 *
 * WHY this line exists. `FreshnessChip` above stamps when the analytics job
 * last RAN. That is not the same fact as how current the TRACK RECORD is: an
 * account whose fills stopped months ago still gets polled and still gets
 * recomputed, so when this line shipped the chip read "fresh" over a series
 * that had ended in the spring. The 162 census measured exactly that case — a
 * live, polling, error-free key whose venue-side watermark had not moved in
 * 111 days. Without this line an allocator read a green chip and inferred a
 * live track record.
 *
 * DATA SOURCE — the whole point. The date is the LAST POINT OF THE RESOLVED
 * RETURN SERIES (`payload.dates`, built by the read path from
 * `resolveDailyReturnSeries`, src/lib/factsheet/resolve-series.ts). That is a
 * value only a real analytics run over real fills can advance. NEVER
 * `computed_at`, NEVER `last_sync_at` — both advance for an account that has
 * not traded, which is precisely the dishonesty this line exists to kill.
 *
 * ADDITIVE BY CONTRACT (D-162-2): no staleness threshold of its own, no tone,
 * no fourth ladder. The repo already carries one known
 * chip-vs-`computeFreshness` threshold disagreement; a fourth ladder here
 * would make it worse. Tone stays on the chip, which earns it.
 *
 * ⚠️ D-162-2's OTHER half — "existing badge logic is untouched" — was
 * SUPERSEDED by the founder on 2026-08-26: fix the badge too, not just the line
 * beside it. The chip now buckets on the staler of the job and THIS series end,
 * through the shared `resolveSeriesEnd` above. What survives unchanged is this
 * line's own contract: it still states a dated fact, still carries no tone, and
 * still introduces no threshold — the chip reuses ITS OWN 3d/7d ladder for the
 * series arm rather than inventing one here.
 */
function SeriesRecencyLine({ seriesDates }: { seriesDates: string[] }) {
  // `resolveSeriesEnd` (above) holds BOTH halves of what used to be inline
  // here: the last-point pick, and `formatIsoDate` — the SAME formatter the
  // chip's date line one row above calls. Two formatters on adjacent lines is
  // the drift the one-formatter-per-surface rule exists to prevent, and since
  // HONEST-02 the chip's TONE reads the same series end, so a second copy of
  // this derivation could put the badge and the sentence on different days.
  const end = resolveSeriesEnd(seriesDates);
  // `resolveSeriesEnd` answers null when the series is empty OR its last point
  // does not parse. UI-SPEC C-1 unknown-date rule: the line then does not
  // render AT ALL — no "Track record through —", no placeholder. A claim with
  // no date fails the print test, and the chip's "Computed · not yet" state
  // already covers the no-analytics case. Absence is the honest render here,
  // not a fallback. (The chip has its own answer to that same null: it refuses
  // to read "fresh" — see TONE_RANK.)
  if (!end) return null;
  return (
    <p className="mt-1 text-caption text-text-muted">Track record through {end.formatted}</p>
  );
}

/**
 * Trade-fetch line - Phase 167.1.2.2.2 (TRADESYNC), D-06 / D-07 / D-10.
 *
 * The sentence, its copy and its verdict live in `../trade-fetch-lines.tsx`
 * (`TradeFetchLineView`), shared with the printed tear sheet. This wrapper owns
 * the one thing that needs a hook: `now` comes from a `useState` initialiser
 * (the `FreshnessChip` precedent), so render stays pure and the line cannot
 * flicker between server and client by a clock read during render.
 */
function TradeFetchLine({
  tradesFetchedAt,
  tradeFetchVenue,
}: {
  tradesFetchedAt: string | null;
  tradeFetchVenue: string | null;
}) {
  const [nowMs] = React.useState(() => Date.now());
  return (
    <TradeFetchLineView
      tradesFetchedAt={tradesFetchedAt}
      tradeFetchVenue={tradeFetchVenue}
      nowMs={nowMs}
    />
  );
}

/**
 * AUM + capacity utilization bar. Falls back to AUM-only when max_capacity
 * is not declared. Bar fills accent for healthy utilization, warning above 80%.
 * When statedByManager=true (non-api_verified tier), labels the values as
 * author-declared to prevent them from reading as verified figures. (NEW-C20-02)
 */
function CapacityChip({
  aum,
  maxCapacity,
  statedByManager = false,
  unit = null,
}: {
  aum: number;
  maxCapacity: number | null;
  statedByManager?: boolean;
  /**
   * Phase 164.6.6.2 (D-21, UI-SPEC A12): the strategy's returns unit. `null` is
   * the USD family and keeps today's DOM exactly. With a unit the chip is an
   * honest `—`: `aum` and `maxCapacity` are declared USD figures
   * (`strategies.aum`, `strategies.max_capacity`), and the only BTC figure is the
   * live balance, which a public factsheet has never disclosed. So there is no
   * value, no `/ capacity` span and no utilization bar (BTC over USD would mix
   * units). D-21 overrides D-11, which would have shown a native balance.
   */
  unit?: string | null;
}) {
  const nativeUnit = unit != null;
  const utilization = !nativeUnit && maxCapacity && maxCapacity > 0 ? Math.min(1, aum / maxCapacity) : null;
  const tone =
    utilization == null ? "var(--color-accent)" :
    utilization > 0.9 ? "var(--color-negative)" :
    utilization > 0.7 ? "var(--color-warning, #B45309)" :
    "var(--color-accent)";
  return (
    <div className="min-w-[160px]">
      <p className="text-micro font-mono uppercase tracking-[0.18em] text-text-muted">
        AUM{statedByManager && <span className="ml-1 normal-case" style={{ color: "var(--color-warning, #B45309)" }}>(stated by the manager)</span>}
      </p>
      <p className="mt-1 text-small font-mono tabular-nums text-text-secondary">
        {nativeUnit ? "—" : formatUsdCompact(aum)}
        {!nativeUnit && maxCapacity != null && (
          <span className="ml-1 text-text-muted">/ {formatUsdCompact(maxCapacity)}</span>
        )}
      </p>
      {utilization != null && (
        <div className="mt-1.5 h-1 w-full bg-track rounded-sm overflow-hidden" aria-label={`Capacity utilization ${Math.round(utilization * 100)}%`}>
          <div
            className="h-full rounded-sm transition-all"
            style={{ width: `${utilization * 100}%`, background: tone }}
          />
        </div>
      )}
    </div>
  );
}

function KpiStrip({
  scenarioMode = false,
  comparatorLine = false,
  degradedMembersOwnerView = false,
}: {
  scenarioMode?: boolean;
  /** Phase 199 plan 18: the viewer is the owner of this data (see `FactsheetBody`'s `ownerView`).
   *  Only then does the degraded-members line name its member keys; absent it names none. */
  degradedMembersOwnerView?: boolean;
  /** Phase 196 (OQ-2, D-04), document layout only: under each of the seven headline cells, one
   *  muted line with the active comparator's value for the same figure. The Main metrics table
   *  no longer repeats the headline rows' comparator column beside them, so the strip keeps the
   *  headline comparison. Absent (the full layout): no line. */
  comparatorLine?: boolean;
}) {
  const payload = usePayload();
  const { block: cmp, key: cmpKey } = useActiveComparator();
  // Phase 90 (FS-03, D5): the SEVEN headline scalars swap cash↔MTM via the persisted
  // overlay (useBasisMetrics). Cash returns strategyMetrics untouched → single-key is
  // bit-identical (the existing kpistrip pins prove it). Phase 103 (F3/F5): α/β/IR +
  // MetricsColumn follow the active basis via the view's comparator joint (below),
  // consistent with §IV.
  //
  // Phase 107 (LEV-BB): the strip now FOLLOWS LEVERAGE via the leverage-composed
  // useBasisSeriesView (plan 01). When the view actually applied L (past the four
  // plan-01 guards) the seven scalars read the re-derived LEVERED view; otherwise the
  // persisted-basis overlay `basisM` (byte-identical to L=1 today — the SC-4 pin). The
  // α/β/IR joint follows the SAME view honestly (β→L·β / α→L·α at L≠1).
  const basis = useBasisOrCash();
  const composite = payload.dataQuality?.composite === true;
  const view = useBasisSeriesView(payload);
  const { m: basisM } = useBasisMetrics(payload);
  const mtmBundlePresent = payload.seriesByBasis?.mark_to_market != null;
  // Phase 133 (SMTM-01): the smoothed sibling — drives the smoothed arm of relativeFiguresShown
  // arm (an absent-bundle smoothed view must never show the cash joint relatives).
  const smoothedBundlePresent = payload.seriesByBasis?.smoothed_mtm != null;
  // WR-01 / IN-02 (Phase 107 review): read the DEFERRED applied leverage — the SAME
  // value `useBasisSeriesView` derived the displayed bundle from (107-03) — and gate
  // on the ONE shared `leverageApplies` predicate. This is the EXACT mirror of the
  // view's plan-01 guards BY CONSTRUCTION (one function, not a hand-duplicated copy),
  // so the seven scalars, the α/β/IR joint, AND the disclosure caption all move with
  // the view across the ~235ms re-derive window. The old immediate `useLeverage()`
  // read let the caption claim a what-if the (deferred) numbers had not yet applied.
  const appliedLeverage = useAppliedLeverage();
  const leverageApplied = leverageApplies(payload, basis, appliedLeverage);
  // Phase 169.1 (SC10, D-27): the strip follows the zoom window. `wv` is `view` BY
  // REFERENCE at full history (so everything below reads exactly as before), and the
  // active view re-derived on the selected slice otherwise. Inside a window the seven
  // scalars are the slice bundle's own: no persisted overlay and no leverage re-pin,
  // which describe the whole record.
  const { view: wv, scope } = useWindowedView(payload);
  const selected = scope.kind === "selected";
  const m = selected ? wv.strategyMetrics : leverageApplied ? view.strategyMetrics : basisM;
  const j = wv.comparators[cmpKey].joint;
  // Phase 194 (D-04 as superseded by D-15, TRUST-05): the strip's annualised cells and its one
  // muted note read the SAME verdict the rail does. The TOTAL record (`payload.figureRecord`,
  // the same object at full history and inside a range) decides whether they show; the window
  // only qualifies them with the note under a year. A selected range is never withheld for
  // being short. In the Scenario mount the record is the blend's.
  const figureRec = payload.figureRecord ?? null;
  const gateWindowSpan = selected ? coveredDays(scope.start, scope.end) : undefined;
  const gateState = figureRec ? gateAnnualized(figureRec, gateWindowSpan) : "null";
  const gv = (value: number | null | undefined) => gatedValue(value, gateState);
  // The whole record decides, not a selected range: a range of a long record keeps its CAGR.
  // A scenario blend is no strategy record and keeps both figures.
  const noYearlyRate = !scenarioMode && figureRec != null && isUnderOneYear(figureRec);
  // 169.4 review round 2 (SFH-R2 MEDIUM-2): below the paired floor the joint is
  // withheld, not absent. The α/IR cells stay (9 cells) and read "—", and one
  // muted line under the strip names the cause in the widget's words. Inside a
  // window it is the slice's own paired count (169.4 D-69 as amended, D-78).
  const jointWithheld = j ? null : (wv.comparators[cmpKey].jointWithheld ?? null);
  // A withheld window (D-27 short slice, D-82 no annualization basis) blanks the
  // joint; the α/IR slots stay, reading "—", wherever the full view shows them, so
  // the strip keeps its cell count.
  const baseBlock = view.comparators[cmpKey];
  const keepRelativeSlots = wv.withheld != null && (baseBlock.joint != null || baseBlock.jointWithheld != null);
  const cn = cmp.shortName;

  // 9 cells when a comparator is active (mockup contract). When NONE, the
  // α + IR slots collapse — render 7 cells instead of leaving empty space.
  //
  // Phase 164.6.6.3.3 (plan 09, B1-B6, UI-SPEC 3.4): at the four toned cells the printed
  // sign AND the tone come from the value ROUNDED to the cell's precision (1dp of a
  // percent for Cum. Return, CAGR and α, 2dp for Max DD), through the helper the OG
  // card shares. A value that rounds to zero is neutral and unsigned ("0.0%", never a
  // green "+0.0%" or a red "-0.0%"), and a NaN/Inf/missing value is a dash with no tone,
  // which conveys no false signal (NEW-C20-09: a zero drawdown is not bad). Max DD is
  // only ever red or neutral, so it discards the helper's `positive`.
  //
  // Phase 164.6.6.2 (D-09, UI-SPEC A2, A3): a native-unit strategy's two return
  // cells name the unit; a label too long for its cell wraps.
  const returnsUnit = payload.returnsUnit ?? null;
  // OQ-2: the comparator's value for each of the seven headline cells, from the SAME source the
  // rail's headline benchmark cells read (`headlineBenchSource`, with the rail's arguments: the
  // windowed view's comparator block, the basis, the selected flag), through the cell's own
  // formatter and the same annualisation gate `gv`. A withheld row has no source, so every line
  // reads "—"; a non-finite value prints the dash as well. No tone: a comparator figure is never
  // coloured (DESIGN.md), so the line carries no tone field at all.
  const hb =
    comparatorLine && cmpKey !== "none"
      ? headlineBenchSource(payload.dataQuality, basis, selected, wv.comparators[cmpKey])
      : undefined;
  const benchLines = comparatorLine && cmpKey !== "none"
    ? {
        cum_ret: formatSignedPercent(hb?.cum_ret, 1),
        cagr: formatSignedPercent(gv(hb?.cagr), 1),
        sharpe: num(gv(hb?.sharpe)),
        sortino: num(gv(hb?.sortino)),
        calmar: num(gv(hb?.calmar)),
        max_dd: formatUnsignedPercent(hb?.max_dd, 2),
        ann_vol: pct(gv(hb?.ann_vol), 1),
      }
    : null;
  // Phase 252 (W3, orchestrator decision 2026-11-25): inside a selected range the options-book
  // cause withholds the seven cells (and alpha and IR, below) with the same named reason as at
  // full history, because every slice of a cash-wallet series carries the artefact. A
  // chain-broken Withheld row of another cause keeps its slice figures (D-78).
  const rangeWithheld = selected && isRangeWithheld(payload.dataQuality, basis);
  const rawItems: Array<{ label: string; value: string; tone?: "positive" | "negative"; bench?: string; term?: TermKey }> = [
    { label: withUnit("Cum. Return", returnsUnit), value: formatSignedPercent(m.cum_ret, 1), tone: percentTone(m.cum_ret, 1), bench: benchLines?.cum_ret },
    { label: withUnit("CAGR", returnsUnit), value: formatSignedPercent(gv(m.cagr), 1), tone: percentTone(gv(m.cagr), 1), bench: benchLines?.cagr, term: "cagr" },
    { label: "Sharpe", value: num(gv(m.sharpe)), bench: benchLines?.sharpe, term: "sharpe" },
    { label: "Sortino", value: num(gv(m.sortino)), bench: benchLines?.sortino, term: "sortino" },
    { label: "Calmar", value: num(gv(m.calmar)), bench: benchLines?.calmar, term: "calmar" },
    { label: "Max DD", value: formatUnsignedPercent(m.max_dd, 2), tone: percentTone(m.max_dd, 2) === "negative" ? "negative" : undefined, bench: benchLines?.max_dd, term: "max_drawdown" },
    { label: "Ann. Vol", value: pct(gv(m.ann_vol), 1), bench: benchLines?.ann_vol, term: "volatility" },
  ];
  const shownItems = noYearlyRate ? rawItems.filter((it) => it.term !== "cagr" && it.term !== "calmar") : rawItems;
  const items = rangeWithheld ? shownItems.map((it) => ({ ...it, value: "—", tone: undefined })) : shownItems;
  // How many cells stand before alpha and IR join them.
  const headlineCells = items.length;
  // Phase 164.6.6.3.3 plan 13 (D-15, review WR-04): on a Withheld row at full history the
  // note under the strip says the headline figures are withheld, and α and IR are the
  // whole-record joint, which compounds across the very break that note names, so they
  // read "—" too. Same discriminator as the note (`isHeadlineWithheld`) and the same
  // scope as the note's slot: not inside a selected window (D-78: there the note is
  // `windowCoverageNote`'s and the cells are the slice's own joint) and not under a
  // what-if (a chain-broken row is not leverage-eligible, so this mirrors `spanNote`).
  //
  // Phase 252 (W3): `rangeWithheld` adds the one cause withheld inside a range too.
  // Phase 283 (UPKP-02, C4): both predicates live in benchmark-joint-state.ts, which the Advanced
  // greeks table reads too. The flat-leg line and the annualization line below are shown only
  // when the α/IR cells show the joint, so they read the same answer.
  const relativeShown = relativeFiguresShown({
    basis,
    mtmBundlePresent,
    smoothedBundlePresent,
    selected,
    rangeWithheld,
    leverageApplied,
    headlineWithheld: isHeadlineWithheld(payload.dataQuality, basis),
  });
  if ((j || jointWithheld || keepRelativeSlots) && cmpKey !== "none") {
    // F5 (phase 103) + Phase 107 (LEV-BB): α / β / IR FOLLOW the active basis AND
    // leverage via the view's joint (above), matching §IV. At L≠1 the view re-derives
    // the joint on the levered strategy leg (β→L·β / α→L·α honestly, jointMetrics on
    // the levered strat vs the un-levered benchmark), so the strip shows HONEST levered
    // α/IR — the old leverage-driven suppression is gone. ONE case still renders "—":
    //   - MTM WITHOUT a bundle: a bundle-absent read (`useBasisSeriesView` returns the
    //     payload by reference) yields the CASH joint; showing it under the MTM story
    //     would mislabel cash (the SAME discipline as the F4 rail eyebrow, which blanks
    //     when the bundle is absent). This is an orthogonal basis concern, not leverage.
    // Phase 133 (SMTM-01): suppress under EITHER persisted-overlay basis when its own
    // bundle is absent — a bundle-absent read yields the CASH joint, and showing it
    // under a non-cash story mislabels cash (the F4 rail-eyebrow discipline). Cash is
    // never suppressed. Each basis consults ITS OWN bundle-present flag.
    const shown = relativeShown ? j : null;
    items.push({
      label: `α vs ${cn}`,
      value: shown ? formatSignedPercent(shown.alpha, 1) : "—",
      tone: shown ? percentTone(shown.alpha, 1) : undefined,
      term: "alpha",
    });
    items.push({
      label: `IR vs ${cn}`,
      value: shown ? formatRatio(shown.info_ratio, 2) : "—",
      term: "information_ratio",
    });
  }
  // Phase 164.6.6.3.3 (D-01, D-03, UI-SPEC 1.3 S1): the note under the strip says which
  // span the figures cover. Since D-01 EVERY stored headline stat covers the one
  // post-break suffix (Max DD and the rest included), and since Phase 308 so do alpha and
  // IR, so one sentence fits the strip with or without those two cells. It describes the
  // STORED headline, so it appears only
  // while that is what is shown: cash basis, no what-if (a chain-broken row has no
  // what-if anyway, `leverageEligibleFor`). 169.1 review round 1 (SFH MEDIUM-2): a
  // window shows no stored figure (D-78) but does compute on a chain-broken row, so a
  // range starting before `{D}` keeps a sentence saying its figures reach back past it.
  const spanNote = selected
    ? windowCoverageNote(payload.dataQuality, basis, scope.start)
    : leverageApplied
      ? null
      : headlineCoverageNote(payload.dataQuality, basis, "strip");
  // Phase 170.6 (D-08): the sentence also says when the comparator's prices end, for the
  // windowed view this strip reads, and only when they end before that view's last date
  // (the rule §IV of the rail uses: `comparatorPartialThrough`).
  const jointFloorReason =
    jointWithheld && cmpKey !== "none"
      ? pairedFloorReason(
          cn,
          jointWithheld.paired,
          jointScope(wv.comparators[cmpKey], selected),
          jointWithheld.floor,
          comparatorPartialThrough(wv.comparators[cmpKey].through, wv.dates[wv.dates.length - 1], COMPARATOR_CALENDARS[cmpKey]),
        )
      : null;
  // Phase 164.6.6.3.3 (D-04, UI-SPEC 2.1): a flat strategy leg's α and IR cells read "—"
  // (the block's joint carries NaN for them) and ONE muted line says why. It is picked by
  // the block's present-only `flatLeg` marker, never by testing the values for NaN, and
  // only while the α/IR cells show the joint. Precedence, first match: the native-unit arm
  // (no comparator, so no α/IR cells), then the paired floor (the joint is null, so
  // `j` fails), then this. The floor line and this one therefore can never co-render.
  // D-15: a Withheld full-history strip dashes those cells (`relativeShown` false), so the line
  // is silent there too and the Withheld note stays the one stated cause.
  const flatLegLine =
    j != null && relativeShown && items.length > headlineCells && cmpKey !== "none" && wv.comparators[cmpKey].flatLeg === true
      ? flatLegReason(jointScope(wv.comparators[cmpKey], selected))
      : null;
  // Phase 194 (D-13, D-15): the strip keeps ONE muted note. Its first sentence is the rail's
  // verdict (withheld on a short TOTAL record, or the short-track note when the window is under
  // a year). When the alpha and IR cells show the active comparator's joint, the overlap
  // sentence of that block (plan 21's `jointAnnualization`) joins the same paragraph.
  const gateNote =
    figureRec && gateState === "withheld"
      ? withheldReason(scenarioMode ? "blend" : "record", figureRec)
      : figureRec && gateState === "short"
        ? shortTrackNote(scenarioMode ? "blend" : selected ? "range" : "record", gateWindowSpan ?? figureRec.spanDays ?? 0, noYearlyRate)
        : null;
  const jointAnnualization = wv.comparators[cmpKey].jointAnnualization;
  const sessionsNote =
    j != null && relativeShown && items.length > headlineCells && cmpKey !== "none" ? jointSessionsNote(wv.comparators[cmpKey]) : null;
  const overlapNote =
    jointAnnualization && j != null && relativeShown && items.length > headlineCells && cmpKey !== "none"
      ? jointAnnualization.state === "withheld"
        ? jointAnnualization.unreadable
          ? widenedWithheldReason("overlap", {
              ...(figureRec ?? { spanDays: null, observations: null, crypto: false }),
              unreadable: true,
            })
          : figureRec
            ? widenedWithheldReason("overlap", figureRec)
            : null
        : widenedShortNote("overlap", jointAnnualization.days)
      : null;
  const stripGateNote = [gateNote, sessionsNote, overlapNote].filter((t): t is string => t != null).join(" ");
  // Phase 52-06 / TYPE-04 — the strip reflows on ITS OWN width via `@container`
  // (`@`-prefixed variants), NOT the viewport. The KPI strip sits in the
  // factsheet body whose effective width varies (full ~1440 measure on the route
  // vs the narrower composer mount), so a container query keeps it from thinking
  // it is at desktop width when it isn't.
  // Phase 313: a figure never breaks and a label is never cut, so the column count follows the
  // longest figure printed. A mono character at 24 px is 14.4 px and a cell spends 25 px on padding
  // and hairline: nine columns hold 7 characters from 72rem and 8 from 79rem. On the 65rem tear
  // sheet nine columns split "-19.1%" in two.
  // Phase 170 (j), 2026-09-30: three columns at 390 px and in the ~326 px
  // composer mount broke values mid-number and ellipsised labels ("SOR…",
  // "CAL…", "MAX…"), so the narrowest rung is two columns. Every cell keeps its
  // own right + bottom hairline, and the last cell fills its row. Inline-size containment ONLY —
  // the size-containment variant collapses the strip's block size to 0
  // (Pitfall 1), so the bare `@container` host is deliberate. The host is the
  // enclosing `<section>` (an ANCESTOR of the grid), not the grid itself — an
  // element never queries its OWN container size (CSS containment spec), so a
  // same-element `@container`+`@5xl:` pairing would never reflow.
  const longest = Math.max(...items.map((it) => it.value.length));
  const containerCols =
    longest > 8
      ? "grid-cols-1 @md:grid-cols-2 @2xl:grid-cols-3"
      : items.length === 5
        ? "grid-cols-2 @3xl:grid-cols-5"
        : items.length !== 9
        ? "grid-cols-2 @md:grid-cols-3 @5xl:grid-cols-7"
        : longest > 7
          ? "grid-cols-2 @md:grid-cols-3 @[79rem]:grid-cols-9"
          : "grid-cols-2 @md:grid-cols-3 @[72rem]:grid-cols-9";
  // The last cell fills its row, so seven figures leave no empty box.
  const lastCell =
    longest > 8
      ? "@md:@max-2xl:last:odd:col-span-2 @2xl:last:nth-[3n+1]:col-span-3"
      : items.length === 5
        ? "@max-3xl:last:odd:col-span-2"
        : items.length !== 9
        ? "@max-md:last:odd:col-span-2 @md:@max-5xl:last:nth-[3n+1]:col-span-3"
        : "@max-md:last:odd:col-span-2";
  return (
    <>
      {/* Phase 90 (FS-03): persistent composite-only basis eyebrow. Reserved
          height, only the TEXT swaps on toggle → zero reflow. F5 (IN-03): the
          aria-live was REMOVED here — the PerformanceCharts role=status caption
          is the single authoritative live region for the basis switch, so the
          eyebrow no longer double-announces. */}
      {composite && (
        <p className="mt-6 text-micro uppercase tracking-[0.14em] text-text-muted">
          BASIS ·{" "}
          {/* Phase 133 (SMTM-01): three-way — smoothed earns its own label, never the
              binary-ternary "CASH SETTLEMENT" fallthrough under a smoothed basis. */}
          {basis === "mark_to_market"
            ? "MARK-TO-MARKET"
            : basis === "smoothed_mtm"
              ? "SMOOTHED MARK-TO-MARKET"
              : "CASH SETTLEMENT"}
        </p>
      )}
      {/* Phase 107 (LEV-BB, UI-SPEC Copywriting + Color): the reworded what-if
          disclosure. INSERTED only when the view actually applied leverage (never a
          reserved row) so L=1 stays byte-identical (SC-4). MUTED neutral, NOT amber —
          the levered numbers are the real re-derived levered track (honest, not a
          fabricated rescale), so a persistent "excludes financing cost" disclosure is
          steady-state information, not a recoverable warning (amber survives only on
          the transient clamp message). `role="status" aria-live="polite"` announces
          entering/leaving the what-if (replacing the deleted eyebrow's announcement).
          The gate is the EXACT mirror of the plan-01 view guards → the caption can
          never claim a what-if the view did not apply. */}
      {leverageApplied && (
        <p
          className="mt-6 text-caption text-text-muted"
          role="status"
          aria-live="polite"
        >
          {`What-if projection at ${appliedLeverage}× leverage: daily returns are scaled r → L·r and the return-derived metrics, charts, and rail re-derive; peer and event-study panels stay at base 1×. Excludes borrow, funding, and liquidation cost — not the strategy's realized track record.`}
        </p>
      )}
      {view.wipedOutOn != null && (
        <p className="mt-1 hidden text-caption text-text-muted print:block" data-image-note data-testid="total-loss-print">
          {totalLossLine(appliedLeverage, view.wipedOutOn)}
        </p>
      )}
      {/* Phase 169.1 (SC10, D-27): the range the strip's figures cover, from the
          same scope the figures use: "Full history: <start> – <end>" or
          "Selected range: <start> – <end>". The rail renders the same component
          (MetricsColumn.tsx RangeEyebrow), so the two print one string. Outside
          the role="status" leverage caption. */}
      <RangeEyebrow scope={scope} surface="strip" className="mt-6" />
      {wv.withheld === "no-annualization-basis" && (
        <p className="mt-1 text-caption text-text-muted" data-testid="window-withheld-reason">
          The figures for a selected range need an annualization basis this view does not carry. Resetting the range shows the full-history figures.
        </p>
      )}
      {wv.withheld === "after-total-loss" && (
        <p className="mt-1 text-caption text-text-muted" data-testid="window-withheld-reason">
          The selected range starts on or after the day this record would have lost everything at this leverage, so it has no figures.
        </p>
      )}
      <section
        className="mt-2 overflow-hidden @container"
        style={{
          backgroundColor: "var(--color-surface)",
          border: "1px solid var(--color-border)",
        }}
      >
      <div className={`factsheet-v2-print-grid -mr-px -mb-px grid ${containerCols}`}>
        {items.map(it => (
          <div
            key={it.label}
            // One hairline between cells: each draws its right and bottom, the outermost fall under the
            // frame's edge.
            className={`min-w-0 border-r border-b border-border px-3 py-3 sm:py-4 ${lastCell}`}
          >
            {/* 164.6.6.3.1 D-09 (item 6d): the uppercase would turn the alpha glyph
                into a capital alpha, so the label that starts with it exempts its
                first letter ("α VS BTC"). Gated on the glyph: on "Sharpe" the same
                class would render "sHARPE". A `<span className="normal-case">`
                around the glyph was measured and rejected: it splits the `<p>`'s
                own text nodes and breaks six `getByText("α vs ...")` locators
                (FactsheetBody.joint-floor / .basis). Text content stays "α vs BTC". */}
            <p
              data-testid="factsheet-kpi-label"
              className={`text-micro font-mono uppercase tracking-[0.14em] sm:tracking-[0.18em]${it.label.startsWith("α") ? " first-letter:normal-case" : ""}`}
              style={{ color: "var(--color-text-muted)" }}
            >
              {/* Phase 201 plan 09 (D-03): the Term sits INSIDE the original <p>, which keeps
                  its test id and first-letter class; the whole label is the trigger, so a
                  unit label ("CAGR in BTC") and a glyph label ("α vs BTC") stay one text node
                  to every locator that reads them. */}
              {it.term ? <Term k={it.term}>{it.label}</Term> : it.label}
            </p>
            {/* UIFIX-03 (117-03): the figure is printed in full, never clipped, ellipsized or shrunk below
                `text-h2`. Phase 313: nor broken over two lines; `containerCols` gives it the width. */}
            <p
              data-testid="factsheet-kpi-value"
              className="mt-1.5 sm:mt-2 font-mono tabular-nums text-h2 leading-tight whitespace-nowrap"
              style={{
                color:
                  it.tone === "positive"
                    ? "var(--color-positive)"
                    : it.tone === "negative"
                      ? "var(--color-negative)"
                      : "var(--color-text-primary)",
              }}
            >
              {it.value}
            </p>
            {it.bench !== undefined && (
              <p
                data-testid="factsheet-kpi-bench"
                className="mt-1 text-caption font-metric text-text-muted whitespace-nowrap"
              >
                {cn} {it.bench}
              </p>
            )}
          </div>
        ))}
      </div>
      {jointFloorReason && (
        <p
          className="px-3 sm:px-4 py-2 text-caption"
          data-testid="joint-floor-reason"
          style={{ borderTop: "1px solid var(--color-border)", color: "var(--color-text-muted)" }}
        >
          {jointFloorReason}
        </p>
      )}
      {flatLegLine && (
        <p
          className="px-3 sm:px-4 py-2 text-caption"
          data-testid="joint-flat-leg-reason"
          style={{ borderTop: "1px solid var(--color-border)", color: "var(--color-text-muted)" }}
        >
          {flatLegLine}
        </p>
      )}
      {/* Phase 194 (D-04 as superseded by D-15, D-13): the two amber short-record caveats (the
          n < 252 observation count of NEW-C20-08 and the server `insufficientWindow` flag) are
          ONE muted note. It carries the rail's verdict from the shared gate: the figures are
          withheld only when the strategy's TOTAL record is under D-15's minimum, and a window
          under a year (a selected range, a blend) only qualifies them. The wrapper and its
          `borderTop` are the retired paragraphs'. */}
      {stripGateNote !== "" && (
        <p
          className="px-3 sm:px-4 py-2 text-caption text-text-muted"
          data-testid="strip-figure-gate-note"
          style={{ borderTop: "1px solid var(--color-border)" }}
        >
          {stripGateNote}
        </p>
      )}
      {/* Phase 164.6.6.2 (D-25, founder 2026-10-08): server-truth small-base flag from
          data_quality_flags.small_base_measured. A measured day whose starting balance
          was under the unit's material equity keeps its exact return and can be
          extreme; this says so. Informational (the day is kept, the chain is not
          broken). Reuses the identical amber caveat pattern above, no new component. */}
      {/* Phase 164.6.6.2.3 (D-15, founder 2026-10-12): the same caveat is also driven by
          data_quality_flags.flow_timing_day_level_large, a measured day-level flow day whose
          deposit or withdrawal was at least the balance before it. One paragraph, so both
          flags never print two caveats; the small-balance sentence keeps its copy and the
          large-flow case says what is different about its day. */}
      {/* Phase 185 (DERIBITFLOWTIME) D-04, F3 (founder 2026-11-01, D-09): an allocator book with a
          Deribit key whose options are valued at cash raises the same paragraph through
          dataQuality.optionsCashBasis; its sentence is the third arm, after the two above. */}
      {(payload.dataQuality?.smallBaseMeasured === true ||
        payload.dataQuality?.flowTimingDayLevelLarge === true ||
        payload.dataQuality?.optionsCashBasis === true) && (
        <p
          data-image-note
          className="px-3 sm:px-4 py-2 text-caption"
          style={{
            borderTop: "1px solid var(--color-border)",
            color: "var(--color-warning, #B45309)",
          }}
        >
          {payload.dataQuality?.smallBaseMeasured === true
            ? "⚠ Some days were measured on a very small balance, so their returns can be extreme."
            : payload.dataQuality?.flowTimingDayLevelLarge === true
              ? "⚠ Some returns were measured across a deposit or withdrawal at least as large as the balance before or after it, so they can be extreme."
              : "⚠ Some days on a Deribit account were measured against its cash balance, which leaves out open option positions, so their returns can be extreme."}
        </p>
      )}
      {/* Phase 164.6.6.2.3 FLOWTIMING (D-07): server-truth flag from
          data_quality_flags.flow_timing_day_level. Some deposit or withdrawal days
          have no time of day, so the return counts that flow at the end of the day.
          An information note, never a warning: the muted token and no glyph (the
          same muted value headlineNoteColor gives a non-withheld note). Reuses the
          caveat paragraph above, no new component. */}
      {payload.dataQuality?.flowTimingDayLevel === true && (
        <p
          data-image-note
          className="px-3 sm:px-4 py-2 text-caption"
          style={{
            borderTop: "1px solid var(--color-border)",
            color: "var(--color-text-muted, #64748B)",
          }}
        >
          Flow timing at day level: some deposits and withdrawals have no time of day, so on those days we count the flow at the end of the day.
        </p>
      )}
      {/* Phase 188 (TINYBASE) D-02, D-06 (founder 2026-11-03: "A short muted note under the
          chart naming the near-empty days"): the days the rule left out because the account was
          nearly empty, counted AND named, with the threshold attached (DESIGN.md "Voice /
          microcopy"). DESIGN.md check: the muted token (a left-out day is an honest steady-state
          fact, not an amber warning and not a red failure), the sibling paragraph's classes and
          border (no new size, so the v2 4-size / 2-weight contract holds), no glyph. The days
          come through `formatUnpricedDays` unchanged (the USD-view note's formatter): every run
          is printed, none truncated, that being the formatter's own pinned contract, and a note
          whose job is to name the days must not hide some. The limits are the rule's own
          constants, never restated here; both units are named because a book can mix them. The same field (`dataQuality.tinyBaseDays`) drives the
          allocator book's note (plan 08). Days only, never an amount (T-188-13). */}
      {(payload.dataQuality?.tinyBaseDays?.length ?? 0) > 0 && (
        <p
          data-image-note
          data-testid="factsheet-tiny-base-note"
          className="px-3 sm:px-4 py-2 text-caption"
          style={{
            borderTop: "1px solid var(--color-border)",
            color: "var(--color-text-muted, #64748B)",
          }}
        >
          We leave out {payload.dataQuality!.tinyBaseDays!.length}{" "}
          {payload.dataQuality!.tinyBaseDays!.length === 1 ? "day" : "days"} on which an account was nearly empty (under{" "}
          {TINY_BASE_PERCENT}% of its highest balance over the previous {TINY_BASE_WINDOW_DAYS} days,{" "}
          {payload.dataQuality!.tinyBaseDays!.some((day) => day >= TINY_BASE_ALL_TIME_FROM) &&
            `or, from ${formatUnpricedDays([TINY_BASE_ALL_TIME_FROM])} on, of its highest balance ever, `}
          and under ${TINY_BASE_FLOOR_USD.toLocaleString("en-US")}, or {TINY_BASE_FLOOR_BTC} BTC on an account kept in BTC):{" "}
          {formatUnpricedDays(payload.dataQuality!.tinyBaseDays!)}.
        </p>
      )}
      {spanNote && (
        <p
          className="px-3 sm:px-4 py-2 text-caption"
          style={{
            borderTop: "1px solid var(--color-border)",
            color: headlineNoteColor(spanNote.variant),
          }}
        >
          {headlineNoteGlyph(spanNote.variant)}
          {spanNote.text}
        </p>
      )}
      {/* HARD-05 (Phase 93): server-truth degraded-member flag from
          data_quality_flags.degraded_members — composite members EXCLUDED from
          the stitch (a venue not yet reconstructed). Honest disclosure: their data
          is NOT in the track record. Reuses the identical NEW-C20-08 amber caveat
          pattern; strict-coerced to [] upstream so junk never renders. */}
      {(payload.dataQuality?.degradedMembers?.length ?? 0) > 0 && (
        // Phase 199 plan 18 (D-04): registered, rendered through DegradeLine. The OWNER view keeps
        // the member names and gains the contact form; any other viewer reads a line that names no
        // key, venue or count (T-199-22), with the one action a reader has.
        degradedMembersOwnerView ? (
          <DegradeLine
            id="factsheet.degraded-members"
            element="p"
            className="px-3 sm:px-4 py-2 text-caption border-t border-border text-warning"
            segments={degradeSegments("factsheet.degraded-members", {
              labels: payload.dataQuality!.degradedMembers!.map(
                (d) => `Key ${d.seq} (${venueDisplayName(d.venue)})`,
              ),
              strategyId: scenarioMode ? undefined : payload.strategyId,
            })}
          />
        ) : (
          <DegradeLine
            id="factsheet.degraded-members-recipient"
            element="p"
            className="px-3 sm:px-4 py-2 text-caption border-t border-border text-warning"
            segments={degradeSegments("factsheet.degraded-members-recipient", undefined)}
          />
        )
      )}
      </section>
    </>
  );
}

/**
 * Section TOC — sticky compact nav with anchor links to each major section.
 * Tracks the currently visible section via IntersectionObserver and marks it
 * with aria-current="location" + an active visual style.
 *
 * Each link uses fragment-id anchor jump. Hidden on print and overflow-scrolls
 * on narrow widths.
 */
function SectionNav() {
  const payload = usePayload();
  const { key: cmpKey } = useActiveComparator();
  // FINDING-10 (b06-silentfailure): Filter out sections whose content is
  // conditionally suppressed so the nav doesn't contain dead anchors.
  // "Signatures" is only rendered when (hasComparator OR a native returns unit) AND ingestSource === "api".
  const hasComparator = cmpKey !== "none";
  const sections: { id: string; label: string }[] = React.useMemo(() => [
    { id: "factsheet-perf", label: "Performance" },
    { id: "factsheet-dist", label: "Distribution" },
    { id: "factsheet-heatmaps", label: "Heatmaps" },
    { id: "factsheet-stress", label: "Stress" },
    ...((hasComparator || payload.returnsUnit != null) && payload.ingestSource === "api"
      ? [{ id: "factsheet-signatures", label: "Signatures" }]
      : []),
    { id: "factsheet-streak", label: "Streaks" },
    { id: "factsheet-metrics", label: "Metrics" },
  ], [payload.ingestSource, payload.returnsUnit, hasComparator]);
  const [active, setActive] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    // Pick the topmost intersecting section as active. rootMargin offset
    // accounts for the sticky nav so the section becomes "active" when its
    // top crosses just below the nav, not when it just barely enters view.
    const elements = sections
      .map(s => ({ id: s.id, el: document.getElementById(s.id) }))
      .filter((s): s is { id: string; el: HTMLElement } => s.el != null);
    if (elements.length === 0) return;
    const visibility = new Map<string, number>();
    const obs = new IntersectionObserver(
      entries => {
        for (const e of entries) {
          visibility.set(e.target.id, e.isIntersecting ? e.intersectionRatio : 0);
        }
        // Pick the entry with greatest intersection ratio.
        let bestId: string | null = null;
        let bestRatio = 0;
        visibility.forEach((r, id) => {
          if (r > bestRatio) { bestRatio = r; bestId = id; }
        });
        if (bestId) setActive(bestId);
      },
      { rootMargin: "-80px 0px -60% 0px", threshold: [0, 0.1, 0.5, 1] },
    );
    elements.forEach(({ el }) => obs.observe(el));
    return () => obs.disconnect();
  }, [sections]);

  return (
    <nav
      aria-label="Factsheet sections"
      className="factsheet-v2-no-print mt-4 -mx-1 overflow-x-auto"
    >
      <ul className="flex items-center gap-1 px-1 text-micro font-mono uppercase tracking-[0.18em]">
        {sections.map(s => {
          const isActive = active === s.id;
          return (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                aria-current={isActive ? "location" : undefined}
                className={
                  // pointer-coarse: bump tap target to 44px min-height per WCAG 2.5.5.
                  // UIFIX-02: clip-proof inset ring — a positive-offset outline paints
                  // OUTSIDE the anchor and is clipped by the nav's overflow-x-auto.
                  "inline-flex items-center px-2 py-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent pointer-coarse:min-h-[44px] pointer-coarse:px-3 " +
                  (isActive
                    ? "text-text-primary border-b-2 border-accent"
                    : "text-text-muted hover:bg-surface-subtle hover:text-text-primary")
                }
              >
                {s.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * "Share mode" hides every outbound link in the factsheet so a recipient
 * landing on a shared URL can read the strategy but can't navigate further
 * into Quantalyze. Activated by the `?share=1` query param — set by the
 * Share-link button. Reads window.location directly (client-only) since
 * App Router pushes us toward useSearchParams which forces Suspense.
 *
 * Phase 285 / react-hooks 7.1 `set-state-in-effect`: the read goes through
 * `useSyncExternalStore` (the `useMediaQuery` shape) instead of a mount effect
 * that set state. The server snapshot is `false`, so the server render and the
 * first client paint are NOT in share mode, exactly as before; React then
 * re-reads the URL after hydration and on every `popstate` (back/forward).
 */
function subscribeShareMode(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}
function getShareModeSnapshot(): boolean {
  return new URLSearchParams(window.location.search).get("share") === "1";
}
function getShareModeServerSnapshot(): boolean {
  return false;
}
function useShareMode(): boolean {
  return React.useSyncExternalStore(
    subscribeShareMode,
    getShareModeSnapshot,
    getShareModeServerSnapshot,
  );
}

/**
 * Phase 164 (SHARE-04) — the Copy-Link button's four visible states.
 *
 * `working` and `failed` are reachable ONLY on the mint lane. The published lane
 * keeps its original fire-and-forget handler, which has no in-flight state and
 * whose clipboard rejection deliberately leaves the label alone (FINDING-9), so
 * `shareButtonLabel` reproduces the pre-phase-164 rendering for it exactly.
 */
type ShareCopyPhase = "idle" | "working" | "copied" | "failed";

/**
 * Label as a pure function of state — extracted so the D-09 byte-identity claim
 * about the published lane is a two-line argument anyone can check, rather than
 * something buried in a nested ternary inside JSX.
 */
function shareButtonLabel(
  phase: ShareCopyPhase,
  mode: ShareAffordanceMode,
  hasActiveShare: boolean,
): string {
  if (phase === "copied") return "Link copied";
  // The published lane's link is the address bar's own, so a refused clipboard says where to take it from.
  if (mode === "public-url") return phase === "failed" ? "Couldn't copy: use the address bar" : "Copy share link";
  if (phase === "working") return hasActiveShare ? "Copying…" : "Creating link…";
  // Deliberately generic: the mint may have failed, or the mint succeeded and
  // the clipboard refused. Both mean the same thing to the person standing in
  // front of it — no working link reached your clipboard — and a label that
  // named the wrong one would be a guess presented as a fact.
  if (phase === "failed") return "Couldn't copy the link — try again";
  return hasActiveShare ? "Copy share link" : "Create share link";
}

/**
 * Phase 164 (SHARE-04) — the share affordance, now status-aware.
 *
 * THE DEFECT: this component took only `strategyId`, did not know whether the
 * strategy was published, and built the `?share=1` URL unconditionally. An owner
 * viewing their own UNPUBLISHED strategy therefore copied a URL that 404s for
 * whoever they sent it to — and the button said "Link copied", so nothing about
 * the interaction suggested anything was wrong. That is the founder-hit bug.
 *
 * THE FIX IS A BRANCH, NOT A REPLACEMENT (ruling D-09). Published strategies
 * keep the exact URL and the exact handler they had; unpublished ones mint-or-
 * reuse a revocable capability. The two mechanisms differ because a public id
 * and a private capability are different subjects — see `shareAffordanceMode`.
 *
 * ⛔ NO "Link copied!" FOR A LINK THAT CANNOT WORK (T-164-15). On the mint lane
 * every failure — non-2xx, malformed body, absent clipboard, rejected write —
 * lands in `failed`, and `copied` is set on exactly one path: after an awaited
 * clipboard write of a url the route actually returned.
 */
function ShareLinkButton({
  strategyId,
  ownerShare,
  onShareLiveChange,
}: {
  strategyId: string;
  ownerShare?: { hasActiveShare: boolean };
  onShareLiveChange?: (live: boolean) => void;
}) {
  const [phase, setPhase] = React.useState<ShareCopyPhase>("idle");
  // THE ONE PREDICATE, imported from the module the other two affordance sites
  // call (src/components/strategy/ShareableLink.tsx). `ownerShare` is passed
  // only on the owner lane, which is reachable only for an unpublished row the
  // session owns — so its absence IS "published", with no second predicate to
  // drift out of sync.
  const mode = shareAffordanceMode(ownerShare === undefined);
  const hasActiveShare = ownerShare?.hasActiveShare ?? false;

  const copyPublishedUrl = React.useCallback(() => {
    if (typeof window === "undefined") return;
    // ⛔ D-09 — the URL shape is the one every published factsheet hands out.
    // Strip every query param except `share=1` so recipients don't inherit
    // the sender's transient camera/comparator state.
    const url = `${window.location.origin}${window.location.pathname}?share=1`;
    // Phase 313 (DP P7): bounded, with the fallback, and a refusal is shown; it used to be logged only.
    void copyTextBounded(url, { strategyId }).then((ok) => {
      setPhase(ok ? "copied" : "failed");
      window.setTimeout(() => setPhase("idle"), ok ? 1500 : 4000);
    });
    trackFactsheetEvent("factsheet_v2_share_copy", { strategy_id: strategyId });
  }, [strategyId]);

  const mintAndCopy = React.useCallback(async () => {
    if (typeof window === "undefined") return;
    setPhase("working");
    trackFactsheetEvent("factsheet_v2_share_copy", { strategy_id: strategyId });
    try {
      // Mint happens over the NETWORK before the clipboard write — the async
      // wrinkle this lane has and the published lane does not.
      const url = await mintShareUrl(strategyId);
      // The share row exists NOW, whether or not the clipboard write lands.
      // House precedent (SavedScenariosList, audit-#43): never block the link
      // on the copy. Flipping here is what keeps the notice honest — a live
      // link is live even when the owner has to copy the URL by hand.
      onShareLiveChange?.(true);
      // Phase 208 (D-08) — the shared helper bounds the write at 3 s, tries the
      // `execCommand` fallback inside the open dialog (this panel renders inside
      // the open Private link Modal), and returns false for an absent, refused
      // or hanging clipboard. So no path can flash "Link copied" for nothing, and
      // none can stay on the working label. A false return throws into the
      // catch below, which logs and sets `failed`.
      if (!(await copyTextBounded(url, { strategyId }))) {
        throw new Error("clipboard copy failed");
      }
      setPhase("copied");
      window.setTimeout(() => setPhase("idle"), 1500);
    } catch (err) {
      console.warn("[factsheet] share mint/copy failed", { strategyId, err });
      setPhase("failed");
      window.setTimeout(() => setPhase("idle"), 4000);
    }
  }, [strategyId, onShareLiveChange]);

  return (
    <button
      type="button"
      onClick={mode === "public-url" ? copyPublishedUrl : () => void mintAndCopy()}
      disabled={phase === "working"}
      title={
        mode === "public-url"
          ? "Copy a public link to this factsheet"
          : "Copy a private, revocable link to this unpublished factsheet — anyone holding it can view this page until you revoke the link"
      }
      className="px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px] disabled:opacity-60"
    >
      {shareButtonLabel(phase, mode, hasActiveShare)}
    </button>
  );
}

/**
 * Phase 164 (SHARE-03 / D-03) — revoke, ON THE FACTSHEET, beside the control
 * that handed the link out. `StrategyActions` is deliberately NOT touched: its
 * private fall-through stays exactly as it is.
 *
 * INLINE CONFIRM, never `window.confirm` — the shape is lifted from
 * `SavedScenariosList` (confirm sentence + danger Revoke + ghost "Keep link"),
 * because a browser dialog is unstyleable, unannounceable to the surrounding
 * page, and blocks the whole tab for a decision that is local to one control.
 *
 * ⛔ 404 IS CONVERGENCE, NOT FAILURE. The revoke route returns 404 when there is
 * no active share to revoke — a benign double-revoke across two tabs, a stale
 * live-link flag, or an already-expired share. The link IS gone, so the
 * end-state matches a 200: flip the local state, dismiss the confirm, and do
 * NOT show an error the user cannot act on. The route's 404 contract is
 * unchanged (it preserves the no-existence-oracle posture); the client simply
 * stops reading "already revoked" as "revoke failed".
 */
function ShareRevokeControl({
  strategyId,
  onShareLiveChange,
}: {
  strategyId: string;
  onShareLiveChange?: (live: boolean) => void;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  const confirmRevoke = React.useCallback(async () => {
    setFailed(null);
    try {
      const res = await fetch(`/api/strategies/${strategyId}/share/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok && res.status !== 404) {
        // Honest failure — the link stays LIVE, so the live state is not
        // flipped and the Copy/Revoke controls stay on screen beside the alert.
        setFailed(revokeFailure(res.status));
        setConfirming(false);
        return;
      }
      setConfirming(false);
      onShareLiveChange?.(false);
    } catch (err) {
      console.warn("[factsheet] share revoke failed", { strategyId, err });
      setFailed(revokeFailure(null));
      setConfirming(false);
    }
  }, [strategyId, onShareLiveChange]);

  if (confirming) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-caption text-text-secondary">
          Revoke this share link? Anyone with the link will lose access.
        </span>
        <button
          type="button"
          autoFocus
          onClick={() => void confirmRevoke()}
          className="px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-negative border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px]"
        >
          Revoke
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="px-2.5 py-1 text-caption rounded-sm text-text-2 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px]"
        >
          Keep link
        </button>
      </span>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => {
          setFailed(null);
          setConfirming(true);
        }}
        title="Turn off the private share link — anyone holding it loses access immediately"
        className="px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-negative border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px]"
      >
        Revoke link
      </button>
      {failed && (
        <span role="alert" className="text-caption text-negative">
          {failed}
        </span>
      )}
    </span>
  );
}

/** D-51: under the leverage control on the page; beside the what-if sentence on paper and in saved images. */
function totalLossLine(leverage: number, on: string): string {
  return `At ${leverage}× this record would have lost everything on ${formatDay(on)}.`;
}

function ControlBar({
  scenarioMode = false,
  recipientShare = false,
  ownerShare,
  onShareLiveChange,
  showPrintView = false,
}: {
  scenarioMode?: boolean;
  recipientShare?: boolean;
  /** Phase 196 (D-09) — render the "Print view" link. The caller passes true only for the
   *  document layout on a published strategy; the bar additionally withholds it from a
   *  share-token recipient, a `?share=1` reader and the scenario composer. */
  showPrintView?: boolean;
  /** Phase 164 (SHARE-04) — owner-lane share state; see `OwnerLaneProps`.
   *  Absent on every non-owner mount, which is what keeps the published
   *  `?share=1` lane byte-identical (D-09). */
  ownerShare?: { hasActiveShare: boolean };
  /** Lifted setter: minting and revoking both change what the notice ABOVE the
   *  masthead may truthfully say, so the fact lives in `FactsheetBody` and both
   *  controls report into it. */
  onShareLiveChange?: (live: boolean) => void;
}) {
  const payload = usePayload();
  const view = useBasisSeriesView(payload);
  const appliedLeverage = useAppliedLeverage();
  const { resetXRange } = useXRange();
  const { setComparator } = useComparator();
  // Phase 164.6.6.2.1 (D-01, D-18, UI-SPEC A): the Units toggle. `null` outside a
  // UnitViewProvider (the composer and `/strategy/[id]/v2`, native-only), so those
  // mounts render no node here. The unit label comes from the NATIVE payload: the
  // selected payload in the USD view says "USD" and would label its own segment.
  const unitView = useUnitView();
  const nativeUnit = unitView?.nativePayload.returnsUnit ?? null;
  const showUnitToggle = unitView != null && nativeUnit != null;
  // UI-SPEC A (Disabled USD): the reason is the segment's title AND a visible line.
  // A failed read is transient, so it is amber: Phase 237 CACHE-03 keeps it out of
  // the payload cache, so the next view rebuilds and a reload retries it. No priced
  // day at all is a steady fact, so it is muted.
  const usdUnavailableReason = unitView?.unavailableReason ?? null;
  const usdReasonCopy =
    usdUnavailableReason === "price_read_failed"
      ? "No USD view: the daily BTC closes could not be read. Reload this page to try again."
      : usdUnavailableReason === "no_priced_day"
        ? "No USD view: no day in this record has a stored BTC close."
        : undefined;
  const unitViewMode = unitView?.view ?? "native";
  const inUsd = unitViewMode === "usd";
  // Phase 164.6.6.2.1 (D-16, UI-SPEC A switch effects 4 + 5): in the USD view the
  // leverage and basis groups are judged on the NATIVE payload. The USD payload is
  // built at 1x and without `metricsByBasis` or a gate, so judging it would make
  // both groups vanish on the switch instead of saying why they are off. The BTC
  // price leg named in the leverage reason is the one the conversion used.
  const gatePayload = inUsd && unitView ? unitView.nativePayload : payload;
  const priceLeg = unitView?.selectedPayload.convertedFrom ?? nativeUnit ?? "BTC";
  const leverageUsdReason = `Leverage is off in the USD view: it would also lever ${priceLeg}.`;
  // Phase 256 (UI-SPEC surface table): a switched strategy's headline USD series includes a part
  // converted from the coin, so its leverage is held at 1 with the same treatment as the USD view.
  const switchHeld = payload.unitSwitch != null;
  const heldAtOne = inUsd || switchHeld;
  const basisUsdReason = `Shown in ${nativeUnit ?? "BTC"} only. Switch Units to ${nativeUnit ?? "BTC"} to see this basis.`;
  // Empty on mount; set by an ACTUAL switch so a screen reader hears the change
  // and a fresh mount is silent.
  const [unitAnnouncement, setUnitAnnouncement] = React.useState("");
  // Phase 164 (D-09) — TWO share mechanisms, one meaning. `useShareMode()` reads
  // `?share=1` and serves the PUBLISHED id route; it is untouched. The token
  // route has no query param to read, so its share mode arrives structurally as
  // a prop. Both suppress the same outbound chrome, so they are OR'd here rather
  // than branched anywhere below.
  const shareMode = useShareMode() || recipientShare;
  // Phase 90 (FS-03, D2/D5) + Phase 102 (MTM-01): cash↔MTM toggle. NEVER apiKeyId —
  // the server-truth `dataQuality.composite` marker OR (Phase 102) a single-key
  // options strategy that participates in the MTM basis story (`payload.mtmGate`
  // present). MTM enabled iff the persisted `mark_to_market` basis exists
  // (`mtmGate.available`); otherwise disabled with the mapped closed-set reason
  // (D1). Default cash.
  const { basis, setBasis } = useBasis();
  // Phase 103 (MTM-04): toggling basis swaps the whole chart date axis (cash and
  // MTM have different spans/gaps), so a zoom window captured on one basis is
  // meaningless on the other. Reset the visible range on every ACTUAL toggle
  // (skip on mount) via the frozen context's own resetXRange API — factsheet-
  // context.tsx is never edited. The per-chart defensive clamp
  // (TimeSeriesChart) is the belt-and-suspenders against a same-render race.
  const prevBasisRef = React.useRef(basis);
  React.useEffect(() => {
    if (prevBasisRef.current === basis) return;
    prevBasisRef.current = basis;
    resetXRange();
  }, [basis, resetXRange]);
  // UI-SPEC A (switch effects 2): the USD series has its own span and holes, so a
  // zoom window captured on the other view is meaningless. Same pattern as basis.
  const prevUnitViewRef = React.useRef(unitViewMode);
  React.useEffect(() => {
    if (prevUnitViewRef.current === unitViewMode) return;
    prevUnitViewRef.current = unitViewMode;
    resetXRange();
  }, [unitViewMode, resetXRange]);
  const composite = gatePayload.dataQuality?.composite === true;
  const mtmAvailable = gatePayload.mtmGate?.available === true;
  const mtmReason = mtmDisabledReasonCopy(gatePayload.mtmGate?.reason, gatePayload.mtmGate?.degradeReason);
  // Phase 133 (SMTM-01): the smoothed gate — enabled ⇔ the persisted smoothed_mtm
  // basis is available; disabled → the mapped closed-set reason copy. Always a STEADY
  // honest-empty condition (no self-healing transient), so the inline reason renders
  // muted — no amber, no tone split.
  const smoothedAvailable = gatePayload.smoothedGate?.available === true;
  const smoothedReason = smoothedDisabledReasonCopy(gatePayload.smoothedGate?.reason);
  // Phase 102 (DESIGN.md tone split): amber --color-warning is reserved for
  // transient/recoverable reasons (timeout, anchor-race — the system re-attempts
  // on the next derive); steady-state honest-empty reasons render muted. Amber on
  // a steady reason would falsely signal self-healing (RESEARCH Pitfall 4).
  const mtmReasonTransient = mtmReasonTone(gatePayload.mtmGate?.reason, gatePayload.mtmGate?.degradeReason) === "transient";
  // Phase 90.5 (LEV-01, D1/D2/D5) + Phase 107 (LEV-BB, CONTEXT scope): fail-closed
  // eligibility — the leverage cluster renders IFF single-key (composite !== true) AND
  // periodsPerYear present AND the active basis is RESOLVED. Phase 107 levers the
  // ACTIVE resolved basis (cash, or MTM WITH a series bundle) — the old cash-only gate
  // died with the bespoke recompute; leverage now flows through useBasisSeriesView,
  // which re-derives whichever basis is displayed. The input hides ONLY when MTM is
  // displayed UNRESOLVED (no series bundle), mirroring the view's no-fabrication guard
  // — levering a cash-fallback series under an MTM label would fabricate an MTM track.
  // Leverage state is ephemeral — flipping basis away and back restores it.
  // IN-02 (Phase 107 review): the ONE shared structural-eligibility predicate (single
  // source of truth with the view hook + KpiStrip gate). True even at L=1 — the input
  // must render so the user can engage leverage.
  const leverageEligible = leverageEligibleFor(gatePayload, basis);
  const { leverage, setLeverage } = useLeverage();
  // Local ephemeral clamp message (NOT setCommitError — that mandate-commit
  // channel does not exist on the factsheet). Interactive fail-loud contract
  // mirrors the composer's handleLeverageChange: non-finite -> keep previous +
  // message; <0 -> 0 + message; >MAX -> MAX + message; valid -> clear.
  const [leverageMsg, setLeverageMsg] = React.useState<string | null>(null);
  const onLeverageChange = (raw: number) => {
    // D-16: the USD view holds the native multiplier untouched; a change event on
    // the read-only input (an assistive-tech or scripted write) must not reach it.
    if (heldAtOne) return;
    if (!Number.isFinite(raw)) {
      setLeverageMsg(
        `Invalid leverage — enter a number between 0 and ${FACTSHEET_MAX_LEVERAGE}. The previous value was kept.`,
      );
      return;
    }
    if (raw < 0) {
      setLeverageMsg(
        "Leverage can't be negative — shorting isn't included in this what-if. Clamped to 0.",
      );
    } else if (raw > FACTSHEET_MAX_LEVERAGE) {
      setLeverageMsg(`Leverage clamped to ${FACTSHEET_MAX_LEVERAGE}× — the maximum in this what-if projection.`);
    } else {
      setLeverageMsg(null);
    }
    setLeverage(Math.min(FACTSHEET_MAX_LEVERAGE, Math.max(0, raw)));
  };
  const resetLeverage = () => {
    setLeverage(1);
    setLeverageMsg(null);
  };
  const resetView = () => {
    resetXRange();
    setComparator(payload.activeComparator);
    // "Reset view" means "show everything" — broadcast COLLAPSIBLE_OPEN_ALL_EVENT
    // so every CollapsibleSection pops open. Each section persists its pop-open
    // (see CollapsibleSection's open-all handler) so the restored layout survives a reload.
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(COLLAPSIBLE_OPEN_ALL_EVENT));
    }
    trackFactsheetEvent("factsheet_v2_reset_view", { strategy_id: payload.strategyId });
  };
  // `mr-auto` pushes the left cluster against the left edge; the first group that
  // renders owns it. The toggle takes it only when neither group below does.
  const leverageGroupRenders = !scenarioMode && leverageEligible;
  const basisGroupRenders = composite || gatePayload.mtmGate != null;
  return (
    <section className="factsheet-v2-no-print mt-6 flex flex-wrap items-center justify-start lg:justify-end gap-x-3 sm:gap-x-6 gap-y-3 border-b border-border pb-3">
      {showUnitToggle && (
        <div
          className={`${leverageGroupRenders || basisGroupRenders ? "" : "mr-auto "}flex flex-col items-start gap-1`}
          data-testid="factsheet-unit-toggle"
        >
          <span className="text-micro font-mono uppercase tracking-[0.14em] text-text-muted">Units</span>
          <SegmentedControl
            ariaLabel="Units"
            activeId={unitViewMode}
            onChange={(id) => {
              const next = id === "usd" ? "usd" : "native";
              // UI-SPEC A (switch effect 5): the USD view is cash only, so leaving a
              // non-cash basis happens in the SAME event as the switch. Two renders
              // would show the USD payload under an MTM label for one frame.
              if (next === "usd" && basis !== "cash_settlement") setBasis("cash_settlement");
              // D-16: a clamp message belongs to the multiplier it was about.
              setLeverageMsg(null);
              unitView.setView(next);
              setUnitAnnouncement(`Showing figures in ${next === "usd" ? "USD" : nativeUnit}.`);
            }}
            options={[
              { id: "native", label: nativeUnit },
              { id: "usd", label: "USD", disabled: !unitView.usdAvailable, disabledReason: usdReasonCopy },
            ]}
          />
          {usdReasonCopy && (
            <p
              data-degrade-id={
                usdUnavailableReason === "price_read_failed"
                  ? "factsheet.usd-view-read-failed"
                  : "factsheet.usd-view-no-priced-day"
              }
              className={`text-caption ${usdUnavailableReason === "price_read_failed" ? "text-warning" : "text-text-muted"}`}
            >
              {usdReasonCopy}
            </p>
          )}
          <span role="status" aria-live="polite" className="sr-only">
            {unitAnnouncement}
          </span>
        </div>
      )}
      {/* Phase 167.1.2 plan 07: never inside the composer (scenarioMode). Its
          payload now carries periodsPerYear, which makes it leverage-eligible,
          but the composer already levers each constituent, and a whole-blend
          multiplier on top would lever the blend a second time. */}
      {!scenarioMode && leverageEligible && (
        <div className="mr-auto flex flex-col items-start gap-1">
          <div className="flex items-center gap-2">
            <label
              htmlFor="leverage-factsheet"
              className="text-micro font-mono uppercase tracking-[0.14em] text-text-muted"
            >
              LEVERAGE
            </label>
            <input
              id="leverage-factsheet"
              type="number"
              step="0.1"
              min="0"
              max={FACTSHEET_MAX_LEVERAGE}
              value={heldAtOne ? "1" : leverage.toString()}
              readOnly={heldAtOne}
              aria-disabled={heldAtOne ? "true" : undefined}
              title="Leverage multiplier (1× = unlevered; excludes borrow / funding cost)"
              aria-label="Leverage multiplier (1× = unlevered; excludes borrow / funding cost)"
              onChange={(e) => {
                // L-1 (round-2) — an emptied field (Number("") === 0) must NOT
                // snap the strip to a flat 0× what-if mid-edit while the user is
                // retyping. Treat "" as keep-previous (like the non-finite branch
                // in onLeverageChange), NOT an intentional 0.
                if (e.target.value.trim() === "") return;
                onLeverageChange(Number(e.target.value));
              }}
              className={`w-16 rounded-sm border border-border bg-surface px-2 py-1 text-right text-caption font-mono tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px]${heldAtOne ? " opacity-60 cursor-not-allowed" : ""}`}
            />
            <span aria-hidden="true" className="text-caption font-mono text-text-muted">
              ×
            </span>
            {!heldAtOne && leverage !== 1 && (
              <button
                type="button"
                onClick={resetLeverage}
                aria-label="Reset leverage to 1×"
                className="px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px]"
              >
                Reset 1×
              </button>
            )}
          </div>
          {inUsd && <p className="text-caption text-text-muted">{leverageUsdReason}</p>}
          {!inUsd && payload.unitSwitch && (
            <p className="text-caption text-text-muted" data-testid="factsheet-unit-switch-leverage-reason">
              {unitSwitchLeverageReason(payload.unitSwitch)}
            </p>
          )}
          {view.wipedOutOn != null && (
            <p role="status" aria-live="polite" className="text-caption text-text-muted" data-testid="total-loss-line">
              {totalLossLine(appliedLeverage, view.wipedOutOn)}
            </p>
          )}
          {!heldAtOne && leverageMsg && (
            <p
              role="status"
              aria-live="polite"
              className="text-caption"
              style={{ color: "var(--color-warning, #B45309)" }}
            >
              {leverageMsg}
            </p>
          )}
        </div>
      )}
      {basisGroupRenders && (
        <div className="mr-auto flex flex-col items-start gap-1">
          <SegmentedControl
            ariaLabel="Metrics basis"
            activeId={basis}
            onChange={(id) => setBasis(id as Basis)}
            options={[
              { id: "cash_settlement", label: "Cash settlement" },
              {
                id: "mark_to_market",
                label: "Mark-to-market",
                disabled: inUsd || !mtmAvailable,
                disabledReason: inUsd ? basisUsdReason : mtmReason,
              },
              // Phase 133 (SMTM-01): the third segment — sentence-case "Smoothed
              // mark-to-market" (matches the "Mark-to-market" sibling's full-word
              // casing per DESIGN.md, not an "MTM" abbreviation). Enabled ⇔ the
              // persisted smoothed basis is available; honest-disabled otherwise.
              //
              // Phase 134 kill-switch: the segment is HIDDEN (not rendered at all,
              // never merely disabled) unless SMOOTHED_MTM_UI_ENABLED is on, so the dark
              // default keeps the control byte-identical to the pre-v1.14 two-segment
              // cash/MTM toggle. cash/MTM segments are untouched by the flag.
              //
              // Phase 252 G252-MTM-PROMOTION: the flag no longer decides this for a PROMOTED row.
              // Its worker stored the smoothed basis AS the headline, so hiding the segment would
              // hide the very basis the page opens on (the provider seed reads this same payload's
              // `headlineBasis`). The segment stays hidden for every other row while the flag is off.
              ...(SMOOTHED_MTM_UI_ENABLED || gatePayload.headlineBasis === HEADLINE_BASIS_SMOOTHED
                ? [
                    {
                      id: "smoothed_mtm",
                      label: "Smoothed mark-to-market",
                      disabled: inUsd || !smoothedAvailable,
                      disabledReason: inUsd ? basisUsdReason : smoothedReason,
                    },
                  ]
                : []),
            ]}
          />
          {inUsd && <p className="text-caption text-text-muted">{basisUsdReason}</p>}
          {!inUsd &&
            !mtmAvailable &&
            (mtmReasonTransient ? (
              // Transient/recoverable → amber (system re-attempts on next derive).
              <p
                className="text-caption"
                style={{ color: "var(--color-warning, #B45309)" }}
              >
                {mtmReason}
              </p>
            ) : (
              // Steady-state honest-empty → muted (#64748B, WCAG-AA 4.85:1 on white).
              <p className="text-caption text-text-muted">{mtmReason}</p>
            ))}
          {/* Phase 133 (SMTM-01, review IN-02): the smoothed disabled-reason
              paragraph — always STEADY (never a self-healing transient), so muted
              only, never amber. It renders ONLY when it adds information beyond
              the MTM paragraph above: smoothed is the sole disabled basis (MTM
              available), or the book is an options composite (the one state where
              the smoothed basis is the specific remedy, so "has not been
              computed" is honest pending information). On a non-options book with
              MTM ALSO disabled, permanently stacking a second "unavailable" line
              under the specific MTM reason is density noise (DESIGN.md restraint)
              and reads as pending for a pass that will never run — the segment
              itself stays honest-disabled with the mapped reason as its tooltip
              (aria-disabled + title, SegmentedControl). */}
          {!inUsd &&
            SMOOTHED_MTM_UI_ENABLED &&
            !smoothedAvailable &&
            (mtmAvailable || gatePayload.mtmGate?.reason === "unsmoothed_options_book") && (
              <p className="text-caption text-text-muted">{smoothedReason}</p>
            )}
        </div>
      )}
      <DisplayMenu />
      <button
        type="button"
        onClick={resetView}
        title="Show the full history against the default benchmark again"
        className="px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px]"
      >
        Reset view
      </button>
      {/* Phase 170 C1-F2 — Compare sits BEFORE the share controls, so the
          private-link control is the last action ahead of ComparatorPicker. The
          bar is `flex flex-wrap`, so it wraps and never overlaps content. */}
      {!scenarioMode && !shareMode && (
        <a
          href={`/compare?ids=${payload.strategyId}`}
          onClick={() => trackFactsheetEvent("factsheet_v2_compare_click", { strategy_id: payload.strategyId })}
          title="Compare this strategy with others"
          className="px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px] inline-flex items-center"
        >
          Compare strategies
        </a>
      )}
      {/* Phase 196 (D-09) — replaces the retired discovery page's "Tear Sheet" link. Same
          classes as Compare strategies, never accent. Published and not a share-token
          recipient only: the tearsheet route is published-only, so a recipient or an
          unpublished owner would be sent to a 404 (T-196-24). */}
      {showPrintView && !scenarioMode && !shareMode && !recipientShare && (
        <a
          href={buildTearsheetHref(payload.strategyId)}
          title="Open the tear sheet, laid out for printing"
          className="px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px] inline-flex items-center"
        >
          Tear sheet
        </a>
      )}
      {/* Phase 164 (SHARE-04) — a RECIPIENT must never see this control. It
          rebuilds the URL from `window.location` as `<origin><pathname>?share=1`,
          which on the token route would hand out a Copy-Link button that strips
          the token and produces a link that 404s for the next person. The
          published `?share=1` lane is unaffected: `recipientShare` is false
          there, so this renders exactly as before. */}
      {!scenarioMode && !recipientShare && (
        <ShareLinkButton
          strategyId={payload.strategyId}
          ownerShare={ownerShare}
          onShareLiveChange={onShareLiveChange}
        />
      )}
      {/* Phase 164 (D-03 / SHARE-03) — revoke sits beside the control that
          handed the link out, and only while there is a link to revoke. The
          `!recipientShare` guard is not redundant belt-and-braces: a recipient
          must never see ANY control that manages someone else's capability,
          and gating it on the same flag as the Copy-Link control means the two
          cannot drift apart (T-164-16). */}
      {!scenarioMode && !recipientShare && ownerShare?.hasActiveShare && (
        <ShareRevokeControl
          strategyId={payload.strategyId}
          onShareLiveChange={onShareLiveChange}
        />
      )}
      <ComparatorPicker />
    </section>
  );
}

/**
 * Display-preferences disclosure — bundles Colorblind / Regimes
 * toggles behind a single dropdown so the ControlBar isn't a wall of pills
 * on mobile. Native <details> + <summary> for keyboard + screen-reader
 * accessibility and zero JS dependency.
 */
function DisplayMenu() {
  const { colorblind, setColorblind, regimes, setRegimes } = useToggles();
  const activeCount = (colorblind ? 1 : 0) + (regimes ? 1 : 0);
  return (
    <details className="factsheet-v2-no-print relative">
      <summary className="list-none cursor-pointer px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px] inline-flex items-center gap-1">
        Display
        {activeCount > 0 && (
          <span
            className="inline-block px-1 rounded-sm text-micro"
            // White on Oxford-green = 12:1.
            style={{ background: "var(--color-accent)", color: "var(--color-page)" }}
          >
            {activeCount}
          </span>
        )}
      </summary>
      <div className="absolute right-0 lg:right-auto lg:left-0 top-full z-10 mt-1 min-w-[200px] bg-surface border border-border rounded-sm shadow-sm py-1">
        <DisplayItem
          label="Colorblind palette"
          on={colorblind}
          onToggle={() => {
            setColorblind(!colorblind);
            trackFactsheetEvent("factsheet_v2_toggle_colorblind", { on: !colorblind });
          }}
          hint="Dark blue and dark red instead of green and red"
        />
        <DisplayItem
          label="Regimes overlay"
          on={regimes}
          onToggle={() => {
            setRegimes(!regimes);
            trackFactsheetEvent("factsheet_v2_toggle_regimes", { on: !regimes });
          }}
          hint="Shades the charts where the benchmark's rolling Sharpe is above or below zero"
        />
      </div>
    </details>
  );
}

function DisplayItem({
  label,
  on,
  onToggle,
  hint,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
  hint: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className="w-full text-left px-3 py-2 pointer-coarse:py-3 hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-sm"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="inline-block w-3 h-3 rounded-sm border"
          style={{
            background: on ? "var(--color-accent)" : "transparent",
            borderColor: on ? "var(--color-accent)" : "var(--color-border)",
          }}
        />
        <span className="text-caption font-medium text-text-primary">{label}</span>
      </div>
      <p className="ml-5 mt-0.5 text-micro text-text-muted">{hint}</p>
    </button>
  );
}


function FactsheetFooter({ payload }: { payload: FactsheetPayload }) {
  return (
    <footer className="mt-16 border-t border-text pt-6 flex flex-wrap items-start justify-between gap-6">
      <p className="max-w-3xl text-caption leading-relaxed text-text-muted">
        Returns computed from the strategy&apos;s daily series. Benchmark returns are
        taken from daily closes over the strategy&apos;s own intervals, never past a
        benchmark&apos;s last close. Risk-free rate set to 0%. Past performance is not indicative of future results.
      </p>
      <div className="text-right">
        <p className="font-mono text-micro tracking-[0.18em] text-text-primary">{documentStamp(payload.strategyId, payload.computedAt)}</p>
      </div>
    </footer>
  );
}

// pct / num are imported from "./format" at the top of this file (the strip's five toned cells use display-sign).
// (IMPORTANT-1/FINDING-8 — b06-codereview/silentfailure): removed private
// copies to ensure a single implementation is tested by audit-c20.test.ts.
