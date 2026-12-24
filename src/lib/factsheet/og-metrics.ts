import { annualizationPeriods, calendarYears } from "@/lib/closed-sets";
import { SD_DDOF } from "@/lib/figure-conventions";
import { sharpe as sharpeRatio } from "@/lib/return-stats";
import { effectiveDataQualityFlags } from "@/lib/stored-analytics-result";
import {
  headlineVerdict,
  isStoredResultReadable,
  storedCashHeadlineGate,
} from "@/lib/factsheet/headline-basis";

/**
 * Headline metrics for the dynamic OG factsheet card, extracted verbatim from
 * the inline computation that used to live in
 * `src/app/api/og/factsheet/[id]/route.tsx` so it is unit-testable in isolation.
 *
 * Contract:
 *  - Sharpe has NO card-only observation floor (Phase 164.6.6.3.3, D-06: "the
 *    card equals the factsheet"). Any minimum-history rule belongs in compute, so
 *    the card and the page cannot disagree about the same row. A series with no
 *    dispersion still has no Sharpe (`return-stats`), and that NaN is "—".
 *  - Sharpe rides the FREQUENCY clock: annualized on the strategy's asset-class
 *    basis (√365 crypto / √252 traditional) via `annualizationPeriods`. #597.
 *  - CAGR rides the CALENDAR clock (whole days first to last date / 365, asset-class-invariant).
 *    A STORED CAGR prints at any span, as on the factsheet strip, and is subject to
 *    E2 (below) and to nothing else. A CAGR the card COMPUTES (the embed did not
 *    carry the key) needs a positive calendar span and a positive cumulative growth
 *    (`Math.pow` of a non-positive base is undefined, B10) and must come out
 *    finite; otherwise NaN. Whether the record is long enough to show annualized
 *    figures at all is the route's call (the total-record gate, 194 D-15), not this
 *    helper's.
 *  - maxDd is the peak-to-trough drawdown over the finite-value series, measured
 *    on at least two finite values; fewer is NaN, never a measured-looking 0.
 *  - NaN is the sentinel the card renders as "—" (hide). All three default to NaN.
 *
 * `date` is typed `unknown` because the source is a raw JSONB `daily_returns`
 * row: the calendar span is derived only from rows whose `date` is genuinely a
 * string (the `typeof` guard below), so a numeric/absent date is silently
 * excluded from the CAGR span rather than coerced — byte-identical to the route.
 *
 * Phase 169.4.1 OGSHARPE (SC4, D-10, D-25: "calculate Sharpe once; every page
 * reads it"): `persisted` is the analytics row's stored `sharpe` / `cagr` /
 * `max_drawdown` with its `computation_status`. For a RANKABLE row
 * (`isRankableAnalyticsRow`, the predicate the factsheet headline and the lists
 * gate on) each stored figure replaces the computed one, so the card shows the
 * value every other surface shows. Per figure: a key PRESENT with a finite number
 * is used; PRESENT with null (or anything non-finite) hides (NaN), never the
 * recomputed value; ABSENT (undefined, a caller that did not project it) keeps the
 * computed value. A non-rankable row is never read (a failed run leaves the
 * previous run's scalars behind), and the shared `sharpe(...)` below stays the
 * only Sharpe computation.
 *
 * Phase 164.6.6.3.3 (D-03, D-06): a chain-broken row with no valid
 * `data_quality_flags.headline_since` is a LEGACY mixed-basis row. The factsheet
 * read path withholds all seven of its stored scalars (`readHeadlineBasis`,
 * "Withheld"), so the card, which shows exactly the factsheet's value, withholds
 * the three it prints: Sharpe, Max DD and CAGR are all NaN, never the computed
 * value in their place. A Dated row (valid `headline_since`) shows its stored
 * Sharpe and Max DD, as the strip does.
 *
 * 194.1 plan 06 (2026-11-08; census B3, 194 D-15): E1, the card's own sub-year CAGR
 * rule, was dropped. Above D-15's minimum every KPI shows, CAGR included, so the card
 * no longer second-guesses a stored CAGR by its calendar span.
 *
 * The card keeps exactly one NAMED CAGR difference from the factsheet (D-11), and
 * the parity test (`route.stored-parity.test.tsx`) enumerates it:
 *  - E2 (169.4.1 review round 1, CR-01 / SFH-01, the D-46 chain-broken rule): the
 *    stored CAGR can cover a SHORTER span than the card's resolved series, which
 *    covers the whole record. The analytics service annualizes it over the suffix
 *    after the last interior TWR chain break only, however short that suffix is,
 *    and flags it through `data_quality_flags`. So when the row carries
 *    `twr_chain_broken: true` (or `insufficient_window: true`, a suffix under 90
 *    days) the card HIDES the stored CAGR. The factsheet shows the same figure
 *    with a "headline covers from <date>" caveat; the card has no room for that
 *    caveat. Sharpe and max drawdown are unaffected, and a computed CAGR (stored
 *    key absent) covers the full series, so the flags do not apply to it.
 *
 */
