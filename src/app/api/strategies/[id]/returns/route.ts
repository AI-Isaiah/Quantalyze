/**
 * Phase 29 / Plan 29-01 / UNIFY-04 — GET /api/strategies/[id]/returns
 *
 * The scoped lazy-returns route. Supplies ONE published strategy's
 * `daily_returns` series under the RLS-scoped server client. This is the
 * data-supply backbone that lets a catalog-added strategy actually move the
 * composer's projection.
 *
 * Why this exists (29-RESEARCH reason #2):
 *   `MyAllocationDashboardPayload.strategies` is BOOK-ONLY (the allocator's
 *   `portfolio_strategies` join). A strategy added from the Browse drawer — be
 *   it a verified or an example-universe row — is not already in the book, so
 *   `addedStrategyReturnsLookup` has no series for it and it contributes `[]`
 *   (warm-up-gated out). A single scoped lazy fetch closes that gap for BOTH
 *   catalog halves (the H-0133 / example-add data gap).
 *
 * Why lazy + scoped, not SSR-lifted (29-RESEARCH "SSR-LIFT vs LAZY-FETCH"):
 *   The example universe is ~588 KB raw / ~87 KB gzip across 15 rows; SSR-
 *   lifting that onto every composer load for data most allocators never touch
 *   contradicts the drawer's own lazy-on-open contract. Lazy costs ~7 KB gzip
 *   for the ONE strategy actually added. One id per call — NEVER an unbounded
 *   pull (the exit-gate scope guard).
 *
 * Why the RLS-scoped client, never the service-role / admin bypass (LOCKED
 * exit gate, T-29-01/04):
 *   The `analytics_read` RLS policy already permits any caller to read
 *   `strategy_analytics` for a `status='published'` strategy (verified live:
 *   anon read 200). So `createClient()` reads the series without bypassing RLS.
 *   The legacy /scenarios Strategy-Sandbox page (retired in Phase 32) read this
 *   series via an RLS-bypassing service-role client — the anti-pattern this
 *   route explicitly refuses to carry over. The service-role helper is
 *   intentionally NOT imported here (grep-asserted by the route test + the plan
 *   acceptance criteria).
 *
 * AGENTS.md / Next.js 16 async dynamic params: the `[id]` route param is a
 * Promise on the route context — `ctx.params` MUST be awaited (verified
 * against node_modules/next/dist/docs/.../route.md:80-103). The
 * `withAllocatorAuth` wrapper does NOT forward the route context (it calls the
 * handler with `(req, user)` only — withAllocatorAuth.ts:54-61), so this
 * handler awaits `ctx.params` itself, validates the uuid, then delegates to a
 * `withAllocatorAuth`-wrapped inner handler invoked with `req` while closing
 * over the validated id. Mirrors saved/[id]/route.ts:142-147 (B15 ordering:
 * validate the structurally-bad input FIRST so a 400 never burns a token).
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { withPublishedOrOwner } from "@/lib/visibility";
import { withAllocatorAuth, type AllocatorUser } from "@/lib/api/withAllocatorAuth";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import { captureToSentry } from "@/lib/sentry-capture";
import {
  strategyReturnsLimiter,
  checkLimit,
  isRateLimitMisconfigured,
} from "@/lib/ratelimit";
import { isUuid } from "@/lib/utils";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import {
  curveMethodFromFlags,
  resolveDailyReturnSeries,
} from "@/lib/factsheet/resolve-series";
import { readBtcCloses } from "@/lib/factsheet/benchmark-source";
import {
  convertNativeReturnsToUsd,
  isNativeLegUnpriced,
} from "@/lib/factsheet/native-to-usd";
import { parseReturnsUnit } from "@/lib/factsheet/returns-unit";
import { parseUnitSwitch } from "@/lib/factsheet/unit-segments";
import { readTinyBaseDays } from "@/lib/tiny-base-flag";
import { parseWeekendMarket, type WeekendMarket } from "@/lib/weekend-market";
import { deriveEmptySeriesState, isComputedAnalytics, type SeriesState } from "@/lib/closed-sets";
import { analyticsHold } from "@/lib/analytics-hold";
import { effectiveDataQualityFlags, hasUnboundDerivePrestamp } from "@/lib/stored-analytics-result";
import { readPublicVerificationSignals, shouldCaptureDerivedRowRejection } from "@/lib/queries";
import { RECORD_SCALAR_ALIASES, recordFromScalars } from "@/lib/figure-record-scalars";

// AGENTS.md: default to the Node.js runtime explicitly. The route touches the
// supabase server client; Edge runtime would skip the Node-only paths the
// cookie store relies on.
export const runtime = "nodejs";

type RouteCtx = { params: Promise<{ id: string }> };

/**
 * Wire contract for GET /api/strategies/[id]/returns. Exporting + annotating
 * the response means `daily_returns` cannot be renamed or dropped without a
 * compile error, and the composer's lazy-returns consumer can import this
 * rather than re-declaring the shape inline.
 */
