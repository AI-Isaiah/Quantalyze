/**
 * THE canonical factsheet payload builder — the ONE function both factsheet
 * lanes call. Extracted VERBATIM from `src/app/factsheet/[id]/v2/page.tsx`
 * (phase 164, ruling D-06) so a second, tokenized recipient lane can import it
 * without importing a Next.js page module.
 *
 * ⛔ NO CACHE REACH — AND THAT ABSENCE IS ENFORCED, NOT CLAIMED HERE (SL-1).
 * `src/__tests__/phase-148-owner-lane-cache-isolation.test.ts` walks this
 * module's whole TRANSITIVE import closure — 38 modules as measured 2026-08-27,
 * not this file's own bytes — and fails if ANY of them imports `next/cache` or
 * names `unstable_cache` / `revalidateTag` / `revalidatePath` / `cacheTag` /
 * `cacheLife`. The SCOPE is the fact worth knowing: a cache wrapped around a
 * read three hops down this graph discloses exactly as much as one written
 * here, and until phase 164 nothing looked past this file. The sentence that
 * stood here asserted the absence on its own authority; a comment is not a
 * control.
 *
 * WHY THE ABSENCE MATTERS — the argument the guard exists to protect. The
 * cached wrapper `buildFactsheetPayloadCached` deliberately did NOT move; it
 * stays private to `v2/page.tsx`, where the lane decision that makes it safe
 * also lives, and this module imports that page nowhere. The effective
 * `unstable_cache` key on that route carries no viewer (the id,
 * `computed_at` and `computation_status` only), so any viewer-dependent payload routed through the
 * wrapper would be served to every later reader of that id — anonymous ones
 * included — for the full TTL. A lane needing a
 * viewer-dependent payload calls `fetchAndBuildPayload` DIRECTLY, exactly as
 * the owner lane does.
 *
 * ⛔ Do NOT re-declare this function anywhere else. `src/__tests__/phase-148-owner-lane-cache-isolation.test.ts`
 * pins this file as the canonical home: exactly one production file may declare
 * it, and every other production file that names it must import it from
 * `@/lib/factsheet/fetch-and-build-payload`. A duplicate builder would break
 * the SL-1 argument, which rests on both lanes producing the same bytes.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { captureToSentry } from "@/lib/sentry-capture";
import { displayStrategyName } from "@/lib/strategy-display";
import { isComputedAnalytics, isRecomputeOverStoredResult } from "@/lib/closed-sets";
import {
  effectiveDataQualityFlags,
  hasStoredAnalyticsResult,
  hasUnboundDerivePrestamp,
  storedEntryCount,
} from "@/lib/stored-analytics-result";
import { MARKS_SINCE_FLAG, MARKS_TRAILING_SINCE_FLAG, parseMarksStart } from "@/lib/nav-marks-start";
import { buildFactsheetPayload, deriveIngestSource, hasBuildableSeries, MIN_FACTSHEET_SERIES_POINTS } from "./build-payload";
import type { BuildFactsheetOpts } from "./build-payload";
import { readReconstructedRanges, readUnrecoveredGaps } from "./trade-fetch-provenance";
import { readFactsheetBenchmark } from "./benchmark-read";
import { readBenchmarkPrices } from "./benchmark-source";
import { convertNativeReturnsToUsd } from "./native-to-usd";
import { buildUsdViewFacts } from "./usd-view";
import { parseReturnsUnit } from "./returns-unit";
import { parseUnitSegments, parseUnitSwitch } from "./unit-segments";
import { markGapPayloadFields } from "./mark-gap-days";
import { parseTradeStats } from "./trade-stats";
import {
  CompositeSeriesReadError,
  readCompositeFactsheet,
  singleKeyDataQuality,
  readSingleKeyBasisOpts,
  readCashConventions,
  readPanelSeries,
} from "./composite-read-path";
import { buildPanelSeries, EXPOSURE_SERIES_KIND, TURNOVER_SERIES_KIND } from "./panel-series";
import { BY_BASIS_ALIASES, rebuildMetricsJsonByBasis } from "./by-basis-projection";
import { resolveDailyReturnSeries } from "./allocator-portfolio-payload";
import { STORED_CURVE_MAX_POINTS } from "./resolve-series";
import { curveMethodFromFlags, curveRecordStart } from "./resolve-series";
import { normalizeDailyReturns } from "@/lib/portfolio-math-utils";
import type { FactsheetPayload, FactsheetUsdView, IngestSource, PanelSeries, TradeStats } from "./types";
import { NEVER_COMPUTED_STAMP } from "./never-computed-stamp";
import { parseWeekendMarket } from "@/lib/weekend-market";
import type { WeekendMarket } from "@/lib/weekend-market";

/**
 * The visibility predicate injected into `fetchAndBuildPayload`. Structurally
 * compatible with `withPublishedOnly` and with an owner-inclusive predicate
 * partially applied to a session user id — both are `<Q>(query: Q) => Q`
 * (see src/lib/visibility.ts).
 *
 * The parameter it types is REQUIRED, deliberately with no default: the
 * builder runs on the SERVICE-ROLE admin client, where the injected predicate
 * is the ONLY gate. A default would let a call site silently make no
 * visibility decision; as written, omitting it is a compile error.
 */
export type StrategyVisibility = <Q>(query: Q) => Q;

/**
 * Phase 167.2.1 (D-07) — why a factsheet cannot build, in the probe's closed
 * vocabulary. `read_error` and `not_visible` are the admin read failing or
 * finding no row under the visibility predicate; since Phase 169 (D-41) a
 * composite's failed `csv_daily_returns` read is `read_error` too (the reader
 * throws `CompositeSeriesReadError`), because an outage is not a fact about the
 * row; `not_computed` is an analytics row that is not a terminal success;
 * `composite_unbuildable` is a composite that cannot build from what it stores
 * (a missing or untrusted headline, an empty or a short series);
 * `too_few_points` is a single-key series
 * below `MIN_FACTSHEET_SERIES_POINTS` distinct dated returns.
 * `malformed_series` (167.2.1-REVIEW-SFH M-3) is a single-key row whose stored
 * columns HOLD at least that many dated entries, but whose entries were
 * dropped as malformed (a non-finite or string value, a non-string date, a
 * non-positive wealth point) until fewer remained: a defect in what the
 * analytics writer stored, never "too few days of returns".
 */
export type NotBuildableReason =
  | "read_error"
  | "not_visible"
  | "not_computed"
  | "composite_unbuildable"
  | "too_few_points"
  | "malformed_series";

/**
 * 167.2.1-REVIEW-R2 WR-01 / SFH-R2 N-1 — the facts behind a refusal, carried
 * OUT of the resolve stage instead of captured in it when the caller is a
 * probe. `code` is the PostgREST / SQLSTATE code of a `read_error` ("none"
 * when the error had none). `gate` names the check that refused a
 * `composite_unbuildable` or `malformed_series`. `source` names the stored
 * column a `malformed_series` count was taken from (SFH-R2 N-5). Each is
 * present only on the reasons it describes. None of them identifies anyone.
 */
export type NotBuildableDetail = {
  /**
   * 164.6.6.3.3 D-08 — present (and `true`) only on a `not_computed` refusal
   * whose analytics row reads `computation_status === "failed"`. A boolean,
   * never the error text: the owner page and /strategies use it to say
   * "analytics could not be computed" instead of the generic copy. A
   * `computing` or `pending` row does not carry it.
   */
  analyticsFailed?: true;
  code?: string;
  gate?: "headline" | "empty_series" | "short_series";
  source?: "daily_returns" | "returns_series";
};

/** The probe's answer: buildable, or not buildable with a typed reason. */
export type FactsheetBuildability =
  | { buildable: true }
  | ({ buildable: false; reason: NotBuildableReason } & NotBuildableDetail);

/**
 * 167.2.1-REVIEW-SFH M-1 — who ran the resolve stage. Every resolve log line
 * carries it, in its prefix and its payload, so a probe on /strategies never
 * reads in the logs as a factsheet build that did not happen.
 *
 * 167.2.1-REVIEW-R2 WR-01 — it also decides who CAPTURES. The stage sends a
 * Sentry event only for `"build"`: a factsheet somebody opened. A `"probe"`
 * runs once per computed row on every /strategies load, so a per-row capture
 * there sent N events per navigation for as long as a row stayed unbuildable
 * (or a pool stayed saturated). The probe returns the facts
 * (`NotBuildableDetail`) and `StrategiesPage` sends one event per page load.
 */
type ResolveCaller = "build" | "probe";

type NotBuildable = { ok: false; reason: NotBuildableReason } & NotBuildableDetail;

/**
 * A failed resolve: the builder returns null, the probe returns this reason
 * and its detail. Only the detail keys that are set are copied, so a reason
 * with none compares equal to `{ ok: false, reason }`.
 */
function notBuildable(reason: NotBuildableReason, detail: NotBuildableDetail = {}): NotBuildable {
  const out: NotBuildable = { ok: false, reason };
  if (detail.analyticsFailed !== undefined) out.analyticsFailed = detail.analyticsFailed;
  if (detail.code !== undefined) out.code = detail.code;
  if (detail.gate !== undefined) out.gate = detail.gate;
  if (detail.source !== undefined) out.source = detail.source;
  return out;
}

