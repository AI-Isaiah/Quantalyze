// @vitest-environment node

import { describe, it, expect } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { stripCommentsPreserveLines } from "./source-scan";
import {
  CSV_RULE_LABELS,
  VENUE_WIRE_CODE_TO_VERDICT,
  VENUE_WIRE_CODES_WITHOUT_VERDICT,
} from "./wizardErrors";

/**
 * 140.5-02 / SEAMPROSE-03 — EVERY CODE THE PYTHON SERVICES ACTUALLY EMIT HAS AN
 * EXPLICIT TYPESCRIPT DISPOSITION.
 *
 * ── WHAT THIS FILE EXISTS TO STOP ───────────────────────────────────────────
 *
 * `analytics-service` mints an `error_code` on every failing key-validation
 * verdict and forwards it verbatim as a 424 `code`. TypeScript resolves it in
 * `VENUE_WIRE_CODE_TO_VERDICT`, and anything absent from that table falls
 * through to a substring cascade over the HUMAN sentence. Measured before this
 * plan, that fall-through was not a graceful degradation:
 *
 *   MISSING_SCOPE      -> UNKNOWN/500          a fixable key scope rendered as
 *                                              "we could not classify this"
 *   PERMISSION_DENIED  -> KEY_IP_ALLOWLIST/502 a server status for a caller
 *                                              fault, asserting ONE of the two
 *                                              causes the exchange named
 *   WITHDRAW_SCOPE     -> KEY_HAS_TRADING_PERMS a withdrawal-capable key told
 *                                              its problem was trading
 *
 * Each was invisible until someone replayed the real Python string by hand. A
 * code minted tomorrow would be invisible the same way. This guard makes the
 * arrival LOUD.
 *
 * ── HONEST STATEMENT OF WHAT IT IS — READ BEFORE TRUSTING IT ────────────────
 *
 * ⚠️ `VENUE_WIRE_CODE_TO_VERDICT` IS **COVERAGE-LAW ROW 2** — a hand-typed
 * roster, **PARTIAL BY CONSTRUCTION**, in those words. This guard does NOT
 * promote it to row 1 and no claim of "effective row 1" is made here. The
 * row-1 remedy is a shared `WireErrorCode` union across the two languages,
 * which this phase does not schedule. What the guard adds is strictly
 * FAIL-LOUD ARRIVAL: the POPULATION it checks against is derived from the real
 * emitters on disk, so a newly-emitted code reddens CI, by name, until someone
 * writes its disposition. A roster that cannot silently miss a new member is
 * still a roster.
 *
 * ⚠️ THE POPULATION IS DERIVED FROM THE **EMITTERS**, NOT FROM
 * `services/ingestion/adapter.py`'s closed-set enumeration. That enumeration is
 * a COMMENT. Comment-stripping it — which this guard must do, because a
 * milestone about prose has its needles inside prose more often than anywhere
 * else — yields the EMPTY SET, and a guard born on an empty population is
 * green forever while measuring nothing. It also misses
 * `services/ingestion/csv_adapter.py`'s `CSV_TOO_LARGE` and
 * `CSV_FORMAT_UNSUPPORTED`, which the comment does not list at all.
 *
 * ⚠️ DECLARED BLIND SPOT — A DYNAMIC EMITTER NO STATIC DERIVATION CAN
 * ENUMERATE. `services/ingestion/csv_adapter.py`'s CSV validation arm sets
 * `error_code=first_rule.upper() if first_rule else "CSV_VALIDATION_FAILED"`.
 * `first_rule` is a pandera rule name read out of the validation report, so the
 * family is OPEN: `COLUMN_IN_DATAFRAME`, `MONOTONIC_DATES` and every rule added
 * later are emitted codes this derivation cannot see. Their disposition is
 * BY FAMILY and is stated rather than hidden: they are CSV-surface codes,
 * rendered by the CSV route's own vocabulary through `CsvValidationEnvelope`,
 * and they never reach `classifyKeyValidationError`. The guard asserts below
 * that this site is SEEN and yields no literal, so a NEW dynamic emitter
 * appearing elsewhere reds rather than passing unnoticed.
 *
 * ⭐ 2026-11-15 (Phase 215 SC-7a, D-161-01): THE FAMILY IS NOW ENUMERATED. The
 * paragraph above stays as lineage; it described the guard before this note.
 * The dynamic emitter still yields no literal of its own, and the family it opens
 * is now named by `CSV_RULE_CODE_FAMILY` (a SIBLING of the derived population, so
 * `EXPECTED_EMITTED_CODES`, its floor and the exemption tables are untouched) and
 * by the pytest oracle `analytics-service/tests/test_csv_rule_family_oracle.py`,
 * which runs the validator. Each member has a `CSV_RULE_LABELS` key or a reasoned
 * entry in `CSV_RULE_FAMILY_EXEMPTIONS`, so a rule added to `csv_validator.py`
 * without a disposition reds by name. The blind-spot assertion below is kept as
 * is: it still guards against a second dynamic emitter elsewhere.
 */

/**
 * ⭐ Re-cut 2026-08-14 (Phase 153.7-01 / WIZFORM-02). This constant used to be
 * `SERVICES_ROOT = analytics-service/services`, and that root is the reason the
 * Phase 153 span failed WIZFORM-02: `routers/exchange.py`'s
 * `MT5_GATEWAY_UNCONFIGURED` reached a user as `code: UNKNOWN` while this guard
 * stayed green, because the scanner was not looking at `routers/` at all.
 *
 * ⛔ The boundary is "every code that can reach a user-facing surface", NOT
 * "codes emitted in a particular directory". Narrowing this back to a subtree
 * re-opens the class; the reach pin below exists to make that red by name.
 */
const ANALYTICS_ROOT = join(process.cwd(), "analytics-service");

/**
 * One recorded reason a subtree of `analytics-service/**` is NOT scanned.
 *
 * ⭐ "A guard that implies completeness it does not have is worse than none."
 * (`test_raw_5xx_census.py`, quoted deliberately.) Excluding a subtree is
 * legitimate; excluding it SILENTLY is not. Every entry below carries a
 * substantive reason — held to the same `length > 80`, no-"todo" discipline as
 * `VENUE_WIRE_CODES_WITHOUT_VERDICT` — and a hand-typed count pin measured by
 * re-running the REAL scanner with that one exclusion lifted, so widening an
 * exclusion later reds instead of quietly shrinking the population.
 */
interface ScanExclusion {
  /** Used in failure messages. */
  readonly label: string;
  /** Predicate over the path RELATIVE to the scan root, POSIX-separated. */
  readonly excludes: (relFromRoot: string) => boolean;
  /** Why, substantively. Asserted `> 80` chars and free of "todo" below. */
  readonly reason: string;
  /**
   * COUNT PIN — emitter SITES this exclusion removes, measured by re-running
   * the real scanner with only this exclusion lifted. `null` means the count is
   * machine-dependent BY CONSTRUCTION, which is itself the reason for the
   * exclusion; such an entry is pinned by hand-typed NAME instead (see
   * `LOCAL_ARTEFACT_DIRS`).
   */
  readonly removesSites: number | null;
  /** COUNT PIN — distinct codes this exclusion removes from the population. */
  readonly removesCodes: readonly string[] | null;
}

/**
 * HAND-TYPED, and hand-typed on purpose rather than a `startsWith(".")` rule: a
 * NEW artefact directory should be SCANNED and red the roster, not vanish.
 */
const LOCAL_ARTEFACT_DIRS: ReadonlySet<string> = new Set([
  ".git",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".venv",
  "__pycache__",
]);

const SCAN_EXCLUSIONS: readonly ScanExclusion[] = [
  {
    label: "any path with a `tests` segment",
    excludes: (rel) => rel.split("/").includes("tests"),
    reason:
      "Skipped on path PARTS, not as a substring — the exact predicate " +
      "`test_raw_5xx_census.py` states in its module docstring, copied rather " +
      "than reinvented. The Python suite mints codes no user can reach: " +
      "`test_long_fetch.py` carries SOME_FUTURE_CODE and " +
      "SOME_FUTURE_UNLISTABLE_CODE, which are literally named as future-code " +
      "fixtures, and `test_process_key_200_discriminator.py` carries " +
      "CSV_PARSE_FAILED. Admitting those three fictions into a population " +
      "whose whole job is to name REAL emitters would make every disposition " +
      "written for them a lie about the service.",
    // 51 → 57 (2026-08-14, Phase 153.7-01 / WIZFORM-02). ⛔ NOTHING WAS
    // EXCLUDED — the SHAPE widened. 51 was the assignment-only delta; the call
    // scan sees six more sites, all `VenueTransientHTTPException(code=…)`
    // constructions inside `test_validate_key_venue_transient.py`. RESEARCH
    // measured ZERO `service_error*` calls under `tests/`, which was true and
    // is why the fourth callee needed its own measurement rather than an
    // inherited assumption. The code list does NOT move: that file's literals
    // are EXCHANGE_UNAVAILABLE / NETWORK_UNAVAILABLE / RATE_LIMITED, all three
    // already in the population from real emitters.
    //
    // 57 → 59 (2026-08-24, Phase 161-03 / WIZERR-13). ⛔ NOTHING WAS EXCLUDED
    // — the SUBTREE grew, and the argument is different from the two above, so
    // read it rather than inheriting them. `test_process_key.py` gained the
    // forwarding cases for the per-row CSV breakdown; two of their fixture
    // `ValidationResult`s carry an `error_code` literal (COLUMN_IN_DATAFRAME
    // and AUTH_FAILED), which is two new sites and one new code.
    //
    // ⚠️ AND COLUMN_IN_DATAFRAME IS NOT A FICTION, UNLIKE THE OTHER THREE.
    // `services/ingestion/csv_adapter.py` sets `error_code=first_rule.upper()`
    // on a CSV rejection, so every pandera rule name is a REAL wire code and
    // `column_in_dataframe` is a real rule (measured firing this session on a
    // daily_returns upload whose value column is misnamed). The fixture is a
    // faithful mirror of production, not an invented one.
    //
    // That does NOT make the exclusion wrong, and it is worth being exact
    // about why: this pin guards "does the tests subtree contain an emitter a
    // USER can reach", and a test file emits nothing to anyone. What the
    // finding actually exposes is a hole the scanner has always had and this
    // subtree merely reflects — a computed `first_rule.upper()` code is
    // invisible to a literal scan, so the whole `first_rule` family is absent
    // from the derived population and has no TypeScript disposition. That is
    // the wizardErrors.ts CSV_VALIDATION_FAILED docblock's third measured
    // reason ("THE CODE IS A RULE NAME"), it predates this change, and it is
    // booked in .planning/milestones/v1.20-phases/161-wizerr-honest-error-surfaces/
    // deferred-items.md rather than absorbed here.
    //
    // 59 → 60 (2026-10-11, Phase 167.1.2.2.2 / TRADESYNC plan 06). ⛔ NOTHING
    // WAS EXCLUDED — the SUBTREE grew by exactly one site, and the argument is
    // the 161-03 one, so it is restated rather than inherited.
    // `test_cron_router.py` gained a spy whose `validate` returns a stub
    // `ValidationResult` with `error_code="AUTH_FAILED"` for a key whose id
    // starts `revoked-`, so the daily trade-sync tick can be shown to skip a
    // credential-rejected key. The code list does NOT move: AUTH_FAILED is
    // already in the population from real emitters (the rejection a revoked
    // key actually gets on PROD), and the lifted-exclusion delta above is
    // computed against codes the NON-test tree already emits. The literal is
    // a fixture mirroring production, in a file that emits to no user, so the
    // exclusion hides nothing reachable. The pin is a count, not an allowlist
    // of sites: the next fixture literal in this subtree moves it again and
    // has to be argued again.
    //
    // 60 → 64 (2026-11-15, Phase 215 SC-7b / plan 08). ⛔ NOTHING WAS EXCLUDED —
    // the SUBTREE grew by one file. `test_process_key_scope_rejection_statuses.py`
    // pins the status of every arm of the /process-key rejection gate, and its
    // fixture `ValidationResult`s carry four `error_code=` sites: two forward the
    // parametrised code, one is the `None` of the VALIDATION_UNEXPECTED fallback,
    // and one is the literal MONOTONIC_DATES for the validate-only arm. The one
    // new code is a REAL csv_adapter wire code (first_rule.upper() of the
    // monotonic_dates rule), so like COLUMN_IN_DATAFRAME above it is a faithful
    // mirror of production in a file that emits to no user. It is a member of
    // CSV_RULE_CODE_FAMILY at the foot of this file, where its disposition lives.
    //
    // 64 → 65 (2026-11-18, Phase 216 CSVSTATUS). NOTHING WAS EXCLUDED — the
    // SUBTREE grew by one site. The same file gained the one parametrised
    // `error_code=` construction in `test_retryable_verdicts_stay_424_recoverable`
    // (rows CSV_UPSTREAM_FAIL and MONOTONIC_DATES). The code list does NOT move:
    // CSV_UPSTREAM_FAIL is a real csv_adapter emitter already in the population,
    // and MONOTONIC_DATES is already in `removesCodes`.
    //
    // 65 → 68 (2026-11-24, Phase 240 CONNECTTRUTH plan 08). NOTHING WAS EXCLUDED —
    // the SUBTREE grew by one file. `test_process_key_permanence_plumbing.py`
    // tables the stated-permanence plumbing on the sync and validate-only arms,
    // and its fixture `ValidationResult`s carry three parametrised
    // `error_code=error_code` constructions. The code list does NOT move: every
    // literal its rows carry (AUTH_FAILED, PERMISSION_DENIED, TRADE_SCOPE,
    // WITHDRAW_SCOPE, MISSING_SCOPE, RATE_LIMITED, VALIDATION_UNEXPECTED) and
    // the MT5 codes it reads from `services/ingestion/mt5.py` are already in
    // the population from the NON-test tree, so the file
    // mirrors production and emits to no user.
    removesSites: 68,
    removesCodes: [
      "COLUMN_IN_DATAFRAME",
      "CSV_PARSE_FAILED",
      "MONOTONIC_DATES",
      "SOME_FUTURE_CODE",
      "SOME_FUTURE_UNLISTABLE_CODE",
    ],
  },
  {
    label: "services/error_contract.py",
    excludes: (rel) => rel === "services/error_contract.py",
    reason:
      "The DEFINITION module, not an emitter. It holds the three " +
      "`def service_error` / `def service_error_body` / " +
      "`def service_error_response` heads, one `service_error()` mention " +
      "inside an f-string raised by its own status validator, and two internal " +
      "`service_error_body(code, ...)` pass-throughs that forward a CALLER's " +
      "code. It mints no code literal of its own — and the count pin, not this " +
      "prose, is what keeps that true: the day a real literal is minted here " +
      "the pin moves and this exclusion has to be argued again.",
    // 0 → 2 (2026-08-14, Phase 153.7-01 / WIZFORM-02). ⛔ NOTHING WAS
    // EXCLUDED — the SHAPE widened. Under the assignment-only scan this file
    // removed NOTHING (it assigns no `error_code`), so the pin was honestly 0
    // and the exclusion was inert. The call scan now sees its two internal
    // `service_error_body(code, ...)` pass-throughs. ⭐ Both are LITERAL-LESS,
    // which is the measured form of Assumption A4 — "this module mints no code
    // of its own": the removed-codes list stays EMPTY, and that emptiness is
    // the whole justification for the exclusion.
    removesSites: 2,
    removesCodes: [],
  },
  {
    label: "gitignored local artefact directories",
    excludes: (rel) => rel.split("/").some((s) => LOCAL_ARTEFACT_DIRS.has(s)),
    reason:
      "Gitignored local build artefacts, enumerated by name in " +
      "LOCAL_ARTEFACT_DIRS. A developer who has run `pip install` has " +
      "thousands of third-party `.py` files under `analytics-service/.venv`; a " +
      "fresh checkout and CI have none. Scanning them would make the derived " +
      "population depend on whether a machine happens to own a virtualenv, " +
      "which is the one property a hand-typed roster cannot survive — the " +
      "roster would be green on one laptop and red on another. That " +
      "machine-dependence is exactly why this entry's count pin is null and " +
      "its oracle is the hand-typed directory-name list instead.",
    removesSites: null,
    removesCodes: null,
  },
];

