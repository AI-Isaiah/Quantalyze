import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRolePage } from "@/lib/auth/requireRolePage";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { Term } from "@/components/ui/Term";
import { FreshnessBadge } from "@/components/strategy/FreshnessBadge";
import { SyncBadge } from "@/components/strategy/SyncBadge";
import { annualizedCell } from "@/components/strategy/annualized-cell";
import { buildFactsheetHref } from "@/lib/factsheet/origin";
import { AccreditedInvestorGate } from "@/components/legal/AccreditedInvestorGate";
import { formatPercent, formatNumber } from "@/lib/utils";
import { signTone } from "@/lib/factsheet/display-sign";
import { analyticsHold } from "@/lib/analytics-hold";
import { effectiveDataQualityFlags } from "@/lib/stored-analytics-result";
import { ANALYTICS_UPDATING_LINE } from "@/lib/status-surface-copy";
import { DISCOVERY_CATEGORIES } from "@/lib/constants";
import { deriveMandateIsSet } from "@/lib/queries";
import { gateAnnualized, gatedValue, isUnderOneYear, type FigureRecord, type FigureState } from "@/lib/figure-gate";
import {
  RECORD_SCALAR_ALIASES,
  recordFromScalars,
  type RecordScalarRow,
} from "@/lib/figure-record-scalars";
import { coveredSeriesEnd } from "@/lib/freshness";
import { TINY_BASE_DAYS_FLAG, readTinyBaseDays } from "@/lib/tiny-base-flag";
import { withPublishedOnly } from "@/lib/visibility";
import type { AllocatorOwnPreferences } from "@/lib/preferences";
import { FLAG_COMPOSITE_THRESHOLD } from "@/app/(dashboard)/allocations/lib/flag-threshold";

export const metadata: Metadata = { title: "Recommendations" };

/**
 * Phase 169.3 D-73 (founder ruling 2026-09-30, WR-01): the allocator_preferences
 * fields the match engine reads when it scores a batch. Measured in
 * analytics-service/services/match_engine.py (eligibility, preference, capacity
 * and mandate fit) and routers/match.py (holding flags), against the
 * AllocatorPreferences TypedDict in services/match_defaults.py. Left out, each
 * for a stated reason: mandate_archetype and preferred_markets (in the TypedDict,
 * never read by the engine), scoring_weight_overrides (the feedback engine's
 * output, not a preference anyone saves), founder_notes (not an engine input).
 * A new engine-read field belongs here, or its allocators lose their list.
 */
const ENGINE_PREFERENCE_FIELDS = [
  "max_weight",
  "preferred_strategy_types",
  "excluded_exchanges",
  "max_drawdown_tolerance",
  "correlation_ceiling",
  "liquidity_preference",
  "style_exclusions",
  "target_ticket_size_usd",
  "min_sharpe",
  "min_track_record_days",
  "max_aum_concentration",
] as const;

/**
 * True when the row carries ANY engine-read preference: a non-null scalar (a
 * saved 0 counts, as in deriveMandateIsSet) or a non-empty list. This gates only
 * whether the list is WITHHELD; the mandate wording stays on deriveMandateIsSet
 * (D-03), which is also the /allocations rule.
 */
function hasEngineUsedPreference(row: Record<string, unknown> | null): boolean {
  if (row === null) return false;
  return ENGINE_PREFERENCE_FIELDS.some((field) => {
    const value = row[field];
    if (value === null || value === undefined) return false;
    return Array.isArray(value) ? value.length > 0 : true;
  });
}

// Mirror /discovery/layout.tsx — the attestation gate must NEVER be cached.
export const dynamic = "force-dynamic";