/**
 * 167.2.1-REVIEW-SFH-R2 N-5 — which stored column the builder's series comes
 * from, and how many dated returns that column holds. The rule is
 * `resolveDailyReturnSeries`'s own, asked through the same
 * `normalizeDailyReturns`: `daily_returns` whenever it normalizes to at least
 * one entry, and only otherwise the `returns_series` wealth curve (G3-1 (a):
 * N stored points make N returns, the first read against the implicit 1.0 base,
 * except at or above `STORED_CURVE_MAX_POINTS`, where day 0 is not read and N
 * points make one return fewer). A long `returns_series` beside a short but valid
 * `daily_returns` is therefore never counted: the builder never reads it.
 * When neither column normalizes, the count is the larger of the two columns'
 * stored entries, and `source` names the column that held them.
 */
function countedSeriesColumn(
  dailyRaw: unknown,
  returnsSeriesRaw: unknown,
): { source: "daily_returns" | "returns_series"; storedReturns: number } {
  const dailyStored = storedEntryCount(dailyRaw);
  if (normalizeDailyReturns(dailyRaw).length > 0) {
    return { source: "daily_returns", storedReturns: dailyStored };
  }
  const wealthEntries = storedEntryCount(returnsSeriesRaw);
  const wealthStored =
    wealthEntries >= STORED_CURVE_MAX_POINTS ? wealthEntries - 1 : wealthEntries;
  return dailyStored >= wealthStored
    ? { source: "daily_returns", storedReturns: dailyStored }
    : { source: "returns_series", storedReturns: wealthStored };
}

/**
 * 167.2.1-REVIEW-SFH M-3 — a single-key series the resolve stage refused.
 * `too_few_points` only when the column the builder reads really holds fewer
 * than `MIN_FACTSHEET_SERIES_POINTS` dated returns (`countedSeriesColumn`,
 * SFH-R2 N-5). When it holds enough and normalization left too few, the
 * stored data is malformed: the owner is not told a false "fewer than 2
 * days", and the defect is captured, since it is the analytics writer's and
 * nothing else records it. The capture names the counted column (`source`).
 * 167.2.1-REVIEW-R2 IN-02: a build's capture carries `strategy_id`, so
 * support can find the row from the event alone.
 */
function singleKeyUnbuildable(
  id: string,
  caller: ResolveCaller,
  gate: "empty_series" | "short_series",
  dailyRaw: unknown,
  returnsSeriesRaw: unknown,
  resolvedEntries: number,
): NotBuildable {
  const { source, storedReturns } = countedSeriesColumn(dailyRaw, returnsSeriesRaw);
  if (storedReturns < MIN_FACTSHEET_SERIES_POINTS) return notBuildable("too_few_points");
  // WR-01: captured for a build only; a probe carries gate and source out.
  if (caller === "build") {
    captureToSentry(new Error(`factsheet resolve: stored single-key series is malformed (${gate})`), {
      tags: { stage: "factsheet-resolve-malformed", caller, gate, source, strategy_id: id },
      extra: { storedReturns, resolvedEntries },
    });
  }
  return notBuildable("malformed_series", { gate, source });
}

/**
 * 167.2.1-REVIEW-SFH H-1 — every `composite_unbuildable` answer a BUILD
 * reaches is CAPTURED, at level warning. A failed `csv_daily_returns` read no
 * longer reaches this reason: since Phase 169 (D-41) the reader throws
 * `CompositeSeriesReadError` and the resolve stage answers it `read_error` with
 * its code. The copy sends the owner to support for this reason. The event is
 * not proof of an outage; it is what makes "contact support" answerable, and
 * 167.2.1-REVIEW-R2 IN-02 tags it with `strategy_id` so the event alone names
 * the row (before, support had to join its timestamp to the
 * `resolve(<caller>)` log line). A probe's refusal never carries an id to
 * Sentry: `StrategiesPage` aggregates it per page load, id-free. `gate`
 * names which check refused: the helper (a missing or untrusted headline,
 * `headline`), an empty series (`empty_series`) or a short one
 * (`short_series`). 167.2.1-REVIEW-R2 WR-01: a probe carries `gate` out and
 * `StrategiesPage` counts it into its one event per page load.
 */
function compositeUnbuildable(
  id: string,
  caller: ResolveCaller,
  gate: "headline" | "empty_series" | "short_series",
): NotBuildable {
  if (caller === "build") {
    captureToSentry(new Error(`factsheet resolve: composite cannot build (${gate})`), {
      level: "warning",
      tags: { stage: "factsheet-resolve-composite", caller, gate, strategy_id: id },
    });
  }
  return notBuildable("composite_unbuildable", { gate });
}

/**
 * Phase 169 (D-41) and review round 1 (WR-05 / SFH M-3) — a persisted series
 * read FAILED: the composite's `csv_daily_returns`, or a gated MTM or smoothed
 * series read on either arm. It is an outage, never a fact about the row, so it
 * is `read_error` with its code, exactly as the strategies read above, never
 * `composite_unbuildable` and never a payload built without the series. The
 * public cached callback throws on `read_error`, so the outage is never stored
 * for the analytics run. Captured for a BUILD only (WR-01); a probe returns the
 * code. `read` names the series in the log line and the event.
 */
function seriesReadError(id: string, caller: ResolveCaller, err: CompositeSeriesReadError): NotBuildable {
  const { code, read } = err;
  const errorMessage = typeof err.cause === "string" ? err.cause : undefined;
  console.error(`[factsheet] resolve(${caller}) — ${read} read failed`, {
    id,
    caller,
    errorMessage,
    errorCode: code,
    read,
  });
  if (caller === "build") {
    // SFH L-2 (review round 1): the event carries the PostgREST message too. A
    // network failure has no code, so "(none)" alone named nothing.
    // `captureToSentry` scrubs `extra` string values.
    captureToSentry(new Error(`factsheet resolve: ${read} read failed (${code})`), {
      tags: {
        stage: "factsheet-resolve",
        caller,
        reason: "read_error",
        code,
        strategy_id: id,
        read,
      },
      extra: { errorMessage },
    });
  }
  return notBuildable("read_error", { code });
}

/**
 * Phase 167.2.1 (D-04) — THE RESOLVE STAGE, gates G0 to G4, shared by
 * `fetchAndBuildPayload` and `probeFactsheetBuildable`. It holds EVERY null exit
 * of the builder: the admin read under the injected visibility predicate (G0),
 * the terminal-success gate (G1), the series resolution and the composite read
 * (G2), the empty-series gate (G3) and the point-count gate (G4,
 * `hasBuildableSeries`, the same predicate `buildFactsheetPayload` calls). The
 * steps are the builder's own, moved here verbatim with their comments.
 * Module-private: a reader asks through the probe. `caller` labels every log
 * line (SFH M-1): `[factsheet] resolve(build)` or `resolve(probe)`.
 */
