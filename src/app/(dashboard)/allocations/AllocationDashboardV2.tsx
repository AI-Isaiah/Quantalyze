"use client";

import { Fragment, useMemo, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type {
  MyAllocationDashboardPayload,
  UnpricedNativeAccount,
} from "@/lib/queries";
import { EmptyState } from "./EmptyState";
import { AlertBanner } from "./components/AlertBanner";
import { InsightStrip } from "@/components/portfolio/InsightStrip";
import EquityChartWidget from "./widgets/performance/EquityChart";
import {
  MissingDataMessage,
  missingDataLines,
  namedExitKeyIds,
} from "./components/MissingDataMessage";
import { GlancePanel } from "./components/GlancePanel";
import { Term } from "@/components/ui/Term";
import { MandateTabPanel } from "./MandateTabPanel";
import { historyGate, resolveNotSyncingKeys } from "./lib/history-gate";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import { formatCloseDay } from "@/lib/factsheet/returns-unit";
import type { PriceInput } from "@/lib/native-price-inputs";
import { apiKeyLabelById } from "@/lib/api-key-label";
import { allocationAum, buildStrategyRows } from "@/lib/aum-breakdown";
import { AumByStrategyTable } from "./components/AumByStrategyTable";
import { NotInAumList } from "./components/NotInAumList";
import { bookGlanceFigures } from "./lib/book-glance";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { degradeSegments } from "@/lib/degrade-warnings";
import {
  FactsheetProvider,
} from "@/app/factsheet/[id]/v2/factsheet-context";
import { FactsheetBody } from "@/app/factsheet/[id]/v2/FactsheetView";

// Phase 198 plan 06 (D-02): the Risk tab's widget grid, now the Overview's
// Risk section. It keeps the runtime it had as a tab: client-only through
// next/dynamic with server rendering off, so moving it into this tree adds no
// server render of the six widgets. dynamic() lives at MODULE scope so a re-render
// never re-creates the component. The section and its heading are in the
// server-rendered tree, so the `#risk` anchor exists before the chunk loads.
const RiskTabPanel = dynamic(
  () => import("./RiskTabPanel").then((m) => ({ default: m.RiskTabPanel })),
  {
    ssr: false,
    loading: () => (
      <p role="status" className="text-xs text-text-muted">
        Loading risk figures…
      </p>
    ),
  },
);

/**
 * Overview = factsheet shell. Full-width blended equity curve mounted at
 * the top of the article (via the FactsheetBody `topSlot`), followed by
 * the full factsheet panel set: KpiStrip → SectionNav → ControlBar →
 * MasterBrush → Performance / Distribution / Heatmaps / Stress / Returns
 * Signatures / Streaks panels on the left, MetricsColumn on the right.
 *
 * The blended `equityDailyPoints` is the server's source of truth —
 * the allocator's derived equity curve (Phase 176 retired the legacy
 * `allocator_equity_snapshots` sum) — so the factsheet payload
 * builder just reshapes it into a `FactsheetPayload` and the existing
 * factsheet v2 panel components render against it verbatim. The strategy
 * header is suppressed (the AllocationsTabs page header already names
 * the surface) and the demo AllocatorSection is suppressed (this IS the
 * allocator's view; demo portfolios are out of place here).
 *
 * Phase 198 plan 09 (D-01, UI-SPEC "Overview, top to bottom"): the layout is the
 * glance panel, then the missing-data message (only when something is missing),
 * then the key notes (departed history, unpriced accounts, failing-key exits),
 * the InsightStrip, the curve and factsheet (ready branch only; the not-ready
 * branch renders nothing there, because the reason lives in the message), the
 * Risk section and the Mandate section.
 *
 * Phase 198 plan 06 (D-02): after the factsheet body (or the warm-up note) come
 * two more sections. `#risk` holds the six Risk widgets
 * when the one `historyGate` call reads "ready" and ONE line otherwise. `#mandate`
 * comes last: the retired Mandate tab's snapshot and its Edit mandate link. Both
 * sit under the connect-a-key early return, so with no eligible key the connect
 * card replaces every section.
 *
 * Phase 167.1.2 / D-02 ("Hide it until correct"): the curve and the factsheet
 * are the "ready" branch only. While `equityHistoryState !== "ready"` the Overview
 * renders neither the curve nor the factsheet, and builds no factsheet payload
 * at all. Phase 198 plan 09 (D-01): the generic panel that stood in their place
 * is retired; the missing-data message under the glance says what is missing.
 */
export function AllocationDashboardV2(props: MyAllocationDashboardPayload) {
  const {
    portfolio,
    hasSyncing = false,
    analytics,
    flaggedHoldings = [],
    equityDailyPoints,
    activeVenues = [],
    // NEW-C09-04 (B14, audit-2026-05-07): the payload already carries the
    // sync-freshness signal — `allKeysStale` is true when every active
    // api_key's `last_sync_at` is older than 24h, and `lastSyncAt` is the
    // newest of them. The legacy `components/KpiStrip.tsx` consumes it via
    // an `allKeysStale` prop, but the V2 Overview routes through
    // FactsheetBody, which has no equivalent dim-the-cells path. Surface
    // the signal as a non-blocking banner above the InsightStrip so the
    // allocator gets the freshness cue (and a path to retry) instead of
    // looking at full-confidence numbers computed on stale data.
    allKeysStale = false,
    lastSyncAt = null,
    // Phase 167.1.2 / D-02 ("Hide it until correct"): while the history is
    // rebuilt the producer withholds the curve, and neither the curve nor any
    // factsheet KPI computed from it renders.
    equityHistoryState,
    // D-06: the factsheet's return series. Empty while rebuilding.
    equityDailyReturns = [],
    // Phase 169.4 plan 02 (SC3, D-69): the database BTC closes the Overview's
    // BTC comparator is built from. Absent reads as null (the fixture path).
    btcBenchmarkPrices = null,
    equityHistoryRebuildReason = null,
    // Review C4 SFH-C4-04: the ready curve left out at least one departed
    // account's history (its anchor balance is gone). False when absent.
    departedHistoryUnavailable = false,
    // Phase 164.6.6.2.1 plan 17 (D-20): the native-unit accounts the total
    // leaves out on an unpriced day. Empty when absent.
    unpricedNativeAccounts = [],
    // Phase 186 plan 08 (D-03, D-05, D-07): the keys the total stopped counting
    // or holds at their last complete read. Empty when absent.
    failingKeyExits = [],
    // Phase 289 plan 05 (BAUM-01, BAUM-03): the per-key terminals of the stored
    // curve, and when it was computed. Absent reads as null (a payload written
    // before 289 carries no terminals).
    keyTerminals = null,
    // Phase 289 plan 08 (BAUM-03; 288 S3): the keys the compose left out of AUM, and the
    // keys whose live read found no capital. Absent reads as no key named.
    keyOmissions = [],
    noCapitalExitedKeys = [],
    // Phase 289 plan 07: which strategies each key feeds (S2 Strategy cell, line 2).
    // Absent reads as {} (no feeds part).
    keyFeedsByApiKeyId = {},
    derivedCurveComputedAt = null,
    // Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08: the first day recorded equity
    // begins for the keys the drawn curve includes. Absent reads as null (no
    // note). The embedded portfolio factsheet's cumulative chart names it when
    // it falls inside the drawn range, as the Equity curve widget above it does.
    marksStart = null,
    // SFH-2 N1: the first day without a mark when marks stopped updating.
    marksTrailingSince = null,
    // 185 D-04: a drawn key values its Deribit options at cash (the interim caveat).
    optionsCashBasis = false,
    // 188 D-02, D-06: the days a drawn key was left out as a nearly empty account, which
    // the embedded factsheet's note names. Empty when absent (the file's list-prop convention,
    // as `equityDailyReturns = []`).
    tinyBaseDays = [],
  } = props;
  // Fail-closed: ONLY an explicit "ready" may show the curve. A missing field,
  // null, "" or any state added later (a destructuring default fires on
  // `undefined` alone) all read as rebuilding.
  const isRebuilding = equityHistoryState !== "ready";
  // Phase 167.1.2 / D-15 (2026-09-27, supersedes IN-01): the rebuilding copy is
  // chosen by state alone. The brand-new-book exception that swapped the panel
  // for the warm-up note on a snapshot count is removed, because under
  // "rebuilding" no number of days flips the state, so the warm-up timer would
  // be false. The Scenario composer gates its disclosure on the same state.

  // Phase 170.4 plan 04 (D-04, D-07, D-09): the Overview and the Risk tab
  // choose their state through one function over the payload, so they cannot
  // disagree on the rebuilding panel, the connect-a-key card or the key a
  // key_not_syncing line names.
  const gate = historyGate(props);

  // Review C2 round 2 IN-04: resolve the producer's ids to the owner's own key
  // rows so the key_not_syncing line can name the key. An id missing from the
  // list makes the set unknown (null), and the line falls back to its unnamed
  // form rather than naming a different key.
  const notSyncingKeys = resolveNotSyncingKeys(props);

  // Phase 198 plan 09 (D-01, ROUTE-07): the per-key missing-data lines, read
  // from the SSR payload's owner-only `keyDataGaps`. A legacy payload without
  // the field reads as no gaps, so the reason's shipped sentence still prints.
  // Phase 235 HOLD-05: the attributed shared-account groups, so every failing key is named.
  const keyDataGaps = props.keyDataGaps;
  const apiKeys = props.apiKeys;
  const sharedAccountFailingGroups = props.sharedAccountFailingGroups;
  const missingLines = useMemo(
    () =>
      missingDataLines({
        gaps: keyDataGaps ?? [],
        apiKeys: apiKeys ?? [],
        rebuilding: isRebuilding,
        reason: equityHistoryRebuildReason,
        notSyncingKeys,
        sharedFailingGroups: sharedAccountFailingGroups,
      }),
    [
      keyDataGaps,
      apiKeys,
      isRebuilding,
      equityHistoryRebuildReason,
      notSyncingKeys,
      sharedAccountFailingGroups,
    ],
  );
  // One fact, one sentence: an exit the message names for its range is not named
  // again by the exit note. An exit it does not name keeps its shipped sentence.
  // Phase 289 plan 05 (BAUM-01, EXPO-02): the AUM figure is the accepted curve's
  // last point, and the strategy rows are the stored terminals joined with the
  // named unpriced list. Neither reads the holdings rows.
  const aum = useMemo(
    () => allocationAum(equityHistoryState, equityDailyPoints),
    [equityHistoryState, equityDailyPoints],
  );
  const strategyRows = useMemo(
    () =>
      buildStrategyRows(
        keyTerminals,
        unpricedNativeAccounts,
        apiKeyLabelById(apiKeys ?? []),
      ),
    [keyTerminals, unpricedNativeAccounts, apiKeys],
  );
  // Phase 289 plan 08: the keys that ARE in AUM (a terminal, or a S2 row for a key not priced
  // on the latest day) and so have no "Not in AUM" line. Built from the trust-gated rows.
  const inAumKeyIds = useMemo(
    () => new Set((strategyRows ?? []).map((r) => r.apiKeyId)),
    [strategyRows],
  );
  // AUM is shown but the terminal list is unreadable: no key can be ruled in or out of AUM by
  // the list. S3 gets the curve's last day, so it can still print what the same stored row
  // proves out of AUM (plan 289-13 Task 4).
  const membershipUnknownAsOf = aum !== null && strategyRows === null ? aum.asOfDay : null;
  const unnamedExits = useMemo(() => {
    const named = namedExitKeyIds(keyDataGaps ?? [], apiKeys ?? []);
    return failingKeyExits.filter((e) => !named.has(e.apiKeyId));
  }, [keyDataGaps, apiKeys, failingKeyExits]);

  const factsheetPayload = useMemo(
    () =>
      // D-02: no factsheet payload (so no KPI) is built while rebuilding.
      isRebuilding
        ? null
        : buildAllocatorPortfolioFactsheetPayload(equityDailyPoints, {
            allocatorId: props.allocator_id,
            portfolioName: portfolio?.name ?? "My allocation",
            // The date of the curve this page draws, not of the older portfolio analytics row.
            computedAt: derivedCurveComputedAt,
            markets: activeVenues,
            startDate: equityDailyPoints[0]?.date ?? null,
            aum: analytics?.total_aum ?? null,
            dailyReturns: equityDailyReturns,
            assetClass: props.bookAssetClass,
            btcBenchmarkPrices,
            marksStart,
            marksTrailingSince,
            optionsCashBasis,
            tinyBaseDays,
          }),
    [
      isRebuilding,
      equityDailyPoints,
      equityDailyReturns,
      props.bookAssetClass,
      derivedCurveComputedAt,
      btcBenchmarkPrices,
      marksStart,
      marksTrailingSince,
      optionsCashBasis,
      tinyBaseDays,
      props.allocator_id,
      portfolio,
      analytics,
      activeVenues,
    ],
  );

  // Phase 293 plan 05 (PERF-01): the glance and the S2 Total read the payload the
  // factsheet renders. The trailing-year figure re-runs the series derive, so once per payload.
  const glanceFigures = useMemo(() => bookGlanceFigures(factsheetPayload), [factsheetPayload]);
  const equityChartData = useMemo(() => ({ ...props, factsheetPayload }), [props, factsheetPayload]);

  // Phase 170.4 plan 04 (D-04, D-09): this early return no longer shadows the
  // rebuilding state. With an eligible key the rebuilding panel wins ("rebuilding"
  // falls through to the render below); with none, the connect-a-key card shows
  // whatever the history state.
  if (gate === "no_eligible_key") {
    return (
      <div data-ui-v2-shell="true">
        {/* DOGFOOD-1 (Phase 110.1): `hasConnectedKeys` is derived server-side
            from the canonical isPerKeyDailiesEligibleKey predicate, NOT
            `activeVenues.length > 0`. The venue set counts is_active keys
            alone, so a soft-disconnected (disconnected_at != null) or
            credential-revoked (sync_status='revoked') key would wrongly read
            as "connected — no positions synced yet". Using the honest signal,
            an allocator who disconnected their only key sees the "Connect a
            key" CTA. Phase 170.4 (D-04, D-09): `historyGate` reads that same
            flag. */}
        <EmptyState hasSyncing={false} hasConnectedKeys={false} />
        {/* Phase 198 review WR-04: the Mandate snapshot is not tied to a key, so
            it renders here too. Without it a set mandate shows nowhere and a
            legacy `?tab=mandate` link lands with no `#mandate` to scroll to. */}
        <section
          id="mandate"
          aria-labelledby="overview-mandate-heading"
          className="mt-8"
        >
          <h2
            id="overview-mandate-heading"
            className="mb-3 text-sm font-semibold uppercase tracking-wider text-text-primary"
          >
            <Term k="mandate">Mandate</Term>
          </h2>
          <MandateTabPanel {...props} />
        </section>
      </div>
    );
  }

  const equitySlot = (
    <section
      aria-label="Allocation equity curve"
      className="mt-6"
      data-testid="overview-equity-curve"
    >
      <EquityChartWidget
        // B21: `data` is `unknown` on WidgetProps; EquityChartWidget validates
        // it through equityChartWidgetDataSchema, so the payload passes as-is
        // (the prior `as unknown as Record<string, unknown>` double-cast is gone).
        // H-0076: width/height omitted — the chart sizes via ResponsiveContainer.
        data={equityChartData}
        timeframe="1YTD"
      />
    </section>
  );

  return (
    <div data-ui-v2-shell="true" className="relative">
      {portfolio != null && <AlertBanner portfolioId={portfolio.id} />}
      {/* NEW-C09-04 (B14): freshness banner. Renders only when every active
          API key's last_sync_at is >24h old AND the dashboard is not actively
          syncing right now (hasSyncing suppresses to avoid double-messaging
          with the in-flight SyncProgress pill). Non-blocking: the dashboard
          renders the last-known-good numbers behind it; the banner just
          signals the staleness + offers the Connect Exchange path. */}
      {allKeysStale && !hasSyncing && (
        <StalenessBanner lastSyncAt={lastSyncAt} apiKeys={apiKeys ?? []} />
      )}
      {/* Phase 198 plan 01 (D-06, ROUTE-07): the book at a glance. Figures come
          from the factsheet payload below (293 PERF-01), so they are dashes while
          the history rebuilds. A cell that prints a value never points at the
          missing-data note (198-UAT-01, D-10). Only when there is no series and the
          note renders below does a dash cell carry the sr-only pointer to it
          (198-14 SFH-01). */}
      <GlancePanel
        figures={glanceFigures}
        holdingsSummary={props.holdingsSummary ?? []}
        noteBelow={missingLines.length > 0}
        aum={aum}
        derivedCurveComputedAt={derivedCurveComputedAt}
        strategyRows={strategyRows}
      />
      {/* Phase 198 plan 09 (D-01): what is missing, per key, directly under the
          glance. Renders nothing when nothing is missing. */}
      <MissingDataMessage lines={missingLines} />
      {/* Phase 289 plan 06 (BAUM-03, EXPO-02; 288 S2): the breakdown of the S1 figure, one
          row per key terminal, directly below the missing-data message (the glance's "See
          the note below" pointer names that message, so nothing sits between them). Not
          rendered when AUM is refused or the payload predates 289 (no rows). */}
      {aum !== null && strategyRows !== null && strategyRows.length > 0 && (
        <AumByStrategyTable
          aum={aum}
          rows={strategyRows}
          perKeyReturnsByApiKeyId={props.perKeyReturnsByApiKeyId ?? {}}
          // The Total's Return YTD is the glance's YTD TWR, at the same 1 decimal, unless the
          // curve is already in a new year with no return yet: the rows have no year then either.
          totalYtdTwr={
            glanceFigures.seriesEndDay?.slice(0, 4) === aum.asOfDay.slice(0, 4)
              ? glanceFigures.ytd
              : null
          }
          keyContributions={props.keyContributions ?? null}
          apiKeys={apiKeys ?? []}
          keyFeedsByApiKeyId={keyFeedsByApiKeyId}
          failingKeyExits={isRebuilding ? [] : unnamedExits}
        />
      )}
      {/* Phase 289 plan 08 (BAUM-03; 288 S3): every key the allocation does not count, named
          once with its reason, directly under S2 (or under the missing-data message when S2 is
          not rendered). The shipped whole-unpriced and failing-key lines live here and only
          here (G7): ready only, as their old mounts were, and an exit the missing-data message
          names is not named again. */}
      <NotInAumList
        apiKeys={apiKeys ?? []}
        inAumKeyIds={inAumKeyIds}
        membershipUnknownAsOf={membershipUnknownAsOf}
        keyOmissions={keyOmissions}
        noCapitalExitedKeys={noCapitalExitedKeys}
        failingKeyExits={isRebuilding ? [] : unnamedExits}
        unpricedNativeAccounts={isRebuilding ? [] : unpricedNativeAccounts}
        perKeyReturnsByApiKeyId={props.perKeyReturnsByApiKeyId ?? {}}
      />
      {/* Phase 235 HOLD-04: the dashboard's marker read failed, so the holdings the
          glance prints may include an account's positions from an earlier day. The
          rows are kept; this one sentence is what stops them being shown silently.
          It sits below the missing-data message because the glance's "See the note
          below" pointer names that message. It is NOT gated on rebuilding: the
          glance's Holdings group prints in both states. mt-3 per UI-SPEC 1.3. */}
      {props.holdingsUnpricedCheckFailed === true &&
        (props.holdingsSummary ?? []).length > 0 && (
          <p
            role="status"
            data-testid="dashboard-holdings-unpriced-check-note"
            className="mt-3 mb-3 px-1 text-sm text-text-secondary"
          >
            <DegradeLine
              id="allocation.holdings-unpriced-check-failed"
              segments={degradeSegments("allocation.holdings-unpriced-check-failed", undefined)}
            />
          </p>
        )}
      {/* Review C4 SFH-C4-04: the derive leaves such an account out under a
          benign flag and still marks the curve trustworthy, so without this
          line a ready book reads as the whole book. Ready only: nothing is
          drawn while the history is rebuilding. */}
      {departedHistoryUnavailable && !isRebuilding && <DepartedHistoryNote />}
      {/* Phase 176 (PR 2 review MD-01): the "history could not be rebuilt" note
          of 167.1.2.1 is not rendered. The reconstruct job is retired, so a
          capped key can never clear and the derived series is the curve. */}
      {/* Phase 164.6.6.2.1 plan 17 (D-09, D-20): the total in dollars drops an
          account whose BTC close or ECB fixing is not stored for a day, so it is named here
          rather than left as an unexplained drop. Ready only, like the note
          above. */}
      {!isRebuilding &&
        unpricedNativeAccounts.some((a) => a.kind !== "whole") && (
          <UnpricedAccountNote accounts={unpricedNativeAccounts} />
        )}
      {/* Phase 289 plan 08 (G7): the whole kind of this note and the failing-key note
          (Phase 186 plan 08) moved to "Not in AUM" above, so one fact prints once. */}
      <InsightStrip
        analytics={analytics}
        portfolioId={portfolio?.id ?? null}
        flaggedCount={flaggedHoldings.length}
        className="mt-3 px-1"
      />

      {isRebuilding ? (
        // D-02: neither the curve slot nor the factsheet renders, and this is
        // checked BEFORE the warm-up fallback, so a book whose history is
        // withheld never sees the "appear once" copy. D-15: every such book, a
        // brand-new one included, is told why by the message above. Phase 198
        // plan 09: nothing renders here, the reason lives in that message.
        null
      ) : factsheetPayload ? (
        <FactsheetProvider payload={factsheetPayload}>
          <FactsheetBody
            payload={factsheetPayload}
            hideHeader
            hideFooter
            topSlot={equitySlot}
          />
        </FactsheetProvider>
      ) : (
        <>
          {equitySlot}
          <FactsheetWarmupNote curveDays={equityDailyPoints.length} />
        </>
      )}
      {/* Phase 198 plan 06 (D-02, RESEARCH P5): the retired Risk tab's content.
          The ONE gate above decides it: only an explicit "ready" mounts the six
          widgets, so a missing or unknown state reads as rebuilding and prints
          the line. The line does not repeat the reason the missing-data message
          above states; a rebuilding book always has at least one such line. */}
      <section
        id="risk"
        aria-labelledby="overview-risk-heading"
        className="mt-8"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2
            id="overview-risk-heading"
            className="text-sm font-semibold uppercase tracking-wider text-text-primary"
          >
            Risk
          </h2>
          <p className="text-micro font-mono font-semibold uppercase tracking-[0.18em] text-text-muted">
            Risk · USD
          </p>
        </div>
        {gate === "ready" ? (
          <div className="mt-3">
            <RiskTabPanel {...props} />
          </div>
        ) : (
          <p className="mt-3 text-sm text-text-secondary">
            This section needs your allocation&apos;s history. See the note above.
          </p>
        )}
      </section>
      {/* Phase 198 plan 06 (D-02): the retired Mandate tab, last on the page.
          Small and dependency-free, so it is a static import. */}
      <section
        id="mandate"
        aria-labelledby="overview-mandate-heading"
        className="mt-8"
      >
        <h2
          id="overview-mandate-heading"
          className="mb-3 text-sm font-semibold uppercase tracking-wider text-text-primary"
        >
          <Term k="mandate">Mandate</Term>
        </h2>
        <MandateTabPanel {...props} />
      </section>
    </div>
  );
}

/**
 * The Overview's warm-up note, shown when there is too little history to build
 * factsheet panels from. It renders in ONE place, the "ready" branch, when the
 * factsheet builder refuses the book's returns. Phase 167.1.2 / D-15: it never
 * renders while the history is rebuilding, where no number of days changes the
 * state.
 *
 * Review C3 WR-01: the day count in the copy is derived, not chosen. The
 * builder needs two returns (`dailyReturns.length < 2` returns null in
 * `buildAllocatorPortfolioFactsheetPayload`, src/lib/factsheet/
 * allocator-portfolio-payload.ts; the threshold is an inline literal there,
 * not an export). The writer emits one return per curve day after the first
 * (`allocator_equity_compose.py::portfolio_returns`, `range(1, len(union))`),
 * and "ready" needs at least one return. So in practice the note shows beside
 * a two-day curve with one return, and the panels need three curve days.
 * Known limit: a day the writer skips (no weight, or a non-finite value) adds
 * no return, so the panels can need more than three days. "At least" stays
 * true then; the promise is a floor, never an early date.
 * `AllocationDashboardV2.warmup.test.tsx` measures the count against the real
 * builder, so a change to its threshold fails there.
 *
 * Review C3 IN-01: the count line counts the days of the curve drawn above
 * the note, in the same unit as the threshold.
 */
function FactsheetWarmupNote({ curveDays }: { curveDays: number }) {
  return (
    <div
      role="status"
      data-testid="overview-factsheet-warmup"
      className="mx-auto mt-8 max-w-[1100px] py-12 text-center"
    >
      <p className="text-fixed-10 font-mono uppercase tracking-[0.18em] text-text-muted">
        Allocation factsheet
      </p>
      <p className="mt-3 text-sm text-text-secondary">
        Aggregated factsheet panels appear once at least three days of
        blended equity history are available. The data flows from
        the API keys you connect on the My allocation page.
      </p>
      {curveDays > 0 && (
        <p className="mt-2 text-fixed-11 text-text-muted">
          {curveDays} {curveDays === 1 ? "day" : "days"} of blended equity
          history so far.
        </p>
      )}
    </div>
  );
}

/**
 * NEW-C09-04 (B14, audit-2026-05-07): non-blocking freshness banner.
 *
 * Renders above the InsightStrip when every active API key's `last_sync_at`
 * is older than 24h. The dashboard still renders the last-known-good
 * analytics behind it; this banner just makes the staleness observable so
 * the allocator doesn't read full-confidence numbers as fresh truth.
 *
 * Uses the warning design tokens already in DESIGN.md (`--color-warning-bg`,
 * `--color-warning-border`) — same shape as the dashboard-recovery banner
 * above so the surface stays visually coherent. Dismissal is intentionally
 * NOT supported: the staleness condition is data-driven (resolves only when
 * a key actually syncs successfully) so a one-shot dismiss would let the
 * user re-acquire the wrong mental model on the next page load.
 */
function StalenessBanner({
  lastSyncAt,
  apiKeys,
}: {
  lastSyncAt: string | null;
  apiKeys: NonNullable<MyAllocationDashboardPayload["apiKeys"]>;
}) {
  const day = utcDay(lastSyncAt);
  // Phase 199 plan 03 (D-04, CD-05, SC-4): the banner names the DAY of the newest
  // sync (UTC, never a relative age, so it reads no client clock) and one action.
  // With no sync ever there is no day, so it names the owner's active keys by the
  // one key-label rule, sorted by label.
  const labels = useMemo(() => {
    const active = apiKeys.filter((k) => k.is_active);
    const byId = apiKeyLabelById(active);
    return active
      .map((k) => byId.get(k.id) as string)
      .sort((a, b) => a.localeCompare(b));
  }, [apiKeys]);
  return (
    <div
      role="status"
      data-testid="dashboard-staleness-banner"
      className="mb-3 rounded-md border px-4 py-2 text-sm"
      style={{
        background: "var(--color-warning-bg)",
        borderColor: "var(--color-warning-border)",
        color: "var(--color-text-secondary)",
      }}
    >
      {day !== null ? (
        <DegradeLine
          id="allocation.staleness"
          segments={degradeSegments("allocation.staleness", { day })}
        />
      ) : (
        <DegradeLine
          id="allocation.staleness-never"
          segments={degradeSegments("allocation.staleness-never", { labels })}
        />
      )}
    </div>
  );
}

/** The UTC calendar day (`YYYY-MM-DD`) of an ISO timestamp, or null when absent or unparseable. Reads no clock. */
function utcDay(iso: string | null): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : null;
}

