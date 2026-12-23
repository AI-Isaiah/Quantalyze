import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requireRolePage } from "@/lib/auth/requireRolePage";
import { withPublishedOnly } from "@/lib/visibility";
import {
  COMPARE_ANALYTICS_COLUMNS,
  EMPTY_ANALYTICS,
  extractAnalytics,
} from "@/lib/queries";
import {
  isOptionsCashWalletReason,
  OPTIONS_CASH_WALLET_CAUSE,
  readHeadlineBasis,
} from "@/lib/factsheet/headline-basis";
import { usesLastSuccessSnapshot } from "@/lib/stored-analytics-result";
import { annualizationPeriods } from "@/lib/closed-sets";
import { STRATEGY_PUBLIC_COLUMNS } from "@/lib/constants";
import { isUuid } from "@/lib/utils";
import { figureRecord, type FigureRecord } from "@/lib/figure-gate";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { CompareTable } from "@/components/strategy/CompareTable";
import { CompareEquityOverlay } from "@/components/strategy/CompareEquityOverlay";
import { CompareCorrelationMatrix } from "@/components/strategy/CompareCorrelationMatrix";
import type { PublicStrategy, StrategyAnalytics } from "@/lib/types";
import { COMPARE_MAX_ITEMS, compareHref } from "@/lib/compare-href";
import { CompareAddStrategy } from "./CompareAddStrategy";
import {
  parseHoldingCompareId,
  fetchHoldingCompareItem,
  type HoldingCompareItem,
} from "./lib/holding-compare-adapter";

export const metadata: Metadata = { title: "Compare strategies" };

/**
 * One compare row as the projection returns it: the analytics columns, plus the
 * phase 190 alias INPUTS (`COMPARE_ANALYTICS_COLUMNS`) that pick the row's flags
 * generation. They are consumed in the page and never placed on an item.
 * `src/lib/types.ts` carries the two shared ones; the other two are compare-only.
 * `record_observations` (194 D-15) is the stored count of return observations, appended
 * at this page's own select call site; it too is consumed here and never placed on an item.
 * Phase 252 appends the options-book reason the same way, as two scalar aliases: the live flags'
 * `mtm_gated_reason` and the last success's. Both are alias inputs consumed here (the reason
 * is picked from the row's one flags generation) and deleted before any item is built.
 */
type CompareProjectedRow = Partial<StrategyAnalytics> & {
  record_observations?: number | null;
  headline_since?: string | null;
  last_success_twr_chain_broken?: string | null;
  last_success_headline_since?: string | null;
};