async function resolveFactsheetInputs(
  supabase: ReturnType<typeof createAdminClient>,
  id: string,
  visibility: StrategyVisibility,
  caller: ResolveCaller,
  // 167.2.1-REVIEW-SFH-R2 N-3: the probe's deadline aborts the admin read
  // through this signal. A build passes none, so its query is unchanged.
  signal?: AbortSignal,
) {
  const strategyQuery = supabase
    .from("strategies")
    .select(
      `id, name, codename, disclosure_tier, status, markets, strategy_types,
       description, subtypes, supported_exchanges, leverage_range, aum,
       max_capacity, avg_daily_turnover, start_date, benchmark, asset_class,
       returns_denominator_config, source,
       api_keys!strategies_api_key_id_fkey ( exchange ),
       strategy_analytics ( daily_returns, returns_series, computed_at, data_quality_flags, ${BY_BASIS_ALIASES}, computation_status,
         cumulative_return, volatility, max_drawdown, cagr, sharpe, sortino, calmar, trades_fetched_at, series_provenance, unit_segments,
         six_month_return, figure_defs_version:metrics_json->figure_defs_version, three_month:metrics_json->three_month,
         var_1d_95:metrics_json->var_1d_95, cvar:metrics_json->cvar, record_observations:metrics_json->record_observations,
         cagr_start:metrics_json->cagr_start, cagr_end:metrics_json->cagr_end,
         trade_metrics )`,
    )
    .eq("id", id);
  const { data: strategy, error } = await visibility(
    signal ? strategyQuery.abortSignal(signal) : strategyQuery,
  )
    .maybeSingle();
  if (error && signal?.aborted) {
    // The probe already answered with its timeout; this read was cancelled by
    // that deadline, so it is not a second, separate outage.
    console.warn(`[factsheet] resolve(${caller}) — admin strategy read aborted at the probe deadline`, {
      id,
      caller,
    });
    return notBuildable("read_error", { code: "aborted" });
  }
  if (error) {
    // 167.2.1-REVIEW-SFH M-2: a failed admin read is an outage, not a data
    // fact. `console.*` does not reach Sentry in this repo (no console
    // integration in `instrumentation.ts`), so it is captured HERE, once, with
    // its PostgREST / SQLSTATE code and (167.2.1-REVIEW-R2 IN-02) the
    // `strategy_id` as tags, so the event names the row it failed on. That
    // covers every lane: the public and token builders used to render the
    // placeholder for it with no event at all, and the probe callers captured
    // a fixed message with no code.
    // 167.2.1-REVIEW-R2 WR-01: captured here for a BUILD only. Pool
    // saturation reaches this line as a returned `{ error }`, never a throw,
    // so capturing it per probe sent one event per computed row per
    // /strategies load. A probe returns the code, and the page counts it.
    const code = error.code || "none";
    console.error(`[factsheet] resolve(${caller}) — admin strategy read failed`, {
      id,
      caller,
      errorMessage: error.message,
      errorCode: code,
    });
    if (caller === "build") {
      captureToSentry(new Error(`factsheet resolve: admin strategy read failed (${code})`), {
        tags: { stage: "factsheet-resolve", caller, reason: "read_error", code, strategy_id: id },
      });
    }
    return notBuildable("read_error", { code });
  }
  if (!strategy) {
    console.warn(`[factsheet] resolve(${caller}) — admin read returned no strategy`, {
      id,
      caller,
    });
    return notBuildable("not_visible");
  }

  const analytics = Array.isArray(strategy.strategy_analytics)
    ? strategy.strategy_analytics[0]
    : strategy.strategy_analytics;
  // DBACC-01 (Phase 243 plan 03): the embed carries `metrics_json_by_basis` only as the 21 pinned
  // `->` aliases (`BY_BASIS_ALIASES`), never the whole column. The writer-shaped per-basis
  // object the readers below expect is rebuilt from them once, here.
  const metricsJsonByBasis = rebuildMetricsJsonByBasis(analytics);

  // STALE-01 — THE SIDE DOOR. `computation_status` was already on this embed
  // (:95) and already read here, but only as an argument to
  // `readSingleKeyBasisOpts`; nothing gated the RENDER on it. The render gate
  // was `dailyReturns.length === 0`, and a failed run leaves the previous run's
  // series in `daily_returns` / `returns_series` untouched — the analytics
  // writer stamps the status and the error, not the data. So every panel on the
  // widest metric surface in the product was built from a track no finished run
  // vouches for.
  //
  // ⚠️ This page is what BOTH PDF wrappers screenshot. `/api/factsheet/[id]/pdf`
  // refuses a non-computed strategy with a 400 "Analytics not computed" and
  // then `page.goto()`s `/factsheet/[id]` — which re-exports THIS module — while
  // `/api/factsheet/[id]/tearsheet.pdf` does the same for the tearsheet. Those
  // 400s were guarding a front door beside an open side door: both target pages
  // are directly reachable URLs and neither refused anything. The wrappers are
  // unchanged; the pages now hold the same line, which is what makes the
  // wrappers' refusal mean something.
  //
  // The answer is the EXISTING one: return null, which the caller already
  // renders as the "still computing" placeholder it shows for any strategy
  // whose series has not been ingested. No new state, no new copy, nothing red
  // — and the owner lane inherits it, so an owner previewing their own draft
  // sees the same honest placeholder rather than a factsheet built on a dead
  // run.
  //
  // PHASE 190 (D-02, SC-3) — a pending or computing row that STORES a success
  // result is not withheld. The earlier reading ("there is no honest date to
  // show the previous run's numbers under") ended when Phase 166.5 made only the
  // runner's success write stamp `computed_at`: the stored `computed_at` is the
  // date of the last good compute. Admission needs three checks
  // (`hasStoredAnalyticsResult`): a stored series, a finite stored headline, and
  // success-written flags carrying `cumulative_method`. The third exists because
  // the derive hop REPLACES `data_quality_flags` minutes before the compute
  // hop's success write; plan 09 carries the last success's flags inside the
  // prestamp as `last_success_snapshot`, which counts only when its computed_at
  // is the row's. A `failed` row is never admitted, whatever it stores. D-04
  // (below) withholds the mirror case: a terminal-success row whose derive
  // prestamp left no bound snapshot.
  const analyticsUpdating = isRecomputeOverStoredResult(
    analytics?.computation_status,
    hasStoredAnalyticsResult(analytics),
  );
  if (!isComputedAnalytics(analytics?.computation_status) && !analyticsUpdating) {
    console.warn(
      `[factsheet] resolve(${caller}) — analytics row is not a terminal success; withholding the payload`,
      { id, caller, computationStatus: analytics?.computation_status ?? null },
    );
    return notBuildable(
      "not_computed",
      analytics?.computation_status === "failed" ? { analyticsFailed: true } : {},
    );
  }
  // PHASE 190 D-04 (founder 2026-11-03): the factsheet falls back to today's
  // queued state instead of mixing old numbers with new flags. Two writers hold
  // a terminal-success status through the derive hop, which REPLACES the flags
  // with a prestamp: the status bridge (the complete_with_warnings arm, and the
  // ledger-refresh keep arm, until the compute hop's `_mark_computing`) and a
  // protected refresh's restore, which keeps the prestamp flags until the next
  // success. Such a row is admitted above as a terminal success, but the live
  // flags are the new derive's while the stored numbers are the last success's.
  // The rule keys on the flags' STATE (the prestamp's snapshot key with no bound
  // snapshot), never on the status name. A row at rest, a legacy row included,
  // is untouched. No `analyticsFailed`: nothing failed.
  if (isComputedAnalytics(analytics?.computation_status) && hasUnboundDerivePrestamp(analytics)) {
    console.warn(
      `[factsheet] resolve(${caller}) — terminal-success row carries a derive prestamp with no snapshot bound to its computed_at; withholding the payload (phase 190 D-04)`,
      { id, caller, computationStatus: analytics?.computation_status ?? null },
    );
    return notBuildable("not_computed");
  }
  if (analyticsUpdating) {
    console.info(
      `[factsheet] resolve(${caller}) — analytics row is recomputing over a stored success result; building from the stored values`,
      { id, caller, computationStatus: analytics?.computation_status ?? null },
    );
  }

  const dailyRaw = analytics?.daily_returns;
  // resolveDailyReturnSeries handles two real-world realities at once:
  //   (a) `daily_returns` may be in one of three shapes (array of
  //       {date,value}, flat {date:value} dict, nested {year:{MM-DD:value}}).
  //   (b) analytics-service-only strategies have `daily_returns=null`; the
  //       real series lives in `returns_series` as a cumprod equity curve.
  // Both gates have to fall before we render the "still computing"
  // placeholder.
  // 164.6.6.2.2 D-05: the curve is read by the row's own method, so the flags
  // are read BEFORE the series is resolved.
  // Phase 190 (plan 09): the EFFECTIVE flags, not the live ones. During a
  // derive-to-success window the live flags are the new derive's prestamp, while
  // the stored series and headline are the last success's; the snapshot carries
  // the flags that success wrote, so every flag the build reads below (composite
  // discriminator, curve method, native unit, headline dating, guard notes, marks
  // notes) comes from the run whose numbers are stored.
  const effectiveFlags = effectiveDataQualityFlags(analytics);
  if (effectiveFlags.source === "snapshot") {
    console.info(
      `[factsheet] resolve(${caller}) — building from the last success's flags snapshot (the live flags are a derive prestamp)`,
      { id, caller },
    );
  }
  // Review round 3 (SFH M1): the derive-to-success window. The conventions echo is
  // rewritten by the in-flight derive in both cases, so an updating row and a held
  // terminal-success row (live flags are the snapshot's) are one state: no echo
  // read, no basis gate, and a build the public cache must not store.
  const basisInFlight = analyticsUpdating || effectiveFlags.source === "snapshot";
  const dqf = effectiveFlags.flags as
    | { composite?: unknown; mtm_gated_reason?: unknown; mtm_degrade_reason?: unknown; per_key?: unknown; gap_spans?: unknown; insufficient_window?: unknown; cumulative_method?: unknown; native_unit?: unknown; twr_chain_broken?: unknown; headline_since?: unknown; negative_nav_guard?: unknown; dust_nav_guard?: unknown; pnl_dominated_guard?: unknown; flow_timing_day_level?: unknown; flow_timing_day_level_large?: unknown; marks_since?: unknown; marks_trailing_since?: unknown; mark_gap_days?: unknown; unit_switch?: unknown; weekend_market?: unknown }
    | null
    | undefined;
  let dailyReturns = resolveDailyReturnSeries(
    dailyRaw,
    analytics?.returns_series,
    curveMethodFromFlags(dqf),
  );
  // Phase 90 (D6) — composite discriminator is SERVER TRUTH
  // (`data_quality_flags.composite`), NEVER `apiKeyId === null` (Phase-89
  // Pitfall 1). A stitched multi-key composite has `daily_returns=NULL` (so
  // `deriveIngestSource` above classifies it "api" on the RAW column — LEFT
  // UNTOUCHED, pinned by audit-c20 RED-TEAM-H1) but its honest cash series lives
  // sparse in `csv_daily_returns`. We read that series, route the payload down
  // the csv arm with an EXPLICIT `ingestSource:"csv"` at the build call, render
  // the arithmetic running-cumulative curve, and thread the marker/basis fields.
  const isComposite = dqf?.composite === true;
  // Phase 190 review round 1 (CR-01): a composite's curve (`csv_daily_returns`),
  // its MTM and smoothed series and its conventions echo live outside
  // `strategy_analytics`, and the in-flight stitch rewrites them before its one
  // headline write. A recompute over a stored result cannot show them beside the
  // last run's headline, so the composite falls back to today's queued state.
  if (isComposite && analyticsUpdating) {
    return notBuildable("not_computed");
  }
  let compositeBuildOpts: BuildFactsheetOpts | undefined;
  // SFH HIGH-1 (169.1 review round 1): a failed `cash_settlement` conventions
  // read, on either arm. The build still runs on the config tier (D-30); this
  // is carried to the success exit, captured there and marked degraded.
  let conventionsReadFailure: { code: string; message: string } | undefined;
  if (isComposite) {
    // H-2: the composite read-path is the ONE shared `readCompositeFactsheet`;
    // since Phase 169.1 plan 01 the discovery detail page reaches it through
    // this stage rather than calling it itself (the "one path" lesson). It
    // REUSES the in-scope service-role admin `supabase` handle
    // already created above under the SAME injected `visibility` predicate
    // boundary — NO new client, NO broader privilege; the outer request-scoped
    // RLS signature probe + notFound() remains the unchanged auth gate. The
    // helper carries C-1 (config-driven method), F1/H-1 (headline gate), F2/M-1
    // (MTM gate) and the FS-01/02 markers. A null result = data defect → the
    // "still computing" placeholder below.
    let composite: Awaited<ReturnType<typeof readCompositeFactsheet>>;
    try {
      composite = await readCompositeFactsheet(supabase, {
        strategyId: id,
        dqf,
        metricsJsonByBasis,
        returnsDenominatorConfig: strategy.returns_denominator_config,
      });
    } catch (err) {
      // Phase 169 (D-41 / R3, routed from 167.2.1 D-07): a FAILED
      // `csv_daily_returns` read (or, since review round 1, a failed MTM or
      // smoothed series read) is `read_error`; see `seriesReadError`. Any other
      // throw is not this stage's to answer.
      if (!(err instanceof CompositeSeriesReadError)) throw err;
      return seriesReadError(id, caller, err);
    }
    if (!composite) return compositeUnbuildable(id, caller, "headline");
    dailyReturns = composite.dailyReturns;
    compositeBuildOpts = composite.buildOpts;
    conventionsReadFailure = composite.conventionsReadFailure;
  }
  // Warn when both daily_returns (CSV indicator) and returns_series (API
  // indicator) are populated — ambiguous provenance may mis-classify an
  // api-verified strategy as csv if the ingester later back-fills the column.
  // (IMPORTANT-3 — b06-codereview)
  if (
    Array.isArray(dailyRaw) &&
    analytics?.returns_series != null &&
    typeof analytics.returns_series === "object" &&
    Object.keys(analytics.returns_series as object).length > 0
  ) {
    console.warn(
      `[factsheet] resolve(${caller}) — both daily_returns and returns_series populated; ingestSource='csv' applied conservatively`,
      { id, caller },
    );
  }
  if (dailyReturns.length === 0) {
    console.warn(`[factsheet] resolve(${caller}) — no usable return series after normalization + equity-curve fallback`, {
      id,
      caller,
      hasAnalytics: !!analytics,
      dailyType: typeof dailyRaw,
      isArray: Array.isArray(dailyRaw),
      returnsSeriesType: typeof analytics?.returns_series,
    });
    return isComposite
      ? compositeUnbuildable(id, caller, "empty_series")
      : singleKeyUnbuildable(id, caller, "empty_series", dailyRaw, analytics?.returns_series, 0);
  }

  // G4 (Phase 167.2.1, D-04): the builder's own point-count predicate, asked
  // HERE so that every null exit of `fetchAndBuildPayload` is a failed resolve
  // and the probe never has to build to know. `buildFactsheetPayload` keeps the
  // same gate for its other caller.
  if (!hasBuildableSeries(dailyReturns)) {
    console.warn(
      `[factsheet] resolve(${caller}) — return series has fewer than the minimum distinct dated observations; withholding the payload`,
      { id, caller, isComposite, rawCount: dailyReturns.length, minimum: MIN_FACTSHEET_SERIES_POINTS },
    );
    return isComposite
      ? compositeUnbuildable(id, caller, "short_series")
      : singleKeyUnbuildable(id, caller, "short_series", dailyRaw, analytics?.returns_series, dailyReturns.length);
  }

  // Phase 169 review round 1 (WR-05 / SFH M-3): the single-key basis assembly
  // runs HERE, in the resolve stage, because its gated MTM and smoothed series
  // reads can fail, and a failed read must be `read_error` like the composite's
  // (whose reader already reads its basis series inside this stage). Past this
  // stage the build has no null exit (167.2.1-REVIEW WR-04), so an outage there
  // could only have been a throw that no lane answers, or the old degrade the
  // public cache stored for the run. A clean row with no by-basis object reads
  // no basis series (the shared cheap predicates), so the hot non-options path
  // stays free of series roundtrips; a chain-broken row reads its stored cash
  // series once (SFH H-1). Since Phase 169.1 (D-83) a BUILD also reads the
  // conventions echo once (below); a probe reads nothing here.
  //
  // MTM-01 (Phase 102): a single-key OPTIONS strategy also persists its MTM
  // basis (`metrics_json_by_basis.mark_to_market`) + an honest degrade reason.
  // Phase 190: the F-4 DONE gate and every other inner gate of the owner follow
  // this stage's one admission decision (`recomputeOverStoredResult:
  // analyticsUpdating`, below), not the raw status. The note that follows
  // describes the cache key the gate rides on.
  // The F-4 `computation_status`-DONE gate was documented as riding a
  // computed_at-bearing cache key; until 167.2.1-REVIEW WR-02 it did not (the
  // effective key was id-only). It does now: `computed_at` is a keyParts
  // member (see the header comment of `fetchAndBuildPayload`). When that was
  // written the status bridge stamped a fresh computed_at on every job
  // transition it resolved (167.2.1-REVIEW-R2 IN-01). Since Phase 166.5 the
  // analytics runner stamps it on its success write only, so a status change
  // moves the key through the `computation_status` keyPart instead (166.3.1
  // D-05); nothing waits on the TTL. Status is public-safe on a
  // published row (unchanged RLS boundary — the outer request-scoped signature
  // probe stays the auth gate).
  //
  // Phase 169 (SC4, D-10): the analytics row is passed too, and the embed above
  // projects its seven persisted headline scalars. The owner overlays them as
  // the cash headline for a rankable row, so this page reads the stored CAGR and
  // Sharpe that discovery, recommendations and my-strategies show.
  //
  // MTM-04 (Phase 103) + SMTM-01 (Phase 133, review WR-01): the persisted
  // `mtm_daily_returns` / `smoothed_mtm_daily_returns` series reads (so charts
  // follow the toggle) and the gate/scalar/series threading are assembled by
  // the ONE shared owner `readSingleKeyBasisOpts`. Since Phase 169.1 plan 01
  // the discovery detail page builds through this stage, so no surface keeps a
  // copy of this assembly (WR-01 was exactly a per-page inline copy
  // drifting). The reads ride the SAME
  // service-role admin `supabase` handle (deny-all RLS on
  // strategy_analytics_series — no visibility widening, same gate as the
  // scalar objects).
  let singleKeyOpts: Awaited<ReturnType<typeof readSingleKeyBasisOpts>> | undefined;
  if (!isComposite) {
    // Phase 169.1 (D-83 (a), D-30): a BUILD reads the conventions the analytics
    // service froze into the cash_settlement series row, so the curve and the day
    // basis follow what the stored headline was computed under, even when the live
    // config was edited after the run. A probe decides buildability, which does not
    // depend on the method, so /strategies probes issue no extra query; it resolves
    // from the config tier. The read never throws: a failure logs and degrades to
    // the config tier, and (SFH HIGH-1) is carried to the success exit below.
    // Same service-role handle, behind the same visibility gate.
    // Phase 190 review round 1 (WR-01): while a re-run is in flight the derive hop
    // has already rewritten this echo, so it is not read; the stored numbers
    // resolve on the effective flags and the config tier.
    const cashRead = caller === "build" && !basisInFlight ? await readCashConventions(supabase, id) : null;
    if (cashRead?.failed) conventionsReadFailure = { code: cashRead.code, message: cashRead.message };
    const cashConventions = cashRead?.conventions ?? null;
    // Phase 190 SC-6: the cash headline, the curve and every flag come from the
    // last success (`dqf`, the snapshot's flags in the derive-to-success window).
    // The derive hop writes the live `metrics_json_by_basis`, the MTM and smoothed
    // series rows and `mtm_gated_reason` in ONE hop, so in that window (an updating
    // row, or a held terminal-success status whose flags are the snapshot) no MTM or
    // smoothed gate is built and no series is read (review round 2, WR-03, SFH M3).
    try {
      singleKeyOpts = await readSingleKeyBasisOpts(
        () => supabase,
        id,
        dqf,
        metricsJsonByBasis,
        analytics?.computation_status,
        analytics,
        // SFH H-2 (review round 1): the config is the LAST tier of the method and
        // day basis, after the frozen echo (D-83).
        strategy.returns_denominator_config,
        // A probe never captures (167.2.1-REVIEW-R2 WR-01); a build captures a
        // persisted-headline defect once.
        // Phase 190 (SC-3): the inner gates (stored headline, MTM and smoothed
        // reads, MTM and smoothed toggles) follow this stage's ONE admission
        // decision, never the raw status on their own.
        {
          captureDefects: caller === "build",
          cashConventions,
          recomputeOverStoredResult: analyticsUpdating,
          basisInFlight,
        },
      );
    } catch (err) {
      if (!(err instanceof CompositeSeriesReadError)) throw err;
      return seriesReadError(id, caller, err);
    }
  }

  // SFH HIGH-1 (169.1 review round 1): the build goes on, on the config tier
  // (D-30: a blip must not blank a factsheet), but that tier is exactly the one
  // the frozen echo exists to override, so this build can draw its curve, grid,
  // stress windows and window KPIs on a method or day basis the stored headline
  // was not computed under. It is captured HERE, at the success exit, so a
  // build that fails later in this stage (a sibling series read) sends its own
  // `read_error` event and not a second one for a payload that never ships.
  // `console.*` does not reach Sentry in this repo. Build only (WR-01): a
  // probe's answer does not depend on the method. The build result carries
  // `conventionsDegraded`, and the public cached callback in `v2/page.tsx`
  // refuses to store it.
  // Review round 2 (SFH M2): an updating row skips the conventions echo, so the day
  // basis falls to the live config with no mark; the public cache must not store it.
  const conventionsDegraded = conventionsReadFailure !== undefined || basisInFlight;
  if (conventionsReadFailure && caller === "build") {
    const { code, message } = conventionsReadFailure;
    captureToSentry(new Error(`factsheet resolve: cash_settlement conventions read failed (${code})`), {
      tags: {
        stage: "factsheet-resolve",
        caller,
        reason: "conventions_read_error",
        code,
        strategy_id: id,
        read: "cash_settlement",
      },
      // `captureToSentry` scrubs `extra` string values.
      extra: { errorMessage: message },
    });
  }

  return {
    ok: true as const,
    strategy,
    analytics,
    dqf,
    isComposite,
    dailyRaw,
    dailyReturns,
    compositeBuildOpts,
    singleKeyOpts,
    conventionsDegraded,
    analyticsUpdating,
  };
}

