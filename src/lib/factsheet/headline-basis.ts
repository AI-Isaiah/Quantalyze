/**
 * Phase 164.6.6.3.3 FACTSHEETTRUTH (D-01 note payload, D-03) — which span does a
 * stored factsheet headline cover, and why did the return chain break?
 *
 * One marker decides it. A chain-broken row (`data_quality_flags.twr_chain_broken
 * === true`) either carries `headline_since`, the first day of the one span its
 * seven stored scalars were computed over (the headline is "Dated"), or it does
 * not, in which case it is a legacy row whose stored numbers mix two bases and
 * cannot be shown to cover any one span (the headline is "Withheld", D-03).
 * RESEARCH 1.6: there is no stored placeholder to detect by value, so the marker
 * is the only honest discriminator.
 *
 * PURE and client-safe on purpose: no `server-only` import. The read path
 * (`composite-read-path.ts`) calls {@link readHeadlineBasis}; the factsheet
 * render and the OG card import {@link joinGuardPhrases} to turn the closed
 * {@link GuardReason} set into public text (UI-SPEC §1.2). Flag names, balance
 * magnitudes and job vocabulary never leave this module.
 */

import { isComputedAnalytics, isRecomputeOverStoredResult } from "@/lib/closed-sets";
import { BASIS_KPI_MAP } from "./basis-metrics";

/**
 * The closed set of reasons a guard flag can put on a public page.
 *
 * Phase 164.6.6.2.3 FLOWTIMING (D-05, D-14): the flow-dominance reason is
 * retired. A deposit or withdrawal, however large, no longer drops a day's
 * return, so no page names it. Stored rows keep the retired guard flag until
 * the recompute rewrites them; it is ignored here by construction, because it
 * is no longer a row of {@link GUARD_FLAGS}.
 */
export type GuardReason = "negative_nav" | "dust_nav" | "pnl_dominated";

/**
 * Flag-to-reason table, in the UI-SPEC §1.2 order. That order is also the order
 * the reasons are joined in, so a reader never sees them permuted.
 */
const GUARD_FLAGS = [
  ["negative_nav_guard", "negative_nav"],
  ["dust_nav_guard", "dust_nav"],
  // 188 D-02, D-04: a realized-era day measured against a near-empty account breaks the chain
  // (`tiny_base_guard`, `NAV_TWR_GUARD_KEYS` in nav_twr.py). It reuses the near-zero-balance
  // phrase ON PURPOSE: no new headline copy (167.1.2.1.1 D-04). Two flags now map to one
  // reason, which is why `readHeadlineBasis` keeps each reason once. The row sits beside the
  // `dust_nav_guard` row it shares a reason with, so the first occurrence keeps the UI-SPEC
  // order (negative, near-zero, one-day) when all three guards fire.
  ["tiny_base_guard", "dust_nav"],
  ["pnl_dominated_guard", "pnl_dominated"],
] as const satisfies ReadonlyArray<readonly [string, GuardReason]>;

/**
 * The only text a guard reason ever becomes (UI-SPEC §1.2, verbatim). A new
 * {@link GuardReason} with no phrase is a compile error.
 */
export const GUARD_REASON_PHRASES = {
  negative_nav: "a zero or negative account balance",
  dust_nav: "a near-zero account balance",
  pnl_dominated: "a one-day gain or loss larger than the balance",
} as const satisfies Record<GuardReason, string>;

/** The phrase when the break has none of the three named causes. */
const NO_REASON_PHRASE = "a break in the return chain";

/**
 * UI-SPEC §1.2 join rule `{R}`: phrases in table order; one stands alone, two
 * are joined with " and ", three with ", " and a final " and ". No
 * reasons at all is {@link NO_REASON_PHRASE}.
 */