/**
 * THE PREDICATE, stated in full so a count taken from this file can be
 * reproduced without reading the code:
 *
 *   For every `*.py` under `analytics-service/**` (recursive) MINUS the three
 *   recorded `SCAN_EXCLUSIONS`, strip
 *   comments and docstrings with `stripCommentsPreserveLines(src, "py")`, then
 *   find every assignment whose left-hand side is `error_code`, in the three
 *   forms this repo actually uses:
 *       error_code = "X"                 (bare)
 *       result["error_code"] = "X"       (subscript)
 *       error_code="X"                   (kwarg)
 *   For each, take the right-hand side from just after the `=` up to the first
 *   `,` or newline encountered at PAREN DEPTH ZERO — so a parenthesised
 *   multi-line ternary is one RHS, and a kwarg is bounded by its own comma —
 *   and collect every `"[A-Z][A-Z0-9_]{2,}"` literal inside it.
 *
 * The depth-aware RHS window is not decoration. `exchange.py` sets
 * `result["error_code"]` from a parenthesised ternary spanning four lines whose
 * ELSE branch is `MISSING_SCOPE` — the single worst code to miss, since it is
 * the one that was rendering UNKNOWN/500. A line-bounded regex silently drops
 * it and the derivation looks fine.
 */
const ASSIGNMENT_RE =
  /(?:\[\s*["']error_code["']\s*\]|(?:^|[^A-Za-z0-9_."'])error_code)\s*=(?!=)/g;
const CODE_LITERAL_RE = /["']([A-Z][A-Z0-9_]{2,})["']/g;

/** Which of the two minting shapes a site was found by. */
type EmitterShape = "assignment" | "call";

/** A site as the one scanner sees it, before it is given a file and a line. */
interface RawSite {
  index: number;
  shape: EmitterShape;
  /** The callee name for `shape: "call"`; `null` for assignments. */
  callee: string | null;
  codes: string[];
}

interface EmitterSite {
  file: string;
  line: number;
  shape: EmitterShape;
  codes: string[];
}

/**
 * Recursive, sorted `.py` walk with the exclusions applied to DIRECTORIES as
 * well as files, so an excluded subtree is never descended into.
 */
function pyFiles(
  dir: string,
  root: string,
  exclusions: readonly ScanExclusion[],
): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = relative(root, full).split(sep).join("/");
    if (exclusions.some((x) => x.excludes(rel))) continue;
    if (entry.isDirectory()) out.push(...pyFiles(full, root, exclusions));
    else if (entry.name.endsWith(".py")) out.push(full);
  }
  return out.sort();
}

/** The RHS of an assignment starting at `from`, bounded at paren depth 0. */
function rhsWindow(src: string, from: number): string {
  let depth = 0;
  let i = from;
  while (i < src.length) {
    const c = src[i];
    if (c === "(" || c === "[" || c === "{") depth += 1;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0 && (c === "\n" || c === ",")) break;
    i += 1;
  }
  return src.slice(from, i);
}

/**
 * THE SECOND MINTING SHAPE — the one whose absence is why WIZFORM-02 failed.
 *
 * `routers/exchange.py` does not assign `error_code`; it raises
 * `service_error(500, "MT5_GATEWAY_UNCONFIGURED", …)`. A scanner that knows
 * only the assignment shape cannot see a single router code, and because every
 * disposition check in this file is an ABSENCE assertion, it stays green while
 * seeing nothing. That is fail-OPEN, and it is what shipped.
 *
 * ⚠️ THE ARGUMENT SLOT IS NOT CONSTANT ACROSS CALLEES, and a single "second
 * positional argument" rule is WRONG for one of the four:
 *   · `service_error(status_code, code, *, …)`          → positional 1
 *   · `service_error_response(status_code, code, *, …)` → positional 1
 *   · `service_error_body(code, *, …)`                  → positional 0. It has
 *     NO status argument at all, so a constant rule reads its code out of the
 *     status slot and silently mints nothing.
 *   · `VenueTransientHTTPException(*, status_code, code, …)` → keyword-only, so
 *     the code is `code=`. Including this fourth shape adds ZERO codes today
 *     (its only literals are NETWORK_UNAVAILABLE and RATE_LIMITED, both already
 *     discovered by the assignment scan) and closes a live hole: a new 424
 *     venue code minted ONLY here would otherwise be invisible.
 *
 * The `"kw:code"` entries are read from the `code=` keyword; the numeric
 * entries are read from that POSITIONAL slot, falling back to a `code=` keyword
 * if the call was written in keyword form.
 */
const CALLEE_ARG_SLOT: ReadonlyMap<string, number | "kw:code"> = new Map<
  string,
  number | "kw:code"
>([
  ["VenueTransientHTTPException", "kw:code"],
  ["service_error", 1],
  ["service_error_body", 0],
  ["service_error_response", 1],
]);

/**
 * ⭐ 153.7 review WR-03 — THE QUALIFIED CALL IS A CALL, and admitting it closes
 * the LAST instance of the fail-open class this phase closed for the root and
 * for the shape.
 *
 * The matcher used to open `(?<![A-Za-z0-9_.])`. The `.` in that lookbehind was
 * there to reject attribute noise, and it also rejected the legitimate
 * module-qualified form the emitters could be written in at any time:
 *
 *     raise error_contract.service_error(500, "NEW_CODE", …)
 *     raise errors.VenueTransientHTTPException(code="NEW_CODE", …)
 *
 * ⛔ AND THE FAILURE MODE WAS THE WORST ONE AVAILABLE. Such a site yielded no
 * site AT ALL — not a literal-less one — so it did not even land in
 * `dynamicishByFile`, where an honest dynamic emitter is COUNTED. Every
 * disposition, fossil and exclusivity check in this file is an ABSENCE
 * assertion, so a code minted only that way would be invisible and NOTHING
 * would red. That is the same shape as scanning only `services/` (fixed at
 * 153.7-01) and as knowing only the assignment shape (fixed at 153.7-01).
 *
 * Measured 2026-08-14: ZERO qualified calls exist in `analytics-service/**`
 * outside `tests/`, so this was latent rather than live — which is exactly when
 * it is cheap to close, and exactly when a reviewer is tempted to leave it.
 *
 * ⚠️ THE `def` / `class` GUARD IS WHAT KEEPS DOING THE REJECTING, unchanged: the
 * qualifier group is OPTIONAL, so a bare `def service_error(` still matches here
 * and is still thrown out by GUARD 2 in `scanStrippedSource`. The lookbehind
 * keeps `[A-Za-z0-9_]` so `_service_error(` and `my_service_error(` remain
 * non-matches — only the DOT was surrendered, and only in front of a qualifier
 * that is itself a bare identifier.
 *
 * A dotted chain longer than one segment (`a.b.service_error(`) still matches on
 * its final segment, because `b` is preceded by `.`, which the lookbehind no
 * longer forbids. The SELF-TEST below fixes both forms.
 */
const CALLEE_CALL_RE = new RegExp(
  `(?<![A-Za-z0-9_])(?:[A-Za-z_]\\w*\\s*\\.\\s*)?(${[...CALLEE_ARG_SLOT.keys()].join("|")})\\s*\\(`,
  "g",
);

/** A call argument is the code ONLY when the whole argument is one literal. */
const CALL_CODE_ARG_RE = /^["']([A-Z][A-Z0-9_]{2,})["']$/;

/** `name=value` at argument top level — `==` is a comparison, not a keyword. */
const KEYWORD_ARG_RE = /^\s*([A-Za-z_]\w*)\s*=(?!=)/;

/**
 * Which characters of `src` are inside an ORDINARY string literal.
 *
 * ⚠️ THIS IS NOT OPTIONAL, and the reason is a documented property of the
 * tokenizer this file depends on: `stripCommentsPreserveLines(src, "py")` blanks
 * `#` comments and triple-quoted strings but DELIBERATELY PRESERVES ordinary
 * string contents (`source-scan.ts`, semantics rule 2 — "a `//` inside a string
 * is not a comment"). So `f"Use service_error() for 5xx"`, which
 * `error_contract.py`'s own status validator raises, survives stripping and
 * matches a naive callee needle. Measured across this tree, in-string mentions
 * were 6 of the 9 false positives an unguarded regex produces.
 *
 * ⛔ This is an EXPRESSION-POSITION check, not a reliance on the exclusions.
 * `SCAN_EXCLUSIONS` happens to remove every in-tree case today; if this mask
 * were dropped in favour of that coincidence, the next root widening would
 * re-open the hole silently. The SELF-TEST below fixes the mask, not the
 * exclusion, as the thing being relied on.
 *
 * Triple-quoted strings are already blank, so a single-quote state machine that
 * resets at a newline is exact for what remains.
 */
function stringMask(src: string): Uint8Array {
  const mask = new Uint8Array(src.length);
  let quote: string | null = null;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quote === null) {
      if (c === '"' || c === "'") {
        quote = c;
        mask[i] = 1;
      }
      continue;
    }
    mask[i] = 1;
    if (c === "\\") {
      if (i + 1 < src.length) mask[i + 1] = 1;
      i += 1;
    } else if (c === quote) {
      quote = null;
    } else if (c === "\n") {
      // Unterminated on this logical line. Reset rather than run away and
      // blank the rest of the file, which would make the scan go silent.
      quote = null;
    }
  }
  return mask;
}

/**
 * The arguments of a call whose `(` is at `openParen`, split at depth-1 commas.
 *
 * This is `rhsWindow`'s depth tracker generalised. Multi-line calls are handled
 * BY CONSTRUCTION — every production emitter in `routers/` is written one
 * argument per line across five to eight lines.
 *
 * ⛔ NO CHARACTER CAP. The Next-route matcher carries `EMITTER_BODY_MAX_CHARS`
 * because it has no bracket structure to lean on; these calls do. A cap here
 * would recreate the exact "one long `detail=` string goes invisible" failure
 * the wizardErrors invariant documents.
 *
 * Returns `null` when the call never closes — treated as literal-less by the
 * caller, so a tokenizer failure lands in the declared blind spot and reds,
 * rather than vanishing.
 */