/**
 * Two-layer visibility:
 *   1. Outer `signature` probe uses the REQUEST-scoped supabase client —
 *      enforces RLS per-user. If the row isn't visible to this user, we 404
 *      before touching the cache. This is the auth gate.
 *   2. Cache-fill uses the SERVICE-ROLE admin client so cache content is
 *      visibility-deterministic. Without this, the first requester's RLS view
 *      would freeze into the cache and bleed across users with different
 *      permissions on the same row.
 *
 * The shape works because the only fields we cache come from the published
 * strategy row + its analytics — already public to anyone who can pass the
 * outer gate. If a future RLS predicate adds per-user filtering on those
 * columns, this comment is the warning sign.
 *
 * CACHE KEY REALITY (corrected phase 148; corrected again 167.2.1-REVIEW
 * WR-02). Next derives the unstable_cache key from the callback's source text,
 * the keyParts and the call's args. Until 167.2.1 the page passed a
 * `${id}::${computedAt}` string that `buildFactsheetPayloadCached` (in
 * `src/app/factsheet/[id]/v2/page.tsx`) split, discarding everything after the
 * id, so the key was id-ONLY and a fresh `computed_at` did not bust it
 * (DEF-148-A). The keyParts are now ["factsheet-v2-payload-v46", id,
 * computedAt, tradesFetchedAt ?? "none", provenanceKey, computationStatus]
 * (the middle two are 167.1.2.2.2 plan 10's trade-fact members, the last is
 * 166.3.1 D-05's), a `null` computedAt included and an absent status keyed on
 * the fixed string "none".
 *
 * 166.3.1 D-05 (founder, 2026-10-07, "Add status to cache key") changed what
 * moves it. Until then the status bridge `sync_strategy_analytics_status`
 * (latest definition: migration 20260906120000) stamped `computed_at = now()`
 * on every job transition it resolved (branch (a) at job start, branch (b) on
 * an unprotected failure, branch (c) at completion), so `computed_at` alone
 * moved the key on every status change (167.2.1-REVIEW-R2 IN-01). That is no
 * longer true: since 166.3.1 a BEFORE UPDATE trigger on `strategy_analytics`
 * holds `computed_at` on entry into `computing` and on a write to `failed`, so
 * `computed_at` moves ONLY on a successful write (`complete`,
 * `complete_with_warnings`). Since Phase 166.5 the bridge writes no date at all
 * and the analytics runner stamps it from the database clock on that success
 * write (the trigger remains as defence in depth), so a failed or computing
 * row carries the date of its last good compute. The status keyPart is what now moves the key on
 * entry into `computing` and on a failure, `computed_at` moves it on a
 * successful compute, and the trade-fact members move it on a daily tick or a
 * provenance write (neither moves `computed_at`). Branch (b-prime), the
 * protected branch, still writes neither status nor `computed_at`, and so
 * changes nothing the builder reads. So a status change is never served from
 * an entry keyed before it. Entries live up to revalidate=3600s only while no
 * transition happens, and the admin publish flow's
 * revalidateTag(`factsheet-v2:${id}`) still handles publish/unpublish flips.
 * Without the status keyPart a complete payload cached at T0 would be served
 * to readers of a `computing` or `failed` row held at the same T0, although
 * the STALE-01 gate (`isComputedAnalytics`) withholds it, because that gate
 * runs inside the cached builder and never runs on a hit.
 *
 * ⛔ Corollary: viewer/lane separation can NEVER be expressed through the
 * cache key. Nothing in it is about the viewer (`computed_at` and
 * `computation_status` are properties of the row), so any viewer-dependent payload built through the cached wrapper
 * would be served to every subsequent reader of that id and run — including
 * anonymous ones — for the full TTL. A viewer-dependent payload must bypass
 * the cached wrapper entirely, which is why the wrapper in `v2/page.tsx`
 * hard-codes its predicate instead of accepting one.
 */
