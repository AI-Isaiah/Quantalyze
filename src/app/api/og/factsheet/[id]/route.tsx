import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { captureToSentry, shouldCaptureNow } from "@/lib/sentry-capture";
import { withPublishedOnly } from "@/lib/visibility";
import { displayStrategyName } from "@/lib/strategy-display";
import { computeOgHeadline } from "@/lib/factsheet/og-metrics";
import { isOptionsCashWalletBook, OPTIONS_CASH_WALLET_PHRASES } from "@/lib/factsheet/headline-basis";
import { shortenOgDescription } from "@/lib/factsheet/og-description";
// Phase 243 DBACC-01: the ONE 21-alias fragment and rebuild rule the factsheet builder uses.
import { BY_BASIS_ALIASES, rebuildMetricsJsonByBasis } from "@/lib/factsheet/by-basis-projection";
// Phase 237 FACT-02 / CACHE-01: the ONE held-re-run verdict every surface asks, and the copy the
// card prints while a re-run is in flight (never an inlined sentence).
import { analyticsHold, HELD_RERUN_CACHE_CONTROL } from "@/lib/analytics-hold";
import { ANALYTICS_UPDATING_LINE } from "@/lib/status-surface-copy";
import { effectiveDataQualityFlags } from "@/lib/stored-analytics-result";
import { isUuid } from "@/lib/utils";
import { TRUST_TIER_TOKENS, asTrustTier, sourceTier, type ProvenanceTier, type TrustTier } from "@/lib/design-tokens/trust-tier";
// Phase 194.1 plan 06 (census B3; 194 D-04 as superseded by D-15, D-13, 2026-11-08): the card is
// gated on the strategy's TOTAL record, built from the four alias scalars the embed carries.
import { gateAnnualized, shortTrackMarkerTitle, withheldReason } from "@/lib/figure-gate";
import { RECORD_SCALAR_ALIASES, recordFromScalars } from "@/lib/figure-record-scalars";
// Phase 147 / SCEN-01 — the LEAF import. `resolveDailyReturnSeries` lives in
// its own module precisely so this route (and the public share page) can share
// the ONE series-resolution mechanism without dragging in the factsheet
// build-payload graph on every unfurl hit.
import {
  curveMethodFromFlags,
  resolveDailyReturnSeries,
} from "@/lib/factsheet/resolve-series";
// Phase 164.6.6.2 plan 07 (D-12) — the one validator and label composer every
// unit surface shares.
import { parseReturnsUnit, withUnit } from "@/lib/factsheet/returns-unit";
// Phase 256 plan 08 (D-05, UI-SPEC E): the one parser and the one composer of the switch note.
import { parseUnitSwitch, unitSwitchOgNote } from "@/lib/factsheet/unit-segments";
// Phase 164.6.6.3.3 (B7, B8, D-07): the sign and the tone of CAGR and Max DD come
// from the value rounded to the printed precision, so a dash or a rounded zero is
// never printed with a sign nor coloured.
import { formatRatio, formatSignedPercent, formatUnsignedPercent, percentTone } from "@/lib/factsheet/display-sign";

/**
 * Dynamic OG card for the v2 factsheet. Renders strategy name + headline
 * Sharpe / CAGR / Max DD as an institutional-looking 1200×630 PNG so
 * social shares (Slack, LinkedIn, Twitter) get a meaningful preview.
 *
 * Renders even if analytics aren't ready — falls back to name-only.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A rendered terminal card (analytics admitted, figures drawn): amortised across many unfurl
 *  hits. A genuine not-found and a card rendered without figures are NOT here: they go out
 *  `FAILURE_CACHE_CONTROL` (Phase 237 CACHE-01, see the ladder at the header set). */
const LONG_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
/** Phase 237 FACT-02 / CACHE-01 (phase agent rulings 1 and 3, 2026-11-23): a card rendered from a
 *  HELD re-run (the last success's figures plus the Updating line) is sent for 60 s and no longer,
 *  with no `stale-while-revalidate`, so the line clears within a minute of the run finishing and
 *  no CDN serves the held card after it expires. The literal has one source,
 *  `HELD_RERUN_CACHE_CONTROL`, shared with both PDF routes; this alias keeps the OG cache
 *  constants defined in this file (a test reads `FAILURE_CACHE_CONTROL` by regex). */