function callArguments(
  src: string,
  mask: Uint8Array,
  openParen: number,
): string[] | null {
  const args: string[] = [];
  let depth = 0;
  let start = openParen + 1;
  for (let i = openParen; i < src.length; i += 1) {
    if (mask[i]) continue;
    const c = src[i];
    if (c === "(" || c === "[" || c === "{") depth += 1;
    else if (c === ")" || c === "]" || c === "}") {
      depth -= 1;
      if (depth === 0) {
        const last = src.slice(start, i);
        if (last.trim() !== "") args.push(last);
        return args;
      }
    } else if (c === "," && depth === 1) {
      args.push(src.slice(start, i));
      start = i + 1;
    }
  }
  return null;
}

/** The code literal a call mints, or `null` when it forwards a computed one. */
function codeArgumentOf(callee: string, args: string[]): string | null {
  const slot = CALLEE_ARG_SLOT.get(callee)!;
  const positional: string[] = [];
  const keywords = new Map<string, string>();
  for (const arg of args) {
    const kw = KEYWORD_ARG_RE.exec(arg);
    // 164.8.2 — the `indexOf` here CANNOT return -1, and the reason is measured
    // rather than assumed, so the next reader does not have to re-derive it:
    // `KEYWORD_ARG_RE` is `^`-anchored and non-global, so `kw.index` is always
    // 0; everything it matches before the `=` is `\s*`, `[A-Za-z_]\w*`, `\s*`,
    // none of which can BE an `=`. So a successful `exec` proves an `=` exists
    // and that the first one in `arg` is precisely the one matched. This site is
    // therefore left un-narrowed on purpose — a throw here would be unreachable
    // code, not a guard. The SELF-TEST "a matched kwarg always carries its `=`"
    // below pins that implication, so a future relaxation of the regex (dropping
    // the `^`, or admitting a prefix that can contain `=`) reds instead of
    // silently reintroducing the class.
    if (kw) keywords.set(kw[1], arg.slice(arg.indexOf("=", kw.index) + 1));
    else positional.push(arg);
  }
  const raw =
    slot === "kw:code"
      ? keywords.get("code")
      : (positional[slot] ?? keywords.get("code"));
  if (raw === undefined) return null;
  const lit = CALL_CODE_ARG_RE.exec(raw.trim());
  return lit ? lit[1] : null;
}

/**
 * THE ONE SCANNER, exercised by BOTH the disk walk and every SELF-TEST below.
 * A self-test that ran a second copy of this logic would prove nothing about
 * the scanner that produces the census (`test_raw_5xx_census.py`'s rule,
 * adopted verbatim).
 *
 * Input is ALREADY comment-stripped. Output preserves MULTIPLICITY: a site
 * whose code argument is not a literal yields `codes: []` and is counted into
 * the declared blind spot rather than dropped.
 */
function scanStrippedSource(stripped: string): RawSite[] {
  const sites: RawSite[] = [];
  ASSIGNMENT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ASSIGNMENT_RE.exec(stripped)) !== null) {
    const rhs = rhsWindow(stripped, m.index + m[0].length);
    const codes: string[] = [];
    CODE_LITERAL_RE.lastIndex = 0;
    let lit: RegExpExecArray | null;
    while ((lit = CODE_LITERAL_RE.exec(rhs)) !== null) codes.push(lit[1]);
    sites.push({ index: m.index, shape: "assignment", callee: null, codes });
  }

  const mask = stringMask(stripped);
  CALLEE_CALL_RE.lastIndex = 0;
  let call: RegExpExecArray | null;
  while ((call = CALLEE_CALL_RE.exec(stripped)) !== null) {
    // GUARD 1 — an in-string MENTION is not a call. See stringMask's docblock.
    if (mask[call.index]) continue;
    // GUARD 2 — a DEFINITION is not a call, and that means `class` as well as
    // `def`. `def service_error(` in error_contract.py is 3 of the 9 measured
    // false positives, and the exclusion of that file is not what this relies
    // on.
    // ⭐ `class` was NOT in the researched false-positive census, and it was
    // caught by the mandatory cross-check against the independent Python AST
    // census rather than by review: `class VenueTransientHTTPException(
    // HTTPException):` is a class-definition head, `ast` does not report it as
    // a Call, and the two derivations disagreed 3 vs 2. The census enumerated
    // `def` because it was run over the three `service_error*` names, where
    // `class` can never precede — adding a CLASS callee added a hazard class
    // with it. That disagreement is the reason this guard is two words wide.
    if (
      /\b(?:def|class)\s+$/.test(
        stripped.slice(Math.max(0, call.index - 24), call.index),
      )
    )
      continue;
    const callee = call[1];
    const args = callArguments(stripped, mask, call.index + call[0].length - 1);
    const code = args === null ? null : codeArgumentOf(callee, args);
    sites.push({
      index: call.index,
      shape: "call",
      callee,
      // MULTIPLICITY AND BLIND SPOTS PRESERVED: a forwarded, computed code
      // yields `[]` and is COUNTED into dynamicishByFile, never dropped.
      // Dropping it would let a future dynamic router code shrink the
      // population without reddening anything.
      codes: code === null ? [] : [code],
    });
  }

  return sites.sort((a, b) => a.index - b.index);
}

/**
 * ⭐ `root` is a PARAMETER, not a closed-over module constant, and that is the
 * prerequisite for the whole-pipeline falsifier below: the guard is proved to
 * red for a NEW undisposed router code by running THIS function over a
 * synthetic tree, never a second copy of it.
 */
function deriveEmitterSites(
  root: string,
  exclusions: readonly ScanExclusion[] = SCAN_EXCLUSIONS,
): EmitterSite[] {
  const sites: EmitterSite[] = [];
  for (const file of pyFiles(root, root, exclusions)) {
    // ⚠️ COMMENT-STRIP BEFORE COUNTING (DEF-16-2). Two `error_code="…"`
    // occurrences in this very tree live inside comments — one of them names
    // MISSING_SCOPE — and a raw scan would count both as emitters.
    const stripped = stripCommentsPreserveLines(readFileSync(file, "utf-8"), "py");
    for (const raw of scanStrippedSource(stripped)) {
      sites.push({
        file: relative(process.cwd(), file),
        line: stripped.slice(0, raw.index).split("\n").length,
        shape: raw.shape,
        codes: raw.codes,
      });
    }
  }
  return sites;
}

/**
 * HAND-TYPED, and deliberately NOT `[...derived]`. Oracle independence: a
 * from-disk derivation is compared to a hand-typed roster, never to a second
 * derivation, and a size pinned as `derived.size` cannot fail.
 *
 * This is the fail-loud half. A Python emitter added, removed or renamed reds
 * HERE, by name, on the day it is written — even if someone remembers to add a
 * TypeScript row at the same time.
 *
 * ── ⭐ RE-CUT 17 → 37 (2026-08-14, Phase 153.7-01 / WIZFORM-02) ─────────────
 *
 * ⛔ THE PREDICATE CHANGED, not just the count, so this is a re-cut and not an
 * increment — and the new predicate is restated here IN FULL rather than left
 * to be inferred from a diff:
 *
 *   ROOT:  every `*.py` under `analytics-service/**` (was
 *          `analytics-service/services/**`), recursive, MINUS the three
 *          recorded `SCAN_EXCLUSIONS` — a `tests` path segment,
 *          `services/error_contract.py`, and the gitignored local artefact
 *          directories — each carrying its own reason and count pin.
 *   STRIP: `stripCommentsPreserveLines(src, "py")`, as before.
 *   SHAPE 1 (unchanged): every bare / subscript / kwarg assignment to
 *          `error_code`, RHS bounded at the first depth-0 comma or newline,
 *          every `"[A-Z][A-Z0-9_]{2,}"` literal inside it.
 *   SHAPE 2 (new): every CALL to a `CALLEE_ARG_SLOT` member at expression
 *          position — not a `def`/`class` head, not inside a string literal —
 *          reading the code from THAT CALLEE'S OWN slot: positional 1 for
 *          `service_error` and `service_error_response`, positional 0 for
 *          `service_error_body`, the `code=` keyword for
 *          `VenueTransientHTTPException`. The argument must be the WHOLE
 *          literal; a computed argument yields no code and is counted into the
 *          blind-spot pin.
 *
 * WHY IT CHANGED. The Phase 153 span failed WIZFORM-02 with a server-classified
 * failure reaching a user as `code: UNKNOWN`. This guard was green throughout —
 * because `routers/exchange.py` fails BOTH old filters, being outside
 * `services/` and raising `service_error(...)` rather than assigning. The
 * mechanism was never wrong; its REACH was. The boundary is now the one the
 * phase locked: every code that can reach a user-facing surface.
 *
 * ── ⭐ 37 → 38 (2026-09-06, Phase 164.1-02 / PYAPI-06) ─────────────────────
 *
 * `SERVICE_KEY_ABSENT` arrived. `verify_service_key` used to answer an ABSENT
 * `X-Service-Key` with the same opaque `{"detail": "Unauthorized"}` a WRONG key
 * gets, so no instrument could separate "our client sent nothing" from "our
 * client sent the wrong key" — two faults with OPPOSITE remedies. It is a
 * SHAPE 2 arrival — a `service_error_response` call whose positional slot 1
 * carries the code — so it is the 38th distinct code and the 43rd call site,
 * and it is dispositioned as an EXEMPTION rather than a verdict row: see
 * `VENUE_WIRE_CODES_WITHOUT_VERDICT` in `wizardErrors.ts` for why a verdict
 * would be false-by-construction.
 *
 * ⭐ 39th ARRIVAL, 2026-09-16 (Phase 164.5.1 plan 02): `KILL_SWITCH_UNAVAILABLE`.
 * The match engine's fail-CLOSED answer when `_engine_is_enabled` exhausts its
 * retry budget against an unreadable kill switch and DECLINES to score rather
 * than failing open (criterion 8). It is a SHAPE 2 arrival: the ONE literal the
 * scanner sees is the `service_error(503, 'KILL_SWITCH_UNAVAILABLE', ...)` raise
 * inside `recompute()` (`POST /api/match/recompute`) in `routers/match.py` —
 * the only occurrence of that string outside `analytics-service/tests/`.
 * ⛔ CORRECTED 2026-09-16 (164.5.1 review, WR-06). This paragraph first said the
 * code was returned by `cron_recompute()` and that the endpoint's only
 * TypeScript consumer was `src/app/api/cron/flag-monitor/route.ts`, so it could
 * never reach a user. BOTH were false, and they were the whole argument for the
 * exemption. Re-MEASURED at HEAD: the emitter is `recompute()`, not
 * `cron_recompute()` (which only returns the LOWERCASE value
 * `kill_switch_unavailable` as a 200 `status` field, never an error-contract
 * code); `flag-monitor` calls NEITHER endpoint (its `cron-recompute` mention is
 * prose about Sentry TRANSACTION NAMES); and the real chain is
 * `AllocatorMatchQueue.tsx` -> `/api/admin/match/recompute` -> `recomputeMatch()`
 * -> `/api/match/recompute`, whose terminal arm forwards `code: seamCode` on a
 * 5xx as well as a 4xx — so the code DOES reach a browser.
 * The disposition is STILL an EXEMPTION, on the measured reason: the axis is not
 * "does it reach a user" but "can a verdict row ever fire", and
 * `VENUE_WIRE_CODE_TO_VERDICT` is read only by `classifyKeyValidationError`,
 * which the admin match-recompute route never calls (it reads `err.seamCode`
 * directly, and the component renders `error`, never `code`). That is exactly
 * how its two siblings from the same `recompute()`, `ADMIN_CHECK_UNAVAILABLE`
 * and `ROLE_CHECK_UNAVAILABLE`, are already dispositioned. See
 * `VENUE_WIRE_CODES_WITHOUT_VERDICT` in `wizardErrors.ts` for the full
 * measurement and for why reusing `SERVICE_UNAVAILABLE_RETRY` or
 * `SERVICE_UNREACHABLE` would be false-by-construction.
 * ⭐ OBSERVED, NOT ASSUMED: the member-for-member assertion below was seen RED
 * on this arrival before this line was added, and the disposition assertion
 * was seen RED before the exemption entry was added.
 * `DERIVED_FLOOR` moves 22 → 23 by this file's own stated rule: 0.6 × 39 = 23.4,
 * floored to 23.
 *
 * ⭐ 40th ARRIVAL, 2026-09-16 (Phase 164.5.1 review fix, WR-02): `CURSOR_UNAVAILABLE`.
 * A SHAPE 2 arrival — `service_error(503, 'CURSOR_UNAVAILABLE', ...)` in the
 * `except` wrapped around `_read_cron_cursor()` inside `cron_recompute()`
 * (`POST /api/match/cron-recompute`), the only occurrence of that literal
 * outside `analytics-service/tests/`. It CONVERTS a failure that already
 * existed (the read propagated out and FastAPI answered a bare `500
 * text/plain`) into the seam envelope; it does not add one. ⛔ There is
 * deliberately no `cursor = None` fallback: that would make a FAILED READ
 * indistinguishable from "start over".
 * ⭐ THE MIRROR IMAGE OF ITS NEIGHBOUR ABOVE, which is worth stating because the
 * two are easy to swap and one of them already was. `KILL_SWITCH_UNAVAILABLE`
 * is emitted by `recompute()` and DOES cross to a browser; `CURSOR_UNAVAILABLE`
 * is emitted by `cron_recompute()` and does NOT reach TypeScript at all —
 * MEASURED at HEAD, `/api/match/cron-recompute` has ZERO callers under `src/`
 * (its only mentions there are a Sentry transaction-name comment in
 * `flag-monitor/route.ts` and prose). Its one production caller is
 * `public.match_engine_cron_tick()` via `net.http_post` (pg_cron jobid 1),
 * which is pg_net — fire-and-forget, the response body discarded. So the
 * sentence that was FALSE for `KILL_SWITCH_UNAVAILABLE` is TRUE here.
 * Dispositioned as an EXEMPTION: no TypeScript surface reads it, so
 * `classifyKeyValidationError` is unreachable on this path and a verdict row
 * could never fire. See `VENUE_WIRE_CODES_WITHOUT_VERDICT` in `wizardErrors.ts`.
 * Independently corroborated by `analytics-service/docs/STATUS_CONTRACT.md`
 * row S-26, written from the Python side without reference to this file.
 * `DERIVED_FLOOR` moves 23 → 24 by this file's own stated rule: 0.6 × 40 = 24.0,
 * floored to 24.
 *
 * ⭐ This roster is HAND-TYPED for exactly this moment. The arrival reddened
 * the member-for-member assertion below BEFORE this line was added — observed,
 * not assumed — which is what makes the green that follows a design and not an
 * accident. `DERIVED_FLOOR` is unchanged: 0.6 × 38 = 22.8, still floored to 22.
 *
 * MEASURED at 153.7-01 under the predicate above: 37 distinct codes, from 30
 * assignment sites and 42 call sites. ⭐ The root move contributed ZERO new
 * codes — both `error_code =` assignments outside `services/` are literal-less
 * forwards — so all 20 arrivals come from SHAPE 2. Cross-checked member for
 * member against an independent Python `ast` census (the mechanism
 * `analytics-service/tests/test_raw_5xx_census.py` uses), which agrees exactly:
 * 42 call sites, 2 literal-less, 22 distinct call-shape codes, per-file counts
 * identical. Two independent derivations agreeing is the oracle independence
 * this file demands everywhere else; a roster checked against its own
 * derivation is the defect this phase exists to close.
 */