/**
 * Review C4 SFH-C4-04. One line under the Overview's banners when the curve on
 * screen leaves out at least one disconnected account's history. The derive
 * leaves a departed key out when the history rule includes it but the balance
 * its history is measured from is gone (`departed_history_unavailable`); it
 * does not block the book, which would hold it untrustworthy forever. The
 * payload flag carries no count, so the line says "at least one". The key's
 * own card on the profile page's Exchanges tab names which account. Muted, not a warning:
 * the curve shown is correct for the accounts it covers.
 */
function DepartedHistoryNote() {
  return (
    <p
      role="status"
      data-testid="dashboard-departed-history-note"
      className="mb-3 px-1 text-sm text-text-secondary"
    >
      <DegradeLine
        id="allocation.departed-history"
        segments={degradeSegments("allocation.departed-history", undefined)}
      />
    </p>
  );
}

/**
 * Phase 164.6.6.2.1 plan 17 (D-09, D-20, D-21). One muted note when the dollar
 * total, or its history, leaves out a native-unit account because a BTC close is
 * not stored. Names the owner's own labels (sorted ascending), never a client
 * clock. R2-WR-02: the writer records three different facts, so there are three
 * sentences and each claims only its own:
 *   - dated: the total leaves the account out for the day the writer recorded.
 *     Accounts sharing a day are joined by "and"; when the days differ, each
 *     day's accounts are stated in turn (separated by "; ") so no account is tied
 *     to a date it was not left out on.
 *   - whole: the total leaves the account out entirely, right now. NOT printed here since
 *     Phase 289 plan 08 (G7): it moved to "Not in AUM" (`NotInAumList`), one line per key.
 *   - history: ONLY the equity history skips the account, on a count of days. The
 *     account is in the current total, so this sentence never says "the total".
 * "BTC close" is the stored daily close, the only fact the data guarantees about
 * the price. Muted, not a warning: the total shown is right for the accounts it
 * covers.
 *
 * 291 FX-06: each dated or history account names the price it is missing
 * (`input`). The history skips are one sentence per input, the euro one first.
 * The dated sentence says "no BTC close", so only BTC accounts enter it: a euro
 * day is stated by the S1 line of the UI change (UI-SPEC OI-10), and R-8's merge
 * order (the reader, then that line, then the `input` writer) keeps a euro dated
 * entry from reaching this page before the line exists. An input outside the
 * closed set (null) has no sentence that names its cause, so it has none.
 */