/**
 * Sprint 3 Track 9 — Approach B (stripped).
 *
 * Reads the latest match_batches row for the current user and surfaces the
 * top 3 candidates with their reasons text. This is the allocator-facing
 * complement to the founder-side Match Queue. No feedback loop, no save /
 * dismiss, no match-score column on Discovery — intentionally narrow scope.
 *
 * Empty state kicks in when:
 *   1. The user has no row in allocator_preferences (no mandate) → CTA to /preferences
 *   2. The mandate exists but no match_batch has been computed yet
 *
 * T9.2: requires accredited attestation, mirroring the /discovery layout gate.
 * Recommendations are themselves an investment-discovery surface, so the same
 * compliance shell applies.
 */
export default async function RecommendationsPage() {
  // C-0016: per-user recommendations — must not be cached across users. The
  // explicit noStore() call ensures that any future `'use cache'` directive
  // introduced anywhere in this subtree fails loudly instead of silently
  // leaking one allocator's matches to another.
  noStore();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?redirect=/recommendations");
  // Phase 109 ROLE-04 — allocator-owned surface. OUTSIDE the attestation
  // try/catch below: the wrong-role redirect() throws NEXT_REDIRECT.
  await requireRolePage(supabase, user, "allocator");

  // Fail-closed attestation gate: any error or missing row → render the gate.
  // An error or a throw leaves `attestedAt` null and the single
  // `if (!attestedAt)` return below renders the gate; no JSX is returned from
  // inside the try/catch (react-hooks 7.1 `error-boundaries`).
  let attestedAt: string | null = null;
  try {
    const { data: attestation, error } = await supabase
      .from("investor_attestations")
      .select("attested_at")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) {
      console.error("[recommendations] attestation lookup failed:", error.message);
    } else {
      attestedAt = attestation?.attested_at ?? null;
    }
  } catch (err) {
    console.error("[recommendations] attestation lookup threw:", err);
  }

  if (!attestedAt) {
    return <AccreditedInvestorGate />;
  }

  // Fetch mandate via the allocator's own user client (RLS lets each user
  // read their own allocator_preferences row).
  const { data: preferences, error: preferencesError } = await supabase
    .from("allocator_preferences")
    .select(ENGINE_PREFERENCE_FIELDS.join(", "))
    .eq("user_id", user.id)
    .maybeSingle();

  // Phase 169.3 CR-01: a failed read is NOT "no mandate". `data` is null on an
  // error AND on a missing row; only `error` tells them apart. Before this, a
  // transient PostgREST / RLS / grant fault told an allocator with a mandate
  // that none was set, withheld their list, and logged nothing. Same breadcrumb
  // shape as the attestation read above, but the page stays up: the mandate is
  // UNKNOWN, so the page makes no claim about it either way.
  if (preferencesError) {
    console.error(
      "[recommendations] allocator_preferences read failed:",
      preferencesError.code,
      preferencesError.message,
    );
  }

  // Phase 169.3 D-03: the mandate WORDING uses the rule /allocations uses. It
  // reads the fields the match engine consumes; the free-text mandate_archetype
  // is never read by it. The select projects both columns deriveMandateIsSet
  // reads (they are in ENGINE_PREFERENCE_FIELDS), so the narrowing cast to its
  // full-row parameter type hides no field it touches.
  const prefsRow = (preferences ?? null) as unknown as Record<string, unknown> | null;
  const mandateState: "set" | "unset" | "unknown" = preferencesError
    ? "unknown"
    : deriveMandateIsSet(prefsRow as unknown as AllocatorOwnPreferences | null)
      ? "set"
      : "unset";
  // Phase 169.3 D-73 (WR-01): the list is withheld only when the engine scored
  // the batch on defaults alone, i.e. NO engine-read preference is saved. An
  // allocator with only a drawdown tolerance keeps the D-03 "No mandate is set
  // yet" wording and still sees the list their tolerance was scored against.
  const withholdList =
    mandateState !== "unknown" && !hasEngineUsedPreference(prefsRow);

  // Fetch batch meta + top-3 candidates via SECURITY DEFINER RPCs
  // (migration 019). Each RPC enforces "caller is the allocator or admin"
  // in SQL, so a non-matching caller gets an empty result set -- the page
  // can't accidentally leak cross-allocator matches via a shared batch id.
  const [batchMetaResult, recsResult] = await Promise.all([
    supabase.rpc("get_allocator_latest_batch_meta", {
      p_allocator_id: user.id,
    }),
    supabase.rpc("get_allocator_recommendations", {
      p_allocator_id: user.id,
    }),
  ]);

  if (batchMetaResult.error) {
    console.error(
      "[recommendations] get_allocator_latest_batch_meta failed:",
      batchMetaResult.error.message,
    );
  }
  if (recsResult.error) {
    console.error(
      "[recommendations] get_allocator_recommendations failed:",
      recsResult.error.message,
    );
  }

  // Phase 169.3 SFH-02: an RPC error is not an empty result. Without this, a
  // failed recommendations read under a good batch said "none matched, try
  // relaxing your filters", and both failing said "your first batch is
  // computing" to an allocator who has had batches for months. With no
  // candidates to show, either error makes the empty state unknowable.
  const rpcFailed = Boolean(batchMetaResult.error || recsResult.error);

  const batch = batchMetaResult.data?.[0]
    ? {
        id: batchMetaResult.data[0].batch_id as string,
        computed_at: batchMetaResult.data[0].computed_at as string,
        candidate_count: batchMetaResult.data[0].candidate_count as number,
      }
    : null;

  // Row shape returned by `get_allocator_recommendations` (migration 019
  // RETURNS TABLE(...)). Hand-maintained because Supabase's generated
  // types aren't wired into this repo yet; any column rename in the
  // migration needs to be reflected here.
  interface RecommendationRow {
    id: string;
    strategy_id: string;
    rank: number;
    score: number;
    reasons: string[] | null;
    strategy_name: string;
    strategy_description: string | null;
    discovery_category_slug: string | null;
    cagr: number | null;
    sharpe: number | null;
    max_drawdown: number | null;
    analytics_computed_at: string | null;
  }

  let recRows = (recsResult.data ?? []) as RecommendationRow[];

  // STALE-01 — the RPC's `LEFT JOIN strategy_analytics` carries NO status
  // predicate and its RETURNS TABLE does not project `computation_status`, so
  // `cagr` / `sharpe` / `max_drawdown` arrive here with no way to tell a
  // finished run's figures from the ones a `failed` run left behind. These are
  // OTHER managers' published strategies, ranked as a fit for this allocator —
  // the numbers are the evidence for a recommendation.
  //
  // WHY THE GATE IS HERE AND NOT IN THE RPC (deliberate, see the fix's report):
  // widening the RETURNS TABLE means DROP + CREATE (Postgres refuses to change
  // a function's return type in place), which on a SECURITY DEFINER function
  // also drops the ACL state that migration 20260409133655 hardened — and
  // `supabase/migrations/**` AUTO-APPLIES to production on merge, so a hotfix
  // branch is the worst place to spend that risk. A `CASE WHEN` inside the
  // function body would preserve the return shape and is the right DURABLE
  // home; it belongs in a migration-reviewed PR, not this one. Meanwhile every
  // gate in this fix reads ONE predicate in ONE language, which is what stops
  // the cohort gate, the cell gate and this one from drifting apart.
  //
  // The read is BOUNDED BY CONSTRUCTION to the ids the RPC itself returned
  // (never an id from params), mirroring the scenario-share sibling-read
  // pattern, and projects two columns. `analytics_read` is table-level
  // (published OR owner), so an allocator can read a published strategy's
  // status on their own client. Fail-CLOSED: a read error leaves the map empty
  // and every card degrades to em-dashes rather than showing unverified
  // figures — the safer direction for a number we cannot vouch for.
  //
  // Phase 169.3 / SC8 — the same read also answers "where does each track
  // record end", through the ONE-DATE alias the discovery list projects
  // (`series_end:returns_series->-1->>date`; see the rationale and the
  // date-ascending precondition on CATEGORY_RANKING_ANALYTICS_COLUMNS in
  // lib/queries.ts). The array itself is never projected. Without it a
  // recommended record whose series ended months ago read as current.
  const computedById = new Map<string, boolean>();
  // Phase 237 FACT-02 (S7): true for a pending or computing row over a stored
  // success. The card keeps its figures and says so; same verdict as the factsheet.
  const updatingById = new Map<string, boolean>();
  /** The two figures that take the place of a CAGR under one year. */
  const shortFiguresById = new Map<string, { cumulative_return: number | null; sortino: number | null }>();
  const seriesEndById = new Map<string, string | null>();
  const coveredThroughById = new Map<string, string | null>();
  // Phase 167.1.2.2.2 / SC-4, D-07 — the same read also answers "when did the
  // cron last fetch this strategy's trades", off the column the daily
  // `/cron-sync` tick writes. It is the cron's own record, so it is NOT gated
  // on `computed` below: a failed analytics run says nothing about whether the
  // venue's records came in (plan 09 preserves it on failed rows for the same
  // reason, D-06/D-10).
  const tradesFetchedAtById = new Map<string, string | null>();
  // Phase 194.1 plan 07 (2026-11-08; census B5, 194 D-04 as superseded by D-15) — each
  // card's CAGR and Sharpe are judged on THAT strategy's total record. The four record
  // scalar aliases ride the same bounded status read (`RECORD_SCALAR_ALIASES` replaces
  // the lone `series_end` alias, which they include), and the asset class comes from one
  // bounded, published-only `strategies` read because the RPC returns none.
  const scalarsById = new Map<string, RecordScalarRow>();
  const assetClassById = new Map<string, string | null>();
  // Fail closed: false when the asset-class read errored, so every card's annualised
  // figures are nulled like an unverified run's (no invented reason).
  let assetClassReadOk = true;
  if (recRows.length > 0) {
    const recIds = recRows.map((r) => r.strategy_id);
    const [
      { data: statusRows, error: statusError },
      { data: classRows, error: classError },
    ] = await Promise.all([
      supabase
        .from("strategy_analytics")
        .select(
          `strategy_id, computation_status, trades_fetched_at, cumulative_return, sortino, computed_at, data_quality_flags, ${RECORD_SCALAR_ALIASES}`,
        )
        .in("strategy_id", recIds),
      withPublishedOnly(
        supabase.from("strategies").select("id, asset_class").in("id", recIds),
      ),
    ]);
    if (statusError) {
      // error-absent ≠ legit-absent (Rule 12): log the breadcrumb so a
      // schema/RLS fault is debuggable. The empty map already fails closed.
      console.error(
        "[recommendations] analytics status read failed:",
        statusError.message,
      );
    }
    // The cast covers one postgrest-js TYPE-LEVEL limitation: its select
    // parser cannot read a negative JSONB index (the same cast, and the same
    // measured server behaviour, as `getStrategiesByCategory`).
    // The flags blob is read server-side for the hold verdict only (Phase 237
    // FACT-02, ruling 2): `analyticsHold` reduces it to booleans and it never
    // reaches RecommendationCard.
    for (const r of (statusRows ?? []) as unknown as Array<
      RecordScalarRow & {
        strategy_id: string;
        computation_status: string | null;
        series_end: string | null;
        trades_fetched_at: string | null;
        cumulative_return: number | null;
        sortino: number | null;
        computed_at: string | null;
        data_quality_flags: unknown;
      }
    >) {
      const hold = analyticsHold(r);
      computedById.set(r.strategy_id, hold.admitted);
      updatingById.set(r.strategy_id, hold.updating);
      shortFiguresById.set(r.strategy_id, r);
      seriesEndById.set(r.strategy_id, r.series_end ?? null);
      // Phase 302: a later day measured without a return row covers the series for the badge.
      const flags = effectiveDataQualityFlags(r).flags;
      const lastStated = readTinyBaseDays(flags?.[TINY_BASE_DAYS_FLAG]).at(-1);
      const covered = coveredSeriesEnd(r.series_end, lastStated);
      if (covered !== r.series_end) coveredThroughById.set(r.strategy_id, covered);
      tradesFetchedAtById.set(r.strategy_id, r.trades_fetched_at ?? null);
      // Phase 252 plan 03 (W5): the options-book reason comes from the EFFECTIVE flags generation
      // (live flags carrying the success marker, else the last-success snapshot bound to this
      // row's computed_at), the same snapshot-aware rule as the list shaper and Compare, so a held
      // re-run is judged on the flags of the numbers it shows. Only the reason string reaches the
      // record; the blob stays server-side. It is not an alias on the select.
      scalarsById.set(r.strategy_id, {
        ...r,
        mtm_gated_reason: flags?.mtm_gated_reason,
      });
    }
    if (classError) {
      assetClassReadOk = false;
      console.error(
        "[recommendations] strategies asset_class read failed:",
        classError.message,
      );
    } else {
      for (const r of (classRows ?? []) as Array<{ id: string; asset_class: string | null }>) {
        assetClassById.set(r.id, r.asset_class ?? null);
      }
      // 311 D-07: the batch is up to a day old and the RPC has no status filter, so a
      // strategy archived since then is still in it, and its factsheet is a 404. This
      // published-only read SUCCEEDED, so an id it did not return is not published:
      // the card is dropped. A failed read (above) proves nothing and drops nobody.
      const unlisted = recIds.filter((id) => !assetClassById.has(id));
      if (unlisted.length > 0) {
        console.warn(
          "[recommendations] dropped candidates that are no longer published:",
          unlisted.join(", "),
        );
        recRows = recRows.filter((r) => assetClassById.has(r.strategy_id));
      }
    }
  }

  const candidates: Array<{
    id: string;
    strategy_id: string;
    rank: number;
    score: number;
    reasons: string[];
    // FACT-02 S7: a re-run is in flight over a stored success; the figures are the last success's.
    analytics_updating: boolean;
    strategy: {
      id: string;
      name: string;
      description: string | null;
      category_slug: string | null;
      cagr: number | null;
      cumulative_return: number | null;
      sortino: number | null;
      sharpe: number | null;
      max_drawdown: number | null;
      computed_at: string | null;
      series_end: string | null;
      covered_through: string | null;
      trades_fetched_at: string | null;
      // B5: the per-card record verdict. `"null"` for an unverified run or an unknown
      // asset class, so those keep today's plain dash.
      figure_state: FigureState;
      record: FigureRecord;
    };
  }> = recRows.map((row, index) => {
    const computed = computedById.get(row.strategy_id) === true;
    // `.has`, never a `?? "crypto"` / `?? "traditional"` fallback (see above).
    const classKnown = assetClassReadOk && assetClassById.has(row.strategy_id);
    const record = recordFromScalars(
      scalarsById.get(row.strategy_id),
      assetClassById.get(row.strategy_id),
    );
    const figureState: FigureState =
      computed && classKnown ? gateAnnualized(record) : "null";
    return {
      id: row.id,
      strategy_id: row.strategy_id,
      // The place in THIS list, so a dropped candidate leaves no gap. The RPC orders by rank.
      rank: index + 1,
      score: row.score,
      reasons: row.reasons ?? [],
      analytics_updating: updatingById.get(row.strategy_id) ?? false,
      strategy: {
        id: row.strategy_id,
        name: row.strategy_name,
        description: row.strategy_description ?? null,
        category_slug: row.discovery_category_slug ?? null,
        // Nulled, not hidden: `Metric` already renders the shared formatters'
        // em-dash. The card keeps its rank, name, category and reasons — the
        // match SCORE is computed by the batch engine and is not a claim about
        // a current analytics run, so the recommendation itself stands.
        // CAGR and Sharpe also need a known asset class and a record that clears
        // the minimum (B5 / D-15); Max DD is never gated by the record's length (Phase 252: only by
        // the options-book marker).
        cagr: computed && classKnown ? gatedValue(row.cagr, figureState) : null,
        // Total return is not annualized, so like Max DD only the options-book marker withholds it.
        cumulative_return:
          computed && !record.withheldBy ? (shortFiguresById.get(row.strategy_id)?.cumulative_return ?? null) : null,
        sortino:
          computed && classKnown ? gatedValue(shortFiguresById.get(row.strategy_id)?.sortino, figureState) : null,
        sharpe: computed && classKnown ? gatedValue(row.sharpe, figureState) : null,
        // Phase 252: Max DD is a cash-wallet figure on an options book, withheld like CAGR and Sharpe.
        max_drawdown: computed && !record.withheldBy ? row.max_drawdown : null,
        computed_at: computed ? (row.analytics_computed_at ?? null) : null,
        // Gated like the figures: an unverified run makes no age claim either.
        series_end: computed ? (seriesEndById.get(row.strategy_id) ?? null) : null,
        covered_through: computed ? (coveredThroughById.get(row.strategy_id) ?? null) : null,
        // NOT gated on `computed` — see `tradesFetchedAtById` above.
        trades_fetched_at: tradesFetchedAtById.get(row.strategy_id) ?? null,
        figure_state: figureState,
        record,
      },
    };
  });

  return (
    <>
      <PageHeader
        title="Recommendations"
        description={
          mandateState === "set"
            ? "The closest matches to your mandate, up to 3. Updated daily."
            : mandateState === "unset"
              ? "Strategies from the daily match engine. Set your mandate to see yours."
              : "Strategies from the daily match engine."
        }
        breadcrumb={[{ label: "My allocation", href: "/allocations" }, { label: "Recommendations" }]}
        meta={
          batch?.computed_at ? (
            <FreshnessBadge
              computedAt={batch.computed_at}
              label="Batch"
              variant="pill"
              showDate
            />
          ) : undefined
        }
      />

      {/* Phase 169.3 / SC8 — ONE branch decides both the header copy above
          and what renders here. The engine scores an allocator with no
          mandate on its default preferences, so a batch can exist without a
          mandate; rendering it beside "Set your mandate" under a header that
          says the list fits the mandate made two contradicting statements.
          Without a mandate the list is WITHHELD, not relabelled: the card
          copy (engine reasons, the fallback reason) speaks in mandate terms
          too, and the call to action already says a mandate is what shows
          recommendations.
          CR-01: an UNKNOWN mandate (the read failed) is neither branch. It
          shows a neutral notice and then whatever the batch holds; it never
          withholds the list or says no mandate is set.
          D-73 (founder, 2026-09-30): the withhold reads a WIDER rule than the
          header. It fires only when no engine-read preference is saved, so an
          allocator whose saved mandate lives outside max_weight / strategy
          types sees the list under the D-01 "Set your mandate to see yours" header. */}
      {mandateState === "unknown" && <MandateUnknownNotice />}
      {withholdList ? (
        <NoMandateState />
      ) : candidates.length > 0 ? (
        <ol className="space-y-4">
          {candidates.map((c) => (
            <li key={c.id}>
              <RecommendationCard candidate={c} />
            </li>
          ))}
        </ol>
      ) : (recsResult.data ?? []).length > 0 ? (
        <AllUnlistedState />
      ) : rpcFailed ? (
        <RecommendationsLoadErrorState />
      ) : !batch ? (
        <NoBatchState mandateSet={mandateState === "set"} />
      ) : (
        <NoCandidatesState />
      )}
    </>
  );
}