const EXPECTED_EMITTED_CODES: readonly string[] = [
  "ADAPTER_INIT_FAILED",
  "ADMIN_CHECK_UNAVAILABLE",
  "ANALYTICS_ROW_NOT_CREATED",
  "AUTH_FAILED",
  // 169.2 / BENCHFRESH (2026-09-27) — minted by `benchmark_refresh` and
  // `_benchmark_refresh_once` in routers/cron.py when their six raw
  // HTTPException(500) arms were re-homed onto `service_error` (the raw-5xx
  // census forbids a raw 5xx outside its quarantine). Takes a reasoned row in
  // `VENUE_WIRE_CODES_WITHOUT_VERDICT`: its only caller is the refresh cron.
  "BENCHMARK_REFRESH_FAILED",
  "CSV_FORMAT_UNSUPPORTED",
  "CSV_TOO_LARGE",
  // 170.1 D-14 — csv_adapter.py emits it when validate_csv raises
  // unexpectedly; reasoned row in VENUE_WIRE_CODES_WITHOUT_VERDICT.
  "CSV_UPSTREAM_FAIL",
  "CSV_VALIDATION_FAILED",
  "CURSOR_UNAVAILABLE",
  "DDOS_PROTECTION",
  "EGRESS_PROXY_MISCONFIGURED",
  "EVAL_FAILED",
  "EVAL_WINDOW_TOO_LARGE",
  "EXCHANGE_PROBE_FAILED",
  "EXCHANGE_UNAVAILABLE",
  // 290 / FXRATES plan 01 (2026-12-20) - minted by `fx_refresh` in
  // analytics-service/routers/cron.py (`POST /api/fx-refresh`), one literal in
  // argument 1 of each of its three `service_error` calls. Takes a reasoned row in
  // `VENUE_WIRE_CODES_WITHOUT_VERDICT`: its only caller is the FX refresh cron
  // (`src/app/api/cron/refresh-fx/route.ts`), which never reads the code.
  "FX_REFRESH_FAILED",
  "INTERNAL",
  "INTERNAL_TOKEN_UNCONFIGURED",
  // 240 / CONNECTTRUTH plan 05 (2026-11-24, Phase 240) - minted by `validate_key`'s
  // `create_exchange` `except ValueError` arm (routers/exchange.py), a flat
  // `VenueTransientHTTPException` 400 with `recoverable=False`. Takes a reasoned row
  // in `VENUE_WIRE_CODES_WITHOUT_VERDICT` (UI-SPEC ruling R2), not a verdict row.
  "INVALID_REQUEST",
  "KEK_UNAVAILABLE",
  "KEY_MISSING_EXCHANGE",
  "KEY_UNDECRYPTABLE",
  "KILL_SWITCH_UNAVAILABLE",
  "MISSING_SCOPE",
  // 308 - `validate_key` refuses a Bybit account held mostly in an uncounted coin.
  "COIN_NOT_COUNTED",
  "MT5_GATEWAY_UNCONFIGURED",
  "MT5_GATEWAY_UNREACHABLE",
  "MT5_MASTER_PASSWORD",
  // 265 (CARRIEDMEDIUMS, 2026-12-06) - minted by the SERVER branch of `_validate_mt5_key_probe`'s
  // `except Mt5AccountMismatchError` arm (routers/exchange.py): the session reports another
  // broker server than requested, or none. A `VenueTransientHTTPException` 424 with
  // `recoverable=True`. Takes a KEY_MT5_SERVER_MISMATCH verdict row at 424. Added here because
  // this roster is the ARRIVAL gate: a new Python error_code with no TypeScript disposition
  // falls through the substring cascade, which is what this file exists to prevent.
  "MT5_SERVER_MISMATCH",
  // 164.6.6.3 / item 9 (D-09, D-10) — minted by `_validate_mt5_key_probe`'s
  // known-server pre-check (routers/exchange.py), a `VenueTransientHTTPException`
  // 424 with `recoverable=True`, raised BEFORE any client, lease or `login()`.
  // Takes a KEY_MT5_SERVER_UNKNOWN verdict row. Added here because this roster is
  // the ARRIVAL gate: a new Python error_code with no TypeScript disposition falls
  // through the substring cascade, which is what this file exists to prevent.
  "MT5_SERVER_UNKNOWN",
  // 225 (SIGNINREFUSED) - minted by `_validate_mt5_key_probe`'s login-stage refusal arm
  // (routers/exchange.py) for a `last_error` of exactly -6, `RES_E_AUTH_FAILED`: a
  // `VenueTransientHTTPException` 424 with `recoverable=False`, beside the arm's
  // `SIGN_IN_FAILED` raise for every other login-stage code. Takes a
  // KEY_MT5_SIGN_IN_REFUSED verdict row at 424. Added here because this roster is the
  // ARRIVAL gate: a new Python error_code with no TypeScript disposition falls through
  // the substring cascade, which is what this file exists to prevent.
  "MT5_SIGN_IN_REFUSED",
  // 164.6.6.3.2 / item 10 (D-02) - minted by `_validate_mt5_key_probe`'s two
  // terminal-busy refusals (routers/exchange.py: the owed-scrub gate and
  // `except Mt5TerminalBusyError`), each a `VenueTransientHTTPException` 424 with
  // `recoverable=True`. Both answered `NETWORK_UNAVAILABLE` before this phase. Takes a
  // KEY_MT5_TERMINAL_BUSY verdict row at 424. Added here because this roster is the
  // ARRIVAL gate: a new Python error_code with no TypeScript disposition falls through
  // the substring cascade, which is what this file exists to prevent.
  "MT5_TERMINAL_BUSY",
  // 218 (SELFHEAL) - minted by `_validate_mt5_key_probe`'s owed gate when its inline scrub
  // did not make the terminal ready (routers/exchange.py), a `VenueTransientHTTPException`
  // 424 with `recoverable=True`. `MT5_TERMINAL_BUSY` keeps the held lease only. Takes a
  // KEY_MT5_TERMINAL_NOT_READY verdict row at 424. Added here because this roster is the
  // ARRIVAL gate.
  "MT5_TERMINAL_NOT_READY",
  // 164.6.5 / criterion 5 (D-12/D-13) — minted by `_validate_mt5_key_probe`'s
  // `Mt5ClientError` handler when the client error's code is one of MT5's IPC
  // transport codes (our own terminal bridge, never the exchange). Takes a
  // KEY_MT5_TERMINAL_UNRESPONSIVE verdict row, 500/retryable=false. Added here
  // because this roster is the ARRIVAL gate: a new Python error_code with no
  // TypeScript disposition falls through the substring cascade, which is what
  // this file exists to prevent.
  "MT5_TERMINAL_UNRESPONSIVE",
  // 164.5.3 / MT5CREDS — minted by `rotate_key_secret`'s probe-invariant
  // assertion; takes a SEAM_INTERNAL_FAULT verdict row (a code fault, not a
  // setting). Added here because this roster is the ARRIVAL gate: a new
  // Python error_code with no TypeScript disposition falls through the
  // substring cascade, which is what this file exists to prevent.
  "MT5_VALIDATE_INVARIANT_VIOLATION",
  // 164.6.6.3.2 / item 7 (D-01) — minted by `_validate_mt5_key_probe`'s three ENV-GAP
  // arms (routers/exchange.py: endpoint unset or malformed, empty known-server list,
  // inverted IPC timeout chain), each a `service_error(500, ...)` with
  // `dependency="mt5-gateway"` and `retryable=False`. Takes a
  // KEY_MT5_VALIDATION_UNCONFIGURED verdict row at 500. The D-31 arm keeps
  // MT5_GATEWAY_UNCONFIGURED above. Added here because this roster is the ARRIVAL
  // gate: a new Python error_code with no TypeScript disposition falls through the
  // substring cascade, which is what this file exists to prevent.
  "MT5_VALIDATION_UNCONFIGURED",
  "MT5_WRONG_SERVER",
  "NETWORK_UNAVAILABLE",
  "PERMISSION_DENIED",
  "PORTFOLIO_ANALYTICS_FAILED",
  "PROBE_FAILED",
  "RATE_LIMITED",
  "ROLE_CHECK_UNAVAILABLE",
  "SCORING_FAILED",
  "SERVICE_KEY_ABSENT",
  "SERVICE_KEY_UNCONFIGURED",
  // 167-CREDTRUST / plan 01 (D-05, D-07) — minted by
  // `_validate_mt5_key_probe`'s narrowed `except Mt5ClientError` transient
  // arm (routers/exchange.py). ⭐ THIS IS WHERE 167 IS BIGGER THAN ITS
  // ANALOG (164.5.4-02 routed an EXISTING wire code and never touched this
  // file): this phase MINTS a Python-emitted code, so the set comparison
  // reds BY NAME without this row. Takes a KEY_SIGN_IN_FAILED verdict row in
  // `VENUE_WIRE_CODE_TO_VERDICT` (wizardErrors.ts).
  "SIGN_IN_FAILED",
  "SIMULATION_FAILED",
  "TRADE_SCOPE",
  "UNAUTHENTICATED",
  "UNSUPPORTED_EXCHANGE",
  "VALIDATION_UNEXPECTED",
  // 240 / CONNECTTRUTH plan 05 (2026-11-24, Phase 240) - minted by `validate_key`'s
  // two go-dark gates (routers/exchange.py) and by the MT5 gate in `rotate_key_secret`
  // (routers/internal.py), a flat `VenueTransientHTTPException` 400 with
  // `recoverable=False`. Takes a reasoned row in `VENUE_WIRE_CODES_WITHOUT_VERDICT`
  // (UI-SPEC ruling R1), not a verdict row.
  "VENUE_DISABLED",
  "WITHDRAW_SCOPE",
];