export interface ReturnsResponse {
  daily_returns: DailyPoint[];
  /**
   * #597 part 2 (BLEND-01) — the strategy's asset class ('crypto' |
   * 'traditional', null when unset). Carried so a drawer-added, NON-book
   * strategy (whose asset_class is absent from the book-only SSR payload) can
   * still feed the composer's blend basis (`blendPeriodsPerYear`, √365 if any
   * leg is crypto else √252). This is PUBLIC classification data — it is already
   * rendered on public factsheets since #597 — and it is sourced from the SAME
   * published-only probe below, so widening the response leaks nothing the 404
   * existence-oracle didn't already gate (T-84-05a: accept).
   */
  asset_class: string | null;
  /**
   * Phase 111 / CONSTIT-02 (BLEND-01 widening pattern) — the drawer-added
   * strategy's provenance trust tier, picked from the most-recent
   * `strategy_verifications` row on the SAME published-gated probe (D-04:
   * trust_tier lives ONLY on strategy_verifications). `null` when the strategy
   * has no verification rows OR on a stale build predating this field (the
   * composer tolerates absence → null provenance, never a throw). PUBLIC
   * metadata already rendered on factsheets / watchlist — no new disclosure
   * surface beyond what the 404 existence-oracle already gates (T-111-03).
   */
  trust_tier: string | null;
  /**
   * Phase 111 / CONSTIT-02 — server-coerced composite discriminator, strict
   * `data_quality_flags.composite === true` (T-111-04). Drives the `composite`
   * provenance badge for drawer-added constituents. The RAW data_quality_flags
   * blob is NEVER forwarded — only this boolean projection (T-111-03).
   */
  is_composite: boolean;
  /**
   * Phase 147 / SCEN-01 (UI-SPEC §3) — what an EMPTY `daily_returns` MEANS.
   * `daily_returns.length === 0` cannot distinguish "the analytics job is still
   * running" from "this strategy genuinely has no series", so deriving the
   * distinction client-side from array length would guarantee one of the two
   * readings is a lie. The server owns it: a resolved non-empty series is
   * `available`; an empty one is discriminated by `deriveEmptySeriesState`
   * against `strategy_analytics.computation_status` — age-bounded at 16h when
   * there is no analytics row at all, so a never-enqueued strategy cannot spin
   * "Syncing" forever. Additive: the happy-path shape is otherwise
   * byte-identical, so a composer build that ignores this field is unaffected.
   *
   * Disclosure (T-147-04): emitted only AFTER the withPublishedOrOwner probe
   * has already 404'd a non-existent / unpublished / cross-tenant id, so it
   * reveals nothing the existing 404 existence-oracle did not already gate —
   * the same argument as asset_class and trust_tier above.
   */
  series_state: SeriesState;
  /**
   * Phase 162 / HONEST-05 — the strategy's headline CAGR, co-served from the
   * SAME analytics row the series comes from, so a drawer-added leg renders the
   * metric pair a BOOK row already shows (the book path gets it from the
   * allocator join; a non-book leg had no source at all and rendered a
   * permanent em-dash).
   *
   * `null` unless `analyticsHold(row).admitted` holds for this row (a terminal success, or a held
   * re-run per Phase 237 FACT-02) — the SAME predicate that withholds the series. STALE-01 closed nine surfaces that
   * served a dead run's scalars as if they were current; widening this route
   * without carrying the gate through would re-open that class through a fresh
   * door. Also `null` on a stale build predating the widened select, and on a
   * row whose column is genuinely unset. NEVER 0 — a missing metric is an
   * em-dash at every consumer, never a number.
   */
  cagr: number | null;
  /**
   * Phase 162 / HONEST-05 — the strategy's headline Sharpe ratio. Same source,
   * same `isRankableAnalyticsRow` gate, same never-zero rule as `cagr` above.
   */
  sharpe: number | null;
  /**
   * 194.1 plan 09 (B8, D-15, 2026-11-08) — the covered span of THIS strategy's total record in
   * days, the first of the three record scalars the composer's detail row judges `cagr` and
   * `sharpe` on. Same name and meaning as `figure_span_days` on `getMyAllocationDashboard`'s book
   * payload. `null` when the run is not rankable (the SAME `isRankableAnalyticsRow` decision that
   * withholds `cagr` / `sharpe`), and on a stale build.
   */
  figure_span_days: number | null;
  /**
   * 194.1 plan 09 (B8, D-15) — the stored observation count behind the record (the non-crypto
   * 60-trading-day bar). `null` when absent or the run is not rankable. Same name and meaning as
   * the book payload's `figure_observations`.
   */
  figure_observations: number | null;
  /**
   * 194.1 plan 09 (B8, D-15) — whether the record annualises on a 365-day calendar (crypto). `false`
   * when the run is not rankable. Same name and meaning as the book payload's `figure_crypto`.
   */
  figure_crypto: boolean;
  /**
   * 194.1 round 2 (R2 WR-01, D-15/D-17) — `true` only when the run is rankable AND the record's
   * `series_start` / `series_end` / `headline_since` is present but not a date. The composer reads
   * it as an `unreadable` record, so `cagr` and `sharpe` (served as stored) are WITHHELD with the
   * unreadable-dates reason instead of being nulled here, which the panel would misread as "no
   * computed metrics". `false` on a readable record, a non-rankable run and a stale build (absent
   * reads as unknown).
   */
  figure_unreadable: boolean;
  /**
   * Phase 252 plan 03 (CONTEXT Wave 1) — always present. `"options_cash_wallet"` only when the run is
   * rankable AND the figure record carries the options-book marker: the strategy's stored figures are
   * measured on the cash wallet, which leaves out the market value of open option positions. The
   * values (`cagr`, `sharpe`, the series) still reach the consumer and its gate withholds them, the
   * way `figure_unreadable` works; the route never nulls them. The reason is read from the EFFECTIVE
   * flags generation (`effectiveFlags`), so a held re-run is judged on the flags of the numbers it
   * shows. A closed literal or null: the raw flags blob is never forwarded. `null` otherwise.
   */
  figure_withheld_by: "options_cash_wallet" | null;
  /**
   * Phase 164.6.6.2 (D-18, D-22, D-23) — the unit this strategy's OWN
   * `daily_returns` are recorded in: `"BTC"` for a BTC-native account, `null` for
   * USD. Strictly coerced through `parseReturnsUnit` (anything that is not a
   * well-formed unit code, a lowercase `"btc"` or a non-string included, reads as
   * `null`), so a malformed jsonb value can never become label or conversion
   * input. The RAW `data_quality_flags` blob is still never forwarded. This is
   * public classification already shown on the factsheet, and it is emitted only
   * after the published-or-owner probe above, so it adds no disclosure beyond what
   * the 404 existence-oracle already gates.
   */
  returns_unit: string | null;
  /**
   * Phase 256 plan 08 (D-05, UI-SPEC "Surface rules") - present ONLY for a strategy that moved from
   * USD into a coin: the three closed fields of `data_quality_flags.unit_switch`, strictly parsed
   * (`parseUnitSwitch`), so a client composes the switch sentence from the same days the derive
   * stored. `returns_unit` stays `null` for such a strategy and `daily_returns` stays the headline
   * USD series: nothing here is a unit to convert from. ABSENT (no key) for every other strategy, so
   * an unswitched response is byte-identical to the one before this field existed. Read from the
   * EFFECTIVE flags (`effectiveFlags`), the generation of the numbers the response carries.
   */
  unit_switch?: { coin: string; last_usd_day: string; first_coin_return_day: string };
  /**
   * Phase 164.6.6.2 (D-18, D-22, D-23) — for a native-unit strategy, `daily_returns`
   * converted to USD by `convertNativeReturnsToUsd` on the stored BTC closes (the
   * same DB-only price window the Python twin reads); `null` for a USD strategy.
   * The composer blends THIS series for a native leg, never `daily_returns`. A
   * native strategy whose closes could not be read (or whose series is empty) is
   * `[]`, not `null`: the leg is native but unpriced, and nothing is invented.
   * `daily_returns` itself is unchanged, the strategy's own series in its own unit.
   * Prices are public market data, so the conversion discloses nothing new.
   */
  daily_returns_usd: DailyPoint[] | null;
  /**
   * SFH-1 (164.6.6.2 review) — true ONLY for a native-unit strategy that HAS a
   * series but whose conversion priced nothing (no BTC price source, or no stored
   * close covering any of its days). `daily_returns_usd: []` cannot say this on
   * its own: a native strategy with no series also sends `[]`. Without the flag
   * the composer would print "Blended in USD at the daily BTC price" for a leg
   * the blend dropped. Always a boolean (false for USD and for a native leg with
   * no series, whose absence `series_state` already names).
   */
  native_unpriced: boolean;
  /**
   * 188 D-07 (round 1, MEDIUM-4) — the days the tiny-base rule left out of this strategy's stored
   * series, parsed from `data_quality_flags.tiny_base_days` through `readTinyBaseDays` (a malformed
   * list is `[]`). The composer carries them onto the leg as `undefined_return_days`, so the engine
   * sits the leg out of those days instead of reading them as a flat 0%. ISO days only, never an
   * amount; emitted after the same published-or-owner probe as every field here.
   */
  tiny_base_days: string[];
  /**
   * The strategy's stored MT5 weekend marker (`weekend-market.ts`), carried onto the leg for the
   * blend's risk clock. "open" for a strategy in a coin: the composer blends its USD series, which
   * moves with the coin every day. ABSENT (no key) for every strategy without a marker.
   */
  weekend_market?: WeekendMarket;
  /**
   * Phase 237 / FACT-02 (surface S6) — `true` only while a re-run is in flight over a stored
   * success result: the row is `pending` or `computing`, and the series, `cagr`, `sharpe` and
   * `figure_*` above are the LAST success's, still true, served instead of withheld. `false` for a
   * terminal-success row, a failed or withheld row, and an empty one. Always present on a 200, a
   * machine surface carries the state as a field and never as a line of text. The verdict is
   * `analyticsHold`, the factsheet resolve stage's own rule; the raw status never ships.
   * Emitted only after the same published-or-owner probe as every field here.
   */
  analytics_updating: boolean;
}