export type OgPersistedScalars = {
  sharpe?: unknown;
  cagr?: unknown;
  max_drawdown?: unknown;
  computation_status?: unknown;
  /** `strategy_analytics.data_quality_flags` (JSONB); read the same way as
   *  `composite-read-path.ts` does, `=== true` per flag. */
  data_quality_flags?: unknown;
  /** `strategy_analytics.computed_at`. Phase 237: binds a `last_success_snapshot` inside
   *  `data_quality_flags` to the success that stored the numbers (`effectiveDataQualityFlags`). */
  computed_at?: unknown;
  /** `strategy_analytics.metrics_json_by_basis` (JSONB). SFH-R2-01: with the seven
   *  stored headline keys (`cumulative_return`, `volatility`, `max_drawdown`, `cagr`,
   *  `sharpe`, `sortino`, `calmar`) it lets the card ask the page's own question,
   *  `storedCashHeadlineGate`: is the stored cash headline applicable? The embed's
   *  keys are carried as PostgREST answered them: a key the select did not project
   *  is ABSENT, not undefined-valued. */
  metrics_json_by_basis?: unknown;
  cumulative_return?: unknown;
  volatility?: unknown;
  sortino?: unknown;
  calmar?: unknown;
};

export function computeOgHeadline(
  rows: ReadonlyArray<{ date: unknown; value: number }>,
  assetClass: string | null | undefined,
  persisted?: OgPersistedScalars | null,
  // Phase 237 FACT-02: true only for a held re-run (`analyticsHold(row).updating`), a pending or
  // computing row over a stored success result. Same default idiom as `storedCashHeadlineGate`.
  // It changes WHETHER the stored result is read, never which figures a gate shows: the three
  // inner gates below all take it, so a Dated or Withheld row prints the dashes the factsheet prints.
  recomputeOverStoredResult = false,
): { sharpe: number; cagr: number; maxDd: number } {
  let sharpe = NaN;
  let cagr = NaN;
  let maxDd = NaN;

  const status = persisted?.computation_status;
  const stored = isStoredResultReadable(status, recomputeOverStoredResult) ? persisted : undefined;
  // D-03 / SFH-R2-01: the verdict is the page's own (`headlineVerdict`, the call
  // `applyHeadlineBasis` makes), fed the page's own applicability gate
  // (`storedCashHeadlineGate`) and the flags of the row as it is, whether or not it
  // is rankable. A chain-broken row is Withheld when its stored headline carries no
  // valid `headline_since` OR is not applicable to the page at all (not rankable, a
  // raw `cash_settlement` object, unprojected keys): the card would otherwise
  // compute its figures from the whole-record series across the break. The factsheet
  // withholds the seven stored scalars, so the card withholds the three it prints.
  const gate = storedCashHeadlineGate(
    persisted,
    persisted?.metrics_json_by_basis,
    status,
    recomputeOverStoredResult,
  );
  // Phase 237 FACT-02: the verdict and E2 both read the EFFECTIVE flags, the ones that belong to
  // the numbers the row stores. Inside the derive hop's prestamp window a held row's live flags
  // are the new run's, so a chain break or a short window the LAST SUCCESS carried would be missed.
  // The raw blob is not exposed: the response is a PNG.
  if (headlineVerdict(effectiveDataQualityFlags(persisted).flags, gate, status).kind === "withheld") {
    return { sharpe, cagr, maxDd };
  }
  // E2 (CR-01): the stored CAGR's own span may be a post-chain-break suffix the
  // card's full-series span cannot see (docblock above). Hide rather than show it.
  const dqf = effectiveDataQualityFlags(stored).flags as
    | { insufficient_window?: unknown; twr_chain_broken?: unknown }
    | null
    | undefined;
  const storedCagrCoversSuffixOnly =
    dqf?.twr_chain_broken === true || dqf?.insufficient_window === true;

  // Keep date+value together so the CAGR calendar span is derived from the SAME
  // finite-value rows that feed the risk metrics — a value-only filter would
  // desync the date axis.
  const finite = rows.filter(r => Number.isFinite(r.value));
  const values = finite.map(r => r.value);

  // #597 — risk metrics ride the FREQUENCY clock: annualize the headline
  // Sharpe on the strategy's asset-class basis (√365 crypto / √252
  // traditional). CAGR has no periods-per-year knob — it rides the CALENDAR
  // clock (whole days first to last date / 365) and is asset-class-invariant.
  // Matches the stored CAGR in metrics.py (TWR-05; F-5 / Q1).
  const periodsPerYear = annualizationPeriods(assetClass);
  // Sample sd (F-5) through the shared module: a residue sd (a compounding
  // constant yield) is no dispersion, so the card hides the Sharpe exactly as
  // for an all-zero series (Phase 166.1 D-07). NaN is the card's hide value.
  sharpe =
    stored?.sharpe !== undefined
      ? storedFigure(stored.sharpe)
      : (sharpeRatio(values, { periodsPerYear, ddof: SD_DDOF }) ?? NaN);

  let cum = 1;
  let peak = 1;
  let dd = 0;
  for (const r of values) {
    cum *= 1 + r;
    if (cum > peak) peak = cum;
    const cur = cum / peak - 1;
    if (cur < dd) dd = cur;
  }
  // A drawdown needs at least two observations to be a measurement; fewer is no
  // measurement, not a flat 0.
  maxDd =
    stored?.max_drawdown !== undefined ? storedFigure(stored.max_drawdown) : values.length >= 2 ? dd : NaN;

  // CAGR. A STORED CAGR prints at any span (194.1: E1 dropped) and is subject to E2
  // only; whatever the series' own cumulative growth, the stored figure never passes
  // through it (B10). The computed fallback rides the CALENDAR span, not the
  // observation count, and needs a positive span.
  if (stored?.cagr !== undefined) {
    cagr = storedCagrCoversSuffixOnly ? NaN : storedFigure(stored.cagr);
  } else {
    const times = finite
      .map(r => (typeof r.date === "string" ? Date.parse(r.date) : NaN))
      .filter(t => Number.isFinite(t));
    if (times.length >= 2) {
      const years = calendarYears(Math.min(...times), Math.max(...times));
      // A zero span divides by zero. A day below -100% has no CAGR; one of exactly -100% is a
      // CAGR of -100%, as on the factsheet (`compute`, D-51).
      if (years > 0 && values.every((r) => r >= -1)) {
        const computed = Math.pow(cum, 1 / years) - 1;
        cagr = Number.isFinite(computed) ? computed : NaN;
      }
    }
  }

  return { sharpe, cagr, maxDd };
}