function NoMandateState() {
  return (
    <Card className="p-8 text-center">
      <h2 className="text-lg font-semibold text-text-primary">
        Set your mandate to see recommendations
      </h2>
      <p className="mt-2 text-sm text-text-secondary max-w-md mx-auto">
        Tell us your strategy type, ticket size, and exchanges. The match
        engine uses this to compute personalized recommendations every day at
        01:00 UTC.
      </p>
      <Link
        href="/preferences"
        className="mt-6 inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover transition-colors"
      >
        Set your mandate →
      </Link>
    </Card>
  );
}

function MandateUnknownNotice() {
  return (
    <Card className="mb-4 text-center" role="status">
      <h2 className="text-lg font-semibold text-text-primary">
        We couldn&apos;t load your mandate
      </h2>
      <p className="mt-2 text-sm text-text-secondary max-w-md mx-auto">
        Refresh the page to try again. Any recommendations below are from your
        latest batch.
      </p>
    </Card>
  );
}

function RecommendationsLoadErrorState() {
  return (
    <Card className="p-8 text-center" role="status">
      <h2 className="text-lg font-semibold text-text-primary">
        Recommendations could not be loaded
      </h2>
      <p className="mt-2 text-sm text-text-secondary max-w-md mx-auto">
        Refresh the page to try again.
      </p>
    </Card>
  );
}

