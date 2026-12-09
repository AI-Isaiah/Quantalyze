/**
 * Phase 277 plan 01 (DEBT-04): the unbounded-select census POLICY. Words and numbers only.
 *
 * `scan.ts` is mechanism and reads every list below through the `ScanPolicy` object it is handed,
 * never from a literal of its own, so a later plan changes the policy without touching a visitor.
 * Nothing here imports from `@/`: this directory lives under `scripts/` so that nothing the app
 * bundles pulls `typescript` in (the `copy-census` header rule).
 *
 * WHY THE CAP IS 1000. Hosted PostgREST answers at most `max_rows` rows to a read with no `Range`,
 * and `max_rows` is 1000 on this project. A read that does not ask for more, and does not detect
 * that it reached the cap, silently stops there: the rows past the 1000th are simply missing and
 * nothing errors. That is the defect class this gate exists for.
 */
import type { ScanPolicy } from "./scan";

/** Method names that bound a chain by syntax. `csv` is not here: it is not in the locked list. */
export const BOUND: ReadonlySet<string> = new Set(["limit", "range", "single", "maybeSingle"]);

/**
 * Helpers that take a query builder as argument 0 and return the same builder. An ALLOWLIST: a
 * `/^with[A-Z]/` pattern would follow a helper that returns something else and call it a builder.
 */
export const WRAPPERS: ReadonlySet<string> = new Set(["withPublishedOnly", "withPublishedOrOwner"]);

/** Helpers that drain a table through a page factory. Their factory's own limit is a page size. */
export const PAGINATORS: ReadonlySet<string> = new Set(["readAllPages", "readAllRanges", "drainById"]);

/** The properties of the object handed to a paginator that hold the page factory. */
export const PAGE_FACTORY_PROPS: ReadonlySet<string> = new Set(["fetchPage", "fetchRange"]);

/** PostgREST's `max_rows` on the hosted project: the most one request can return. */
export const PAGE_CAP = 1000;

/**
 * Option keys that aim a `.limit` / `.range` at an EMBEDDED resource: `.limit(n, { referencedTable })`
 * cuts the embedded rows, not the root rows, so it is not a bound on the read it sits on.
 */
export const EMBEDDED_OPTION_KEYS: ReadonlySet<string> = new Set(["referencedTable", "foreignTable"]);

/** The scan root, repo-relative. Tests, fixtures and `node_modules` under it are skipped by the walk. */
export const SCAN_ROOT = "src";

/**
 * The closed reason-class set for a LEDGER row (OQ1). A row is the reviewed claim that a read the
 * scanner could not bound by syntax is bounded by construction. It is never a way to excuse a read
 * of a table that grows with time or with the platform: such a read is a defect and is fixed.
 */
export const BOUND_CLASSES: Readonly<Record<string, string>> = {
  UK: "equality on a primary or unique key",
  IN: ".in(<unique col>, list) over a list that is itself bounded; the note states how the list is derived",
  REF: "closed reference table or curated platform list",
  MUT: "mutation filtered to at most a few rows by a unique key",
  PS: "parent-scoped entity set created by the parent's own action: bounded by human usage, not by a schema cap; refused for any table with a time-driven writer",
  UIS: "bounded by a partial unique index; the note names the index",
  WC: "bounded by a writer-side constant; the note names the constant and its writer",
  RET: "bounded by a retention sweep that runs; the note names the sweep",
  OP: "operational singleton (for example the running row of one cron name)",
};

/**
 * Tables with a TIME-DRIVEN writer: a cron, a sync or an append-only log adds rows with no action
 * by the row's parent, so the row set grows with time and a `PS` row (bounded by human usage) is
 * refused for them. The class claim is checked here instead of left to a note. Every name is one
 * a ledger note or RESEARCH calls time-driven. The Python gate declares the same list
 * (`TIME_DRIVEN_TABLES` in `analytics-service/tests/test_unbounded_select_census.py`): keep the
 * two in step.
 *   portfolio_alerts      the weekly rebalance_drift stream (`portfolio_alerts_rebalance_drift_weekly`)
 *   compute_jobs          one row per enqueue, every cron sweep
 *   cron_runs             one row per cron invocation
 *   trades, positions, funding_fees   the exchange sync's fills, snapshots and funding charges
 *   audit_log             one row per audited action
 *   match_batches, match_candidates   one batch per match run; a retention sweep keeps the newest 7
 *   token_price_history   one row per symbol per day
 */
export const TIME_DRIVEN_TABLES: ReadonlySet<string> = new Set([
  "portfolio_alerts",
  "compute_jobs",
  "cron_runs",
  "trades",
  "positions",
  "funding_fees",
  "audit_log",
  "match_batches",
  "match_candidates",
  "token_price_history",
]);

/** The three remedies, quoted in every UNACCOUNTED message. */
export const REMEDIES =
  "remedies: (1) COUNT with `head: true`; (2) `.range()` or keyset pagination that reads every page; " +
  "(3) an explicit `.limit(N)` that detects reaching its cap";

/** Is `token` one of the nine ledger classes? `hasOwn`, so `toString` and `__proto__` are not classes. */
export function isValidClass(token: string): boolean {
  return Object.prototype.hasOwnProperty.call(BOUND_CLASSES, token);
}

export const POLICY: ScanPolicy = {
  bound: BOUND,
  wrappers: WRAPPERS,
  paginators: PAGINATORS,
  pageFactoryProps: PAGE_FACTORY_PROPS,
  pageCap: PAGE_CAP,
  embeddedOptionKeys: EMBEDDED_OPTION_KEYS,
};
