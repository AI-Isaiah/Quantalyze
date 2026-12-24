/**
 * eslint-plugin-quantalyze — local ESLint rules enforcing the by-construction
 * invariants the cross-cutting refactor program (B1–B25) closed via a single
 * source of truth. Each rule is the EDIT-TIME backstop pointing offenders at
 * the canonical helper.
 *
 * B25 is the capstone that creates this plugin. It ships only the genuine
 * AST-rule delta (rules a grep test can't do well, whose runtime SoT is
 * already shipped). Future batches add their rules here:
 *   - B9  no-passthrough-on-ipc           (LANDED — bans Zod .passthrough()/.catchall())
 *   - B14 no-raw-staleness-derivation     (LANDED — bans raw last_sync_at vs cutoff; route via deriveSyncFreshness)
 *   - DS-04 no-raw-font-px                (LANDED — bans raw px font-size; route to fluid --text-* tiers)
 *   - DS-04 no-rem-less-clamp             (LANDED — bans a rem-less clamp() preferred term in CSS strings)
 *   - SEAM-01 no-raw-analytics-fetch      (LANDED — Phase 140; bans a raw fetch of the
 *                                          analytics base URL outside resilientFetch)
 *   - SEAMRIM-11 no-unchecked-supabase-read (LANDED — Phase 140.4; bans an awaited
 *                                          PostgREST read destructured for data/count
 *                                          without binding `error`, in BOTH the object
 *                                          and Promise.all array forms. SCOPED, not
 *                                          repo-wide: the baseline is dirty — see the
 *                                          eslint.config.mjs block for the predicate
 *                                          and the ratchet)
 *   - 312 no-undefined-design-token      (LANDED — Phase 312; a colour class or CSS variable
 *                                          that names no token draws nothing. Tailwind,
 *                                          compiled on globals.css, is the oracle)
 *   - B17 labeled-metric-consumption      (after B17 ships its runtime half)
 *
 * See .planning/audit-2026-05-07/B25-PLAN.md for the honesty-gate inventory
 * (which classes are already type-enforced and deliberately have NO rule here).
 */
import noRawLocalstorage from "./rules/no-raw-localstorage.mjs";
import noRawPublishedPredicate from "./rules/no-raw-published-predicate.mjs";
import noOwnerOrOnAdminClient from "./rules/no-owner-or-on-admin-client.mjs";
import noRawRetryAfterParse from "./rules/no-raw-retry-after-parse.mjs";
import noPassthroughOnIpc from "./rules/no-passthrough-on-ipc.mjs";
import noRawStalenessDerivation from "./rules/no-raw-staleness-derivation.mjs";
import noRawFontPx from "./rules/no-raw-font-px.mjs";
import noRemLessClamp from "./rules/no-rem-less-clamp.mjs";
import noRawAnalyticsFetch from "./rules/no-raw-analytics-fetch.mjs";
import noUncheckedSupabaseRead from "./rules/no-unchecked-supabase-read.mjs";
import noUndefinedDesignToken from "./rules/no-undefined-design-token.mjs";

const plugin = {
  meta: { name: "eslint-plugin-quantalyze", version: "0.1.0" },
  rules: {
    "no-raw-localstorage": noRawLocalstorage,
    "no-raw-published-predicate": noRawPublishedPredicate,
    "no-owner-or-on-admin-client": noOwnerOrOnAdminClient,
    "no-raw-retry-after-parse": noRawRetryAfterParse,
    "no-passthrough-on-ipc": noPassthroughOnIpc,
    "no-raw-staleness-derivation": noRawStalenessDerivation,
    "no-raw-font-px": noRawFontPx,
    "no-rem-less-clamp": noRemLessClamp,
    "no-raw-analytics-fetch": noRawAnalyticsFetch,
    "no-unchecked-supabase-read": noUncheckedSupabaseRead,
    "no-undefined-design-token": noUndefinedDesignToken,
  },
};

export default plugin;