export async function fetchAndBuildPayload(
  id: string,
  visibility: StrategyVisibility,
): Promise<FactsheetPayload | null> {
  return (await resolveAndBuild(id, visibility)).payload;
}

/**
 * 167.2.1-REVIEW WR-03 — one build, and WHY it produced no payload. A payload
 * carries no reason; no payload carries the resolve stage's reason.
 */
export type FactsheetBuildResult =
  | {
      payload: FactsheetPayload;
      reason: null;
      /**
       * SFH HIGH-1 (169.1 review round 1): present (and `true`) only when the
       * `cash_settlement` conventions read FAILED and the payload was built on
       * the config tier (D-30). The payload is real and renders, but it is not
       * stored by the public cache. Absent on a clean build, so a clean result
       * is unchanged.
       */
      conventionsDegraded?: true;
    }
  | {
      payload: null;
      reason: NotBuildableReason;
      /** 164.6.6.3.3 D-08: see `NotBuildableDetail.analyticsFailed`. Absent unless `true`. */
      analyticsFailed?: true;
    };

/**
 * 167.2.1-REVIEW WR-03 — `fetchAndBuildPayload` plus the reason its payload is
 * null, from the SAME resolve that decided it. For the owner lane of the v2
 * factsheet, whose S7 share note needs that reason: it used to build, discard
 * the reason, and run the whole resolve (the composite read included) a second
 * time through the probe, and the two runs could disagree. One resolve makes
 * the note and the payload the same answer by construction.
 *
 * `visibility` is REQUIRED for the reason `StrategyVisibility` gives. ⛔ The
 * same cache rule as `fetchAndBuildPayload`: never route it through the
 * id-keyed cached wrapper.
 */
export async function fetchAndBuildPayloadWithReason(
  id: string,
  visibility: StrategyVisibility,
): Promise<FactsheetBuildResult> {
  return resolveAndBuild(id, visibility);
}

/**
 * The one resolve-and-build both exported builders run. Phase 167.2.1 (D-04):
 * every null exit lives in the shared resolve stage; past it the build is
 * typed non-null (WR-04).
 */
async function resolveAndBuild(
  id: string,
  visibility: StrategyVisibility,
): Promise<FactsheetBuildResult> {
  const supabase = createAdminClient();
  const resolved = await resolveFactsheetInputs(supabase, id, visibility, "build");
  // D-08: the one detail key the owner lane needs rides out beside the reason.
  if (!resolved.ok) return { payload: null, reason: resolved.reason, ...(resolved.analyticsFailed ? { analyticsFailed: true as const } : {}) };
  const payload = await buildFromResolved(supabase, id, resolved);
  return resolved.conventionsDegraded
    ? { payload, reason: null, conventionsDegraded: true }
    : { payload, reason: null };
}

/** A resolve that succeeded: the inputs the build runs on. */
type ResolvedFactsheetInputs = Extract<
  Awaited<ReturnType<typeof resolveFactsheetInputs>>,
  { ok: true }
>;

/**
 * Phase 169.5's BTC read (`readFactsheetBenchmark`, its two stable log
 * messages) lives in `./benchmark-read` since Phase 169.4 plan 02 (D-77), a
 * module that does not load `server-only`, so the allocator dashboard in
 * `src/lib/queries.ts` can call the SAME read. Re-exported here so every
 * existing importer of this module keeps working unchanged.
 */
export {
  BENCHMARK_READ_FAILED_MESSAGE,
  BENCHMARK_UNAVAILABLE_MESSAGE,
  readFactsheetBenchmark,
} from "./benchmark-read";

/**
 * 167.2.1-REVIEW WR-04 — the build, past the resolve stage. Its declared
 * return type is `Promise<FactsheetPayload>`, never null: a `return null`
 * added here does not compile, and `resolved.dailyReturns` is a
 * `BuildableSeries`, for which `buildFactsheetPayload` is typed non-null. So
 * every null exit of `fetchAndBuildPayload` is a failed resolve BY
 * CONSTRUCTION, which is the invariant `probeFactsheetBuildable` rests on.
 */