export function joinGuardPhrases(reasons: ReadonlyArray<GuardReason>): string {
  // A cached payload built before the retired reason left the table (164.6.6.2.3,
  // D-14) can still carry it in `headlineGuardReasons` for the cache TTL. The type
  // says it cannot, the data can; a reason with no phrase is dropped, never printed
  // as "undefined".
  const phrases: string[] = reasons.map((r): string | undefined => GUARD_REASON_PHRASES[r]).filter((p) => p !== undefined);
  if (phrases.length === 0) return NO_REASON_PHRASE;
  if (phrases.length === 1) return phrases[0];
  return `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A real calendar date in strict `YYYY-MM-DD` form. The shape check alone would
 * accept 2026-02-30; the `Date.UTC` round-trip rejects it.
 */
function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

export interface HeadlineBasis {
  /** `twr_chain_broken === true`, strictly. */
  twrChainBroken: boolean;
  /** The first day of the covered span; only on a chain-broken row, only when valid. */
  headlineSince: string | null;
  /** The guard reasons, in table order; empty on a clean row. */
  reasons: GuardReason[];
  /** Chain-broken with no valid `headline_since`: the stored scalars must not be shown. */
  withheld: boolean;
}

/**
 * Read a row's `data_quality_flags` into its {@link HeadlineBasis}. Every flag is
 * strict `=== true` (a string "true" or 1 never counts, T-92-05), and a
 * malformed `headline_since` is treated exactly as an absent one (UI-SPEC §1.2):
 * it makes the row Withheld, never an undated note.
 */
export function readHeadlineBasis(dqf: unknown): HeadlineBasis {
  const flags: Record<string, unknown> =
    dqf !== null && typeof dqf === "object" && !Array.isArray(dqf) ? (dqf as Record<string, unknown>) : {};
  const twrChainBroken = flags.twr_chain_broken === true;
  if (!twrChainBroken) {
    return { twrChainBroken: false, headlineSince: null, reasons: [], withheld: false };
  }
  const headlineSince = isValidIsoDate(flags.headline_since) ? flags.headline_since : null;
  // Each reason once, in table order of first occurrence (188 D-02: `dust_nav_guard` and
  // `tiny_base_guard` both map to `dust_nav`, and a phrase must never be named twice).
  const reasons = [
    ...new Set(GUARD_FLAGS.filter(([flag]) => flags[flag] === true).map(([, reason]) => reason)),
  ];
  return { twrChainBroken: true, headlineSince, reasons, withheld: headlineSince === null };
}

/**
 * Phase 252 DERIBITOPTIONS — the value of `data_quality_flags.mtm_gated_reason` that
 * says a composite holds an options book whose return series is measured on the
 * CASH wallet, which leaves out the market value of open option positions. Its
 * producer is `MTM_REASON_OPTIONS` in `analytics-service/services/stitch_composite.py`,
 * stamped by `run_stitch_composite_job` when a member has option activity. A vitest
 * pins the pair across the two languages (plan 252-05 adds it).
 */
export const OPTIONS_CASH_WALLET_REASON = "unsmoothed_options_book";

/**
 * Strict equality, nothing else: no trim, no case fold, no prefix match. The flag is
 * an untrusted JSONB value, so a case variant, a padded string, a boolean, an array
 * or null is NOT the reason (T-252-01).
 */
export function isOptionsCashWalletReason(value: unknown): boolean {
  return value === OPTIONS_CASH_WALLET_REASON;
}

/**
 * The ONE owner of the options-book trigger. Every surface (the verdict, the read
 * path, the card, the list gates) asks this and never compares the string itself.
 * It takes the raw `data_quality_flags` blob with the same record-or-null guard
 * {@link readHeadlineBasis} applies, so a non-object blob is simply "not the book".
 * There is no numeric input: it never looks at a figure, a balance or a threshold.
 */
export function isOptionsCashWalletBook(dqf: unknown): boolean {
  if (dqf === null || typeof dqf !== "object" || Array.isArray(dqf)) return false;
  return isOptionsCashWalletReason((dqf as Record<string, unknown>).mtm_gated_reason);
}

/**
 * Phase 252 G252-MTM-PROMOTION (plan 10) — the key and value of the marker the producer stores on a
 * PROMOTED composite: `data_quality_flags.headline_basis = "smoothed_mtm"`. It says the row's stored
 * top-level headline is measured on the smoothed mark-to-market basis, not the cash wallet. Producer:
 * `HEADLINE_BASIS_FLAG` / `HEADLINE_BASIS_SMOOTHED` in `analytics-service/services/stitch_composite.py`
 * (plan 252-09); a census arm pins the pair across the two languages.
 */
export const HEADLINE_BASIS_FLAG = "headline_basis";
export const HEADLINE_BASIS_SMOOTHED = "smoothed_mtm";

/**
 * The ONE owner of the promoted-row trigger, beside {@link isOptionsCashWalletBook}. Per the
 * 2026-11-25 founder ruling ("... switch the headline to it only if it actually works for these
 * keys") plan 252-09 stores the smoothed result as an option-active composite's headline when it
 * does. Same record-or-null guard and strict `===` as the reason: no trim, no case fold, so an
 * untrusted JSONB marker (a case variant, a padded string, a boolean, an array, null) is NOT a
 * promoted row.
 *
 * **The reason always wins.** A row carrying both the marker and `mtm_gated_reason` is withheld
 * everywhere exactly as at wave 1, so a half-written or stale producer state can never publish a
 * smoothed headline the producer disowned.
 *
 * It is deliberately NOT folded into {@link headlineVerdict}: the OG card and the single-key arm call
 * `headlineVerdict` on the TOP-LEVEL headline, which on a promoted row IS the smoothed result and
 * must not be withheld. Only the factsheet's CASH by-basis object is the cash-wallet artefact the
 * withhold names, and only the composite read path asks this.
 */
export function isSmoothedHeadlineRow(dqf: unknown): boolean {
  if (dqf === null || typeof dqf !== "object" || Array.isArray(dqf)) return false;
  if (isOptionsCashWalletBook(dqf)) return false;
  return (dqf as Record<string, unknown>)[HEADLINE_BASIS_FLAG] === HEADLINE_BASIS_SMOOTHED;
}

/** The withhold cause the options-book verdict carries (see {@link HeadlineWithholdCause}). */
export const OPTIONS_CASH_WALLET_CAUSE = "options_cash_wallet";

/** Where the options-book sentence prints: headline strip and Main Metrics, a rail panel, a selected range, the share card. */
export type OptionsCashWalletSlot = "headline" | "panel" | "range" | "card";

/**
 * The only text the options-book cause ever becomes. A slot with no sentence is a
 * compile error. The sentences name the reason a reader can act on and never a flag,
 * a job, a balance or a chain break (T-252-04).
 */
export const OPTIONS_CASH_WALLET_PHRASES = {
  headline:
    "Headline figures withheld: this strategy trades options, and these figures are measured on the cash wallet, which leaves out the market value of open option positions.",
  panel:
    "Withheld with the headline figures, which are measured on the cash wallet and leave out the market value of open option positions.",
  range:
    "Figures for this range are withheld with the headline figures, which are measured on the cash wallet and leave out the market value of open option positions.",
  card: "Figures withheld: measured on the cash wallet, which leaves out open option positions.",
} as const satisfies Record<OptionsCashWalletSlot, string>;

/**
 * Phase 164.6.6.3.3 round 2 (SFH-R2-01, D-03, D-06) — the ONE decision about a
 * row's headline, shared by the factsheet read path
 * (`composite-read-path.ts` `applyHeadlineBasis`, reached by
 * `readSingleKeyBasisOpts`) and the OG share card (`og-metrics.ts`
 * `computeOgHeadline`), so the card and the page cannot disagree about the same
 * row.
 *
 * A stored cash headline is "applicable" when the page can overlay it
 * ({@link storedCashHeadlineGate}). The verdict:
 *   - not chain-broken            -> `clean`;
 *   - chain-broken, applicable, valid `headline_since` -> `dated` (the stored
 *     figures cover one span, from `since`);
 *   - chain-broken, applicable, no valid `headline_since` -> `withheld` (D-03,
 *     a legacy mixed-basis row);
 *   - chain-broken, NOT applicable -> `withheld`. There is no stored headline for a
 *     date to describe, and the surface would otherwise compute its figures from
 *     the whole-record series, which compounds across the very break the flag
 *     names (SFH-01 on the page, SFH-R2-01 on the card).
 *
 * D-14 (founder, review round 2 R2-03): a Withheld verdict also carries its
 * {@link HeadlineWithholdCause}, so the page can say WHY without contradicting
 * a status it already shows. The card ignores the cause (NaN in every case).
 *   - `recomputing`: the stored headline is not applicable because the analytics
 *     row is `computing` or `pending` (the previous run's scalars are not shown);
 *   - `failed`: the row is `failed`; the page's existing "couldn't be computed"
 *     status line is the one cause on screen;
 *   - `unmeasured`: everything else, which keeps the original Withheld sentence:
 *     a chain-broken row with no valid `headline_since` (checked FIRST, so it
 *     stays `unmeasured` while computing or failed), and the `no_row`,
 *     `raw_cash_settlement` and `missing_keys` refusals, which D-14 does not cover.
 *
 * Phase 252 DERIBITOPTIONS (founder ruling 2026-11-25, "Withhold first, then MTM"):
 *   - `options_cash_wallet`: the row's `mtm_gated_reason` is the options-book reason
 *     ({@link isOptionsCashWalletBook}). This is checked FIRST, before the chain
 *     break and before the gate, for two reasons. It must beat `dated`: a Dated
 *     reading would publish the very cash-wallet figures the reason says leave out
 *     the market value of open option positions. And it must not need a chain
 *     break or an applicable gate: with a not-applicable gate the page would
 *     otherwise compute whole-record figures from the cash series, which is the
 *     artefact itself. It EXTENDS Phase 194 D-05 by one named, structural,
 *     non-numeric withhold: no magnitude, threshold or plausibility input exists
 *     anywhere in it.
 */
export type HeadlineWithholdCause = "unmeasured" | "recomputing" | "failed" | typeof OPTIONS_CASH_WALLET_CAUSE;

export type HeadlineVerdict =
  | { kind: "clean" }
  | { kind: "dated"; since: string }
  | { kind: "withheld"; cause: HeadlineWithholdCause };

export function headlineVerdict(
  dqf: unknown,
  gate: StoredCashHeadlineGate,
  computationStatus?: unknown,
): HeadlineVerdict {
  if (isOptionsCashWalletBook(dqf)) return { kind: "withheld", cause: OPTIONS_CASH_WALLET_CAUSE };
  const basis = readHeadlineBasis(dqf);
  if (!basis.twrChainBroken) return { kind: "clean" };
  if (basis.headlineSince === null) return { kind: "withheld", cause: "unmeasured" };
  if (!gate.applicable) return { kind: "withheld", cause: withholdCauseOf(gate, computationStatus) };
  return { kind: "dated", since: basis.headlineSince };
}

/**
 * The D-14 cause of a refused gate. Only `not_rankable` can be anything but
 * `unmeasured`: `no_row`, `raw_cash_settlement` and `missing_keys` are refusals
 * of the row's SHAPE, and a status beside them says nothing about why.
 */
function withholdCauseOf(
  gate: Extract<StoredCashHeadlineGate, { applicable: false }>,
  computationStatus: unknown,
): HeadlineWithholdCause {
  if (gate.reason !== "not_rankable") return "unmeasured";
  if (computationStatus === "computing" || computationStatus === "pending") return "recomputing";
  if (computationStatus === "failed") return "failed";
  return "unmeasured";
}

/**
 * Phase 190 (SC-3) — the ONE readability test every single-key inner gate asks of a
 * row's stored result: the should-read predicates for the MTM and smoothed series,
 * the MTM and smoothed toggle availability, and the stored cash headline gate.
 *
 * Without the flag it is exactly the terminal-success test, so a caller that never
 * passes it (the OG card) behaves as before. `recomputeOverStoredResult` is set only
 * by the factsheet resolve stage, after plan 03's three evidence checks admitted the
 * row (`isRecomputeOverStoredResult` adds the pending and computing statuses; a
 * failed row is never readable). One decision, passed down, so no gate reads the raw
 * status on its own.
 */
export function isStoredResultReadable(
  computationStatus: unknown,
  recomputeOverStoredResult: boolean,
): boolean {
  const status = typeof computationStatus === "string" ? computationStatus : null;
  return isComputedAnalytics(status) || isRecomputeOverStoredResult(status, recomputeOverStoredResult);
}

/** Whether a stored cash headline can be overlaid, and if not, why. */
export type StoredCashHeadlineGate =
  | { applicable: true }
  | {
      applicable: false;
      reason: "no_row" | "not_rankable" | "raw_cash_settlement" | "missing_keys";
      /** The unprojected {@link BASIS_KPI_MAP} server keys, on `missing_keys` only. */
      missing?: string[];
    };

/**
 * Whether the persisted row's seven scalars can stand as the cash headline. The
 * single owner of that structural gate: `persistedCashHeadline` (the page) builds
 * the headline only when it passes, and `computeOgHeadline` (the card) asks the
 * same question. In order: a row was passed; it is rankable (a failed or
 * computing row still carries the previous run's scalars, STALE-01); the raw
 * `metrics_json_by_basis` carries no `cash_settlement` OBJECT (a lingering
 * composite -> single key, D-10); and all seven {@link BASIS_KPI_MAP} keys are
 * projected.
 */
export function storedCashHeadlineGate(
  persistedRow: Record<string, unknown> | null | undefined,
  metricsJsonByBasis: unknown,
  computationStatus: unknown,
  recomputeOverStoredResult = false,
): StoredCashHeadlineGate {
  if (persistedRow == null) return { applicable: false, reason: "no_row" };
  if (!isStoredResultReadable(computationStatus, recomputeOverStoredResult)) {
    return { applicable: false, reason: "not_rankable" };
  }
  if (metricsJsonByBasis !== null && typeof metricsJsonByBasis === "object" && !Array.isArray(metricsJsonByBasis)) {
    const rawCash = (metricsJsonByBasis as Record<string, unknown>).cash_settlement;
    if (rawCash !== null && typeof rawCash === "object" && !Array.isArray(rawCash)) {
      return { applicable: false, reason: "raw_cash_settlement" };
    }
  }
  const missing = BASIS_KPI_MAP.filter(({ serverKey }) => !(serverKey in persistedRow)).map((k) => k.serverKey);
  if (missing.length > 0) return { applicable: false, reason: "missing_keys", missing };
  return { applicable: true };
}