// Review round 2 WR-01 / R2-SFH-01: D-73 and CR-01 let an unset or unknown
// mandate reach this card, so it states the mandate only when it is `set`.
function NoBatchState({ mandateSet }: { mandateSet: boolean }) {
  return (
    <Card className="p-8 text-center">
      <h2 className="text-lg font-semibold text-text-primary">
        Your first batch is computing
      </h2>
      <p className="mt-2 text-sm text-text-secondary max-w-md mx-auto">
        {mandateSet ? (
          <>
            Your <Term k="mandate">mandate</Term> is set.{" "}
          </>
        ) : null}
        The match engine
        recomputes recommendations once a day — your first batch will appear
        here after the next run.
      </p>
    </Card>
  );
}

function NoCandidatesState() {
  return (
    <Card className="p-8 text-center">
      <h2 className="text-lg font-semibold text-text-primary">
        No candidates match today
      </h2>
      <p className="mt-2 text-sm text-text-secondary max-w-md mx-auto">
        We computed a batch but none of the current strategies matched your
        mandate. Try relaxing{" "}
        <Link href="/preferences" className="underline hover:text-text-primary">
          your mandate
        </Link>{" "}
        — the match engine will pick up the change on the next daily run.
      </p>
    </Card>
  );
}

// 311 D-07: the batch DID match strategies, and none of them is published any more.
// "None matched your mandate, try relaxing it" would be false advice.
function AllUnlistedState() {
  return (
    <Card className="p-8 text-center">
      <h2 className="text-lg font-semibold text-text-primary">
        No current recommendations
      </h2>
      <p className="mt-2 text-sm text-text-secondary max-w-md mx-auto">
        The strategies in your latest batch are no longer listed. The match
        engine recomputes recommendations once a day.
      </p>
    </Card>
  );
}