const SHORT_CACHE_CONTROL = HELD_RERUN_CACHE_CONTROL;
/** Review round 1 SFH-02: a card rendered from a FAILURE is never cached, so
 *  the next unfurl retries instead of freezing the failure for a day at the
 *  CDN (the precedent is the BTC benchmark route's `ERROR_CACHE_CONTROL`).
 *  Phase 237 CACHE-01 reuses it, with no new constant, for a not-found card and a
 *  published card rendered without figures. */
const FAILURE_CACHE_CONTROL = "no-store";

/** Log a failure, then report it to Sentry after the response (throttled per
 *  stage, so an incident does not burn the quota). Never throws: a broken OG
 *  image must not 500 the route. */
function reportOgFailure(stage: "read" | "compute" | "trust" | "fonts", id: string, err: unknown): void {
  console.error(`[og:factsheet] ${stage} failed`, id, err);
  try {
    if (shouldCaptureNow(`og-factsheet:${stage}`)) {
      after(() =>
        captureToSentry(err, {
          tags: { route: "api/og/factsheet", stage },
          extra: { strategy_id: id },
        }),
      );
    }
  } catch {
    // Scheduling the capture failed; the console.error above still stands.
  }
}

/** The `strategy_analytics` embed shape this card reads (PostgREST returns an
 *  object for a to-one embed and an array for a to-many one — both handled).
 *  STALE-01 widened it by `computation_status` — see the gate at the compute.
 *  169.4.1 OGSHARPE widened it by the stored `cagr` / `sharpe` / `max_drawdown`,
 *  and review round 1 (CR-01) by `data_quality_flags`. Round 2 (SFH-R2-01) widened
 *  it by the four stored scalars the page's headline also needs (and, then, by
 *  `metrics_json_by_basis`), so the card asks the page's own applicability question.
 *  Phase 243 DBACC-01: `metrics_json_by_basis` is no longer on this embed; the card's
 *  cash-basis question is answered by the admin alias read in `GET`. */
type AnalyticsEmbed = {
  daily_returns?: unknown;
  returns_series?: unknown;
  computation_status?: unknown;
  cagr?: unknown;
  sharpe?: unknown;
  max_drawdown?: unknown;
  data_quality_flags?: unknown;
  /** Phase 237: binds a `last_success_snapshot` to the success that stored the numbers
   *  (`effectiveDataQualityFlags`, `analyticsHold`). Never printed. */
  computed_at?: unknown;
  cumulative_return?: unknown;
  volatility?: unknown;
  sortino?: unknown;
  calmar?: unknown;
  // 194.1 B3: the four record scalar aliases (`RECORD_SCALAR_ALIASES`), as PostgREST answers them.
  series_start?: unknown;
  series_end?: unknown;
  headline_since?: unknown;
  record_observations?: unknown;
};

/** The `strategies` row this card reads, as the select below answers it. */
type OgStrategyRow = {
  id?: string;
  name?: string | null;
  codename?: string | null;
  description?: string | null;
  asset_class?: string | null;
  strategy_analytics?: AnalyticsEmbed | AnalyticsEmbed[] | null;
};

/** The three brand voices, read once per server instance (Phase 314 D-01). Without them the
 *  card is drawn in next/og's own sans, whatever `fontFamily` says. `next.config.ts` traces
 *  the files into this route's bundle. A failed read is not kept, so the next card retries. */
const FONT_FILES = [
  { name: "Instrument Serif", file: "InstrumentSerif-Regular.ttf" },
  { name: "DM Sans", file: "DMSans-Regular.ttf" },
  { name: "Geist Mono", file: "GeistMono-Medium.ttf" },
] as const;
type CardFont = { name: string; data: Buffer; weight: 400; style: "normal" };
let cardFonts: Promise<CardFont[]> | null = null;
function loadCardFonts(): Promise<CardFont[]> {
  cardFonts ??= Promise.all(
    FONT_FILES.map(async ({ name, file }) => ({
      name,
      data: await readFile(join(process.cwd(), "assets/og-fonts", file)),
      weight: 400 as const,
      style: "normal" as const,
    })),
  ).catch((err) => {
    cardFonts = null;
    throw err;
  });
  return cardFonts;
}