async function buildFromResolved(
  supabase: ReturnType<typeof createAdminClient>,
  id: string,
  resolved: ResolvedFactsheetInputs,
): Promise<FactsheetPayload> {
  const { strategy, analytics, dqf, isComposite, dailyRaw, dailyReturns, singleKeyOpts, analyticsUpdating } = resolved;

  // Ingest source classifies daily_returns (CSV path) vs returns_series-only
  // (live API path). The empty-array-is-csv invariant (FINDING-1) + the
  // no-invented-data rationale (NEW-C20-01) live in deriveIngestSource — the
  // single source of truth (the discovery page reaches it through this build
  // since Phase 169.1 plan 01) and pinned by audit-c20's RED-TEAM-H1.
  const ingestSource: IngestSource = deriveIngestSource(dailyRaw);

  let buildOpts: BuildFactsheetOpts | undefined = resolved.compositeBuildOpts;
  // Phase 164.6.6.2 (D-08, D-09): the unit the worker recorded beside the series
  // it computed, parsed at this boundary. The ONE read of it: every surface takes
  // `payload.returnsUnit`. Single-key only, a composite never carries an MT5
  // member. The key is emitted by spread, so a USD payload stays byte-identical.
  const unit = parseReturnsUnit(dqf?.native_unit);
  // The MT5 weekend marker of the run whose figures are stored (`dqf` is that run's flags).
  const weekendMarket = parseWeekendMarket(dqf?.weekend_market);
  if (!isComposite) {
    // HARD-04 (#67) / Finding B: single-key strategies persist
    // `insufficient_window` at the analytics_runner CAGR site too, but buildOpts
    // was assigned ONLY on the composite arm, so `payload.dataQuality` stayed
    // undefined and the FactsheetView :876 caveat never rendered single-key
    // despite the server truth. Thread it through the ONE shared owner
    // (`singleKeyDataQuality`); the discovery detail page builds through this
    // same function since Phase 169.1 plan 01, so no surface can diverge on
    // the DQ opt (the composite "one path" lesson).
    //
    // The basis story (MTM / smoothed gates, scalars and series, and since
    // Phase 169 the persisted cash headline) was assembled by
    // `readSingleKeyBasisOpts` in the resolve stage (review round 1, WR-05),
    // where its series reads can answer `read_error`; see the comment there.
    buildOpts = {
      ...(buildOpts ?? {}),
      dataQuality: singleKeyDataQuality(dqf),
      ...singleKeyOpts,
      ...(weekendMarket ? { weekendMarket } : {}),
      ...(unit ? { returnsUnit: unit } : {}),
    };
  }

  // Phase 169.5 (SC3, D-09): BTC from the database, one bounded read per build,
  // AFTER buildOpts is assembled so the bound spans every comparator axis.
  buildOpts = {
    ...(buildOpts ?? {}),
    benchmarkPrices: await readFactsheetBenchmark(supabase, dailyReturns, buildOpts, id),
  };

  // Phase 194 (D-15, review CR-01): the stored observation count is a fact about the
  // RECORD, so it rides every build (native, composite and, below, the USD view), not
  // only a build that admitted the stored cash headline. Without it the total record's
  // count is null and a non-crypto record is judged on a calendar bound, not on D-15's
  // 60 observations, so the factsheet disagrees with every other reader.
  const a = analytics as Record<string, unknown> | null | undefined;
  const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const recordObservations = numOrNull(a?.record_observations);
  // 194.2 (D-02): a curve-derived single-key series starts its record at the stored curve's first
  // point, the date every list, percentile and SQL reader takes. Not the composite arm: its series
  // is `csv_daily_returns`, which is never inverted from a curve.
  const recordSeriesStart = isComposite ? null : curveRecordStart(dailyRaw, analytics?.returns_series);
  buildOpts = { ...buildOpts, recordObservations, ...(recordSeriesStart ? { recordSeriesStart } : {}) };

  // Phase 194 (D-01): the stored figures ride beside the stored cash headline,
  // on both arms, and only when that headline was admitted (no stored headline means
  // no stored figure overlaid). The aliases are scalars of `metrics_json`, never the
  // whole object: this payload reaches anonymous viewers (T-194-20).
  if (buildOpts.metricsByBasis?.cash_settlement) {
    buildOpts = {
      ...buildOpts,
      storedFigureDefs: {
        figureDefsVersion: numOrNull(a?.figure_defs_version),
        sixMonth: numOrNull(a?.six_month_return),
        threeMonth: numOrNull(a?.three_month),
        var95: numOrNull(a?.var_1d_95),
        cvar95: numOrNull(a?.cvar),
      },
    };
  }

  // Phase 236 plan 11 (CONTEXT Q1): the span the STORED CAGR covers, two ISO days the engine wrote
  // beside it. They describe the stored headline, so they ride only when that headline was
  // admitted (the same condition as the stored figures above); otherwise the CAGR shown is
  // compute()'s and no stored span describes it. A row stored before the keys existed, or a value
  // that is not a day, states no span (both null, never one of the two).
  const isoDayOrNull = (v: unknown): string | null =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  const storedCagrStart = buildOpts.metricsByBasis?.cash_settlement ? isoDayOrNull(a?.cagr_start) : null;
  const storedCagrEnd = buildOpts.metricsByBasis?.cash_settlement ? isoDayOrNull(a?.cagr_end) : null;
  const cagrSpan =
    storedCagrStart !== null && storedCagrEnd !== null
      ? { cagrStart: storedCagrStart, cagrEnd: storedCagrEnd }
      : { cagrStart: null, cagrEnd: null };

  // FINDING-5 (b06-silentfailure): Never fall back to "now" for a missing
  // computed_at — that would make FreshnessChip show a green "fresh" badge
  // for a strategy with no real analytics data. Use the epoch sentinel so
  // the chip renders "old" / staleness signal instead of a false freshness.
  if (!analytics?.computed_at) {
    console.warn(
      "[factsheet] fetchAndBuildPayload — analytics.computed_at missing, freshness chip will show epoch",
      { id },
    );
  }
  const computedAt = analytics?.computed_at ?? NEVER_COMPUTED_STAMP;
  // Phase 167.1.2.2.2 (TRADESYNC, D-06/D-07/D-02). Unlike `computedAt` there is
  // NO sentinel to invent: a missing stamp is `null`, which the TradeFetchLine
  // reads as "never fetched" (api-key venue) or "no claim" (everything else).
  // F3: the venue is the strategy's API-KEY exchange (T-167.1.2.2.2-32: the
  // embed selects `exchange` only), never `supported_exchanges`, which a CSV
  // strategy may declare without ever being trade-fetched. The embed is a
  // many-to-one object; a client that returns an array is read the same way.
  const apiKey = Array.isArray(strategy.api_keys) ? strategy.api_keys[0] : strategy.api_keys;
  const tradeFetchVenue =
    typeof apiKey?.exchange === "string" && apiKey.exchange.length > 0
      ? apiKey.exchange.toLowerCase()
      : null;
  const tradesFetchedAt = analytics?.trades_fetched_at ?? null;
  // Phase 210 PUBLICTRUTH D-16/D-17: a malformed gap record is not "no gaps". Report it once
  // per cache miss with only the short reason (never the raw provenance) and flag the
  // payload so the header says the record is unavailable instead of reading as gap-free.
  const { gaps: unrecoveredGaps, malformed: unrecoveredMalformed } = readUnrecoveredGaps(
    analytics?.series_provenance,
  );
  if (unrecoveredMalformed !== null) {
    captureToSentry(new Error("factsheet: series_provenance.unrecovered_gaps is malformed"), {
      tags: { stage: "factsheet-unrecovered-gaps", reason: "unrecovered_gaps_malformed", strategy_id: id },
      extra: { detail: unrecoveredMalformed },
    });
  }
  // F5 / IN-01: a malformed record is not an absent one. The RPC already took
  // the rebuilt days out of `unrecovered_gaps`, so naming nothing would present
  // them as live: report it (this runs once per cache miss, not per request) and
  // flag the payload so the header says the record is unavailable.
  const { ranges: reconstructedRanges, malformed: reconstructedMalformed } = readReconstructedRanges(
    analytics?.series_provenance,
  );
  if (reconstructedMalformed !== null) {
    captureToSentry(new Error("factsheet: series_provenance.reconstructed_ranges is malformed"), {
      tags: { stage: "factsheet-reconstructed-ranges", reason: "reconstructed_ranges_malformed", strategy_id: id },
      extra: { detail: reconstructedMalformed },
    });
  }
  // Factsheet is a "full identity" context per the strategy-display.ts
  // contract: prefer the real name, fall back to codename, then to the
  // synthetic Strategy#id. Without this, exploratory strategies with a
  // real name (e.g. "Phoenix Protocol") get redacted to a hex prefix on
  // the factsheet even though the discovery list shows the real name.
  //
  // Visibility fact (Phase 201 D-09, D-17). The builder is lane-agnostic by
  // design (header docblock, SL-1), so it takes no lane parameter and passes
  // `{ visible: true }`: every caller's predicate already admitted the row, the
  // public lane through `withPublishedOnly`, the owner lane through
  // `withPublishedOrOwner`, the token lane through `withTokenBearer`. The token
  // lane can serve an unpublished strategy, and D-17 keeps what that lane
  // printed before, so the name still leads there; only a blank name now falls
  // through to the codename, which names nothing the lane did not name.
  const factsheetName = displayStrategyName(strategy, { visible: true });
  const strategyArg = {
    id: strategy.id,
    name: factsheetName,
    types: strategy.strategy_types ?? [],
    markets: strategy.markets ?? [],
    computedAt,
    analyticsUpdating,
    tradesFetchedAt,
    tradeFetchVenue,
    unrecoveredGaps,
    unrecoveredGapsUnavailable: unrecoveredMalformed !== null,
    reconstructedRanges,
    reconstructedRangesUnavailable: reconstructedMalformed !== null,
    trustTier: null,
    // Composites route down the csv arm EXPLICITLY (suppresses the three
    // synthesized panels via the existing discriminated union — no new
    // logic). Single-key keeps the raw-column-derived classification.
    ingestSource: isComposite ? ("csv" as const) : ingestSource,
    description: strategy.description ?? null,
    subtypes: strategy.subtypes ?? [],
    supportedExchanges: strategy.supported_exchanges ?? [],
    // Phase 170.2 (SC-4, D-09): the stored provenance marker. The masthead
    // venue label keys on THIS (`strategies.source = 'csv'`), never on
    // `ingestSource`, which is derived from `daily_returns` and so reads "api"
    // for every PROD strategy.
    source: strategy.source ?? null,
    leverageRange: strategy.leverage_range ?? null,
    aum: strategy.aum ?? null,
    maxCapacity: strategy.max_capacity ?? null,
    avgDailyTurnover: strategy.avg_daily_turnover ?? null,
    startDate: strategy.start_date ?? null,
    benchmark: strategy.benchmark ?? null,
    assetClass: strategy.asset_class ?? null,
  };
  const built = { ...buildFactsheetPayload(strategyArg, dailyReturns, { ...buildOpts, reportUnreadable: true }), ...cagrSpan };
  // Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08 / D-12 / L2: the day recorded equity
  // begins, read from the PUBLISHED analytics flag and parsed once by the one
  // reader. By spread, only when present, so a strategy with no marks (and a
  // payload cached before this field) stays byte-identical. The owner-only marks
  // table is never read here: a factsheet shows what the compute published.
  // Every later return below derives from this object, so the single-key, the
  // composite and the native-unit USD arms all carry it.
  const marksSince = parseMarksStart(dqf?.[MARKS_SINCE_FLAG]);
  // The day marks stopped updating (SFH-2 N1): the same parser, the same spread.
  const marksTrailingSince = parseMarksStart(dqf?.[MARKS_TRAILING_SINCE_FLAG]);
  // Phase 262 OKXREACHGUARD (SC-4): the days the marks left with no return row of their own, from
  // the published flag through the one parser. A malformed flag sets `markGapDaysUnavailable`
  // instead of a partial list or silence. Same spread, so an absent flag keeps `nativeBase`
  // identical to `built`, and the single-key, composite and native arms all carry it.
  const markGapFields = markGapPayloadFields(dqf?.mark_gap_days);
  const hasMarkGapFields = Object.keys(markGapFields).length > 0;
  const nativeBase =
    marksSince || marksTrailingSince || hasMarkGapFields
      ? {
          ...built,
          ...(marksSince ? { marksSince } : {}),
          ...(marksTrailingSince ? { marksTrailingSince } : {}),
          ...markGapFields,
        }
      : built;
  // Phase 256 OKXUNITSWITCH (SC-3): the unit switch the derive recorded, parsed at this boundary
  // by the one parser, and its two native segments read against it. Single-key only (a
  // composite is USD members, never a switched key). By spread, only when present, so a USD
  // payload and a malformed flag stay byte-identical. It never sets `returnsUnit`: a switched
  // strategy's headline is whole-record USD, so it has no unit chip, toggle or USD view.
  const unitSwitch = isComposite ? null : parseUnitSwitch(dqf?.unit_switch);
  const unitSegments = unitSwitch ? parseUnitSegments(a?.unit_segments, unitSwitch) : null;
  const nativeUnitSwitched = unitSwitch
    ? { ...nativeBase, unitSwitch, ...(unitSegments ? { unitSegments } : {}) }
    : nativeBase;
  // Phase 283 (UPKP-02, T-283-03): the stored trade metrics, parsed ONCE at this boundary through
  // the allowlist parser (per-trade P&L and per-bucket notional never cross it). By spread, only
  // when the row stores any, so a payload without trade metrics stays byte-identical. The same
  // object rides the USD view's payload below: the Units toggle swaps which payload the panels
  // read, and the stored counts and ratios are fill-level facts that do not move with the unit.
  // A unit-switched record never carries `native_unit`, but its post-switch P&L may be in the
  // switch's coin, an unverified unit, so the parser is told so and nulls expectancy (V-1).
  const tradeStats = parseTradeStats(a?.trade_metrics, dqf, unit ?? unitSwitch?.toUnit ?? null);
  const nativeWithTrades = tradeStats ? { ...nativeUnitSwitched, tradeStats } : nativeUnitSwitched;
  // Phase 283 (UPKP-02, decision C6): the exposure and turnover series, read here (a build, never
  // the probe) for a single-key API-sourced strategy only. A CSV record's and a composite's fills
  // are NULL by construction, so nothing is read and the client states the CSV or not-stored cause.
  // The same object rides the USD view's payload, like `tradeStats` above.
  const panelSeries =
    !isComposite && ingestSource === "api" ? await resolvePanelSeries(supabase, id) : null;
  const nativePayload = panelSeries ? { ...nativeWithTrades, panelSeries } : nativeWithTrades;

  // Phase 164.6.6.2.1 (D-01, D-03, D-15) — a native strategy ships its USD view
  // beside the native payload. By spread, so a USD payload (and a composite) has
  // neither key and stays byte-identical.
  if (unit === null || isComposite) return nativePayload;
  const usd = await buildUsdView({
    supabase,
    id,
    unit,
    // The dollar view of a BTC account moves with BTC every day, weekends included, whatever
    // the account trades. No marker keeps today's figure.
    weekendMarket: weekendMarket ? "open" : null,
    analytics,
    dqf,
    strategyArg,
    recordObservations,
    recordSeriesStart,
    nativeUnreadable: nativePayload.figureRecord?.unreadable === true,
    tradeStats,
    panelSeries,
  });
  return { ...nativePayload, ...usd };
}