/**
 * HAND-TYPED VACUITY FLOOR, ~60% of the measured population, with the reason.
 *
 * `source-scan.ts`'s own docblock places this obligation on every caller: it
 * BLANKS trailing comments rather than leaving them in, so a tokenizer bug now
 * fails SILENT rather than loud. An absence assertion over an empty derivation
 * reads as protection while measuring nothing, and `it.each([])` is zero cases,
 * which is a passing suite.
 *
 * 24 → 25 (2026-09-22, Phase 164.6.5 / criterion 5): one further arrival
 * (`MT5_TERMINAL_UNRESPONSIVE`) puts the measured population at 42 codes;
 * 0.6 × 42 = 25.2, floored to 25.
 *
 * 23 → 24 (2026-09-16, Phase 164.5.1 review fix): 0.6 × 40 measured codes
 * = 24.0 exactly, floored to 24 — same rule, one further arrival
 * (`CURSOR_UNAVAILABLE`). ⚠️ The product is a whole number at this population,
 * which is the one case where "floored" changes nothing; it is still the rule
 * that produced the value, not a typed number.
 *
 * 22 → 23 (2026-09-16, Phase 164.5.1): 0.6 × 39 measured codes = 23.4,
 * floored to 23 — same rule, one new arrival.
 *
 * 10 → 22 (2026-08-14, Phase 153.7-01 / WIZFORM-02). The arithmetic, stated so
 * the next re-cut does not have to guess the rule: 0.6 × 37 measured codes =
 * 22.2, floored to 22. ⛔ NEVER `derived.size`, and never `0.6 * derived.size`
 * either — `expect(derived.size).toBeGreaterThanOrEqual(derived.size)` cannot
 * fail, and this file's own `expectedSites` sibling records that three money
 * bugs survived six review passes behind exactly that shape.
 *
 * ⚠️ The floor catches a TOTAL scanner break, not a partial one. Under-reach is
 * what this phase exists to close, and under-reach is invisible to every
 * absence assertion in this file — the hand-typed roster above, the reach pin
 * and the both-shapes assertion are what stand against it.
 *
 * 24 -> 25 (167-CREDTRUST / plan 01): 0.6 × 42 measured codes (`SIGN_IN_FAILED`
 * arrived) = 25.2, floored to 25 — same rule. ⚠️ THIS ASSERTION IS
 * `toBeGreaterThanOrEqual`, so 24 would have kept passing silently at 42
 * members and NOTHING would have told the next reader to move it — moved
 * anyway per the file's own stated rule, in the same commit as the roster
 * row. The lineage prose above this constant's neighbours had already
 * drifted once at 41 members (it said "0.6 × 40"); corrected to 42 here
 * rather than left to drift a second time.
 *
 * 25 -> 27 (2026-10-06, Phase 164.6.6.3 plan 05 / item 9): `MT5_SERVER_UNKNOWN`
 * arrives. The hand-typed roster held 44 codes at HEAD and holds 45 with it, and the
 * set-equality assertion below agrees with the derived emitter set at 45.
 * 0.6 x 45 = 27.0, floored to 27 - the whole-number case, where "floored" changes
 * nothing, but it is still the rule that produced the value. ⚠️ THE FLOOR WAS ALREADY
 * LOW BEFORE THIS ARRIVAL: at 44 the rule gives 0.6 x 44 = 26.4, floored to 26, yet
 * the constant read 25 (the assertion is `toBeGreaterThanOrEqual`, so it kept passing
 * and nothing told the next reader to move it). The move therefore steps over 26.
 *
 * 25 stays 25 (MERGE 2026-09-23, origin/main into
 * feat/164.6.5-mt5validatewedge): the two notes above each counted ONE arrival
 * onto the same 41-code base and each read 42. The merged roster holds BOTH
 * (`MT5_TERMINAL_UNRESPONSIVE` and `SIGN_IN_FAILED`), 43 codes, and the
 * set-equality assertion below agrees with the derived emitter set at 43.
 * 0.6 × 43 = 25.8, floored to 25 — same rule, no move.
 *
 * 27 stays 27 (2026-10-07, Phase 164.6.6.3.2 plan 01 / item 7): `MT5_VALIDATION_UNCONFIGURED`
 * arrives. The hand-typed roster held 45 codes at HEAD and holds 46 with it, and the
 * set-equality assertion below agrees with the derived emitter set at 46 (that
 * assertion's own failure message was read for the count, not a hand tally).
 * 0.6 x 46 = 27.6, floored to 27 - same rule, no move.
 *
 * 27 -> 28 (2026-10-07, Phase 164.6.6.3.2 plan 02 / item 10): `MT5_TERMINAL_BUSY` arrives.
 * The hand-typed roster holds 47 codes with it, and the set-equality assertion below
 * agrees with the derived emitter set at 47 (read off that assertion's own failure,
 * which listed 47 derived against 46 typed, not a hand tally).
 * 0.6 x 47 = 28.2, floored to 28 - the rule MOVES the floor this time.
 *
 * 28 stays 28 (2026-11-19, Phase 218 plan 03): `MT5_TERMINAL_NOT_READY` arrives, the code
 * the owed gate answers after an unhealed inline scrub. The hand-typed roster holds 48 codes
 * with it, and the set-equality assertion below agrees with the derived emitter set at 48
 * (the arrival assertion's own failure message was read for the delta, not a hand tally).
 * 0.6 x 48 = 28.8, floored to 28 - same rule, no move.
 *
 * 28 -> 30 (2026-11-24, Phase 240 plan 05): `INVALID_REQUEST` and `VENUE_DISABLED` arrive
 * together. The hand-typed roster holds 50 codes with them, and the set-equality assertion
 * below agrees with the derived emitter set at 50 (read off that assertion's own failure,
 * which listed 50 derived against 48 typed, not a hand tally). 0.6 x 50 = 30.0, floored
 * to 30 - the rule MOVES the floor this time.
 *
 * 30 -> 31 (2026-11-25, Phase 225 SIGNINREFUSED): `MT5_SIGN_IN_REFUSED` arrives, the code the
 * validate arm answers for a login-stage -6. The hand-typed roster holds 52 codes with it,
 * and the set-equality assertion below agrees with the derived emitter set at 52 (read off
 * that assertion's own failure, which listed 52 derived against 51 typed, not a hand tally).
 * 0.6 x 52 = 31.2, floored to 31 - the rule MOVES the floor this time.
 *
 * 31 stays 31 (2026-12-06, Phase 265 plan 06): `MT5_SERVER_MISMATCH` arrives, the code the
 * server branch of the account-mismatch bracket answers. The hand-typed roster holds 53 codes
 * with it, and the set-equality assertion below agrees with the derived emitter set at 53 (read
 * off that assertion's own failure, which listed 53 derived against 52 typed, not a hand tally).
 * 0.6 x 53 = 31.8, floored to 31 - same rule, no move.
 *
 * 31 -> 32 (2026-12-20, Phase 290 plan 01): `FX_REFRESH_FAILED` arrives, the one code every
 * arm of `fx_refresh` answers. The hand-typed roster holds 54 codes with it, and the
 * set-equality assertion below agrees with the derived emitter set at 54 (read off that
 * assertion's own failure, which listed 54 derived against 53 typed, not a hand tally).
 * 0.6 x 54 = 32.4, floored to 32 - the rule MOVES the floor this time.
 *
 * 32 -> 33 (2026-12-30, Phase 308): `COIN_NOT_COUNTED` arrives; 55 codes, 0.6 x 55 = 33.0.
 */
const DERIVED_FLOOR = 33;

/**
 * ⭐ THE REACH PIN — hand-typed, because today nothing else asserts WHERE the
 * scanner looked.
 *
 * `dynamicishByFile` pins what the scan could not read. This pins what it was
 * pointed at. Dropping `routers/` from the walk, or dropping a callee from
 * `CALLEE_ARG_SLOT`, would shrink the population SILENTLY — every disposition,
 * fossil and exclusivity check in this file is an ABSENCE assertion and a
 * scanner that finds less satisfies all of them. That is the exact fail-open
 * this guard shipped once already.
 *
 * Structural model: `SEAM_CITATION_SURFACE`'s roster pin in
 * `seam-citations.invariant.test.ts` — a hand-typed population, length-pinned,
 * existence-checked, with the widening rule stated in the failure message.
 *
 * WIDENING RULE: a new emitter subtree or a new minting callee is a REAL
 * change and belongs here, typed by hand, in the same commit as the code that
 * introduced it. Deleting a row to make this pass is always the wrong fix.
 */
const REACH_ROOT = "analytics-service";
const REACH_SUBTREES: readonly string[] = ["main.py", "routers", "services"];
const REACH_CALLEES: readonly string[] = [
  "VenueTransientHTTPException",
  "service_error",
  "service_error_body",
  "service_error_response",
];