/** A long name steps down in size, then clamps to two lines, so it never pushes the figures
 *  off the card. */
function nameFontSize(name: string): number {
  if (name.length <= 24) return 84;
  return name.length <= 44 ? 60 : 48;
}

/** The first `strategy_analytics` row of a to-one (object) or to-many (array) embed. */
function embedOf<T>(embed: T | T[] | null | undefined): T | undefined {
  return Array.isArray(embed) ? embed[0] : (embed ?? undefined);
}

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  let data: OgStrategyRow | null = null;
  // SFH-02: set on any failure path, so the card is sent no-store (see below).
  let failed = false;
  // Phase 243 DBACC-01: the per-basis object rebuilt from the admin alias read below. Undefined
  // when the row has no basis with a value (the same answer a null column gave).
  let byBasis: ReturnType<typeof rebuildMetricsJsonByBasis>;
  // Phase 209 (D-10, TODOS `170.3-OG-MALFORMED-ID`): a malformed id is a not-found, not a
  // failure. It skips the read, logs nothing and never reaches `reportOgFailure` or its
  // throttled Sentry slot, so a scraper cannot spend the one capture a real read failure
  // needs. The precedent is the tearsheet route's `isUuid` guard.
  // Review WR-08: one `console.info` (NOT an error, never Sentry) so our own bad og:image
  // URL stays distinguishable from scraper noise. The id is truncated and JSON-quoted.
  if (!isUuid(id)) {
    console.info("[og:factsheet] malformed id ignored", JSON.stringify(String(id).slice(0, 8)));
  }
  if (isUuid(id)) {
    try {
      const supabase = await createClient();
      const res = await withPublishedOnly(
        supabase
          .from("strategies")
          .select(
            // Phase 147 / SCEN-01: `returns_series` joins the embed. The
            // analytics-service writes the cumprod equity curve there and leaves
            // `daily_returns` NULL (CSV ingest only), so reading `daily_returns`
            // alone rendered the BLANK card — name, then three em-dashes — for
            // every service-computed strategy on every social unfurl. Disclosure
            // is unchanged: withPublishedOnly below still gates the read, so the
            // column is only ever read for a published row, and the raw series
            // never leaves the server (the response is an image).
            // STALE-01: `computation_status` joins the embed. It is the ONLY
            // column that distinguishes a series belonging to a run that
            // FINISHED from one left behind by a run that failed — every
            // `IS NOT NULL` test passes on both. Read-only widening of a
            // published row's projection; nothing new leaves the server (this
            // response is a PNG).
            // Phase 169.4.1 OGSHARPE (SC4, D-10): the stored `cagr`, `sharpe` and
            // `max_drawdown` join the embed, so the card shows the values the
            // factsheet headline and every list show instead of a recomputation.
            // They are already public on the discovery projection; nothing new
            // leaves the server.
            // Review round 1 (CR-01): `data_quality_flags` joins the embed. On a
            // chain-broken row the stored `cagr` covers only the suffix after the
            // break, so computeOgHeadline hides it (see its docblock). Read-only;
            // the flags never leave the server (this response is a PNG).
            // Round 2 (SFH-R2-01): `cumulative_return`, `volatility`, `sortino` and
            // `calmar` join the embed (with `metrics_json_by_basis`, until Phase 243), so
            // the card can ask the page's own question (is the stored cash headline
            // applicable?) and withhold a chain-broken row the page withholds. Same
            // published-gated read of the same row; the columns are already public on the
            // factsheet page and never leave the server (this response is a PNG).
            // Phase 243 DBACC-01: `metrics_json_by_basis` is NOT in this select. After the
            // column revoke `anon` holds no SELECT on it, and a column privilege covers every
            // `->` expression over the column, so even a named alias here would answer 42501
            // for a signed-out crawler. The cash-basis question is answered by the admin read
            // below, which runs only once this published-only read returned the row.
            // Phase 194.1 plan 06 (B3, D-15): the four record scalar aliases join the embed (the
            // factsheet's own `RECORD_SCALAR_ALIASES`; `returns_series` and `metrics_json` are
            // never projected whole by them), so the card judges the strategy's TOTAL record, not
            // the resolved series, which is capped. The concatenation types the select `string`:
            // postgrest-js cannot parse the `->-1` index of the `series_end` alias at the type
            // level, so a literal would type every row as a `ParserError`; the row is cast below.
            // Phase 237 FACT-02: `computed_at` joins the embed. It binds a derive hop's
            // `last_success_snapshot` to the success that stored the numbers, which the hold
            // (`analyticsHold`) and the effective flags need. Read-only; it never leaves the
            // server (this response is a PNG).
            "id, name, codename, description, asset_class, strategy_analytics ( daily_returns, returns_series, computation_status, cumulative_return, volatility, cagr, sharpe, sortino, calmar, max_drawdown, data_quality_flags, computed_at, " +
              RECORD_SCALAR_ALIASES +
              " )",
          )
          .eq("id", id),
      )
        .maybeSingle();
      // SFH-02: supabase-js does not throw on a query error, it returns
      // `{ data: null, error }`. Without this check a statement timeout or a
      // column error rendered the generic card as if the row were not found.
      // A genuine not-found (`data === null`, `error === null`) is not a failure.
      if (res.error) {
        failed = true;
        reportOgFailure("read", id, res.error);
      }
      data = (res.data ?? null) as unknown as OgStrategyRow | null;
      // Phase 243 DBACC-01: the card's one by-basis question (is there a stored `cash_settlement`
      // object?) is answered from the 21 pinned aliases (`BY_BASIS_ALIASES`, the same fragment the
      // factsheet builder reads) through the ADMIN client, because only the admin role keeps the
      // column grant once anon's SELECT on `metrics_json_by_basis` is revoked.
      // Why it is safe to run BYPASSRLS inside a public endpoint:
      //   - it runs only AFTER the published-only session read above returned a row with an
      //     analytics embed, so an unpublished or unknown id never reaches it;
      //   - it is keyed by that row's own id, never by a second reading of the URL;
      //   - it is still `withPublishedOnly` (defence in depth, the predicate the session read uses);
      //   - it projects only the 21 numeric aliases, never the column (series arrays stay private).
      // Why a failure fails CLOSED: with the cash basis silently treated as absent, a lingering
      // composite -> single row (a raw `cash_settlement` object) would show a stale headline. An
      // error or throw takes the route's existing failure path: reported, no-store, generic card.
      if (data && embedOf(data.strategy_analytics)) {
        const adminRes = await withPublishedOnly(
          createAdminClient()
            .from("strategies")
            .select("strategy_analytics ( " + BY_BASIS_ALIASES + " )")
            .eq("id", data.id ?? id),
        ).maybeSingle();
        // A real published row with analytics always answers an embed (its 21 aliases may be
        // null), so a missing row or embed means the row went away between the two reads: fail
        // closed, the same as an error.
        const adminEmbed = embedOf(
          (adminRes.data as {
            strategy_analytics?: Record<string, unknown> | Record<string, unknown>[] | null;
          } | null)?.strategy_analytics,
        );
        if (adminRes.error || !adminEmbed) {
          failed = true;
          reportOgFailure(
            "read",
            id,
            adminRes.error ?? new Error("og: admin alias read returned no analytics row"),
          );
          data = null;
        } else {
          byBasis = rebuildMetricsJsonByBasis(adminEmbed);
        }
      }
    } catch (err) {
      // OG image still renders with the fallback.
      // (deliberately doesn't throw — broken OG image must not 500 the deploy)
      failed = true;
      data = null;
      reportOgFailure("read", id, err);
    }
  }

  // Phase 314 D-01: the strategy's own trust tier, the one the factsheet header prints. The card
  // used to stamp "verified" on every strategy and on the not-found card. The RPC is the public,
  // published-gated signal (`get_published_trust_signals`) every public badge reads. No row, an
  // unknown value or a failed read draws no tier; a failed read is also no-store, so the
  // missing tier is not kept at the CDN. A composite without a tier says so, as on the page.
  let trustTier: TrustTier | null = null;
  if (data) {
    try {
      const signalsClient = await createClient();
      const signals = await signalsClient.rpc("get_published_trust_signals", {
        p_strategy_ids: [data.id ?? id],
      });
      if (signals.error) throw signals.error;
      trustTier = asTrustTier(signals.data?.[0]?.trust_tier);
    } catch (err) {
      failed = true;
      reportOgFailure("trust", id, err);
    }
  }

  // Visibility fact (Phase 201 D-09, D-17): the read above is published-only
  // (`withPublishedOnly`), so a row that reached `data` is visible in discovery and
  // prints the name discovery prints; an unpublished row never gets here
  // (route.public-access.test.tsx P1 and P4). The absent-row fallback stays "Strategy".
  const name = data
    ? displayStrategyName({ id: data.id ?? id, name: data.name, codename: data.codename }, { visible: true })
    : "Strategy";
  // Phase 170.3 D-04..D-06: word-boundary shortening, not a raw 140-unit cut.
  const description = shortenOgDescription(data?.description);

  // Quick headline metrics from the daily-returns array, computed via the
  // extracted pure helper (og-metrics.ts) so we don't pull the full
  // buildFactsheetPayload heavy path on every OG hit — and so the clock/gate
  // semantics are unit-tested in isolation. Wrap in try/catch — schema drift
  // (analytics column becomes object instead of array) must not 500 the route,
  // per the promise made above.
  let sharpe = NaN;
  let cagr = NaN;
  let maxDd = NaN;
  // Phase 194.1 plan 06 (B3, D-15 / D-13): the ONE muted line under the stat row. Declared
  // beside the NaN sentinels so a throw below leaves it null, and the card still renders.
  let figureNote: string | null = null;
  // Phase 237 CACHE-01 (phase agent ruling 1, 2026-11-23): true only once the route has entered
  // the figure branch (analytics admitted, two or more series points) and computeOgHeadline has
  // returned. It defaults to false and is declared beside the sentinels, so a throw inside the
  // compute try leaves it false and the card goes no-store. A terminal Withheld card that
  // entered the branch and prints dashes still counts as rendered: that is the row's true
  // terminal state, so "no figures rendered" means "not rendered from admitted analytics".
  let figuresRendered = false;
  // Phase 237 FACT-02: the held-re-run verdict (`analyticsHold`) for this row. Declared beside the
  // sentinels and defaulting to "not admitted, not updating", so a throw or a missing analytics row
  // leaves the card on the dashes with no Updating line. `updating` is true only for a pending or
  // computing row over a stored, non-composite success result.
  let hold: { updating: boolean; admitted: boolean } = { updating: false, admitted: false };
  // Phase 164.6.6.2 plan 07 (D-12, T-164.6.6.2-22): the unit this card's CAGR is
  // in. It comes from the row's own `data_quality_flags.native_unit`, through the
  // one validator, and from NOTHING the caller sent: the page links the card as
  // `?u=<unit>` purely so the CDN does not answer a BTC strategy with a card
  // cached before the unit existed (see the factsheet page's `ogImage`), and
  // this route never reads that param. A malformed value parses to null and
  // renders the USD card. Assigned inside the try below, so a bad read still
  // cannot 500.
  let unit: string | null = null;
  // Phase 256 plan 08 (D-05, UI-SPEC E): the switch note, from the row's EFFECTIVE flags through
  // `parseUnitSwitch` (a malformed flag is null, so the card is today's USD card) and composed only by
  // `unitSwitchOgNote`. Declared beside `unit` so a throw below leaves it null and the card still renders.
  let switchNote: string | null = null;
  let composite = false;
  try {
    // The embed unwrap stays — this route reads strategy_analytics as an EMBED
    // (unlike the lazy-returns route, which queries the table directly).
    const analytics = Array.isArray(data?.strategy_analytics)
      ? data.strategy_analytics[0]
      : (data?.strategy_analytics as AnalyticsEmbed | null | undefined);
    // Phase 147 / SCEN-01 — resolve through the ONE shared mechanism instead of
    // the old array-shape gate plus hand-rolled row coercion. It strictly
    // subsumes both: it normalizes all three stored `daily_returns` shapes
    // (array / flat dict / nested year-keyed record), validates every point,
    // AND falls back to differencing the `returns_series` wealth curve when the
    // daily column is null. That fallback is the fix — the old gate tested the
    // daily column for array-ness, a null column failed it, and the metrics
    // were never computed at all, so the card rendered blank.
    //
    // Phase 237 FACT-02 (RESEARCH Pitfall 2): the unit and the curve method come from the EFFECTIVE
    // flags, the ones that belong to the numbers the row stores. Inside the derive hop's prestamp
    // window the live flags are the new run's while the series and figures are the last success's,
    // so a held row would otherwise print the wrong unit and difference its curve the wrong way.
    // The raw blob is read nowhere else on this route and never leaves the server (a PNG).
    const effectiveFlags = effectiveDataQualityFlags(analytics).flags;
    // Phase 252 DERIBITOPTIONS: an options book measured on the cash wallet prints the card's
    // three dashes on EVERY path (`computeOgHeadline` returns NaN through the shared
    // `headlineVerdict`, and a row the card did not admit never computes at all), so the
    // reason line is set for every row this route read, admitted or not. It reuses the
    // flags read above: the recompute-verdict census pins this file at one
    // `effectiveDataQualityFlags` call.
    const optionsBook = isOptionsCashWalletBook(effectiveFlags);
    composite = (effectiveFlags as { composite?: unknown } | null | undefined)?.composite === true;
    unit = parseReturnsUnit(
      (effectiveFlags as { native_unit?: unknown } | null | undefined)?.native_unit,
    );
    // Reuses `effectiveFlags` (the recompute-verdict census pins one `effectiveDataQualityFlags`
    // call in this file). The CAGR label stays `withUnit("CAGR", unit)`: a switched row has no unit.
    const unitSwitch = parseUnitSwitch(
      (effectiveFlags as { unit_switch?: unknown } | null | undefined)?.unit_switch,
    );
    switchNote = unitSwitch === null ? null : unitSwitchOgNote(unitSwitch);
    const rows = resolveDailyReturnSeries(
      analytics?.daily_returns,
      analytics?.returns_series,
      // 164.6.6.2.2 D-05: the curve is read by the row's own method.
      curveMethodFromFlags(effectiveFlags),
    );
    // STALE-01 — the SERIES is a job output too, so a run that did not finish
    // leaves the previous run's track sitting in these columns and nothing
    // about the array says which run wrote it. This card recomputes Sharpe /
    // CAGR / Max DD from that array IN-ROUTE, so the ranked-list shaper never
    // sees it; the gate has to live here.
    //
    // ⚠️ It matters more here than anywhere else in this fix, for two reasons.
    // The response carries `s-maxage=86400, stale-while-revalidate=604800`, so
    // one render of a dead figure is served from CDN for a day and revalidated
    // against for a week — long after the row is fixed. And its readers are
    // Slack / LinkedIn / Twitter unfurl caches, which keep their own copy and
    // show it to people who never open the page and never see a correction.
    //
    // Not computing is ALREADY this card's designed answer to "analytics
    // aren't ready" — the docblock says so and the display-sign formatters render the
    // NaN sentinel as "—". A non-terminal row is the same answer to the same
    // question, so it reuses the same path: name + description + three
    // em-dashes. No new layout, no error card, and the route still cannot 500.
    //
    // Phase 237 FACT-02: the gate is `analyticsHold`, the factsheet resolve stage's own three
    // refusals (not a terminal success and not a held re-run; a terminal row whose derive
    // prestamp left no bound snapshot; a composite while updating). It admits a terminal success
    // exactly as before and ALSO a pending or computing row over a stored success result, so a
    // re-run keeps the last success's figures on the card with the Updating line, instead of
    // the three dashes. A failed row, and a re-run with no stored result, are still never
    // admitted, so a dead run's track is still never recomputed here (STALE-01 stands).
    hold = analyticsHold(analytics);
    // Two points is the floor for any of the three metrics to mean anything
    // (computeOgHeadline returns NaN — the "—" sentinel — for a figure it cannot
    // support).
    // Phase 169.4.1 OGSHARPE (SC4, D-10, D-25): the stored scalars travel with
    // the status, so a rankable row shows its PERSISTED figures, the values the
    // factsheet shows (164.6.6.3.3 D-06), with CAGR's two named exceptions
    // (computeOgHeadline's docblock); only a key the embed did not carry falls
    // back to the computation, and a stored null hides.
    if (hold.admitted && rows.length >= 2) {
      // SFH-R2-01: the embed row itself, so a key PostgREST did not answer is
      // ABSENT from it (the page's `missing_keys` gate reads presence), not
      // undefined-valued as a picked literal would make it.
      // Phase 237: `hold.updating` is the fourth argument, so the three inner gates read the
      // stored result of a held re-run exactly as the factsheet's resolve stage does.
      // Phase 243 DBACC-01: `metrics_json_by_basis` is the admin alias rebuild, never an anon column read.
      ({ sharpe, cagr, maxDd } = computeOgHeadline(
        rows,
        data?.asset_class,
        analytics ? { ...analytics, metrics_json_by_basis: byBasis } : analytics,
        hold.updating,
      ));
      figuresRendered = true;
      // Phase 194.1 plan 06 (B3; 194 D-04 as superseded by D-15, D-13, 2026-11-08): the verdict is
      // the strategy's TOTAL record, from the stored alias scalars and never `rows.length` (the
      // resolved series is capped), exactly as the factsheet strip reads it. Withheld: Sharpe and
      // CAGR take the card's own dash (NaN), Max DD is untouched, and the line gives the reason.
      // Cleared but under one year: every KPI prints and the line is the marker sentence, which
      // names no figure the card does not show (so it is drawn only while Sharpe or CAGR prints).
      // A full or unknown record draws no line. This is inside the try: a failure here cannot 500.
      // Phase 252: skipped for an options book, whose reason line (below) must never be
      // overwritten by the record line.
      if (!optionsBook) {
        const record = recordFromScalars(analytics, data?.asset_class);
        const state = gateAnnualized(record);
        if (state === "withheld") {
          sharpe = NaN;
          cagr = NaN;
          figureNote = withheldReason("record", record);
        } else if (state === "short" && record.spanDays != null && (Number.isFinite(sharpe) || Number.isFinite(cagr))) {
          figureNote = shortTrackMarkerTitle(record.spanDays);
        }
      }
    }
    if (optionsBook) figureNote = OPTIONS_CASH_WALLET_PHRASES.card;
  } catch (err) {
    failed = true;
    reportOgFailure("compute", id, err);
  }

  // CAGR: signed, tone from the rounded value. Max DD: unsigned, and only a real
  // (rounded below zero) drawdown is `neg`; a drawdown is never "good", so it has
  // no positive tone. NaN and rounded zeros carry no tone (D-07).
  const cagrTone = percentTone(cagr, 1);
  const maxDdTone = percentTone(maxDd, 2);

  let fonts: CardFont[] | undefined;
  try {
    fonts = await loadCardFonts();
  } catch (err) {
    failed = true;
    reportOgFailure("fonts", id, err);
  }

  const source = sourceTier(trustTier, composite);
  const response = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#F8F9FA",
          padding: 64,
          display: "flex",
          flexDirection: "column",
          fontFamily: "DM Sans",
          color: "#1A1A2E",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 32 }}>
          <div style={{ fontSize: 18, letterSpacing: 4, textTransform: "uppercase", color: "#64748B", fontFamily: "Geist Mono" }}>
            {unit == null
              ? "Quantalyze · Institutional Factsheet"
              : `Quantalyze · Institutional Factsheet · Returns in ${unit}`}
          </div>
          {source && <TierPill tier={source} />}
        </div>
        <div
          style={{
            marginTop: 28,
            fontSize: nameFontSize(name),
            lineHeight: 1.05,
            fontFamily: "Instrument Serif",
            display: "block",
            lineClamp: 2,
          }}
        >
          {name}
        </div>
        {description && (
          <div style={{ marginTop: 16, fontSize: 22, lineHeight: 1.3, color: "#4A5568", maxWidth: 1000 }}>
            {description}
          </div>
        )}
        <div style={{ marginTop: 48, display: "flex", gap: 56 }}>
          <Stat label="Sharpe" value={formatRatio(sharpe, 2)} />
          <Stat
            label={withUnit("CAGR", unit)}
            value={formatSignedPercent(cagr, 1)}
            tone={cagrTone === "positive" ? "pos" : cagrTone === "negative" ? "neg" : undefined}
          />
          <Stat
            label="Max DD"
            value={formatUnsignedPercent(maxDd, 2)}
            tone={maxDdTone === "negative" ? "neg" : undefined}
          />
        </div>
        {figureNote && (
          <div style={{ marginTop: 24, fontSize: 20, color: "#64748B" }}>{figureNote}</div>
        )}
        {/* Phase 256 plan 08 (UI-SPEC E): one note line under the CAGR block, the figureNote style, 8 under a
            figureNote and 24 when there is none. Present only for a switched strategy. */}
        {switchNote && (
          <div style={{ marginTop: figureNote ? 8 : 24, fontSize: 20, color: "#64748B" }}>{switchNote}</div>
        )}
        {/* Phase 237 FACT-02 (UI-SPEC S5): directly under the stat row, after the figureNote when
            both render (the factsheet header's order). Only while a held re-run's figures are drawn. */}
        {hold.updating && figuresRendered && (
          <div style={{ marginTop: figureNote || switchNote ? 8 : 24, fontSize: 20, color: "#64748B" }}>
            {ANALYTICS_UPDATING_LINE}
          </div>
        )}
        <div style={{ marginTop: "auto", paddingTop: 20, borderTop: "1px solid #E2E8F0", fontSize: 18, color: "#64748B" }}>
          quantalyze.xyz
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts },
  );
  // Cache ladder (Phase 237 CACHE-01, phase agent ruling 1, 2026-11-23):
  //   failed, genuine not-found, or no figures rendered  -> FAILURE_CACHE_CONTROL (no-store)
  //   a held re-run with figures (the Updating line)     -> SHORT_CACHE_CONTROL (60 s, no SWR)
  //   a rendered terminal card                           -> LONG_CACHE_CONTROL
  // The long cache amortises a card over many unfurl hits (LinkedIn, Slack and Twitter each fetch
  // on share): 1h browser TTL + 24h CDN TTL with stale-while-revalidate. It is only safe for a
  // card whose content is final. A not-found card and a figure-less card are the opposite: a
  // strategy published, or computed, after its first unfurl must show its real card on the VERY
  // NEXT request, which no TTL can promise, so neither is stored by any cache. The held re-run
  // card (the last success's figures plus the Updating line) is short-cached: it is true while the
  // run is in flight, and the line must clear within a minute of the run finishing, which the
  // long cache and its stale-while-revalidate could not promise.
  // SFH-02: a card rendered from a failed read or a failed compute is no-store as before.
  // One not-found boolean covers the malformed, unknown and unpublished ids, so the three send
  // the IDENTICAL header and card and the response is no existence oracle (T-170.3-01).
  const notFound = data === null && !failed;
  response.headers.set(
    "Cache-Control",
    failed || notFound || !figuresRendered
      ? FAILURE_CACHE_CONTROL
      : hold.updating
        ? SHORT_CACHE_CONTROL
        : LONG_CACHE_CONTROL,
  );
  return response;
}

/** The factsheet header's trust pill (`TrustTierLabel`), drawn for the card. */
function TierPill({ tier }: { tier: ProvenanceTier }) {
  const token = TRUST_TIER_TOKENS[tier];
  return (
    <div
      style={{
        flexShrink: 0,
        padding: "6px 14px",
        borderRadius: 4,
        border: `1px solid ${token.border}`,
        background: token.fill,
        color: token.text,
        fontSize: 20,
      }}
    >
      {token.label}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "pos" | "neg" }) {
  const color = tone === "pos" ? "#15803D" : tone === "neg" ? "#DC2626" : "#1A1A2E";
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ fontSize: 16, letterSpacing: 3, textTransform: "uppercase", color: "#64748B", fontFamily: "Geist Mono" }}>
        {label}
      </div>
      <div style={{ marginTop: 8, fontSize: 56, color, fontFamily: "Geist Mono" }}>
        {value}
      </div>
    </div>
  );
}