function UnpricedAccountNote({
  accounts,
}: {
  accounts: ReadonlyArray<UnpricedNativeAccount>;
}) {
  const sorted = [...accounts].sort(
    (a, b) => a.label.localeCompare(b.label) || a.apiKeyId.localeCompare(b.apiKeyId),
  );
  const dated = sorted.filter((a) => a.kind === "dated" && a.input === "btc_close");
  const history = sorted.filter((a) => a.kind === "history");
  // Accounts sharing a day are one group; groups keep the order their first
  // account appears in. The sentences themselves live in the degrade registry
  // (Phase 199 plan 03, CD-05), each ending with its one action.
  const byDay = new Map<string, { day: string; labels: string[] }>();
  for (const a of dated) {
    const key = formatCloseDay(a.day as string);
    const group = byDay.get(key) ?? { day: a.day as string, labels: [] };
    group.labels.push(a.label);
    byDay.set(key, group);
  }
  const sentences: ReactNode[] = [];
  if (dated.length > 0) {
    const groups = [...byDay.values()];
    sentences.push(
      <DegradeLine
        key="dated"
        id="allocation.unpriced-dated"
        segments={degradeSegments("allocation.unpriced-dated", { groups })}
      />,
    );
  }
  // Interior gaps only: the account IS in the current total, so this is about the curve.
  const historyItems = (input: PriceInput) =>
    history.flatMap((a) =>
      a.kind === "history" && a.input === input ? [{ label: a.label, holeDays: a.holeDays }] : [],
    );
  const eurHistory = historyItems("eur_rate");
  if (eurHistory.length > 0) {
    sentences.push(
      <DegradeLine
        key="history-eur"
        id="allocation.unpriced-history-eur"
        segments={degradeSegments("allocation.unpriced-history-eur", { items: eurHistory })}
      />,
    );
  }
  const btcHistory = historyItems("btc_close");
  if (btcHistory.length > 0) {
    sentences.push(
      <DegradeLine
        key="history"
        id="allocation.unpriced-history"
        segments={degradeSegments("allocation.unpriced-history", { items: btcHistory })}
      />,
    );
  }
  // Every account named may be one no sentence speaks for: no empty note then.
  if (sentences.length === 0) return null;
  return (
    <p
      role="status"
      data-testid="dashboard-unpriced-account-note"
      className="mb-3 px-1 text-sm text-text-secondary"
    >
      {spaced(sentences)}
    </p>
  );
}

/** The clauses of one note, one space apart. */
function spaced(clauses: readonly ReactNode[]): ReactNode {
  return clauses.map((clause, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      {clause}
    </Fragment>
  ));
}