/**
 * Phase 283 (UPKP-02, decision C6) - the stored exposure and turnover series of one API-sourced
 * single-key strategy, as the payload's {@link PanelSeries}. A kind whose read FAILED is a
 * `read_failed` block, never an absence (the reader must not be told "no series is stored" about
 * a blip), and the build does not throw: a blip must not blank a factsheet. The public cache
 * refuses a payload carrying such a block (`v2/page.tsx`).
 */
async function resolvePanelSeries(
  supabase: ReturnType<typeof createAdminClient>,
  id: string,
): Promise<PanelSeries> {
  const read = await readPanelSeries(supabase, id);
  // One Sentry event per failed kind, here and nowhere else: this runs for a build only (the probe
  // never reaches `buildFromResolved`). `captureToSentry` scrubs `extra` string values.
  for (const [kind, kindRead] of [
    [EXPOSURE_SERIES_KIND, read.exposure],
    [TURNOVER_SERIES_KIND, read.turnover],
  ] as const) {
    if (kindRead.ok) continue;
    captureToSentry(new Error(`factsheet build: ${kind} read failed (${kindRead.code})`), {
      tags: {
        stage: "factsheet-build",
        reason: "panel_series_read_error",
        code: kindRead.code,
        strategy_id: id,
        read: kind,
      },
      extra: { errorMessage: kindRead.message },
    });
  }
  const built = buildPanelSeries(
    read.exposure.ok ? read.exposure.payload : null,
    read.turnover.ok ? read.turnover.payload : null,
  );
  return {
    ...built,
    exposure: read.exposure.ok ? built.exposure : { state: "read_failed" },
    turnover: read.turnover.ok ? built.turnover : { state: "read_failed" },
  };
}

type UsdViewOutcome =
  | { usdView: FactsheetUsdView }
  | { usdViewUnavailable: "price_read_failed" | "no_priced_day" };

/**
 * Phase 164.6.6.2.1 (D-01, D-02, D-03, D-15) — the USD view of a native-unit
 * strategy, built server-side from the NATIVE truth: the stored native series
 * converted at the stored daily BTC close (`convertNativeReturnsToUsd`, the
 * production idiom of `/api/strategies/[id]/returns`), then a SECOND
 * `buildFactsheetPayload` over that USD series.
 *
 * ⛔ The USD build is given NEITHER `singleKeyOpts` NOR `metricsByBasis`
 * (RESEARCH Pitfall 3): the persisted headline scalars are BTC figures, and
 * overlaying them would print a BTC CAGR under a USD label. Every USD figure is
 * recomputed from the USD series. `returnsUnit: "USD"` makes the labels read
 * "... in USD" and pins `activeComparator` to "none"; `convertedFrom` makes every
 * benchmark-vs-BTC panel withhold with the converted-from reason (D-15).
 *
 * D-02: a failed price read, or a read that leaves no priced day, is a NAMED
 * reason and never a USD payload built from nothing. The read goes through
 * `readBenchmarkPrices` (not `readBtcCloses`) because that one answers null for
 * both a failed read and an empty table.
 */