export async function GET(
  req: NextRequest,
  ctx: RouteCtx,
): Promise<NextResponse> {
  const { id } = await ctx.params;
  // uuid validated FIRST (400 on malformed — maps a would-be 22P02 to a clean
  // non-retryable 400, no schema leak; runs BEFORE auth/rate-limit so
  // structurally-bad input never burns a token — saved/[id] B15 ordering).
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Invalid strategy id" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  return withAllocatorAuth(
    async (_req: NextRequest, user: AllocatorUser): Promise<NextResponse> => {
      // Per-user rate-limit, keyed on the authenticated user (NOT the id, so a
      // caller cannot dodge the limit by enumerating ids). B15: runs after the
      // uuid validation above. 503 on a misconfigured limiter so canary/health
      // checks see the outage rather than a throttle.
      const rl = await checkLimit(strategyReturnsLimiter, `returns:${user.id}`);
      if (!rl.success) {
        if (isRateLimitMisconfigured(rl)) {
          return NextResponse.json(
            { error: "Rate limiter unavailable" },
            {
              status: 503,
              headers: {
                ...NO_STORE_HEADERS,
                "Retry-After": String(rl.retryAfter),
              },
            },
          );
        }
        return NextResponse.json(
          { error: "Too many requests" },
          {
            status: 429,
            headers: {
              ...NO_STORE_HEADERS,
              "Retry-After": String(rl.retryAfter),
            },
          },
        );
      }

      const supabase = await createClient();
      // Owner-inclusive existence probe (defense-in-depth over RLS): a row that
      // is non-existent, or cross-tenant (another owner's unpublished row, not
      // readable under RLS) resolves to null → 404. We do NOT reveal whether the
      // id exists for another tenant (T-29-01 / existence-oracle mitigation —
      // 404, not 403).
      // CONTRIB-03 loop closure — the probe mirrors the Browse route EXACTLY:
      // `withPublishedOrOwner(..., user.id)` appends
      // `status.eq.published,user_id.eq.<sessionId>` (mirroring the
      // `strategies_read` RLS shape). Browse became owner-inclusive so an
      // allocator's OWN not-yet-published contribution appears in the drawer;
      // this probe MUST admit that same owner-own private row or adding it
      // silently 404s and warm-up-gates out of the blend (the exact contribute→
      // compose case v1.11 is built for). `published` still covers BOTH verified
      // AND example published rows for every OTHER caller — `is_example` is a
      // flag, not a separate gate. Cross-tenant isolation is preserved: another
      // owner's private row matches neither leg → null → 404 (no existence
      // leak). The `analytics_read` RLS policy is ALSO owner-inclusive
      // (`published OR user_id=auth.uid()`, rls_policies.sql:36-42), so the
      // series read below serves the owner's own private analytics too.
      // `user.id` is session-only (withAllocatorAuth), NEVER a request param.
      // #597 part 2 (BLEND-01) — widen the probe to also read `asset_class`. It
      // is public classification data (rendered on public factsheets since #597)
      // and stays behind the SAME published-only gate, so this reveals nothing
      // the existing existence-oracle didn't already gate (404 on unpublished /
      // cross-tenant is unchanged — T-84-05a).
      // Phase 126-04 (FACTSHEET-01 hardening) — the trust_tier signal is NO
      // LONGER read via an RLS-scoped `strategy_verifications` embed on this
      // probe. That embed rides the owner-only RLS on strategy_verifications, so
      // it returned ZERO rows for a NON-owner allocator adding another manager's
      // published strategy to the drawer — the api_verified badge silently
      // vanished (same class as the public-factsheet gap fixed in 126-01). The
      // signal now comes from `readPublicVerificationSignals` (the DB
      // `get_published_trust_signals` SECURITY DEFINER primitive, migration 135),
      // read below. The probe stays scoped to `id, asset_class` (existence +
      // public classification); it no longer over-fetches the verification table.
      const { data: strat, error: probeError } = await withPublishedOrOwner(
        supabase
          .from("strategies")
          .select("id, asset_class")
          .eq("id", id),
        user.id,
      ).maybeSingle();
      if (probeError) {
        // error-absent ≠ legit-absent: a PostgREST error returns {data:null,error}. A 404
        // would tell the caller that a REAL strategy is gone, and the compare table would
        // print figures without it. A failed read is a 500, and says nothing about the id.
        console.error("[api/strategies/returns] probe error:", probeError);
        captureToSentry(probeError, {
          tags: { route: "api/strategies/returns", stage: "probe" },
        });
        return NextResponse.json(
          { error: "Failed to load returns" },
          { status: 500, headers: NO_STORE_HEADERS },
        );
      }
      if (!strat) {
        return NextResponse.json(
          { error: "Not found" },
          { status: 404, headers: NO_STORE_HEADERS },
        );
      }

      // Phase 111 / CONSTIT-02 — widen the series read to also fetch
      // data_quality_flags so is_composite can be derived server-side. Only the
      // strict `composite === true` boolean is forwarded; the raw blob (venue
      // detail) never leaves the server (T-111-03).
      // Phase 147 / SCEN-01 — widen it again for `returns_series` and
      // `computation_status`. The analytics-service writes the cumprod EQUITY
      // curve to `returns_series` and leaves `daily_returns` NULL (that column
      // is only populated by CSV ingest), so reading `daily_returns` alone
      // returned [] for EVERY service-computed strategy — the drawer-added
      // strategy then contributed nothing and was warm-up-gated out of the
      // blend. This is the SAME select width the already-correct factsheet v2
      // read uses (factsheet/[id]/v2/page.tsx:45).
      // Phase 162 / HONEST-05 — widen it once more for `cagr` and `sharpe`, the
      // headline scalars a drawer-added leg had no source for. Disclosure is
      // unchanged for ALL of these columns by the same sentence: `analytics_read`
      // RLS is table-level (published OR owner) — there are no column grants, so
      // naming more columns in the projection cannot widen who may read the row —
      // and `returns_series`, `cagr` and `sharpe` are all already served publicly
      // for published strategies by that same factsheet (T-147-03 / T-162-04-C).
      // Neither raw series column is forwarded; only the RESOLVED series, the
      // derived state, and the GATED scalars ship.
      const { data, error } = await supabase
        .from("strategy_analytics")
        .select(
          `daily_returns, returns_series, computation_status, data_quality_flags, cagr, sharpe, cumulative_return, computed_at, ${RECORD_SCALAR_ALIASES}`,
        )
        .eq("strategy_id", id)
        .maybeSingle();

      if (error) {
        // Do not forward the raw Postgres error.message (column names /
        // SQLSTATE / schema detail) to the allocator. Log + capture
        // server-side; return a static envelope — mirrors the browse-route
        // F5b redaction (T-29-02).
        console.error("[api/strategies/returns] select error:", error);
        captureToSentry(error, { tags: { route: "api/strategies/returns" } });
        return NextResponse.json(
          { error: "Failed to load returns" },
          { status: 500, headers: NO_STORE_HEADERS },
        );
      }

      // Resolve the series through the ONE shared mechanism (SC2), NOT a bare
      // read of a single column and NOT a bare Array.isArray cast.
      // `resolveDailyReturnSeries` closes two independent silent-data-loss
      // holes at once:
      //   (a) `strategy_analytics.daily_returns` is TYPED as a year-keyed
      //       nested record (types.ts:304) and the Python analytics writer can
      //       store it that way; this route reads the column RAW from the DB
      //       (no queries.ts flattening, unlike the book path), so the nested
      //       shape reaches us directly. `normalizeDailyReturns` — which the
      //       resolver runs first — handles array + flat-dict + nested-record,
      //       validates every point and date-sorts (the WR-05 guard).
      //   (b) service-computed strategies leave `daily_returns` NULL entirely;
      //       their real track lives in `returns_series` as a cumprod WEALTH
      //       curve. The resolver derives the daily-return series from it by
      //       successive ratios, which is why the emitted array is N−1 points
      //       long — day one is consumed by the differencing. Forwarding the
      //       wealth index raw would read as a +100% day one and inflate every
      //       downstream metric, so it is never passed through as-is.
      // A genuinely absent/NULL/unusable value in BOTH columns still collapses
      // to [] (honest empty, 29-RESEARCH Pitfall 4 — the added strategy is then
      // warm-up-gated out until a real series exists, which is correct), NEVER
      // a fabricated series. `DailyReturn` is structurally `DailyPoint`.
      const analyticsRow = data as {
        daily_returns?: unknown;
        returns_series?: unknown;
        data_quality_flags?: unknown;
        computation_status?: unknown;
        cagr?: unknown;
        sharpe?: unknown;
        cumulative_return?: unknown;
        computed_at?: unknown;
        series_start?: unknown;
        series_end?: unknown;
        headline_since?: unknown;
        record_observations?: unknown;
      } | null;
      const status =
        typeof analyticsRow?.computation_status === "string"
          ? analyticsRow.computation_status
          : null;
      // STALE-01 — `computation_status` was already read on this route, but it
      // only ever LABELLED a series that was already empty. A row at `failed`
      // still holds the previous run's `daily_returns` / `returns_series`, so
      // the resolver returned a full track, `daily_returns.length === 0` was
      // false, and the route answered `series_state: "available"` — a positive
      // claim that this series is the strategy's current one — while the status
      // column sitting in the same row said the run did not finish. The
      // discriminator ran on every case except the one that needed it.
      //
      // Withholding the SERIES (not just re-labelling it) is what makes the
      // answer honest, because the consumer is an arithmetic one: the
      // ScenarioComposer BLENDS this array into a portfolio projection. A
      // "computing"/"empty" label beside a usable array would be ignored by the
      // maths and the dead track would still move the blend.
      //
      // Emptying it routes the row into `deriveEmptySeriesState` — the SAME
      // shared ladder, no second status table (UI-SPEC §3 / SC2) — which the
      // composer already renders as its "syncing" or "no-series" chip and
      // warm-up-gates out of the blend. Existing vocabulary, existing chips: a
      // `failed` row resolves to "empty" (deliberately NOT a red error state),
      // a live job to "computing".
      //
      // Phase 162 / HONEST-05 — ONE decision, reused. The widened scalars
      // (`cagr` / `sharpe`) below are withheld by THIS boolean, not by a second
      // status ladder of their own: a row whose run did not finish is one row,
      // and everything it carries is equally dead. Deciding it twice is how the
      // two answers would eventually drift apart.
      //
      // Phase 237 / FACT-02 — the decision is `analyticsHold`, the factsheet
      // resolve stage's own rule: a terminal success is admitted, and so is a
      // held re-run (a `pending` / `computing` row over a stored success result,
      // which keeps the LAST success's numbers on screen). A `failed` row, a
      // composite re-stitch and a terminal-success row with an unbound derive
      // prestamp are NOT admitted, exactly as the factsheet withholds them.
      // `analyticsRankable` keeps its name so every downstream use below is
      // unchanged; it now reads "admitted".
      const hold = analyticsHold(analyticsRow);
      const analyticsRankable = hold.admitted;
      // Phase 237 / FACT-02 (RESEARCH Pitfall 2) — the flags that belong to the
      // numbers this row STORES. Inside a derive prestamp window the live flags
      // are the new derive's while the series is the last success's, so curve
      // method, composite, unit and tiny-base days are all read from the
      // effective bag (the bound snapshot's flags), never from the live blob.
      const effectiveFlags = effectiveDataQualityFlags(analyticsRow).flags;
      const daily_returns: DailyPoint[] = analyticsRankable
        ? resolveDailyReturnSeries(
            analyticsRow?.daily_returns,
            analyticsRow?.returns_series,
            // 164.6.6.2.2 D-05: the curve is read by the row's own method
            // (parsed here; the raw flags blob never ships).
            curveMethodFromFlags(effectiveFlags),
          )
        : [];

      // HONEST-05 — the co-served scalars, gated at the SAME decision point.
      // `Number.isFinite` rather than `typeof === "number"` so a NaN/Infinity
      // that reached the column cannot render as a metric; and `?? null` never
      // collapses to 0 (a missing metric is an em-dash downstream, never a
      // number — the hard project rule).
      const cagr =
        analyticsRankable && Number.isFinite(analyticsRow?.cagr)
          ? (analyticsRow?.cagr as number)
          : null;
      const sharpe =
        analyticsRankable && Number.isFinite(analyticsRow?.sharpe)
          ? (analyticsRow?.sharpe as number)
          : null;

      // SCEN-01 / UI-SPEC §3 — say what an EMPTY series MEANS, server-side. A
      // non-empty resolved series is self-evidently `available`; only the empty
      // case needs the discriminator, and it is the SHARED one (never a second
      // inlined status ladder).
      let series_state: SeriesState = "available";
      if (daily_returns.length === 0) {
        // The strategy's age is needed ONLY to bound the missing-analytics-row
        // arm (P5: no trigger creates that row on INSERT and no cron backstops
        // a MISSING one, so an un-enqueued strategy would otherwise spin
        // "Syncing" forever). It comes from a SEPARATE lazy read rather than a
        // widened existence probe because that probe's `.select("id,
        // asset_class")` is pinned byte-for-byte by
        // phase-84-asset-class-flow.test.ts:42. Lazy = zero cost on the happy
        // path: this fires only when the series is empty AND no analytics row
        // exists at all. Fail-soft by design — a read error or an absent row
        // yields a null age, and deriveEmptySeriesState then answers "empty"
        // (honest absence), never an unbounded spinner.
        let strategyCreatedAt: string | null = null;
        if (analyticsRow === null) {
          const { data: ageRow, error: ageError } = await supabase
            .from("strategies")
            .select("created_at")
            .eq("id", id)
            .maybeSingle();
          if (ageError) {
            // error-absent ≠ legit-absent (Rule 12): log the breadcrumb so a
            // schema/RLS fault is debuggable, then degrade to honest absence.
            console.error("[api/strategies/returns] age read error:", ageError);
          }
          const createdAt = (ageRow as { created_at?: unknown } | null)
            ?.created_at;
          strategyCreatedAt = typeof createdAt === "string" ? createdAt : null;
        }
        // 237 WR-02: a terminal row the hold refuses only for the D-04 window is being
        // computed (the factsheet says so too), not "empty": it has a full record.
        series_state =
          isComputedAnalytics(status) && hasUnboundDerivePrestamp(analyticsRow)
            ? "computing"
            : deriveEmptySeriesState(status, strategyCreatedAt);
      }

      // BLEND-01 — forward the published strategy's asset_class (null when
      // unset). `strat` is the widened probe row; a stale build that predates the
      // widening simply omits it → null (the composer tolerates absence).
      const asset_class =
        (strat as { asset_class?: string | null }).asset_class ?? null;

      // 194.1 plan 09 (B8, D-15) — this strategy's own record, served as the three scalars the
      // book payload already ships, under the SAME rankable decision as `cagr` / `sharpe` so a dead
      // run's record never reads as current. The three scalars cannot carry the record's
      // `unreadable` flag (the same limit the book payload has), and a null span reads as UNKNOWN
      // at the consumer, which shows the stored figure. So the flag travels as one extra wire field,
      // `figure_unreadable` (R2 WR-01): the values still reach the consumer and its gate withholds
      // them, rather than the route nulling them and the panel claiming "no computed metrics". It is
      // reported once at the producer, never from a render path.
      const record = recordFromScalars(
        analyticsRow ? { ...analyticsRow, mtm_gated_reason: effectiveFlags?.mtm_gated_reason } : analyticsRow,
        asset_class,
      );
      const figureUnreadable = analyticsRankable && !!record.unreadable;
      if (figureUnreadable) {
        captureToSentry(new Error("strategy record unreadable"), {
          tags: {
            route: "api/strategies/returns",
            reason: "figure-record-unreadable",
            strategy_id: id,
          },
          level: "warning",
        });
      }

      // Phase 126-04 — the PUBLIC trust_tier signal via the correct-by-
      // construction DB primitive (get_published_trust_signals, migration 135):
      // published-gated + column-scoped (trust_tier+status only) + readable by a
      // NON-owner. A drawer-added strategy with no verification row, or an
      // unpublished one, → null (never a throw; fail-soft empty map).
      const signals = await readPublicVerificationSignals([id]);
      const trust_tier: string | null = signals.get(id)?.trust_tier ?? null;

      // CONSTIT-02 — strict `=== true` composite coercion (T-111-04). The raw
      // data_quality_flags blob is read here but only the boolean is emitted.
      // Phase 237: from the EFFECTIVE flags (see `effectiveFlags` above), so a held row in the
      // prestamp window reports the last success's composite, unit and tiny-base days.
      const dqf = effectiveFlags as
        | { composite?: unknown; native_unit?: unknown; tiny_base_days?: unknown; unit_switch?: unknown; weekend_market?: unknown }
        | null
        | undefined;
      const is_composite = dqf?.composite === true;

      // Phase 164.6.6.2 (D-18, D-22, D-23) — the unit, strictly coerced, and for a
      // native leg the USD series the composer blends. Closes are read ONLY for a
      // native strategy with a series to convert (a USD strategy costs no read). A
      // failed or empty price read leaves `daily_returns_usd` as `[]` (native but
      // unpriced), never `null` and never the raw BTC series.
      const returns_unit = parseReturnsUnit(dqf?.native_unit);
      // Phase 256 plan 08: the switch, strictly parsed. It is NOT a unit: `returns_unit` stays null and
      // `daily_returns_usd` stays null for a switched strategy (the series is already USD).
      const unitSwitch = parseUnitSwitch(dqf?.unit_switch);
      let daily_returns_usd: DailyPoint[] | null = null;
      let native_unpriced = false;
      if (returns_unit !== null) {
        // WR-02: the conversion reads the SAME series with its absent days kept as
        // NaN placeholders, so the day after a gap is priced over its own single
        // interval and not over the whole gap. `daily_returns` itself (the
        // shipped BTC series, and the input to `native_unpriced`) is unchanged.
        daily_returns_usd =
          daily_returns.length === 0
            ? []
            : convertNativeReturnsToUsd(
                resolveDailyReturnSeries(
                  analyticsRow?.daily_returns,
                  analyticsRow?.returns_series,
                  curveMethodFromFlags(effectiveFlags),
                  true,
                ),
                returns_unit,
                await readBtcCloses(supabase),
              );
        native_unpriced = isNativeLegUnpriced(
          daily_returns,
          returns_unit,
          daily_returns_usd,
        );
      }

      // 188 round 2 (SFH-2): a stored list the reader rejects names no day, and the composer then
      // reads those days as 0%. Say so, throttled like the dashboard read; the strategy id only,
      // never the value.
      const tiny_base_days = readTinyBaseDays(dqf?.tiny_base_days);
      const rawTinyDays = dqf?.tiny_base_days;
      if (
        tiny_base_days.length === 0 &&
        rawTinyDays != null &&
        !(Array.isArray(rawTinyDays) && rawTinyDays.length === 0)
      ) {
        console.warn("[api/strategies/returns] tiny_base_days list rejected; the leg names no day:", id);
        if (shouldCaptureDerivedRowRejection(id, "tiny_base_days_strategy_malformed")) {
          captureToSentry(new Error("strategy tiny_base_days list rejected"), {
            tags: { route: "api/strategies/returns", reason: "tiny_base_days_malformed", strategy_id: id },
            level: "warning",
          });
        }
      }

      const storedMarker = parseWeekendMarket(dqf?.weekend_market);
      const weekend_market = storedMarker && returns_unit !== null ? "open" : storedMarker;

      const body: ReturnsResponse = {
        daily_returns,
        asset_class,
        trust_tier,
        is_composite,
        series_state,
        cagr,
        sharpe,
        figure_span_days: analyticsRankable ? record.spanDays : null,
        figure_observations: analyticsRankable ? record.observations : null,
        figure_crypto: analyticsRankable ? record.crypto : false,
        figure_unreadable: figureUnreadable,
        figure_withheld_by: analyticsRankable && record.withheldBy ? record.withheldBy : null,
        returns_unit,
        ...(unitSwitch === null
          ? {}
          : {
              unit_switch: {
                coin: unitSwitch.toUnit,
                last_usd_day: unitSwitch.lastFromDay,
                first_coin_return_day: unitSwitch.firstToDay,
              },
            }),
        daily_returns_usd,
        native_unpriced,
        tiny_base_days,
        ...(weekend_market ? { weekend_market } : {}),
        analytics_updating: hold.updating,
      };
      return NextResponse.json(body, { status: 200, headers: NO_STORE_HEADERS });
    },
  )(req);
}
