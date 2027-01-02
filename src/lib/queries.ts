import { cache } from "react";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { castRow } from "@/lib/supabase/cast";
import { loadManagerIdentity as loadManagerIdentityRaw } from "./manager-identity";
import { extractAnalytics, EMPTY_ANALYTICS, seriesEndOf, isUuid } from "./utils";
import {
  annualizationPeriods,
  assetClassForExchange,
  blendPeriodsPerYear,
  deriveEmptySeriesState,
  isRankableAnalyticsRow,
  isRecomputeOverStoredResult,
  PERCENTILE_GATE_COLUMN,
  type SeriesState,
} from "./closed-sets";
import {
  effectiveDataQualityFlags,
  hasStoredAnalyticsResult,
  usesLastSuccessSnapshot,
} from "./stored-analytics-result";
import { figureRecord, isReadableDay, type FigureRecord } from "@/lib/figure-gate";
import {
  isOptionsCashWalletReason,
  OPTIONS_CASH_WALLET_CAUSE,
} from "@/lib/factsheet/headline-basis";
import {
  equityHistoryReadiness,
  failingToSync,
  identityStillPending,
  isPerKeyDailiesEligibleKey,
  type EquityHistoryKey,
  type EquityHistoryRebuildReason,
  type MissingSeriesReason,
} from "@/lib/equity-history-readiness";
// Phase 289 (WR-03): these moved to a client-safe module; re-exported so every
// existing `from "@/lib/queries"` import keeps working.
export {
  equityHistoryReadiness,
  isPerKeyDailiesEligibleKey,
  type EquityHistoryKey,
  type EquityHistoryRebuildReason,
  type MissingSeriesReason,
} from "@/lib/equity-history-readiness";
import {
  curveMethodFromFlags,
  curveRecordStart,
  resolveDailyReturnSeries,
} from "@/lib/factsheet/resolve-series";
// Phase 169.4 plan 02 (D-69, D-77): the ONE BTC read, from its server-safe home.
// Never from `@/lib/factsheet/fetch-and-build-payload`: that module pulls
// `server-only` (composite-read-path.ts) into every test importing this file.
import { readFactsheetBenchmark } from "@/lib/factsheet/benchmark-read";
import { readBtcCloses } from "@/lib/factsheet/benchmark-source";
import {
  convertNativeReturnsToUsd,
  isNativeLegUnpriced,
} from "@/lib/factsheet/native-to-usd";
import { formatCloseDay, parseReturnsUnit } from "@/lib/factsheet/returns-unit";
import { readPriceInput, type PriceInput } from "@/lib/native-price-inputs";
import { readPriceBasis, type PriceBasis } from "@/lib/price-basis";
import { parseUnitSwitch } from "@/lib/factsheet/unit-segments";
import type { BenchmarkPricesOpt } from "@/lib/factsheet/types";
import {
  API_KEY_USER_COLUMNS,
  STRATEGY_PUBLIC_COLUMNS,
  type ApiKeyUserColumn,
} from "./constants";
import {
  buildDateMapCache,
  computeScenario,
  type DailyPoint,
  type ScenarioState,
  type StrategyForBuilder,
} from "@/lib/scenario";
import { deriveSnapshotDrawdowns } from "@/app/(dashboard)/allocations/lib/drawdown";
// Review round 3 E2 — the SHARED MTD reducer, called server-side so the full
// return series never reaches the client. Same import direction as the line
// above; the adapter's own `@/lib/queries` import is type-only, so no cycle.
import { computeMtd } from "@/app/(dashboard)/allocations/lib/strategies-row-adapter";
import type { FlaggedHolding } from "@/app/(dashboard)/allocations/lib/holding-outcome-adapter";
import {
  keyDataGaps as computeKeyDataGaps,
  sharedAccountFailingGroups as computeSharedAccountFailingGroups,
  previousUtcDay,
  type KeyDataGap,
  type KeyDataGapsInput,
} from "@/app/(dashboard)/allocations/lib/key-data-gaps";
import type {
  OwnerStrategy,
  PublicStrategy,
  StrategyAnalytics,
  PortfolioWithCount,
  Portfolio,
  PortfolioAnalytics,
  PortfolioAlert,
  AllocationEvent,
  DisclosureTier,
  ManagerIdentity,
  ApiKey,
} from "./types";
import { SUPPORTED_EXCHANGES, type SupportedExchange } from "./utils";
import { holdingScopeKey } from "./keys";
import { capitalByKeyId, holdingEquityContribution } from "@/lib/holding-equity";
import { oneKeyPerAccountDay } from "./holdings-account-day";
import {
  fetchLatestHoldingsPerKey,
  latestHoldingsPerKey,
  strictAccountOf,
} from "./latest-holdings-per-key";
import { getOwnPreferences, type AllocatorOwnPreferences } from "./preferences";
import { displayStrategyName } from "@/lib/strategy-display";
import { asTrustTier } from "@/lib/design-tokens/trust-tier";
import { captureToSentry } from "@/lib/sentry-capture";
import {
  KEY_OMISSIONS_FIELD,
  KEY_OMISSION_REASONS,
  NO_CAPITAL_EXITED_FIELD,
  NO_CAPITAL_EXIT_REASONS,
  readKeyTerminals,
  type KeyOmission,
  type KeyOmissionReason,
  type KeyTerminal,
  type NoCapitalExitReason,
  type NoCapitalExitedKey,
} from "@/lib/aum-breakdown";
import { bookAssetClass, bookWeekendMarket } from "@/lib/book-asset-class";
import { parseWeekendMarket, type WeekendMarket } from "@/lib/weekend-market";
import {
  readKeyContributions,
  readReturnLegs,
  type KeyContribution,
} from "@/lib/book-performance";
import {
  compositeFeedFromRow,
  errorCodeTag,
  sortFeeds,
  type KeyFeed,
} from "@/lib/key-feeds";
import { deriveSyncFreshness } from "@/lib/sync-freshness/types";
import { safeFraction } from "./units";
import { drainById } from "./drain-by-id";
import { isDiscoveryVisible, withPublishedOnly } from "./visibility";
import { readAllPages, type PageResponse } from "./read-all-pages";
import {
  accountLoginIdentity,
  departedHistoryInclusion,
  departedHistoryKeysOf,
  isDepartedKey,
  type DepartedHistoryKey,
} from "./departed-history";
import { MARKS_SINCE_FLAG, MARKS_TRAILING_SINCE_FLAG, parseMarksStart } from "./nav-marks-start";
import { OPTIONS_ACTIVITY_FLAG, OPTIONS_CASH_BASIS_FLAG, isOptionsCashBasis } from "./options-cash-basis-flag";
import { TINY_BASE_DAYS_FLAG, readTinyBaseDays } from "@/lib/tiny-base-flag";
import { coveredSeriesEnd } from "@/lib/freshness";
import { analyticsHold } from "@/lib/analytics-hold";
import { holdCapture } from "@/lib/hold-capture";
import {
  buildRecomputeNotes,
  readRecomputeState,
  type RecomputeNoteLine,
} from "@/lib/recompute-state";
import {
  PERCENTILE_METRICS,
  scoreAgainstPopulation,
  withholdShortRecordRanks,
  type CommaSpaceJoined,
  type PercentileMap,
} from "./percentile-core";
import {
  OWN_CAPITAL,
  type CapitalOwnership,
} from "./capital-ownership";

/**
 * Load + redact the manager identity for a strategy.
 *
 * Why this wrapper exists
 *   The disclosure tier system has TWO security gates:
 *
 *     1. The bio/years_trading/aum_range columns on `profiles` had column-level
 *        SELECT REVOKE'd from anon + authenticated in migration 012, so a
 *        client with a session token cannot read them at all, on any row.
 *        Since Phase 305 the row policy `profiles_read_own_or_intro_requester`
 *        also shows a signed-in user no manager's row.
 *
 *     2. This server-side predicate: only fetch + return manager identity for
 *        `disclosure_tier='institutional'` strategies. Exploratory strategies
 *        get `null` and the profile is never queried.
 *
 *   The raw SELECT lives in `src/lib/manager-identity.ts` — this wrapper adds
 *   the tier gate + admin-client plumbing. Keeping them in separate files
 *   means the low-level fetch can be reused by the email routes without
 *   duplicating the bio/years_trading/aum_range column list.
 */
async function loadManagerIdentity(
  strategy: { user_id?: string | null },
  disclosureTier: DisclosureTier,
): Promise<ManagerIdentity | null> {
  if (!strategy.user_id || disclosureTier !== "institutional") {
    return null;
  }
  const admin = createAdminClient();
  return loadManagerIdentityRaw(admin, strategy.user_id);
}

function readDisclosureTier(strategy: unknown): DisclosureTier {
  return (
    (strategy as { disclosure_tier?: DisclosureTier }).disclosure_tier ??
    "exploratory"
  );
}

type StrategyWithAnalytics = OwnerStrategy & { analytics: StrategyAnalytics };

/**
 * Phase 149 (149-02) — a row for a RANKED strategy list, carrying the
 * absent-analytics signal alongside the crash-free `analytics` fallback.
 * `analyticsPresent === false` means NO `strategy_analytics` row exists, which
 * is NOT the same as a row whose computation is pending. See `shapeRankingRows`
 * for why conflating them ships a permanent "Syncing" chip.
 *
 * Public consumers that only read `Strategy & { analytics }` ignore the extra
 * field (structural typing — zero behaviour change for discovery/browse).
 */
export type RankedStrategyRow = StrategyWithAnalytics & {
  analyticsPresent: boolean;
  /**
   * Phase 170.6.1 / DISCOVERYPHONE (SC-2, D-04) — the exchange(s) this
   * strategy's TRADES come from: its API key's venue, distinct and lowercase,
   * read through the published-only `get_published_trade_venues` function.
   * Set ONLY by `getStrategiesByCategory` (D-06: `getMyStrategies` attaches
   * none) and ONLY on a row that has a key: a CSV or demo strategy carries no
   * field at all, so its listed exchange stays the label (D-05). It feeds the
   * badge's LABEL and TOOLTIP only, never its state (D-07). Display ordering
   * is the badge's, by label.
   */
  tradeVenues?: readonly string[];
  /**
   * Phase 170.6.1 / D-05 (review WR-01, SFH-1, SFH-2) — true when the venue
   * read FAILED or came back malformed, so `tradeVenues` is absent because the
   * venue is UNKNOWN, not because the strategy has no key. The badge then
   * renders a muted "Venue unavailable" placeholder in the label slot (D-10),
   * never a venue name: falling back to the listed exchange would put the very
   * wrong label SC-2 removes back on the row as a confident claim.
   * Absent on a row whose venues were read (including read-and-empty, the
   * CSV/demo no-key case, which keeps its listed exchange). Set ONLY by
   * `getStrategiesByCategory`; display only, never a badge state (D-07).
   */
  tradeVenuesUnavailable?: true;
};

/**
 * The public category row: `RankedStrategyRow` without the key. Returned by
 * `getStrategiesByCategory` (anon holds no SELECT on `api_key_id`); the owner
 * reader `getMyStrategies` keeps `RankedStrategyRow` with the key required
 * (Phase 244 DBACC-04).
 *
 * Phase 285.1 D-04: `aum` is OPTIONAL here. `getStrategiesByCategory` never carries it,
 * because no caller of that reader names `aum` (anon holds no SELECT on it after the 285.1
 * revoke). Phase 297 (2026-12-20): a page that may show it merges it from the gated read
 * (`mergeListAum` in `src/lib/dollar-figures.ts`), so the row carries `aum` only when a
 * page merged it.
 */
export type PublicRankedStrategyRow = Omit<RankedStrategyRow, "api_key_id" | "aum"> & {
  aum?: number | null;
};

// Phase 149 (149-02): PERCENTILE_METRICS / LOWER_IS_BETTER / PercentileMap and
// the scoring formula itself now live in ./percentile-core — the ONE core both
// `getPercentiles` and `getOwnRowPercentiles` delegate to (FOUNDER RULING
// 2026-08-05). Re-exported here so existing importers (StrategyTable, the
// discovery/browse pages, the tearsheet, the peer-rank route) are unchanged.
export type { PercentileMap } from "./percentile-core";

/**
 * The analytics columns BOTH percentile callers project. Hoisted to a module
 * const so the two projections cannot drift.
 *
 * ⚠️ BYTE-FROZEN (Phase 159 D-03 / RANK-01). This list is the KPI set and
 * nothing else. Since Phase 166 (D-12) it is DERIVED from `PERCENTILE_METRICS`
 * (percentile-core.ts), the one KPI array — the csv-finalize route's
 * clock-safety guard derives its column list from the same array, so the two
 * cannot diverge. The bytes are enforced by the hand-written pin in
 * `queries.percentile-columns.test.ts`, not by this comment: a reorder, rename
 * or separator change in `PERCENTILE_METRICS` turns that pin RED.
 *
 * The RANK-01 gate column is a SEPARATE constant (`PERCENTILE_GATE_COLUMN`,
 * closed-sets.ts) that each projection site composes ALONGSIDE this one, never
 * appended to it — the KPI array must stay KPIs only, because the percentile
 * scorer ranks every member of it.
 */
// The cast narrows `join`'s plain `string` to the literal postgrest-js needs to
// type the rows; `CommaSpaceJoined` derives that literal from the same tuple.
const PERCENTILE_ANALYTICS_COLUMNS = PERCENTILE_METRICS.join(", ") as CommaSpaceJoined<
  typeof PERCENTILE_METRICS
>;

/**
 * Phase 194 plan 18 (D-11 as superseded by D-15, 2026-11-07) - the four scalar aliases
 * that let the percentile scorer judge each row's TOTAL record the way every other
 * surface does (`figureRecord` / `gateAnnualized`, figure-gate.ts). Same alias forms as
 * `RECORD_SPAN_SELECT` (record-span-read.ts) and `CATEGORY_RANKING_ANALYTICS_COLUMNS`:
 * the first and last return date, the chain-broken headline start, and the stored count
 * of return observations. Scalars only; `returns_series`, `data_quality_flags` and
 * `metrics_json` are never projected whole (T-194-35).
 *
 * Like `PERCENTILE_GATE_COLUMN`, a SEPARATE constant each projection site composes
 * ALONGSIDE the byte-frozen KPI list, never appended to it or to `PERCENTILE_METRICS`:
 * the scorer ranks every member of that array, and a date is not a KPI.
 */
//
// Typed `string` on purpose, NOT a literal: postgrest-js parses a select string at the type
// level and its parser cannot read the `->-1` index of the `series_end` alias, so a literal
// here types every row as a `ParserError`. `CATEGORY_RANKING_ANALYTICS_COLUMNS` is composed
// the same way for the same reason; the callers cast the rows they read.
const PERCENTILE_SPAN_COLUMNS: string =
  "series_start:returns_series->0->>date, series_end:returns_series->-1->>date, headline_since:data_quality_flags->>headline_since, record_observations:metrics_json->record_observations";

/**
 * Phase 252 plan 04 (revision round 1, W5) - the six generation alias inputs `effectiveListFlag`
 * reads on an alias row, so the percentile reads judge the options-book reason with the SAME
 * snapshot-aware rule as the list shaper (`shapeRowAnalytics`) and Compare: `computed_at` and the
 * success marker (`cumulative_method`) with its last-success twin and the snapshot's
 * `computed_at` decide WHICH flags generation the stored figures belong to, and the reason pair
 * is the value read from it. Spelled exactly as `CATEGORY_RANKING_ANALYTICS_COLUMNS` spells them.
 * Closed-vocabulary and instant scalars only; the flags blob and the snapshot object are never
 * projected (T-194-35).
 *
 * Like `PERCENTILE_GATE_COLUMN` it rides BESIDE the byte-frozen KPI list and is never appended to
 * `PERCENTILE_METRICS` (the scorer ranks every member of that array), and it is a SEPARATE const
 * from `PERCENTILE_SPAN_COLUMNS`, which is pinned equal to `RECORD_SCALAR_ALIASES` and
 * `RECORD_SPAN_SELECT` and so must not change. `isRankableAnalyticsRow` reads `computation_status`
 * only, so these extra aliases change no row's rankability. Typed `string` for the reason
 * `PERCENTILE_SPAN_COLUMNS` is.
 */
const PERCENTILE_WITHHOLD_COLUMNS: string =
  "computed_at, cumulative_method:data_quality_flags->>cumulative_method, last_success_cumulative_method:data_quality_flags->last_success_snapshot->flags->>cumulative_method, last_success_computed_at:data_quality_flags->last_success_snapshot->>computed_at, mtm_gated_reason:data_quality_flags->>mtm_gated_reason, last_success_mtm_gated_reason:data_quality_flags->last_success_snapshot->flags->>mtm_gated_reason";

/**
 * 194.2 D-01 (194-PERCENTILE-SENTRY-DEDUP): one Sentry report per unreadable record, not one per
 * read. `percentileRecord` runs for every row of every percentile read, so one bad record would
 * otherwise report on every page view. Keyed `op|strategyId|seriesStart|seriesEnd|headlineSince`.
 *
 * A report whose send throws is not recorded as sent (194.2 WR-03), so the next read retries it.
 *
 * Honest limit: once per record per server PROCESS (serverless: per warm instance), and a record
 * that is repaired and then broken again reports again only after the Set is cleared. The Set is
 * bounded at 1000 keys; on overflow it is cleared (a re-report is cheaper than unbounded memory).
 */
const REPORTED_UNREADABLE_CAP = 1000;
const reportedUnreadable = new Set<string>();
function reportUnreadableOnce(key: string, send: () => void): void {
  if (reportedUnreadable.has(key)) return;
  if (reportedUnreadable.size >= REPORTED_UNREADABLE_CAP) reportedUnreadable.clear();
  // 194.2 WR-03: the key is added only once `send()` has returned, so a send that throws does not
  // mute this record's report for the rest of the process.
  send();
  reportedUnreadable.add(key);
}

/**
 * 194 D-15: the TOTAL record of one percentile row, from the four span aliases (or the
 * owner list's shaped copies of them) and the strategy's `asset_class`
 * (`annualizationPeriods`: crypto 365, everything else 252). An ABSENT date (null or `""`) or a
 * count that is not finite is null, which the gate reads as "cannot be determined" and which
 * therefore keeps the row's ranks. A PRESENT non-string date is kept as text (194.2 WR-02), so it
 * is unreadable and withheld, as in SQL.
 */
function percentileRecord(
  assetClass: string | null | undefined,
  a: {
    series_start?: unknown;
    series_end?: unknown;
    headline_since?: unknown;
    record_observations?: unknown;
  },
  strategyId: string,
): FigureRecord {
  // 194.2 WR-02: a PRESENT non-string date (number, object, boolean) is kept as text, so it reads
  // unreadable exactly as the SQL arm's `->>` text does, instead of being nulled to "absent" (shown).
  const day = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
  const record = figureRecord({
    seriesStart: day(a.series_start),
    seriesEnd: day(a.series_end),
    headlineSince: day(a.headline_since),
    observations: typeof a.record_observations === "number" ? a.record_observations : null,
    periodsPerYear: annualizationPeriods(assetClass),
  });
  // 194 R5 SFH-M3: an unreadable record leaves the annualised peer sets silently; report it
  // here, at the producer (never from a render-time gate), with the three dates that decide it.
  if (record.unreadable) {
    const seriesStart = day(a.series_start);
    const seriesEnd = day(a.series_end);
    const headlineSince = day(a.headline_since);
    reportUnreadableOnce(`percentileRecord|${strategyId}|${seriesStart}|${seriesEnd}|${headlineSince}`, () =>
      captureToSentry(new Error("percentile record unreadable: a series date is not a date"), {
        tags: { op: "percentileRecord", reason: "figure-record-unreadable" },
        level: "error",
        extra: { strategyId, seriesStart, seriesEnd, headlineSince },
      }),
    );
  }
  return record;
}

/**
 * The KPI record the scorer sees: the seven `PERCENTILE_METRICS` and nothing else, so the
 * span aliases never enter a scored record.
 */
function kpiRecord(a: Record<string, unknown>): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const metric of PERCENTILE_METRICS) {
    const v = a[metric];
    out[metric] = typeof v === "number" ? v : null;
  }
  return out;
}

/**
 * The percentile select both callers send. Returns a plain `string` so postgrest-js does not
 * parse it at the type level (see `PERCENTILE_SPAN_COLUMNS`); `embedPrefix` is the optional
 * category embed that sits between `asset_class` and the analytics embed. One composition,
 * so the two callers and the three projections cannot disagree (pinned byte-for-byte by
 * `queries.percentile-columns.test.ts`).
 */
function percentileSelect(embedPrefix = ""): string {
  return `id, asset_class, ${embedPrefix}strategy_analytics (${PERCENTILE_ANALYTICS_COLUMNS}, ${PERCENTILE_GATE_COLUMN}, ${PERCENTILE_SPAN_COLUMNS}, ${PERCENTILE_WITHHOLD_COLUMNS})`;
}

/** One row of either percentile read: the strategy's id and class and its analytics embed. */
type PercentileSourceRow = {
  id: string;
  asset_class?: string | null;
  strategy_analytics: unknown;
};

/**
 * A failed page of a paged read (percentiles, browse categories, allocation events), shaped for
 * the log and Sentry: the helper's message names the page that failed, and `code` is the
 * PostgREST error code when the failure came from the server.
 */
function pagedReadError(error: { message: string; cause?: unknown }): Error & { code?: string } {
  const cause = error.cause;
  const code =
    typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
      ? cause.code
      : undefined;
  return Object.assign(new Error(error.message), code === undefined ? {} : { code });
}

/**
 * Compute percentile ranks for each published strategy across key metrics.
 * Returns null when fewer than 5 published strategies exist (not enough data).
 *
 * If categorySlug is provided, computes within that category only.
 * The scoring formula lives in `./percentile-core` (see that file's header for
 * the count-based rank, the lower-is-better inversion and the max_drawdown
 * magnitude normalisation). Passing `rows` as BOTH subjects and population is
 * what preserves this function's pre-extraction behaviour byte-for-byte: every
 * subject is already a population row, so the core's identity dedupe leaves
 * each denominator exactly as it was.
 */
export async function getPercentiles(categorySlug?: string): Promise<PercentileMap | null> {
  const supabase = await createClient();

  // RANK-01: the gate column rides ALONGSIDE the byte-frozen KPI list, never
  // appended to it. Both select branches below interpolate this one composition,
  // so the categorized and uncategorized projections cannot disagree. 194 plan 18:
  // the four record aliases ride in the same place for the same reason, and the
  // strategy's own `asset_class` (anon-readable, STRATEGY_PUBLIC_COLUMNS) is selected
  // beside `id` to pick the record's annualisation convention.
  // Phase 277: every published strategy, past PostgREST's 1000-row cap. The percentile
  // population is the WHOLE set (a rank over the first 1000 is a different, wrong number), so
  // the read pages by `id`. Each page rebuilds the same two-branch chain from `.from(...)`
  // (postgrest-js builders mutate in place) with its `select` and `withPublishedOnly` unchanged.
  const read = await readAllPages<PercentileSourceRow>({
    label: "queries.getPercentiles",
    keyOf: (s) => s.id,
    fetchPage: (after, pageSize) => {
      let query = categorySlug
        ? withPublishedOnly(
            supabase
              .from("strategies")
              .select(percentileSelect("discovery_categories!inner(slug), "))
              .eq("discovery_categories.slug", categorySlug),
          )
        : withPublishedOnly(supabase.from("strategies").select(percentileSelect()));
      if (after !== null) query = query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(pageSize) as unknown as PageResponse<PercentileSourceRow>;
    },
  });
  // NEW-C03-05: split error vs genuinely-empty so a transient DB/RLS outage
  // is logged rather than silently appearing as "market too small to rank".
  // captureToSentry ensures ops alerting fires (console.error alone is only
  // visible in a Vercel log-tail session; Sentry creates an actionable event).
  // A failed PAGE takes this same path: a partial population is never ranked.
  if (read.error) {
    const error = pagedReadError(read.error);
    console.error("[queries.getPercentiles] supabase error:", error.message);
    captureToSentry(error, { tags: { op: "getPercentiles" }, level: "error" });
    return null;
  }
  const strategies = read.data;
  if (strategies.length < 5) return null;

  // Extract analytics for each strategy
  const rows: { id: string; analytics: Record<string, number | null> }[] = [];
  for (const s of strategies) {
    const a = extractAnalytics(s.strategy_analytics);
    if (!a) continue;
    // RANK-01: a non-computed row (failed/pending/computing) neither RECEIVES a
    // published percentile nor JOINS the population others are scored against.
    // Dropping it here — before `rows` — is what makes the floor below count the
    // honest denominator, mirroring the RPC's gated min-N cohort.
    if (!isRankableAnalyticsRow(a)) continue;
    // Phase 252 (CONTEXT Decided at planning): an options book is measured on the cash wallet, so it
    // neither RECEIVES a percentile nor adds a value to anyone's population. Skipped whole, because
    // `withholdShortRecordRanks` below nulls the five annualised metrics only and max drawdown and
    // cumulative return are cash-wallet figures here too. Judged on the effective flags generation,
    // the same rule the list shaper applies (W5). The SQL cohort RPC is deliberately unchanged.
    if (isOptionsCashWalletReason(effectiveListFlag(a, "mtm_gated_reason"))) continue;
    // 194 D-11 / D-15: a strategy whose TOTAL record fails the minimum has its five
    // annualised metrics nulled BEFORE scoring, so it neither receives a rank for them
    // nor adds a value to anyone else's population. Max drawdown and cumulative return
    // are untouched. A row whose record cannot be determined keeps its ranks.
    rows.push({
      id: s.id,
      analytics: withholdShortRecordRanks(
        kpiRecord(a as unknown as Record<string, unknown>),
        percentileRecord(s.asset_class, a, s.id),
      ),
    });
  }

  if (rows.length < 5) return null;

  return scoreAgainstPopulation(rows, rows);
}

// Convenience re-export so callers that already pull from `@/lib/queries` for
// server-side reads don't need a second import line just for these helpers.
// Both helpers are pure and have no Supabase dependency — they live in utils.
export { extractAnalytics, EMPTY_ANALYTICS };

/**
 * Phase 159 (159-03, RANK-02 / decision D-02) — the compare analytics
 * projection, replacing a wildcard analytics embed.
 *
 * Compare is an AUTHED allocator surface, but it is CROSS-TENANT: an allocator
 * reads other managers' published strategies, which is why the requirement
 * names this site alongside the anonymous ones. RLS is ROW-level and cannot
 * hide a column, so an explicit column list is the only control over what
 * leaves the database — `daily_returns`, the `metrics_json` blob and the
 * `data_quality_flags` blob are all absent here (only the one
 * `cumulative_method` scalar alias below is projected).
 *
 * Enumerated from the compare UI at HEAD (enumerate before cutting):
 *   - the nine `METRICS` rows in CompareTable (:27-37), read by DYNAMIC key
 *     (`getValue(item.analytics, metric.key)`), so a missing column shows as
 *     an em-dash rather than a crash — a silent regression, hence the pin in
 *     page.test.tsx.
 *   - `returns_series`, read by BOTH CompareEquityOverlay (:40) and
 *     CompareCorrelationMatrix (:26). Dropping it blanks both charts.
 *   - Two scalars out of the flags blob, each a JSONB-key alias in the
 *     `three_month` form. The blob itself stays out of this projection.
 *       - `cumulative_method:data_quality_flags->>cumulative_method` (Phase
 *         164.6.6.2.2 WR-05): lets CompareCorrelationMatrix and
 *         CompareEquityOverlay read the curve by the row's own method
 *         (`curveMethodFromFlags`).
 *       - `twr_chain_broken`, the `->>` scalar of the flag of the same name
 *         (Phase 170.2 SC-3, D-07): arrives as the string `"true"` (coerce strictly
 *         `=== "true"`). It tells the compare page which published rows are
 *         chain-broken, so the overlay draws the span the headline cumulative
 *         return compounds (dated by `headline_since` since phase 190).
 *
 *   - Phase 190 plan 07 (D-02, SC-6) — `computed_at` plus FIVE more scalars, so
 *     the page can read every row's flag-derived fields from ONE flags
 *     generation (plan 03's effective flags). The derive hop's prestamp rewrites
 *     the live flags minutes before the new run writes its figures, while the
 *     stored curve and headline stay the last success's.
 *       - `headline_since` (the live flags' covered-from date, the field the
 *         factsheet dates the same headline by).
 *       - `last_success_computed_at`, `last_success_cumulative_method`,
 *         `last_success_twr_chain_broken` and `last_success_headline_since`,
 *         the same fields out of plan 09's `computed_at`-bound
 *         `last_success_snapshot`.
 *     All are scalars: the flags blob, the snapshot object and the snapshot's
 *     `flags` object stay out of this cross-tenant projection, and the page
 *     drops `headline_since` and the four `last_success_*` aliases before any
 *     client component sees the row. `page.test.tsx` pins the exact set.
 *
 * Lives here (not in the page file) so every "which analytics columns may
 * leave the DB" list is auditable with one grep of this module, alongside
 * PUBLIC_ANALYTICS_COLUMNS and the STRATEGY_DETAIL_* constants.
 */
export const COMPARE_ANALYTICS_COLUMNS =
  "cumulative_return, cagr, sharpe, sortino, calmar, max_drawdown, max_drawdown_duration_days, volatility, six_month_return, returns_series, cumulative_method:data_quality_flags->>cumulative_method, twr_chain_broken:data_quality_flags->>twr_chain_broken, computed_at, headline_since:data_quality_flags->>headline_since, last_success_computed_at:data_quality_flags->last_success_snapshot->>computed_at, last_success_cumulative_method:data_quality_flags->last_success_snapshot->flags->>cumulative_method, last_success_twr_chain_broken:data_quality_flags->last_success_snapshot->flags->>twr_chain_broken, last_success_headline_since:data_quality_flags->last_success_snapshot->flags->>headline_since";

/**
 * Phase 159 (159-03, RANK-02 / decision D-02) — the RANKED-LIST analytics
 * projection, replacing the wildcard `strategy_analytics (*)` embed.
 *
 * `/browse/[slug]` has NO auth gate, so this is the highest-traffic ANONYMOUS
 * `strategy_analytics` read in the app. RLS is ROW-level — the `analytics_read`
 * policy (`status='published' OR user_id=auth.uid()`, migration
 * 20260405061912, no `TO` clause) applies to `anon` and cannot hide a COLUMN.
 * An explicit projection is therefore the ONLY lever that keeps
 * `daily_returns`, the whole `metrics_json` blob and `data_quality_flags` out
 * of an anon response. Same column-explicitness discipline as
 * `readPublicVerificationSignals` / the `get_published_trust_signals` SECDEF
 * function, and the same shape as `STRATEGY_V2_ANALYTICS_COLUMNS` below.
 *
 * ⚠️ MUST-STAY columns — every one of these is a rendered surface, and
 * dropping it is a silent VISUAL regression, not a bandwidth win:
 *   - `sparkline_returns` / `sparkline_drawdown` — StrategyTable's two
 *     sparkline cells (:1111 / :1118). Dropping them blanks the charts.
 *   - `computation_status` — the ONE chip-state derivation site (:899 →
 *     `deriveEmptySeriesState`). Dropping it makes every row read the
 *     EMPTY_ANALYTICS `"pending"` default and spin "Syncing" forever, which
 *     is precisely the Phase-147/149 forever-spinner class.
 *   - `computed_at` — the SyncBadge (:1051) and the `computed_at` sort (:299).
 * The remaining scalars are the rendered metric columns, the table sorts
 * (`SortKey`, discovery-types.ts) and the advanced range filters (:556-562);
 * `calmar` and `six_month_return` are filter/sort-only but still user-visible.
 *
 * ⚠️ `three_month:metrics_json->three_month` is a JSONB-KEY ALIAS, not the
 * blob. StrategyTable's ONLY `metrics_json` use is the 3M advanced filter
 * (:567-568), so projecting the whole blob to keep one number would ship every
 * other key (alpha/beta/VaR/CVaR/skew/…) to anonymous readers. MEASURED
 * against the TEST project on 2026-08-21: this embed-alias form returns
 * `{"three_month": 0.0}` (HTTP 200, a real number). That measurement CORRECTS
 * the claim, in the since-deleted `getStrategyDetailV2` docblock, that "PostgREST
 * cannot project a JSONB sub-tree without an RPC" (Phase 196 plan 14 removed it).
 *
 * ⚠️ `series_end:returns_series->-1->>date` is the SAME device applied to the
 * OTHER blob, added by Phase 163 / HONEST-08. The badge on this surface must
 * bucket on the staler of sync-recency and SERIES-recency (measured on
 * production 2026-08-26: a published row rendered "Synced 7h ago" over a
 * return series that ended 112 days earlier, while its own factsheet chip
 * correctly read `Track record · old`). Answering "where does the track record
 * end" needs ONE date, and `returns_series` is a multi-year array of
 * `{date,value}` points — projecting it to answer a one-date question would
 * ship the entire series to every anonymous visitor, which is the exact class
 * this constant exists to prevent.
 *
 * MEASURED against the TEST project 2026-08-26, both forms, service role:
 *   `select=computed_at,series_end:returns_series->-1->>date`
 *     → HTTP 200, `{"computed_at":"2026-04-30T…","series_end":"2026-04-29"}`
 *   `select=id,strategy_analytics(computed_at,series_end:returns_series->-1->>date)`
 *     → HTTP 200, `{"strategy_analytics":{"series_end":"2026-05-29",…}}`
 * The control `->0->>date` returned the series' FIRST date on the same rows,
 * which is what proves `-1` resolves to the LAST element and not to a silent
 * null. `->>` (not `->`) is load-bearing: it yields the bare `"2026-04-29"`
 * text rather than a quoted JSON scalar.
 *
 * The array itself is STILL not projected here, and `queries.test.ts` pins
 * that with a regex: `returns_series` may appear only in the arrow form.
 *
 * ⛔ PRECONDITION, STATED BECAUSE IT IS LOAD-BEARING AND WAS NOT (163-REVIEW).
 * `->-1` is a POSITIONAL pick: it returns the last ELEMENT, which is the last
 * DATE only while `returns_series` is stored date-ascending. This projection
 * therefore depends on an ordering property of a JSONB column, and a
 * silently-wrong "last point" here is a freshness lie on the most public
 * surface in the product — the anonymous discovery list.
 *
 * THE PRECONDITION HOLDS TODAY, and it holds because a writer ASSERTS it, not
 * because it happens to be true: `compute_all_metrics` RAISES ValueError when
 * the returns index is not monotonic-increasing
 * (analytics-service/services/metrics.py:491-499), and `returns_series` is
 * built by iterating that index a few hundred lines later (:910-913). So no
 * run that produced an unsorted series can persist one.
 *
 * ⚠️ IT IS NEVERTHELESS A WEAKER FORM THAN THE REST OF THE CODEBASE USES.
 * `public.ledger_refresh_staleness`
 * (supabase/migrations/20260825120000_ledger_refresh_staleness_view.sql, D-03)
 * asks this exact question of this exact column and adopted
 * `max((e->>'date')::date)` — order-independent by construction. The TS array
 * arm (`seriesEndOf`, lib/utils.ts) was moved to the same `max` derivation by
 * 163-REVIEW. This projection cannot follow, because PostgREST's select
 * grammar can express a positional index but not an aggregate over a JSONB
 * array; closing the gap needs an RPC or a generated column, which is a schema
 * change and out of this fix's scope. Recorded rather than left implicit: the
 * consequence of the assumption breaking is a wrong date, not an error, and an
 * unstated assumption is how it would go unnoticed.
 *
 * Phase 164.6.6.2.1 (D-05, D-12) — the `native_unit` alias (the
 * `->>native_unit` key of the flags blob) is ONE enumerated scalar out of a private blob, exactly like `three_month`
 * and `series_end` above: it lets the list label a BTC-denominated strategy
 * "in BTC" so a BTC return is never read as a USD one. The `data_quality_flags`
 * column itself is still never projected, and `queries.test.ts` pins that with a
 * regex that allows only this one `->>native_unit` form. A non-rankable row
 * (`failed` / `computing`) is blanked by `shapeRowAnalytics` and so loses the
 * alias: such a row shows no figures to misread.
 *
 * Phase 190 plan 07 (D-02) — FOUR more scalar aliases over the same column, so
 * a row RE-COMPUTING over a stored success result can keep its last computed
 * figures on the list (see `shapeRowAnalytics`). `cumulative_method` is the
 * success marker: only the two terminal-success writers stamp it, so its
 * presence proves the row's flags (and with them its figures) are a success's.
 * The three `last_success_*` aliases carry plan 09's `computed_at`-bound
 * snapshot across the derive hop's prestamp, which replaces the live flags
 * (and drops the marker) minutes before the new run writes anything. All four
 * are method names, a timestamp the row already exposes as `computed_at`, and a
 * unit code: scalars, never the flags blob, the snapshot object or its `flags`
 * object. `shapeRowAnalytics` drops the three `last_success_*` aliases, so they
 * never reach a client component. `queries.test.ts` pins the exact set.
 *
 * Phase 194 plan 06 (D-15, 2026-11-07) — THREE more scalar aliases, so the list can
 * judge each row's TOTAL record the way every other surface does (`figureRecord` /
 * `gateAnnualized` in `figure-gate.ts`): `series_start:returns_series->0->>date` (the
 * FIRST point's date, the `->0` form the `series_end` measurement above used as its
 * control), `headline_since:data_quality_flags->>headline_since` (a chain-broken row's
 * headline covers only the suffix) and `record_observations:metrics_json->record_observations`
 * (the count of headline returns, projected the way `three_month` is). Two dates and one
 * count: never the array, the flags blob or the metrics blob. `queries.test.ts` pins the
 * exact set and the allowed `->>` forms. A non-rankable row is blanked by
 * `shapeRowAnalytics` and loses all three, like the other scalars.
 *
 * Phase 252 (D-02) — TWO more scalar aliases over the same column, so the list can judge the
 * options-book withhold on the generation of the figures it shows: `mtm_gated_reason` (the live
 * flags' reason) and `last_success_mtm_gated_reason` (the reason in the derive hop's
 * `computed_at`-bound snapshot). Both are `->>` text scalars of a closed vocabulary, never the
 * flags blob, the snapshot object or its `flags` object (T-194-35). `shapeRowAnalytics` reads them
 * through `effectiveListFlag` and `shapeStoredAnalytics` deletes both, so they never reach a client
 * component. `queries.test.ts` pins the exact set.
 *
 * Phase 256 plan 08 (D-05, T-256-23) — SIX more scalar aliases over the same column, so the list can
 * name an OKX unit switch (USD to a coin) from the same flags generation as the figures it shows:
 * `unit_switch_coin`, `unit_switch_last_usd_day` and `unit_switch_first_coin_day` (the three
 * closed scalars of `data_quality_flags->unit_switch`: a unit code and two ISO days) and their
 * three `last_success_` twins out of the derive hop's snapshot. Same rule as `native_unit`: scalars
 * reached by `->` through the one `unit_switch` object and read out with `->>`, never the flags
 * blob, the `unit_switch` object itself, the snapshot object or its `flags` object. `shapeRowAnalytics`
 * reads them through `effectiveListFlag`, keeps the three only when they pass `parseUnitSwitch`
 * together, and deletes the three `last_success_` twins. `queries.test.ts` pins the exact set and
 * the allowed forms.
 *
 * Phase 170.7 (D-09) — exported for a SECOND consumer, the manager's
 * `/strategies` owner list (plan 06), which embeds the same columns so its
 * rows are shaped by `shapeRowAnalytics` exactly like Discovery's. It stays an
 * explicit allowlist and is never replaced by `strategy_analytics (*)`
 * (RANK-02): a wildcard would put the private blobs above on the wire.
 *
 * Phase 302 plan 04 - `last_stated_day` and its `last_success_` twin are the LAST element of the
 * stored `tiny_base_days` list (written in ascending order), one `->>` day scalar each: the list
 * never crosses. They feed `covered_through` and `shapeStoredAnalytics` deletes both.
 *
 * `composite` and its `last_success_` twin are the boolean flag as `->>` text ("true"), so a row
 * without a trust tier can name its source. They feed `is_composite`; `shapeStoredAnalytics`
 * deletes both.
 */
export const CATEGORY_RANKING_ANALYTICS_COLUMNS =
  "computed_at, computation_status, cumulative_return, cagr, sharpe, sortino, calmar, max_drawdown, volatility, six_month_return, sparkline_returns, sparkline_drawdown, three_month:metrics_json->three_month, series_end:returns_series->-1->>date, series_start:returns_series->0->>date, headline_since:data_quality_flags->>headline_since, record_observations:metrics_json->record_observations, native_unit:data_quality_flags->>native_unit, cumulative_method:data_quality_flags->>cumulative_method, last_success_cumulative_method:data_quality_flags->last_success_snapshot->flags->>cumulative_method, last_success_computed_at:data_quality_flags->last_success_snapshot->>computed_at, last_success_native_unit:data_quality_flags->last_success_snapshot->flags->>native_unit, mtm_gated_reason:data_quality_flags->>mtm_gated_reason, last_success_mtm_gated_reason:data_quality_flags->last_success_snapshot->flags->>mtm_gated_reason, unit_switch_coin:data_quality_flags->unit_switch->>coin, unit_switch_last_usd_day:data_quality_flags->unit_switch->>last_usd_day, unit_switch_first_coin_day:data_quality_flags->unit_switch->>first_coin_return_day, last_success_unit_switch_coin:data_quality_flags->last_success_snapshot->flags->unit_switch->>coin, last_success_unit_switch_last_usd_day:data_quality_flags->last_success_snapshot->flags->unit_switch->>last_usd_day, last_success_unit_switch_first_coin_day:data_quality_flags->last_success_snapshot->flags->unit_switch->>first_coin_return_day, last_stated_day:data_quality_flags->tiny_base_days->>-1, last_success_last_stated_day:data_quality_flags->last_success_snapshot->flags->tiny_base_days->>-1, trades_fetched_at, composite:data_quality_flags->>composite, last_success_composite:data_quality_flags->last_success_snapshot->flags->>composite";

/**
 * Phase 170.6.1.1 (ANONKEYID) review round 1 (WR-01, SFH-1, SFH-2). The three
 * anonymous strategies readers share ONE failure contract: a read error is
 * reported to Sentry and THROWN, so the route's error boundary engages. It is
 * never folded into the value a page renders as a normal state (an empty
 * category, a 404). After PR-B revokes the anon column grants a 42501 here is an
 * expected failure class, and the outage must be loud rather than look like "no
 * strategies" or "no such strategy". Callers handle the legitimate not-found
 * case (PGRST116) BEFORE calling this. The capture is held through `after()`
 * before the throw, so the tagged event survives a serverless cold finish.
 */
function failAnonRead(op: string, subject: string, error: { code?: string; message?: string }): never {
  console.error(`[queries.${op}] supabase error:`, error.message ?? error);
  scheduleAnonReadCapture(op, captureToSentry(error, { tags: { op, code: error.code ?? "none" }, level: "error" }));
  throw new Error(`${op}(${subject}) failed: ${error.message ?? "unknown error"}`);
}

/**
 * Phase 247 SENTRYHELD (HELD-01). Hold a failing anonymous read's capture so it
 * survives the response flush. `captureToSentry` returns its import chain for
 * exactly this: a discarded chain can be reaped on a serverless cold finish, and
 * the tagged `{op, code}` event would be lost. `after()` hands it to the
 * platform's `waitUntil`. It runs even when the render throws (Next 16 docs), so
 * scheduling it BEFORE `failAnonRead` throws is enough.
 *
 * The fallback is NOT optional: `after()` throws synchronously outside a request
 * scope, and an observability call must never throw into the read. The read
 * keeps its own error either way.
 *
 * Delivery, not just hand-off (Phase 247 review round 1, MD-01 / SFH-F1): the
 * capture promise settles when `Sentry.captureException` RETURNS, but the event
 * is processed and sent afterwards, and nothing in this repo flushes. So the
 * held callback awaits the capture and then `flush(2000)` from a dynamic
 * `@sentry/nextjs` import, and the whole chain never rejects. The
 * `queueMicrotask` fallback extends nothing and is left as it is.
 *
 * A sibling of `scheduleDerivedRowCapture` rather than a reuse of it: that
 * helper's warn line names the dashboard read, and it stays exactly as it is.
 * Shape cited from it and from `scheduleLimiterCapture` in `ratelimit.ts`.
 */
function scheduleAnonReadCapture(op: string, capture: Promise<void>): void {
  try {
    after(() =>
      capture
        .catch(() => {})
        .then(() => import("@sentry/nextjs"))
        .then((Sentry) => Sentry.flush(2000))
        .catch(() => {}),
    );
  } catch {
    console.warn(`[queries.${op}] scheduling capture via queueMicrotask fallback (non-request scope)`);
    queueMicrotask(() => {
      void capture.catch(() => {});
    });
  }
}

/**
 * Reads the ranked list for a category. Anonymous visitors reach this through
 * /browse/[slug], so the strategies half of the select is `STRATEGY_PUBLIC_COLUMNS`:
 * anon will hold no SELECT on `api_key_id` (Phase 170.6.1.1), so this projection must
 * never become a wildcard again.
 *
 * Phase 285.1 (D-04) kept `aum` out of the anonymous select, because anon holds no SELECT
 * on that dollar-valued column and a select naming it answers 42501 on the whole read.
 * Phase 297 (2026-12-20) extends that to every caller: no caller of this reader names
 * `aum`, because `authenticated`'s grant on it narrows too. A signed-in surface that may
 * show a dollar figure reads it through `read_strategy_dollar_figures`
 * (`src/lib/dollar-figures.ts`) and merges it onto these rows.
 */
export async function getStrategiesByCategory(
  categorySlug: string,
): Promise<PublicRankedStrategyRow[]> {
  const supabase = await createClient();

  // Single query: join strategies with category filter + analytics +
  // strategy_verifications (Phase 15 / CSV-03). The verifications join is
  // a left-join (table embed without `!inner`) so strategies without a
  // verification row keep showing up. trust_tier projection happens below
  // in the .map(); locked decision D-04 forbids denormalising onto the
  // strategies row.
  //
  // Phase 15 / WR-04: scope the embed to the most-recent verification row
  // via PostgREST's referencedTable order+limit modifiers. In Phase 15 the
  // RPC inserts exactly one row per strategy_id so this is a no-op today,
  // but Phase 19 reserves the freedom to add multiple rows (flow_type
  // admits 'resync' + 'onboard'). Without these modifiers a future second
  // insert would pull the entire history per strategy and force the
  // JS-side .sort()+[0] pick to discard all but one row per response.
  //
  // Phase 277: EVERY published strategy in the category, past PostgREST's 1000-row cap, paged by
  // `id`. Each page rebuilds the same chain from `.from(...)` (postgrest-js builders mutate in
  // place) with the select string and `withPublishedOnly` unchanged. A failed page throws through
  // `failAnonRead` like the single read did: a prefix of the category is never listed as the whole.
  const read = await readAllPages<{ id: string }>({
    label: "queries.getStrategiesByCategory",
    keyOf: (s) => s.id,
    fetchPage: (after, pageSize) => {
      let query = withPublishedOnly(
        supabase
          .from("strategies")
          .select(
            `${STRATEGY_PUBLIC_COLUMNS}, discovery_categories!inner(slug), strategy_analytics (${CATEGORY_RANKING_ANALYTICS_COLUMNS})`,
          )
          .eq("discovery_categories.slug", categorySlug),
      );
      if (after !== null) query = query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(pageSize) as unknown as PageResponse<{ id: string }>;
    },
  });

  if (read.error) failAnonRead("getStrategiesByCategory", categorySlug, pagedReadError(read.error));
  const strategies = read.data;

  if (strategies.length === 0) return [];

  // Phase 126 (FACTSHEET-01, founder Option B): project trust_tier via the
  // published-gated `get_published_trust_signals` SECURITY DEFINER RPC
  // (trust_tier+status ONLY, read on a NORMAL client — anon/authenticated hold
  // EXECUTE, NOT service role) so the browse/discovery LIST badge is visible to
  // the PUBLIC. The prior RLS-scoped `strategy_verifications` embed returned
  // zero rows for non-owner viewers, hiding every list badge for anon (same root
  // cause as the factsheet — see readPublicVerificationSignals). One batched read
  // for the whole list.
  //
  // ⚠️ Phase 163 / HONEST-08 — the cast is NOT laziness, and it is narrow. It
  // covers exactly one postgrest-js TYPE-LEVEL limitation: its select parser
  // cannot read a NEGATIVE JSONB array index, so
  // `series_end:returns_series->-1->>date` resolves to
  // `ParserError<"Unable to parse renamed field …">` at compile time. The
  // SERVER accepts it — measured against the TEST project 2026-08-26, HTTP 200
  // with a bare ISO date, in this exact embedded form (see the projection
  // constant's docblock for the queries and the `->0` control). This is the
  // same shape `getMyStrategies` already casts at its own tail, and the runtime
  // contract it stands in for is pinned by the projection tests in
  // queries.test.ts, not by this line.
  const listRows = strategies as unknown as { id: string; strategy_analytics: unknown }[];

  // Phase 170.6.1 / DISCOVERYPHONE (SC-2, D-04) — name the venue each strategy's
  // trades come from. ONE batched call for the whole list, beside the
  // trust-signal read inside the shaper, so the two round-trips overlap. D-06:
  // here and not in `shapeRankingRows`, so `getMyStrategies` is untouched. The
  // reader never throws: on failure it returns null and every row is marked
  // `tradeVenuesUnavailable`, so the badge shows a muted "Venue unavailable"
  // placeholder (D-10) rather than the listed exchange (WR-01). A map that merely lacks a row is the no-key
  // case and keeps the listed exchange (D-05).
  const [shaped, venues] = await Promise.all([
    shapeRankingRows(listRows),
    readPublishedTradeVenues(listRows.map((s) => s.id)),
  ]);

  return shaped.map((row) => {
    if (venues === null) return { ...row, tradeVenuesUnavailable: true as const };
    const tradeVenues = venues.get(row.id);
    return tradeVenues && tradeVenues.length > 0 ? { ...row, tradeVenues } : row;
  });
}

/**
 * Phase 149 (149-02) — the shared row-shaper for every RANKED strategy list
 * (discovery/browse via `getStrategiesByCategory`, /my-strategies via
 * `getMyStrategies`). Extracted verbatim from the former
 * `getStrategiesByCategory` tail so both surfaces project trust_tier the same
 * way and neither can drift.
 *
 * ⚠️ B-1 (the load-bearing correction): the `EMPTY_ANALYTICS` fallback keeps
 * cells crash-free (they render em-dashes), but it HARDCODES
 * `computation_status: "pending"` and `computed_at: ""` (utils.ts:178).
 * Substituting it silently turns every never-enqueued strategy into a live
 * "pending" job, which downstream renders as a PERMANENT "Syncing" chip — the
 * exact forever-spinner class the 16h bound in `deriveEmptySeriesState` exists
 * to kill. So the ABSENT-row signal must survive the fallback:
 * `analyticsPresent` is false iff no `strategy_analytics` row exists.
 * Same coercion precedent as `returns/route.ts:310-341` and
 * `queries.ts:3604-3615`, which derive a `status: string | null` where null
 * means "no row", not "pending".
 */
async function shapeRankingRows(
  strategies: { id: string; strategy_analytics: unknown }[],
): Promise<RankedStrategyRow[]> {
  const signals = await readPublicVerificationSignals(
    strategies.map((s) => (s as unknown as OwnerStrategy).id),
  );

  return strategies.map((s) => {
    const strat = s as unknown as OwnerStrategy;
    const a = extractAnalytics(s.strategy_analytics);
    return {
      ...strat,
      trust_tier: asTrustTier(signals.get(strat.id)?.trust_tier),
      analytics: shapeRowAnalytics(a, s.id),
      analyticsPresent: a !== null,
    };
  });
}

/**
 * STALE-01 — decide what a ranked list row is ALLOWED to say its numbers are.
 *
 * WHY THIS EXISTS (measured on the production database, 2026-08-25): of 18
 * published strategies, exactly 1 carried a terminal-SUCCESS analytics row.
 * The other 17 sat at `computation_status = 'failed'` while still holding the
 * sharpe / cagr / max_drawdown values — and a non-null `computed_at` — left
 * behind by an EARLIER run. Nothing in this read path distinguished "these
 * numbers are current" from "these numbers are the corpse of a failed run", so
 * every anonymous visitor to /browse/[slug] and /discovery/[slug] was shown
 * dead figures stamped "Synced <date>" and ordered `#1`…`#18` by them.
 *
 * ⚠️ THE DATE WAS NOT MERELY OLD — IT WAS THE WRONG EVENT, and this is what
 * made the badge a false CLAIM rather than a stale one. When this gate was
 * written, the SQL status bridge `sync_strategy_analytics_status` re-stamped
 * `computed_at = now()` on EVERY transition it wrote, INCLUDING the `failed`
 * branch (migration 20260710150000_sync_status_supersede_failed_per_kind.sql:179,
 * and the `computing` branch at :125). So on a failed row `computed_at` dated
 * the FAILURE while the KPIs beside it dated some earlier, unrecorded success.
 * The SyncBadge then rendered that pair as "Synced <failure time>". There was
 * no timestamp anywhere on the row that honestly described the numbers it
 * held — which is precisely why the numbers could not be shown.
 *
 * SINCE PHASE 166.5 (COMPUTEDATSTAMP) THAT PREMISE HAS CHANGED: the bridge
 * writes no date at all and the analytics runner stamps `computed_at` on its
 * success write only, so a failed or computing row now carries the date of its
 * last good compute. THE BEHAVIOUR BELOW IS KEPT UNCHANGED; whether a failed
 * or computing row should now show its last good figures beside that honest
 * date is a founder decision, booked as `[166.5-STALE01-PREMISE]` in TODOS.md.
 * PHASE 190 ANSWERED IT FOR RE-RUNS (D-02): a `pending` / `computing` row that
 * stores a success result now keeps its last computed figures (see the arm in
 * `shapeRowAnalytics`); a `failed` row, and a re-run with nothing stored, stay
 * blanked.
 *
 * Phase 159 / RANK-01 already drew exactly this line ONCE, for the percentile
 * cohort (`isRankableAnalyticsRow`, closed-sets.ts) — its docblock cites this
 * same census. What it gated was only who RECEIVES and who JOINS a percentile
 * population; the row's own rendered cells were never gated, so the suffix
 * disappeared while the number it hedged stayed. This applies the SAME
 * predicate — deliberately the shared helper and not a local re-derivation, so
 * the cohort gate and the cell gate can never disagree — one layer earlier, to
 * the VALUES themselves.
 *
 * THE SHAPE IS BORROWED, NOT INVENTED. The `a === null` branch below already
 * knew how to say "this row has no computed analytics": substitute
 * EMPTY_ANALYTICS and let the honest-null formatters render em-dashes
 * (DESIGN.md's load-bearing `—` rule — "a metric that cannot be computed says
 * so with a dash", never a fabricated value). A `failed` row is the SAME
 * epistemic state — we do not know what these numbers describe — so it gets
 * the same shape. No new UI, no new vocabulary, nothing red: absence, which is
 * this codebase's established convention and the founder rule (never show a
 * number the data cannot justify; hide the panel rather than synthesize).
 *
 * ⚠️ TWO FIELDS DELIBERATELY SURVIVE the substitution, and both are
 * load-bearing:
 *   - `computation_status`, restored from the REAL row. EMPTY_ANALYTICS
 *     hardcodes `"pending"`, and letting that stand would turn a terminally
 *     `failed` row into a live job — a permanent "Syncing" chip on
 *     /my-strategies, the exact forever-spinner class the 16h bound in
 *     `deriveEmptySeriesState` exists to kill (the B-1 defect above, one layer
 *     down). It is also what keeps `getOwnRowPercentiles`' subject-side
 *     `isRankableAnalyticsRow` filter reading the same status it reads today.
 *   - `analyticsPresent` (set by the caller, NOT here) stays TRUE. The row
 *     EXISTS; it just failed. Conflating "failed" with "never enqueued" would
 *     re-route it through the missing-row age window and resurrect the
 *     spinner from the other direction.
 *
 * WHAT THIS DOES **NOT** DO, deliberately: it does not drop the row. The
 * percentile gate may exclude a dead row from a cohort silently, but deleting
 * 17 of 18 published strategies from the public category pages would be a
 * product decision (a manager's published strategy vanishing from discovery),
 * not an honesty fix. The strategy still exists and is still published — only
 * its numbers are unknown. Existence is a fact we have; the metrics are not.
 * `aum`, `start_date`, name, types and trust tier all live on the `strategies`
 * row, are NOT products of the analytics job, and are untouched here.
 *
 * ── STALE-01 part 2: this is now the shaper for the DETAIL fetchers too ──
 * `getFactsheetDetail` (and, until Phase 196 plan 14, `getPublicStrategyDetail` and
 * `getStrategyDetail`) read the SAME `strategy_analytics` columns for a SINGLE strategy and rendered them
 * with the same ungated confidence the ranked list did — /browse/[slug]/[id]'s
 * hero grid, /factsheet/[id]/tearsheet's whole metric grid + monthly heatmap,
 * /strategy/[id]'s `generateMetadata` (the KPI triple goes into `<meta
 * description>`, OpenGraph and Twitter, where it outlives the page in every
 * unfurl cache), and /discovery/[slug]/[id]'s factsheet payload.
 *
 * They reuse THIS function rather than each growing a local status check, for
 * the reason the ranked path already gave: the row that is denied a percentile,
 * the row that is denied its list cells and the row that is denied its DETAIL
 * cells must be the SAME row, decided once. A per-page copy is the drift.
 *
 * ⚠️ The detail callers pass a NON-NULL `a` only. Their absent-row behaviour is
 * NOT this function's `a === null` arm and must not be routed through it — two
 * of the three answer a missing analytics row with `null` (which their pages
 * render as "Strategy not found"), and turning that into EMPTY_ANALYTICS would
 * resurrect a page for a strategy that never had one. Only the substitution
 * matters here, never the fallback.
 */
/**
 * Phase 163 / HONEST-08 — make `series_end` present on EVERY shaped row, not
 * just the ones whose read projected the alias.
 *
 * Two reads feed `shapeRankingRows` and they carry different columns. The anon
 * ranked read projects `series_end:returns_series->-1->>date` explicitly (see
 * CATEGORY_RANKING_ANALYTICS_COLUMNS); `getMyStrategies` keeps the wildcard
 * embed under the D-02 owner-scoped exemption, so it carries the whole
 * `returns_series` array and NO alias. Without this the owner surface would
 * see `series_end === undefined` on every row and the badge would cap at
 * "unknown" for rows whose series is right there in the payload — a
 * conservatism with no informational excuse.
 *
 * Phase 297 (2026-12-20): `getMyStrategies` no longer keeps a wildcard embed, so it now projects
 * the `series_end` alias too; the derivation below stays as the fallback for a row without it.
 *
 * ⚠️ This is a DERIVATION, never a fabrication: a missing/empty/unparseable
 * series answers `null` (unknown), which the freshness resolver treats as
 * "cannot support a freshness claim" — never as "fine". And it does not touch
 * the anon path's payload shape: when the alias ANSWERED, that answer is
 * authoritative and is left alone.
 *
 * ⛔ "ANSWERED" MEANS TRUTHY, NOT MERELY DEFINED (163-REVIEW, finding 3). The
 * guard was `!== undefined`, which is the same footgun `seriesEndOf` carried:
 * `EMPTY_ANALYTICS` sets `series_end: null` EXPLICITLY, and the arm above hands
 * this function rows composed over that constant, so a defined `null` short-
 * circuited the derivation for a row whose `returns_series` was right there.
 * A falsy scalar is not an answer — re-deriving it either finds the array (the
 * repair) or returns `null` again (unchanged). Nothing that genuinely answered
 * is overwritten.
 */
function withResolvedSeriesEnd(a: StrategyAnalytics): StrategyAnalytics {
  if (a.series_end) return a;
  return { ...a, series_end: seriesEndOf(a) };
}

/**
 * The unit a shaped list row carries, from the SAME flags generation as its
 * figures (phase 190 plan 07). When the row's success marker is only satisfied
 * through the derive hop's `computed_at`-bound snapshot (`usesLastSuccessSnapshot`),
 * the live unit alias is gone with the live flags, so the unit comes from the
 * snapshot: the last-success alias on a ranked-list row, the snapshot's flags
 * on a blob row. Every other row reads it exactly as it always has, so a row at
 * rest keeps its shape. Always passes `parseReturnsUnit`, so a malformed string
 * never reaches the render as label text.
 */
function shapedNativeUnit(a: StrategyAnalytics) {
  // Always passes `parseReturnsUnit`, so a malformed string never reaches the render as label text.
  return parseReturnsUnit(effectiveListFlag(a, "native_unit"));
}

/**
 * Phase 252 (D-02) — the two flags a list row reads from the SAME flags generation as its figures:
 * `native_unit` (the unit chip) and `mtm_gated_reason` (the options-book withhold). One rule, so a
 * row's unit and its withhold can never come from different runs.
 *
 * When the row's success marker is satisfied only through the derive hop's snapshot, the live alias
 * is gone with the live flags (the prestamp replaces them), so the value is the snapshot's: the
 * effective flags' value on a blob row, the matching `last_success_*` alias on an alias row. Every
 * other row reads the live alias, then the live blob, exactly as it always has. This is the one
 * generation pick in the file: it holds the one snapshot-use test and the one effective-flags read
 * that the unit pick held before it was generalised (the recompute-verdict census pins both counts).
 * Returns the raw value; the caller parses or compares it strictly.
 */
type ListFlagKey =
  | "native_unit"
  | "mtm_gated_reason"
  | "unit_switch_coin"
  | "unit_switch_last_usd_day"
  | "unit_switch_first_coin_day"
  | "last_stated_day"
  | "composite";

/**
 * Phase 256 plan 08 - where each `unit_switch_*` alias lives inside a flags blob: one level down,
 * in the `unit_switch` object, under the derive's own key names. The other keys are top-level.
 */
const UNIT_SWITCH_BLOB_FIELD = {
  unit_switch_coin: "coin",
  unit_switch_last_usd_day: "last_usd_day",
  unit_switch_first_coin_day: "first_coin_return_day",
} as const;

function readListFlagFromBlob(flags: Record<string, unknown> | null | undefined, key: ListFlagKey): unknown {
  if (key in UNIT_SWITCH_BLOB_FIELD) {
    const sw = flags?.unit_switch;
    const field = UNIT_SWITCH_BLOB_FIELD[key as keyof typeof UNIT_SWITCH_BLOB_FIELD];
    return typeof sw === "object" && sw !== null ? (sw as Record<string, unknown>)[field] : undefined;
  }
  if (key === "last_stated_day") return readTinyBaseDays(flags?.[TINY_BASE_DAYS_FLAG]).at(-1);
  return flags?.[key];
}

/** `is_composite` on a joined record, nothing on any other row. The alias is text, the blob a boolean. */
function compositeMark(a: StrategyAnalytics): { is_composite?: true } {
  const flag = effectiveListFlag(a, "composite");
  return flag === true || flag === "true" ? { is_composite: true } : {};
}

function effectiveListFlag(
  a: StrategyAnalytics | Record<string, unknown> | null | undefined,
  key: ListFlagKey,
): unknown {
  const row = a as Record<string, unknown> | null | undefined;
  if (usesLastSuccessSnapshot(row)) {
    const effective = effectiveDataQualityFlags(row);
    return effective.source === "snapshot"
      ? readListFlagFromBlob(effective.flags as Record<string, unknown> | null | undefined, key)
      : row?.[`last_success_${key}`];
  }
  // Phase 164.6.6.2.1 (D-05, D-12): the anon ranked read projects the scalar alias; the owner's
  // wildcard embed carries the flags blob instead. Only the ONE scalar is read: the blob is never
  // copied into the shape.
  const live = (row?.data_quality_flags ?? null) as Record<string, unknown> | null;
  return row?.[key] ?? readListFlagFromBlob(live, key);
}

/**
 * Phase 256 plan 08 - the three `unit_switch_*` scalars of a list row, or none. The three are read
 * from the SAME flags generation as the figures (`effectiveListFlag`) and kept only when they pass
 * `parseUnitSwitch` together, so a missing or malformed scalar yields no switch at all, never a
 * partial one. The returned scalars are the parser's own (a validated unit code and two ISO days).
 */
function shapedUnitSwitch(a: StrategyAnalytics): {
  unit_switch_coin?: string;
  unit_switch_last_usd_day?: string;
  unit_switch_first_coin_day?: string;
} {
  const sw = parseUnitSwitch({
    coin: effectiveListFlag(a, "unit_switch_coin"),
    last_usd_day: effectiveListFlag(a, "unit_switch_last_usd_day"),
    first_coin_return_day: effectiveListFlag(a, "unit_switch_first_coin_day"),
  });
  return sw === null
    ? {}
    : {
        unit_switch_coin: sw.toUnit,
        unit_switch_last_usd_day: sw.lastFromDay,
        unit_switch_first_coin_day: sw.firstToDay,
      };
}

/**
 * Phase 194 plan 06 (D-15) — the three record scalars a list row's gate reads, each
 * from the alias when the read projected it (the anon ranked read) and otherwise
 * derived from the owner's wildcard embed, exactly as `series_end` and `three_month`
 * are.
 *
 * 194.2 D-01 (194-MALFORMED-DATES-ABSENT): a PRESENT, non-empty date string is kept VERBATIM,
 * never read through a prefix pattern and never nulled, so `figureRecord` can flag a malformed
 * one (`2026-02-28x`, `garbage`) exactly as the SQL aliases do. Nulling it would read "absent",
 * which the gate treats as unknown and shows. The owner arm therefore reads
 * `returns_series[0].date` as the alias `returns_series->0->>date` does, not an earliest-valid
 * scan. `series_end` is added ONLY when the alias was not projected and the last element's
 * date is present but unreadable (the `->-1->>date` alias, verbatim); `seriesEndOf` skips such
 * an element, which would hide it from the gate. A readable series keeps `seriesEndOf`'s
 * value, so recency for well-formed rows is untouched. A count that is not finite is null.
 */
function shapedRecordScalars(a: StrategyAnalytics): {
  series_start: string | null;
  headline_since: string | null;
  record_observations: number | null;
  series_end?: string;
} {
  // 194.2 WR-02: a PRESENT non-string date (number, object, boolean) is kept as text, so it reads
  // unreadable exactly as the SQL arm's `->>` text does, instead of being nulled to "absent" (shown).
  const day = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
  const points = Array.isArray(a.returns_series) ? a.returns_series : null;
  const dateAt = (i: number): string | null =>
    points ? day((points[i] as { date?: unknown } | null | undefined)?.date) : null;
  const series_start = day(a.series_start) ?? dateAt(0);
  const lastDate = a.series_end || !points ? null : dateAt(points.length - 1);
  const mj = a.metrics_json as Record<string, unknown> | null;
  const obs = a.record_observations ?? mj?.record_observations;
  return {
    series_start,
    headline_since: day(a.headline_since ?? a.data_quality_flags?.headline_since),
    record_observations: typeof obs === "number" && Number.isFinite(obs) ? obs : null,
    ...(lastDate !== null && !isReadableDay(lastDate) ? { series_end: lastDate } : {}),
  };
}

/**
 * Hand a row's stored figures through (terminal success, or a re-run over a
 * stored success), with `series_end` resolved and its unit parsed. The three
 * `last_success_*` aliases are evidence INPUTS of the admission rule; they are
 * dropped here so no shaped object, and no client component, ever carries them.
 */
function shapeStoredAnalytics(a: StrategyAnalytics): StrategyAnalytics {
  const native_unit = shapedNativeUnit(a);
  const shaped = withResolvedSeriesEnd(a);
  const out: StrategyAnalytics = { ...shaped, native_unit, ...shapedRecordScalars(a) };
  delete out.last_success_cumulative_method;
  delete out.last_success_computed_at;
  delete out.last_success_native_unit;
  // Phase 256 plan 08: the six unit-switch aliases are replaced by the parsed three (or none).
  delete out.unit_switch_coin;
  delete out.unit_switch_last_usd_day;
  delete out.unit_switch_first_coin_day;
  delete out.last_success_unit_switch_coin;
  delete out.last_success_unit_switch_last_usd_day;
  delete out.last_success_unit_switch_first_coin_day;
  Object.assign(out, shapedUnitSwitch(a));
  // Phase 302 plan 04: present only when a stated day is later than the last return row.
  delete out.last_stated_day;
  delete out.last_success_last_stated_day;
  const covered = coveredSeriesEnd(shaped.series_end, effectiveListFlag(a, "last_stated_day"));
  if (covered !== null && covered !== shaped.series_end) out.covered_through = covered;
  // Phase 252: the two options-book reason inputs are read by `shapeRowAnalytics` before this
  // shaper runs; neither leaves queries.ts, so a non-flagged row is shaped as it always was.
  delete out.mtm_gated_reason;
  delete out.last_success_mtm_gated_reason;
  delete out.composite;
  delete out.last_success_composite;
  return Object.assign(out, compositeMark(a));
}

export function shapeRowAnalytics(
  a: StrategyAnalytics | null,
  strategyId: string,
): StrategyAnalytics {
  // No `strategy_analytics` row at all — the pre-existing crash-free fallback,
  // byte-identical to what this line has always done.
  if (a === null) return { ...EMPTY_ANALYTICS, strategy_id: strategyId };

  // Phase 252 (CONTEXT Wave 1) — an options book's stored figures are measured on the cash wallet,
  // which leaves out the market value of open option positions, so the row leaves here blank and
  // MARKED, whatever its status. Judged on the EFFECTIVE flags generation (`effectiveListFlag`), so
  // a derive prestamp that dropped the live reason cannot un-withhold a held row, and checked before
  // the terminal-success and held-re-run arms so a held flagged row is blank too. The marker is the
  // named cause `rowRecord` turns into the cell sentence, and the one fact the table and the
  // percentile reads key on. Absence is the convention: no other row carries it (RESEARCH Pitfall 8).
  // Only `isOptionsCashWalletReason` compares the flag string. Same blank shape as the failed arm
  // below: the real status and the trade-fetch time are kept, every figure is dropped.
  if (isOptionsCashWalletReason(effectiveListFlag(a, "mtm_gated_reason"))) {
    return {
      ...EMPTY_ANALYTICS,
      strategy_id: strategyId,
      computation_status: a.computation_status,
      trades_fetched_at: a.trades_fetched_at ?? null,
      headline_withheld_cause: OPTIONS_CASH_WALLET_CAUSE,
      ...compositeMark(a),
    };
  }

  // Terminal SUCCESS (`complete` / `complete_with_warnings`) — the values
  // describe a run that finished. Handed through with `series_end` resolved
  // (a no-op on the ranked anon path, which projects the alias already).
  if (isRankableAnalyticsRow(a)) {
    return shapeStoredAnalytics(a);
  }

  // Phase 190 (D-02, D-05) — a row RE-COMPUTING over a stored success result
  // (`pending` / `computing` AND the evidence rule the factsheet uses) keeps the
  // last computed figures: the values it carries are the previous success's, and
  // `computed_at` is that success's date (Phase 166.5; a never-computed row carries NULL,
  // Phase 238 FACT-03, and never reaches this arm: it stores no result). Decided here ONCE, with
  // the same two predicates the factsheet's resolve stage applies, so a list row
  // and the factsheet of the same strategy can never disagree. The row is
  // flagged so the table can keep its `#n`; it is NOT rankable (OQ-2 default),
  // so it stays out of every percentile cohort until its run succeeds.
  if (isRecomputeOverStoredResult(a.computation_status, hasStoredAnalyticsResult(a))) {
    return { ...shapeStoredAnalytics(a), analytics_updating: true };
  }

  // failed, or pending / computing WITHOUT a stored success result — a run that
  // did not produce these numbers, and none the row can vouch for.
  //
  // `computing` was blanked wholesale until Phase 190, and that rested on three
  // reasons. Where they stand now:
  //   1. RETIRED. The bridge once stamped `computed_at = now()` on the
  //      `computing` branch, so keeping the values would have rendered "Synced
  //      just now" over the PREVIOUS run's numbers. Since Phase 166.5 the
  //      analytics runner stamps `computed_at` on its success write only, so a
  //      computing row carries the date of the last good compute and that
  //      pairing is no longer false. A computing row that STORES a success
  //      result is admitted by the arm above.
  //   2. NOW A DELIBERATE SPLIT, not a lockstep. `isRankableAnalyticsRow` still
  //      excludes `computing` from every percentile cohort, and that is kept:
  //      the admitted row shows its figures and its `#n` (a sort position over
  //      the figures it shows) but takes no part in a percentile until its run
  //      succeeds (phase 190 OQ-2 default, no migration).
  //   3. Measured rarity (the 20260802120000 reaper's census recorded 0 rows at
  //      `computing` in both projects) stays as context for how small the
  //      window is.
  // This arm still covers a `failed` row (SC-6) and a re-run with no stored
  // evidence (a first-ever compute has nothing to keep: SC-4).
  //
  // ⚠️ `trades_fetched_at` IS THE ONE FIELD CARRIED OVER (167.1.2.2.2 plan 09,
  // D-06 / D-10). The three reasons above blank NUMBERS because a run that did
  // not produce them cannot vouch for them. The trade-fetch time is a
  // different fact: it is written by the daily `/cron-sync` tick, never by the
  // analytics run, so a strategy whose analytics failed still has a real fetch
  // date, and the stale line must reach every viewer (a disconnected published
  // key is exactly this shape). `?? null`, because a projection that omits the
  // column hands back `undefined`, and `undefined` must read "no claim".
  return {
    ...EMPTY_ANALYTICS,
    strategy_id: strategyId,
    computation_status: a.computation_status,
    trades_fetched_at: a.trades_fetched_at ?? null,
    ...compositeMark(a),
  };
}

/**
 * Phase 149 (149-02, NAV-01) — every strategy the SESSION OWNER has, at every
 * non-archived status, shaped exactly like the discovery rows so /my-strategies
 * reaches discovery parity.
 *
 * ⚠️ DOCUMENTED ROADMAP DEVIATION (founder ruling 2026-08-05). SC-3 and CONTEXT
 * name `withPublishedOrOwner` as the predicate. That helper is `published OR
 * own` (visibility.ts:130-133) — on a page titled "My Strategies" it would
 * render the ENTIRE published universe. This uses OWN-ONLY
 * `.eq("user_id", userId)` at every status instead, which is strictly NARROWER
 * than the named helper and cannot leak. RLS is the backstop: `strategies_read`
 * = `status='published' OR user_id = auth.uid()` (migration 20260405061912:28),
 * with `analytics_read` as its EXISTS-mirror. The ROADMAP wording's intent
 * ("own including unpublished") is satisfied.
 *
 * `.neq("status", "archived")` is the W-4 ruling (2026-08-05): archived rows
 * are excluded from the ranked list, and their keys become placeholder-eligible
 * via `deriveStrategylessKeys` — archived is not coverage.
 *
 * NO `discovery_categories!inner`: `category_id` is nullable and PostgREST
 * drops rows on an `!inner` miss, which would silently hide the owner's own
 * uncategorised drafts (research Pitfall 4).
 *
 * Error contract (149 review WR-01, the `getMyWatchlist` idiom): returns
 * `null` on a transient DB/RLS failure — never `[]` — so the page can
 * distinguish "empty account" (empty-success, still `[]`) from "fetch failed"
 * and render a temporarily-unavailable notice instead of the definitive
 * "No strategies yet." empty state + wizard CTA to an owner who HAS
 * strategies. Still no throw (the `getUserApiKeys` idiom is for money paths):
 * a degraded render beats an error boundary here, and a fetched row is never
 * FABRICATED. `captureToSentry` keeps the ops signal (the getPercentiles
 * idiom).
 */
export async function getMyStrategies(
  userId: string,
): Promise<RankedStrategyRow[] | null> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("strategies")
    // Phase 297 (2026-12-20): no wildcard any more. The RANK-02 / D-02 EXEMPTION that
    // kept `strategy_analytics (*)` here (scoped by `.eq("user_id", userId)` below) is
    // gone: PR-3 refuses `authenticated` the four dollar-valued columns, so even an
    // owner-scoped wildcard read would fail whole with 42501. The strategies half is the
    // public projection plus `api_key_id` (the owner-read pin's literal) and the analytics
    // half is the projection the live owner list uses, with no blob. The read has no
    // caller today and is kept narrowed, not deleted: the owner-read pin, the anon census's
    // calibration sample and the compile guard's `OwnerRow` type all reference it.
    .select(
      `${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (${CATEGORY_RANKING_ANALYTICS_COLUMNS})`,
    )
    .eq("user_id", userId)
    .neq("status", "archived");

  if (error) {
    console.error("[queries.getMyStrategies] supabase error:", error.message ?? error);
    captureToSentry(error, { tags: { op: "getMyStrategies" }, level: "error" });
    return null;
  }

  return shapeRankingRows(
    (data ?? []) as unknown as { id: string; strategy_analytics: unknown }[],
  );
}

/**
 * Review round 2 F6 — "does this owner have ANY non-archived strategy?", asked
 * as an existence question instead of by fetching the whole ranked list and
 * reading `.length`.
 *
 * The allocations dashboard only ever needed the boolean (the D-15 empty-state
 * arm-2/arm-3 discriminator), but was calling `getMyStrategies`, which selects
 * `*, strategy_analytics (*)` — every JSONB series column (daily_returns,
 * returns_series, drawdown_series, rolling_metrics, monthly_returns,
 * sparklines) for every non-archived strategy — and then does a SECOND, serial
 * round-trip through `readPublicVerificationSignals` to shape rows that were
 * discarded on the next line. On every SSR render of the money surface.
 *
 * ⚠️ The null-vs-empty contract is the load-bearing part and is PRESERVED
 * verbatim from `getMyStrategies`: `null` means the read failed (the page
 * renders its temporarily-unavailable notice), `false` means the read
 * succeeded and the owner genuinely has none (the definitive "No strategies
 * yet." empty state + wizard CTA). Collapsing a failure into `false` would
 * tell an owner who HAS strategies that they have none. No throw — a degraded
 * render beats an error boundary here (the `getMyWatchlist` idiom the sibling
 * docblock above names).
 *
 * Same predicate as `getMyStrategies` — owner-scoped + the W-4 archived rule —
 * so the two can only ever disagree if one of them changes its filter. `id` is
 * the narrowest projection PostgREST will accept; `.limit(1)` stops the read at
 * the first row.
 */
export async function hasAnyOwnStrategies(
  userId: string,
): Promise<boolean | null> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("strategies")
    .select("id")
    .eq("user_id", userId)
    .neq("status", "archived")
    .limit(1);

  if (error) {
    console.error(
      "[queries.hasAnyOwnStrategies] supabase error:",
      error.message ?? error,
    );
    captureToSentry(error, { tags: { op: "hasAnyOwnStrategies" }, level: "error" });
    return null;
  }

  return (data ?? []).length > 0;
}

/**
 * Phase 149 (149-02) — a connected key with no live strategy behind it.
 *
 * Phase 213 decision (b) widened it: `finishSetupEligible` is the
 * `isPerKeyDailiesEligibleKey` verdict (a draft over the key could sync), and
 * `syncStatus` is the stored status so a revoked orphan can carry its pill.
 */
export type StrategylessKey = {
  id: string;
  exchange: SupportedExchange;
  label: string;
  finishSetupEligible: boolean;
  syncStatus: string | null;
};

/**
 * Phase 151 (151-02) — which of the owner's keys already feed a LIVE strategy
 * (a direct `strategies.api_key_id` link or a `strategy_keys` composite link)?
 *
 * ⚠️ ROLE, never VENUE. `exchange === "mt5"` is the named wrong-fix class
 * (ROADMAP + CONTEXT). The founder's three deribit keys are equally
 * strategy-linked (they hang off the Alpha Centauri composite), and a future
 * strategy-linked bybit key would slip straight through a venue test.
 *
 * ⚠️ Coverage must consider BOTH link forms. `strategies.api_key_id` is the
 * direct link; `strategy_keys` (migration 20260710120000) is the composite
 * link, where N keys map to 1 strategy — the Alpha Centauri composite carries
 * its 3 keys that way and has `api_key_id: null`.
 *
 * ⚠️ W-4 ruling (2026-08-05): archived strategies are NOT coverage. The owner
 * archived them, so their keys are the owner's to use again.
 *
 * Extracted from `deriveStrategylessKeys`. Its caller is
 * `deriveStrategylessKeys` (/my-strategies: "does this key have a strategy
 * behind it?"), which passes the owner's strategies unfiltered. It no longer decides the allocator
 * book: since Phase 176 (D-01) a strategy-linked key is in its owner's book
 * (`allocatorEligibleApiKeyIds`). The helper owns the MECHANISM:
 *   • the two-link-form join (`strategies.api_key_id` ∪ `strategy_keys`), and
 *   • the W-4 archived rule (archived ≠ coverage),
 * so a caller cannot quietly grow a third link form or a different archived
 * rule. Which strategies reach this helper is a CALLER-side decision; do not
 * add a role filter in here.
 */
export function deriveStrategyLinkedKeyIds(
  ownStrategies: readonly { id: string; api_key_id: string | null; status: string }[],
  strategyKeyLinks: readonly { strategy_id: string; api_key_id: string }[],
): Set<string> {
  // W-4: archived ≠ coverage.
  const live = ownStrategies.filter((s) => s.status !== "archived");
  const liveIds = new Set(live.map((s) => s.id));

  return new Set<string>([
    ...live
      .map((s) => s.api_key_id)
      .filter((id): id is string => id != null),
    // A key may hold TWO disjoint windows on the same composite (there is no
    // (strategy_id, api_key_id) uniqueness constraint) — the Set de-dupes.
    // Links whose strategy is archived or not the owner's are dropped by the
    // liveIds membership check.
    ...strategyKeyLinks
      .filter((l) => liveIds.has(l.strategy_id))
      .map((l) => l.api_key_id),
  ]);
}

/**
 * @internal Exported for unit testing only (the `isPerKeyDailiesEligibleKey`
 * precedent) — see `queries.my-strategies.test.ts`.
 *
 * The Delta-5 anti-join: which of the owner's ACTIVE keys have no live
 * strategy behind them?
 *
 * ⚠️ Coverage must consider BOTH link forms. `strategies.api_key_id` is the
 * direct link; `strategy_keys` (migration 20260710120000) is the composite
 * link, where N keys map to 1 strategy. The founder's Alpha Centauri composite
 * carries 3 keys that way and has `api_key_id: null` — an `api_key_id`-only
 * anti-join fabricates 3 spurious placeholders on the founder's own account
 * (PROD census 2026-08-05: 8 active keys → 4 strategies → exactly 2 bare keys).
 *
 * ⚠️ W-4 ruling (2026-08-05): archived strategies are NOT coverage. The owner
 * archived them, so their keys must reappear as placeholders — matching
 * `getMyStrategies`'s `.neq("status", "archived")` exclusion from the list.
 *
 * Eligibility reuses the exported `isPerKeyDailiesEligibleKey` predicate
 * (queries.ts) rather than re-deriving `is_active && sync_status !== "revoked"
 * && disconnected_at == null`.
 *
 * ⛔ CORRECTED 2026-11-14 (Phase 213 decision (b)): the sentence above is kept as
 * lineage. The LIST no longer filters on that predicate. It filters on
 * `disconnected_at == null`, the live-key test the create-with-key venue fence
 * applies, so every key the fence refuses as KEY_ORPHANED (an inactive or
 * revoked-but-connected one included) is listed and can be disconnected. The
 * predicate rides each row as `finishSetupEligible`, because a draft over an
 * inactive or revoked key is skipped by every cron dispatcher and never syncs.
 * The predicate itself is untouched: it is the cross-language mirror of the
 * Python backfill and also feeds `allActiveKeysHavePerKeyDailies`.
 */
export function deriveStrategylessKeys(
  keys: Pick<
    ApiKeyUserView,
    "id" | "exchange" | "label" | "is_active" | "sync_status" | "disconnected_at"
  >[],
  ownStrategies: readonly { id: string; api_key_id: string | null; status: string }[],
  strategyKeyLinks: readonly { strategy_id: string; api_key_id: string }[],
): StrategylessKey[] {
  const covered = deriveStrategyLinkedKeyIds(ownStrategies, strategyKeyLinks);

  return keys
    .filter((k) => k.disconnected_at == null)
    .filter((k) => !covered.has(k.id))
    .map((k) => ({
      id: k.id,
      exchange: k.exchange as SupportedExchange,
      label: k.label,
      finishSetupEligible: isPerKeyDailiesEligibleKey(k),
      syncStatus: k.sync_status,
    }));
}

/**
 * Phase 149 (149-02, Delta 5) — the owner's ACTIVE keys that have no live
 * strategy behind them, rendered as "No strategy yet" placeholder rows.
 *
 * All three reads are OWNER-SCOPED on the USER client (`user_id`/`owner_id`),
 * so RLS is a backstop rather than the only gate. `api_keys` MUST project
 * `API_KEY_USER_COLUMNS` — after migration 027 (SEC-005) any other projection
 * silently returns NULL for revoked columns on a user client.
 *
 * Error contract matches `getMyStrategies` (149 review WR-01): `null` on a
 * transient DB failure so the page renders its unavailable notice instead of
 * silently dropping the placeholder rows and the K sentence; `[]` stays the
 * honest empty-success. A placeholder row is never fabricated, and Sentry
 * keeps the ops signal.
 */
export async function getStrategylessActiveKeys(
  userId: string,
): Promise<StrategylessKey[] | null> {
  const supabase = await createClient();

  // `strategy_keys` (migration 20260710120000) is NOT present in the generated
  // `database.types.ts` — the types file predates the table and has not been
  // regenerated. Every other reader in the codebase filters on `strategy_id`
  // (a column name the type-checker resolves against some OTHER generated
  // table), which is why none of them hit this; an owner-scoped read cannot
  // dodge it. Narrow ONE builder to the exact shape used here rather than
  // widening the whole client, so the owner scope stays a literal
  // `.eq("owner_id", …)`. Regenerating database.types.ts is the real fix and is
  // logged as deferred (out of this plan's declared file scope).
  type StrategyKeyLinkRow = { strategy_id: string; api_key_id: string };
  const strategyKeysTable = (
    supabase as unknown as {
      from: (relation: "strategy_keys") => {
        select: (columns: string) => {
          eq: (
            column: string,
            value: string,
          ) => PromiseLike<{
            data: StrategyKeyLinkRow[] | null;
            error: { message: string } | null;
          }>;
        };
      };
    }
  ).from("strategy_keys");

  const [keysRes, strategiesRes, linksRes] = await Promise.all([
    supabase.from("api_keys").select(API_KEY_USER_COLUMNS).eq("user_id", userId),
    // `status` is projected so the archived filter is decidable in-memory.
    supabase.from("strategies").select("id, api_key_id, status").eq("user_id", userId),
    strategyKeysTable.select("strategy_id, api_key_id").eq("owner_id", userId),
  ]);

  const error = keysRes.error ?? strategiesRes.error ?? linksRes.error;
  if (error) {
    console.error(
      "[queries.getStrategylessActiveKeys] supabase error:",
      error.message ?? error,
    );
    captureToSentry(error, { tags: { op: "getStrategylessActiveKeys" }, level: "error" });
    return null;
  }

  // Trust-boundary guard, mirroring getUserApiKeys:2078-2101 — the DB column is
  // plain TEXT with no CHECK constraint, so a typo row would break downstream
  // EXCHANGE_DISPLAY lookups with `undefined`. Drop + escalate.
  const rows = (keysRes.data ?? []) as ApiKeyUserView[];
  const validKeys: ApiKeyUserView[] = [];
  let droppedRows = 0;
  for (const row of rows) {
    if (SUPPORTED_EXCHANGE_SET.has(row.exchange as SupportedExchange)) {
      validKeys.push(row);
    } else {
      droppedRows += 1;
    }
  }
  if (droppedRows > 0) {
    console.warn(
      "[queries.getStrategylessActiveKeys] dropped api_keys rows with unknown exchange",
      { userId, dropped: droppedRows },
    );
    captureToSentry(
      new Error(
        "[queries.getStrategylessActiveKeys] dropped api_keys rows with unknown exchange",
      ),
      {
        tags: {
          op: "getStrategylessActiveKeys",
          reason: "unknown_exchange_in_api_key_row",
        },
        extra: { userId, dropped: droppedRows },
        level: "warning",
      },
    );
  }

  return deriveStrategylessKeys(
    validKeys,
    (strategiesRes.data ?? []) as { id: string; api_key_id: string | null; status: string }[],
    linksRes.data ?? [],
  );
}

/**
 * Phase 149 (149-02) — the /my-strategies percentile helper.
 *
 * ONE published-universe fetch (I-2 ruling): returns the own-row map, the
 * published map computed from the SAME population via the SAME core, and the
 * population size — so the page never makes a second `getPercentiles` call.
 * `populationSize` is byte-equal to the old
 * `Object.keys(await getPercentiles()).length`, which is the N the comparison
 * copy on the page claims.
 */
export type OwnRowPercentiles = {
  ownMap: PercentileMap;
  publishedMap: PercentileMap;
  populationSize: number;
};

/**
 * Score the owner's OWN rows — drafts and private rows included — against the
 * PUBLISHED population, without ever joining them to it.
 *
 * ⚠️ security_requirement (d) + FOUNDER RULING / W-A 2026-08-05: own rows never
 * enter the population OTHER rows are scored against. The population query
 * below is the same un-scoped `withPublishedOnly(...)` shape `getPercentiles`
 * uses; an own row's value participates ONLY in its own self-inclusive score
 * (see percentile-core's header). So a draft is told "if published, this would
 * sit at Pnn" LITERALLY, and it cannot shift any public rank.
 *
 * Both `< 5` thresholds mirror `getPercentiles` exactly — including RANK-01's
 * gate: the second threshold counts RANKABLE rows (those passing
 * `isRankableAnalyticsRow`), not every row carrying an analytics embed. So the
 * page's Pnn presence and its "ranked against N strategies" copy flip together,
 * and the N it claims is the same honest denominator /discovery ranks against —
 * the page can never show a rank while claiming there is no comparison set, nor
 * count a dead `failed` row into the comparison set it names.
 *
 * The gate is applied to the SUBJECTS too, not only to the population: an own
 * row whose analytics are `failed`/`pending`/`computing` (or absent, which
 * arrives as EMPTY_ANALYTICS' `"pending"`) gets NO entry in `ownMap`, and the
 * page renders that as "no rank". A `failed` row can still carry a stale
 * sharpe/cagr from an earlier successful run, so without this the owner would
 * be shown a percentile computed from dead numbers — and, being gated out of
 * the population, scored as a NON-member of it. Hence: failed/stale analytics
 * can neither contribute to NOR receive a percentile.
 *
 * The gate reads `computation_status`, NOT published status — deliberately. A
 * DRAFT whose analytics are `complete` is still scored, because that is the
 * whole point of the own-row map: "if published, this would sit at Pnn".
 *
 * `getPercentiles` remains the discovery-surface caller; plan 04 calls ONLY
 * this helper.
 */
export async function getOwnRowPercentiles(
  ownRows: readonly {
    id: string;
    analytics: StrategyAnalytics;
    /** The strategy's class (`RankedStrategyRow` carries it): picks the record's annualisation convention. */
    asset_class?: string | null;
  }[],
): Promise<OwnRowPercentiles | null> {
  const supabase = await createClient();

  // RANK-01: same composition as getPercentiles — the gate column rides
  // ALONGSIDE the byte-frozen KPI list, never appended to it, and so do the four
  // 194 record aliases (PERCENTILE_SPAN_COLUMNS) beside `asset_class`.
  // Phase 277: the owner's percentile is scored against EVERY published strategy, paged by `id`
  // exactly as getPercentiles reads it (same select, same wrapper, fresh chain per page).
  const read = await readAllPages<PercentileSourceRow>({
    label: "queries.getOwnRowPercentiles",
    keyOf: (s) => s.id,
    fetchPage: (after, pageSize) => {
      let query = withPublishedOnly(supabase.from("strategies").select(percentileSelect()));
      if (after !== null) query = query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(pageSize) as unknown as PageResponse<PercentileSourceRow>;
    },
  });

  if (read.error) {
    const error = pagedReadError(read.error);
    console.error("[queries.getOwnRowPercentiles] supabase error:", error.message);
    captureToSentry(error, { tags: { op: "getOwnRowPercentiles" }, level: "error" });
    return null;
  }
  const strategies = read.data;
  if (strategies.length < 5) return null;

  const populationRows: { id: string; analytics: Record<string, number | null> }[] = [];
  for (const s of strategies) {
    const a = extractAnalytics(s.strategy_analytics);
    if (!a) continue;
    // RANK-01: the SAME shared gate getPercentiles uses — deliberately the one
    // helper and not a local predicate, so the owner surface and the public
    // surface can never disagree about who is in the comparison set.
    if (!isRankableAnalyticsRow(a)) continue;
    // Phase 252: the SAME options-book skip getPercentiles applies, for the same reason.
    if (isOptionsCashWalletReason(effectiveListFlag(a, "mtm_gated_reason"))) continue;
    // 194 D-11 / D-15: the SAME helper getPercentiles applies, so a published row that
    // fails the total-record minimum neither ranks nor counts for the five annualised
    // metrics here either, and an own row that is also published (resolved below by
    // identity) is scored as this already-gated row.
    populationRows.push({
      id: s.id,
      analytics: withholdShortRecordRanks(
        kpiRecord(a as unknown as Record<string, unknown>),
        percentileRecord(s.asset_class, a, s.id),
      ),
    });
  }

  if (populationRows.length < 5) return null;

  // Identity dedupe (W-A) is REFERENCE equality in the core, so an own row that
  // is ALSO published must be handed to the scorer as the very population row
  // it already is — otherwise a fresh copy of it would be appended to its own
  // denominator and the founder would see one rank on /my-strategies and a
  // different one on /discovery for the same published strategy.
  const populationById = new Map(populationRows.map((r) => [r.id, r]));
  const ownSubjects = ownRows
    // RANK-01, subject side: the SAME gate the population is built with. A row
    // that may not CONTRIBUTE a rank may not RECEIVE one either — otherwise a
    // `failed` row's stale KPIs would be scored against a population it was
    // just excluded from, i.e. as a non-member, and shown to its owner as a
    // real percentile. Rows dropped here simply have no `ownMap` entry, which
    // /my-strategies already renders as "no rank".
    // Phase 252: a subject `shapeRowAnalytics` blanked for the options-book withhold receives no
    // percentile either (its shaped analytics carries the marker), judged in the same callback so no
    // second rankability call is added.
    .filter((r) => isRankableAnalyticsRow(r.analytics) && !r.analytics.headline_withheld_cause)
    .map(
      (r) =>
        populationById.get(r.id) ?? {
          id: r.id,
          // 194 D-11 / D-15, subject side: a draft or private row whose TOTAL record fails
          // the minimum is told no rank for the five annualised metrics, exactly as a
          // published one is. Its record comes from its own shaped analytics (series_start,
          // series_end, headline_since, record_observations: `shapedRecordScalars`) and the
          // strategy's `asset_class`. A row that carries none of them keeps its ranks.
          analytics: withholdShortRecordRanks(
            kpiRecord(r.analytics as unknown as Record<string, unknown>),
            percentileRecord(r.asset_class, r.analytics, r.id),
          ),
        },
    );

  const publishedMap = scoreAgainstPopulation(populationRows, populationRows);

  return {
    ownMap: scoreAgainstPopulation(ownSubjects, populationRows),
    publishedMap,
    populationSize: Object.keys(publishedMap).length,
  };
}

export async function getPopulatedCategorySlugs(): Promise<string[]> {
  const supabase = await createClient();

  // Phase 277: the slug set over EVERY published strategy, past PostgREST's 1000-row cap, paged by
  // `id` (anon holds column SELECT on `strategies.id`; the projection adds nothing else). A slug
  // carried only by rows past the first 1000 must still be listed, and a failed page takes the
  // throw below rather than yielding the slugs of a prefix.
  const read = await readAllPages<{ id: string }>({
    label: "queries.getPopulatedCategorySlugs",
    keyOf: (s) => s.id,
    fetchPage: (after, pageSize) => {
      let query = withPublishedOnly(
        supabase.from("strategies").select("id, discovery_categories!inner(slug)"),
      );
      if (after !== null) query = query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(pageSize) as unknown as PageResponse<{ id: string }>;
    },
  });

  // NEW-C03-06 / Phase 208 D-02: a read error is logged, captured to Sentry and
  // THROWN through the shared `failAnonRead` contract, so `/browse` can tell an
  // outage from an empty catalogue. Both callers already catch (the dashboard
  // layout keeps its nav hint undefined; `getBrowseCategories` reports the error
  // state). Two side effects: the Sentry tags now carry `code`, and the thrown
  // message embeds `error.message` exactly as the three anonymous readers
  // already do (scrubbing raw PostgREST detail at the capture boundary is
  // Phase 209's scope).
  if (read.error) failAnonRead("getPopulatedCategorySlugs", "published", pagedReadError(read.error));
  const data = read.data;

  const slugs = new Set<string>();
  for (const row of data) {
    const raw = (row as Record<string, unknown>).discovery_categories;
    const cats = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const cat of cats) {
      const slug = (cat as Record<string, unknown>)?.slug;
      if (typeof slug === "string") slugs.add(slug);
    }
  }
  return Array.from(slugs);
}

const PUBLIC_ANALYTICS_COLUMNS = "cumulative_return, cagr, volatility, sharpe, sortino, calmar, max_drawdown, max_drawdown_duration_days, six_month_return, sparkline_returns, computation_status, computed_at, trades_fetched_at";

/** The ONLY strategy_verifications fields that may reach a public client. */
export type PublicVerificationSignal = {
  trust_tier: string | null;
  status: string | null;
};

/**
 * Read the PUBLIC verification signal — `trust_tier` + `status` ONLY — for a
 * set of strategies, keyed by strategy_id (latest verification per strategy).
 *
 * Phase 126 (FACTSHEET-01, founder decision "Option B"). ROOT CAUSE this fixes:
 * `strategy_verifications` RLS grants SELECT to the OWNER only (+ an app-role
 * admin, + service_role) — there is deliberately NO public-read policy, because
 * the table carries verification internals (wizard_session_id, flow_type,
 * source, …) we do NOT expose. Consequently the old RLS-scoped nested embed
 * (`strategy_verifications (...)` on a `createClient()` query) returned ZERO
 * rows for every NON-owner viewer — anonymous public AND admin — so `trust_tier`
 * projected as `null` and the `api_verified` badge silently vanished on the
 * public factsheet even though the strategy is published and the badge is
 * public provenance (repro pinned in 126-01-SUMMARY; the page returned 200, it
 * never threw).
 *
 * Phase 126-04 (hardening): the deliberate, column-scoped exposure is now a DB
 * primitive — the `get_published_trust_signals(uuid[])` SECURITY DEFINER
 * function (migration 135). Correct BY CONSTRUCTION: its RETURNS TABLE signature
 * `(strategy_id, trust_tier, status)` is the column allow-list (verification
 * internals are structurally unreachable), its `WHERE strategies.status =
 * 'published'` is the published-gate, and its pinned search_path lets anon read
 * the signal WITHOUT any RLS widening — so this helper calls it via a NORMAL
 * server client (anon/authenticated hold EXECUTE; no service-role client, no
 * `createAdminClient`). This is the SINGLE typed public-signal reader; the two
 * allocations-subsystem members (returns route + watchlist-read) route through
 * it too, so a logged-in non-owner never sees LESS trust signal than an anon.
 *
 * Fail-soft (there is no SSR throw to catch here, so no error boundary is
 * warranted — YAGNI): any read error → the strategy is simply absent from the
 * map → `trust_tier` stays `null` → the badge hides and the page still renders
 * 200. It never invents a tier (no-invented-data).
 */
export async function readPublicVerificationSignals(
  strategyIds: readonly string[],
): Promise<Map<string, PublicVerificationSignal>> {
  const byStrategy = new Map<string, PublicVerificationSignal>();
  const ids = Array.from(new Set(strategyIds.filter(Boolean)));
  if (ids.length === 0) return byStrategy;

  try {
    const supabase = await createClient();
    // Correct-by-construction: the DB function is the trust boundary. It returns
    // ONLY (strategy_id, trust_tier, status) for PUBLISHED strategies, most
    // recent per strategy. No table read here — no SELECT list to widen, no
    // service-role client. anon/authenticated hold EXECUTE (migration 135).
    const { data, error } = await supabase.rpc("get_published_trust_signals", {
      p_strategy_ids: ids,
    });

    if (error) {
      // This helper is the SINGLE trust-signal reader behind five surfaces
      // (factsheet, browse, discovery, returns drawer, watchlist). A systemic
      // RPC failure — anon EXECUTE revoked on get_published_trust_signals, the
      // migration rolled back, the fn renamed — blanks EVERY badge at once, so
      // log to the console FIRST (captureToSentry swallows transport failures;
      // the caller owns the console log) and page at `error`, not `warning`.
      console.error(
        "[readPublicVerificationSignals] get_published_trust_signals RPC failed — all trust badges hidden:",
        error,
      );
      captureToSentry(error, {
        tags: { op: "readPublicVerificationSignals" },
        level: "error",
      });
      return byStrategy;
    }

    // The function already returns the latest row per strategy (DISTINCT ON);
    // the `has` guard is a defensive keep-first belt-and-suspenders.
    for (const row of (data ?? []) as {
      strategy_id: string;
      trust_tier: string | null;
      status: string | null;
    }[]) {
      if (!byStrategy.has(row.strategy_id)) {
        byStrategy.set(row.strategy_id, {
          trust_tier: row.trust_tier ?? null,
          status: row.status ?? null,
        });
      }
    }
  } catch (err) {
    console.error(
      "[readPublicVerificationSignals] unexpected error — all trust badges hidden:",
      err,
    );
    captureToSentry(err, {
      tags: { op: "readPublicVerificationSignals" },
      level: "error",
    });
  }

  return byStrategy;
}

/**
 * Phase 170.6.1 / DISCOVERYPHONE (SC-2, D-04) — the exchange each PUBLISHED
 * strategy's trades come from: its API key's venue (plan 01's
 * `get_published_trade_venues(uuid[])` SECURITY DEFINER function).
 *
 * WHY A FUNCTION AND NOT A TABLE READ. Anon cannot read `api_keys`, and the
 * Discovery list is anonymous. The function is the trust boundary: its
 * `RETURNS TABLE (strategy_id, exchange)` is the column allow-list (the key id
 * is structurally unreachable) and its `status = 'published'` predicate is the
 * published-gate. So this reader uses the REQUEST client (anon or the signed-in
 * viewer, both hold EXECUTE) and never `createAdminClient`: a service-role read
 * on a public page would turn any bug here into a cross-tenant disclosure
 * (T-170.6.1-15).
 *
 * Returns distinct LOWERCASE codes per strategy, in no particular order.
 * Display ordering is the badge's, by label (orchestrator O-1), because the
 * label is what a reader sees and the code order is an implementation detail.
 *
 * Fail-soft but LOUD (T-170.6.1-17), the `readPublicVerificationSignals` shape,
 * and UNAVAILABLE is a distinct answer from EMPTY (review WR-01, SFH-2): a
 * failure (the function renamed, anon EXECUTE revoked, the migration rolled
 * back, a payload that is not the expected row list) returns `null`, which the
 * caller turns into `tradeVenuesUnavailable` on every row so the badge shows a
 * muted "Venue unavailable" placeholder (D-10). An empty map means "read fine, these strategies have no key"
 * (CSV or demo), which keeps the listed exchange (D-05). The page still
 * renders either way (a display label does not earn an error boundary). The
 * console is written FIRST (`captureToSentry` swallows transport failures) and
 * Sentry is paged at `error`, ONCE per call and never per row (SFH-1).
 *
 * A partially malformed payload (some rows without `strategy_id` or
 * `exchange`) is logged and captured once with the dropped count; the rows
 * that are well formed still label. A payload whose rows ALL fail the shape
 * check is wholly malformed (the column was renamed), so it is unavailable.
 */
async function readPublishedTradeVenues(
  strategyIds: readonly string[],
): Promise<Map<string, string[]> | null> {
  const byStrategy = new Map<string, string[]>();
  const ids = Array.from(new Set(strategyIds.filter(Boolean)));
  if (ids.length === 0) return byStrategy;

  const reportFailure = (message: string, err: unknown, extra?: Record<string, unknown>) => {
    console.error(`[readPublishedTradeVenues] ${message}`, err);
    captureToSentry(err, {
      tags: { op: "readPublishedTradeVenues" },
      ...(extra ? { extra } : {}),
      level: "error",
    });
  };

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_published_trade_venues", {
      p_strategy_ids: ids,
    });

    if (error) {
      reportFailure(
        "get_published_trade_venues RPC failed — Discovery rows show no venue label:",
        error,
      );
      return null;
    }

    if (data != null && !Array.isArray(data)) {
      reportFailure(
        "get_published_trade_venues returned a payload that is not a row list — Discovery rows show no venue label:",
        new Error("get_published_trade_venues returned a non-array payload"),
        { payloadType: typeof data },
      );
      return null;
    }

    const rows = (data ?? []) as {
      strategy_id?: string | null;
      exchange?: string | null;
    }[];
    let dropped = 0;
    for (const row of rows) {
      const venue =
        typeof row?.exchange === "string" ? row.exchange.trim().toLowerCase() : "";
      if (!row?.strategy_id || !venue) {
        dropped += 1;
        continue;
      }
      const venues = byStrategy.get(row.strategy_id);
      if (!venues) byStrategy.set(row.strategy_id, [venue]);
      else if (!venues.includes(venue)) venues.push(venue);
    }

    if (dropped > 0) {
      const wholly = byStrategy.size === 0;
      reportFailure(
        `get_published_trade_venues returned ${dropped} of ${rows.length} malformed row(s) (missing strategy_id or exchange) —${wholly ? " Discovery rows show no venue label:" : " those rows are skipped:"}`,
        new Error("get_published_trade_venues returned malformed rows"),
        { droppedRows: dropped, totalRows: rows.length },
      );
      if (wholly) return null;
    }
  } catch (err) {
    reportFailure(
      "get_published_trade_venues read threw unexpectedly — Discovery rows show no venue label:",
      err,
    );
    return null;
  }

  return byStrategy;
}

/**
 * Anonymous visitors reach this through /factsheet/[id]/tearsheet, so the strategies half
 * of the select is `STRATEGY_PUBLIC_COLUMNS`: anon will hold no SELECT on `api_key_id`
 * (Phase 170.6.1.1), so this projection must never become a wildcard again.
 *
 * 2026-12-14 (Phase 285.1 D-04): the row is read with `STRATEGY_PUBLIC_COLUMNS`, which no
 * longer carries `aum` (anon will hold no SELECT on it), so the row type omits it too:
 * reading `aum` off this row is a compile error (ARM-5 in `api-key-id-compile-guard.test.ts`).
 *
 * Phase 305: `user_id` is selected for the manager lookup and removed from `strategy`. It is
 * returned apart, as `ownerUserId`, for the tear sheet's server-side AUM check only; never
 * pass it to a client component.
 */
export async function getFactsheetDetail(strategyId: string): Promise<{
  strategy: Omit<PublicStrategy, "aum"> & { discovery_categories?: { slug: string } | null };
  analytics: StrategyAnalytics;
  manager: ManagerIdentity | null;
  disclosureTier: DisclosureTier;
  ownerUserId: string;
} | null> {
  // A malformed id is "no such strategy" (a 404), never an outage: strategies.id is
  // uuid, so querying it would answer 22P02 and page Sentry on every probe.
  if (!isUuid(strategyId)) return null;
  const supabase = await createClient();

  const { data: row, error } = await withPublishedOnly(
    supabase
      .from("strategies")
      .select(
        `${STRATEGY_PUBLIC_COLUMNS}, user_id, strategy_analytics (${PUBLIC_ANALYTICS_COLUMNS}, monthly_returns, metrics_json), discovery_categories (slug)`,
      )
      .eq("id", strategyId),
  )
    .single<Omit<PublicStrategy, "aum"> & { user_id: string; discovery_categories: { slug: string } | null; strategy_analytics: { daily_returns?: unknown; computed_at: string | null; computation_status: string | null; monthly_returns?: unknown; metrics_json?: unknown } | null }>();

  // PGRST116 = .single() found no published row: the legitimate not-found.
  // Anything else (42501 after the ANONKEYID grants, timeout, 5xx) is an outage.
  if (error && error.code !== "PGRST116") failAnonRead("getFactsheetDetail", strategyId, error);
  if (!row) return null;
  const { user_id: ownerUserId, ...strategy } = row;

  const analytics = extractAnalytics(strategy.strategy_analytics);
  if (!analytics) return null;

  // STALE-01 — the tearsheet is the widest single-strategy metric surface in
  // the app (hero grid, detail grid, the `metrics_json` VaR/CVaR/best/worst
  // block and the monthly-returns heatmap) and it is PUBLIC: /factsheet/[id]/
  // tearsheet sits in PUBLIC_ROUTES so a cap-intro recipient can open it
  // without a login. Its PDF wrapper already refuses a non-computed strategy
  // with a 400, but the wrapper only guards the door it owns — the HTML page it
  // screenshots is directly reachable and had no gate at all, so the numbers
  // the PDF withheld were served in full to anyone with the URL. Shaping here
  // closes the page and the wrapper's side door with one predicate. Nulling
  // `metrics_json` and `monthly_returns` (EMPTY_ANALYTICS holds both as null)
  // is what empties the heatmap and the VaR block; the surrounding sections
  // already hide themselves on a null.
  const shapedAnalytics = shapeRowAnalytics(analytics, strategyId);

  const disclosureTier = readDisclosureTier(strategy);
  const manager = await loadManagerIdentity({ user_id: ownerUserId }, disclosureTier);

  return {
    strategy,
    analytics: shapedAnalytics,
    manager,
    disclosureTier,
    ownerUserId,
  };
}

export async function getUserPortfolios(): Promise<PortfolioWithCount[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: portfolios, error } = await supabase
    .from("portfolios")
    .select("*, portfolio_strategies(strategy_id)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  // NEW-C03-07: mirror getRealPortfolio (L1161) — log + throw so the error
  // boundary fires instead of rendering "create your first portfolio" for a
  // user who has portfolios. A transient outage/RLS/schema-drift on the
  // portfolios table was previously indistinguishable from "no portfolios."
  if (error) {
    console.error("[queries.getUserPortfolios] supabase error:", error.message ?? error);
    throw new Error(`getUserPortfolios failed: ${error.message ?? "unknown supabase error"}`);
  }
  if (!portfolios) return [];

  return portfolios.map((p) => ({
    id: p.id,
    user_id: p.user_id,
    name: p.name,
    description: p.description,
    created_at: p.created_at,
    is_test: p.is_test ?? false,
    strategy_count: Array.isArray(p.portfolio_strategies) ? p.portfolio_strategies.length : 0,
  }));
}

/**
 * audit-2026-05-07 M-0557 + L-0028: log non-PGRST116 errors so transient
 * RLS/network failures are distinguishable from "not found" in server logs.
 * Page UX still redirects either way.
 *
 * audit-2026-05-07 M-0557 follow-up: error→empty fallback is observable in
 * server logs/Sentry but indistinguishable in UI; full discriminated
 * return-shape refactor deferred to cross-cutting batch (touches
 * portfolios/[id]/page.tsx:283,466 + components/portfolio/AllocationTimeline.tsx:14).
 */
export async function getPortfolioDetail(portfolioId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("portfolios")
    .select("*")
    .eq("id", portfolioId)
    .single();
  if (error) {
    if (error.code !== "PGRST116") {
      console.error(
        "[queries.getPortfolioDetail] supabase error:",
        { portfolioId, code: error.code, message: error.message ?? error },
      );
      // audit-2026-05-07 M-0557 c9 round-2: console.error alone is insufficient;
      // captureToSentry ensures ops alerting fires.
      captureToSentry(error, {
        tags: { op: "getPortfolioDetail" },
        level: "error",
      });
    }
    return null;
  }
  return data as Portfolio;
}

/**
 * Verify the user owns the portfolio. Returns true if owned, false otherwise.
 * Use in API routes after auth check.
 */
export async function assertPortfolioOwnership(
  portfolioId: string,
  userId: string,
): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("portfolios")
    .select("id")
    .eq("id", portfolioId)
    .eq("user_id", userId)
    .maybeSingle();
  return data !== null;
}

/**
 * audit-2026-05-07 M-0557: destructure + log the supabase error so an
 * RLS / network failure is not silently re-rendered as "no strategies in
 * this portfolio". Empty array remains the on-error fallback so callers
 * keep the same shape (the dashboard switches to its empty state).
 *
 * audit-2026-05-07 M-0557 follow-up: error→empty fallback is observable in
 * server logs/Sentry but indistinguishable in UI; full discriminated
 * return-shape refactor deferred to cross-cutting batch (touches
 * portfolios/[id]/page.tsx:283,466 + components/portfolio/AllocationTimeline.tsx:14).
 */
export async function getPortfolioStrategies(portfolioId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("portfolio_strategies")
    // Phase 297 (2026-12-20): the `strategies (...)` embed no longer names `aum`; PR-3 refuses
    // `authenticated` that column and a named column fails the whole read (no caller today).
    .select(`
      *, strategies (id, name, status, strategy_types, supported_exchanges, start_date,
        strategy_analytics (cagr, sharpe, max_drawdown, volatility, cumulative_return, sparkline_returns, computed_at, computation_status, trades_fetched_at, returns_series, daily_returns, data_quality_flags)
      )
    `)
    .eq("portfolio_id", portfolioId)
    .order("added_at", { ascending: false });
  if (error) {
    console.error(
      "[queries.getPortfolioStrategies] supabase error:",
      { portfolioId, message: error.message ?? error },
    );
    // audit-2026-05-07 M-0557 c9 round-2: console.error alone is insufficient;
    // captureToSentry ensures ops alerting fires.
    captureToSentry(error, {
      tags: { op: "getPortfolioStrategies" },
      level: "error",
    });
  }
  return data ?? [];
}

/**
 * Phase 150 / OWN-03 — one of the caller's own-capital-marked strategies.
 *
 * The Holdings STRATEGIES panel is UNION-shaped (D-12-A): marked strategies ∪
 * strategies with an existing position. This type is the FIRST half — a
 * marked strategy that may have no `portfolio_strategies` row at all, which is
 * exactly why it cannot be expressed as a widening of the dashboard's
 * position-rooted embed.
 *
 * `strategy_analytics` reuses the dashboard payload's `Pick` so the adapter
 * reads the same scalar fields off both halves of the union with no cast.
 *
 * Review WR-01 — the series IS resolved for this payload (an API-ingested
 * strategy has `daily_returns = NULL` in the DB and its real track in
 * `returns_series`, so a raw-column reader strands every such row), but —
 *
 * Review round 3 E2 — the resolved series is CONSUMED SERVER-SIDE and never
 * emitted. This payload is handed straight to a `"use client"` tree
 * (page.tsx → AllocationsTabs → HoldingsTabPanel), so every field here is
 * serialized into the RSC flight payload on first paint. Its only consumer was
 * `computeMtd`, which reads ~31 days off the end of a potentially multi-year
 * series to produce ONE number — and a strategy that is both marked AND
 * positioned shipped that series TWICE, since `payload.strategies` carries the
 * same embed. So the server computes `mtd` here and neither `daily_returns` nor
 * the raw `returns_series` crosses the boundary for this panel.
 */
export interface OwnCapitalStrategy {
  id: string;
  name: string | null;
  codename: string | null;
  disclosure_tier: DisclosureTier;
  status: string | null;
  capital_ownership: CapitalOwnership | null;
  /**
   * Month-to-date return, computed SERVER-side by the shared `computeMtd` off
   * the resolved series. `null` when the strategy has no usable series — the
   * same value the client-side call produced, by construction: it is the same
   * function on the same input, not a reimplementation.
   */
  mtd: number | null;
  /**
   * 194 D-15 (2026-11-07): the strategy's TOTAL record, as three scalars computed
   * SERVER-side by `figureRecordScalars` and the ONLY record data that cross the RSC
   * boundary for this panel (no series, flags or metrics blob). `figure_span_days` is
   * the calendar span from the first to the last resolved return date (from
   * `headline_since` when chain-broken), `null` when the strategy has no dated series;
   * `figure_observations` is the stored `record_observations` count, `null` before the
   * recompute that writes it; `figure_crypto` is `annualizationPeriods(asset_class) === 365`.
   * `toStrategyRows` hands them to `gateAnnualized`, so the Holdings Sharpe is withheld
   * or marked `<1y` by the same rule as every other surface.
   */
  figure_span_days: number | null;
  figure_observations: number | null;
  figure_crypto: boolean;
  /**
   * 194.2 D-01: true when the record's dates could not be read (`figureRecord` marks it
   * `unreadable`). The same fact the lazy route serves as `figure_unreadable`; `gatedSharpe`
   * withholds the Holdings Sharpe on it, whatever the span and count say.
   */
  figure_unreadable: boolean;
  /**
   * Phase 252: `"options_cash_wallet"` when the strategy's stored figures are measured on the cash
   * wallet (the flags carry the options-book reason, judged on the effective generation), else
   * `null`. The same marker the returns route serves as `figure_withheld_by`; `gatedSharpe`
   * withholds the Holdings Sharpe on it and the Scenario composer's book leg withholds its CAGR
   * and Sharpe, each with the named sentence.
   */
  figure_withheld_by: typeof OPTIONS_CASH_WALLET_CAUSE | null;
  strategy_analytics: Pick<
    StrategyAnalytics,
    "cagr" | "sharpe" | "volatility" | "max_drawdown"
  > | null;
}

/**
 * 194 D-15 (2026-11-07): the three record scalars both Holdings producers emit
 * (`getOwnCapitalStrategies`, `getMyAllocationDashboard`), computed once here so the two
 * halves of the Holdings table cannot disagree about one strategy's record. `series` is
 * the placeholder-free RESOLVED series (date-ascending), read BEFORE any native-to-USD
 * conversion so a price outage cannot shorten a record. A present `headline_since` that is
 * not an ISO day is kept verbatim (194.2 D-01), so `figureRecord` marks the record
 * `unreadable`; it is never nulled or guessed. The record is judged by `figureRecord`, the
 * constructor every other surface uses.
 */
function figureRecordScalars(input: {
  series: ReadonlyArray<{ date: string }>;
  /**
   * 194.2 D-02: the stored curve's first date (`curveRecordStart`). Before G3-1 (a) (Phase 155.2
   * plan 15) a curve-derived series never carried day 0, so `series[0]` was the SECOND curve date;
   * it now carries day 0 and `series[0]` is this date, except for a curve at the writer cap. The
   * record starts at this one, as the factsheet and every SQL reader do. Null/absent: the series'
   * own first date (CSV-derived).
   */
  recordSeriesStart?: string | null;
  dataQualityFlags: unknown;
  recordObservations: unknown;
  assetClass: string | null | undefined;
  strategyId: string;
  /**
   * Phase 252: the options-book reason, read by the CALLER through `effectiveListFlag` so both
   * producers apply one generation rule. The producer judges it with `isOptionsCashWalletReason`
   * and nothing else.
   */
  mtmGatedReason?: unknown;
}): Pick<
  OwnCapitalStrategy,
  | "figure_span_days"
  | "figure_observations"
  | "figure_crypto"
  | "figure_unreadable"
  | "figure_withheld_by"
> {
  const { series, dataQualityFlags, recordObservations, assetClass, strategyId } = input;
  const seriesStartDate = input.recordSeriesStart ?? series[0]?.date ?? null;
  const since = (dataQualityFlags as { headline_since?: unknown } | null | undefined)
    ?.headline_since;
  const record = figureRecord({
    seriesStart: seriesStartDate,
    seriesEnd: series[series.length - 1]?.date ?? null,
    // 194.2 D-01 / WR-02: a present non-empty value is kept verbatim (as text) so a malformed one is flagged.
    headlineSince: since == null || since === "" ? null : String(since),
    observations: typeof recordObservations === "number" ? recordObservations : null,
    periodsPerYear: annualizationPeriods(assetClass),
  });
  // 194 R5 SFH-M3: reported at the producer, once per call, never from a render-time gate.
  if (record.unreadable) {
    const seriesStart = seriesStartDate;
    const seriesEnd = series[series.length - 1]?.date ?? null;
    const headlineSince = since == null ? null : String(since);
    reportUnreadableOnce(`figureRecordScalars|${strategyId}|${seriesStart}|${seriesEnd}|${headlineSince}`, () =>
      captureToSentry(new Error("holdings figure record unreadable: a series date is not a date"), {
        tags: { op: "figureRecordScalars", reason: "figure-record-unreadable" },
        level: "error",
        extra: { strategyId, seriesStart, seriesEnd, headlineSince },
      }),
    );
  }
  return {
    figure_span_days: record.spanDays,
    figure_observations: record.observations,
    figure_crypto: record.crypto,
    figure_unreadable: record.unreadable === true,
    figure_withheld_by: isOptionsCashWalletReason(input.mtmGatedReason) ? OPTIONS_CASH_WALLET_CAUSE : null,
  };
}

/**
 * Phase 150 / OWN-03 — the caller's own-capital-marked, non-archived
 * strategies: everything the Holdings panel may offer an `Allocate…` action
 * for, whether or not money is behind it yet.
 *
 * The `.eq("user_id", userId)` tenant gate is kept INLINE with the query (the
 * `match_decisions` fan-out convention at :3752-3757) so a reviewer cannot
 * accidentally drop it while editing the projection — this feeds a money
 * surface, and a missing owner filter would offer another allocator's
 * strategies as allocatable.
 *
 * `capital_ownership` is filtered through the imported `OWN_CAPITAL` constant
 * rather than an inline string. The phase gate greps this file for the raw
 * mark value and expects ZERO occurrences, so the value is deliberately not
 * spelled anywhere here — including in this comment, which the grep also
 * reads (the 140.2-08 / Plan-02 self-matching-comment lesson). A second
 * spelling of the domain is the drift `capital-ownership.ts` exists to
 * prevent (T-150-07).
 *
 * The `strategy_analytics` embed carries BOTH `daily_returns` AND
 * `returns_series`. A bare `daily_returns` reader strands every API-ingested
 * strategy at `[]` — the repo-wide phase-147 sweep
 * (`phase-147-series-resolution-guards.test.ts:204`) fails the build on a
 * single-column select here.
 *
 * Review WR-01 — selecting both columns is necessary but NOT sufficient: the
 * rows are mapped through `resolveDailyReturnSeries` below. Returning the raw
 * rows satisfied the grep while leaving the MTD column blank for every
 * marked-but-unallocated API-key strategy — this phase's primary persona, since
 * the capital question is asked at key-add.
 *
 * Review round 3 E2 — the resolved series is REDUCED here (`computeMtd`) and
 * dropped; the payload carries the scalar. Both series columns stay in the
 * SELECT — that is the input the resolution needs, and the phase-147 sweep
 * greps this select, not the return shape.
 *
 * Error contract mirrors `getMyStrategies`: `null` on a transient DB/RLS
 * failure — never `[]` — so a caller can distinguish "nothing marked yet"
 * (empty success) from "fetch failed" and avoid rendering a definitive
 * empty state to an owner who HAS marked strategies.
 */
export async function getOwnCapitalStrategies(
  userId: string,
): Promise<OwnCapitalStrategy[] | null> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("strategies")
    .select(
      `
      id,
      name,
      codename,
      disclosure_tier,
      status,
      capital_ownership,
      asset_class,
      strategy_analytics (
        daily_returns,
        cagr,
        sharpe,
        volatility,
        max_drawdown,
        returns_series,
        data_quality_flags,
        computed_at,
        record_observations:metrics_json->record_observations
      )
      `,
    )
    .eq("user_id", userId)
    .eq("capital_ownership", OWN_CAPITAL)
    .neq("status", "archived");

  if (error) {
    console.error(
      "[queries.getOwnCapitalStrategies] supabase error:",
      error.message ?? error,
    );
    captureToSentry(error, {
      tags: { op: "getOwnCapitalStrategies" },
      level: "error",
    });
    return null;
  }

  // Phase 164.6.6.2.1 D-11 (T-164.6.6.2.1-15): the own-capital MTD is in USD,
  // like the positioned half of the same table (`getMyAllocationDashboard`
  // converts its series before `toStrategyRows` reduces it), so one strategy no
  // longer reads a USD MTD while allocated and an unlabelled BTC MTD while not.
  // The BTC closes are read ONCE, and only when some row carries a native unit,
  // so a USD-only list costs no extra read. `null` is "no price source", never
  // a flat account: a native row then has no MTD (D-02), not the BTC figure.
  const analyticsOf = (row: unknown) => {
    const raw = (row as Record<string, unknown>).strategy_analytics;
    return (Array.isArray(raw) ? raw[0] : raw) as
      | Record<string, unknown>
      | null
      | undefined;
  };
  const nativeUnitOf = (a: Record<string, unknown> | null | undefined) =>
    parseReturnsUnit(
      (a?.data_quality_flags as { native_unit?: unknown } | null | undefined)
        ?.native_unit,
    );
  const bookHasNativeUnit = (data ?? []).some(
    (row) => nativeUnitOf(analyticsOf(row)) !== null,
  );
  const btcCloses = bookHasNativeUnit ? await readBtcCloses(supabase) : null;
  if (bookHasNativeUnit && btcCloses === null) {
    console.error(
      "[queries.getOwnCapitalStrategies] BTC closes unavailable; native-unit rows get no MTD (no price, nothing invented)",
    );
  }

  // Review WR-01 — resolve the series HERE, server-side, so an API-ingested
  // strategy (daily_returns NULL, track in returns_series) is not stranded.
  // Review round 3 E2 — and REDUCE it here too: `computeMtd` is the shared
  // adapter function, called rather than copied, so the number is identical to
  // the one the client used to produce. Both series columns are then dropped
  // (the `_dr` / `_rs` destructure, extending the :3988 idiom) — neither
  // crosses the RSC boundary.
  // PostgREST returns a one-to-one embed as an object but a one-to-many embed
  // as an array; the dashboard path (:3941) tolerates both and so does this.
  return (data ?? []).map((row) => {
    // 194 D-15: `asset_class` is selected ONLY to decide `figure_crypto`; it is
    // dropped here so the payload carries exactly the fields the type declares.
    const { asset_class: assetClass, ...rowObj } = row as unknown as Record<
      string,
      unknown
    >;
    const analyticsObj = analyticsOf(rowObj);

    let strategy_analytics: OwnCapitalStrategy["strategy_analytics"] = null;
    let mtd: number | null = null;
    let record = figureRecordScalars({
      series: [],
      dataQualityFlags: null,
      recordObservations: null,
      assetClass: assetClass as string | null | undefined,
      strategyId: String(rowObj.id),
    });
    if (analyticsObj) {
      // 164.6.6.2.2 D-05: `data_quality_flags` is selected ONLY so the curve is
      // read by the row's own method; the raw blob is stripped like the series
      // columns, so it never crosses the RSC boundary (T-111-03).
      const {
        returns_series: _rs,
        daily_returns: _dr,
        data_quality_flags: _dqf,
        // 194 D-15: read below for `figure_observations`, then dropped like the flags.
        record_observations: _ro,
        // Phase 252: selected ONLY so a bound `last_success_snapshot` can apply to the reason below;
        // dropped so the payload shape is unchanged (MT5 parity surfaces share this projection).
        computed_at: _ca,
        ...analyticsRest
      } = analyticsObj;
      // Phase 164.6.6.2.1 D-11: the MTD below is in USD for a native-unit row,
      // like the positioned half (`getMyAllocationDashboard`), so the table's two
      // halves agree. The unit is parsed from the flags BEFORE they are dropped.
      const returns_unit = nativeUnitOf(analyticsObj);
      const dqf = analyticsObj.data_quality_flags;
      // 194 D-15: the placeholder-free resolved series, read BEFORE any USD
      // conversion, so it is both the non-native MTD input and the record's span.
      const resolved = resolveDailyReturnSeries(
        analyticsObj.daily_returns,
        analyticsObj.returns_series,
        curveMethodFromFlags(dqf),
      );
      record = figureRecordScalars({
        series: resolved,
        recordSeriesStart: curveRecordStart(analyticsObj.daily_returns, analyticsObj.returns_series),
        dataQualityFlags: dqf,
        recordObservations: analyticsObj.record_observations,
        assetClass: assetClass as string | null | undefined,
        strategyId: String(rowObj.id),
        // Phase 252 (review SFH-HIGH-1): the projection carries `computed_at`, so a snapshot bound to
        // it applies and the reason resolves on the EFFECTIVE flags generation, as in
        // `getMyAllocationDashboard`. `computed_at` is stripped above, so the payload shape is unchanged.
        mtmGatedReason: effectiveListFlag(analyticsObj, "mtm_gated_reason"),
      });
      mtd = computeMtd(
        returns_unit != null
          ? // WR-02: absent days stay NaN placeholders so the day after a gap is
            // priced over its own interval, as in `getMyAllocationDashboard`.
            convertNativeReturnsToUsd(
              resolveDailyReturnSeries(
                analyticsObj.daily_returns,
                analyticsObj.returns_series,
                curveMethodFromFlags(dqf),
                true,
              ),
              returns_unit,
              btcCloses,
            )
          : resolved,
      );
      strategy_analytics =
        analyticsRest as OwnCapitalStrategy["strategy_analytics"];
    }

    return {
      ...rowObj,
      mtd,
      ...record,
      strategy_analytics,
    } as unknown as OwnCapitalStrategy;
  });
}

/**
 * audit-2026-05-07 M-0559: the previous shape
 * `{ latest, lastGood }: { ...|null, ...|null }` permitted the impossible
 * state `{ latest: null, lastGood: <row> }` — `lastGood` is the latest
 * complete row, so it cannot exist without `latest`. A discriminated union
 * makes the four logical cases (none / fresh / stale-with-fallback /
 * stale-no-fallback) explicit and the impossible state unrepresentable,
 * so `chooseAnalytics` can exhaustively pattern-match without an else-leg
 * that the reader has to verify is unreachable.
 */
export type PortfolioAnalyticsWithFallback =
  /** No analytics row exists for this portfolio yet (cold cache / new portfolio). */
  | { kind: "none" }
  /** Latest computation is complete — render directly. */
  | { kind: "fresh"; row: PortfolioAnalytics }
  /** Latest computation failed BUT a prior complete row exists — render lastGood + stale badge. */
  | { kind: "fallback"; latest: PortfolioAnalytics; lastGood: PortfolioAnalytics }
  /** Latest computation is computing OR failed and no prior complete row exists — render the latest row as-is. */
  | { kind: "latest_only"; latest: PortfolioAnalytics };

/**
 * Fetch the latest analytics row AND the latest row that successfully
 * completed. The dashboard uses this to show "stale fallback" data when the
 * most recent run failed: render last-good values with a stale badge instead
 * of an error card. Both queries run in parallel.
 */
export async function getPortfolioAnalyticsWithFallback(
  portfolioId: string,
): Promise<PortfolioAnalyticsWithFallback> {
  const supabase = await createClient();
  const [latestRes, completeRes] = await Promise.all([
    supabase
      .from("portfolio_analytics")
      .select("*")
      .eq("portfolio_id", portfolioId)
      .order("computed_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("portfolio_analytics")
      .select("*")
      .eq("portfolio_id", portfolioId)
      .eq("computation_status", "complete")
      .order("computed_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const latest = (latestRes.data ?? null) as PortfolioAnalytics | null;
  const lastGood = (completeRes.data ?? null) as PortfolioAnalytics | null;
  if (!latest) return { kind: "none" };
  if (latest.computation_status === "complete") return { kind: "fresh", row: latest };
  if (latest.computation_status === "failed" && lastGood) {
    return { kind: "fallback", latest, lastGood };
  }
  return { kind: "latest_only", latest };
}

/**
 * audit-2026-05-07 M-0557: destructure + log error so an RLS / network
 * failure on the alerts surface is not silently rendered as "no active
 * alerts" (a money-display contract — see PortfolioAlerts widget).
 *
 * audit-2026-05-07 M-0557 follow-up: error→empty fallback is observable in
 * server logs/Sentry but indistinguishable in UI; full discriminated
 * return-shape refactor deferred to cross-cutting batch (touches
 * portfolios/[id]/page.tsx:283,466 + components/portfolio/AllocationTimeline.tsx:14).
 */
export async function getPortfolioAlerts(portfolioId: string) {
  const supabase = await createClient();
  // Phase 277: EVERY unacknowledged alert of the portfolio, past PostgREST's 1000-row cap.
  // `portfolio_alerts_dedup_unacked` excludes `rebalance_drift` (migration 20260416125431), which
  // `portfolio_alerts_rebalance_drift_weekly` lets through once per (portfolio, strategy, week)
  // with no retention, so the unacknowledged set has no row bound. The read pages by `id` (the
  // server's newest-first order cannot be the page order of a keyset on `id`; alerts are written
  // while the list is read, which an offset would repeat or skip), and the newest-first contract
  // is restored in JS below. Each page rebuilds the chain from `.from(...)`.
  const read = await readAllPages<PortfolioAlert>({
    label: "queries.getPortfolioAlerts",
    keyOf: (a) => a.id,
    fetchPage: (after, pageSize) => {
      let query = supabase
        .from("portfolio_alerts")
        .select("*")
        .eq("portfolio_id", portfolioId)
        .is("acknowledged_at", null);
      if (after !== null) query = query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(pageSize) as unknown as PageResponse<PortfolioAlert>;
    },
  });
  if (read.error) {
    const error = pagedReadError(read.error);
    console.error(
      "[queries.getPortfolioAlerts] supabase error:",
      { portfolioId, message: error.message },
    );
    // audit-2026-05-07 M-0557 c9 round-2: console.error alone is insufficient;
    // captureToSentry ensures ops alerting fires.
    // A failed PAGE takes this same path and returns []: a prefix of the list is never shown.
    captureToSentry(error, {
      tags: { op: "getPortfolioAlerts" },
      level: "error",
    });
    return [] as PortfolioAlert[];
  }
  // Newest first: triggered_at descending, then id descending (a total order, so ties are stable).
  // The ISO strings PostgREST renders for one timestamptz column (UTC offset, fraction trimmed of
  // trailing zeros) order as the instants do, microseconds included, which a Date parse would lose.
  return [...read.data].sort((a, b) =>
    a.triggered_at === b.triggered_at
      ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
      : (a.triggered_at < b.triggered_at ? 1 : -1),
  );
}

/**
 * audit-2026-05-07 M-0557: destructure + log error so the manage-portfolio
 * event history surface distinguishes a transient fetch failure from
 * "no allocation events yet" in the server logs.
 *
 * audit-2026-05-07 M-0557 follow-up: error→empty fallback is observable in
 * server logs/Sentry but indistinguishable in UI; full discriminated
 * return-shape refactor deferred to cross-cutting batch (touches
 * portfolios/[id]/page.tsx:283,466 + components/portfolio/AllocationTimeline.tsx:14).
 */
export async function getAllocationEvents(portfolioId: string) {
  const supabase = await createClient();
  // Phase 277: EVERY event of the portfolio, past PostgREST's 1000-row cap. The log is append-only
  // with no retention, so it only grows. The read pages by `id` (the server's newest-first order
  // cannot be the page order of a keyset on `id`), and the newest-first contract is restored in JS
  // below. Each page rebuilds the chain from `.from(...)` (postgrest-js builders mutate in place).
  const read = await readAllPages<AllocationEvent>({
    label: "queries.getAllocationEvents",
    keyOf: (e) => e.id,
    fetchPage: (after, pageSize) => {
      let query = supabase.from("allocation_events").select("*").eq("portfolio_id", portfolioId);
      if (after !== null) query = query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(pageSize) as unknown as PageResponse<AllocationEvent>;
    },
  });
  if (read.error) {
    const error = pagedReadError(read.error);
    console.error(
      "[queries.getAllocationEvents] supabase error:",
      { portfolioId, message: error.message },
    );
    // audit-2026-05-07 M-0557 c9 round-2: console.error alone is insufficient;
    // captureToSentry ensures ops alerting fires.
    // A failed PAGE takes this same path and returns []: a prefix of the history is never shown.
    captureToSentry(error, {
      tags: { op: "getAllocationEvents" },
      level: "error",
    });
    return [] as AllocationEvent[];
  }
  // Newest first: event_date descending, then id descending (a total order, so ties are stable).
  return [...read.data].sort((a, b) =>
    a.event_date === b.event_date
      ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
      : (a.event_date < b.event_date ? 1 : -1),
  );
}

export async function getAllocatorAggregates(userId: string) {
  const supabase = await createClient();
  // F-05: destructure error from both fetches so DB failures don't silently
  // look like "user has no portfolios" or "analytics not yet computed".
  const { data: portfolios, error: portfoliosError } = await supabase
    .from("portfolios")
    .select("id, name, description, created_at")
    .eq("user_id", userId);

  if (portfoliosError) {
    console.error(
      "[queries.getAllocatorAggregates] portfolios fetch failed:",
      portfoliosError.message ?? portfoliosError,
    );
    throw new Error(
      `getAllocatorAggregates portfolios failed: ${portfoliosError.message ?? "unknown supabase error"}`,
    );
  }
  if (!portfolios?.length) return { portfolios: [], analytics: [] };

  // B19 (Internal Query Bounding): the latest-analytics-row-per-portfolio
  // selection now lives in a single SECURITY DEFINER RPC
  // (get_latest_portfolio_analytics_for_user, migration 20260531120000) that
  // does the DISTINCT ON in the DB and enforces ownership in SQL. This removes
  // three problems of the previous `.in("portfolio_id", portfolioIds)
  // .order("computed_at", desc).limit(500)` + app-side Map dedup:
  //   - limit(500) could truncate (one data-heavy portfolio starving others) —
  //     DISTINCT ON returns exactly one row per portfolio, so the cap is gone
  //     and the old F-08 truncation-vs-new-portfolio ambiguity is structurally
  //     eliminated;
  //   - the latest-per-portfolio dedup is no longer hand-rolled in app code;
  //   - scope is now enforced in SQL (portfolios.user_id = p_user_id), not by
  //     the two-query shape.
  // F-05 parity: throw on RPC error. The old analytics path only console.error'd
  // a failure, making a real DB error look like "analytics not yet computed".
  const { data: analytics, error: analyticsError } = await supabase.rpc(
    "get_latest_portfolio_analytics_for_user",
    { p_user_id: userId },
  );

  if (analyticsError) {
    console.error(
      "[queries.getAllocatorAggregates] portfolio_analytics rpc failed:",
      analyticsError.message ?? analyticsError,
    );
    throw new Error(
      `getAllocatorAggregates analytics failed: ${analyticsError.message ?? "unknown supabase error"}`,
    );
  }

  return { portfolios, analytics: (analytics ?? []) as PortfolioAnalytics[] };
}

// =========================================================================
// My Allocation (migrations 023, 025)
// =========================================================================
//
// v0.4.0 pivot: My Allocation is a Scenarios-style live view of the
// allocator's ACTUAL investments — each row is an investment they made
// by giving a team a read-only API key on their exchange account. The
// page reuses the scenario math library (src/lib/scenario.ts) to render
// the composite curve, KPI strip, and per-strategy list from real
// data. No Test Portfolios, no Favorites panel, no Save-as-Test. The
// what-if exploration surface is the scenario composer (/allocations?tab=scenario).

/**
 * Fetch the single real portfolio for the given user — the one row with
 * `is_test = false`. Migration 023 enforces at most one real portfolio
 * per user via a partial unique index, so this query is guaranteed to
 * return either exactly one row or null. Wrapped in React.cache() so
 * multiple server components in the same render tree deduplicate to
 * one DB call per request.
 *
 * audit-2026-05-07 G8.A.9 (P42): a Supabase error (RLS misconfig, network,
 * 500) collapsed to the same `null` that means "user has no real portfolio
 * yet", so transient infra failures presented as the empty-state
 * "connect your first exchange" prompt on a money-tracking surface. We
 * now log + throw on `error` and reserve `null` for the genuinely-absent
 * row — the upstream `error.tsx` boundary then surfaces a real failure
 * to the allocator and to Sentry instead of a misleading onboarding nudge.
 */
export const getRealPortfolio = cache(
  async (userId: string): Promise<Portfolio | null> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("portfolios")
      .select("*")
      .eq("user_id", userId)
      .eq("is_test", false)
      .maybeSingle();
    if (error) {
      console.error(
        "[queries.getRealPortfolio] supabase error:",
        error.message ?? error,
      );
      throw new Error(
        `getRealPortfolio failed: ${error.message ?? "unknown supabase error"}`,
      );
    }
    return (data ?? null) as Portfolio | null;
  },
);

/**
 * Everything the My Allocation page needs, fetched in one parallel
 * round of Supabase queries. `strategies` rows carry the
 * allocator-provided `alias` from migration 025 (nullable — UI falls
 * back to the canonical strategy name when unset) plus raw
 * `daily_returns` for the scenario math. `apiKeys` drives the
 * inline "Add Investment" / "Connected exchanges" section.
 */
import {
  REJECTION_REASONS,
  type BridgeOutcome,
  type RejectionReason,
} from "./bridge-outcome-schema";

/**
 * Phase 5 D-15 (revised) — allocator-scoped bridge_outcomes row with the
 * joined underperformer resolved via the nested FK hop
 * `match_decision_id -> match_decisions.original_strategy_id -> strategies`.
 * Top-level `replacement_strategy` is joined from `bridge_outcomes.strategy_id`.
 */
export type OutcomeRow = BridgeOutcome & {
  /**
   * FK to match_decisions(id). Nullable per migration 059 ON DELETE SET NULL —
   * in practice every outcome created via POST /api/bridge/outcome has a
   * non-null FK. When null, the UI renders em-dash for the Original column
   * (D-03 convention).
   */
  match_decision_id: string | null;
  /**
   * Derived from bridge_outcomes.strategy_id via strategies!fk embed. `closed` marks a
   * strategy this viewer cannot open (archived, not published): its factsheet is a 404.
   */
  replacement_strategy: { id: string; name: string; closed?: true } | null;
  /**
   * Resolved from bridge_outcomes.match_decision_id ->
   * match_decisions.original_strategy_id -> strategies(id, name) via
   * nested Supabase embed. Null when match_decision_id is null (theoretical
   * case; should not occur for outcomes created by the current POST route).
   */
  match_decision: {
    original_strategy: { id: string; name: string; closed?: true };
  } | null;
};

export interface MyAllocationDashboardPayload {
  portfolio: Portfolio | null;
  analytics: PortfolioAnalytics | null;
  strategies: Array<{
    strategy_id: string;
    current_weight: number | null;
    allocated_amount: number | null;
    alias: string | null;
    /**
     * F4b — when the strategy was onboarded into this portfolio
     * (`portfolio_strategies.added_at`, non-nullable). Drives the "Age"
     * column on the Holdings-tab strategy table.
     */
    added_at: string;
    /**
     * True when:
     *   - the allocator has a match_decisions row with decision='sent_as_intro' for this strategy, AND
     *   - no bridge_outcomes row exists for (allocator, strategy), AND
     *   - no active (non-expired) bridge_outcome_dismissals row exists.
     * The banner should only render when this is true (D-03).
     */
    eligible_for_outcome: boolean;
    /**
     * The existing bridge_outcomes row, if any. Non-null implies
     * eligible_for_outcome===false (the banner has already been actioned).
     */
    existing_outcome: BridgeOutcome | null;
    strategy: {
      id: string;
      /**
       * audit-2026-05-07 G8.A.2 (P35), narrowed by Phase 201 / D-17: redacted to
       * `null` server-side unless the viewer can see the strategy in discovery
       * (`isDiscoveryVisible`: published, or the viewer's own row). The read is
       * service-role, so the redaction has to happen at the query layer (not just
       * in the rendered DOM), and an unpublished strategy is never named (197
       * D-02), institutional tier included. Consumers must use `displayName` from
       * `@/lib/allocation-helpers` (which routes through
       * `displayStrategyName`) and tolerate `null`.
       */
      name: string | null;
      /** This viewer cannot open the strategy (archived, not published): its factsheet is a 404. */
      closed?: true;
      codename: string | null;
      disclosure_tier: DisclosureTier;
      strategy_types: string[];
      markets: string[];
      start_date: string | null;
      /**
       * F4b — the managing organization's display name, REDACTED to `null`
       * server-side for non-`institutional` rows (manager identity keeps its
       * tier rule; D-17 narrowed `name` above, not this field). Drives the "Manager" column;
       * the client falls through to `codename` when this is null.
       */
      organization_name: string | null;
      /**
       * #597 part 2 (BLEND-02) — the strategy's asset class
       * ('crypto' | 'traditional'), projected from the SSR select so the
       * wave-3 scenario composer's `addedStrategyMetadataLookup` can derive the
       * blend basis (`blendPeriodsPerYear`, √365 if any leg is crypto else √252)
       * for the actual-allocation KPI surfaces. Non-sensitive classification
       * enum already exposed on public factsheets (#597); no tier redaction.
       */
      asset_class?: string | null;
      /**
       * Phase 111 / CONSTIT-02 — the strategy's provenance trust tier, projected
       * from the most-recent `strategy_verifications` row (D-04: trust_tier lives
       * ONLY on strategy_verifications, never on `strategies`). `null` when the
       * strategy has no verification rows. Consumed by the wave-3 scenario
       * composer's `addedStrategyMetadataLookup` to render the per-row provenance
       * badge for book strategies. Non-sensitive — already public on factsheets /
       * watchlist. The DB `TrustTier` union stays 3-valued; the badge layer widens
       * to `ProvenanceTier` (adds `composite`) independently of this string.
       */
      trust_tier: string | null;
      /**
       * Phase 111 / CONSTIT-02 — server-coerced composite discriminator, strict
       * `data_quality_flags.composite === true` (T-111-04: malformed jsonb must
       * never read as composite). Drives the `composite` provenance badge variant.
       * The RAW `data_quality_flags` blob (degraded-member venue detail) is NEVER
       * shipped to the client — only this boolean projection (T-111-03).
       */
      is_composite: boolean;
      /**
       * Phase 164.6.6.2 (D-18, D-22) — the unit this strategy's OWN returns are
       * recorded in: `"BTC"` for a BTC-native account, `null` for USD (and for any
       * `native_unit` that is not a well-formed code, strictly coerced through
       * `parseReturnsUnit`). When set, `strategy_analytics.daily_returns` on this
       * row is the USD-CONVERTED series (the one blend input every composer, compare
       * and table consumer reads), while the scalar metrics beside it (cagr, sharpe,
       * volatility, max_drawdown) stay the strategy's own, in its own unit. The RAW
       * `data_quality_flags` blob is never shipped (T-111-03). Optional only so legacy
       * hand-built fixtures compile; `getMyAllocationDashboard` ALWAYS sets it.
       */
      returns_unit?: string | null;
      /**
       * SFH-1 (164.6.6.2 review) — true ONLY for a native-unit row that has a
       * series but whose USD conversion priced nothing (no BTC price source, or no
       * stored close covering any of its days), so `strategy_analytics.daily_returns`
       * is `[]` and the row is LEFT OUT of every blend. `series_state` cannot say
       * this: it is derived from the PRE-conversion series and reads "available".
       * False for a USD row and for a native row with no series (that absence is
       * `series_state`'s). Optional only so legacy hand-built fixtures compile;
       * `getMyAllocationDashboard` ALWAYS sets it.
       */
      native_unpriced?: boolean;
      /**
       * 188 D-07 (round 1, MEDIUM-4) — the days the tiny-base rule left out of this strategy's
       * stored series, parsed from `data_quality_flags.tiny_base_days` through
       * `readTinyBaseDays` (a malformed list reads as none). The scenario composer and the compare
       * panel carry it onto the book leg as `undefined_return_days`, so the engine sits the leg
       * out of those days instead of reading them as a flat 0%. Present only when non-empty;
       * days only, never an amount. The RAW flags blob is never shipped (T-111-03).
       */
      tiny_base_days?: string[];
      /**
       * The stored MT5 weekend marker (`weekend-market.ts`), carried onto the book leg for the
       * blend's risk clock. "open" for a strategy in a coin, whose USD series moves with the coin
       * every day. Present only when the strategy has one.
       */
      weekend_market?: WeekendMarket;
      /**
       * Phase 147 / SCEN-01 — what an EMPTY `strategy_analytics.daily_returns`
       * MEANS for this book row: a live job ("computing"), or genuine absence
       * ("empty"). Derived server-side by `deriveEmptySeriesState`, the SAME
       * single predicate the lazy /returns route uses — UI-SPEC §3 forbids a
       * second derivation table, so the composer's chip cannot disagree with
       * itself depending on which path supplied the leg. The RAW
       * `computation_status` column that feeds this is NEVER shipped (T-147-10);
       * only this three-valued presentation string crosses to the client.
       */
      series_state: SeriesState;
      /**
       * Phase 237 / FACT-02 (S8b) — true ONLY for a held re-run: a `pending` or
       * `computing` `strategy_analytics` row over a stored, non-composite success
       * result (`analyticsHold(row).updating`), so the figures on this row are the
       * last success's while a new run is in flight. The scenario composer prints
       * the quiet Updating line from it. The RAW `computation_status`,
       * `cumulative_return`, `computed_at` and flags blob that decide it NEVER ship
       * (T-147-10, T-111-03). Same meaning as the returns API's field and the
       * shaped list row's `analytics_updating`. Optional only so legacy hand-built
       * fixtures compile; `getMyAllocationDashboard` ALWAYS sets it.
       */
      analytics_updating?: boolean;
      /**
       * 194 D-15 (2026-11-07): the strategy's TOTAL record as three scalars, computed
       * SERVER-side by `figureRecordScalars` off the placeholder-free resolved series
       * (before any USD conversion) and the ONLY record data that cross the boundary
       * for the Holdings Sharpe gate: no series, flags or metrics blob is added.
       * Same meaning as on `OwnCapitalStrategy`, so a positioned row and a marked row
       * of one strategy get one verdict. Optional only so legacy hand-built fixtures
       * compile; `getMyAllocationDashboard` ALWAYS sets them.
       */
      figure_span_days?: number | null;
      figure_observations?: number | null;
      figure_crypto?: boolean;
      figure_unreadable?: boolean;
      /**
       * Phase 252: `"options_cash_wallet"` when the strategy's figures are measured on an options
       * book's cash wallet (judged on the effective flags generation), else `null`. Same meaning as
       * on `OwnCapitalStrategy`; the Scenario composer's book leg (`constituentFigure`) and the
       * Holdings Sharpe (`gatedSharpe`) withhold on it. Optional only so legacy hand-built fixtures
       * compile; `getMyAllocationDashboard` ALWAYS sets it.
       */
      figure_withheld_by?: typeof OPTIONS_CASH_WALLET_CAUSE | null;
      strategy_analytics: Pick<
        StrategyAnalytics,
        "daily_returns" | "cagr" | "sharpe" | "volatility" | "max_drawdown"
      > | null;
    };
  }>;
  // NEW-C03-09: widen the inline type to include all columns projected by
  // getUserApiKeys. The previous 8-field subset dropped disconnected_at,
  // sync_error, and last_429_at — the three columns that drive the
  // Disconnected/Reconnect UI, rate-limited cooldown countdown, and
  // sync-error messaging. Without them the revoked-key treatment silently
  // degraded (JSDoc on getUserApiKeys notes disconnected_at drives Reconnect).
  apiKeys: Array<{
    id: string;
    exchange: string;
    label: string;
    is_active: boolean;
    sync_status: string | null;
    last_sync_at: string | null;
    account_balance_usdt: number | null;
    created_at: string;
    /** Phase 06 / migration 066 — sanitised error message from the sync worker. */
    sync_error: string | null;
    /** Phase 06 / ISSUE-006 / migration 068 — last ccxt 429 timestamp. */
    last_429_at: string | null;
    /** Migration 075 — non-null = key is soft-disconnected; drives Reconnect UI. */
    disconnected_at: string | null;
    /** Phase 294: non-null = the key was deleted and kept as a tombstone. Optional so hand-built fixtures compile. */
    deleted_at?: string | null;
    /**
     * Phase 289 plan 07 (288 R6; UI-SPEC OI-9): the key's account unit, read by the
     * S2 Strategy cell's second line. Already projected by `getUserApiKeys`
     * (`API_KEY_USER_COLUMNS`); optional so hand-built fixtures compile.
     */
    account_currency?: string | null;
    /**
     * Phase 289 plan 07 (288 R6): the owner's include/exclude choice for a departed
     * key's history, read by the S3 history reasons. Already projected by
     * `getUserApiKeys`; optional so hand-built fixtures compile.
     */
    history_inclusion?: string | null;
    /**
     * Phase 289 plan 08 (BAUM-03; 288 S3): the account-identity columns
     * `departedHistoryInclusion` reads to decide a departed key's history (the S3
     * history reasons). Already projected by `getUserApiKeys`
     * (`API_KEY_USER_COLUMNS`); optional so hand-built fixtures compile. Absent reads as
     * "no identity", which the rule answers with `account_unknown`.
     */
    venue_account_id?: string | null;
    venue_server?: string | null;
    account_shared_with_api_key_id?: string | null;
    account_share_kind?: string | null;
  }>;
  alertCount: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    total: number;
  };
  /** Phase 5 D-15: full outcome history for the allocator, sorted created_at DESC, capped at 200 most-recent (Voice-D5). */
  outcomes: OutcomeRow[];
  /**
   * Phase 198 (SFH-5): the distinct strategy ids behind every `allocated`
   * outcome, read uncapped. `outcomes` above stops at 200 rows, so the Add
   * allocation flow's held set comes from here.
   */
  heldOutcomeStrategyIds?: string[];
  // ─────────────────────────────────────────────────────────────────────
  // Phase 07 / 07-03 extensions (VOICES-ACCEPTED f7 + f9)
  // ─────────────────────────────────────────────────────────────────────
  /**
   * Latest-asof-per-symbol collapse of `allocator_holdings` (Phase 06
   * table). Populated by the Phase 06 poll_allocator_positions cron.
   *
   * Phase 08 Plan 02: `api_key_id` is projected so HoldingsTable can
   * cross-reference the source key's current sync_status (for the
   * revoked-key strikethrough + amber chip treatment per MANAGE-02).
   * The join is done client-side against the `apiKeys` array that's
   * already on the dashboard payload — cheaper than widening this
   * projection with a nested `api_keys(sync_status)` Supabase join.
   */
  holdingsSummary: Array<{
    symbol: string;
    quantity: number;
    mark_price_usd: number | null;
    value_usd: number;
    venue: string;
    holding_type: "spot" | "derivative";
    api_key_id: string;
    // NEW-C03-10: these fields are now required-but-nullable (not optional).
    // The optionality existed only so legacy fixtures compiled, but it
    // collapsed "absent" vs "present-and-null" and forced `?? null` everywhere
    // on a money-display contract. The dashboard query selects them
    // unconditionally so production payloads always populate all three.
    // Legacy fixtures must supply explicit null values.
    //   - `side`: 'long'/'short' for derivatives, 'flat' for spot.
    //   - `entry_price`: CCXT entryPrice for derivatives; NULL for spot.
    //   - `unrealized_pnl_usd`: CCXT unrealizedPnl for derivatives; NULL
    //     for spot. THIS is the equity contribution for a derivative
    //     position — NOT `value_usd`, which is the notional contract size.
    side: "long" | "short" | "flat" | null;
    entry_price: number | null;
    unrealized_pnl_usd: number | null;
    /**
     * Phase 164.6.6.2.1 plan 17 (D-01, D-17, D-21). The unit `quantity` is
     * counted in, as the positions poll stored it (`allocator_holdings.quantity_unit`,
     * plan 01's column; plan 10 writes it for a native-unit account). NULL for
     * every USD-family row. Read through `parseReturnsUnit`, so a value that is
     * not a well-formed code is NULL here. The unit is never inferred from the
     * symbol or from the mark. Optional so the many legacy fixtures compile
     * (the same reason `asof` is); the dashboard read always sets it, and an
     * absent value reads as no unit.
     */
    quantity_unit?: string | null;
    /**
     * Phase 291 plan 03 (FX-03). How a euro-valued row was valued: the ECB rate
     * and its fixing day, as plan 291-02 stored them in
     * `allocator_holdings.raw_payload.price_basis`. Read through `readPriceBasis`,
     * so anything malformed is NULL. NULL for every row the backend did not mark
     * (a row written before 291 included): the Holdings tab then prints no basis.
     * The basis is never inferred from the symbol. Optional so legacy fixtures
     * compile (the reason `quantity_unit` gives).
     */
    price_basis?: PriceBasis | null;
    /**
     * Review C4 SFH-C4-08: the day this row's key read it (`allocator_holdings.asof`,
     * the key's own latest read under D-16). Open Positions dates a key's rows
     * when that day is older than the newest read. Optional so legacy fixtures
     * compile; the dashboard read always sets it.
     */
    asof?: string;
  }>;
  /**
   * The warm-up day count. Phase 176 (D-02, D-07): the day count of the drawn
   * derived equity curve (`equityDailyPoints.length`) when `equityHistoryState`
   * is `"ready"`, and `null` otherwise. KpiStrip warms up only when
   * `snapshotCount !== null && snapshotCount < 30 && !allKeysStale`, so the
   * 30-day countdown stays, counted on derived days. `null` (not 0) while the
   * history is rebuilding: a book whose history is held back must never read
   * "need 30 more days" over a history that may be years long (the D-15
   * state-driven rule of Phase 167.1.2). No legacy table is read for it.
   */
  snapshotCount: number | null;
  /** True when every active api_key's last_sync_at is older than 24h. Drives the stale KPI render + WarningBanner. */
  allKeysStale: boolean;
  /** Most recent `last_sync_at` across all active api_keys (ISO string) or null. */
  lastSyncAt: string | null;
  /** True when any active api_key has sync_status='syncing'. */
  hasSyncing: boolean;
  /**
   * The allocator $-equity curve (EquityCurve / DrawdownChart parallel-prop).
   * Phase 167.1.2 plan 11: the version-2 derived curve when `"ready"`, else
   * `[]`.
   */
  equityDailyPoints: DailyPoint[];
  /**
   * Phase 167.1.2 / D-06. Flow-neutral book returns from
   * `allocator_equity_derived.payload.returns` when the row is version 2,
   * mapped `{ date, value: r }`. Empty unless `equityHistoryState` is
   * `"ready"`. Factsheet KPIs and the Scenario own-book delta read this,
   * never ratios of `equityDailyPoints`.
   */
  equityDailyReturns: DailyPoint[];
  /**
   * Phase 169.4 plan 02 (SC3, D-09, D-69). The database BTC closes the
   * /allocations Overview builds its BTC comparator from, read through the
   * factsheet's own `readFactsheetBenchmark` over the book's dates
   * (`equityDailyReturns`), so the Overview and every factsheet read one series.
   *   - closes (`{ prices, through, dropped }`) when the history is `"ready"`;
   *   - `{ unavailable: true }` on a read error or when the read leaves nothing
   *     to compare (never the bundled fixture);
   *   - `null` while the history is rebuilding: no read is issued.
   * `getMyAllocationDashboard` ALWAYS assigns it. It is optional only so hand-
   * built payload literals elsewhere keep type-checking; every reader treats
   * `undefined` exactly as `null`.
   *
   * ⛔ NOT named `btcBenchmark`: `EquityChartWidget` receives this whole
   * payload and its schema already types that key as an array of daily points
   * (onInvalid "empty"), so this object under that key would blank every ready
   * Overview's equity curve. `EquityChartWidget.payload-contract.test.tsx` pins it.
   */
  btcBenchmarkPrices?: BenchmarkPricesOpt | null;
  /**
   * Phase 115.1 / BACKBONE-02, narrowed by Phase 167.1.2 plan 11 and reduced
   * to a single value by Phase 224 DEAD-03.
   *   - `"derived"`: a trustworthy, well-formed `payload.curve` was present.
   *     The DISPLAY series (`equityDailyPoints`) is that curve only when the
   *     row is also a version-2 returns series and the book is `"ready"`.
   *   - absent: no such curve. Snapshots are not rendered as the curve (plan 11
   *     removed that fallback), so there is no source to name. Absence is the
   *     observable result of the trust check while the book is rebuilding.
   *
   * The two-value union and its `"legacy"` value are gone. It was computed per
   * request and never persisted or cached, so no stored payload carries it.
   *
   * The only production reader is `EquityChart`'s provenance stamp, which
   * mounts in the `"ready"` branch only, where this is always `"derived"`.
   * Nothing reads it while the book is rebuilding. Review C3 SFH-C3-02 /
   * IN-02: plan 14 removed the Overview warm-up and Scenario disclosure
   * readers. Both now choose by `equityHistoryState` alone (D-15), and no
   * consumer may gate on this field again.
   */
  equityCurveSource?: "derived";
  /**
   * Phase 115.1 / RD-2. `computed_at` of the derived row when
   * `equityCurveSource === "derived"`, else null. Feeds the derived-path
   * provenance indicator (a muted freshness stamp); null without a derived curve.
   */
  derivedCurveComputedAt: string | null;
  /**
   * Phase 294 KEYREMOVAL (KEY-01, UI-SPEC S8.4). The raw `computed_at` of the
   * derived equity_curve row, refusal rows included (`derivedCurveComputedAt`
   * is null on those). Null with no row or a failed read. Optional only so
   * hand-built fixtures compile.
   */
  derivedRowComputedAt?: string | null;
  /**
   * Phase 294 (KEY-01). One line per disconnected, deleted or reconnected key
   * the figures do not include yet. `[]`: nothing pending. `null` (or absent):
   * a read failed, so the page says nothing. Optional for the same fixtures.
   */
  recomputeNotes?: RecomputeNoteLine[] | null;
  /**
   * Phase 167.1.2 / D-02 ("Hide it until correct"). Whether the allocator's
   * $-equity history may be shown. `"rebuilding"`: `equityDailyPoints` is
   * withheld (always `[]`) because both the legacy snapshot sum and the derived
   * curve can count one exchange account twice or read a no-sync day as zero,
   * so the curve and every ratio built from it are unreliable. Consumers render
   * an honest "being rebuilt" state instead and are fail-closed: every value
   * other than an explicit `"ready"` (a missing field, `null`, `""`, a state
   * added later) reads as `"rebuilding"`. `"ready"` requires a version-2
   * trustworthy series and a known account on every eligible ccxt key (sFOX
   * and MT5 exempt). A marked duplicate never blocks it from the key list
   * (Phase 183 D-01: the derive counts that account once). See
   * `equityHistoryReadiness`.
   */
  equityHistoryState: "rebuilding" | "ready";
  /**
   * Why `equityHistoryState` is not `"ready"`. Null when it is. One of
   * `duplicate_account`, `key_not_syncing`, `account_identity_pending`,
   * `awaiting_derivation`, `derivation_rejected`,
   * `shared_account_no_working_key`, `shared_account_history_truncated`
   * (review C2 round 3 R3-WR-03), `history_read_failed`.
   */
  equityHistoryRebuildReason: EquityHistoryRebuildReason | null;
  /**
   * Review C2 round 2 IN-04. When the reason is `key_not_syncing`, the ids of
   * the keys it is about (eligible, account unknown, failing to sync), so the
   * line can name the key when there is exactly one. `[]` under every other
   * reason. Optional so a payload built without it (a stale cache, a hand-built
   * fixture) renders the unnamed line rather than a wrong name.
   */
  equityHistoryNotSyncingKeyIds?: string[];
  /**
   * Review C4 SFH-C4-04. True when the history on screen (state "ready") left
   * out at least one departed account the history rule includes, because the
   * balance its history is measured from is gone. The derive raises the
   * benign `departed_history_unavailable` flag in the payload's `flags` and
   * still marks the curve trustworthy (job_worker.py); the Overview says so in
   * one line. The flag carries no count. False whenever the curve is not shown.
   * Optional so legacy fixtures compile; the producer always sets it.
   */
  departedHistoryUnavailable?: boolean;
  /**
   * Phase 235 HOLD-04. True when a native-unpriced marker read
   * (`native_unpriced:<key>`) failed on this load. The Holdings rows are KEPT
   * (a failed marker read must not blank the tab), so the latest figures may
   * include an account's earlier-day positions that the newest poll left
   * unpriced; the Overview says so in one note. Always set by
   * `getMyAllocationDashboard`, optional only so legacy fixtures compile.
   */
  holdingsUnpricedCheckFailed?: boolean;
  /**
   * Phase 164.6.6.2.1 plan 17 (D-09, D-20). The native-unit accounts the derive
   * left out of the dollar total because the BTC close for one of their days is
   * not stored yet (the writer's `native_unpriced_key_omitted` flag plus its
   * `unpriced_native_keys` list). Each entry is the owner's own key (id and
   * label from their key list) and the day the writer recorded, never a client
   * clock. `kind` says which fact the writer recorded (R2-WR-02): "dated" is
   * out of the total on `day`; "whole" is out of the total entirely (the writer
   * could not date it); "history" is out of interior days of the equity history
   * only, `holeDays` of them, while the account IS in the current total. `day`
   * is `null` for "whole" and "history": the account is still named, the note
   * states no date. Sorted ascending by label, one
   * entry per key (the earliest day if the writer listed a key twice). An entry
   * naming a key that is not the owner's is dropped, and the drop is logged. `[]` whenever the curve is not shown
   * (rebuilding) or nothing was omitted. Optional so legacy fixtures compile;
   * the producer always sets it.
   */
  unpricedNativeAccounts?: UnpricedNativeAccount[];
  /**
   * Phase 186 plan 08 (D-03, D-05, D-07, SC-4). The keys the stored total
   * stopped counting, or holds at their last complete read, named: the
   * compose's `failing_key_exits` list (plan 186-07) behind its benign flag
   * `failing_key_exited`. Each entry is the owner's own key (the trimmed label,
   * else its exchange), why it left the total ("sync_failing": its exchange key
   * is failing to sync; "read_incomplete": the latest read of its history came
   * back incomplete) and the last day the total counts it, or `null` when it
   * never counted. Sorted ascending by label, then key id. An entry that is not
   * well formed or names a key the owner does not hold is dropped, and the drop
   * is logged with counts only. `[]` whenever the curve is not shown
   * (rebuilding) or nothing exited. Optional so legacy fixtures compile; the
   * producer always sets it.
   */
  failingKeyExits?: FailingKeyExit[];
  /**
   * Phase 289 plan 05 (BAUM-01, BAUM-03). The per-key AUM terminals of the stored
   * curve: each key's USD level on the curve's last day, the day it is priced
   * through, the day of the reading it rests on and its AUM basis. Read from the
   * compose's `key_terminals` by `readKeyTerminals`, which keeps only a version 2
   * trustworthy payload's entries for keys the owner holds. `null` when the curve is
   * not shown (rebuilding) or the row predates 289 (no list); never `[]` for either.
   * Optional so legacy fixtures compile; the producer always sets it.
   */
  keyTerminals?: KeyTerminal[] | null;
  /**
   * Phase 293 (PERF-02). The risk clock of the book: "traditional" (252) only when
   * every leg of the stored curve's return roster (`payload.return_legs`) is MT5,
   * else "crypto" (365), an absent roster or a rebuilding history included. The
   * Overview factsheet and the Alpha/Beta widget both read it. Optional so legacy
   * fixtures compile; the producer always sets it.
   */
  bookAssetClass?: "crypto" | "traditional";
  /**
   * The book's MT5 weekend marker (`bookWeekendMarket`), read beside `bookAssetClass` by the same
   * two surfaces. Present only on a "traditional" book with a marked leg.
   */
  bookWeekendMarket?: WeekendMarket;
  /**
   * Phase 293 (PERF-01). The per-key YTD contributions of the stored curve, read by
   * `readKeyContributions`. `null` when the curve is not shown (rebuilding) or the
   * row carries no list; `[]` when the list is empty or unreadable. Optional so
   * legacy fixtures compile; the producer always sets it.
   */
  keyContributions?: KeyContribution[] | null;
  /**
   * Phase 289 plan 08 (BAUM-03; 288 S3). The keys the compose left out of AUM by their
   * anchor, with the closed reason (`payload.key_omissions`), read by `readKeyOmissions`.
   * Needs a version 2 payload but NOT a trustworthy one: a refused book still names its
   * omissions. `[]` when the payload carries none. Optional so legacy fixtures compile;
   * the producer always sets it.
   */
  keyOmissions?: KeyOmission[];
  /**
   * Phase 289 plan 08 (BAUM-03; 288 S3). The keys whose live read found no capital after a
   * day (`payload.no_capital_exited_keys`), read by `readNoCapitalExitedKeys` under the same
   * rule as `keyOmissions`. Optional so legacy fixtures compile; the producer always sets it.
   */
  noCapitalExitedKeys?: NoCapitalExitedKey[];
  /**
   * Phase 289 plan 07 (BAUM-03; 288 S2 Strategy cell, line 2). For each key the owner
   * holds, the strategies it feeds, built from the same two reads `GET /api/keys/feeds`
   * makes with the same helpers (`compositeFeedFromRow`, `sortFeeds`). `[]` is "feeds
   * nothing"; a key missing from the map is "could not read" (the whole map is `{}` when
   * a read failed). Optional so legacy fixtures compile; the producer always sets it.
   */
  keyFeedsByApiKeyId?: Record<string, KeyFeed[]>;
  /**
   * Phase 198 plan 03 (D-01, ROUTE-07). The Overview missing-data message's
   * producer: for each key the server can attribute a fault to, its cause, the
   * first missing day and the missing day range, so the message can say which
   * key and which days. Derived on the server from data already read (the
   * per-key daily series, the compose's `failingKeyExits`, the key list's
   * account identity and sync status); see `deriveKeyDataGapsField`.
   *
   * Owner-only (T-186-18 precedent): every id is one of the owner's own key ids,
   * and `venue_account_id` and any other account identifier never enter the
   * payload. A range the producer cannot derive is `null`, never a guess, and
   * the reference day is a server day (the curve's last day, or yesterday UTC),
   * never a client clock. Optional so legacy fixtures compile, as `asof` is;
   * the dashboard read always sets it.
   */
  keyDataGaps?: KeyDataGap[];
  /**
   * Phase 235 HOLD-05. Owner key ids only, grouped per all-failing shared
   * account (every group of two or more keys on one account whose every key is
   * failing), so the message can name each account's keys even when its history
   * reaches yesterday and `keyDataGaps` holds no entry for it. Never carries an
   * account identifier (T-186-18). Always set by the server; optional only for
   * legacy fixtures, as `keyDataGaps` is.
   */
  sharedAccountFailingGroups?: string[][];
  /**
   * Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08 and the UI-SPEC planner check. The
   * first day recorded (marked-to-market) equity begins for the keys the DRAWN
   * curve includes: the earliest `mark_day` of the allocator-eligible live keys
   * and of the departed keys the D-09 rule includes, read from the owner's own
   * `api_key_nav_marks` rows under owner RLS. The Equity curve widget and the
   * embedded portfolio factsheet name it when it falls inside the drawn range.
   * `null` means no marks yet, an empty included set, a failed read (logged and
   * reported, never fatal), a malformed day, or the fail-closed case: the
   * derive reported `departed_history_unavailable` (it left out a departed
   * account the rule includes, without naming which) and the earliest row
   * belongs to a departed key, so the note would risk naming a step the curve
   * does not contain. Optional so legacy fixtures compile; the producer always
   * sets it.
   */
  marksStart?: string | null;
  /**
   * SFH-2 N1. The earliest `marks_trailing_since` among the same keys (the first
   * day without a mark when a key's marks stopped updating), read from the same
   * `key_inputs` rows with the same fail-closed rule as `marksStart`. `null` means
   * no key reports paused marks, or any of the cases that null `marksStart`.
   * Optional so legacy fixtures compile; the producer always sets it.
   */
  marksTrailingSince?: string | null;
  /**
   * Phase 185 (DERIBITFLOWTIME) D-04 and SC-3. `true` when at least one key the
   * drawn curve includes stored `options_cash_basis: true` in its `key_inputs`
   * row: its Deribit options are valued at cash, so a day's return can be
   * extreme. Read from the same rows, with the same fail-closed rule, as
   * `marksStart`. `false` otherwise, including a failed read. Optional so legacy
   * fixtures compile; the producer always sets it.
   */
  optionsCashBasis?: boolean;
  /** Phase 188 D-02, D-06: the distinct ISO days (ascending) a drawn key was left out as a near-empty account; present only when non-empty. */
  tinyBaseDays?: string[];
  /**
   * Phase 188 D-07: each contributing key's tiny-base days (ISO, ascending, distinct), keyed by
   * api_key id; present only when at least one key has some. Read by the per-key scenario
   * builders, which sit the key out of those days instead of reading them as 0. A key with no
   * valid list has no entry.
   */
  tinyBaseDaysByApiKeyId?: Record<string, string[]>;
  /**
   * Each drawn key's stored MT5 weekend marker, keyed by api_key id, for the per-key scenario
   * builders. Present only when at least one key has one.
   */
  weekendMarketByApiKeyId?: Record<string, WeekendMarket>;
  /**
   * Review C4 round 2 WR-R2-03. The keys whose rows in `holdingsSummary` were
   * written, on `asof`, by a poll that could not read their open positions
   * (`fetchLatestHoldingsPerKey`'s `partialReads`). Bound to the poll that
   * wrote the rows, not to the key's current `sync_status`, so a later failed
   * poll does not clear it. Optional so legacy fixtures compile; the dashboard
   * read always sets it.
   */
  partialPositionReads?: Array<{ api_key_id: string; asof: string }>;
  /**
   * Phase 170.4 plan 07 (D-10). The row set the Scenario fingerprint is built
   * from: EVERY live key's rows at its account's newest day, as `symbol`,
   * `venue` and `holding_type` only. It is deliberately NOT narrowed by the
   * one-key-per-account-day rule that `holdingsSummary` carries: the commit
   * RPC (`commit_scenario_batch`, migration 20260929120000) recomputes the
   * fingerprint over its `contributing` CTE, which keeps every key whose day
   * equals its account's newest day, so a fingerprint over the winner's rows
   * alone would be refused as `portfolio_fingerprint_stale`. Optional so
   * legacy fixtures compile; the dashboard read always sets it.
   */
  holdingsFingerprintRows?: Array<{
    symbol: string;
    venue: string;
    holding_type: "spot" | "derivative";
  }>;
  /**
   * Per VOICES-ACCEPTED f9: sorted, deduped display-cased venue
   * labels from the allocator's active api_keys (e.g., ["Binance",
   * "OKX"]). Read by the factsheet markets line.
   */
  activeVenues: string[];
  /**
   * DOGFOOD-1 (Phase 110.1): True when the allocator has at least one key
   * that is genuinely connected — i.e. passes the canonical
   * `isPerKeyDailiesEligibleKey` predicate (is_active && sync_status !==
   * "revoked" && disconnected_at == null). This is DELIBERATELY narrower
   * than `activeVenues.length > 0`, which derives from `is_active` ALONE and
   * therefore still counts soft-disconnected (`disconnected_at != null`) and
   * credential-revoked (`sync_status='revoked'`) keys as "connected". An
   * allocator who disconnected their only key must see the "Connect a key"
   * empty state, NOT the connected-but-empty state. Drives the EmptyState
   * no-keys vs connected-but-empty branch.
   */
  hasConnectedKeys: boolean;
  // ─────────────────────────────────────────────────────────────────────
  // Phase 09 / D-07 + D-08 + D-11 + finding f5
  // ─────────────────────────────────────────────────────────────────────
  /**
   * Flagged holdings READ from match_batches.holding_flags JSONB (written by
   * Plan 09-02's compute_holding_flags). Phase 09-03 does NOT derive flags
   * from match_candidates + allocator_preferences — that derivation was
   * explicitly flagged as ungrounded by Voice A and replaced by this
   * direct-read path per finding f5.
   *
   * Each entry has top_candidate_strategy_id resolved to its strategy name
   * via a strategies table join. Empty array when no batch exists or no
   * holdings are flagged.
   */
  flaggedHoldings: FlaggedHolding[];
  /**
   * Phase 09 / D-11. Keyed by scope_ref "holding:{venue}:{symbol}:{holding_type}".
   * null = no decision yet; { id } = decision exists (drives deriveEligibleForOutcome).
   * Read via admin client with explicit .eq("allocator_id", userId) ownership gate
   * (match_decisions lacks owner-self-SELECT RLS — queries.ts:968-976 precedent).
   */
  matchDecisionsByHoldingRef: Record<string, { id: string } | null>;
  /**
   * Phase 09.1 PR1 (dashboard parity) — allocator's mandate preferences row.
   * Null when no row exists yet OR when the `allocator_preferences` table is
   * not provisioned. Consumed by the V2 Overview MandateSnapshot widget via
   * `lib/mandate-gates.ts` `deriveMandateGates`. The mandate widget renders
   * an empty state when this is null. Editing surface lives at
   * /profile?tab=mandate (`MandateForm`); this projection is read-only.
   *
   * Typed `AllocatorOwnPreferences` (NOT the full `AllocatorPreferences`): the
   * admin-only `founder_notes` / `edited_by_user_id` columns are structurally
   * absent so this client-serialized payload can never carry founder PII.
   */
  mandate: AllocatorOwnPreferences | null;
  // ─────────────────────────────────────────────────────────────────────
  // Phase 10 / Plan 10-03 (scenario builder + what-if)
  // ─────────────────────────────────────────────────────────────────────
  /**
   * Phase 10 / H3. The authenticated allocator's user.id, sourced from
   * supabase.auth.getUser() server-side. Consumed by Plan 06a's per-allocator
   * localStorage scoping (N1 defense-in-depth eliminates cross-tenant draft
   * collision) AND by Plan 07's per-row ownership probe in the commit route.
   * Cheapest fix for the cross-review HIGH-3 finding (allocator_id was
   * previously not propagated through the payload).
   */
  allocator_id: string;
  /**
   * Phase 10 / M4. Live-baseline ComputedMetrics computed ONCE at SSR via
   * computeScenario(holdings) on the all-enabled, default-weighted live set.
   * The composer (Plan 06b) consumes this instead of re-deriving the live
   * baseline on every render. The scenario projection adapter still runs
   * client-side because it depends on toggle state (which is client-only).
   * Performance hit was real at >=30 holdings × >=365 days; SSR lift removes
   * it for the live case.
   */
  liveBaselineMetrics: {
    aum: number;
    ytdTwr: number | null;
    sharpe: number | null;
    maxDd: number | null;
    avgRho: number | null;
    equity: DailyPoint[]; // wealth-form (NOT cumulative-return) — Pitfall 1 already converted
    drawdown: DailyPoint[]; // pre-derived via deriveSnapshotDrawdowns()
  };
  // ─────────────────────────────────────────────────────────────────────
  // Phase 37 / 37-01 (DSRC-01 — honest per-data-source toggle enabler)
  // ─────────────────────────────────────────────────────────────────────
  /**
   * Phase 37 / DSRC-01. The allocator's own per-`api_key` daily-return series
   * (realized + funding, unified-252 basis), keyed by `api_key_id`. ALREADY
   * computed at SSR via `buildPerKeyReturnsByApiKeyId` (call site queries.ts:3107) to
   * select the Phase-36 liveBaselineMetrics source; Phase 37 only EXPOSES it so
   * the composer (Plans 02/03) can build one per-key projection unit and
   * recompute the blend client-side on a data-source toggle.
   *
   * Allocator-scoped: derived ONLY from the existing `.eq("allocator_id",
   * userId)` `csv_daily_returns` read — every key here is one of this
   * allocator's own `apiKeys[].id` (no cross-tenant series, no secret/cipher
   * material, only `(date, daily_return)` rows). `{}` when no per-key coverage.
   */
  perKeyReturnsByApiKeyId: Record<string, DailyPoint[]>;
  /**
   * Phase 37 / DSRC-01. The Phase-36 D3 all-or-nothing gate result — `true`
   * only when EVERY eligible active key has a non-empty per-key series. The
   * composer keys the toggle's visibility on this (gate satisfied → per-key
   * control; otherwise the honest snapshot-fallback note). Read-only; the
   * client must NEVER re-derive the eligibility predicate (the Python backfill
   * is the source of truth — see `isPerKeyDailiesEligibleKey`).
   */
  perKeyDailiesGateSatisfied: boolean;
  /**
   * Phase 37 / DSRC-01. The ids of this allocator's active keys eligible for
   * the per-key basis (the predicate that feeds the D3 gate above). Exposed
   * read-only for the composer; a subset of `apiKeys[].id`.
   */
  eligibleApiKeyIds: string[];
  // ─────────────────────────────────────────────────────────────────────
  // Phase 151 / 151-02 (AUM-04) — the SPLIT book-entry gate
  // ─────────────────────────────────────────────────────────────────────
  /**
   * The keys in the owner's allocator book: EVERY key the canonical
   * `isPerKeyDailiesEligibleKey` predicate admits, in `eligibleApiKeyIds`'
   * order (D-01, founder rule of 2026-10-31, Phase 176 with Phase 181
   * absorbed). One key can serve a manager and allocators at once, so a key a
   * strategy uses, by `strategies.api_key_id` or by `strategy_keys`, whatever
   * its capital mark, also counts in its owner's allocator book.
   *
   * The rule is stated here once. It is the rule the allocator derive already
   * applies (`eligible_key_predicate` in
   * analytics-service/services/allocator_equity_derive.py, which selects keys
   * with no strategy-link exclusion) and the key-mode fan-out applies
   * (`enqueue_derive_broker_dailies_for_allocator_keys`), so this reader
   * agrees with the curve. It supersedes Phase 151 AUM-04, which subtracted
   * the linked keys.
   *
   * Read-only; the client must NEVER re-derive it from links or marks.
   */
  allocatorEligibleApiKeyIds: string[];
  /**
   * Phase 151 / AUM-04. The subset of `allocatorEligibleApiKeyIds` that has a
   * non-empty per-key series AND capital in the allocation (293 D2) — i.e. the
   * keys that can actually project. The
   * partial-book copy ("{N} of {M} keys not yet contributing") is
   * `contributingApiKeyIds.length` of `allocatorEligibleApiKeyIds.length`.
   *
   * Read-only; the client must NEVER re-derive it (the Python backfill owns
   * which keys have a series — see `isPerKeyDailiesEligibleKey`).
   */
  contributingApiKeyIds: string[];
  /**
   * Phase 151 / AUM-04. `contributingApiKeyIds.length > 0` — SOME-semantics,
   * deliberately a SIBLING of the all-or-nothing `perKeyDailiesGateSatisfied`
   * above rather than a replacement for it.
   *
   * ⚠️ These two flags must never be merged. `perKeyDailiesGateSatisfied`
   * selects the `liveBaselineMetrics` SOURCE: relaxing it to SOME-semantics
   * would present a 2-of-8-key blend as "your live book" on the Overview KPI
   * strip — the mixed-basis honesty regression Phase 63 ENGINE-04 hardened
   * against. This flag answers a different question: "can the allocator reach
   * their own book at all?" — which, for an owner who is ALSO a manager, the
   * all-or-nothing flag answers `false` forever.
   *
   * Read-only; the client must NEVER re-derive it.
   */
  bookEntryGateSatisfied: boolean;
  // ─────────────────────────────────────────────────────────────────────
  // Phase 11 / 11-05 (onboarding & security readiness — D-02 + D-04)
  // ─────────────────────────────────────────────────────────────────────
  /**
   * Phase 11 / D-02 — server-side count of api_keys rows for this user
   * (RLS-scoped). Source of truth for the OnboardingBanner (S1) and
   * MandateQuickSetCard (S2) visibility predicate. NOT cached client-side
   * (D-02 LOCKED forbids localStorage). Re-evaluated on every page load.
   *
   * `0` triggers the empty-state surfaces; `>= 1` hides them permanently.
   */
  apiKeysCount: number;
  /**
   * Phase 11 / D-04 + ONBOARD-02 — true when the user has saved any
   * mandate field (max_weight or preferred_strategy_types). Used by
   * the MandateQuickSetCard (S2) visibility predicate to hide the
   * card once the user has explicitly saved a mandate.
   *
   * Derivation:
   *   mandate !== null
   *   && (mandate.max_weight !== null
   *       || (mandate.preferred_strategy_types?.length ?? 0) > 0)
   *
   * NOTE on BLOCK-2 reconciliation: A user types "15" into the empty
   * input and clicks Save → max_weight=0.15 → mandateIsSet flips to
   * true on next page load. Phase 02 D-09 LOCKED forbids SILENT default
   * save (input pre-filled with 15 then submit-on-mount); BLOCK-2
   * resolution: input is empty on first render so saving without a
   * typed value is impossible (Save button disabled while empty).
   *
   * Pure-function derivation lives in `deriveMandateIsSet` below so the
   * W-02 4-case truth table is unit-testable without spinning up the full
   * getMyAllocationDashboard fetch.
   */
  mandateIsSet: boolean;
}

/**
 * Phase 11 / W-02 — Pure helper for deriving `mandateIsSet` from an
 * AllocatorPreferences row (or null). Exported so the unit test in
 * src/lib/queries.mandateIsSet.test.ts can exercise the 4-case truth
 * table without spinning up the full getMyAllocationDashboard fetch.
 *
 * Truth table:
 *   1. mandate row missing (null)                                       → false
 *   2. mandate row exists, both fields null/empty                        → false
 *   3. mandate row exists, max_weight set (any non-null number)          → true
 *   4. mandate row exists, preferred_strategy_types non-empty            → true
 *
 * NOTE: max_weight === 0 is treated as "set" (a saved zero is a valid
 * persisted value; only `null` means "unset").
 */
export function deriveMandateIsSet(
  mandate: AllocatorOwnPreferences | null,
): boolean {
  if (mandate === null) return false;
  if (mandate.max_weight !== null && mandate.max_weight !== undefined) return true;
  if ((mandate.preferred_strategy_types?.length ?? 0) > 0) return true;
  return false;
}

/**
 * audit-2026-05-07 H-0500: shape of the projection returned by
 * `getUserApiKeys`. Derived from the shared `ApiKey` interface
 * (`src/lib/types.ts`) restricted to the exact column set the
 * `API_KEY_USER_COLUMNS_ARR` allowlist projects (`src/lib/constants.ts`).
 *
 * Using `Pick<ApiKey, ApiKeyUserColumn>` instead of an inline anonymous
 * tuple cast keeps the TS view of the projection and the runtime
 * column-allowlist in lockstep: adding a column to
 * `API_KEY_USER_COLUMNS_ARR` automatically widens this type, and
 * removing one fails type-check at the call sites instead of silently
 * launching with `{ x: undefined }` (the inline `as`-cast had no
 * compile-time link to the allowlist tuple).
 */
export type ApiKeyUserView = Pick<ApiKey, ApiKeyUserColumn>;

/**
 * Phase 289 plan 07 (BAUM-03; 288 S2 Strategy cell, line 2). Which strategies does each of
 * the book's keys feed? The same two reads `GET /api/keys/feeds` makes, on the service role,
 * built with the same helpers, for the keys the owner holds: `strategies.api_key_id` (a
 * single-key link) and `strategy_keys` (a composite membership).
 *
 * TENANT GATE (T-289-16). The service role bypasses RLS, so ownership is imposed here:
 * `strategies` is filtered by `user_id = userId` AND the book's key ids, `strategy_keys` by
 * the book's key ids (themselves the owner's), and each composite row's embedded strategy
 * goes through `compositeFeedFromRow`, which redacts a strategy that is not the owner's
 * (null id, name and status) so its name never leaves. Only id, name, status and kind do.
 *
 * Never fails the dashboard: a failed read, or a throw, answers `{}` (every key "could not
 * read", never "feeds nothing") with ONE counts-only log line and one Sentry capture, no id
 * and no name in either.
 */
export async function readKeyFeedsByApiKeyId(
  userId: string,
  keyIds: ReadonlyArray<string>,
): Promise<Record<string, KeyFeed[]>> {
  const feeds: Record<string, KeyFeed[]> = Object.fromEntries(keyIds.map((id) => [id, []]));
  if (keyIds.length === 0) return feeds;
  const fail = (stage: string, code: string): Record<string, KeyFeed[]> => {
    console.error("[queries.readKeyFeedsByApiKeyId] the feeds read failed; line 2 omits the feeds part:", {
      stage,
      code,
      keys: keyIds.length,
    });
    captureToSentry(new Error("dashboard key feeds read failed"), {
      tags: { op: "readKeyFeedsByApiKeyId", stage, code },
      extra: { keys: keyIds.length },
    });
    return {};
  };
  try {
    const admin = createAdminClient();
    const ids = [...keyIds];
    const [membersRes, singleRes] = await Promise.all([
      admin
        .from("strategy_keys")
        .select("api_key_id, strategy_id, strategies ( name, status, user_id )")
        .in("api_key_id", ids),
      admin
        .from("strategies")
        .select("id, name, status, api_key_id")
        .eq("user_id", userId)
        .in("api_key_id", ids),
    ]);
    const { data: memberRows, error: membersErr } = membersRes;
    const { data: singleRows, error: singleErr } = singleRes;
    if (membersErr || !Array.isArray(memberRows)) {
      return fail("memberships", errorCodeTag(membersErr));
    }
    if (singleErr || !Array.isArray(singleRows)) {
      return fail("single-links", errorCodeTag(singleErr));
    }

    let ownerMismatches = 0;
    let danglingEmbeds = 0;
    for (const row of memberRows as Array<{ api_key_id?: unknown }>) {
      const list = typeof row.api_key_id === "string" ? feeds[row.api_key_id] : undefined;
      if (!list) continue;
      const { feed, problem } = compositeFeedFromRow(row, userId);
      if (problem === "ownerMismatch") ownerMismatches += 1;
      if (problem === "dangling") danglingEmbeds += 1;
      list.push(feed);
    }
    if (ownerMismatches > 0 || danglingEmbeds > 0) {
      // Counts only, the route's tripwire: a membership's strategy is not the owner's.
      captureToSentry(new Error("dashboard key feeds: strategy owner mismatch or dangling embed"), {
        tags: { op: "readKeyFeedsByApiKeyId", stage: "coherence" },
        extra: { ownerMismatches, danglingEmbeds },
      });
    }
    for (const row of singleRows as Array<Record<string, unknown>>) {
      const list = typeof row.api_key_id === "string" ? feeds[row.api_key_id] : undefined;
      if (!list) continue;
      list.push({
        strategy_id: typeof row.id === "string" ? row.id : null,
        name: typeof row.name === "string" ? row.name : null,
        status: typeof row.status === "string" ? row.status : null,
        kind: "single",
      });
    }
    for (const id of keyIds) feeds[id] = sortFeeds(feeds[id]);
    return feeds;
  } catch (e) {
    return fail("threw", e instanceof Error ? e.name : "none");
  }
}


/**
 * Fetch all API keys for a user. Shared by the allocations page
 * (empty-state + full dashboard) and the exchanges page so column
 * projections stay in sync.
 *
 * Uses the user-scoped client so the query runs under RLS
 * (api_keys has a policy allowing SELECT where user_id = auth.uid()).
 *
 * Projects only `API_KEY_USER_COLUMNS` from constants.ts. After migration
 * 027 (SEC-005), any other projection will silently return NULL for revoked
 * columns. Do not use `.select("*")` on api_keys from a user client.
 */
export async function getUserApiKeys(userId: string): Promise<ApiKeyUserView[]> {
  const supabase = await createClient();
  // audit-2026-05-07 H-0499: destructure + surface `error`. Previously
  // the function discarded `error` and returned `[]` on RLS/grant
  // failures, which then rendered the empty-state "connect your first
  // exchange" UI for an allocator who actually had keys — masking a
  // real infra failure on a money-display path. Log to console.error
  // (Sentry hooks via instrumentation.ts:onRequestError pick this up
  // through the thrown Error below) and throw so the page error
  // boundary fires instead of a misleading empty state.
  const { data, error } = await supabase
    .from("api_keys")
    .select(API_KEY_USER_COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error(
      "[queries.getUserApiKeys] supabase error:",
      { userId, message: error.message ?? error },
    );
    throw new Error(
      `getUserApiKeys failed: ${error.message ?? "unknown supabase error"}`,
    );
  }
  // audit-2026-05-07 red-team c8 round-2: `ApiKey.exchange` is a narrow union
  // (`"binance"|"okx"|"bybit"`) but the DB column is plain TEXT with no CHECK
  // constraint. A typo row (e.g. `"binnance"`) would compile-pass and break
  // downstream `EXCHANGE_LABELS[key.exchange]` lookups with `undefined`. The
  // narrow inline guard below validates ONLY the `exchange` field at the
  // trust boundary (the full-row `parseApiKeyRowsWithDiagnostics` zod parser
  // is too strict for the projection's optional fields — it would drop
  // legitimate rows that omit `sync_error`/`last_429_at`/`disconnected_at`
  // when those columns are NULL in the DB). Unknown-exchange rows are
  // dropped + escalated to Sentry so silent row-drops surface to ops.
  const rows = (data ?? []) as ApiKeyUserView[];
  const validRows: ApiKeyUserView[] = [];
  let droppedRows = 0;
  for (const row of rows) {
    if (SUPPORTED_EXCHANGE_SET.has(row.exchange as SupportedExchange)) {
      validRows.push(row);
    } else {
      droppedRows += 1;
    }
  }
  if (droppedRows > 0) {
    console.warn(
      "[queries.getUserApiKeys] dropped api_keys rows with unknown exchange",
      { userId, dropped: droppedRows },
    );
    captureToSentry(
      new Error("[queries.getUserApiKeys] dropped api_keys rows with unknown exchange"),
      {
        tags: { op: "getUserApiKeys", reason: "unknown_exchange_in_api_key_row" },
        extra: { userId, dropped: droppedRows },
        level: "warning",
      },
    );
  }
  return validRows;
}

// audit-2026-05-07 red-team c8 round-2: O(1) `Set` view over the canonical
// `SUPPORTED_EXCHANGES` tuple from `lib/utils.ts`. The tuple is the single
// source of truth; this Set just gives `getUserApiKeys` a constant-time
// membership check at the trust boundary.
const SUPPORTED_EXCHANGE_SET: ReadonlySet<SupportedExchange> = new Set(SUPPORTED_EXCHANGES);

// Per VOICES-ACCEPTED f9 — venue display-case map. Any string not in the
// map falls back to its original value (defensive against new exchanges).
const VENUE_DISPLAY: Record<string, string> = {
  binance: "Binance",
  okx: "OKX",
  bybit: "Bybit",
};

/**
 * NEW-C03-01: Equity contribution by holding type.
 *
 * Phase 167.1.1.2 D-04: the definition now lives in the pure module
 * `@/lib/holding-equity` (the client and the commit route import it directly;
 * this file is `server-only`). It is re-exported here under the same name so
 * every existing importer keeps working; the client alias
 * `holdingEquityContributionLocal` is the SAME function object. D-06: it
 * returns null for a derivative whose P&L was not reported; sums here skip it.
 *
 * @internal Exported for unit testing only (NEW-C03-01 regression).
 */
export { holdingEquityContribution };

/**
 * Phase 63 ENGINE-04 — the honest gate=false SSR live baseline. AUM is
 * preserved from holdings equity contribution (the Holdings tab + commit sizing
 * still consume it via `holdingsSummary`); every metric field is null so the
 * KpiStrip renders the "—" honest-absence convention.
 *
 * This replaces the retired holdings-snapshot baseline, whose
 * reconstruction — symbol-keyed series + a required
 * alias-collapse before `computeScenario` — was the machinery this phase
 * removes. That reconstruction re-poisoned avgRho with a fabricated ρ=1.0 from
 * symbol-alias duplicates (the H-0487/H-0493 class), and the gate=false
 * population is 0 real users (D1; the 2 prod residue rows GUARD-01 deletes).
 * There is deliberately NO holdings-snapshot reconstruction here.
 *
 * @internal Exported for the gate=false baseline test (queries.my-allocation).
 */
export function emptyLiveBaselineMetrics(
  holdingsSummary: MyAllocationDashboardPayload["holdingsSummary"],
): MyAllocationDashboardPayload["liveBaselineMetrics"] {
  // NEW-C03-01: AUM uses equity contribution (not notional), identical to the
  // per-key baseline's D2 rule so the AUM is byte-consistent across branches.
  // 167.1.1.2 D-06: `liveBaselineMetrics.aum` is not rendered (UI-SPEC row
  // "queries.ts liveBaselineMetrics.aum"), so a derivative whose P&L was not
  // reported adds nothing (`?? 0`) and needs no count here; it added 0 before.
  const totalAum = holdingsSummary.reduce(
    (s, h) => s + (holdingEquityContribution(h) ?? 0),
    0,
  );
  return {
    aum: totalAum,
    ytdTwr: null,
    sharpe: null,
    maxDd: null,
    avgRho: null,
    equity: [],
    drawdown: [],
  };
}

// ─────────────────────────────────────────────────────────────────────────
// Phase 36 / 36-03 — Repoint Overview stats onto per-key csv_daily_returns
// (UNIFY-01/02/03). The blend unit is per `api_key_id` (D1). AUM stays from
// holdings (D2). The fallback is all-or-nothing per allocator (D3) so a
// curve is never a mixed annualization basis.
//
//   D1 — one "strategy" per api_key_id from its csv_daily_returns (date,
//        daily_return) series; weight = the key's capital from the daily
//        compose (293 D2, `capitalByKeyId`), never its holdings rows.
//   D2 — AUM is unchanged: Σ holdingEquityContribution(all holdings). Only
//        the equity-curve SHAPE + KPIs come from the per-key blend.
//   D3 — the per-key blend is used IFF EVERY active key has a non-empty
//        per-key series; otherwise the WHOLE allocator falls back to the
//        honest emptyDefault baseline (`emptyLiveBaselineMetrics`): AUM
//        preserved from holdings, all metrics null (→ KpiStrip "—"), NO
//        holdings-snapshot reconstruction. Phase 63 ENGINE-04 retired the old
//        snapshot-reconstruction fallback (0 real users, D1); a mixed
//        population (one key with dailies, one without) → emptyDefault, never a
//        half-per-key/half-snapshot curve.
//
// `liveBaselineMetricsFromPerKeyDailies` produces the SAME liveBaselineMetrics
// OUTPUT shape as the emptyDefault branch (same empty-default when degenerate;
// full computeScenario → wealth-conversion → deriveSnapshotDrawdowns
// post-processing when the blend is live) so the contract is byte-identical on
// both branches (the SSR payload + scenario composer baseline depend on it).
// The frozen `computeScenario` engine (SCENARIO-05) is reused, never forked.
// Per-key strategies are already one-per-key, so there is no multi-venue alias
// to collapse — the symbol-keyed-alias ρ=1.0 fabrication that the retired
// holdings path had to guard against does not arise here — but avgRho is still
// sourced from computeScenario's avg_pairwise_correlation so the contract field
// is populated.
//
// 188 D-07: a key's tiny-base days (`tinyBaseDaysByApiKeyId`) ride its unit as
// `undefined_return_days`, so the engine sits the key out of those days the way the
// stored book does, instead of reading them as r = 0.
// ─────────────────────────────────────────────────────────────────────────

/**
 * @internal Exported for unit testing only (Phase 36 per-key blend +
 * shape-identity regression). Builds the live-baseline metrics from a
 * per-`api_key_id` blend of csv_daily_returns, weighted by each key's current
 * equity share from holdings (D1/D2). Returns the SAME liveBaselineMetrics
 * shape as the gate=false emptyDefault branch — only the SOURCE of the
 * curve/KPIs differs.
 */
export function liveBaselineMetricsFromPerKeyDailies(
  holdingsSummary: MyAllocationDashboardPayload["holdingsSummary"],
  perKeyReturnsByApiKeyId: Record<string, DailyPoint[]>,
  tinyBaseDaysByApiKeyId: Readonly<Record<string, readonly string[]>> = {},
  exchangeByApiKeyId: Readonly<Record<string, string>> = {},
  capitalUsdByKeyId: Readonly<Record<string, number>> = capitalByKeyId(undefined, holdingsSummary),
  weekendMarketByApiKeyId: Readonly<Record<string, WeekendMarket>> = {},
): MyAllocationDashboardPayload["liveBaselineMetrics"] {
  // D2: AUM is unchanged — summed from holdings equity contribution, identical
  // to the gate=false emptyDefault branch (`emptyLiveBaselineMetrics`).
  const totalAum = holdingsSummary.reduce(
    (s, h) => s + (holdingEquityContribution(h) ?? 0),
    0,
  );
  const emptyDefault: MyAllocationDashboardPayload["liveBaselineMetrics"] = {
    aum: totalAum,
    ytdTwr: null,
    sharpe: null,
    maxDd: null,
    avgRho: null,
    equity: [],
    drawdown: [],
  };

  // Build one StrategyForBuilder per api_key_id whose daily_returns is that
  // key's (date, daily_return) series. Keys with no per-key series cannot
  // contribute to the live baseline (excluded). (In practice the D3 gate
  // ensures every active key has a series before this helper is selected.)
  const strategies: StrategyForBuilder[] = [];
  const selected: Record<string, boolean> = {};
  const weights: Record<string, number> = {};
  const startDates: Record<string, string> = {};
  for (const [apiKeyId, returns] of Object.entries(perKeyReturnsByApiKeyId)) {
    if (!returns || returns.length === 0) continue;
    strategies.push({
      id: apiKeyId,
      // Phase 167.1.2 plan 07 (SC-5): a neutral constant. This unit's name is
      // not rendered, but a raw api_key_id must not sit in a name field.
      name: "Connected key",
      codename: null,
      disclosure_tier: "exploratory",
      strategy_types: [],
      markets: [],
      // Its first return day, as in the composer's builder: without it the key counts at 0%
      // with its full weight on the days before it existed.
      start_date: returns[0].date,
      daily_returns: returns,
      cagr: null,
      sharpe: null,
      volatility: null,
      max_drawdown: null,
      // Phase 84 (BLEND-02), reworked by 155.2 (G2): a per-key unit IS a connected
      // exchange data source (id === api_key_id), and its class derives from that
      // key's exchange through assetClassForExchange (closed-sets.ts), the same
      // helper the composer builder uses. A pure-MT5 book therefore annualizes
      // risk on 252 at the computeScenario call below, and any crypto leg keeps
      // the blend on 365. An absent or unknown exchange is null, which
      // blendPeriodsPerYear reads as 365 (RANK-06), so a caller that passes no
      // map never moves a crypto book.
      asset_class: assetClassForExchange(exchangeByApiKeyId[apiKeyId]),
      // 188 D-07: only a key with named days carries the field.
      ...(tinyBaseDaysByApiKeyId[apiKeyId]?.length
        ? { undefined_return_days: tinyBaseDaysByApiKeyId[apiKeyId] }
        : {}),
      ...(weekendMarketByApiKeyId[apiKeyId]
        ? { weekend_market: weekendMarketByApiKeyId[apiKeyId] }
        : {}),
    });
    selected[apiKeyId] = true;
    // The key's capital (293 D2, `capitalByKeyId`), clamped at 0 so the composite
    // curve isn't distorted by negative-weight slots. A key with no capital in the
    // allocation gets weight 0, so it contributes
    // nothing to the WEIGHTED return / equity curve / Sharpe. (Note: a weight-0
    // key is still `selected`, so its series still enters computeScenario's
    // avg_pairwise_correlation → avgRho — avgRho is a correlation across all
    // keys-with-a-series, not weight-filtered.)
    weights[apiKeyId] = Math.max(0, capitalUsdByKeyId[apiKeyId] ?? 0);
  }
  if (strategies.length === 0) return emptyDefault;

  // Per-key strategies are already one-per-key, so there is no symbol-keyed
  // alias to collapse (unlike the holdings path). Run the frozen engine
  // directly over the per-key strategies.
  const state: ScenarioState = { selected, weights, startDates };
  const cache = buildDateMapCache(strategies);
  // Every unit in this helper is selected=true by construction (set above), so
  // blendPeriodsPerYear over `strategies` reads the whole active blend. Each leg's
  // class comes from its key's exchange (155.2 G2): a pure-MT5 book reads 252, any
  // crypto leg (or an unclassifiable one) keeps √365 (BLEND-02).
  const liveCM = computeScenario(
    strategies,
    state,
    cache,
    blendPeriodsPerYear(strategies),
  );

  if (liveCM.n === 0 || liveCM.equity_curve.length === 0) return emptyDefault;

  // Pitfall 1: scenario.ts emits cumulative RETURN values (0.18 = +18%).
  // Convert to cumulative WEALTH (1.0 starting value) — the EquityChart widget
  // expects wealth-form points.
  const equity: DailyPoint[] = liveCM.equity_curve.map((p) => ({
    date: p.date,
    value: p.value + 1,
  }));
  const drawdown = totalAum > 0
    ? deriveSnapshotDrawdowns(
        liveCM.equity_curve.map((p) => ({
          date: p.date,
          value: (p.value + 1) * totalAum,
        })),
      )
    : [];

  return {
    aum: totalAum,
    ytdTwr: liveCM.twr,
    sharpe: liveCM.sharpe,
    maxDd: liveCM.max_drawdown,
    avgRho: liveCM.avg_pairwise_correlation,
    equity,
    drawdown,
  };
}

/**
 * @internal Exported for unit testing only (Phase 36 D3 honesty guard). The
 * all-or-nothing predicate: returns true IFF EVERY active key id has a
 * non-empty per-key series. Any active key with 0 per-key rows → false → the
 * whole allocator falls back to the honest emptyDefault baseline
 * (`emptyLiveBaselineMetrics`) (never a mixed annualization basis inside one
 * curve).
 */
export function allActiveKeysHavePerKeyDailies(
  activeKeyIds: ReadonlyArray<string>,
  perKeyReturnsByApiKeyId: Record<string, DailyPoint[]>,
): boolean {
  if (activeKeyIds.length === 0) return false;
  return activeKeyIds.every((id) => {
    const series = perKeyReturnsByApiKeyId[id];
    return Array.isArray(series) && series.length > 0;
  });
}


/**
 * @internal Exported for unit testing only (Phase 36). Group the raw
 * csv_daily_returns per-key rows into a Record<api_key_id, DailyPoint[]>,
 * mapping (date, daily_return) → { date, value } and dropping any row with a
 * null api_key_id or a non-finite daily_return.
 */
export function buildPerKeyReturnsByApiKeyId(
  rows: ReadonlyArray<{
    api_key_id: string | null;
    date: string;
    daily_return: number;
  }>,
): Record<string, DailyPoint[]> {
  const result: Record<string, DailyPoint[]> = {};
  for (const r of rows) {
    if (!r.api_key_id) continue;
    if (!Number.isFinite(r.daily_return)) continue;
    (result[r.api_key_id] ??= []).push({ date: r.date, value: r.daily_return });
  }
  return result;
}

/**
 * Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08 and the UI-SPEC planner check. The
 * keys the DRAWN Equity curve includes, so the start-of-marks note names a step
 * the curve contains: the allocator-eligible live keys, plus every departed key
 * the D-09 rule includes (`departedHistoryInclusion`, the TS twin of the
 * derive's `departed_history_inclusion`). The rule reads the dashboard's own key
 * rows and each key's first and last returns day from `perKeyReturnsByApiKeyId`;
 * the one input the dashboard does not hold is a departed key's saved balance
 * (`anchored`), which the derive reports as `departed_history_unavailable`, the
 * flag the read below fails closed on.
 *
 * Exported so the server-aware identity (225 CONN-03: `venue_server` is read
 * into every key below) can be tested without driving the whole dashboard.
 */
export function marksIncludedKeys(
  apiKeys: ReadonlyArray<ApiKeyUserView>,
  perKeyReturnsByApiKeyId: Record<string, DailyPoint[]>,
  allocatorEligibleApiKeyIds: ReadonlyArray<string>,
): { included: string[]; departedIncluded: Set<string> } {
  const historyKeys: DepartedHistoryKey[] = departedHistoryKeysOf(
    apiKeys,
    perKeyReturnsByApiKeyId,
  );
  const departedIncluded = new Set<string>();
  for (const key of historyKeys) {
    if (isDepartedKey(key) && departedHistoryInclusion(key, historyKeys).included) {
      departedIncluded.add(key.id);
    }
  }
  return {
    included: [...new Set([...allocatorEligibleApiKeyIds, ...departedIncluded])],
    departedIncluded,
  };
}

/** The `allocator_equity_derived.kind` of a key's stored derive inputs: this prefix plus the key id. */
const KEY_INPUTS_KIND_PREFIX = "key_inputs:";

/**
 * Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08. The earliest PUBLISHED `marks_since`
 * among `includedKeyIds`: ONE read of their `key_inputs:<id>` rows on the USER
 * client under the owner's RLS, with the allocator filter written out (defence in
 * depth atop RLS, T-167.2.1.1.1-35). Never the service-role client. The derive
 * writes `marks_since` into a key's row only after `apply_marks` succeeded, so a
 * key whose apply was refused names no start; the raw marks table would name one
 * the drawn curve does not contain (round-1 SFH F2).
 *
 * NON-FATAL by design, in the voice of the dashboard's other non-fatal reads: a failed
 * read logs the reason, reports to Sentry at warning level and names no start,
 * leaving every other dashboard field as it was. Fail closed on
 * `departed_history_unavailable`: the derived payload does not say which departed
 * account it left out, so when the earliest row belongs to a departed key the
 * curve may not contain that key, and the note names nothing.
 *
 * SFH-2 N1: the same rows also carry `marks_trailing_since`, the first day
 * without a mark when a key's marks stopped updating. The earliest across the
 * drawn keys is returned beside the start, under the same fail-closed rule.
 *
 * 185 D-04 / SC-3: the same rows also carry `options_cash_basis`, the interim
 * options caveat. Same read, no new query. Strict (only the JSON `true` counts,
 * `isOptionsCashBasis`). A disclosure fails OPEN, the reverse of `marks_since`
 * (review WR-02): a departed key's flag counts whatever
 * `departed_history_unavailable` says, because the curve may contain that key, and
 * a failed read raises the caveat when a drawn key is a Deribit key
 * (`drawsDeribit`), since the book then still draws its cash-basis option days.
 *
 * 185 WR-03 / D-13: the same fail-open rule for a row the writer never classified.
 * Every Deribit key-mode derive stamps a boolean `options_activity`; a drawn Deribit
 * key whose row is missing or lacks it (a departed key, or one whose derive keeps
 * failing) keeps its cash-basis option days with nothing to say so, so the caveat
 * shows. This over-warns for a frozen perp-only Deribit key, by decision.
 *
 * 188 D-02 / D-06: the same rows also carry `tiny_base_days`, the days a key was left
 * out of the returns because its account was nearly empty. Same read, no new query.
 * `tinyBaseDays` is the DISTINCT, ascending union of the drawn keys' lists, which the
 * book's note names and counts (D-06, note only). Each list is read through
 * `readTinyBaseDays`, so a malformed one contributes no day. It fails CLOSED, the
 * reverse of `optionsCashBasis` and for the opposite reason (SC-5): that caveat's
 * absence would hide cash-basis option days the book still draws, while this note's
 * absence hides nothing the book shows, since the compose already left the key out of
 * those days' sums, and a day named wrongly is a false disclosure. So a failed read
 * names no day, and a departed key's days count only when the curve is known to
 * contain it (not `departedHistoryUnavailable`), the rule `marks_since` follows. The
 * days are collected per key id before the union.
 *
 * 188 D-07: the same per-key lists are also returned as `tinyBaseDaysByKeyId` (valid
 * lists only, each ascending and distinct), which the scenario readers hand to the
 * per-key units so the engine sits a key out of those days instead of reading them as
 * 0. Same read, no new query. A failed read or a malformed list gives that key no
 * days, so the scenario readers keep today's arithmetic for that key (KL-4): a missing
 * list never invents a left-out day. Unlike the union above it is not narrowed by
 * `departedHistoryUnavailable`: a key's list describes that key's own stored series,
 * not the drawn curve, and only a unit the builders build from the contributing set
 * ever reads it.
 *
 * The same rows carry each MT5 key's weekend marker (`weekendMarketByKeyId`). Same read; a failed
 * one names none, which leaves every risk figure on the clock it had without the marker.
 */
async function readMarksStart(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  includedKeyIds: string[],
  departedIncluded: ReadonlySet<string>,
  departedHistoryUnavailable: boolean,
  drawnDeribitKeyIds: ReadonlySet<string>,
): Promise<{
  start: string | null;
  trailingSince: string | null;
  optionsCashBasis: boolean;
  tinyBaseDays: string[];
  tinyBaseDaysByKeyId: Record<string, string[]>;
  weekendMarketByKeyId: Record<string, WeekendMarket>;
}> {
  const drawsDeribit = drawnDeribitKeyIds.size > 0;
  if (includedKeyIds.length === 0) {
    return {
      start: null,
      trailingSince: null,
      optionsCashBasis: false,
      tinyBaseDays: [],
      tinyBaseDaysByKeyId: {},
      weekendMarketByKeyId: {},
    };
  }
  const { data, error } = await supabase
    .from("allocator_equity_derived")
    .select("kind, payload")
    .eq("allocator_id", userId)
    .in("kind", includedKeyIds.map((id) => KEY_INPUTS_KIND_PREFIX + id));
  if (error) {
    console.warn(
      "[queries.getMyAllocationDashboard] key_inputs marks_since read failed (naming no recorded-equity start):",
      error.message ?? "unknown supabase error",
    );
    scheduleDerivedRowCapture(
      captureToSentry(error, {
        tags: { op: "getMyAllocationDashboard", reason: "nav_marks_start_read_failed" },
        level: "warning",
      }),
    );
    return {
      start: null,
      trailingSince: null,
      optionsCashBasis: drawsDeribit,
      tinyBaseDays: [],
      tinyBaseDaysByKeyId: {},
      weekendMarketByKeyId: {},
    };
  }
  let earliest: { day: string; keyId: string } | null = null;
  let earliestTrailing: { day: string; keyId: string } | null = null;
  let optionsCashBasis = false;
  const classifiedKeyIds = new Set<string>();
  const tinyBaseDaysByKeyId = new Map<string, string[]>();
  const weekendMarketByKeyId: Record<string, WeekendMarket> = {};
  for (const row of data ?? []) {
    const payload = row.payload as Record<string, unknown> | null;
    const keyId = row.kind.slice(KEY_INPUTS_KIND_PREFIX.length);
    const day = parseMarksStart(payload?.[MARKS_SINCE_FLAG]);
    if (day !== null && (earliest === null || day < earliest.day)) {
      earliest = { day, keyId };
    }
    const trailing = parseMarksStart(payload?.[MARKS_TRAILING_SINCE_FLAG]);
    if (trailing !== null && (earliestTrailing === null || trailing < earliestTrailing.day)) {
      earliestTrailing = { day: trailing, keyId };
    }
    if (isOptionsCashBasis(payload?.[OPTIONS_CASH_BASIS_FLAG])) optionsCashBasis = true;
    if (typeof payload?.[OPTIONS_ACTIVITY_FLAG] === "boolean") classifiedKeyIds.add(keyId);
    const weekendMarket = parseWeekendMarket(payload?.weekend_market);
    if (weekendMarket) weekendMarketByKeyId[keyId] = weekendMarket;
    const rawTinyDays = payload?.[TINY_BASE_DAYS_FLAG];
    const tinyDays = readTinyBaseDays(rawTinyDays);
    if (tinyDays.length > 0) {
      tinyBaseDaysByKeyId.set(keyId, tinyDays);
    } else if (rawTinyDays != null && !(Array.isArray(rawTinyDays) && rawTinyDays.length === 0)) {
      // 188 round 1 (MEDIUM-5, SFH-3): a stored list the reader rejects names no day, and the
      // scenario then reads those days as 0%. Say so once per allocator per window; the key id
      // only, never the value.
      console.warn(
        "[queries.getMyAllocationDashboard] key_inputs tiny_base_days list rejected (naming no near-empty day for this key):",
        keyId,
      );
      if (shouldCaptureDerivedRowRejection(userId, "tiny_base_days_key_malformed")) {
        scheduleDerivedRowCapture(
          captureToSentry(new Error("key_inputs tiny_base_days list rejected"), {
            tags: { op: "getMyAllocationDashboard", reason: "tiny_base_days_malformed" },
            extra: { api_key_id: keyId },
            level: "warning",
          }),
        );
      }
    }
  }
  for (const id of drawnDeribitKeyIds) {
    if (!classifiedKeyIds.has(id)) optionsCashBasis = true;
  }
  const failsClosed = (e: { keyId: string } | null) =>
    e === null || (departedHistoryUnavailable && departedIncluded.has(e.keyId));
  const tinyBaseDays = new Set<string>();
  for (const [keyId, days] of tinyBaseDaysByKeyId) {
    if (failsClosed({ keyId })) continue;
    for (const day of days) tinyBaseDays.add(day);
  }
  return {
    start: failsClosed(earliest) ? null : earliest!.day,
    trailingSince: failsClosed(earliestTrailing) ? null : earliestTrailing!.day,
    optionsCashBasis,
    // ISO calendar days compare chronologically as strings.
    tinyBaseDays: [...tinyBaseDays].sort(),
    tinyBaseDaysByKeyId: Object.fromEntries(tinyBaseDaysByKeyId),
    weekendMarketByKeyId,
  };
}

const DERIVED_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Review C4 SFH-C4-04. The benign flag the derive raises when it leaves a
 * departed key's history out for want of an anchor (`departed_history_unavailable`
 * in `derive_allocator_equity`'s `benign_flag_tokens`, job_worker.py). The name
 * is the writer's; do not rename it here.
 */
const DEPARTED_HISTORY_UNAVAILABLE_FLAG = "departed_history_unavailable";

/**
 * Phase 164.6.6.2.1 plan 17 (D-09, D-20). The benign flag the derive raises when
 * a native-unit account is left out of the dollar total on a day whose BTC close
 * is not stored, with the `unpriced_native_keys` list naming which key and day
 * (`allocator_equity_compose.py`). The name is the writer's; do not rename it
 * here.
 */
const NATIVE_UNPRICED_KEY_OMITTED_FLAG = "native_unpriced_key_omitted";

/**
 * R2-WR-02. One account the derive names under `native_unpriced_key_omitted`.
 * The writer lists three different facts in `unpriced_native_keys`, and each
 * needs its own sentence on the Overview:
 *   - "dated": the account is out of the curve's last day (so out of the total
 *     shown) because that day's BTC close is not stored; `day` is that day.
 *   - "whole": the account is out of the total entirely. The writer could not
 *     read its native row (`reason: "day_unknown"`), or the entry is too damaged
 *     to say anything narrower, so the safe claim is the stronger one.
 *   - "history": the account has interior unpriced days (`hole_days`) and no
 *     missing last day, so it IS in the current total and only the equity
 *     history skips it on `holeDays` days.
 *
 * 291 FX-06: a "dated" or "history" fact also carries the price its days are
 * missing (`input`, see `readPriceInput`); null is a token outside the closed
 * set, which prints no per-input sentence. A "whole" fact names no input.
 */
export type UnpricedNativeAccount = { apiKeyId: string; label: string } & (
  | { kind: "dated"; day: string; input: PriceInput | null }
  | { kind: "whole"; day: null }
  | { kind: "history"; day: null; holeDays: number; input: PriceInput | null }
);

type UnpricedFact =
  | { kind: "dated"; day: string; input: PriceInput | null }
  | { kind: "whole" }
  | { kind: "history"; holeDays: number; input: PriceInput | null };

/** A valid calendar `YYYY-MM-DD` (2026-02-31 passes the shape only; formatCloseDay is the calendar check). */
function isCalendarDay(v: unknown): v is string {
  return typeof v === "string" && DERIVED_DAY.test(v) && formatCloseDay(v) !== "—";
}

/** Classify one writer entry; the key is already known to be the owner's. */
function classifyUnpricedEntry(entry: Record<string, unknown>): UnpricedFact {
  const { day, reason, hole_days: holeDays } = entry;
  const input = readPriceInput(entry.input);
  if (isCalendarDay(day)) return { kind: "dated", day, input }; // hole_days beside it are subordinate
  if (reason === "day_unknown") return { kind: "whole" };
  // History needs an honestly absent last day AND at least one readable interior day. A day that
  // is present but unreadable, or unreadable hole_days, is damage: claim the stronger fact.
  if ((day === null || day === undefined) && Array.isArray(holeDays)) {
    const valid = new Set(holeDays.filter(isCalendarDay));
    if (valid.size > 0) return { kind: "history", holeDays: valid.size, input };
  }
  return { kind: "whole" };
}

/** dated beats whole beats history; among dated the earliest day, among history the larger count. */
function strongerUnpricedFact(a: UnpricedFact, b: UnpricedFact): UnpricedFact {
  const rank = { dated: 0, whole: 1, history: 2 } as const;
  if (a.kind !== b.kind) return rank[a.kind] < rank[b.kind] ? a : b;
  if (a.kind === "dated" && b.kind === "dated") return b.day < a.day ? b : a;
  if (a.kind === "history" && b.kind === "history") return b.holeDays > a.holeDays ? b : a;
  return a;
}

/**
 * Phase 164.6.6.2.1 plan 17 (D-20). The accounts named by the writer's
 * `unpriced_native_keys`, resolved against the owner's own key list. Pure and
 * defensive: `[]` unless `flags` (undefined when the curve is not shown) holds
 * `native_unpriced_key_omitted`. An entry that is not an object with a string
 * `api_key_id` the owner holds is dropped (it names no account of theirs).
 *
 * SFH-02 / WR-02: an entry for the owner's own key whose `day` is missing, null
 * or not a calendar-valid `YYYY-MM-DD` is still NAMED, because the account is
 * out of the total or of its history either way and a date is never printed as
 * a guess. R2-WR-02: what it is named AS is kept (`UnpricedNativeAccount.kind`),
 * so a key with an old two-day gap is not reported as missing from today's
 * total. One entry per key, the strongest fact winning; sorted ascending by
 * label, then key id. When entries are dropped (or the flag has no list at all)
 * the count received vs kept is logged to the console and Sentry, so a name the
 * writer raised never disappears quietly. The log carries counts only: no key
 * id, label or day.
 */
function readUnpricedNativeAccounts(
  flags: unknown,
  derivedPayload: unknown,
  apiKeys: ReadonlyArray<{ id: string; exchange: string; label?: string | null }>,
): UnpricedNativeAccount[] {
  if (!Array.isArray(flags) || !flags.includes(NATIVE_UNPRICED_KEY_OMITTED_FLAG)) {
    return [];
  }
  const raw =
    derivedPayload !== null && typeof derivedPayload === "object"
      ? (derivedPayload as Record<string, unknown>).unpriced_native_keys
      : undefined;
  const entries: unknown[] = Array.isArray(raw) ? raw : [];
  const byId = new Map(apiKeys.map((k) => [k.id, k]));
  const named = new Map<string, UnpricedFact>();
  for (const entry of entries) {
    if (entry === null || typeof entry !== "object") continue;
    const id = (entry as Record<string, unknown>).api_key_id;
    if (typeof id !== "string" || !byId.has(id)) continue;
    const fact = classifyUnpricedEntry(entry as Record<string, unknown>);
    const seen = named.get(id);
    named.set(id, seen === undefined ? fact : strongerUnpricedFact(seen, fact));
  }
  const ownEntries = entries.filter((entry): entry is Record<string, unknown> => {
    if (entry === null || typeof entry !== "object") return false;
    const id = (entry as Record<string, unknown>).api_key_id;
    return typeof id === "string" && byId.has(id);
  });
  const kept = ownEntries.length;
  if (!Array.isArray(raw) || kept < entries.length) {
    const message =
      `[queries.readUnpricedNativeAccounts] the derive flagged ${NATIVE_UNPRICED_KEY_OMITTED_FLAG} ` +
      `but its list could not all be named: received ${entries.length}, kept ${kept}` +
      (Array.isArray(raw) ? "" : " (the list is missing or not an array)");
    console.error(message);
    captureToSentry(new Error(message), {
      tags: { op: "readUnpricedNativeAccounts" },
      level: "warning",
    });
  }
  // OI-6: the same compose writes the token and defines the closed set, so an unknown one is a
  // writer defect. The entry is kept; only its cause goes unsaid, and this line says so.
  const unknownInputs = ownEntries.filter((entry) => readPriceInput(entry.input) === null).length;
  if (unknownInputs > 0) {
    const message =
      `[queries.readUnpricedNativeAccounts] ${unknownInputs} ` +
      `${unknownInputs === 1 ? "entry names" : "entries name"} an unknown price input, ` +
      "so no cause is shown for it";
    console.error(message);
    captureToSentry(new Error(message), {
      tags: { op: "readUnpricedNativeAccounts" },
      level: "warning",
    });
  }
  return Array.from(named, ([apiKeyId, fact]): UnpricedNativeAccount => {
    const k = byId.get(apiKeyId)!;
    const trimmed = typeof k.label === "string" ? k.label.trim() : "";
    const label = trimmed !== "" ? trimmed : k.exchange;
    if (fact.kind === "dated") {
      return { apiKeyId, label, kind: "dated", day: fact.day, input: fact.input };
    }
    if (fact.kind === "history") {
      return { apiKeyId, label, kind: "history", day: null, holeDays: fact.holeDays, input: fact.input };
    }
    return { apiKeyId, label, kind: "whole", day: null };
  }).sort(
    (a, b) =>
      a.label.localeCompare(b.label) || (a.apiKeyId < b.apiKeyId ? -1 : a.apiKeyId > b.apiKeyId ? 1 : 0),
  );
}

/** The benign flag the compose raises when it names a key in `failing_key_exits` (plan 186-07). */
export const FAILING_KEY_EXITED_FLAG = "failing_key_exited";

/**
 * Phase 186 plan 08. One key the stored total stopped counting or holds at its
 * last complete read. `reason` is the compose's closed set; `day` is the last
 * day the total counts the key, `null` when it never counted.
 */
export type FailingKeyExit = {
  apiKeyId: string;
  label: string;
  reason: "sync_failing" | "read_incomplete";
  day: string | null;
};

/**
 * Phase 186 plan 08 (D-03, D-05, D-07, SC-4). The keys named by the compose's
 * `failing_key_exits`, resolved against the owner's own key list. Pure: `[]`
 * unless `flags` (undefined when the curve is not shown) holds
 * `failing_key_exited`. Modelled on `readUnpricedNativeAccounts`.
 */
export function readFailingKeyExits(
  flags: unknown,
  derivedPayload: unknown,
  apiKeys: ReadonlyArray<{ id: string; exchange: string; label?: string | null }>,
): FailingKeyExit[] {
  if (!Array.isArray(flags) || !flags.includes(FAILING_KEY_EXITED_FLAG)) {
    return [];
  }
  const raw =
    derivedPayload !== null && typeof derivedPayload === "object"
      ? (derivedPayload as Record<string, unknown>).failing_key_exits
      : undefined;
  const entries: unknown[] = Array.isArray(raw) ? raw : [];
  const byId = new Map(apiKeys.map((k) => [k.id, k]));
  const out: FailingKeyExit[] = [];
  for (const entry of entries) {
    if (entry === null || typeof entry !== "object") continue;
    const { api_key_id: id, reason, day } = entry as Record<string, unknown>;
    // T-186-18: only a key the OWNER holds is named. T-186-19: a reason from the
    // closed set, and a day that is a real calendar day or an honest null.
    if (typeof id !== "string") continue;
    const k = byId.get(id);
    if (k === undefined) continue;
    if (reason !== "sync_failing" && reason !== "read_incomplete") continue;
    if (day !== null && !isCalendarDay(day)) continue;
    const trimmed = typeof k.label === "string" ? k.label.trim() : "";
    out.push({ apiKeyId: id, label: trimmed !== "" ? trimmed : k.exchange, reason, day });
  }
  if (!Array.isArray(raw) || out.length < entries.length) {
    // T-186-20: counts only, never a key id, label or day.
    const message =
      `[queries.readFailingKeyExits] the derive flagged ${FAILING_KEY_EXITED_FLAG} ` +
      `but its list could not all be named: received ${entries.length}, kept ${out.length}` +
      (Array.isArray(raw) ? "" : " (the list is missing or not an array)");
    console.error(message);
    captureToSentry(new Error(message), {
      tags: { op: "readFailingKeyExits" },
      level: "warning",
    });
  }
  return out.sort(
    (a, b) =>
      a.label.localeCompare(b.label) || (a.apiKeyId < b.apiKeyId ? -1 : a.apiKeyId > b.apiKeyId ? 1 : 0),
  );
}

/**
 * Phase 289 plan 08 (BAUM-03, T-289-18). The shared defence of the two S3 readers below: the
 * stored list under `field`, kept entry by entry. The payload must be a version 2 object (a
 * row from an older writer carries neither list) and, unlike `readKeyTerminals`, it does NOT
 * need `is_trustworthy`: both lists name facts of the compose run, and a refused book is
 * exactly when a "balance read failed" line explains the refusal. An absent field is `[]`
 * (both lists are written only when non-empty); a field that is not an array is damage.
 * Owner-held ids only, one entry per key (the first, in id order), and a drop is counted
 * and reported ONCE with counts only: no id, label, day or reason reaches the log or Sentry.
 */
function readStoredKeyList<T extends { apiKeyId: string }>(
  op: string,
  field: string,
  payload: unknown,
  apiKeys: ReadonlyArray<{ id: string }>,
  parse: (entry: Record<string, unknown>) => Omit<T, "apiKeyId"> | null,
): T[] {
  if (payload === null || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  if (record.version !== 2) return [];
  const raw = record[field];
  if (raw === undefined) return [];
  const entries: unknown[] = Array.isArray(raw) ? raw : [];
  const owned = new Set(apiKeys.map((k) => k.id));
  const byId = new Map<string, T>();
  for (const entry of entries) {
    if (entry === null || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const id = rec.api_key_id;
    if (typeof id !== "string" || !owned.has(id)) continue;
    const parsed = parse(rec);
    if (parsed === null || byId.has(id)) continue;
    byId.set(id, { apiKeyId: id, ...parsed } as T);
  }
  if (!Array.isArray(raw) || byId.size < entries.length) {
    const message =
      `[queries.${op}] the stored ${field} list could not all be named: received ` +
      `${entries.length}, kept ${byId.size}` +
      (Array.isArray(raw) ? "" : " (the list is not an array)");
    console.error(message);
    captureToSentry(new Error(message), { tags: { op }, level: "warning" });
  }
  return [...byId.values()].sort((a, b) =>
    a.apiKeyId < b.apiKeyId ? -1 : a.apiKeyId > b.apiKeyId ? 1 : 0,
  );
}

/**
 * Phase 289 plan 08 (BAUM-03). The keys the compose left out of AUM by their anchor
 * (`payload.key_omissions`: `{api_key_id, reason}`, the reason one of the closed set). A
 * `nonpositive` entry also carries `day` (Phase 302); one that is null, absent (an older row) or not
 * a calendar day reads null, because a key left out of AUM stays named.
 */
export function readKeyOmissions(
  payload: unknown,
  apiKeys: ReadonlyArray<{ id: string }>,
): KeyOmission[] {
  return readStoredKeyList<KeyOmission>(
    "readKeyOmissions",
    KEY_OMISSIONS_FIELD,
    payload,
    apiKeys,
    (e) =>
      typeof e.reason === "string" &&
      (KEY_OMISSION_REASONS as readonly string[]).includes(e.reason)
        ? {
            reason: e.reason as KeyOmissionReason,
            ...(e.reason === "nonpositive" ? { day: isCalendarDay(e.day) ? e.day : null } : {}),
          }
        : null,
  );
}

/**
 * Phase 289 plan 08 (BAUM-03). The keys whose live read found no capital after a day
 * (`payload.no_capital_exited_keys`: `{api_key_id, reason, day}`, `dust` or `nonpositive`,
 * the day a real calendar day). Same defences as `readKeyOmissions`.
 */
export function readNoCapitalExitedKeys(
  payload: unknown,
  apiKeys: ReadonlyArray<{ id: string }>,
): NoCapitalExitedKey[] {
  return readStoredKeyList<NoCapitalExitedKey>(
    "readNoCapitalExitedKeys",
    NO_CAPITAL_EXITED_FIELD,
    payload,
    apiKeys,
    (e) =>
      typeof e.reason === "string" &&
      (NO_CAPITAL_EXIT_REASONS as readonly string[]).includes(e.reason) &&
      isCalendarDay(e.day)
        ? { reason: e.reason as NoCapitalExitReason, day: e.day }
        : null,
  );
}

/**
 * The pre-167.1.2 curve check: trustworthy + a non-empty well-formed curve.
 * Does NOT require version 2. `extractTrustworthyDerivedSeries` builds on it
 * and adds the version-2 returns check. The producer also stamps
 * `equityCurveSource` / `derivedCurveComputedAt` from it (a provenance stamp,
 * not a gate: nothing renders or hides on it while the book is rebuilding).
 */
function trustworthyDerivedCurve(payload: unknown): DailyPoint[] | null {
  if (payload === null || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.is_trustworthy !== true) return null;
  const curve = p.curve;
  if (!Array.isArray(curve)) return null;
  const points: DailyPoint[] = [];
  for (const raw of curve) {
    if (raw === null || typeof raw !== "object") return null;
    const point = raw as Record<string, unknown>;
    const date = point.date;
    const equityUsd = point.equity_usd;
    // F4a: require a strict YYYY-MM-DD calendar day — a non-empty but malformed
    // date string (e.g. "not-a-date", "2026/03/10") would otherwise reach
    // parseISO / the SVG x-scale as a NaN coordinate.
    if (typeof date !== "string" || !DERIVED_DAY.test(date)) return null;
    if (typeof equityUsd !== "number" || !Number.isFinite(equityUsd)) {
      return null;
    }
    points.push({ date, value: equityUsd });
  }
  // B2 (115.1-close): an EMPTY curve is not a renderable series.
  return points.length > 0 ? points : null;
}

/**
 * Phase 167.1.2 plan 11 (D-06, T-167.1.2-21). The display series.
 *
 * Returns the curve and the persisted flow-neutral returns ONLY when
 * `version === 2`, `is_trustworthy === true`, the curve is well-formed as
 * `trustworthyDerivedCurve`, and `returns` is a non-empty array of
 * `{ date: YYYY-MM-DD, r: finite number }` in strictly ascending date order.
 * Any other shape — a v1 row, a missing or reordered returns array, one
 * non-finite `r` — returns null. The JSONB is worker-written and untrusted.
 */
export function extractTrustworthyDerivedSeries(
  payload: unknown,
): { curve: DailyPoint[]; returns: DailyPoint[] } | null {
  if (payload === null || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.version !== 2) return null;
  const curve = trustworthyDerivedCurve(payload);
  if (!curve) return null;
  const returns = p.returns;
  if (!Array.isArray(returns) || returns.length === 0) return null;
  const points: DailyPoint[] = [];
  let prevDate = "";
  for (const raw of returns) {
    if (raw === null || typeof raw !== "object") return null;
    const point = raw as Record<string, unknown>;
    const date = point.date;
    const r = point.r;
    if (typeof date !== "string" || !DERIVED_DAY.test(date)) return null;
    if (prevDate !== "" && date <= prevDate) return null;
    if (typeof r !== "number" || !Number.isFinite(r)) return null;
    prevDate = date;
    points.push({ date, value: r });
  }
  return { curve, returns: points };
}

/**
 * Review C2 round 2 SFH-R2-05. Schedule a derived-row capture so it survives
 * the response flush. `captureToSentry` returns its import chain for exactly
 * this: a discarded chain can be reaped on a cold finish and the alert is lost.
 * `after()` hands it to the platform's `waitUntil` (Next 16 docs: usable from
 * Server Components, which is where `getMyAllocationDashboard` runs).
 *
 * The fallback is NOT optional (same shape as `ratelimit.ts`'s
 * `scheduleLimiterCapture`): `after()` throws synchronously outside a request
 * scope, and an observability call must never throw into the dashboard read.
 * The console line before each capture is the local trace either way.
 */
function scheduleDerivedRowCapture(capture: Promise<void>): void {
  try {
    after(() => capture.catch(() => {}));
  } catch {
    console.warn(
      "[queries.getMyAllocationDashboard] scheduling capture via queueMicrotask fallback (non-request scope)",
    );
    queueMicrotask(() => {
      void capture.catch(() => {});
    });
  }
}

/**
 * Review C2 round 3 R3-WR-04. How long one (allocator, rejection) pair stays
 * reported. `router.refresh()` re-runs the dashboard read every 30 s while the
 * Overview is open (AllocationsTabs' PERFORMANCE_POLL_INTERVAL_MS), and an
 * untrustworthy row can last for days. Capturing on every load was ~120 events
 * an hour per open tab, which kept the Sentry issue permanently active.
 */
export const DERIVED_ROW_CAPTURE_WINDOW_MS = 6 * 60 * 60 * 1000;

// ponytail: per-instance and in memory. It resets on a cold start, and each
// warm instance keeps its own window, so the real ceiling is one event per
// (allocator, rejection) per 6 h per instance, not per deployment. Entries are
// never evicted; the map holds at most one per allocator per rejection token.
const derivedRowCaptureLastAt = new Map<string, number>();

/**
 * Whether this (allocator, rejection) may be reported now; records it if so.
 * The same window damps the Phase 235 HOLD-04 marker-read capture, which the
 * Overview poll would otherwise repeat every 30 s.
 */
export function shouldCaptureDerivedRowRejection(
  allocatorId: string,
  rejection:
    | DerivedPayloadRejection
    | "tiny_base_days_key_malformed"
    | "tiny_base_days_strategy_malformed"
    | "holdings_marker_read_failed",
): boolean {
  const key = `${allocatorId}:${rejection}`;
  const now = Date.now();
  const last = derivedRowCaptureLastAt.get(key);
  if (last !== undefined && now - last < DERIVED_ROW_CAPTURE_WINDOW_MS) return false;
  derivedRowCaptureLastAt.set(key, now);
  return true;
}

/** @internal Test-only reset of the R3-WR-04 capture window. */
export function __resetDerivedRowCaptureThrottleForTests(): void {
  derivedRowCaptureLastAt.clear();
}

/** Why the reader refused a PRESENT derived row. A token, never a value. */
export type DerivedPayloadRejection = "not_version_2" | "untrustworthy" | "malformed";

/**
 * Review C2 SFH-05 (reader half). `null` when `extractTrustworthyDerivedSeries`
 * accepts the payload, else the first thing it refuses: a pre-v2 row, a row the
 * writer marked untrustworthy, or any other shape defect. The reader uses it
 * to report a present-but-rejected row (token only) and to tell the outcomes
 * the daily recompute answers (no row yet, or a pre-v2 row, which the daily
 * compose rewrites as v2: review C2 round 2 R2-CR-03) apart from the ones it
 * does not.
 */
export function derivedPayloadRejection(
  payload: unknown,
): DerivedPayloadRejection | null {
  if (extractTrustworthyDerivedSeries(payload) !== null) return null;
  if (payload === null || typeof payload !== "object") return "malformed";
  const p = payload as Record<string, unknown>;
  if (p.version !== 2) return "not_version_2";
  if (p.is_trustworthy !== true) return "untrustworthy";
  return "malformed";
}

/**
 * Review C2 SFH-06. The derived-row read's outcome when the read itself
 * failed, as distinct from "no row" (`null`). The producer turns it into
 * `history_read_failed`, never into a promise of a daily recompute.
 */
export const DERIVED_ROW_READ_FAILED = "read_failed" as const;

/** What the `allocator_equity_derived` read hands the producer. */
export type DerivedEquityRowRead =
  | { payload: unknown; computed_at: string | null }
  | null
  | typeof DERIVED_ROW_READ_FAILED;


/**
 * Review C2 round 3 R3-WR-03 / SFH-R3-04, widened by 167.1.2.1.1 SC-1 (D-04).
 * The reason for a v2 row the writer marked untrustworthy. The tokens are read
 * from `degrade_reasons` (where job_worker puts them, never in `flags`), and the
 * most actionable cause wins, so the writer's sorted array order never decides:
 *
 *   1. `shared_account_no_working_key`: the one the owner can fix. 167.1.2.1.1
 *      SC-2 (D-03, D-04): `failing_key_series_ended` (a lone failing key whose series
 *      stopped before the book's last day) shares this slot and this line, since it is
 *      the same fact and the same owner action.
 *   2. `account_identity_collision` / `account_duplicate`: the derive refused
 *      the book (SC-1 persists the refusal instead of deleting the row) and the
 *      line is `duplicate_account`. Since Phase 183 D-01 only
 *      `account_identity_collision` is written, for two COUNTED keys on one
 *      account; `account_duplicate` is a pre-Phase-183 refusal row, read until
 *      the next derive replaces it.
 *   2b. `account_identity_pending` (167.1.2.1.1 SC-6, D-03/D-04): two or more unknown
 *      working keys on one stamping venue may be one account counted twice. The
 *      existing identity-pending line, after a duplicate and before the history lines.
 *   3. `shared_account_history_truncated`. 167.1.2.1.1 SC-3 (D-03, D-04):
 *      `shared_account_flows_disagree` (stitched members list different flows for an
 *      owned day) reads this same existing line.
 *   4. `compose_incomplete` / `compose_empty` ALONE: the derive is waiting on
 *      its siblings or has nothing to draw yet, which the daily recompute does
 *      answer: `awaiting_derivation`. Next to ANY other token (for example
 *      `dropped_key`) it is not a wait, so it falls through. `compose_empty_blocked`
 *      is a different token, so a blocking cause cannot be swallowed by the wait.
 *   5. Every other token, and a payload with no readable tokens, keeps
 *      `derivation_rejected` (`returns_read_cap`, `input_corrupt`,
 *      `compose_refused`, `compose_empty_blocked`, every other blocker).
 *
 * No new line exists for any refusal token: each maps onto one the owner already
 * sees. The table both runtimes and the census assert is
 * analytics-service/tests/fixtures/derive_refusal_rows.json.
 *
 * Residual (recorded): alongside another blocker (for example `dropped_key`)
 * the named line is still true, but fixing the key alone may not unlock the
 * history. The TS side does not mirror the writer's blocking set.
 */
function untrustworthyRebuildReason(
  payload: unknown,
): Extract<
  MissingSeriesReason,
  | "awaiting_derivation"
  | "derivation_rejected"
  | "duplicate_account"
  | "account_identity_pending"
  | "shared_account_no_working_key"
  | "shared_account_history_truncated"
> {
  const tokens =
    payload !== null && typeof payload === "object"
      ? (payload as Record<string, unknown>).degrade_reasons
      : undefined;
  if (!Array.isArray(tokens)) return "derivation_rejected";
  if (
    tokens.includes("shared_account_no_working_key") ||
    tokens.includes("failing_key_series_ended")
  ) {
    return "shared_account_no_working_key";
  }
  if (tokens.includes("account_duplicate") || tokens.includes("account_identity_collision")) {
    return "duplicate_account";
  }
  if (tokens.includes("account_identity_pending")) {
    return "account_identity_pending";
  }
  if (
    tokens.includes("shared_account_history_truncated") ||
    tokens.includes("shared_account_flows_disagree")
  ) {
    return "shared_account_history_truncated";
  }
  if (
    tokens.length === 1 &&
    (tokens[0] === "compose_incomplete" || tokens[0] === "compose_empty")
  ) {
    return "awaiting_derivation";
  }
  return "derivation_rejected";
}


/**
 * Review C2 round 2 IN-04. The keys a `key_not_syncing` reason is about:
 * identity-pending (the same `identityStillPending` rule the readiness check
 * uses) AND failing to sync. `equityHistoryReadiness` returns
 * `key_not_syncing` iff this list is non-empty, so the renderer can name the
 * key when there is exactly one.
 */
export function notSyncingIdentityPendingKeyIds(
  apiKeys: readonly EquityHistoryKey[],
): string[] {
  const byId = new Map<string, EquityHistoryKey>();
  for (const key of apiKeys) byId.set(key.id, key);
  return apiKeys
    .filter((key) => identityStillPending(key, byId) && failingToSync(key))
    .map((key) => key.id);
}

/**
 * Phase 198 plan 03 (D-01). The sibling of `notSyncingIdentityPendingKeyIds`:
 * the identity-pending keys that are NOT failing to sync, the ones an
 * `account_identity_pending` reason is about. Same `identityStillPending` and
 * `failingToSync` predicates, so the two lists partition the pending set that
 * `equityHistoryReadiness` holds on.
 */
export function identityPendingKeyIds(apiKeys: readonly EquityHistoryKey[]): string[] {
  const byId = new Map<string, EquityHistoryKey>();
  for (const key of apiKeys) byId.set(key.id, key);
  return apiKeys
    .filter((key) => identityStillPending(key, byId) && !failingToSync(key))
    .map((key) => key.id);
}

/** The latest `YYYY-MM-DD` in a series, or null when it is empty. Order-independent. */
function latestSeriesDay(points: readonly { date: string }[] | undefined): string | null {
  let latest: string | null = null;
  for (const point of points ?? []) {
    if (latest === null || point.date > latest) latest = point.date;
  }
  return latest;
}

/**
 * The producer input shared by `deriveKeyDataGapsField` and
 * `deriveSharedAccountFailingGroupsField` (Phase 235 HOLD-05): one construction,
 * so both read the same identity, owner ids and reason.
 */
function keyDataGapsInput(
  apiKeys: readonly EquityHistoryKey[],
  phase07: Pick<
    MyAllocationDashboardPayload,
    | "equityHistoryState"
    | "equityHistoryRebuildReason"
    | "equityHistoryNotSyncingKeyIds"
    | "failingKeyExits"
    | "equityDailyPoints"
  >,
  perKeyReturnsByApiKeyId: Readonly<Record<string, readonly { date: string }[]>>,
  todayIso: string,
): KeyDataGapsInput {
  const lastSeriesDayByKey: Record<string, string> = {};
  for (const key of apiKeys) {
    const last = latestSeriesDay(perKeyReturnsByApiKeyId[key.id]);
    if (last !== null) lastSeriesDayByKey[key.id] = last;
  }
  // 225 CONN-03 (CONTEXT Q6): group by the same server-aware identity the derive
  // and the key card use (exchange case-blind, login, canonical server), so a gap
  // line never names a key on another server of the same login. It also carries
  // the exchange, so two exchanges with an equal account id no longer group,
  // which is correct.
  const loginIdentity = accountLoginIdentity(
    apiKeys.map((key) => ({
      id: key.id,
      exchange: key.exchange,
      venue_account_id: key.venue_account_id,
      venue_server: key.venue_server ?? null,
      disconnected_at: key.disconnected_at,
      sync_status: key.sync_status,
      history_inclusion: null,
      first_returns_day: null,
      last_returns_day: null,
    })),
  );
  return {
    ownKeyIds: apiKeys.map((key) => key.id),
    reason: phase07.equityHistoryRebuildReason,
    notSyncingKeyIds: phase07.equityHistoryNotSyncingKeyIds ?? [],
    identityPendingKeyIds: identityPendingKeyIds(apiKeys),
    keyAccounts: apiKeys.map((key) => ({
      id: key.id,
      accountId: loginIdentity.get(key.id) ?? null,
      shareKind: key.account_share_kind,
      failing: failingToSync(key),
    })),
    failingKeyExits: phase07.failingKeyExits ?? [], // gitleaks:allow (identifier, not a secret)
    lastSeriesDayByKey,
    curveLastDay:
      phase07.equityHistoryState === "ready"
        ? latestSeriesDay(phase07.equityDailyPoints)
        : null,
    yesterdayUtc: previousUtcDay(todayIso),
  };
}

/**
 * Phase 198 plan 03 (D-01, ROUTE-07). The `keyDataGaps` payload field: which
 * of the owner's keys is missing which days, derived from data the dashboard
 * read already holds (no new query). Pure, so `getMyAllocationDashboard` computes
 * it once and spreads it into both payload literals.
 *
 * The account identity stays inside this function: `venue_account_id` is read
 * to group two keys on one account and is not copied to the result, which holds
 * only the owner's own key ids (T-186-18 precedent). `todayIso` is the SERVER's
 * UTC day; the reference day is never a client clock.
 *
 * While the history rebuilds, `failingKeyExits` is empty by construction, so the
 * rebuilding entries come from the per-key series and the key list; on a ready
 * book the exit entries come from `failingKeyExits` and the curve's last day.
 */
export function deriveKeyDataGapsField(
  apiKeys: readonly EquityHistoryKey[],
  phase07: Pick<
    MyAllocationDashboardPayload,
    | "equityHistoryState"
    | "equityHistoryRebuildReason"
    | "equityHistoryNotSyncingKeyIds"
    | "failingKeyExits"
    | "equityDailyPoints"
  >,
  perKeyReturnsByApiKeyId: Readonly<Record<string, readonly { date: string }[]>>,
  todayIso: string,
): KeyDataGap[] {
  return computeKeyDataGaps(keyDataGapsInput(apiKeys, phase07, perKeyReturnsByApiKeyId, todayIso));
}

/**
 * Phase 235 HOLD-05 and T-186-18. The `sharedAccountFailingGroups` payload
 * field: owner key ids grouped per all-failing shared account, built from the
 * SAME input as `deriveKeyDataGapsField` (one private builder), so the two can
 * never disagree about identity, owner ids or the reason. The account identity
 * stays inside the builder and never reaches the result.
 */
export function deriveSharedAccountFailingGroupsField(
  apiKeys: readonly EquityHistoryKey[],
  phase07: Pick<
    MyAllocationDashboardPayload,
    | "equityHistoryState"
    | "equityHistoryRebuildReason"
    | "equityHistoryNotSyncingKeyIds"
    | "failingKeyExits"
    | "equityDailyPoints"
  >,
  perKeyReturnsByApiKeyId: Readonly<Record<string, readonly { date: string }[]>>,
  todayIso: string,
): string[][] {
  return computeSharedAccountFailingGroups(
    keyDataGapsInput(apiKeys, phase07, perKeyReturnsByApiKeyId, todayIso),
  );
}


/**
 * Phase 07 / 07-03: compute the Phase 07 payload derivations shared by
 * both branches (portfolio-exists and !portfolio). The dashboard function
 * is the only production caller.
 *
 * @internal Exported for unit testing only (Phase 110.1 / DOGFOOD-1): the
 * `hasConnectedKeys` derivation is the exact wiring under regression — a test
 * must be able to prove this builder invokes `isPerKeyDailiesEligibleKey`
 * (not `activeKeys.length`), so it exercises the real derivation, not just the
 * predicate in isolation.
 */
export function derivePhase07Fields(
  apiKeys: Array<{
    id: string;
    is_active: boolean;
    exchange: string;
    // Phase 164.6.6.2.1 plan 17: the owner's own name for the key, read by the
    // D-20 unpriced-account note. Optional so fixtures that predate it compile;
    // getUserApiKeys projects it.
    label?: string | null;
    sync_status: string | null;
    last_sync_at: string | null;
    // DOGFOOD-1 (Phase 110.1): required by isPerKeyDailiesEligibleKey to
    // distinguish a genuinely connected key from a soft-disconnected one.
    disconnected_at: string | null;
    // Phase 167.1.2 plan 11: read by equityHistoryReadiness. Required, not
    // optional: a key list that omits them would read every duplicate as
    // absent and a double-counted book as ready. getUserApiKeys projects all
    // of them (API_KEY_USER_COLUMNS).
    venue_account_id: string | null;
    account_share_kind: string | null;
    account_shared_with_api_key_id: string | null;
  }>,
  holdingsRows: Array<{
    symbol: string;
    quantity: number;
    mark_price: number | null;
    value_usd: number;
    venue: string;
    holding_type: "spot" | "derivative";
    asof: string;
    api_key_id: string;
    // M-04: nullable to match allocator_holdings DB column (spot rows have
    // side=null from the sync worker).
    side: "long" | "short" | "flat" | null;
    entry_price: number | null;
    unrealized_pnl_usd: number | null;
    // Phase 164.6.6.2.1 plan 17: optional here so a fixture that predates the
    // column compiles; the dashboard read projects it on every row.
    quantity_unit?: string | null;
    // Phase 291 plan 03: the stored price_basis JSON path of raw_payload, untrusted until
    // `readPriceBasis` parses it. Optional for the same reason as `quantity_unit`.
    price_basis?: unknown;
    // Phase 170.4 plan 07 (D-10): required. allocator_holdings.updated_at is
    // NOT NULL DEFAULT now(); the one-key-per-account-day rule compares it, and
    // a row without one is a contract violation (HoldingsUpdatedAtError).
    updated_at: string;
  }>,
  // Phase 115.1 / BACKBONE-02 (RD-1). The row read from the NEW keyed
  // `allocator_equity_derived` surface (kind='equity_curve'), or null when
  // there is no row. Threaded in so the ONE producer site below can gate the
  // $-equity series onto the derived curve. Since plan 11 there is no legacy
  // snapshot render to fall back to: without an accepted row the history is
  // rebuilding. Review C2 SFH-06: or DERIVED_ROW_READ_FAILED when the read
  // itself failed, which the producer names as `history_read_failed`.
  derivedEquityRow: DerivedEquityRowRead,
  // Review C4 round 2 WR-R2-03: the read's `partialReads`. Defaulted so
  // callers that pass no holdings read (fixtures) name no key.
  partialReads: ReadonlyArray<{ api_key_id: string; asof: string }> = [],
  // Phase 170.4 plan 07 (D-10): each contributing key's exchange-account token
  // (`fetchLatestHoldingsPerKey`'s `accountByKey`). The `{}` default serves callers
  // that pass no holdings rows; a counted row whose key it lacks throws
  // `HoldingsIdentityError` (Phase 235 HOLD-01).
  accountByKey: Readonly<Record<string, string>> = {},
): Pick<
  MyAllocationDashboardPayload,
  | "holdingsSummary"
  | "snapshotCount"
  | "allKeysStale"
  | "lastSyncAt"
  | "hasSyncing"
  | "equityDailyPoints"
  | "equityDailyReturns"
  | "equityCurveSource"
  | "derivedCurveComputedAt"
  | "equityHistoryState"
  | "equityHistoryRebuildReason"
  | "equityHistoryNotSyncingKeyIds"
  | "departedHistoryUnavailable"
  | "unpricedNativeAccounts"
  | "failingKeyExits"
  | "keyTerminals"
  | "bookAssetClass"
  | "keyContributions"
  | "keyOmissions"
  | "noCapitalExitedKeys"
  | "partialPositionReads"
  | "holdingsFingerprintRows"
  | "activeVenues"
  | "hasConnectedKeys"
> & {
  /** The drawn curve's leg roster; the caller reads it and does not ship it. */
  bookLegKeyIds: string[] | null;
} {
  const activeKeys = apiKeys.filter((k) => k.is_active);
  // DOGFOOD-1 (Phase 110.1): the connected-keys SIGNAL uses the canonical
  // isPerKeyDailiesEligibleKey predicate, NOT `activeKeys.length` — a
  // soft-disconnected (disconnected_at != null) or credential-revoked
  // (sync_status='revoked') key keeps is_active=true (routers/cron.py sets
  // those columns without deactivating) but is NOT connected. `activeKeys`
  // above stays is_active-only on purpose: it feeds the factsheet "markets"
  // line (activeVenues), where the historically-active venue set is correct.
  const hasConnectedKeys = apiKeys.some(isPerKeyDailiesEligibleKey);
  // B14: single-source the sync-staleness decision in deriveSyncFreshness so the
  // 24h cutoff + the two independent stale/syncing predicates cannot drift per
  // surface (NEW-C09-04). The three fields below stay the payload read-contract
  // for the dashboard's KpiStrip / EmptyState / ScenarioComposer / EquityChart.
  const freshness = deriveSyncFreshness(apiKeys);
  const allKeysStale = freshness.allStale;
  const lastSyncAt = freshness.lastSyncAt;
  const hasSyncing = freshness.syncing;

  // Phase 167.1.2 plan 11 — the ONE producer of the display series. Ready only
  // when equityHistoryReadiness says so (v2 series, ccxt identity known).
  // Otherwise both arrays are empty.
  // Snapshots are not a display fallback.
  const derivedReadFailed = derivedEquityRow === DERIVED_ROW_READ_FAILED;
  const derivedRow = derivedReadFailed ? null : derivedEquityRow;
  const derivedPayload = derivedRow?.payload ?? null;
  const series = extractTrustworthyDerivedSeries(derivedPayload);
  // Review C2 SFH-05 / SFH-06: a missing row waits on the daily recompute. A
  // present v2 row the reader rejects already had its recompute, and a failed
  // read says nothing about the history at all. Review C2 round 2 R2-CR-03: a
  // pre-v2 row is a wait too. It passed every check its writer ran; only the
  // reader's contract moved, and the daily compose rewrites it as v2.
  const rejection =
    derivedRow !== null ? derivedPayloadRejection(derivedRow.payload) : null;
  const missingSeriesReason: MissingSeriesReason = derivedReadFailed
    ? "history_read_failed"
    : rejection === null || rejection === "not_version_2"
      ? "awaiting_derivation"
      : rejection === "untrustworthy"
        ? untrustworthyRebuildReason(derivedPayload)
        : "derivation_rejected";
  const readiness = equityHistoryReadiness(apiKeys, series, missingSeriesReason);
  const equityHistoryState = readiness.state;
  const equityHistoryRebuildReason = readiness.reason;
  const equityHistoryNotSyncingKeyIds =
    equityHistoryRebuildReason === "key_not_syncing"
      ? notSyncingIdentityPendingKeyIds(apiKeys)
      : [];
  // Review C4 SFH-C4-04: the writer's token, read defensively (the JSONB is
  // worker-written and untrusted), and only for the curve on screen.
  const payloadFlags =
    derivedPayload !== null && typeof derivedPayload === "object"
      ? (derivedPayload as Record<string, unknown>).flags
      : undefined;
  const departedHistoryUnavailable =
    equityHistoryState === "ready" &&
    Array.isArray(payloadFlags) &&
    payloadFlags.includes(DEPARTED_HISTORY_UNAVAILABLE_FLAG);
  // Phase 164.6.6.2.1 plan 17 (D-20): the accounts the total leaves out on an
  // unpriced day, named. Same defensive read as the flag above: the JSONB is
  // worker-written and untrusted, so only a string key id the owner holds and a
  // real `YYYY-MM-DD` day get through, and only for the curve on screen.
  const unpricedNativeAccounts = readUnpricedNativeAccounts(
    equityHistoryState === "ready" ? payloadFlags : undefined,
    derivedPayload,
    apiKeys,
  );
  // Phase 186 plan 08 (D-03, D-05, D-07): the keys the total stopped counting
  // or holds at their last complete read, named. Same defences, same gate.
  const failingKeyExits = readFailingKeyExits(
    equityHistoryState === "ready" ? payloadFlags : undefined,
    derivedPayload,
    apiKeys,
  );
  // Phase 289 plan 05: the per-key terminals of the curve on screen. Same gate as
  // the readers above; `null` (not `[]`) when the curve is hidden or predates 289.
  const keyTerminals =
    equityHistoryState === "ready" ? readKeyTerminals(derivedPayload, apiKeys) : null;
  // Phase 293 (PERF-02, PERF-01). `apiKeys` is every key of the user, so a
  // disconnected or deleted leg keeps its venue; an id with no row reads crypto.
  const bookLegKeyIds = equityHistoryState === "ready" ? readReturnLegs(derivedPayload) : null;
  const bookClock = bookAssetClass(
    bookLegKeyIds,
    Object.fromEntries(apiKeys.map((k) => [k.id, k.exchange])),
  );
  const keyContributions =
    equityHistoryState === "ready" ? readKeyContributions(derivedPayload) : null;
  // Phase 289 plan 08 (BAUM-03): the two S3 lists. NOT behind the `ready` gate and NOT
  // behind `is_trustworthy`: they name facts of the compose run, and a refused book is
  // exactly when a "balance read failed" line explains it.
  const keyOmissions = readKeyOmissions(derivedPayload, apiKeys);
  const noCapitalExitedKeys = readNoCapitalExitedKeys(derivedPayload, apiKeys);
  const equityDailyPoints: DailyPoint[] =
    equityHistoryState === "ready" && series ? series.curve : [];
  const equityDailyReturns: DailyPoint[] =
    equityHistoryState === "ready" && series ? series.returns : [];
  // Phase 176 (D-02, D-07): the warm-up count is the drawn derived curve's day
  // count, null while the history is not ready (see the payload field doc).
  const snapshotCount =
    equityHistoryState === "ready" ? equityDailyPoints.length : null;
  // Ready always stamps "derived", and EquityChart (mounted in "ready" only) is
  // the one production reader. Review C3 SFH-C3-02 / IN-02: while rebuilding,
  // no consumer reads either field. Plan 14 removed the Overview warm-up and
  // Scenario disclosure readers; both choose by equityHistoryState (D-15). Do
  // NOT restore a source-based gate. The rebuilding-state stamp is kept only
  // because it is where the trust check stays observable while D-02 withholds
  // the curve: FLIPRETRY-03 in queries.test.ts and the plan-05 arms in
  // queries.my-allocation.test.ts pin it. Phase 224 DEAD-03: the value is
  // "derived" or ABSENT; the absence is that observable result.
  const curveForSource = trustworthyDerivedCurve(derivedPayload);
  const equityCurveSource: "derived" | undefined =
    equityHistoryState === "ready" || curveForSource !== null
      ? "derived"
      : undefined;
  const derivedCurveComputedAt =
    curveForSource !== null ? (derivedRow?.computed_at ?? null) : null;

  // f9: sorted deduped display-cased venues from active keys.
  const activeVenues = Array.from(
    new Set(
      activeKeys.map(
        (k) => VENUE_DISPLAY[k.exchange.toLowerCase()] ?? k.exchange,
      ),
    ),
  ).sort();

  // One row per KEY and {venue}:{symbol}:{holding_type}, latest asof within a
  // key. Input order is IRRELEVANT for correctness: the read
  // (fetchLatestHoldingsPerKey) concatenates the keys' rows in no guaranteed
  // order. Do NOT flip the comparator to "first-seen wins" thinking ordering
  // is guaranteed.
  //
  // NEW-C03-02: the scope is `${venue}:${symbol}:${holding_type}`, not just
  // `symbol`. Keying on symbol alone silently collapsed multi-venue
  // (Binance BTC + OKX BTC) and spot+derivative (BTC-spot + BTC-perp)
  // holdings to a single row. The scope_ref keyspace used everywhere else in
  // the pipeline uses this triple-key format (see buildHoldingRef).
  //
  // Phase 170.4 D-08 ("One Key is One Strategy", founder 2026-10-11): holdings
  // from different API keys are never merged. This map used to key by the scope
  // alone, so two live keys holding one symbol on one venue lost one key's
  // position (Holdings understated, and under D-01 Exposure would too). The key
  // is now `${api_key_id}|${scope}`: each key's position is its own row and
  // every total over `holdingsSummary` is the sum over keys. Departed and
  // superseded keys are already removed by the read, so no cross-key dedup is
  // needed here.
  //
  // Phase 167.1.2 D-16: the collapse runs only over each key's rows at that
  // key's own latest asof (latestHoldingsPerKey), so a position a key closed
  // before its latest poll no longer survives from an older row. Review C4
  // SFH-C4-01 / SFH-C4-02: the read already dropped a key whose account a
  // newer reading superseded (another key on the same exchange account, or
  // the key's own later clean poll).
  const perKeyMap = new Map<string, (typeof holdingsRows)[number]>();
  for (const r of latestHoldingsPerKey(holdingsRows)) {
    // B8: the scope part is the canonical triple key (holdingScopeKey) so the
    // dedup keyspace cannot drift from the rest of the pipeline.
    const key = `${r.api_key_id}|${holdingScopeKey(r)}`;
    const existing = perKeyMap.get(key);
    if (!existing || r.asof > existing.asof) perKeyMap.set(key, r);
  }
  const perKeyRows = Array.from(perKeyMap.values());

  // Phase 170.4 D-10: the Scenario fingerprint's row set. Built from the
  // per-key rows BEFORE the account rule below, because `commit_scenario_batch`
  // recomputes the fingerprint over its `contributing` CTE (migration
  // 20260929120000), which keeps EVERY key whose day equals its account's
  // newest day. Narrowing this to the winner's rows would drop a losing key's
  // token and the RPC would refuse a book-mode commit as
  // `portfolio_fingerprint_stale`. The client deduplicates tokens to a set, as
  // the RPC's DISTINCT ON does. Symbol, venue and type only: the fingerprint
  // needs no value.
  const holdingsFingerprintRows = perKeyRows.map((r) => ({
    symbol: r.symbol,
    venue: r.venue,
    holding_type: r.holding_type,
  }));

  // Phase 170.4 D-10: keys that share ONE exchange account count once per day
  // in DOLLARS (plan 11's rule, picked per holding type: latest `updated_at`
  // instant over the key's rows of the type, ties by smallest lowercase
  // api_key_id; review WR-01). Holdings, Open Positions, Exposure, the live AUM and
  // the Scenario default weights read `holdingsSummary`, so they carry the
  // winner's rows only; keys on different accounts all stay (D-08).
  const dollarRows = oneKeyPerAccountDay(
    perKeyRows,
    strictAccountOf(accountByKey),
  );
  const holdingsSummary = dollarRows.map((r) => ({
    symbol: r.symbol,
    quantity: r.quantity,
    mark_price_usd: r.mark_price,
    value_usd: r.value_usd,
    venue: r.venue,
    holding_type: r.holding_type,
    api_key_id: r.api_key_id,
    side: r.side,
    entry_price: r.entry_price,
    unrealized_pnl_usd: r.unrealized_pnl_usd,
    quantity_unit: parseReturnsUnit(r.quantity_unit),
    price_basis: readPriceBasis(r.price_basis),
    asof: r.asof,
  }));
  // The partial-read note names the poll whose rows are shown: only keys that
  // still hold a row in `holdingsSummary`.
  const shownKeyIds = new Set(holdingsSummary.map((h) => h.api_key_id));

  return {
    holdingsSummary,
    snapshotCount,
    allKeysStale,
    lastSyncAt,
    hasSyncing,
    equityDailyPoints,
    equityDailyReturns,
    equityCurveSource,
    derivedCurveComputedAt,
    equityHistoryState,
    equityHistoryRebuildReason,
    equityHistoryNotSyncingKeyIds,
    departedHistoryUnavailable,
    unpricedNativeAccounts,
    failingKeyExits,
    keyTerminals,
    bookAssetClass: bookClock,
    bookLegKeyIds,
    keyContributions,
    keyOmissions,
    noCapitalExitedKeys,
    partialPositionReads: partialReads
      .filter((p) => shownKeyIds.has(p.api_key_id))
      .map((p) => ({ ...p })),
    holdingsFingerprintRows,
    activeVenues,
    hasConnectedKeys,
  };
}

export const getMyAllocationDashboard = cache(
  async (userId: string): Promise<MyAllocationDashboardPayload> => {
    const supabase = await createClient();
    const admin = createAdminClient();

    // audit-2026-05-07 H-0502 / C-0172 / H-0481: defensive auth backstop.
    // Every read below (api_keys via .eq('user_id', userId); bridge_outcomes,
    // match_decisions, match_batches,
    // allocator_holdings via .eq('allocator_id', userId)) uses the inline
    // userId argument as its sole tenant boundary — the admin client
    // bypasses RLS by design. If a future caller ever accepts userId from
    // a query param / header / cookie without re-checking auth, this
    // function would exfiltrate that allocator's full holdings + outcomes.
    // Assert auth.uid()===userId so the foot-gun fails closed instead of
    // silent cross-tenant disclosure. Live integration tests must sign in
    // as the allocator (see src/__tests__/outcomes-join-rls.test.ts).
    //
    // Run SEQUENTIALLY before the parallel fan-out below. Folding this into
    // Promise.all is tempting (~30ms saved) but executes admin-keyed reads
    // against the attacker-supplied userId before auth resolves — leaving a
    // side-channel via PostgREST audit logs, victim-tenant rate-limit
    // consumption, and victim-data heap residency until GC. The return-value
    // channel is the same; the defence-in-depth is not.
    const { data: { user: authUser } } = await supabase.auth.getUser();
    if (!authUser || authUser.id !== userId) {
      console.error(
        "[queries.getMyAllocationDashboard] userId / auth.uid() mismatch",
        { argUserId: userId, authUid: authUser?.id ?? null },
      );
      throw new Error(
        "getMyAllocationDashboard: userId does not match authenticated user",
      );
    }

    // Step 1: fan out every userId-keyed fetch in one wave. The Phase 07
    // inputs (equity snapshots, allocator holdings, api keys) don't depend
    // on the portfolio row, so we parallelise them with getRealPortfolio
    // to cut cold-cache waves from 3 to 2. The !portfolio branch still
    // short-circuits Step 2 cleanly — Phase 07 allocators can have real
    // equity snapshots + holdings even without a portfolio_strategies row.
    // audit-2026-05-07 G8.A.1 (P34): `assertOk` upgrades each Supabase
    // result's silent `error` channel into a thrown error. The previous
    // code mapped `.data ?? []` for every result and never inspected
    // `.error`, so a single RLS denial / transient DB failure / schema
    // drift presented as "user has no investments" — for an allocator with
    // $1M+ deployed, indistinguishable from being wiped. Throw instead;
    // the existing `app/error.tsx` boundary catches and Sentry reports via
    // `instrumentation.ts:onRequestError`.
    const assertOk = <T,>(
      res: { data: T; error: { message?: string } | null },
      label: string,
    ): T => {
      if (res.error) {
        console.error(
          `[queries.getMyAllocationDashboard] ${label} failed:`,
          res.error.message ?? res.error,
        );
        throw new Error(
          `getMyAllocationDashboard.${label}: ${res.error.message ?? "unknown supabase error"}`,
        );
      }
      return res.data;
    };

    const [
      portfolio,
      phase07HoldingsRes,
      apiKeys,
      // Phase 09 / finding f5 — latest match_batches row for this allocator.
      // holding_flags JSONB is written by Plan 09-02's compute_holding_flags.
      // We do NOT derive flags from match_candidates + allocator_preferences
      // (Voice A flagged that as ungrounded; replaced by direct-read here).
      phase09MatchBatchRes,
      // Phase 09 / D-11 — match_decisions with original_holding_ref set.
      // Admin client required: match_decisions has no allocator-self-SELECT RLS.
      // Explicit .eq("allocator_id", userId) is the ownership gate (Pattern D).
      phase09MatchDecisionsRes,
      // Phase 09.1 PR1 (dashboard parity) — allocator_preferences row.
      // Reuses getOwnPreferences which already swallows PGRST205 (table
      // missing) into null so the dashboard renders cleanly on environments
      // pre-migration-011. Consumed by the V2 MandateSnapshot widget via
      // lib/mandate-gates.ts.
      mandate,
      // G-1 fix — hoisted to Step 1 so the outcomes payload is identical in
      // both the !portfolio (fresh allocator) branch and the portfolio
      // branch. Uses admin client because match_decisions has no allocator-
      // self-SELECT RLS policy (the nested join below relies on admin). The
      // .eq("allocator_id", userId) is the ownership gate (kept inline so a
      // reviewer can't accidentally drop it). .limit(200) caps the result
      // set at the 200 most-recent outcomes per allocator (Voice-D5).
      outcomesFullRes,
      // Phase 198 (SFH-5) — every strategy an `allocated` outcome recorded, with
      // NO row cap and NO embed. `outcomesFullRes` is capped at 200 and drops a
      // row whose strategy embed is null, so the "already in your book" set built
      // from it could offer a held strategy again, and the commit route has no
      // per-strategy uniqueness. Same admin client and the same explicit
      // `.eq("allocator_id", userId)` ownership gate as the read above.
      heldOutcomesRes,
      // Phase 36 / 36-03 (UNIFY-01/02) — per-key csv_daily_returns rows for the
      // Overview-stats repoint (D1). Uses the USER supabase client + owner RLS
      // (`allocator_id = auth.uid()`); the admin client would bypass RLS, so we
      // read under the tenant boundary (T-36-03-01). The .eq("allocator_id",
      // userId) is the explicit ownership gate (defence-in-depth atop RLS).
      phase36PerKeyDailiesRes,
      // Phase 115.1 / BACKBONE-02 (RD-1) — the derived $-equity curve row from
      // the NEW keyed `allocator_equity_derived` surface. Resolves to
      // `{ payload, computed_at }`, null (no row), or DERIVED_ROW_READ_FAILED.
      // NON-FATAL by design (never assertOk'd below): a failed read must not
      // blank the rest of the dashboard. Since plan 11 there is no legacy
      // curve to fall back to; a failed read renders the history as
      // rebuilding with reason `history_read_failed` (review C2 SFH-06).
      phase115DerivedRow,
    ] = await Promise.all([
      getRealPortfolio(userId),
      // Phase 167.1.2 D-16: each key's rows at that key's own latest asof,
      // read in bounded steps (the owner's key ids, then per key its latest
      // asof, then its rows at it). Returns `{ data, error }` and never
      // throws; a read that reaches the row cap returns a named error, so the
      // `assertOk` below fails loud instead of rendering a partial list.
      fetchLatestHoldingsPerKey(
        supabase,
        userId,
        // Phase 08 Plan 02 — api_key_id projected so HoldingsTable can
        // resolve source_key_sync_status via the shared `apiKeys` array
        // (avoids a nested PostgREST join).
        //
        // `side`, `entry_price`, `unrealized_pnl_usd` projected so the
        // dashboard can render derivative rows in a separate Open
        // Positions section without conflating notional `value_usd`
        // with equity contribution (only `unrealized_pnl_usd` counts
        // toward the equity curve for derivatives).
        "symbol, quantity, mark_price, value_usd, venue, holding_type, asof, api_key_id, side, entry_price, unrealized_pnl_usd, quantity_unit, updated_at, price_basis:raw_payload->price_basis",
      ),
      getUserApiKeys(userId),
      admin
        .from("match_batches")
        .select("id, holding_flags")
        .eq("allocator_id", userId)
        .order("computed_at", { ascending: false })
        .limit(1),
      admin
        .from("match_decisions")
        .select("id, original_holding_ref")
        .eq("allocator_id", userId)
        .not("original_holding_ref", "is", null),
      getOwnPreferences(supabase, userId),
      admin
        .from("bridge_outcomes")
        .select(
          // Phase 201 / D-17: both embedded strategy joins co-select `codename`,
          // `disclosure_tier`, `status` and `user_id`. This read is service-role,
          // so RLS does not decide what the viewer may see named: the normaliser
          // below does, through `isDiscoveryVisible`, for
          // `replacement_strategy.name` and
          // `match_decision.original_strategy.name`. `status` and `user_id`
          // feed that decision only; the normaliser returns `{ id, name }`, so
          // neither column reaches the RSC payload (audit-2026-05-07 G8.A.2 /
          // P35 follow-up, same trust boundary as
          // `MyAllocationDashboardPayload.strategies[].strategy`).
          "id, strategy_id, match_decision_id, kind, percent_allocated, allocated_at, rejection_reason, note, delta_30d, delta_90d, delta_180d, estimated_delta_bps, estimated_days, needs_recompute, created_at, replacement_strategy:strategies!bridge_outcomes_strategy_id_fkey(id, name, codename, disclosure_tier, status, user_id), match_decision:match_decisions!bridge_outcomes_match_decision_id_fkey(original_strategy:strategies!match_decisions_original_strategy_id_fkey(id, name, codename, disclosure_tier, status, user_id))",
        )
        .eq("allocator_id", userId)
        .order("created_at", { ascending: false })
        .limit(200),
      admin
        .from("bridge_outcomes")
        .select("strategy_id")
        .eq("allocator_id", userId)
        .eq("kind", "allocated"),
      // Phase 36 / 36-03 (D1, UNIFY-01/02) — per-key dailies for the Overview
      // repoint. Bound by a DATE-WINDOW filter (`.gte("date", ...)`): every
      // key keeps its full 730-day window, and the window is what bounds the
      // payload as csv_daily_returns accumulates (T-36-03-03). User client +
      // owner RLS gates the read (T-36-03-01).
      //
      // 167.1.2 C3 fix F (SFH-C3R2-X1): this used to be ONE request,
      // `.order("date", asc).limit(20000)`, under a comment calling the
      // limit a "flat SAFETY CEILING" that truncated nothing. That was false:
      // PostgREST caps every response at max_rows (1000 on PROD) whatever the
      // limit, answers 200 with a partial body, and the ascending order made
      // the dropped rows the NEWEST. PROD 2026-09-29: an allocator with 2348
      // rows in the window read only its oldest 1000. The read now drains
      // every row through `drainById` (id keyset, stops on an empty page,
      // fails loud at its page ceiling or on a non-monotone cursor). A drain
      // failure resolves `{ data: null, error }`, so `assertOk` below logs
      // and throws on it exactly as on a PostgREST error; never a silent
      // partial series. Rows come back sorted by (api_key_id, date), which is
      // the per-key date order buildPerKeyReturnsByApiKeyId relies on.
      // A NULL api_key_id row (a strategy-scoped row) is excluded at the
      // query: buildPerKeyReturnsByApiKeyId drops it anyway, and without the
      // filter those rows would share natural keys across strategies.
      (async () => {
        const windowStart = new Date(Date.now() - 730 * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        return drainById<{
          id: number;
          api_key_id: string;
          date: string;
          daily_return: number;
        }>({
          label: "csv_daily_returns",
          naturalKey: (r) => `${r.api_key_id}|${r.date}`,
          fetchPage: (afterId, pageSize) => {
            // allocator_id is NOT selected: RLS + the .eq below already scope
            // the read to this allocator. `id` is selected because it is the
            // keyset cursor.
            let page = supabase
              .from("csv_daily_returns")
              .select("id, api_key_id, date, daily_return")
              .eq("allocator_id", userId)
              .not("api_key_id", "is", null)
              .gte("date", windowStart);
            if (afterId !== null) page = page.gt("id", afterId);
            return page.order("id", { ascending: true }).limit(pageSize);
          },
        });
      })(),
      // Phase 115.1 / BACKBONE-02 (RD-1) — one JSONB row per
      // (allocator_id, kind); the display row is kind='equity_curve'. USER
      // client + owner RLS + explicit `.eq("allocator_id", userId)` (the
      // phase36 T-36-03-01 pattern: RLS is the tenant boundary, the .eq is
      // defence-in-depth; the admin client would bypass RLS).
      // Review C2 SFH-06: every read failure, PGRST205 included (the table
      // exists on every environment now, so a schema-cache miss is a real
      // fault), is logged, reported to Sentry, and returned as
      // DERIVED_ROW_READ_FAILED. There is no legacy curve to fall back to.
      // Review C2 SFH-05 (reader half): a PRESENT row the reader rejects is
      // reported with its rejection token only, never a value.
      (async (): Promise<DerivedEquityRowRead> => {
        const res = await supabase
          .from("allocator_equity_derived")
          .select("payload, computed_at")
          .eq("allocator_id", userId)
          .eq("kind", "equity_curve")
          .maybeSingle();
        if (res.error) {
          console.error(
            "[queries.getMyAllocationDashboard] allocator_equity_derived read failed (rendering the history as rebuilding, reason history_read_failed):",
            res.error,
          );
          scheduleDerivedRowCapture(
            captureToSentry(res.error, {
              tags: {
                op: "getMyAllocationDashboard",
                reason: "derived_row_read_failed",
              },
              level: "error",
            }),
          );
          return DERIVED_ROW_READ_FAILED;
        }
        const row = (res.data ?? null) as {
          payload: unknown;
          computed_at: string | null;
        } | null;
        if (row !== null) {
          const rejection = derivedPayloadRejection(row.payload);
          if (rejection === "not_version_2") {
            // Review C2 round 2 R2-CR-03: every row written before C2 is
            // pre-v2, and the daily compose rewrites it. That is a normal
            // transition, not a fault, so it is logged and NOT sent to Sentry:
            // a capture here fired once per dashboard load for every book on
            // deploy day. Residual (recorded, not captured): a book whose
            // compose never runs keeps its v1 row and reads
            // awaiting_derivation; this log line is its only trace.
            console.warn(
              "[queries.getMyAllocationDashboard] allocator_equity_derived row is pre-version-2 (not_version_2); rendering the history as rebuilding, reason awaiting_derivation, until the daily compose rewrites it",
            );
          } else if (rejection !== null) {
            console.error(
              `[queries.getMyAllocationDashboard] allocator_equity_derived row rejected (${rejection}); rendering the history as rebuilding`,
            );
            // Review C2 round 3 R3-WR-04: the log line above runs on every
            // load; the capture runs once per (allocator, rejection) window.
            if (shouldCaptureDerivedRowRejection(userId, rejection)) {
              scheduleDerivedRowCapture(
                captureToSentry(
                  new Error(`allocator_equity_derived row rejected: ${rejection}`),
                  {
                    tags: {
                      op: "getMyAllocationDashboard",
                      reason: "derived_row_rejected",
                      rejection,
                    },
                    // A writer's own untrustworthy verdict is a data state; a
                    // malformed row is a writer bug.
                    level: rejection === "malformed" ? "error" : "warning",
                  },
                ),
              );
            }
          }
        }
        return row;
      })(),
    ]);

    // G-1 fix — normalize outcomes once, use in both !portfolio and
    // portfolio branches. Supabase returns embedded strategies as object
    // OR array depending on join inference, so normalize both the direct
    // (replacement_strategy) and nested (match_decision.original_strategy)
    // embeds. Phase 5 D-15 (revised).
    //
    // Phase 201 / D-17: the wire shape carries the columns the name rule reads
    // (id/name/codename/disclosure_tier plus status/user_id); we resolve to the
    // public `OutcomeRow.replacement_strategy = { id, name }` shape by routing
    // through `displayStrategyName` with the viewer's visibility fact
    // (`isDiscoveryVisible`, the viewer being `userId`) and overwriting `name`
    // with that string. The leaf type stays `{id, name}` so downstream consumers
    // don't have to learn a new contract, and `status` / `user_id` never leave
    // this function; the server-side resolver is the gate.
    type EmbeddedStrategy = { id: string; name: string; closed?: true };
    type RawRow = Record<string, unknown>;
    const normalizeEmbed = (v: unknown): EmbeddedStrategy | null => {
      if (v == null) return null;
      const candidate = Array.isArray(v) ? v[0] : v;
      // Narrow from unknown via runtime check — `as EmbeddedStrategyRaw` here
      // would launder `undefined` into the public `EmbeddedStrategy.id`
      // (same bug class as H-0490). A column drop on the embedded join must
      // collapse to null rather than ship a `{ id: undefined, name: ... }`.
      if (!candidate || typeof candidate !== "object") return null;
      const raw = candidate as Record<string, unknown>;
      if (typeof raw.id !== "string" || raw.id.length === 0) return null;
      const rawName = typeof raw.name === "string" ? raw.name : null;
      const rawCodename = typeof raw.codename === "string" ? raw.codename : null;
      const rawTier =
        typeof raw.disclosure_tier === "string"
          ? (raw.disclosure_tier as DisclosureTier)
          : null;
      const visible = isDiscoveryVisible(
        {
          status: typeof raw.status === "string" ? raw.status : null,
          user_id: typeof raw.user_id === "string" ? raw.user_id : null,
        },
        userId,
      );
      return {
        id: raw.id,
        ...(visible ? {} : { closed: true as const }),
        name: displayStrategyName(
          {
            id: raw.id,
            name: rawName,
            codename: rawCodename,
            disclosure_tier: rawTier,
          },
          { visible },
        ),
      };
    };
    // audit-2026-05-07 H-0484: explicit field assignment instead of
    // `{ ...(row as unknown as BridgeOutcome), ... }`. The previous
    // spread + force-cast hid drift: if the SELECT column list ever
    // drops a `BridgeOutcome` key (e.g. `needs_recompute`, `delta_30d`),
    // the cast silently produced an object missing that field and
    // downstream consumers read `undefined` instead of failing.
    //
    // Phase B follow-up: runtime guards on each field. Plain `as` casts
    // on a `Record<string, unknown>` cannot enforce TS error on a SELECT
    // column drop (the cast laundering accepts any value). Coerce each
    // field via a typeof guard; required fields throw, nullable fields
    // null-coerce. A missing column then surfaces as a thrown Error rather
    // than `{ id: undefined, kind: undefined, ... }`.
    const nullableNumber = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) ? v : null;
    const nullableString = (v: unknown): string | null =>
      typeof v === "string" ? v : null;
    const requiredString = (row: RawRow, key: string): string => {
      const v = row[key];
      if (typeof v !== "string" || v.length === 0) {
        throw new Error(
          `getMyAllocationDashboard.bridge_outcomes: missing required ${key}`,
        );
      }
      return v;
    };
    const KIND_VALUES: ReadonlySet<BridgeOutcome["kind"]> = new Set(
      ["allocated", "rejected"] as const,
    );
    const isBridgeKind = (v: unknown): v is BridgeOutcome["kind"] =>
      typeof v === "string" &&
      (KIND_VALUES as ReadonlySet<string>).has(v);
    const REJECTION_VALUES: ReadonlySet<RejectionReason> = new Set(
      REJECTION_REASONS,
    );
    const isRejectionReason = (v: unknown): v is RejectionReason =>
      typeof v === "string" &&
      (REJECTION_VALUES as ReadonlySet<string>).has(v);
    const pickBridgeOutcomeFields = (row: RawRow): BridgeOutcome => {
      const rawKind = row.kind;
      if (!isBridgeKind(rawKind)) {
        throw new Error(
          `getMyAllocationDashboard.bridge_outcomes: invalid kind ${String(rawKind)}`,
        );
      }
      return {
        id: requiredString(row, "id"),
        kind: rawKind,
        percent_allocated: nullableNumber(row.percent_allocated),
        allocated_at: nullableString(row.allocated_at),
        rejection_reason: isRejectionReason(row.rejection_reason)
          ? row.rejection_reason
          : null,
        note: nullableString(row.note),
        delta_30d: nullableNumber(row.delta_30d),
        delta_90d: nullableNumber(row.delta_90d),
        delta_180d: nullableNumber(row.delta_180d),
        estimated_delta_bps: nullableNumber(row.estimated_delta_bps),
        estimated_days: nullableNumber(row.estimated_days),
        // Strict boolean compare — `Boolean("false")` is `true` and would
        // flip the stale-data UI indicator on a column-type drift; the
        // typeof discipline applied to every other field must apply here.
        needs_recompute: row.needs_recompute === true,
        created_at: requiredString(row, "created_at"),
      };
    };

    const heldOutcomeStrategyIds = [
      ...new Set(
        ((heldOutcomesRes.data ?? []) as { strategy_id: string | null }[])
          .map((r) => r.strategy_id)
          .filter((id): id is string => typeof id === "string"),
      ),
    ];

    const outcomes: OutcomeRow[] = ((outcomesFullRes.data ?? []) as RawRow[]).map(
      (row) => {
        const replRaw = row.replacement_strategy;
        const mdRaw = row.match_decision;
        const mdObj = Array.isArray(mdRaw)
          ? ((mdRaw[0] as RawRow | undefined) ?? null)
          : (mdRaw as RawRow | null);
        const origInner = mdObj
          ? normalizeEmbed((mdObj as RawRow).original_strategy)
          : null;
        return {
          ...pickBridgeOutcomeFields(row),
          match_decision_id: (row.match_decision_id as string | null) ?? null,
          replacement_strategy: normalizeEmbed(replRaw),
          match_decision: origInner ? { original_strategy: origInner } : null,
        } satisfies OutcomeRow;
      },
    );

    // audit-2026-05-07 G8.A.1 (P34) — Step 1 explicit error checks.
    // Same `assertOk` helper Step 2 uses below; we're a single function
    // so DRY both waves through one helper.
    assertOk(phase07HoldingsRes, "allocator_holdings");
    assertOk(phase09MatchBatchRes, "match_batches");
    assertOk(phase09MatchDecisionsRes, "match_decisions");
    assertOk(outcomesFullRes, "bridge_outcomes");
    assertOk(heldOutcomesRes, "bridge_outcomes");
    assertOk(phase36PerKeyDailiesRes, "csv_daily_returns");

    // Phase 235 HOLD-04: `fetchLatestHoldingsPerKey` never throws on a failed
    // marker read; it keeps the rows and reports the message. Carry that as a flag.
    const holdingsUnpricedCheckFailed = phase07HoldingsRes.markerReadError !== null;
    // Phase 235 HOLD-04 (CONTEXT: warning, an area tag, the supabase message in
    // `extra`, the user id, no key id). Tags: `op` + `reason` follow this file's
    // other captures and `area` is CONTEXT's tag (planner decision 1; the area value
    // is undotted so a registry-id scan can never read it as an id). Throttled by
    // the derived-row window (planner decision 2): the console line and the flag
    // stay on every load, only the Sentry event is once per window per instance.
    if (holdingsUnpricedCheckFailed) {
      console.error(
        "[queries.getMyAllocationDashboard] native-unpriced marker read failed (holdings rows kept, note shown):",
        phase07HoldingsRes.markerReadError,
      );
      if (shouldCaptureDerivedRowRejection(userId, "holdings_marker_read_failed")) {
        scheduleDerivedRowCapture(
          captureToSentry(
            new Error("getMyAllocationDashboard: native-unpriced marker read failed"),
            {
              tags: {
                op: "getMyAllocationDashboard",
                reason: "holdings_marker_read_failed",
                area: "my-allocation-dashboard",
              },
              extra: { userId, supabase_err: phase07HoldingsRes.markerReadError },
              level: "warning",
            },
          ),
        );
      }
    }

    // Phase 11 / D-02 — derive apiKeysCount from the already-fetched,
    // already-error-checked `apiKeys` array (getUserApiKeys throws on error).
    // NEW-C03-04: the previous separate head-only COUNT probe used
    // `apiKeysCountRes.count ?? 0`, which silently produced 0 on any
    // transient RLS/network failure — firing the OnboardingBanner +
    // MandateQuickSetCard "connect your first exchange" empty-state for an
    // allocator who has keys, with nothing logged.
    const apiKeysCount = apiKeys.length;
    // Phase 11 / D-04 — derive once via the pure helper (W-02 unit-tested).
    const mandateIsSet = deriveMandateIsSet(mandate);

    const holdingsRows = (phase07HoldingsRes.data ?? []) as Array<{
      symbol: string;
      quantity: number;
      mark_price: number | null;
      value_usd: number;
      venue: string;
      holding_type: "spot" | "derivative";
      asof: string;
      api_key_id: string;
      // M-04: allocator_holdings.side is nullable (spot holdings have side=null
      // from the sync worker). The output interface already accepts null; this
      // intermediate cast must match so downstream code cannot assume non-null.
      side: "long" | "short" | "flat" | null;
      entry_price: number | null;
      unrealized_pnl_usd: number | null;
      quantity_unit: string | null;
      // Phase 291 plan 03: the one price_basis JSON path of raw_payload, untrusted
      // until `readPriceBasis` parses it in `derivePhase07Fields`.
      price_basis: unknown;
      updated_at: string;
    }>;

    const { bookLegKeyIds, ...phase07 } = derivePhase07Fields(
      apiKeys,
      holdingsRows,
      // Phase 115.1 / BACKBONE-02 (RD-1) — the derived $-equity row (or null)
      // threaded into the ONE producer site so the repoint gates there.
      phase115DerivedRow,
      // Review C4 round 2 WR-R2-03: keys whose rows' poll left positions unread.
      phase07HoldingsRes.partialReads,
      // Phase 170.4 D-10: each contributing key's exchange account, so keys that
      // share one account count once per day in the dollar totals.
      phase07HoldingsRes.accountByKey,
    );

    // Phase 169.4 plan 02 (SC3, D-09, D-69): the Overview's BTC comparator
    // reads the database through the factsheet's one read, over the book's own
    // dates. `admin` because the reader is typed on the admin client and the
    // table is public-SELECT (no tenant data). No read while rebuilding (SC2).
    const btcBenchmarkPrices: BenchmarkPricesOpt | null =
      phase07.equityHistoryState === "ready"
        ? await readFactsheetBenchmark(admin, phase07.equityDailyReturns, undefined, null)
        : null;

    // Phase 289 plan 07 (BAUM-03): which strategies each key feeds, for the S2 Strategy
    // cell's second line. Never throws and never fails the page: a failed read is `{}`.
    const keyFeedsByApiKeyId = await readKeyFeedsByApiKeyId(
      userId,
      apiKeys.map((k) => k.id),
    );

    // Phase 09 / D-07 + D-08 + D-11 + finding f5
    // Derive flaggedHoldings by READING match_batches.holding_flags JSONB.
    // DO NOT derive from match_candidates + allocator_preferences (Voice A rejected that as ungrounded).
    const latestBatch = (phase09MatchBatchRes.data ?? [])[0] as
      | { id: string; holding_flags: unknown }
      | undefined;
    const rawFlags = (latestBatch?.holding_flags ?? []) as Array<{
      holding_ref: string;
      value_usd: number;
      weight: number;
      breach_reasons: Array<"max_weight" | "correlation_ceiling">;
      top_candidate_strategy_id: string | null;
      top_candidate_composite: number | null;
      flagged: boolean;
    }>;

    const flaggedRowsOnly = rawFlags.filter(
      (f) => f.flagged && f.top_candidate_strategy_id,
    );

    // Resolve candidate strategy display names from the strategies table.
    //
    // audit-2026-05-07 G8.A.2 (P35) follow-up: the previous SELECT shipped
    // raw `strategies.name` to the RSC payload as
    // `flaggedHoldings[].top_candidate_name`, bypassing the disclosure-tier
    // gate that the parallel `MyAllocationDashboardPayload.strategies[]`
    // path enforces. Co-select `codename` + `disclosure_tier` and route
    // through `displayStrategyName` so non-institutional candidates render
    // their codename or a synthetic `Strategy #<id-prefix>` instead of the
    // manager-given canonical name.
    const candidateIds = Array.from(
      new Set(flaggedRowsOnly.map((f) => f.top_candidate_strategy_id!)),
    );
    // Phase C red-team Finding 2: this secondary SELECT was previously
    // destructured `{ data }`-only, so a Supabase error silently produced
    // `data === undefined → nameById empty → every flagged holding's
    // `name` resolved to `undefined` → the `if (!name) return null` filter
    // below stripped EVERY flagged-holding entry. Allocators would see an
    // empty flagged-holdings panel masking real breach signals. Lift the
    // error channel the same way `assertOk` does for the Promise.all
    // fan-out above.
    // Generated row type widens disclosure_tier to `string` (DB-level CHECK
    // constraint, not a Postgres enum). Re-narrow on the way out via
    // displayStrategyName's accepted shape.
    // NEW-C03-03 defence-in-depth: withPublishedOnly surfaces only published
    // strategies. candidateIds come from match_batches JSONB and may reference
    // strategies that were archived/reverted to draft after the compute job
    // ran. Without this gate the strategy id (UUID) and codename are returned
    // to the RSC payload even for non-published rows.
    const candidateStrategiesRes = candidateIds.length > 0
      ? await withPublishedOnly(
          supabase
            .from("strategies")
            .select("id, name, codename, disclosure_tier")
            .in("id", candidateIds),
        )
      : {
          data: [] as Array<{
            id: string;
            name: string | null;
            codename: string | null;
            disclosure_tier: string;
          }>,
          error: null as { message?: string } | null,
        };
    const candidateStrategies = assertOk(
      candidateStrategiesRes,
      "flagged_candidate_strategies",
    );
    const nameById = new Map(
      (candidateStrategies ?? []).map((s) => [
        s.id,
        // Phase 201 / D-09, D-17: `{ visible: true }` because the read above is
        // `withPublishedOnly`, so every row here is published and visible in discovery.
        displayStrategyName(
          {
            id: s.id,
            name: s.name ?? null,
            codename: s.codename ?? null,
            disclosure_tier: (s.disclosure_tier ?? null) as DisclosureTier | null,
          },
          { visible: true },
        ),
      ]),
    );

    const flaggedHoldings: FlaggedHolding[] = flaggedRowsOnly
      .map((f): FlaggedHolding | null => {
        // Parse holding_ref: "holding:{venue}:{symbol}:{holding_type}"
        const parts = f.holding_ref.split(":");
        if (parts.length !== 4 || parts[0] !== "holding") return null;
        const [, venue, symbol, holding_type] = parts;
        if (holding_type !== "spot" && holding_type !== "derivative") return null;
        const name = nameById.get(f.top_candidate_strategy_id!);
        if (!name) return null;
        return {
          venue,
          symbol,
          holding_type,
          value_usd: f.value_usd,
          top_candidate_strategy_id: f.top_candidate_strategy_id!,
          top_candidate_name: name,
          top_candidate_composite: f.top_candidate_composite!,
          breach_reasons: f.breach_reasons,
        };
      })
      .filter((x): x is FlaggedHolding => x !== null);

    // Build matchDecisionsByHoldingRef keyed by scope_ref.
    const matchDecisionsByHoldingRef: Record<string, { id: string } | null> =
      {};
    for (const d of phase09MatchDecisionsRes.data ?? []) {
      const row = d as { id: string; original_holding_ref: string | null };
      if (row.original_holding_ref) {
        matchDecisionsByHoldingRef[row.original_holding_ref] = { id: row.id };
      }
    }

    // ───────────────────────────────────────────────────────────────────────
    // Phase 36 / 36-03 — D3 all-or-nothing repoint of the Overview liveBaseline
    // metrics (UNIFY-01/02/03). When EVERY active key has a non-empty per-key
    // csv_daily_returns series, derive the curve SHAPE + KPIs from the per-key
    // blend through computeScenario (D1, the realized+funding / unified-252
    // basis); otherwise fall back to the honest emptyDefault baseline
    // (`emptyLiveBaselineMetrics`) for the WHOLE allocator (never a mixed
    // annualization basis — honesty over coverage).
    // AUM stays from holdings on BOTH branches (D2). The liveBaselineMetrics
    // OUTPUT shape is byte-identical between branches (the SSR payload + the
    // composer baseline depend on it) — only the liveBaselineMetrics SOURCE is
    // repointed here. The holdings read (derivePhase07Fields) is untouched
    // (UNIFY-03).
    const perKeyReturnsByApiKeyId = buildPerKeyReturnsByApiKeyId(
      (phase36PerKeyDailiesRes.data ?? []) as Array<{
        api_key_id: string | null;
        date: string;
        daily_return: number;
      }>,
    );
    // D3 gate: the eligible-key predicate MUST match the backfill's (revoked /
    // soft-disconnected allocator keys keep is_active=true but never get a
    // series — counting them here would pin the allocator to the fallback
    // forever). See isPerKeyDailiesEligibleKey.
    const eligibleKeyIds = apiKeys
      .filter(isPerKeyDailiesEligibleKey)
      .map((k) => k.id);
    // Phase 37 / DSRC-01 — hoist the D3 gate to a const so the SAME single call
    // both SELECTS the liveBaselineMetrics source (below) AND rides the payload
    // (perKeyDailiesGateSatisfied, on both return branches). No behavior change:
    // the ternary still gates on this exact value.
    const perKeyDailiesGateSatisfied = allActiveKeysHavePerKeyDailies(
      eligibleKeyIds,
      perKeyReturnsByApiKeyId,
    );
    // ───────────────────────────────────────────────────────────────────────
    // The SPLIT book-entry gate (Phase 151 / 151-02), on the D-01 rule.
    //
    // Founder rule of 2026-10-31 (176-CONTEXT D-01): "one key can serve a
    // manager and allocators at once, so a strategy-linked key also counts in
    // its owner's allocator book." The book is every eligible key, matching
    // the derive's `eligible_key_predicate` and the key-mode fan-out, so no
    // link table and no capital mark narrows it. The field doc on
    // `allocatorEligibleApiKeyIds` states the rule once. Superseded lineage:
    // Phase 151 AUM-04 (2026-08-05) subtracted the linked keys, with a review
    // [4] exemption for own-capital strategies.
    //
    // The question asked of that set is still a SOME question: any eligible
    // key with a series opens book entry. `perKeyDailiesGateSatisfied` above
    // is deliberately NOT touched: it still selects the liveBaselineMetrics
    // source, where SOME-semantics would present a partial blend as the whole
    // live book (Phase 63 ENGINE-04's mixed-basis honesty invariant).
    const allocatorEligibleApiKeyIds = eligibleKeyIds;
    // 293 (D2): and capital in the allocation. A scenario weighs its keys by capital, so a key
    // whose capital is not known cannot be in one: at weight 0 it would drop out unsaid, and
    // with no known capital at all an added strategy would print as the whole blend.
    const capitalUsdByKeyId = capitalByKeyId(phase07.keyTerminals ?? null, []);
    const contributingApiKeyIds = allocatorEligibleApiKeyIds.filter(
      (id) =>
        (perKeyReturnsByApiKeyId[id]?.length ?? 0) > 0 && (capitalUsdByKeyId[id] ?? 0) > 0,
    );
    const bookEntryGateSatisfied = contributingApiKeyIds.length > 0;
    // Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08: the day recorded equity begins for
    // the keys the drawn curve includes. After `allocatorEligibleApiKeyIds` and
    // `phase07.departedHistoryUnavailable` are known, which the key set and the
    // fail-closed case both read. Carried on both return branches below.
    // 188 D-07: read BEFORE the live baseline further down, because the baseline hands
    // each key's tiny-base days (`tinyBaseDaysByKeyId`) to the engine. Same read, same inputs.
    const marksKeys = marksIncludedKeys(
      apiKeys,
      perKeyReturnsByApiKeyId,
      allocatorEligibleApiKeyIds,
    );
    const {
      start: marksStart,
      trailingSince: marksTrailingSince,
      optionsCashBasis,
      tinyBaseDays,
      tinyBaseDaysByKeyId,
      weekendMarketByKeyId,
    } = await readMarksStart(
      supabase,
      userId,
      marksKeys.included,
      marksKeys.departedIncluded,
      phase07.departedHistoryUnavailable === true,
      new Set(
        apiKeys
          .filter((k) => marksKeys.included.includes(k.id) && k.exchange.toLowerCase() === "deribit")
          .map((k) => k.id),
      ),
    );
    // Spread into both return branches below, so a book with no marked key ships today's payload.
    const bookMarker =
      phase07.bookAssetClass === "traditional" && bookLegKeyIds
        ? bookWeekendMarket(bookLegKeyIds, weekendMarketByKeyId)
        : null;
    const weekendMarkets = {
      ...(bookMarker ? { bookWeekendMarket: bookMarker } : {}),
      ...(Object.keys(weekendMarketByKeyId).length > 0
        ? { weekendMarketByApiKeyId: weekendMarketByKeyId }
        : {}),
    };
    // RT1 (Phase 37 DSRC-03) parity for the live-book BASELINE source.
    // `liveBaselineMetrics` is the "your current live book" reference the Scenario
    // composer lifts (liveBaselineToComputedMetrics) to compare a hypothetical
    // blend against. The phase36PerKeyDailiesRes read above fetches
    // csv_daily_returns by allocator_id, so it carries STALE per-key series for
    // revoked / soft-disconnected keys — those keep is_active=true and their rows
    // persist for audit continuity, so they are NOT in eligibleKeyIds yet still
    // appear in the map. Blending the unfiltered map folds a key the allocator
    // disconnected into this baseline (its own holdings give it weight, and even
    // at weight 0 its series still enters avgRho).
    //
    // Review [6] — that filter is now SUBSUMED, not dropped:
    // `contributingApiKeyIds` (built just above) is a strict subset of
    // `eligibleKeyIds`, so the baseline source below can no longer contain a
    // revoked or disconnected key. The payload further down still carries the
    // FULL map (the composer does its own eligible filter).
    // Phase 63 ENGINE-04 — the gate=false SSR baseline is now the honest
    // emptyDefault (AUM preserved from holdings, all metrics null → KpiStrip
    // "—"), NOT a holdings-snapshot reconstruction. The old collapse-based path
    // served 0 real users (D1) and re-poisoned avgRho with fabricated ρ=1.0. The
    // gate=true per-key branch is byte-untouched.
    //
    // Review [6] — GATED ON THE SAME FLAG AS BOOK ENTRY. Phase 151 split entry
    // onto `bookEntryGateSatisfied` (SOME eligible key carries a series) but
    // left this baseline on the untouched all-or-nothing
    // `perKeyDailiesGateSatisfied` (EVERY eligible key does). The two disagree
    // for exactly the partial-book population the split exists to admit — the
    // founder's own PROD census, 8 eligible keys and 2 with a series — and the
    // result was a composer that let them into book mode and then showed them
    // an all-null live column: every `pushDelta` returned early, the "vs your
    // live book" strip was permanently empty, and the KpiStrip live column was
    // em-dashes. Worse, ScenarioComparePanel on the SAME SCREEN runs
    // `buildLiveBookDraft(bookEntryGateSatisfied, contributingApiKeyIds)` and
    // showed real numbers for that same book: two surfaces, one screen,
    // contradicting each other about whether the allocator's live book exists.
    //
    // The source is `contributingApiKeyIds` — NOT the eligible set — for the
    // same reason: it is the exact key set the compare panel's live-book column
    // is built from, so the baseline and the comparison now describe one book.
    // When the old all-or-nothing gate WAS satisfied the two sets are equal,
    // since the book is every eligible key (D-01).
    const contributingKeyIdSet = new Set(contributingApiKeyIds);
    const contributingPerKeyReturns = Object.fromEntries(
      Object.entries(perKeyReturnsByApiKeyId).filter(([id]) =>
        contributingKeyIdSet.has(id),
      ),
    );
    // Review round 2 F1 — the HOLDINGS narrow, and it is not optional garnish:
    // `liveBaselineMetricsFromPerKeyDailies` reads its holdings argument TWICE,
    // for two different things. It is the per-key WEIGHT source (already
    // key-scoped by construction — a key absent from the returns map gets no
    // engine unit), but it is ALSO the AUM source (`Σ holdingEquityContribution`
    // over EVERY row) and, through `totalAum`, the DOLLAR scaling of the
    // drawdown series. Repointing only the returns source left one object whose
    // `aum` + `drawdown` described all 8 eligible keys while its `ytdTwr` /
    // `sharpe` / `maxDd` / `avgRho` / `equity` described the 2 contributing
    // ones — precisely the mixed-basis presentation the sibling docblock on
    // `bookEntryGateSatisfied` forbids ("a 2-of-8-key blend presented as your
    // live book on the Overview KPI strip"), committed inside one object
    // instead of across two.
    //
    // Narrowing here makes every field of `liveBaselineMetrics` describe ONE
    // key set: the contributing one, which is also the set `ScenarioComparePanel`
    // and the composer's per-key engine already build their live-book column
    // from. The gate=false arm below KEEPS the full holdings on purpose — there
    // is no blend there, so its `aum` is the honest custody total and nothing
    // else in the object claims otherwise (every metric is null).
    const contributingHoldings = phase07.holdingsSummary.filter((h) =>
      contributingKeyIdSet.has(h.api_key_id),
    );
    const liveBaselineMetrics = bookEntryGateSatisfied
      ? liveBaselineMetricsFromPerKeyDailies(
          contributingHoldings,
          contributingPerKeyReturns,
          tinyBaseDaysByKeyId,
          // 155.2 G2: the venue decides each leg's risk clock. Built from the key
          // rows already loaded above; no extra read.
          Object.fromEntries(apiKeys.map((k) => [k.id, k.exchange])),
          capitalUsdByKeyId,
          weekendMarketByKeyId,
        )
      : emptyLiveBaselineMetrics(phase07.holdingsSummary);

    // Phase 198 plan 03 (D-01): which key is missing which days, for the
    // Overview message. Computed once here and spread into BOTH literals below;
    // the day is the server's UTC day, never a client clock.
    const serverTodayIso = new Date().toISOString().slice(0, 10);
    const keyDataGaps = deriveKeyDataGapsField(
      apiKeys,
      phase07,
      perKeyReturnsByApiKeyId,
      serverTodayIso,
    );
    // Phase 235 HOLD-05: the keys of every all-failing shared account, from the
    // same input and the same server day, so the message can name them all.
    const sharedAccountFailingGroups = deriveSharedAccountFailingGroupsField(
      apiKeys,
      phase07,
      perKeyReturnsByApiKeyId,
      serverTodayIso,
    );

    // Phase 10 / H3 — Propagate the authenticated allocator's user.id so
    // consumers (Plan 06a localStorage scoping, Plan 07 ownership probe)
    // can rely on it. Trust the `userId` argument: callers (the Server
    // Component path via getMyAllocationDashboard) ALREADY resolved
    // auth.getUser() and pass its id here. The previous review-pass
    // (P2) noted that re-fetching auth.getUser() inside this query was a
    // redundant network round-trip — drop it. If a future caller wants
    // to pass an arbitrary id, the existing ownership predicates
    // (.eq("allocator_id", userId)) below still gate every read.
    const allocator_id = userId;

    // Phase 294 KEYREMOVAL (KEY-01): the pending-recompute note. A key with no
    // lifecycle stamp can produce no line, so a book that never removed a key
    // reads nothing extra. The curve row handed on is the one read above, so
    // the note's done-signal and the figures on screen are one read.
    // `undefined` here is the failed read; `null` is no row.
    const figuresRow =
      phase115DerivedRow === DERIVED_ROW_READ_FAILED ? undefined : phase115DerivedRow;
    const derivedRowComputedAt = figuresRow?.computed_at ?? null;
    let recomputeNotes: RecomputeNoteLine[] | null = [];
    if (apiKeys.some((k) => k.disconnected_at || k.deleted_at || k.reconnected_at)) {
      const state =
        figuresRow === undefined
          ? null
          : await readRecomputeState(supabase, { curve: figuresRow, hold: holdCapture });
      recomputeNotes =
        state &&
        buildRecomputeNotes({
          keys: apiKeys,
          eligibleKeyIds: new Set(apiKeys.filter(isPerKeyDailiesEligibleKey).map((k) => k.id)),
          state,
          now: new Date(),
        });
    }

    if (!portfolio) {
      // No real portfolio yet — still return a full Phase 07 payload so
      // fresh allocators with api_keys + snapshots see real equity. Legacy
      // fields collapse to empty/null so the Phase 5/9 widgets render
      // their empty states; Phase 07 KPI / equity / drawdown widgets
      // consume the new fields via the parallel-prop path (VOICES-
      // ACCEPTED f7 + Phase 07 SC3).
      // Phase 10 — even in the !portfolio branch the composer needs the new
      // payload fields (additive contract). The empty-default for
      // liveBaselineMetrics carries aum=0 (no holdings → no AUM) so the
      // composer renders its empty state cleanly.
      return {
        portfolio: null,
        analytics: null,
        strategies: [],
        apiKeys,
        alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
        outcomes,
        heldOutcomeStrategyIds,
        flaggedHoldings,
        matchDecisionsByHoldingRef,
        mandate,
        allocator_id: allocator_id,
        liveBaselineMetrics,
        // Phase 37 / DSRC-01 — per-key channel (additive; real values, computed
        // before this !portfolio split). Fresh allocators carry {} / false / [].
        perKeyReturnsByApiKeyId,
        perKeyDailiesGateSatisfied,
        eligibleApiKeyIds: eligibleKeyIds,
        // Phase 151 / AUM-04 — the split book-entry gate (additive; computed
        // before this !portfolio split). A fresh allocator has no keys, so
        // these are [] / [] / false — emitted EXPLICITLY rather than left
        // undefined, because every downstream `?? []` / `?? false` fallback
        // would mask a missing field instead of failing loudly.
        allocatorEligibleApiKeyIds,
        contributingApiKeyIds,
        bookEntryGateSatisfied,
        // Phase 11 / D-02 + D-04 — onboarding visibility predicate inputs.
        apiKeysCount,
        mandateIsSet,
        ...phase07,
        keyFeedsByApiKeyId,
        keyDataGaps,
        sharedAccountFailingGroups,
        holdingsUnpricedCheckFailed,
        btcBenchmarkPrices,
        marksStart,
        marksTrailingSince,
        optionsCashBasis,
        derivedRowComputedAt,
        recomputeNotes,
        ...(tinyBaseDays.length > 0 ? { tinyBaseDays } : {}),
        ...(Object.keys(tinyBaseDaysByKeyId).length > 0
          ? { tinyBaseDaysByApiKeyId: tinyBaseDaysByKeyId }
          : {}),
        ...weekendMarkets,
      };
    }

    // Step 2: parallel fetch everything. Client selection rules:
    //   - `portfolio_analytics`: admin + `.eq("portfolio_id", ...)` ownership
    //     gate. Table carries `portfolio_analytics_owner_read` (migration
    //     20260407075303) so user client would also work; admin is retained
    //     as defence-in-depth — the inline predicate is the load-bearing
    //     filter (RLS regression would return 0 rows silently).
    //   - `portfolio_strategies` + nested `strategies` + `strategy_analytics`:
    //     admin + `.eq("portfolio_id", ...)` ownership gate. NEW-C03-12
    //     (2026-05-28): prior comment claimed daily_returns was "column-level
    //     REVOKE'd from authenticated per migration 010" — no such REVOKE
    //     exists. `portfolio_strategies_owner` (migration 20260405061912)
    //     grants SELECT to the owning user; admin retained as defence-in-depth
    //     (NOT justified by a column-level REVOKE that never existed).
    //   - `match_decisions`: admin — table has no allocator-self SELECT RLS
    //     policy. Explicit `.eq("allocator_id", userId)` is the ownership gate.
    //   - `bridge_outcomes` + `bridge_outcome_dismissals`: user client.
    //     Migration 059 grants each an owner-select policy; RLS enforces the
    //     allocator_id gate as defence-in-depth.
    // NOTE: `apiKeys` was already fetched in the Phase 07 parallel round
    // above; we reuse that result rather than firing a second query.
    const nowIso = new Date().toISOString();
    // audit-2026-05-07 G8.A.1 (P34) — Step 2 raw-Supabase results were
    // also unwrapped via `?? []` / `?? null`. Hoist to a single
    // `assertOk` pass below so any RLS / schema / network failure is
    // visible as a thrown error captured by Sentry.
    const [
      analyticsRes,
      strategiesRes,
      alertsRes,
      sentAsIntroRes,
      existingOutcomesRes,
      activeDismissalsRes,
    ] = await Promise.all([
      admin
        .from("portfolio_analytics")
        .select("*")
        .eq("portfolio_id", portfolio.id)
        .order("computed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      // NEW-C03-12: admin retained per comment block above. The
      // `.eq("portfolio_id", ...)` ownership gate is the load-bearing
      // tenant filter; RLS is defence-in-depth.
      admin
        .from("portfolio_strategies")
        .select(
          `
          strategy_id,
          current_weight,
          allocated_amount,
          alias,
          added_at,
          strategy:strategies!inner (
            id,
            name,
            codename,
            disclosure_tier,
            status,
            user_id,
            strategy_types,
            markets,
            start_date,
            asset_class,
            created_at,
            organization:organizations(name),
            strategy_verifications (
              trust_tier,
              status,
              created_at
            ),
            strategy_analytics (
              daily_returns,
              cagr,
              sharpe,
              volatility,
              max_drawdown,
              data_quality_flags,
              returns_series,
              computation_status,
              cumulative_return,
              computed_at,
              record_observations:metrics_json->record_observations
            )
          )
          `,
        )
        .eq("portfolio_id", portfolio.id)
        .order("current_weight", { ascending: false }),
      // Phase 277: EVERY unacknowledged alert of the portfolio, past PostgREST's 1000-row cap.
      // `portfolio_alerts_dedup_unacked` excludes `rebalance_drift` (migration 20260416125431), which
      // `portfolio_alerts_rebalance_drift_weekly` lets through once per (portfolio, strategy, week)
      // with no retention, so the unacknowledged set has no row bound and the per-severity tally
      // below would silently stop at 1000. The tally is order-independent, so the read pages by
      // `id`. A failed page resolves `{ data: null, error }`, and `assertOk` below throws on it:
      // a prefix is never tallied as the whole. Each page rebuilds the chain from `.from(...)`.
      readAllPages<{ id: string; severity: string }>({
        label: "queries.getMyAllocationDashboard.portfolio_alerts",
        keyOf: (a) => a.id,
        fetchPage: (after, pageSize) => {
          let query = supabase
            .from("portfolio_alerts")
            .select("id, severity")
            .eq("portfolio_id", portfolio.id)
            .is("acknowledged_at", null);
          if (after !== null) query = query.gt("id", after);
          return query
            .order("id", { ascending: true })
            .limit(pageSize) as unknown as PageResponse<{ id: string; severity: string }>;
        },
      }),
      // fan-out: strategies introduced to this allocator.
      // Uses admin client because match_decisions has no allocator-self-SELECT
      // RLS policy (reads are admin-only at the table level). The explicit
      // .eq("allocator_id", userId) is the ownership gate; keep it inline
      // with the query so a reviewer can't accidentally drop it.
      admin
        .from("match_decisions")
        .select("strategy_id")
        .eq("allocator_id", userId)
        .eq("decision", "sent_as_intro"),
      // fan-out: existing outcome records for this allocator.
      // User-scoped client — same defence-in-depth rationale as above.
      supabase
        .from("bridge_outcomes")
        .select(
          "id, strategy_id, kind, percent_allocated, allocated_at, rejection_reason, note, delta_30d, delta_90d, delta_180d, estimated_delta_bps, estimated_days, needs_recompute, created_at",
        )
        .eq("allocator_id", userId),
      // fan-out: active (non-expired) dismissals for this allocator.
      // User-scoped client — same defence-in-depth rationale as above.
      supabase
        .from("bridge_outcome_dismissals")
        .select("strategy_id, expires_at")
        .eq("allocator_id", userId)
        .gt("expires_at", nowIso),
      // G-1 fix: full outcome history (Phase 5 D-15) is now fetched in
      // Step 1's Promise.all so the !portfolio branch sees the same
      // payload. See `outcomesFullRes` and the `outcomes` derivation above.
    ]);

    // audit-2026-05-07 G8.A.1 (P34) — Step 2 explicit error checks.
    assertOk(analyticsRes, "portfolio_analytics");
    assertOk(strategiesRes, "portfolio_strategies");
    assertOk(alertsRes, "portfolio_alerts");
    assertOk(sentAsIntroRes, "match_decisions");
    assertOk(existingOutcomesRes, "bridge_outcomes");
    assertOk(activeDismissalsRes, "bridge_outcome_dismissals");

    // Normalize the strategies join: Supabase returns the embedded
    // strategy as either an object or an array depending on the embed
    // inference. Same normalization pattern the old allocations page
    // used. Alias + current_weight + allocated_amount carry through
    // from the join row.
    type StrategyPayload = MyAllocationDashboardPayload["strategies"][number]["strategy"];

    // build lookup structures for outcome eligibility.
    // D-03: eligibility filter runs server-side; client never needs to filter.
    const sentAsIntroSet = new Set<string>(
      (sentAsIntroRes.data ?? []).map(
        (r) => (r as { strategy_id: string }).strategy_id,
      ),
    );
    const existingOutcomesByStrategy = new Map<string, BridgeOutcome>();
    for (const row of existingOutcomesRes.data ?? []) {
      const r = row as { strategy_id: string } & BridgeOutcome;
      existingOutcomesByStrategy.set(r.strategy_id, r);
    }
    const activeDismissalSet = new Set<string>(
      (activeDismissalsRes.data ?? []).map(
        (r) => (r as { strategy_id: string }).strategy_id,
      ),
    );

    // Phase 164.6.6.2 (D-18, D-22, T-164.6.6.2-29): the BTC closes are read ONCE per
    // request, and only when a book strategy carries a native unit, so a USD-only
    // dashboard costs no extra read. `null` is "no price source" (read error or no
    // usable close), never a flat account: every native row then converts to `[]`.
    const bookHasNativeUnit = (strategiesRes.data ?? []).some((row) => {
      const rawEmbed = castRow<{ strategy: unknown }>(row, "strategy-join").strategy;
      const embed = Array.isArray(rawEmbed) ? rawEmbed[0] : rawEmbed;
      if (!embed) return false;
      const rawA = castRow<{ strategy_analytics: unknown }>(embed, "analytics-join")
        ?.strategy_analytics;
      const a = (Array.isArray(rawA) ? rawA[0] : rawA) as
        | Parameters<typeof effectiveDataQualityFlags>[0];
      // 237 WR-01: the unit of the numbers the row STORES (a derive prestamp's live flags are the new derive's).
      return parseReturnsUnit(effectiveDataQualityFlags(a).flags?.native_unit) !== null;
    });
    const btcCloses = bookHasNativeUnit ? await readBtcCloses(supabase) : null;
    if (bookHasNativeUnit && btcCloses === null) {
      console.error(
        "[queries.getMyAllocationDashboard] BTC closes unavailable; native-unit book rows convert to an empty series (no price, nothing invented)",
      );
    }

    const strategies = (strategiesRes.data ?? []).flatMap((row) => {
      const rawStrategy = castRow<{ strategy: unknown }>(row, "strategy-join").strategy;
      const strategy = (
        Array.isArray(rawStrategy) ? rawStrategy[0] : rawStrategy
      ) as StrategyPayload | null | undefined;

      // audit-2026-05-07 G8.A.24 (P57): TypeScript hides the null case via
      // `as`-cast, but a missing embed (RLS denial on `strategies`, schema
      // drift dropping the join, FK widow) hits `...strategy` and throws
      // `Cannot read properties of null`. Drop the row with a stable log
      // instead of crashing the whole dashboard render.
      if (!strategy) {
        console.error(
          "[queries.getMyAllocationDashboard] strategy embed missing for portfolio_strategies row",
          {
            portfolio_id: portfolio.id,
            strategy_id: (row as { strategy_id?: unknown }).strategy_id,
          },
        );
        return [];
      }

      const rawAnalytics = castRow<{ strategy_analytics: unknown }>(strategy, "analytics-join")
        ?.strategy_analytics;
      const analytics = Array.isArray(rawAnalytics)
        ? rawAnalytics[0]
        : rawAnalytics;

      // Phase 111 / CONSTIT-02 — trust_tier via the D-04 latest-verification
      // pick (copied from getStrategyDetail :465-478 — most-recent created_at
      // wins; trust_tier lives ONLY on strategy_verifications). null when the
      // strategy has no verification rows.
      const verifications =
        (strategy as unknown as {
          strategy_verifications?: { trust_tier: string; status: string; created_at: string }[];
        }).strategy_verifications ?? [];
      const latestVerification = verifications
        .slice()
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const trust_tier: string | null = latestVerification?.trust_tier ?? null;

      // Phase 111 / CONSTIT-02 — is_composite via strict `=== true` coercion
      // (mirrors factsheet v2 page.tsx:90; T-111-04: malformed jsonb must never
      // assert composite). The raw data_quality_flags blob is stripped from the
      // emitted analytics below so only this boolean crosses to the client
      // (T-111-03: degraded-member venue detail never ships).
      const analyticsObj = (analytics ?? null) as Record<string, unknown> | null;
      // 237 WR-01: the flags that belong to the stored numbers (the bound snapshot's inside a
      // derive prestamp window), the same read the returns API and the factsheet make.
      const dqf = effectiveDataQualityFlags(analyticsObj).flags as
        | { composite?: unknown; native_unit?: unknown; cumulative_method?: unknown; tiny_base_days?: unknown; weekend_market?: unknown }
        | null
        | undefined;
      const is_composite = dqf?.composite === true;
      // Phase 164.6.6.2 (D-18, D-22) — strict coercion, same boundary as the
      // factsheet: anything that is not a well-formed unit code reads as USD.
      const returns_unit = parseReturnsUnit(dqf?.native_unit);
      const storedMarker = parseWeekendMarket(dqf?.weekend_market);
      const weekendMarket = storedMarker && returns_unit !== null ? "open" : storedMarker;
      // 188 D-07 — the strategy's own tiny-base days, strictly parsed (a malformed list is none).
      const strategyTinyBaseDays = readTinyBaseDays(dqf?.tiny_base_days);
      const rawStrategyTinyDays = dqf?.tiny_base_days;
      if (
        strategyTinyBaseDays.length === 0 &&
        rawStrategyTinyDays != null &&
        !(Array.isArray(rawStrategyTinyDays) && rawStrategyTinyDays.length === 0)
      ) {
        // 188 round 1 (MEDIUM-5): a rejected list names no day, so the leg reads those days as
        // 0%. Same once-per-window report as the key-inputs read above; the strategy id only.
        console.warn(
          "[queries.getMyAllocationDashboard] strategy tiny_base_days list rejected (naming no near-empty day for this strategy):",
          row.strategy_id,
        );
        if (shouldCaptureDerivedRowRejection(userId, "tiny_base_days_strategy_malformed")) {
          scheduleDerivedRowCapture(
            captureToSentry(new Error("strategy tiny_base_days list rejected"), {
              tags: { op: "getMyAllocationDashboard", reason: "tiny_base_days_malformed" },
              extra: { strategy_id: String(row.strategy_id) },
              level: "warning",
            }),
          );
        }
      }
      // Phase 147 / SCEN-01 — resolve the series HERE, server-side, and emit it
      // under the SAME `daily_returns` field name. The analytics-service writes
      // the cumprod WEALTH curve to `returns_series` and leaves `daily_returns`
      // null for analytics-only strategies; the scenario composer reads THIS
      // payload first for strategies already in the allocator's book and
      // deliberately skips the lazy /returns fetch for them, so a bare
      // daily_returns projection has no rescue path and collapses to 0.00
      // (RESEARCH P2 — the founder's own-portfolio anchor). Resolving here fixes
      // all six downstream payload consumers with zero change to any of them.
      //
      // The raw `returns_series` and `computation_status` columns are stripped
      // by the same `_dqf` destructure idiom above — only the resolved series
      // and the derived state cross to the client (T-147-10).
      const resolvedDailyReturns = analyticsObj
        ? resolveDailyReturnSeries(
            analyticsObj.daily_returns,
            analyticsObj.returns_series,
            // 164.6.6.2.2 D-05: the curve is read by the row's own method.
            curveMethodFromFlags(dqf),
          )
        : [];
      // SFH-1 — converted once, here, so the payload series and the unpriced
      // flag beside it are computed from the SAME conversion.
      // WR-02: a native leg is converted from the same resolve with its absent
      // days kept as NaN placeholders (so the day after a gap is priced over its
      // own interval); `resolvedDailyReturns` stays the placeholder-free series
      // that `series_state` and `native_unpriced` read.
      const usdDailyReturns = convertNativeReturnsToUsd(
        analyticsObj && returns_unit != null
          ? resolveDailyReturnSeries(
              analyticsObj.daily_returns,
              analyticsObj.returns_series,
              curveMethodFromFlags(dqf),
              true,
            )
          : resolvedDailyReturns,
        returns_unit,
        btcCloses,
      );
      const native_unpriced = isNativeLegUnpriced(
        resolvedDailyReturns,
        returns_unit,
        usdDailyReturns,
      );
      let strategyAnalyticsForPayload:
        | MyAllocationDashboardPayload["strategies"][number]["strategy"]["strategy_analytics"] = null;
      if (analyticsObj) {
        const {
          data_quality_flags: _dqf,
          returns_series: _rs,
          computation_status: _cs,
          // 194 D-15: read below for `figure_observations`, then dropped.
          record_observations: _ro,
          // 237 FACT-02: read below by `analyticsHold` (the stored-result
          // evidence), then dropped. Neither column crosses to the client.
          cumulative_return: _cr,
          computed_at: _ca,
          ...analyticsRest
        } = analyticsObj;
        // P3: keep the intermediate at the Record<string, unknown> idiom this
        // block already uses. Annotating it (rather than casting an object
        // literal) preserves the index signature the payload cast needs, so the
        // client-facing Pick<> never has to admit a raw series column.
        const analyticsForPayload: Record<string, unknown> = {
          ...analyticsRest,
          // Phase 164.6.6.2 (D-18, D-22, D-13): a native-unit strategy's series is
          // converted to USD HERE, through the ONE conversion, because every
          // consumer of this payload (composer book legs, scenario compare panel,
          // the table's MTD) blends or reduces it as USD. The dashboard is a USD
          // surface, so a BTC strategy's MTD in the table is now a USD MTD; the
          // list-surface unit chip is Phase 164.6.6.2.1 (D-19). A USD row takes
          // the same-reference early return. `series_state` below is derived from
          // the PRE-conversion `resolvedDailyReturns`, so a price outage never reads
          // as "no series"; the row's `native_unpriced` flag (SFH-1) is what says
          // the leg left the blend.
          daily_returns: usdDailyReturns,
        };
        strategyAnalyticsForPayload =
          analyticsForPayload as MyAllocationDashboardPayload["strategies"][number]["strategy"]["strategy_analytics"];
      }

      // Phase 147 / SCEN-01 — ONE rule shared with the returns route via
      // deriveEmptySeriesState; UI-SPEC §3 forbids a second table (SC2). A
      // non-empty resolved series is decided by LENGTH here (the predicate
      // never returns "available"); everything else defers to the shared
      // ladder, including the 16h bound that terminates the missing-row
      // spinner — a `strategies` row does not guarantee a `strategy_analytics`
      // row, so status stays null forever when the compute job was never
      // enqueued.
      const seriesStatus =
        typeof analyticsObj?.computation_status === "string"
          ? analyticsObj.computation_status
          : null;
      const strategyCreatedAt =
        typeof (strategy as unknown as { created_at?: unknown }).created_at ===
        "string"
          ? ((strategy as unknown as { created_at: string }).created_at)
          : null;
      const series_state: SeriesState =
        resolvedDailyReturns.length > 0
          ? "available"
          : deriveEmptySeriesState(seriesStatus, strategyCreatedAt);
      // Phase 237 / FACT-02 (S8b) — the ONE held-re-run verdict, from the UNSTRIPPED
      // row (status, stored-result evidence and the flags blob are all still on
      // `analyticsObj`). Only this boolean ships; the raw status and flags do not.
      const analytics_updating = analyticsHold(analyticsObj).updating;

      // eligibility: a strategy is eligible for outcome
      // recording only when:
      //   1. it was sent_as_intro to this allocator
      //   2. no outcome has been recorded yet
      //   3. no active (non-expired) dismissal exists
      const existing_outcome =
        existingOutcomesByStrategy.get(row.strategy_id as string) ?? null;
      const eligible_for_outcome =
        sentAsIntroSet.has(row.strategy_id as string) &&
        existing_outcome === null &&
        !activeDismissalSet.has(row.strategy_id as string);

      // audit-2026-05-07 G8.A.2 (P35), narrowed by Phase 201 / D-17 (founder
      // decision 2026-11-10, "Real name everywhere"): `name` is redacted to
      // `null` unless the viewer can see this strategy in discovery
      // (`isDiscoveryVisible`: published, or the viewer's own row). This read is
      // service-role, so RLS does not decide that; an unpublished strategy is
      // never named (197 D-02), institutional tier included. A `null` name falls
      // back to the codename, then `Strategy #<id-prefix>`, in the client
      // resolver. `redactedOrgName` below is NOT narrowed: manager identity
      // keeps its tier rule.
      const visibleInDiscovery = isDiscoveryVisible(
        strategy as unknown as { status?: string | null; user_id?: string | null },
        userId,
      );
      const redactedName = visibleInDiscovery ? strategy.name : null;

      // F4b — same trust boundary as `redactedName` (P35): the managing
      // organization's name is manager-identifying, so it must NOT reach the
      // RSC payload for non-institutional rows. Extract the raw embed
      // (Supabase returns an embedded to-one as object OR array depending on
      // join inference), redact by tier, and strip the raw `organization`
      // field below so only the redacted `organization_name` is serialized.
      const rawOrgEmbed = castRow<{ organization: unknown }>(
        strategy,
        "organization-join",
      ).organization;
      const rawOrgObj = Array.isArray(rawOrgEmbed) ? rawOrgEmbed[0] : rawOrgEmbed;
      const orgName =
        rawOrgObj != null &&
        typeof rawOrgObj === "object" &&
        typeof (rawOrgObj as { name?: unknown }).name === "string"
          ? ((rawOrgObj as { name: string }).name)
          : null;
      const redactedOrgName =
        strategy.disclosure_tier === "institutional" ? orgName : null;

      // Drop the raw `organization` embed so `...strategyRest` below cannot
      // spread the unredacted org name into the payload (only the redacted
      // `organization_name` is emitted). Phase 111 / CONSTIT-02: likewise drop
      // the raw `strategy_verifications` embed — only the derived `trust_tier`
      // string is emitted (the embed's status/created_at never ship).
      // Phase 147 / SCEN-01: `created_at` is selected ONLY to feed the
      // missing-row age bound above; it is dropped here for the same reason as
      // the embeds — this projection ships exactly the fields the payload type
      // declares, never an undeclared passenger.
      // Phase 201 / D-17: `status` and `user_id` are selected only to decide
      // `redactedName`; they are dropped here for the same reason. `user_id` is
      // manager-identifying and must never ship.
      const {
        organization: _rawOrganization,
        strategy_verifications: _rawVerifications,
        created_at: _rawStrategyCreatedAt,
        status: _rawStrategyStatus,
        user_id: _rawStrategyOwnerId,
        ...strategyRest
      } = strategy as StrategyPayload & {
        organization?: unknown;
        strategy_verifications?: unknown;
        created_at?: unknown;
        status?: unknown;
        user_id?: unknown;
      };

      // NEW-C09-08 (B1, audit-2026-05-07) — CLOSED. Gate `current_weight`
      // through the `safeFraction` boundary so a producer-side bug
      // (paused-strategy negative weight, percent-vs-fraction confusion
      // shipping `50` instead of `0.5`, NaN) renders the dashboard chip as
      // `—` instead of a confident-looking `5000%`. Out-of-range/non-finite
      // → null (warnBoundary fires for the numeric cases); a legitimately
      // null/absent weight stays null without a warn.
      //
      // The blocking aggregator sweep is complete (see the eight `?? 0`
      // call sites): every weight consumer either NORMALIZES (HHI /
      // TrackingError / RiskDecomposition — `w / totalWeight`, so null→0 is
      // identical to excluding the row), EXPLICITLY EXCLUDES zero-weight
      // rows (composite-returns `if (w === 0) continue`, AllocationByStyle
      // `if (w <= 0) continue`), or falls back to an equal-weight target
      // (AlphaBeta `?? 1/n`, Rebalance/WeightDrift target = `1/n`). In every
      // case clamping a garbage weight to null is a STRICT improvement over
      // propagating the bad value — there is no silent-0 degradation.
      return [
        {
          strategy_id: row.strategy_id,
          current_weight: safeFraction(row.current_weight),
          allocated_amount: row.allocated_amount,
          alias: castRow<{ alias: string | null }>(row, "alias").alias ?? null,
          added_at: castRow<{ added_at: string }>(row, "added_at").added_at,
          eligible_for_outcome,
          existing_outcome,
          strategy: {
            ...strategyRest,
            name: redactedName,
            ...(visibleInDiscovery ? {} : { closed: true as const }),
            organization_name: redactedOrgName,
            // CONSTIT-02: derived provenance metadata (boolean/string only —
            // the raw verification + flags embeds are stripped above).
            trust_tier,
            is_composite,
            returns_unit,
            native_unpriced,
            ...(strategyTinyBaseDays.length > 0 ? { tiny_base_days: strategyTinyBaseDays } : {}),
            ...(weekendMarket ? { weekend_market: weekendMarket } : {}),
            series_state,
            analytics_updating,
            ...figureRecordScalars({
              series: resolvedDailyReturns,
              recordSeriesStart: curveRecordStart(analyticsObj?.daily_returns, analyticsObj?.returns_series),
              dataQualityFlags: dqf,
              recordObservations: analyticsObj?.record_observations,
              assetClass: strategy.asset_class,
              strategyId: row.strategy_id as string,
              // Phase 252: judged on the effective generation, like `dqf` above.
              mtmGatedReason: effectiveListFlag(analyticsObj, "mtm_gated_reason"),
            }),
            strategy_analytics: strategyAnalyticsForPayload,
          },
        },
      ];
    });

    // audit-2026-05-07 G8.A.11 (P44): keep `total` consistent with the
    // sum of recognised severity buckets. Previously `total++` ran outside
    // the if/else chain so an unknown severity (typo, future enum addition
    // missed here) inflated `total > critical+high+medium+low`. Now an
    // unrecognised severity is logged and excluded — the dashboard
    // invariant `total === critical+high+medium+low` is restored.
    const alertCounts = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      total: 0,
    };
    for (const a of alertsRes.data ?? []) {
      const sev = (a as { severity: string }).severity;
      if (sev === "critical") alertCounts.critical++;
      else if (sev === "high") alertCounts.high++;
      else if (sev === "medium") alertCounts.medium++;
      else if (sev === "low") alertCounts.low++;
      else {
        console.error(
          "[queries.getMyAllocationDashboard] portfolio_alerts unknown severity:",
          sev,
        );
        continue;
      }
      alertCounts.total++;
    }

    return {
      portfolio,
      analytics: (analyticsRes.data ?? null) as PortfolioAnalytics | null,
      strategies,
      apiKeys,
      alertCount: alertCounts,
      // G-1 fix: `outcomes` is hoisted to Step 1 above so the !portfolio
      // branch returns the same payload shape (Phase 5 D-15).
      outcomes,
      heldOutcomeStrategyIds,
      flaggedHoldings,
      matchDecisionsByHoldingRef,
      mandate,
      allocator_id: allocator_id,
      liveBaselineMetrics,
      // Phase 37 / DSRC-01 — per-key channel (additive). This is the FULL
      // unfiltered per-key map; the composer applies its OWN eligibleApiKeyIds
      // filter client-side when it recomputes the blend on a data-source toggle.
      // (The liveBaselineMetrics source above is eligible-filtered — RT1 — so the
      // two deliberately differ for a revoked / soft-disconnected key whose stale
      // series persists in this map.)
      perKeyReturnsByApiKeyId,
      perKeyDailiesGateSatisfied,
      eligibleApiKeyIds: eligibleKeyIds,
      // Phase 151 / AUM-04 — the split book-entry gate (additive). The manager
      // keys subtracted here are a SUBSET of eligibleApiKeyIds above: the two
      // deliberately differ for an owner who also runs strategies.
      allocatorEligibleApiKeyIds,
      contributingApiKeyIds,
      bookEntryGateSatisfied,
      // Phase 11 / D-02 + D-04 — onboarding visibility predicate inputs.
      apiKeysCount,
      mandateIsSet,
      ...phase07,
      keyFeedsByApiKeyId,
      keyDataGaps,
      sharedAccountFailingGroups,
      holdingsUnpricedCheckFailed,
      btcBenchmarkPrices,
      marksStart,
      marksTrailingSince,
      optionsCashBasis,
      derivedRowComputedAt,
      recomputeNotes,
      ...(tinyBaseDays.length > 0 ? { tinyBaseDays } : {}),
      ...(Object.keys(tinyBaseDaysByKeyId).length > 0
        ? { tinyBaseDaysByApiKeyId: tinyBaseDaysByKeyId }
        : {}),
      ...weekendMarkets,
    };
  },
);

/**
 * Reads the authenticated user's watchlist (`user_favorites` rows) and
 * returns a Set<strategy_id> for O(1) lookup at the row-render layer.
 *
 * Returns `null` on a transient DB / RLS error so the caller can distinguish
 * "user has nothing starred" from "we failed to read" and surface a banner
 * (without `null`, a stale-empty-state would silently re-add a starred row
 * the user already toggled in a previous session).
 *
 * Schema: migration 024 ships `user_favorites (user_id, strategy_id)` PK,
 * RLS enforces `auth.uid() = user_id`.
 */
export async function getMyWatchlist(
  userId: string,
): Promise<Set<string> | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("user_favorites")
    .select("strategy_id")
    .eq("user_id", userId);
  if (error) {
    console.error(
      "[queries.getMyWatchlist] supabase error:",
      error.message ?? error,
    );
    return null;
  }
  if (!data) return new Set<string>();
  // audit-2026-05-07 H-0490: filter out non-string strategy_id values
  // before constructing the Set. The previous `row.strategy_id as string`
  // cast hid the case where a column drift / nullable schema change leaks
  // null/undefined into the Set — `Set.has(undefined)` then returns true
  // for any caller that probes with `set.has(s.id)` when `s.id` is also
  // undefined, falsely marking unrelated rows as starred.
  const ids = new Set<string>();
  for (const row of data) {
    const sid = (row as { strategy_id?: unknown }).strategy_id;
    if (typeof sid === "string" && sid.length > 0) ids.add(sid);
  }
  return ids;
}