async function buildUsdView(args: {
  supabase: ReturnType<typeof createAdminClient>;
  id: string;
  unit: string;
  weekendMarket: WeekendMarket | null;
  analytics: ResolvedFactsheetInputs["analytics"];
  dqf: ResolvedFactsheetInputs["dqf"];
  strategyArg: Parameters<typeof buildFactsheetPayload>[0];
  /** CR-01: the stored count describes the record, not its unit, so the USD build gates on it too. */
  recordObservations: number | null;
  /** 194.2 (D-02): the record's first date is likewise a fact about the record, not its unit. */
  recordSeriesStart: string | null;
  /** 205 D-01: the native build's record verdict; the record is not its unit, so the USD view inherits it. */
  nativeUnreadable: boolean;
  /** 283 (UPKP-02): the parsed trade statistics, spread onto the USD payload like the mark-gap fields. */
  tradeStats: TradeStats | null;
  /** 283 (UPKP-02): the panel series, spread onto the USD payload beside the trade statistics. */
  panelSeries: PanelSeries | null;
}): Promise<UsdViewOutcome> {
  const { supabase, id, unit, weekendMarket, analytics, dqf, strategyArg, recordObservations, recordSeriesStart, nativeUnreadable, tradeStats, panelSeries } = args;
  const read = await readBenchmarkPrices(supabase, "BTC");
  if (!read.ok) {
    const err = read.error as { code?: unknown; message?: unknown } | null;
    console.error(USD_VIEW_READ_FAILED_MESSAGE, {
      id,
      code: typeof err?.code === "string" ? err.code : "none",
      message: typeof err?.message === "string" ? err.message : String(read.error),
    });
    // 237 review round 1 SFH-M2: nothing caches this failure, so a sustained BTC price
    // outage hits every view; the console line alone never reaches Sentry.
    captureToSentry(new Error("factsheet usd view: BTC price read failed"), {
      tags: { stage: "usd-view-price-read", strategy_id: id },
      extra: {
        code: typeof err?.code === "string" ? err.code : "none",
        message: typeof err?.message === "string" ? err.message : String(read.error),
      },
    });
    return { usdViewUnavailable: "price_read_failed" };
  }
  if (read.prices.length === 0) {
    console.warn(USD_VIEW_UNPRICED_MESSAGE, { id, reason: "no_closes_stored", dropped: read.dropped.length });
    return { usdViewUnavailable: "no_priced_day" };
  }
  // WR-02: the conversion reads the series with its absent days kept as NaN
  // placeholders, so the day after a gap is priced over its own single interval.
  const nativeSeries = resolveDailyReturnSeries(
    analytics?.daily_returns,
    analytics?.returns_series,
    curveMethodFromFlags(dqf),
    true,
  );
  const usdSeries = convertNativeReturnsToUsd(nativeSeries, unit, {
    prices: read.prices,
    dropped: read.dropped,
  });
  if (usdSeries.length === 0) {
    console.warn(USD_VIEW_UNPRICED_MESSAGE, { id, reason: "no_covered_day", closes: read.prices.length });
    return { usdViewUnavailable: "no_priced_day" };
  }
  // A short series is the same data-fact as above: it cannot make a factsheet.
  if (!hasBuildableSeries(usdSeries)) {
    console.warn(USD_VIEW_UNPRICED_MESSAGE, { id, reason: "too_few_priced_days", priced: usdSeries.length });
    return { usdViewUnavailable: "no_priced_day" };
  }

  // D-06, D-22: the holes the conversion left, counted and located from the SAME
  // dates and closes it read. The seam list rides into the USD build; the rest
  // rides on `usdView` for the disclosure and the unpriced note.
  const facts = buildUsdViewFacts(
    nativeSeries.map((p) => p.date),
    usdSeries.map((p) => p.date),
    new Set(read.prices.map((p) => p.date)),
  );
  const usdOpts: BuildFactsheetOpts = {
    dataQuality: singleKeyDataQuality(dqf),
    returnsUnit: "USD",
    ...(weekendMarket ? { weekendMarket } : {}),
    recordObservations,
    ...(recordSeriesStart ? { recordSeriesStart } : {}),
    // 205 D-01: the conversion drops a native date; the record's verdict is the native build's, not a re-scan.
    ...(nativeUnreadable ? { inheritedUnreadable: true } : {}),
    ...(facts.missingSegments.length > 0 ? { missingSegments: facts.missingSegments } : {}),
  };
  usdOpts.benchmarkPrices = await readFactsheetBenchmark(supabase, usdSeries, usdOpts, id);
  const built = buildFactsheetPayload(strategyArg, usdSeries, { ...usdOpts, reportUnreadable: true });
  // Phase 262 OKXREACHGUARD (SC-4): the gap days are days of the RECORD, not of a unit, so the
  // note must survive the view toggle. The USD view is built apart from `nativeBase`, which does
  // not carry its extras, so the same parsed fields are spread here.
  const payload: FactsheetPayload = {
    ...built,
    ...markGapPayloadFields(dqf?.mark_gap_days),
    ...(tradeStats ? { tradeStats } : {}),
    ...(panelSeries ? { panelSeries } : {}),
    convertedFrom: unit,
  };
  return {
    usdView: {
      payload,
      convertedFrom: unit,
      usdStart: facts.usdStart,
      usdEnd: facts.usdEnd,
      leadingHole: facts.leadingHole,
      unpricedDays: facts.unpricedDays,
      removedReturns: facts.removedReturns,
    },
  };
}

/** The one stable message of a failed closes read behind the USD view. */
const USD_VIEW_READ_FAILED_MESSAGE =
  "[factsheet] BTC closes read failed; USD view unavailable";
/** The one stable message of a USD view that no stored close could price. */
const USD_VIEW_UNPRICED_MESSAGE =
  "[factsheet] USD view unavailable: no stored BTC close prices any of the series' days";

/**
 * 167.2.1-REVIEW-SFH-R2 N-3 — how long one buildability probe may take before
 * it answers "could not check". Chosen from repo evidence:
 * - The probe is one admin read of the strategy row, plus a csv read for a
 *   composite. On real rows, the live-DB lane measured it at 14 to 20 ms
 *   (`167.2.1-01-SUMMARY.md`, PROBE-SINGLE / -COMPOSITE / -CONTROL). 5 s
 *   leaves more than two orders of magnitude for a cold pool or a large
 *   composite, so it fires only on a real stall.
 * - The repo's other status probe with a deadline uses the same bound, for
 *   the same reason: `MOUNT_PROBE_TIMEOUT_MS` in the wizard's
 *   `SyncPreviewStep` ("a healthy read answers well inside a second; 5 s
 *   leaves room for a cold route"). The
 *   render-path side fetch in `scenario-share/[token]/page.tsx`
 *   (`BENCHMARK_FETCH_TIMEOUT_MS`) is tighter at 2.5 s, but it guards an
 *   optional overlay, not the row's own answer.
 * - /strategies runs the probes `PROBE_CONCURRENCY` at a time, so the stall
 *   one page load can suffer is bounded by ceil(computed rows / 4) x 5 s,
 *   not by the platform's function timeout, which would kill the request
 *   before the page's one Sentry event is sent.
 */
export const FACTSHEET_PROBE_DEADLINE_MS = 5_000;

/**
 * 167.2.1-REVIEW-SFH-R2 N-3 — a probe that did not answer within its
 * deadline. Named, so a caller counts it as its own outcome and never mistakes
 * it for a code defect.
 */
export class FactsheetProbeTimeoutError extends Error {
  readonly deadlineMs: number;
  constructor(deadlineMs: number) {
    super(`factsheet probe: no answer within ${deadlineMs} ms`);
    this.name = "FactsheetProbeTimeoutError";
    this.deadlineMs = deadlineMs;
  }
}

/**
 * Phase 167.2.1 (D-04, D-09) — can this strategy's factsheet build, answered by
 * the builder's own code without building it. It creates the same service-role
 * client and runs the SAME resolve stage `fetchAndBuildPayload` runs, and
 * nothing else: no build, no compute. Since review round 1 (WR-05) the resolve
 * stage holds the gated MTM and smoothed series reads of a single-key row, as
 * it already held a composite's, so the probe reads them too for a row that
 * carries a by-basis object, and answers a failed one `read_error` exactly as
 * the build does. A row with no by-basis object reads no series.
 *
 * INVARIANT: every null exit of `fetchAndBuildPayload` lives in that shared
 * resolve stage, so `probe.buildable === (fetchAndBuildPayload(id, v) !== null)`
 * for the same id, predicate and rows. DOMAIN: this holds for a builder that
 * does not throw. A throw in the build is not a null exit, and the probe
 * cannot see it; the page's own error handling owns that case. A FAILED series
 * read is no longer such a throw: it is `read_error` on both sides.
 * So "buildable" means "no null exit", not "renders" (167.2.1-REVIEW IN-03): a
 * share note chosen from this answer is silent about a builder throw at the
 * recipient's request, which is outside the note's domain.
 * WHAT HOLDS IT (167.2.1-REVIEW WR-04, corrected). The invariant is
 * structural, not sampled: `buildFromResolved` and `buildFromBuildableSeries`
 * declare a non-null return, and the resolved series is a `BuildableSeries`,
 * so a `return null` added past the resolve stage FAILS TO COMPILE.
 * `fetch-and-build-payload.test.ts` pins those declarations and the two gates
 * of `buildFactsheetPayload` by source scan (a widened return type or a third
 * gate is RED there), and samples the behaviour with the parity table. A
 * rebase that needs a new null exit moves it INTO the resolve stage, never
 * special-cases the probe (the D-09 post-rebase rule).
 *
 * `visibility` is REQUIRED for the reason `StrategyVisibility` gives: on the
 * service role the predicate is the only row gate. The probe does not catch a
 * throw; the caller maps a throw to "unreadable" (D-05). A probe past its
 * deadline rejects with `FactsheetProbeTimeoutError` (SFH-R2 N-3). The
 * deadline aborts the strategies read. It cannot abort a composite's
 * `csv_daily_returns` read, which `readCompositeFactsheet` issues without a
 * signal, nor a gated MTM or smoothed series read, so those may finish in the
 * background after the probe has answered.
 *
 * ⛔ Never route this probe through the cached wrapper
 * `buildFactsheetPayloadCached` (D-11): its key carries no viewer, so it would
 * serve one viewer's answer to every later reader of that id.
 */
export async function probeFactsheetBuildable(
  id: string,
  visibility: StrategyVisibility,
  deadlineMs: number = FACTSHEET_PROBE_DEADLINE_MS,
): Promise<FactsheetBuildability> {
  // 167.2.1-REVIEW-SFH-R2 N-3: the probe answers within `deadlineMs` or
  // rejects with a `FactsheetProbeTimeoutError`, and the deadline aborts the
  // admin strategies read so the abandoned request stops.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new FactsheetProbeTimeoutError(deadlineMs));
    }, deadlineMs);
  });
  const answer = (async (): Promise<FactsheetBuildability> => {
    const supabase = createAdminClient();
    const resolved = await resolveFactsheetInputs(supabase, id, visibility, "probe", controller.signal);
    if (!resolved.ok) {
      // WR-01: the reason and its detail, never captured here (see ResolveCaller).
      const { ok: _ok, ...refusal } = resolved;
      return { buildable: false, ...refusal };
    }
    return { buildable: true };
  })();
  try {
    // `Promise.race` subscribes to both, so the loser's rejection is handled.
    return await Promise.race([answer, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