describe("[140.5-02 / SEAMPROSE-03] every EMITTED Python error_code has a TypeScript disposition", () => {
  const sites = deriveEmitterSites(ANALYTICS_ROOT);
  const derived = new Set(sites.flatMap((s) => s.codes));

  it("the derivation is NOT VACUOUS — population floor, with its predicate", () => {
    expect(
      derived.size,
      `Derived only ${derived.size} distinct error_code literals from ` +
        `analytics-service/**/*.py minus SCAN_EXCLUSIONS (floor ` +
        `${DERIVED_FLOOR}). PREDICATE: ` +
        `comment-stripped via stripCommentsPreserveLines(src,"py"), then BOTH ` +
        `minting shapes. SHAPE 1 — every bare / subscript / kwarg assignment ` +
        `to error_code, RHS bounded at the first depth-0 comma or newline, all ` +
        `"[A-Z][A-Z0-9_]{2,}" literals inside it. SHAPE 2 — every call to a ` +
        `CALLEE_ARG_SLOT member at expression position (not a def/class head, ` +
        `not inside a string), argument list split at depth-1 commas, code ` +
        `read from that callee's OWN slot: positional 1 for service_error and ` +
        `service_error_response, positional 0 for service_error_body, the ` +
        `code= keyword for VenueTransientHTTPException. A number this low ` +
        `means the SCANNER broke, not that the ` +
        `service stopped emitting codes — and a broken scanner makes every ` +
        `assertion below pass vacuously.`,
    ).toBeGreaterThanOrEqual(DERIVED_FLOOR);
    expect(sites.length).toBeGreaterThanOrEqual(DERIVED_FLOOR);
  });

  it("the derived population matches the hand-typed roster, member for member", () => {
    // ⭐ THE FAIL-LOUD-ARRIVAL ASSERTION. Sorted arrays, not sets, so the
    // failure message NAMES what moved.
    expect([...derived].sort()).toEqual([...EXPECTED_EMITTED_CODES].sort());
  });

  it("EVERY derived code has an explicit disposition — a verdict row or a reasoned exemption", () => {
    const undisposed = [...derived]
      .filter(
        (code) =>
          !VENUE_WIRE_CODE_TO_VERDICT.has(code) &&
          !VENUE_WIRE_CODES_WITHOUT_VERDICT.has(code),
      )
      .sort();
    expect(
      undisposed,
      `These error_codes are EMITTED by analytics-service and TypeScript has ` +
        `no explicit answer for them, so they fall through the substring ` +
        `cascade to whatever an English sentence happens to earn — which is ` +
        `how MISSING_SCOPE rendered "we could not classify this failure" for a ` +
        `key scope the exchange named precisely. Add a row to ` +
        `VENUE_WIRE_CODE_TO_VERDICT, or an entry with a MEASURED reason to ` +
        `VENUE_WIRE_CODES_WITHOUT_VERDICT. Do not delete this test.`,
    ).toEqual([]);
  });

  it("no code is BOTH mapped and exempt — the two dispositions are exclusive", () => {
    const both = [...VENUE_WIRE_CODE_TO_VERDICT.keys()]
      .filter((c) => VENUE_WIRE_CODES_WITHOUT_VERDICT.has(c))
      .sort();
    expect(
      both,
      "A code with a verdict row AND an exemption reason means one of the two " +
        "is stale, and the exemption's prose is now describing behaviour the " +
        "row overrides.",
    ).toEqual([]);
  });

  it("every exemption reason is substantive, not a placeholder", () => {
    for (const [code, reason] of VENUE_WIRE_CODES_WITHOUT_VERDICT) {
      expect(reason.length, `${code}'s exemption reason is a stub`).toBeGreaterThan(
        80,
      );
      expect(reason.toLowerCase()).not.toContain("todo");
    }
  });

  it("every SCAN EXCLUSION reason is substantive, not a placeholder", () => {
    // The same discipline VENUE_WIRE_CODES_WITHOUT_VERDICT is held to, applied
    // to the OTHER way a code can go missing. A silent exclusion and a
    // placeholder exemption are the same defect pointed at different halves.
    for (const x of SCAN_EXCLUSIONS) {
      expect(
        x.reason.length,
        `${x.label}'s exclusion reason is a stub`,
      ).toBeGreaterThan(80);
      expect(x.reason.toLowerCase()).not.toContain("todo");
    }
  });

  it("every SCAN EXCLUSION is PINNED by what it removes — measured, not asserted", () => {
    // ⭐ Mechanism 2 of the three RESEARCH Q6 names, and the one that makes an
    // exclusion falsifiable: re-run the REAL scanner with exactly ONE exclusion
    // lifted and pin the delta. Prose says "it mints nothing"; this says it and
    // reds the day it stops being true. `EXPECTED_NON_LITERAL_STATUS_SITES` in
    // test_raw_5xx_census.py is the precedent.
    const baseline = deriveEmitterSites(ANALYTICS_ROOT);
    for (const x of SCAN_EXCLUSIONS) {
      if (x.removesSites === null) {
        // Pinned by NAME instead — see LOCAL_ARTEFACT_DIRS and the reason.
        expect(x.removesCodes, `${x.label} half-pinned`).toBeNull();
        continue;
      }
      const lifted = deriveEmitterSites(
        ANALYTICS_ROOT,
        SCAN_EXCLUSIONS.filter((o) => o !== x),
      );
      const newCodes = [
        ...new Set(lifted.flatMap((s) => s.codes)),
      ]
        .filter((c) => !baseline.some((s) => s.codes.includes(c)))
        .sort();
      expect(
        {
          sites: lifted.length - baseline.length,
          codes: newCodes,
        },
        `Lifting the "${x.label}" exclusion no longer removes what its pin ` +
          `claims. If the subtree GREW an emitter, the exclusion now hides ` +
          `something real and has to be argued again — do not bump the pin to ` +
          `make this pass. If it SHRANK, say so in the reason.`,
      ).toEqual({ sites: x.removesSites, codes: [...x.removesCodes!] });
    }
  });

  it("no exempt code is a fossil — every exemption names a code that is still EMITTED", () => {
    // The mirror of the disposition check. An exemption for a code nobody emits
    // any more is dead prose accumulating in a table people trust.
    const fossils = [...VENUE_WIRE_CODES_WITHOUT_VERDICT.keys()]
      .filter((c) => !derived.has(c))
      .sort();
    expect(fossils).toEqual([]);
  });

  it("DECLARED BLIND SPOT — the dynamic emitter is SEEN, and yields no literal of its own", () => {
    // ⚠️ Stated as an ASSERTION rather than as prose, so the blind spot cannot
    // quietly widen. `csv_adapter.py`'s validation arm is the one site whose
    // code is computed (`first_rule.upper()`), and the family it opens is
    // unenumerable by any static scan. What the guard CAN hold is that this is
    // the ONLY such site: a second dynamic emitter appearing anywhere else reds
    // here rather than silently shrinking the derived population.
    // ⭐ Re-cut 2026-08-10. This assertion used to pin bare `file:line` pairs —
    // the SAME stale-coordinate defect that `seam-citations.invariant.test.ts`
    // exists to ban in comments, reproduced inside an assertion. It went red
    // because Phase 153.3 legitimately edited `mt5.py` and the site moved
    // 242 → 363. Nothing about the blind spot changed; only an address did.
    //
    // ⛔ Bumping the integer would re-arm the same trap, so the oracle is now
    // file → COUNT. It keeps every bit of the guard's power — a new dynamic
    // emitter in a NEW file reds (new key), and a SECOND one in an
    // already-listed file also reds (count changes) — while being immune to
    // code moving up or down within a file, which is not a fact worth failing on.
    const dynamicishByFile: Record<string, number> = {};
    for (const s of sites.filter((x) => x.codes.length === 0)) {
      dynamicishByFile[s.file] = (dynamicishByFile[s.file] ?? 0) + 1;
    }
    expect(
      dynamicishByFile,
      "An error_code assignment yielded no literal code. Either it FORWARDS a " +
        "code computed elsewhere (fine — add it below with its reason), or it " +
        "is a NEW dynamic emitter, which widens a blind spot this guard exists " +
        "to keep declared and narrow. Counts are per file: a second dynamic " +
        "emitter inside an already-listed file reds here too.",
    //
    // 8 → 10 keys (2026-08-14, Phase 153.7-01 / WIZFORM-02). ⛔ NO BLIND SPOT
    // WIDENED — the ROOT moved from `analytics-service/services` to
    // `analytics-service`, and the only two `error_code =` assignments that
    // live outside `services/` are both literal-less FORWARDS of a code
    // computed inside `services/`: `cron.py` reads `validation.get(…)` and
    // `process_key.py` reads `val.error_code`. Neither mints a code, which is
    // why the derived population is UNCHANGED by the root move and only this
    // pin records it. If a root widening ever moves the population instead of
    // this pin, an exclusion is wrong — stop and re-measure.
    //
    // 10 → 12 keys (2026-08-14, Phase 153.7-01 / WIZFORM-02). The CALL shape
    // has literal-less sites too, and they are counted on exactly the same rule
    // rather than dropped: `exchange.py` and `portfolio.py` each raise one
    // `VenueTransientHTTPException(code=<computed>)` forwarding a code the
    // validation result already carries. ⭐ Dropping a literal-less CALL
    // instead of counting it is the failure mode this pin exists for — a future
    // dynamic ROUTER code would then shrink the population with nothing
    // reddening, which is the same silence that let MT5_GATEWAY_UNCONFIGURED
    // reach a user as UNKNOWN.
    //
    // exchange.py and portfolio.py 1 → 2 (2026-12-10, Phase 274 BINANCEINCOME). Each gains one more
    // literal-less FORWARD, not a new minted code: `/fetch-trades` and `verify_strategy` refuse a
    // refused or incomplete realized read with `VenueTransientHTTPException(code=_read_verdict.reasons[0])`.
    // That value is a closed refusal token from `daily_pnl_read_verdict` (`READ_INCOMPLETE_TOKENS` or
    // `daily_pnl_fetch_error`), computed in `services/`, never exchange text.
    ).toEqual({
      "analytics-service/routers/cron.py": 1,
      "analytics-service/routers/exchange.py": 2,
      "analytics-service/routers/portfolio.py": 2,
      "analytics-service/routers/process_key.py": 1,
      "analytics-service/services/ingestion/binance.py": 1,
      "analytics-service/services/ingestion/bybit.py": 1,
      "analytics-service/services/ingestion/csv_adapter.py": 1,
      "analytics-service/services/ingestion/deribit.py": 1,
      "analytics-service/services/ingestion/long_fetch.py": 1,
      "analytics-service/services/ingestion/mt5.py": 1,
      "analytics-service/services/ingestion/okx.py": 1,
      "analytics-service/services/ingestion/sfox.py": 1,
    });
  });

  it("REACH PIN — the scan is pointed at the roots and callees it claims", () => {
    // ⭐ NOT a second disposition check. This is the converse: the disposition
    // check asserts an ABSENCE over `derived`, and every absence assertion is
    // satisfied by a scanner that looks nowhere. This asserts a PRESENCE about
    // where it looked, so under-reach reds by name instead of shrinking the
    // population in silence.
    expect(
      relative(process.cwd(), ANALYTICS_ROOT).split(sep).join("/"),
      "the scan root moved. The boundary is 'every code that can reach a " +
        "user-facing surface', not a subtree — re-narrowing it is what let a " +
        "routers/ code reach a user as UNKNOWN while this file stayed green.",
    ).toBe(REACH_ROOT);

    expect(
      [...CALLEE_ARG_SLOT.keys()].sort(),
      "a minting callee was dropped from CALLEE_ARG_SLOT. Every code that " +
        "callee mints leaves the population at once, and nothing else in this " +
        "file can tell: the disposition, fossil and exclusivity checks are all " +
        "absence assertions and a smaller population satisfies all three. " +
        "Adding a callee is a real widening and belongs in REACH_CALLEES, " +
        "hand-typed, in the same commit as the code that introduced it.",
    ).toEqual([...REACH_CALLEES].sort());

    // ...and the walk must actually REACH each pinned subtree on disk. A
    // pinned root that the walker never descends into is a claim, not a fact.
    const scannedTops = new Set(
      sites.map((s) => s.file.split(sep).join("/").split("/")[1]),
    );
    for (const subtree of REACH_SUBTREES) {
      expect(
        scannedTops.has(subtree),
        `the walk produced no emitter site under analytics-service/${subtree}. ` +
          `Either an exclusion now swallows it, or the walker stopped ` +
          `descending. routers/ is the one that failed WIZFORM-02.`,
      ).toBe(true);
    }
  });

  it("BOTH SHAPES are present in the discovered set — proven, not inspected", () => {
    // PRD success criterion 1. Two lines that make "the shape matcher silently
    // stopped matching" impossible to ship green: MISSING_SCOPE can ONLY arrive
    // via the assignment shape (exchange.py's parenthesised multi-line ternary)
    // and MT5_GATEWAY_UNCONFIGURED can ONLY arrive via the call shape
    // (`raise service_error(500, "MT5_GATEWAY_UNCONFIGURED", …)`), so one of
    // each is a live proof that both halves of the discovery are running.
    expect(
      derived.has("MISSING_SCOPE"),
      "the ASSIGNMENT shape found nothing. MISSING_SCOPE is set by " +
        "exchange.py's parenthesised multi-line ternary and is the single " +
        "worst code to lose — it is the one that was already rendering " +
        "UNKNOWN/500 for a key scope the exchange named precisely.",
    ).toBe(true);
    expect(
      derived.has("MT5_GATEWAY_UNCONFIGURED"),
      "the CALL shape found nothing. MT5_GATEWAY_UNCONFIGURED is raised as " +
        "service_error(500, ...) in routers/exchange.py and is the code the " +
        "Phase 153 span measured reaching a user as UNKNOWN. Its absence here " +
        "means the population has silently reverted to the reach that failed.",
    ).toBe(true);

    // ⚠️ And the PROVENANCE, so the pair cannot be satisfied by accident: each
    // code must be carried by a site of the shape it is supposed to prove.
    const shapesOf = (code: string) =>
      [
        ...new Set(
          sites.filter((s) => s.codes.includes(code)).map((s) => s.shape),
        ),
      ].sort();
    expect(shapesOf("MISSING_SCOPE")).toEqual(["assignment"]);
    expect(shapesOf("MT5_GATEWAY_UNCONFIGURED")).toEqual(["call"]);
  });

  it("FALSIFIER — a NEW undisposed service_error(...) code in routers/ reds the gate, by name", () => {
    // ⭐ THIS ROW IS THE PHASE'S DEFINITION OF DONE. Layers 1 and 2 (the
    // SELF-TESTs and the reach pin) prove the predicate matches the shape and
    // that the scan is pointed at the real tree. Neither proves the COMPOSED
    // guard reds. This does: the REAL `deriveEmitterSites(root)` over a
    // synthetic root, through the REAL disposition filter — both live Maps,
    // not a copy of them.
    //
    // ⛔ NOT a throwaway `.py` committed under `analytics-service/routers/`.
    // That file would be found by this scan, by `test_raw_5xx_census.py` and by
    // mypy/ruff, and deleting it later would re-open the hole. mkdtempSync is
    // the established in-repo idiom (`gitleaks-allowlist.test.ts` and four
    // siblings); no new technique.
    const tmp = mkdtempSync(join(tmpdir(), "seam-venue-falsifier-"));
    try {
      mkdirSync(join(tmp, "routers"), { recursive: true });
      writeFileSync(
        join(tmp, "routers", "zzz.py"),
        [
          "async def probe_something() -> None:",
          "    if not configured:",
          "        raise service_error(",
          "            500,",
          '            "ZZZ_FALSIFIER_ROUTER_CODE",',
          '            dependency="zzz-gateway",',
          "            retryable=False,",
          '            detail="A synthetic emitter. If this stops being discovered, the guard has gone blind.",',
          "        )",
        ].join("\n"),
      );

      // ⭐ 153.7 review WR-03 — THE SECOND SYNTHETIC FILE, and it is a different
      // hazard from the first, not a copy of it. The first proves the composed
      // guard reds for a NEW code; this one proves it reds for a new code
      // written the MODULE-QUALIFIED way, which the matcher rejected outright
      // until this fix. A rejected site yields no site at all — not even a
      // literal-less one — so it escapes `dynamicishByFile` too and every
      // absence assertion in this file stays green while a code reaches a user.
      // Neutering the qualifier group in `CALLEE_CALL_RE` must red THIS
      // assertion by name.
      writeFileSync(
        join(tmp, "routers", "zzz_qualified.py"),
        [
          "from services import error_contract",
          "",
          "async def probe_something_else() -> None:",
          "    if not configured:",
          "        raise error_contract.service_error(",
          "            500,",
          '            "ZZZ_FALSIFIER_QUALIFIED_CODE",',
          '            dependency="zzz-gateway",',
          "            retryable=False,",
          '            detail="A synthetic MODULE-QUALIFIED emitter. WR-03: the matcher used to reject this shape and see nothing at all.",',
          "        )",
        ].join("\n"),
      );

      const synthetic = new Set(
        deriveEmitterSites(tmp).flatMap((s) => s.codes),
      );
      const undisposed = [...synthetic]
        .filter(
          (code) =>
            !VENUE_WIRE_CODE_TO_VERDICT.has(code) &&
            !VENUE_WIRE_CODES_WITHOUT_VERDICT.has(code),
        )
        .sort();
      expect(
        undisposed,
        "A brand-new undisposed code, raised as service_error(...) under a " +
          "routers/ directory, did NOT come back from the composed guard. " +
          "That is the exact condition WIZFORM-02 failed on, and a fix that " +
          "cannot fail this way has closed instances, not the class. ⚠️ If the " +
          "BARE code came back and the QUALIFIED one did not, the regression is " +
          "in CALLEE_CALL_RE's optional qualifier group (153.7 review WR-03) — " +
          "and note what that costs: a qualified call yields NO SITE, so it " +
          "misses dynamicishByFile as well and nothing else in this file reds.",
      ).toEqual([
        "ZZZ_FALSIFIER_QUALIFIED_CODE",
        "ZZZ_FALSIFIER_ROUTER_CODE",
      ]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  /** The ONE scanner, over a source string. Never a second copy of the logic. */
  const scanFixture = (src: string) =>
    scanStrippedSource(stripCommentsPreserveLines(src, "py"));

  it("SELF-TEST — a multi-line `service_error(status, CODE, …)` call is read, and a `def` of it is not", () => {
    // BOTH POLARITIES. The positive half is the exact shape that carries
    // MT5_GATEWAY_UNCONFIGURED in exchange.py, written one argument per line
    // across six lines; the negative half is the definition head in
    // error_contract.py. ⚠️ The negative half does NOT lean on that file's
    // exclusion — this fixture has no path at all, so what is being proved is
    // the `def` guard itself.
    const raised = scanFixture(
      [
        "        raise service_error(",
        "            500,",
        '            "MT5_GATEWAY_UNCONFIGURED",',
        '            dependency="mt5-gateway",',
        "            retryable=False,",
        '            detail="The MetaTrader gateway is not configured. This needs an operator, not a retry.",',
        "        )",
      ].join("\n"),
    );
    expect(raised.map((s) => s.codes)).toEqual([["MT5_GATEWAY_UNCONFIGURED"]]);
    expect(raised.map((s) => s.shape)).toEqual(["call"]);

    // NEGATIVE HALF: the definition mints nothing. A scanner that counted it
    // would put the parameter NAME, or the first thing that looks like a code,
    // into a population that is supposed to name real emitters.
    expect(
      scanFixture(
        [
          "def service_error(",
          "    status_code: int,",
          "    code: str,",
          "    *,",
          "    retryable: bool,",
          ") -> HTTPException:",
        ].join("\n"),
      ),
    ).toEqual([]);

    // ⭐ AND THE OTHER DEFINITION KEYWORD. The fourth callee is a CLASS, so
    // `class VenueTransientHTTPException(HTTPException):` is a definition head
    // that looks exactly like a call with one positional argument. This case
    // was NOT in the researched false-positive census — it was found by the
    // cross-check against the independent Python AST census, which reports no
    // Call node here, and it is why the guard says `def|class` rather than
    // `def`. A regression here is silent: the site yields no literal, so it
    // lands in the blind-spot pin and reads as an honest dynamic emitter.
    expect(
      scanFixture("class VenueTransientHTTPException(HTTPException):"),
    ).toEqual([]);
  });

  it("SELF-TEST — a MODULE-QUALIFIED call is read, and the def/class guard still rejects a definition", () => {
    // ⭐ 153.7 review WR-03. The matcher's lookbehind used to include `.`, which
    // rejected this shape outright — and a rejected site is not a literal-less
    // site: it never reaches `dynamicishByFile` either, so a code minted only
    // this way was invisible to every ABSENCE assertion in this file. Zero such
    // calls exist in the tree today, which is what makes this the cheap moment
    // to close it and the tempting moment to skip it.
    expect(
      scanFixture(
        [
          "        raise error_contract.service_error(",
          "            500,",
          '            "QUALIFIED_CODE",',
          '            dependency="zzz-gateway",',
          "            retryable=False,",
          '            detail="A qualified emitter is still an emitter.",',
          "        )",
        ].join("\n"),
      ).flatMap((s) => s.codes),
    ).toEqual(["QUALIFIED_CODE"]);

    // The keyword-slot callee, qualified, with whitespace around the dot — the
    // second form the widened matcher admits.
    expect(
      scanFixture(
        'raise errors . VenueTransientHTTPException(status_code=424, code="QUALIFIED_KW_CODE")',
      ).flatMap((s) => s.codes),
    ).toEqual(["QUALIFIED_KW_CODE"]);

    // A DOTTED CHAIN longer than one segment matches on its final segment: `b`
    // is preceded by `.`, which the widened lookbehind no longer forbids. Stated
    // as a case because "only one qualifier segment is allowed" would be a real
    // hole and is NOT what shipped.
    expect(
      scanFixture('raise services.error_contract.service_error(500, "CHAINED_CODE")').flatMap(
        (s) => s.codes,
      ),
    ).toEqual(["CHAINED_CODE"]);

    // ⛔ THE NEGATIVE HALVES, which are what make the widening safe rather than
    // merely permissive.
    //
    // 1. The lookbehind still forbids an IDENTIFIER character, so a different
    //    function whose name merely ENDS with a callee name is not a callee.
    expect(
      scanFixture('raise my_service_error(500, "NOT_OUR_EMITTER")'),
    ).toEqual([]);
    // 2. The `def`/`class` guard is untouched and still does the rejecting —
    //    the qualifier group is OPTIONAL, so a bare definition head still
    //    matches the regex and must still be thrown out.
    expect(
      scanFixture(
        ["def service_error(", "    status_code: int,", ") -> HTTPException:"].join("\n"),
      ),
    ).toEqual([]);
    // 3. And a qualified mention inside a STRING is still a mention. This is the
    //    one the widening could plausibly have re-opened: the match now begins
    //    at the QUALIFIER, so `stringMask` has to be consulted at that index and
    //    not at the callee's.
    expect(
      scanFixture('    raise ValueError("Use error_contract.service_error() for 5xx")'),
    ).toEqual([]);
  });

  it("SELF-TEST — a callee name inside a STRING literal is a mention, not a call", () => {
    // ⚠️ THE LOAD-BEARING NEGATIVE. `stripCommentsPreserveLines(src,"py")`
    // deliberately PRESERVES ordinary string contents, so this sentence — which
    // error_contract.py's status validator really raises — survives stripping
    // and matches a naive needle. 6 of the 9 measured false positives are this
    // class. What rejects it is `stringMask`, an expression-position check;
    // the exclusion of error_contract.py is a SECOND, independent reason and is
    // deliberately not what this asserts.
    expect(
      scanFixture(
        'raise ValueError(f"Use service_error() for 5xx. got {status_code!r}")',
      ),
    ).toEqual([]);
    // ...and a `detail=` string that happens to contain an UPPER_SNAKE word is
    // not a code either: the code argument must be the WHOLE argument.
    expect(
      scanFixture(
        'raise service_error(500, "REAL_CODE", detail="not a DECOY_CODE here")',
      ).flatMap((s) => s.codes),
    ).toEqual(["REAL_CODE"]);
  });

  it("SELF-TEST — every CALLEE_ARG_SLOT member reads the code from ITS OWN slot", () => {
    // ⚠️ One fixture per member, because the slot is not constant. The
    // `service_error_body` case is the trap: it takes the code FIRST, so a
    // constant "second positional" rule reads `retryable=` or nothing at all.
    const fixtures: [string, string, string][] = [
      ["service_error", 'raise service_error(500, "POSITIONAL_ONE", retryable=False)', "POSITIONAL_ONE"],
      [
        "service_error_response",
        'return service_error_response(424, "RESPONSE_ONE", retryable=True)',
        "RESPONSE_ONE",
      ],
      [
        "service_error_body",
        'body = service_error_body("CODE_FIRST", retryable=False, detail="x")',
        "CODE_FIRST",
      ],
      [
        "VenueTransientHTTPException",
        'raise VenueTransientHTTPException(status_code=424, code="KEYWORD_ONLY", recoverable=True)',
        "KEYWORD_ONLY",
      ],
    ];
    expect(
      fixtures.map(([callee]) => callee).sort(),
      "a callee was added to or dropped from CALLEE_ARG_SLOT without a slot " +
        "fixture — the slot is the thing most likely to be silently wrong",
    ).toEqual([...CALLEE_ARG_SLOT.keys()].sort());
    for (const [callee, src, expected] of fixtures) {
      expect(
        scanFixture(src).flatMap((s) => s.codes),
        `${callee} did not read its code out of slot ` +
          `${String(CALLEE_ARG_SLOT.get(callee))}`,
      ).toEqual([expected]);
    }
    // NEGATIVE HALF: reading `service_error_body` as if it were
    // `service_error` would find the code in the SECOND argument. It must not.
    expect(
      scanFixture('body = service_error_body("CODE_FIRST", detail="SECOND_SLOT_DECOY")')
        .flatMap((s) => s.codes),
    ).toEqual(["CODE_FIRST"]);
  });

  it("SELF-TEST — a call that FORWARDS a computed code is counted, not dropped", () => {
    // The `Counter`-not-`frozenset` discipline. A forwarded code yields no
    // literal, and the site still has to appear — in dynamicishByFile — or a
    // future dynamic router code shrinks the population in silence. Both live
    // shapes: a subscript forward and a dict-lookup forward.
    const forwards = scanFixture(
      [
        "        raise VenueTransientHTTPException(",
        "            status_code=424,",
        '            code=validation["error_code"],',
        "        )",
        "        raise service_error(500, result.error_code, retryable=False)",
      ].join("\n"),
    );
    expect(forwards.map((s) => s.shape)).toEqual(["call", "call"]);
    expect(
      forwards.map((s) => s.codes),
      "a literal-less code argument must yield a SITE with no codes, never no " +
        "site at all",
    ).toEqual([[], []]);
  });

  it("SELF-TEST — the `tests` exclusion skips a fixture code, and the SAME content outside it is read", () => {
    // BOTH POLARITIES, and the NEGATIVE half is the load-bearing one: an
    // exclusion predicate written as a SUBSTRING (`rel.includes("tests")`)
    // would also swallow a real `services/backtests/…` emitter, and every
    // absence assertion in this file would stay green while the population
    // silently shrank. So the positive half — "the same bytes OUTSIDE a
    // `tests` segment still yield the code" — is what proves the rule is
    // scoped to a path SEGMENT and not to a name fragment.
    const tmp = mkdtempSync(join(tmpdir(), "seam-venue-exclusion-"));
    try {
      const body = 'error_code = "SOME_FUTURE_CODE"\n';
      mkdirSync(join(tmp, "tests"), { recursive: true });
      writeFileSync(join(tmp, "tests", "test_fixture.py"), body);
      mkdirSync(join(tmp, "services", "backtests"), { recursive: true });
      writeFileSync(join(tmp, "services", "backtests", "real.py"), body);

      const found = deriveEmitterSites(tmp);
      expect(
        found.map((s) => s.file.split(sep).slice(-2).join("/")).sort(),
        "the `tests` SEGMENT rule must skip tests/test_fixture.py and KEEP " +
          "services/backtests/real.py — a substring rule drops both",
      ).toEqual(["backtests/real.py"]);
      expect(found.flatMap((s) => s.codes)).toEqual(["SOME_FUTURE_CODE"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("SELF-TEST — the scanner reads a code out of the RHS of a multi-line ternary", () => {
    // BOTH POLARITIES. The negative half is the load-bearing one: a scanner
    // narrowed until it matches nothing would satisfy every absence assertion
    // above. This is the exact shape that carries MISSING_SCOPE in exchange.py.
    const ternary = [
      'result["error_code"] = (',
      '    "TRADE_SCOPE"',
      '    if perms.get("trade")',
      '    else "MISSING_SCOPE"',
      ")",
    ].join("\n");
    ASSIGNMENT_RE.lastIndex = 0;
    const m = ASSIGNMENT_RE.exec(ternary);
    expect(m, "the assignment head was not matched at all").not.toBeNull();
    const rhs = rhsWindow(ternary, (m as RegExpExecArray).index + m![0].length);
    const found: string[] = [];
    CODE_LITERAL_RE.lastIndex = 0;
    let lit: RegExpExecArray | null;
    while ((lit = CODE_LITERAL_RE.exec(rhs)) !== null) found.push(lit[1]);
    expect(found.sort()).toEqual(["MISSING_SCOPE", "TRADE_SCOPE"]);
  });

  it("SELF-TEST — a code inside a COMMENT is not an emitter", () => {
    // DEF-16-2, live in this very tree: `exchange.py` carries
    // `error_code="MISSING_SCOPE"` inside a comment, and `long_fetch.py` carries
    // `error_code="PROBE_FAILED"` inside another. A raw grep counts both.
    const src = [
      '# at :1043 below sets error_code="COMMENT_ONLY_CODE"',
      'result["error_code"] = "REAL_CODE"',
    ].join("\n");
    const stripped = stripCommentsPreserveLines(src, "py");
    expect(stripped).not.toContain("COMMENT_ONLY_CODE");
    expect(stripped).toContain("REAL_CODE");
  });

  it("SELF-TEST — the kwarg form and the bare form are both matched, and `==` is not", () => {
    for (const shape of [
      'error_code="KWARG_CODE",',
      '    error_code = "BARE_CODE"',
      '    result["error_code"] = "SUBSCRIPT_CODE"',
    ]) {
      ASSIGNMENT_RE.lastIndex = 0;
      expect(ASSIGNMENT_RE.exec(shape), `unmatched: ${shape}`).not.toBeNull();
    }
    // NEGATIVE HALF: a COMPARISON is not an assignment. The Python test suite
    // is full of `assert result["error_code"] == "MISSING_SCOPE"`, and counting
    // those as emitters would make the population a fiction.
    ASSIGNMENT_RE.lastIndex = 0;
    expect(
      ASSIGNMENT_RE.exec('assert result["error_code"] == "MISSING_SCOPE"'),
    ).toBeNull();
  });

  it("SELF-TEST (164.8.2) — a matched kwarg ALWAYS carries its `=`, so codeArgumentOf's indexOf cannot miss", () => {
    // WHY THIS ARM EXISTS. `codeArgumentOf` narrows a keyword argument with
    // `arg.slice(arg.indexOf("=", kw.index) + 1)` and does NOT check the index,
    // which everywhere else in this campaign is the vacuity shape. Here it is
    // genuinely unreachable — but only because of a property of KEYWORD_ARG_RE,
    // and a property nothing pinned is a property a future edit can delete. This
    // is that pin.
    const shapes = [
      'error_code="A_CODE"',
      "  error_code = 'B_CODE'",
      "\terror_code\t=\tC",
      "_x9 =D",
      // The shape that pins the LOAD-BEARING half: the value itself contains an
      // `=`. Under the real regex the match ends at the FIRST `=` (`kw[0]` is
      // `"a="`), so `indexOf("=", kw.index)` lands on that one. A prefix pattern
      // that could swallow an `=` (e.g. `([^\s]*)` instead of `([A-Za-z_]\w*)`)
      // would end the match at the SECOND `=` while `indexOf` still found the
      // first — a silently wrong slice, which the identity below reds on.
      "a=b=c",
    ];
    for (const arg of shapes) {
      const kw = KEYWORD_ARG_RE.exec(arg);
      expect(kw, `unmatched: ${JSON.stringify(arg)}`).not.toBeNull();
      // (a) the match is anchored at 0, and (b) the first `=` at or after it is
      // real — the two facts the un-narrowed slice rests on.
      expect(kw!.index).toBe(0);
      const at = arg.indexOf("=", kw!.index);
      expect(at, `no "=" in ${JSON.stringify(arg)}`).toBeGreaterThanOrEqual(0);
      // …and it is the `=` the regex itself consumed, not a later one.
      expect(at).toBe(kw![0].length - 1);
    }
    // NEGATIVE HALF: no match ⇒ the slice never runs, so an `=`-less argument
    // never reaches the un-narrowed line at all.
    expect(KEYWORD_ARG_RE.exec('"NOT_A_KWARG"')).toBeNull();
    expect(KEYWORD_ARG_RE.exec("code == \"CMP\"")).toBeNull();
  });
});

/**
 * ── THE CSV RULE FAMILY (Phase 215 SC-7a, D-161-01) ─────────────────────────
 *
 * `csv_adapter.py` sets `error_code=first_rule.upper()`, so every rule the
 * validator can report first is a wire code. The literal scan above cannot see
 * them. This block enumerates them from `csv_validator.py`'s source and requires
 * each to have a label or a reasoned exemption.
 *
 * SIBLING, NOT JOINED to the derived population: that population is literal
 * `error_code` sites, and joining the family would move `EXPECTED_EMITTED_CODES`,
 * its floor and the verdict exemption table, none of which are about this.
 *
 * Its INDEPENDENT twin is `analytics-service/tests/test_csv_rule_family_oracle.py`,
 * which executes the validator instead of reading it. Test (4) below compares the
 * two, so a rule one derivation sees and the other does not reds too.
 */
const VALIDATOR_PATH = "analytics-service/services/csv_validator.py";
const ADAPTER_PATH = "analytics-service/services/ingestion/csv_adapter.py";
const ORACLE_PATH = "analytics-service/tests/test_csv_rule_family_oracle.py";

/** The wire code as `csv_adapter` builds it, minus an argument: `coerce_dtype('x')` -> `COERCE_DTYPE`. */
const csvWireKey = (rule: string): string =>
  rule.replace(/\([^)]*\)\s*$/, "").trim().toUpperCase();

/**
 * Pandera BUILT-IN check names appear in no source literal, so a text scan cannot
 * find them; the pytest oracle finds them by running the schemas on broken frames
 * and owns the evidence. They are hand-typed here, and test (4) holds them equal
 * to the oracle's set. CSV_VALIDATION_FAILED is what the adapter emits when the
 * error list is empty (it lives in `csv_adapter.py`, not the validator).
 */
const HAND_TYPED_NON_LITERAL_MEMBERS: readonly string[] = [
  "COERCE_DTYPE",
  "COLUMN_IN_DATAFRAME",
  "CSV_VALIDATION_FAILED",
  "DTYPE",
  "NOT_NULLABLE",
];

/** The members a text scan of the validator is expected to add to the five above. */
const csvRuleCodeFamily = (): Set<string> => {
  const src = stripCommentsPreserveLines(
    readFileSync(join(process.cwd(), VALIDATOR_PATH), "utf8"),
    "py",
  );
  const found = new Set<string>(HAND_TYPED_NON_LITERAL_MEMBERS);
  for (const m of src.matchAll(/"rule":\s*"([A-Za-z0-9_]+)"/g)) {
    found.add(csvWireKey(m[1]));
  }
  for (const m of src.matchAll(/\berror\s*=\s*"([A-Za-z0-9_]+)"/g)) {
    found.add(csvWireKey(m[1]));
  }
  return found;
};

const CSV_RULE_CODE_FAMILY: ReadonlySet<string> = csvRuleCodeFamily();

/**
 * Members with no `CSV_RULE_LABELS` key, each with a MEASURED reason. Same
 * discipline as `VENUE_WIRE_CODES_WITHOUT_VERDICT`: over 80 characters, no
 * placeholder. Hand-typed, so a new member has to be argued by a person.
 */
const CSV_RULE_FAMILY_EXEMPTIONS: Readonly<Record<string, string>> = {
  AUTO_NORMALIZED_PERCENT_FORM:
    "An info flag, not an error: the validator appends it to info_flags when it " +
    "divides a percent-form daily_return column by 100, and it is never the " +
    "errors[0] that csv_adapter upper-cases into error_code, so it never reaches " +
    "a user as a rejection code or a rule label.",
  DATE_FORMAT_NORMALIZED:
    "An info flag, not an error: the validator appends it to info_flags when it " +
    "re-reads an unambiguous day-first date column, and it is never the " +
    "errors[0] that csv_adapter upper-cases into error_code, so it never reaches " +
    "a user as a rejection code or a rule label.",
  DAILY_RETURN_TOTAL_LOSS:
    "An info flag, not an error: the validator appends it to info_flags when an " +
    "accepted file holds a day of -100% or worse, and it is never the errors[0] " +
    "that csv_adapter upper-cases into error_code, so it never reaches a user as " +
    "a rejection code or a rule label.",
  DATE_FORMAT_AMBIGUOUS:
    "A producer-authored error rule that carries its own sentence in the message " +
    "field; CsvValidationEnvelope shows that sentence for a rule with no label " +
    "(hasCsvRuleLabel is false), which CsvValidationEnvelope.producer-parity.test.tsx " +
    "pins, so a CSV_RULE_LABELS key would replace the better text with a generic one.",
  PARSE_ERROR:
    "A producer-authored error rule that carries its own sentence in the message " +
    "field (the file could not be read as a table); CsvValidationEnvelope shows " +
    "that sentence for a rule with no label, which the producer-parity test pins, " +
    "so a CSV_RULE_LABELS key would replace the specific text with a generic one.",
  NUMBER_FORMAT_UNCLEAR:
    "A producer-authored error rule that carries its own sentence in the message " +
    "field (the number whose comma could mean two things, and how to write it); " +
    "CsvValidationEnvelope shows that sentence for a rule with no label, so a " +
    "CSV_RULE_LABELS key would replace the specific text with a generic one.",
  EMPTY:
    "A producer-authored error rule that carries its own sentence in the message " +
    "field (the file has no data rows); CsvValidationEnvelope shows that sentence " +
    "for a rule with no label, which the producer-parity test pins, so a " +
    "CSV_RULE_LABELS key would replace the specific text with a generic one.",
  TOO_MANY_ROWS:
    "A producer-authored error rule that carries its own sentence in the message " +
    "field (the row cap and the file's count); CsvValidationEnvelope shows that " +
    "sentence for a rule with no label, which the producer-parity test pins, so a " +
    "CSV_RULE_LABELS key would replace the specific numbers with a generic label.",
  CSV_VALIDATION_FAILED:
    "The adapter's own fallback code for an empty error list, not a rule name. " +
    "It is a registered WizardErrorCode with its own title, cause and fix in " +
    "wizardErrors.ts, so it is resolved by the code table rather than by the " +
    "per-rule CSV_RULE_LABELS table.",
};

/** Hand-typed: the family size measured 2026-11-15 (5 custom + 4 built-in + 8 bespoke + 2 flags + 1 fallback). */
const CSV_RULE_FAMILY_FLOOR = 20;

describe("CSV rule family (Phase 215 SC-7a, D-161-01)", () => {
  it("(1) every family member has a CSV_RULE_LABELS key or a reasoned exemption", () => {
    const labelled = new Set(Object.keys(CSV_RULE_LABELS).map(csvWireKey));
    const undisposed = [...CSV_RULE_CODE_FAMILY]
      .filter((c) => !labelled.has(c) && !(c in CSV_RULE_FAMILY_EXEMPTIONS))
      .sort();
    expect(
      undisposed,
      "These rules can become the wire error_code (csv_adapter upper-cases the " +
        "first failing rule) and have neither a CSV_RULE_LABELS key nor an entry " +
        "in CSV_RULE_FAMILY_EXEMPTIONS. Add a label, or an exemption with a " +
        "measured reason, and add the rule to the pytest oracle's EXPECTED_FAMILY.",
    ).toEqual([]);
  });

  it("(2) no exemption is stale, and none is also labelled", () => {
    const labelled = new Set(Object.keys(CSV_RULE_LABELS).map(csvWireKey));
    const stale = Object.keys(CSV_RULE_FAMILY_EXEMPTIONS)
      .filter((c) => !CSV_RULE_CODE_FAMILY.has(c))
      .sort();
    expect(stale, "an exemption names a rule the validator no longer has").toEqual([]);
    const both = Object.keys(CSV_RULE_FAMILY_EXEMPTIONS)
      .filter((c) => labelled.has(c))
      .sort();
    expect(both, "a labelled rule must not also carry an exemption").toEqual([]);
    for (const [code, reason] of Object.entries(CSV_RULE_FAMILY_EXEMPTIONS)) {
      expect(reason.length, `${code}'s exemption reason is a stub`).toBeGreaterThan(80);
      expect(reason.toLowerCase()).not.toContain("todo");
    }
  });

  it("(3) the family is not vacuous", () => {
    expect(CSV_RULE_CODE_FAMILY.size).toBeGreaterThanOrEqual(CSV_RULE_FAMILY_FLOOR);
  });

  it("(4) the scan agrees with the pytest oracle that executes the validator", () => {
    const oracle = readFileSync(join(process.cwd(), ORACLE_PATH), "utf8");
    const setOf = (name: string): string[] => {
      const block = new RegExp(`${name}\\s*=\\s*frozenset\\(\\s*\\{([^}]*)\\}`).exec(oracle);
      expect(block, `${name} not found in ${ORACLE_PATH}`).not.toBeNull();
      return [...block![1].matchAll(/"([A-Z0-9_]+)"/g)].map((m) => m[1]);
    };
    const oracleErrors = new Set([
      ...setOf("CUSTOM_CHECKS"),
      ...setOf("PANDERA_BUILTINS"),
      ...setOf("BESPOKE_RULES"),
      ...setOf("ADAPTER_FALLBACK"),
    ]);
    const oracleFlags = new Set(setOf("INFO_FLAG_RULES"));
    expect(oracleErrors.size).toBeGreaterThanOrEqual(CSV_RULE_FAMILY_FLOOR - oracleFlags.size);
    expect([...CSV_RULE_CODE_FAMILY].sort()).toEqual(
      [...oracleErrors, ...oracleFlags].sort(),
    );
    // The two flags are exactly the exemptions that say "info flag".
    expect([...oracleFlags].sort()).toEqual(
      Object.entries(CSV_RULE_FAMILY_EXEMPTIONS)
        .filter(([, reason]) => reason.startsWith("An info flag"))
        .map(([code]) => code)
        .sort(),
    );
  });

  it("(5) the adapter still emits the fallback code and upper-cases the first rule", () => {
    const adapter = readFileSync(join(process.cwd(), ADAPTER_PATH), "utf8");
    expect(adapter).toContain("first_rule.upper()");
    expect(adapter).toContain('"CSV_VALIDATION_FAILED"');
  });
});