/**
 * Phase 194.1 plan 06 (2026-11-08): the version of the card's figure rules, carried by the
 * factsheet's published OG URL (`?v=`). Bump it whenever the card's figure rules change, so
 * the CDN and the unfurlers' own caches, which key a card by URL, are not answered under the
 * new URL with a card rendered under the old rules. The route NEVER reads it: it only moves
 * which cache entry answers.
 *
 * 2026-11-23, "3" (Phase 237 FACT-02, the held figure rule): the card now shows a held re-run's
 * last computed figures with the Updating line, reads unit, curve and headline verdict through the
 * effective flags, and prints dashes for a terminal row with an unbound derive prestamp. A card
 * cached under "2" carries the old figure rules and is not answered under the new URL.
 *
 * 2026-11-25, "4" (Phase 236 FIGUREMATH): the card's computed CAGR, Calmar and Sharpe moved (the
 * 365-day year over whole days, and the sample sd). A rendered terminal card is cached for 24 h
 * at the CDN plus 7 days of stale-while-revalidate (`LONG_CACHE_CONTROL` in the OG route), which
 * is far longer than the day the rule allows, so a card cached under "3" would keep the old
 * figures. It is not answered under the new URL.
 *
 * 2026-12-23, "5" (Phase 314 PUBLICFACE): the card prints the strategy's own trust tier. A card
 * cached under "4" says "verified" whatever the strategy is, and is not answered under the new URL.
 */
export const OG_CARD_VERSION = "5";

/** A stored figure as the card renders it: a finite number, else NaN ("—"),
 *  the same rule as the factsheet's strict overlay (`overlayBasisScalars`). */
function storedFigure(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : NaN;
}