// Phase 51 NAV-02 — one back-path crumb for all three render branches. No link to
// this page carries its origin (sidebar, Discovery, factsheet), so the parent is the
// allocator's own workspace, where the sidebar lists Compare.
const COMPARE_BREADCRUMB = [
  { label: "My allocation", href: "/allocations" },
  { label: "Compare" },
];

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // Phase 109 ROLE-04 — allocator-owned surface. OUTSIDE any try/catch:
  // the wrong-role redirect() throws NEXT_REDIRECT.
  await requireRolePage(supabase, user, "allocator");

  const params = await searchParams;
  const ids = params.ids?.split(",").filter(Boolean).slice(0, COMPARE_MAX_ITEMS) ?? [];

  if (ids.length === 0) {
    return (
      <>
        {/* 52-UI-SPEC copy contract: the empty-selection state names what is
            missing + what to do (honest absence, never a fabricated zero; STATE-02).
            The "Compare strategies" PageHeader title is preserved verbatim: it is
            the 52-01 e2e reflow-sweep anchor (h1:has-text("Compare strategies")).
            Phase 197 (D-04): the page now adds strategies itself, so the removed
            copy that said adding was unavailable is gone and the search leads. */}
        <PageHeader
          title="Compare strategies"
          breadcrumb={COMPARE_BREADCRUMB}
        />
        <CompareAddStrategy currentIds={[]} />
        <p className="text-caption text-text-muted">
          No strategies selected yet. Add one above, or select 2 to 4 in Discovery and choose Compare.
        </p>
      </>
    );
  }

  // Phase 09 / Pitfall 8: partition ids BEFORE the strategies fetch.
  // holding: prefixed ids go through the holding path; UUIDs go through strategies.
  const holdingIds = ids.filter((id) => parseHoldingCompareId(id) !== null);
  // A malformed id is left out of the read: Postgres refuses the whole query for one
  // (22P02), and it is counted below with the ids that resolve to nothing.
  const strategyIds = ids.filter((id) => isUuid(id));

  const [strategiesRes, holdingItemsRes] = await Promise.all([
    strategyIds.length > 0
      ? withPublishedOnly(
          supabase
            .from("strategies")
            // 194 D-15: the stored observation count is appended HERE, not in
            // COMPARE_ANALYTICS_COLUMNS, so queries.ts and its exact-set pin stay as
            // they are. One scalar alias; `metrics_json` itself is never projected.
            // Phase 252: the options-book reason, live and last-success, as two `->>` text
            // aliases appended here for the same reason. The closed-vocabulary scalar is
            // read, never the flags blob.
            // Phase 297 (2026-12-20): the strategies half is the public projection,
            // never a wildcard. A wildcard names `aum` and the three blobs, and
            // the PR-3 revoke would refuse the whole read with 42501 for every allocator.
            // Compare renders no dollar figure (no compare component reads `aum`), so the page
            // needs no gated read either.
            .select(
              `${STRATEGY_PUBLIC_COLUMNS}, strategy_analytics (${COMPARE_ANALYTICS_COLUMNS}, record_observations:metrics_json->record_observations, mtm_gated_reason:data_quality_flags->>mtm_gated_reason, last_success_mtm_gated_reason:data_quality_flags->last_success_snapshot->flags->>mtm_gated_reason)`,
            )
            .in("id", strategyIds),
        )
      : Promise.resolve({ data: [], error: null }),
    Promise.all(
      holdingIds.map((hid) =>
        fetchHoldingCompareItem({
          allocator_id: user.id,
          holding_ref: hid,
          supabase,
        }),
      ),
    ),
  ]);

  // Phase 167.1.2 review round 2 (SFH-R2-02): a failed strategies read used to
  // fold into `data ?? []` and render "This comparison isn't available", which
  // tells the allocator the strategies do not exist. Log the message only and
  // throw to the route's error boundary (compare/error.tsx: digest-only, with a
  // retry). D-15 is unchanged: an unpublished or unowned row is filtered out as
  // ZERO rows, never as an error, so a query failure reveals nothing about it.
  // The holding read throws HoldingCompareLoadError from the adapter for the
  // same reason, which rejects the Promise.all above the same way.
  const strategiesError = (strategiesRes as { error: { message: string } | null })
    .error;
  if (strategiesError) {
    console.error("[compare/page] strategies query failed:", strategiesError.message);
    throw new Error("compare strategies load failed");
  }

  // Phase 190 plan 07 (D-02, SC-6): the effective covered-from date per strategy
  // id, taken from the same flags generation as the row's chain-broken flag and
  // curve method. It is kept here, outside the item, because `headline_since` is
  // an alias INPUT that never reaches a client component.
  const effectiveHeadlineSince = new Map<string, unknown>();
  // 194 D-15: each strategy column's TOTAL record (three scalars), built here from the
  // row's first and last return date, the effective `headline_since` and the stored
  // observation count. It is NOT counted from `returns_series`, which the producer caps.
  const figureRecords = new Map<string, FigureRecord>();

  const strategyItems = ((strategiesRes as { data: unknown[] | null }).data ?? []).map((s) => {
    const strat = s as PublicStrategy & { strategy_analytics: unknown };
    const row = extractAnalytics(strat.strategy_analytics) as
      | CompareProjectedRow
      | null;

    // One flags generation per row (plan 03's effective flags, over scalar
    // aliases). The derive hop's prestamp replaces the LIVE flags before the new
    // run writes its figures, while the stored curve and headline stay the last
    // success's. When the live marker is gone and the last-success aliases are
    // bound to this row's `computed_at`, the whole row (chain-broken flag, curve
    // method, covered-from date) reads from the last success. Otherwise it reads
    // from the live aliases, as fetched. Never a mix of the two.
    const fromSnapshot = usesLastSuccessSnapshot(row);
    // Phase 252 (CONTEXT: the reason is named on Compare): an options book's stored figures are
    // measured on the cash wallet, so a column whose EFFECTIVE flags carry the reason shows no
    // stored figure. The reason is picked from the same generation as the rest of the row, by the
    // boolean above (no second `usesLastSuccessSnapshot` call), and only the predicate compares it.
    const withheld = isOptionsCashWalletReason(
      fromSnapshot ? row?.last_success_mtm_gated_reason : row?.mtm_gated_reason,
    );
    effectiveHeadlineSince.set(
      strat.id,
      fromSnapshot ? row?.last_success_headline_since : row?.headline_since,
    );
    const series = Array.isArray(row?.returns_series) ? row.returns_series : null;
    const headlineSince = effectiveHeadlineSince.get(strat.id);
    figureRecords.set(
      strat.id,
      figureRecord({
        seriesStart: series?.[0]?.date ?? null,
        seriesEnd: series?.[series.length - 1]?.date ?? null,
        headlineSince: typeof headlineSince === "string" ? headlineSince : null,
        observations: row?.record_observations,
        periodsPerYear: annualizationPeriods(strat.asset_class),
        ...(withheld ? { withheldBy: OPTIONS_CASH_WALLET_CAUSE } : {}),
      }),
    );
    const generation: Partial<StrategyAnalytics> = fromSnapshot
      ? {
          twr_chain_broken: row?.last_success_twr_chain_broken ?? null,
          cumulative_method: row?.last_success_cumulative_method ?? null,
        }
      : {};

    // The alias inputs are consumed above and dropped here, before the row is
    // placed on any item a client component can receive.
    const fetched: CompareProjectedRow = { ...(row ?? {}) };
    delete fetched.headline_since;
    delete fetched.record_observations;
    delete fetched.last_success_computed_at;
    delete fetched.last_success_cumulative_method;
    delete fetched.last_success_twr_chain_broken;
    delete fetched.last_success_headline_since;
    delete fetched.mtm_gated_reason;
    delete fetched.last_success_mtm_gated_reason;

    return {
      kind: "strategy" as const,
      strategy: strat as PublicStrategy,
      // Phase 159 (159-03 / RANK-02): the read above is now a PARTIAL
      // projection, so compose it over EMPTY_ANALYTICS — defaults first,
      // fetched columns second. Downstream reads are typed `StrategyAnalytics`
      // and would otherwise see `undefined` (not `null`) for any column the
      // projection omits. This is the same fallback shape an ABSENT analytics
      // row already produced; the spread simply also covers the present-row
      // case. Fetched values always win — no fetched column is defaulted over.
      // The effective generation, when it is the snapshot's, wins over the
      // fetched live aliases for exactly the two fields it names.
      //
      // Phase 252: a withheld column is composed from the defaults alone, plus its id, the
      // fetched status and the named cause. The fetched figures and `returns_series` are not
      // spread, so the cumulative return, the drawdown, the matrix and the overlay get nothing
      // to print, and the overlay names the cause from `headline_withheld_cause`.
      analytics: (withheld
        ? {
            ...EMPTY_ANALYTICS,
            strategy_id: strat.id,
            computation_status: fetched.computation_status ?? EMPTY_ANALYTICS.computation_status,
            headline_withheld_cause: OPTIONS_CASH_WALLET_CAUSE,
          }
        : {
            ...EMPTY_ANALYTICS,
            strategy_id: strat.id,
            ...fetched,
            ...generation,
          }) as StrategyAnalytics,
    };
  });

  const holdingItems = holdingItemsRes.filter(
    (x): x is HoldingCompareItem => x !== null,
  );

  // Merged items[] with discriminator; preserve input ordering from ids param
  const items = ids
    .map((id) => {
      if (parseHoldingCompareId(id) !== null) {
        return holdingItems.find((h) => h.holding_ref === id) ?? null;
      }
      return strategyItems.find((s) => s.strategy.id === id) ?? null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // D-15: if all ids were invalid / unowned / not found → generic not-available
  if (items.length === 0) {
    return (
      <>
        <PageHeader
          title="Compare"
          breadcrumb={COMPARE_BREADCRUMB}
        />
        <p className="text-sm text-text-muted text-center py-16">
          This comparison isn&apos;t available.
        </p>
        <CompareAddStrategy currentIds={[]} />
      </>
    );
  }

  // The ids the page actually renders (strategy ids and holding refs), in display
  // order. The search and the Remove links build their URLs from these, never from
  // the raw `ids` value: an id the page could not resolve is dropped, and the cap
  // counts what is on screen.
  const currentIds = items.map((it) =>
    it.kind === "strategy" ? it.strategy.id : it.holding_ref,
  );

  // Ids that resolved to nothing are said, not dropped in silence. The wording is the
  // same for a deleted, an unpublished and a never-existing id (D-15).
  const missing = ids.length - items.length;
  const missingNoun = ids.some((id) => id.startsWith("holding:")) ? "item" : "strategy";
  const missingPlural = missingNoun === "item" ? "items" : "strategies";

  // Remove link per strategy column: the same comparison without that id. Removing
  // the last one gives compareHref([]), which is /compare.
  const removeHrefs: Record<string, string> = {};
  for (const it of items) {
    if (it.kind === "strategy") {
      removeHrefs[it.strategy.id] = compareHref(
        currentIds.filter((id) => id !== it.strategy.id),
      );
    }
  }

  // Title: mixed mode says "items", pure-strategy says "strategies"
  const allStrategies = items.every((item) => item.kind === "strategy");
  const title = allStrategies
    ? `Comparing ${items.length} ${items.length === 1 ? "strategy" : "strategies"}`
    : `Comparing ${items.length} ${items.length === 1 ? "item" : "items"}`;

  // CompareEquityOverlay and CompareCorrelationMatrix operate on
  // `item.strategy` — they predate the Phase 09 discriminated union and
  // have no returns-series equivalent for holdings. Pass the strategy slice
  // only; the holding rows render via CompareTable's kind-branch.
  const strategyOnlyItems = items.filter(
    (it): it is Extract<typeof items[number], { kind: "strategy" }> =>
      it.kind === "strategy",
  );

  // Phase 170.2 (SC-3, D-07): the overlay draws a chain-broken row over the span
  // its headline cumulative return compounds, which starts on the day the
  // headline's own run names. Since phase 190 that day is the row's effective
  // `headline_since`, the field and validator (`readHeadlineBasis`) the factsheet
  // dates the same headline by; Python writes it in the same run as the headline.
  //
  // The stored cash series row is NOT read: the derive hop rewrites it
  // (`_persist_cash_series`) before the success write, so it can name a new
  // derive's last-break date over the last success's curve. For the same reason
  // the flag and method come from the effective generation above, not the live
  // aliases, which the derive hop's prestamp rewrites. The rule does not depend
  // on computation_status: a chain-broken row is `complete_with_warnings` and
  // the status bridge holds it there through the derive hop, so a rule keyed on
  // pending or computing would miss the window this exists for.
  //
  // Nothing is left that can fail: no read, no outage state. A chain-broken row
  // with no valid `headline_since` (a legacy mixed-basis row, which the factsheet
  // Withholds) is "undatable": the overlay draws no curve for it.
  const overlayItems = strategyOnlyItems.map((it) => {
    if (it.analytics.twr_chain_broken !== "true") return it;
    const { headlineSince } = readHeadlineBasis({
      twr_chain_broken: true,
      headline_since: effectiveHeadlineSince.get(it.strategy.id),
    });
    return {
      ...it,
      headlineCoversFrom: headlineSince,
      headlineCoversFromStatus:
        headlineSince === null ? ("undatable" as const) : ("dated" as const),
    };
  });

  // 194 D-15: the table's strategy columns carry their record; the overlay and the matrix
  // keep the items above, so their key sets do not change.
  const tableItems = items.map((it) =>
    it.kind === "strategy"
      ? { ...it, figureRecord: figureRecords.get(it.strategy.id) as FigureRecord }
      : it,
  );

  return (
    <>
      <PageHeader
        title={title}
        breadcrumb={COMPARE_BREADCRUMB}
      />
      {/* Phase 197 (D-04): one item gets a caption above the search; every state
          below the cap gets the search, built from the resolved ids. The cap caption
          sits inside the content stack below. Spacing uses space-y here, not margin
          classes, so the box-inset match with loading.tsx (loading.test.tsx) holds. */}
      {items.length < COMPARE_MAX_ITEMS ? (
        <div className="space-y-4">
          {missing > 0 ? (
            <p className="text-caption text-text-secondary">
              {missing === 1
                ? `1 ${missingNoun} in this link is no longer available.`
                : `${missing} ${missingPlural} in this link are no longer available.`}
            </p>
          ) : null}
          {items.length === 1 ? (
            <p className="text-caption text-text-muted">
              One strategy selected. Add another to compare.
            </p>
          ) : null}
          <CompareAddStrategy currentIds={currentIds} />
        </div>
      ) : null}
      {/* APPLY-01 / TYPE-03: compare is a DATA surface. It fluid-filled
          toward ~1920px until 2026-08-09, when the founder ruled that a fixed
          px cap producing dead margin on zoom-out is the worse trade — a table
          the user cannot widen is not "deliberate", it is clipped. Width is now
          owned solely by DashboardChrome's `isWide` arm. */}
      <div>
        <div className="space-y-8">
          {items.length >= COMPARE_MAX_ITEMS ? (
            <p className="text-caption text-text-muted">
              Comparing {COMPARE_MAX_ITEMS} strategies, the maximum. Remove one to add another.
            </p>
          ) : null}
          <CompareTable items={tableItems} removeHrefs={removeHrefs} />
          <CompareEquityOverlay items={overlayItems} />
          <CompareCorrelationMatrix items={strategyOnlyItems} />
        </div>
      </div>
    </>
  );
}