/**
 * 311 D-06: what a card says when the engine wrote no reason. The wording follows the
 * 0..100 score, cut at the one threshold this repo already applies to it. Neither arm says
 * the strategy FITS: a long record alone can lift a score over the cut, so only the place
 * in the list is claimed.
 */
function fallbackReason(score: number): string {
  return score >= FLAG_COMPOSITE_THRESHOLD
    ? "Among the closest matches for you."
    : "Among the closest matches available, but a weak fit.";
}

function RecommendationCard({
  candidate,
}: {
  candidate: {
    rank: number;
    score: number;
    reasons: string[];
    analytics_updating: boolean;
    strategy: {
      id: string;
      name: string;
      description: string | null;
      category_slug: string | null;
      cagr: number | null;
      cumulative_return: number | null;
      sortino: number | null;
      sharpe: number | null;
      max_drawdown: number | null;
      computed_at: string | null;
      series_end: string | null;
      covered_through: string | null;
      trades_fetched_at: string | null;
      figure_state: FigureState;
      record: FigureRecord;
    };
  };
}) {
  const { rank, score, reasons, strategy, analytics_updating } = candidate;
  const primaryReason = reasons[0] ?? fallbackReason(score);
  const categoryName = strategy.category_slug
    ? (DISCOVERY_CATEGORIES.find((c) => c.slug === strategy.category_slug)?.name ??
      strategy.category_slug)
    : null;

  const viewHref = buildFactsheetHref(strategy.id, { key: "recommendations" });

  return (
    <Card>
      {/* 311 D-13: under `sm` the button is its own row below the text, never over it. */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0 sm:flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-xs font-medium text-text-muted">
              #{rank}
            </span>
            <h3 className="text-lg font-semibold text-text-primary">
              {strategy.name}
            </h3>
            {categoryName && (
              <span className="text-fixed-10 uppercase tracking-wider text-text-muted">
                {categoryName}
              </span>
            )}
            <SyncBadge
              computedAt={strategy.computed_at}
              seriesEnd={strategy.series_end}
              coveredThrough={strategy.covered_through}
              // SC-4, D-07 — the cron's record. F3 — the venue is NULL: this
              // read joins no `api_keys` (another manager's keys are hidden by
              // RLS) and `supported_exchanges` is never the source. A recorded
              // fetch time still reads current or stale; only never-fetched
              // becomes "no claim", the cautious direction.
              tradesFetchedAt={strategy.trades_fetched_at}
              tradeFetchVenue={null}
            />
          </div>
          <p className="mt-2 text-sm text-text-secondary leading-relaxed">
            {primaryReason}
          </p>
          {strategy.description && (
            <p className="mt-2 text-xs text-text-muted line-clamp-2">
              {strategy.description}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            {isUnderOneYear(strategy.record) ? (
              <>
                <Metric
                  label="Total return"
                  value={formatPercent(strategy.cumulative_return)}
                  negative={signTone(strategy.cumulative_return, 2, 100) === "negative"}
                />
                <Metric
                  label={<Term k="sortino">Sortino</Term>}
                  value={annualizedCell(formatNumber(strategy.sortino), strategy.figure_state, strategy.record)}
                />
              </>
            ) : (
              <Metric
                label={<Term k="cagr">CAGR</Term>}
                value={annualizedCell(
                  formatPercent(strategy.cagr),
                  strategy.figure_state,
                  strategy.record,
                )}
                negative={signTone(strategy.cagr, 2, 100) === "negative"}
              />
            )}
            <Metric
              label={<Term k="sharpe">Sharpe</Term>}
              value={annualizedCell(
                formatNumber(strategy.sharpe),
                strategy.figure_state,
                strategy.record,
              )}
            />
            <Metric
              label={<Term k="max_drawdown">Max DD</Term>}
              value={formatPercent(strategy.max_drawdown)}
            />
          </div>
          {analytics_updating && (
            <p
              className="mt-2 text-xs text-text-muted"
              data-testid="recommendation-analytics-updating"
            >
              {ANALYTICS_UPDATING_LINE}
            </p>
          )}
        </div>
        <div className="shrink-0">
          <Link
            href={viewHref}
            className="inline-flex items-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover transition-colors"
          >
            View strategy →
          </Link>
        </div>
      </div>
    </Card>
  );
}

function Metric({
  label,
  value,
  negative,
}: {
  label: ReactNode;
  value: ReactNode;
  negative?: boolean;
}) {
  return (
    <div data-metric className="flex items-baseline gap-1.5">
      <span className="text-fixed-10 uppercase tracking-wider text-text-muted">
        {label}
      </span>
      <span
        className={`font-metric font-medium ${
          negative ? "text-negative" : "text-text-primary"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
