/**
 * Phase 170.6.1.1 ANONKEYID (D-02, O-1) - static census pin for anonymous `strategies` readers.
 *
 * WHY THIS EXISTS. Phase 170.6.1.1 revokes `anon`'s table-level SELECT on `public.strategies`
 * and re-grants it column by column, WITHOUT `api_key_id`. After that, an anonymous query that
 * names `api_key_id`, or selects `*` (which PostgREST expands to every column, `api_key_id`
 * included), fails with 42501 and the page behind it is an outage. PR-A narrowed every anonymous
 * reader to `STRATEGY_PUBLIC_COLUMNS` (or `"id"`) ahead of the revoke; this file keeps it that
 * way, so the NEXT anonymous wildcard reader fails a unit test before it ships, not in production.
 *
 * WHAT IT PINS.
 *   1. `getStrategiesByCategory` and `getFactsheetDetail`
 *      (`src/lib/queries.ts`): the `.select(` that follows the function's `.from("strategies")`
 *      contains `STRATEGY_PUBLIC_COLUMNS`, is not a wildcard, and does not name `api_key_id`.
 *      A function, `.from("strategies")` or `.select(` that cannot be found FAILS (a missing
 *      extraction must never read as a pass).
 *   2. `STRATEGY_PUBLIC_COLUMNS_ARR` holds 23 unique entries and none of `api_key_id`, `aum` or the
 *      internal columns (Phase 305).
 *   2b. Phase 285.1 D-04 / D-07 (2026-12-14): an `anon-public-columns` reader whose select holds a
 *      top-level item exactly `aum` is a violation, and the two anonymous analytics projections
 *      (`CATEGORY_RANKING_ANALYTICS_COLUMNS`, `PUBLIC_ANALYTICS_COLUMNS`) plus both anonymous
 *      readers' select text name none of the trade, volume or exposure blobs.
 *   3. The landing page's strategies count (`src/app/(marketing)/page.tsx`) selects `"id"`.
 *      A HEAD count expands a wildcard against the column grants too (measured on the simulated
 *      revoke: HTTP 401), so a `"*"` count is the same outage.
 *   2c. Phase 297 ([285.1-CENSUS-ALIAS-BLOB]): every item is resolved to the column it READS before it is
 *      matched (`resolveSelectLeaves`, `src/test/helpers/select-census.ts`): an aliased `aum`, a cast
 *      `aum`, a path off a blob and a blob inside an embedded `strategy_analytics` select are each a
 *      violation, on the anonymous-route scan and on the `anon-public-columns` readers alike.
 *   4. Every non-test `.ts`/`.tsx` file under the src/app directories of every anonymous route.
 *      The route axis is DERIVED, not hand-listed (Phase 248 SQLGATES2, SQLG-01): `PUBLIC_ROUTES`
 *      is read out of `src/proxy.ts` with `parsePublicRoutes` (the tested parser of
 *      `scripts/check-route-contract.ts`; the const stays non-exported because Next allows the
 *      proxy file a single exported function), plus the two pass-throughs the anon gate lets
 *      through without a `PUBLIC_ROUTES` entry (`/` and `/auth/callback`), each pinned by its
 *      literal proxy text, and the anon-gate condition itself is pinned so a third pass-through
 *      fails by name. Any `from("strategies")` whose following `.select(` argument starts with
 *      `*`, has a top-level `*` item, contains `api_key_id`, or (Phase 285.1 SC-1, 2026-12-14) has a
 *      top-level item exactly `aum`, fails unless it matches one
 *      ANON_ROUTE_EXEMPTIONS entry by file AND select text AND an auth literal above the select
 *      (no entry is keyed by a hit count, so a second wildcard beside an exempt read is caught).
 *      The landing page's service-role AUM sum is the one reasoned `aum` exemption (D-06).
 *
 * HONEST SCOPE (orchestrator I2). This pin reads SOURCE TEXT. It cannot see a select whose
 * argument is built from a variable or a helper (a column list assembled elsewhere and passed in:
 * `.select(cols)`), a `from` call whose table name is itself a variable, or a PostgREST embed of
 * `strategies` from another table. Comments inside the select argument are skipped, but a regex
 * literal containing a quote could confuse the argument scanner. Directories that resolve but
 * read strategies only through `src/lib` helpers are scanned and find nothing; only
 * `src/lib/queries.ts` is covered on the reader axis; a route reachable without a session in some
 * way other than the anon gate is not seen. The live probe
 * `src/lib/anon-strategies-live-probe.test.ts` (real anon client against the local lane) is the
 * behavioural backstop for everything this file cannot see.
 *
 * Phase 297 (plan 10): these censuses (this one and `src/lib/signed-in-dollar-census.test.ts`) read SOURCE
 * TEXT. A table name held in a variable (`gdpr-export.ts`'s `.from(spec.table)`), a column list assembled
 * at run time, or a read through a helper the scanner does not follow are invisible to them; the live
 * probe and plan 11's simulated revoke are the behavioural backstop.
 *
 * Idiom: the source-walker of `src/lib/sec-005-api-keys-projection.test.ts`.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, lstatSync } from "fs";
import { join, relative, resolve } from "path";
import { STRATEGY_PUBLIC_COLUMNS_ARR } from "./constants";
import { parsePublicRoutes } from "../../scripts/check-route-contract";
import {
  selectArgAfter,
  stripComments,
  topLevelItems,
  resolveSelectLeaves,
  selectViolations,
} from "../test/helpers/select-census";

const REPO_ROOT = resolve(__dirname, "..", "..");
const QUERIES_PATH = join(REPO_ROOT, "src", "lib", "queries.ts");
const LANDING_PATH = join(REPO_ROOT, "src", "app", "(marketing)", "page.tsx");
const PROXY_PATH = join(REPO_ROOT, "src", "proxy.ts");
const APP_DIR = join(REPO_ROOT, "src", "app");

/**
 * The pass-throughs the proxy's anon gate lets through WITHOUT a `PUBLIC_ROUTES` entry. Each is
 * pinned by its literal text in `src/proxy.ts`, so widening one (`path == "/"`, a `startsWith`)
 * fails the pin by name. `exact` says how the proxy matches it: `/` and `/auth/callback` are
 * exact comparisons, so only the directories at that very url are scanned.
 */
const IMPLICIT_PUBLIC_ROUTES: Record<string, { literal: string; exact: boolean }> = {
  "/": { literal: 'path === "/" ||', exact: true },
  "/auth/callback": { literal: 'const isAuthCallbackRoute = path === "/auth/callback";', exact: true },
};

/** The proxy's anon-gate condition. A new pass-through added to it is a new anonymous route class. */
const ANON_GATE_LITERAL = "if (!session && !isPublicRoute && !isAuthCallbackRoute) {";

/**
 * `PUBLIC_ROUTES` entries that no `src/app` directory serves, each with the reason. Only routes
 * with NO directory are named: a directory that resolves but reads no strategies is scanned and
 * not named (Phase 248 CONTEXT orchestrator ruling).
 */
const ROUTE_EXCLUSIONS: Record<string, string> = {
  "/strategy":
    "Redirect-only: next.config.ts redirects /strategy/:id and /strategy/:id/v2 to /factsheet/:id, and no src/app directory serves /strategy, so there is no route code to read.",
};

/**
 * Census entries that name `api_key_id` or `aum`, or read `strategies` on an anonymous route, but are
 * NOT an anonymous read. An entry matches a flagged select only when the file, the whitespace-normalised
 * select text AND `auth` all agree: `auth` is a literal that must appear ABOVE the select in the
 * same file. No entry is keyed by a hit count, so a second wildcard added beside an exempt read
 * is an unmatched flagged select and fails, and an entry whose select text changed is stale.
 */
const ANON_ROUTE_EXEMPTIONS: Array<{ file: string; select: string; auth: string; reason: string }> = [
  {
    file: "src/app/factsheet/[id]/v2/page.tsx",
    select:
      "id, user_id, name, codename, disclosure_tier, status, capital_ownership, source, api_key_id, strategy_analytics ( computed_at, computation_status, trades_fetched_at, series_provenance )",
    auth: "if (!user) {",
    reason:
      "Lane B (own-draft probe) runs after auth.getUser() returned a user: the `if (!user)` branch calls notFound() first. It uses the authenticated session client, which keeps SELECT on api_key_id.",
  },
  {
    file: "src/app/(marketing)/page.tsx",
    select: "id, aum",
    auth: "const admin = createAdminClient();",
    reason:
      "Phase 285.1 D-06: the landing AUM headline is a SERVICE-ROLE read (`readLandingAum`), not an anonymous one, so the revoke of anon's SELECT on aum does not touch it. withPublishedOnly is its only row control and only the integer sum leaves the server. `auth` is the admin construction line, so the exemption cannot be satisfied by a session-client read that merely sits below an import.",
  },
  {
    file: "src/app/api/keys/feeds/route.ts",
    select: "id, name, status, api_key_id",
    auth: "export const GET = withAuth(",
    reason:
      "An authenticated handler (withAuth). A service-role read scoped to the caller by .eq(\"user_id\", user.id).",
  },
  {
    file: "src/app/api/keys/sync/route.ts",
    select: "id, user_id, api_key_id",
    auth: "export const POST = withAuth(",
    reason:
      "An authenticated handler (withAuth). The ownership read is a session-client read of the caller's own strategy.",
  },
  {
    file: "src/app/api/keys/sync/route.ts",
    select: "api_key_id",
    auth: "export const POST = withAuth(",
    reason:
      "The same authenticated handler. It reads the key of a strategy just proven owned by the caller.",
  },
];

// ---------------------------------------------------------------- source scanning helpers

const FROM_STRATEGIES = /\.from\s*\(\s*["'`]strategies["'`]\s*\)/g;

/** An item with quotes, backticks and whitespace removed: how the item-exact checks compare. */
function bareItem(item: string): string {
  return item.replace(/["'`\s]/g, "");
}

/** True when the argument is a wildcard: it starts with `*`, or has a top-level `*` item. */
function isWildcard(arg: string): boolean {
  const trimmed = arg.trim();
  if (/^["'`]\s*\*/.test(trimmed)) return true;
  if (trimmed === "") return true; // `.select()` returns every column
  return topLevelItems(trimmed).some((it) => bareItem(it) === "*");
}

/** The declaration of `name` to the next column-0 `export` (or EOF). Never "the first column-0 }". */
function functionBody(src: string, name: string): string | null {
  const decl = new RegExp(`^export (?:async )?function ${name}\\b`, "m").exec(src);
  if (!decl) return null;
  const after = src.slice(decl.index + decl[0].length);
  const next = /^export\b/m.exec(after);
  return src.slice(decl.index, decl.index + decl[0].length + (next ? next.index : after.length));
}

function strategiesSelects(src: string): Array<{ arg: string | null; index: number }> {
  const out: Array<{ arg: string | null; index: number }> = [];
  for (const m of src.matchAll(FROM_STRATEGIES)) {
    const index = m.index ?? 0;
    out.push({ arg: selectArgAfter(src, index + m[0].length), index });
  }
  return out;
}

/**
 * Every `FROM_STRATEGIES` hit of `src`, attributed to its enclosing top-level declaration: the last
 * column-0 `function`/`const`/`let`/`class` that starts before the hit. Enumerating by HIT, not by
 * `export function`, is what lets this see `export const getMyAllocationDashboard = cache(`. `body`
 * runs from the declaration to the next top-level declaration (or EOF); `bodyStart` is where it begins.
 */
function strategiesHolders(
  src: string,
): Array<{ name: string; exported: boolean; index: number; arg: string | null; body: string; bodyStart: number }> {
  const decls = [...src.matchAll(/^(export )?(async )?(function|const|let|class) (\w+)/gm)].map((m) => ({
    name: m[4],
    exported: m[1] !== undefined,
    start: m.index ?? 0,
  }));
  const out: Array<{ name: string; exported: boolean; index: number; arg: string | null; body: string; bodyStart: number }> = [];
  for (const m of src.matchAll(FROM_STRATEGIES)) {
    const index = m.index ?? 0;
    let at = -1;
    decls.forEach((d, i) => {
      if (d.start <= index) at = i;
    });
    const arg = selectArgAfter(src, index + m[0].length);
    if (at === -1) {
      out.push({ name: "(no enclosing declaration)", exported: false, index, arg, body: "", bodyStart: index });
      continue;
    }
    const end = at + 1 < decls.length ? decls[at + 1].start : src.length;
    out.push({
      name: decls[at].name,
      exported: decls[at].exported,
      index,
      arg,
      body: src.slice(decls[at].start, end),
      bodyStart: decls[at].start,
    });
  }
  return out;
}

/**
 * True when the owner-scope literal `scope` appears in CODE (comments stripped) in the chain of the
 * read whose `.from("strategies")` hit is at `hitIndex` of `body`: from the hit to the next `.from(`
 * call, never past the holder's end. Stripping comments is load-bearing: getMyStrategies QUOTES its
 * own scope literal in a comment, so without it deleting the real `.eq("user_id", userId)` stays green.
 */
function chainHoldsScope(body: string, hitIndex: number, scope: string): boolean {
  if (scope === "") return false;
  const afterHit = body.slice(hitIndex + 1);
  const nextFrom = afterHit.search(/\.from\s*\(/);
  return stripComments(nextFrom === -1 ? afterHit : afterHit.slice(0, nextFrom)).includes(scope);
}

/** Trims, strips ONE pair of matching outer quotes/backticks, and collapses whitespace runs. */
function normaliseSelect(arg: string): string {
  let t = arg.trim();
  if (t.length >= 2 && "\"'`".includes(t[0]) && t[t.length - 1] === t[0]) t = t.slice(1, -1);
  return t.replace(/\s+/g, " ").trim();
}

/**
 * Every directory under src/app with its url: path segments after dropping route groups `(name)`
 * and parallel-route slots `@name`. `src/app` itself is `/`.
 */
function appDirs(): Array<{ dir: string; url: string }> {
  const out: Array<{ dir: string; url: string }> = [];
  const visit = (dir: string, segs: string[]): void => {
    out.push({ dir, url: "/" + segs.join("/") });
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === ".next" || entry === "dist") continue;
      const full = join(dir, entry);
      let s;
      try {
        s = lstatSync(full);
      } catch {
        continue;
      }
      if (!s.isDirectory()) continue;
      const dropped = /^\(.*\)$/.test(entry) || entry.startsWith("@");
      visit(full, dropped ? segs : [...segs, entry]);
    }
  };
  visit(APP_DIR, []);
  return out;
}

/**
 * The non-test .ts/.tsx files DIRECTLY inside every directory whose url is `route` (and, when not
 * `exact`, inside every directory whose url starts with `route + "/"`). Each directory is matched
 * on its own url, so a same-prefix directory under a different route group is caught too.
 */
function filesForRoute(route: string, exact: boolean): string[] {
  const out: string[] = [];
  for (const { dir, url } of appDirs()) {
    if (!(url === route || (!exact && url.startsWith(route + "/")))) continue;
    for (const entry of readdirSync(dir)) {
      if (entry.endsWith(".test.ts") || entry.endsWith(".test.tsx")) continue;
      if (!(entry.endsWith(".ts") || entry.endsWith(".tsx"))) continue;
      const full = join(dir, entry);
      try {
        if (lstatSync(full).isDirectory()) continue;
      } catch {
        continue;
      }
      out.push(full);
    }
  }
  return out;
}

// ---------------------------------------------------------------- the pins

// Phase 196 plan 14 deleted getPublicStrategyDetail with the routes that read it.
const ANON_READERS = ["getStrategiesByCategory", "getFactsheetDetail"];

type ReaderClass = "anon-public-columns" | "anon-narrow" | "authenticated-cross-owner" | "authenticated-owner";

/**
 * Every exported holder of a `.from("strategies")` read in src/lib/queries.ts, classified. The
 * found set must equal these keys in BOTH directions. Rules, enforced on every hit of the holder:
 *   anon-public-columns        selects STRATEGY_PUBLIC_COLUMNS, no wildcard, no api_key_id.
 *   anon-narrow                no wildcard, no api_key_id (a published-only narrow projection).
 *   authenticated-cross-owner  no wildcard, no api_key_id (an authenticated reader of OTHER owners' rows).
 *   authenticated-owner        reads only the session owner's own rows: `scope` must appear in the same
 *                              chain after the `.from("strategies")`, so the read may name api_key_id.
 *                              Phase 297: the owner scope no longer licenses a wildcard or a dollar-valued
 *                              column. After PR-3 `authenticated` holds no SELECT on aum or the three
 *                              blobs, so an owner-scoped read that names one, or a `*` leaf, answers 42501
 *                              like any other; the owner's own figure comes through the gated function.
 */
const READER_CLASSES: Record<string, { cls: ReaderClass; scope?: string; reason: string }> = {
  getStrategiesByCategory: {
    cls: "anon-public-columns",
    reason: "The anonymous /browse category read: STRATEGY_PUBLIC_COLUMNS under withPublishedOnly.",
  },
  getFactsheetDetail: {
    cls: "anon-public-columns",
    reason: "The anonymous factsheet read: STRATEGY_PUBLIC_COLUMNS under withPublishedOnly.",
  },
  getPercentiles: {
    cls: "anon-narrow",
    reason: "A published-only percentile read through withPublishedOnly with percentileSelect().",
  },
  getOwnRowPercentiles: {
    cls: "anon-narrow",
    reason: "A published-only percentile read through withPublishedOnly with percentileSelect().",
  },
  getPopulatedCategorySlugs: {
    cls: "anon-narrow",
    reason: "A published-only category-slug read through withPublishedOnly; selects `id` (the page key) and the category embed.",
  },
  getMyAllocationDashboard: {
    cls: "authenticated-cross-owner",
    reason:
      "An allocator reads OTHER managers' published candidate strategies under withPublishedOnly, so it must never name api_key_id or a wildcard.",
  },
  readKeyFeedsByApiKeyId: {
    cls: "authenticated-owner",
    scope: '.eq("user_id", userId)',
    reason:
      "Phase 289 plan 07: the owner's own strategies that a key of the book feeds (id, name, status, api_key_id), for the S2 Strategy cell's second line. A service-role read (a composite strategy may belong to another tenant and must show without its name), so the owner filter is the only wall; no wildcard, no dollar-valued column.",
  },
  getMyStrategies: {
    cls: "authenticated-owner",
    scope: '.eq("user_id", userId)',
    reason:
      "The owner's own strategies. The read is the owner projection, api_key_id and the ranking analytics projection (no wildcard, no dollar-valued column); it has no non-test caller.",
  },
  hasAnyOwnStrategies: {
    cls: "authenticated-owner",
    scope: '.eq("user_id", userId)',
    reason: "A limit-1 existence probe over the owner's own strategies.",
  },
  getStrategylessActiveKeys: {
    cls: "authenticated-owner",
    scope: '.eq("user_id", userId)',
    reason: "Reads the owner's strategies' api_key_id to find which of the owner's keys have none; scoped to the owner.",
  },
  getOwnCapitalStrategies: {
    cls: "authenticated-owner",
    scope: '.eq("user_id", userId)',
    reason: "The owner's own-capital strategies for the allocator view; scoped to the owner.",
  },
};

describe("ANONKEYID: STRATEGY_PUBLIC_COLUMNS_ARR", () => {
  it("holds 23 unique entries and never api_key_id or aum", () => {
    expect(STRATEGY_PUBLIC_COLUMNS_ARR).toHaveLength(23);
    expect(new Set(STRATEGY_PUBLIC_COLUMNS_ARR).size).toBe(STRATEGY_PUBLIC_COLUMNS_ARR.length);
    expect(STRATEGY_PUBLIC_COLUMNS_ARR as readonly string[]).not.toContain("api_key_id");
    // Phase 285.1 D-04: a dollar-valued column is not part of the anon-safe projection.
    expect(STRATEGY_PUBLIC_COLUMNS_ARR as readonly string[]).not.toContain("aum");
  });

  // Phase 305: rows built from this list reach visitors and other users.
  it.each([
    "user_id",
    "review_note",
    "wizard_session_id",
    "public_contact_email",
    "tenant_id",
    "partner_tag",
    "fingerprint",
  ])("never carries the internal column %s", (column) => {
    expect(STRATEGY_PUBLIC_COLUMNS_ARR as readonly string[]).not.toContain(column);
  });
});

describe("ANONKEYID: the anonymous readers in src/lib/queries.ts project a key-free column list", () => {
  const src = readFileSync(QUERIES_PATH, "utf8");

  for (const name of ANON_READERS) {
    it(`${name} selects STRATEGY_PUBLIC_COLUMNS, no wildcard, no api_key_id`, () => {
      const body = functionBody(src, name);
      expect(body, `${name} was not found in src/lib/queries.ts (a missing extraction must not pass)`).not.toBeNull();
      const selects = strategiesSelects(body!);
      expect(selects.length, `${name} has no .from("strategies") (a missing extraction must not pass)`).toBeGreaterThan(0);
      for (const { arg } of selects) {
        expect(arg, `${name}: the .select( after .from("strategies") could not be extracted`).not.toBeNull();
        expect(isWildcard(arg!), `${name} projects a strategies wildcard: anon loses SELECT on api_key_id, so this is a 42501 outage after the revoke. Select: ${arg}`).toBe(false);
        expect(arg, `${name} names api_key_id: anon holds no SELECT on it after the revoke. Select: ${arg}`).not.toContain("api_key_id");
        expect(arg, `${name} must project STRATEGY_PUBLIC_COLUMNS. Select: ${arg}`).toContain("STRATEGY_PUBLIC_COLUMNS");
      }
    });
  }
});

describe("285.1 D-07: anonymous analytics projections carry no dollar-valued blob", () => {
  const src = readFileSync(QUERIES_PATH, "utf8");
  const BLOB = /\b(trade_metrics|volume_metrics|exposure_metrics)\b/;

  /** The string literal assigned to a module constant of queries.ts; a failed extraction FAILS. */
  function constantLiteral(name: string): string {
    const m = new RegExp(`(?:export )?const ${name} =\\s*"([^"]*)"`).exec(src);
    expect(m, `${name} was not found in src/lib/queries.ts as a plain string literal (a failed extraction must not pass)`).not.toBeNull();
    return m![1];
  }

  it("CATEGORY_RANKING_ANALYTICS_COLUMNS and PUBLIC_ANALYTICS_COLUMNS name none of the three blobs", () => {
    for (const name of ["CATEGORY_RANKING_ANALYTICS_COLUMNS", "PUBLIC_ANALYTICS_COLUMNS"]) {
      const literal = constantLiteral(name);
      expect(literal.length, `${name} extracted empty`).toBeGreaterThan(20);
      expect(BLOB.test(literal), `${name} selects a trade, volume or exposure blob: anon will hold no SELECT on it. ${literal}`).toBe(false);
    }
  });

  it("both anonymous readers' select text names none of the three blobs", () => {
    for (const name of ANON_READERS) {
      const body = functionBody(src, name);
      expect(body, `${name} was not found (a missing extraction must not pass)`).not.toBeNull();
      const selects = strategiesSelects(body!);
      expect(selects.length, `${name} has no .from("strategies")`).toBeGreaterThan(0);
      for (const { arg } of selects) {
        expect(arg, `${name}: the select could not be extracted`).not.toBeNull();
        expect(BLOB.test(arg!), `${name} selects a trade, volume or exposure blob. Select: ${arg}`).toBe(false);
      }
    }
  });

  it("the blob pattern bites: it matches each name and ignores a longer word", () => {
    for (const w of ["trade_metrics", "volume_metrics", "exposure_metrics"]) expect(BLOB.test(`a, ${w}, b`)).toBe(true);
    expect(BLOB.test("metrics_json, merged_trade_metrics_extra")).toBe(false);
  });
});

describe("ANONKEYID: the landing page's strategies count", () => {
  it('selects "id", never a wildcard', () => {
    const src = readFileSync(LANDING_PATH, "utf8");
    const counts = strategiesSelects(src).filter((s) => s.arg !== null && /count\s*:/.test(s.arg));
    expect(counts.length, "the landing strategies count (.select with { count }) was not found").toBe(1);
    const arg = counts[0].arg!;
    expect(isWildcard(arg), `the landing count projects a wildcard: a HEAD count expands it against the column grants. Select: ${arg}`).toBe(false);
    expect(/^\s*["'`]id["'`]\s*,/.test(arg), `the landing count must select "id". Select: ${arg}`).toBe(true);
  });
});

describe("ANONKEYID: anonymous route directories (derived from PUBLIC_ROUTES)", () => {
  const proxySrc = readFileSync(PROXY_PATH, "utf8");
  const publicRoutes = parsePublicRoutes(proxySrc);
  const scanned = [
    ...publicRoutes.map((r) => ({ route: r, files: filesForRoute(r, false) })),
    ...Object.entries(IMPLICIT_PUBLIC_ROUTES).map(([r, { exact }]) => ({ route: r, files: filesForRoute(r, exact) })),
  ];
  const files = [...new Set(scanned.flatMap((x) => x.files))];

  it("parses a non-trivial PUBLIC_ROUTES (an empty parse must never read as clean)", () => {
    expect(publicRoutes.length, "parsePublicRoutes(src/proxy.ts) returned too few routes").toBeGreaterThanOrEqual(20);
    expect(publicRoutes).toContain("/factsheet");
    expect(publicRoutes).toContain("/browse");
  });

  it("the anon gate and its two implicit pass-throughs are the ones this census knows", () => {
    expect(
      proxySrc.includes(ANON_GATE_LITERAL),
      `src/proxy.ts no longer contains the anon gate \`${ANON_GATE_LITERAL}\`. A new pass-through added to the anon gate must also be added to IMPLICIT_PUBLIC_ROUTES.`,
    ).toBe(true);
    for (const [route, { literal }] of Object.entries(IMPLICIT_PUBLIC_ROUTES)) {
      expect(
        proxySrc.includes(literal),
        `src/proxy.ts no longer contains the implicit route ${route} literal \`${literal}\`. If the pass-through widened or moved, update IMPLICIT_PUBLIC_ROUTES.`,
      ).toBe(true);
    }
  });

  it.each(scanned.map((x) => [x.route, x.files.length] as const))("route %s -> %i file(s)", (route, n) => {
    expect(n > 0 || route in ROUTE_EXCLUSIONS, `${route} resolves to no src/app file and has no ROUTE_EXCLUSIONS entry`).toBe(true);
  });

  it("every PUBLIC_ROUTES entry resolves or is excluded with a reason", () => {
    const unresolved = scanned
      .filter((x) => x.files.length === 0 && !(x.route in ROUTE_EXCLUSIONS))
      .map((x) => x.route);
    expect(
      unresolved,
      `PUBLIC_ROUTES entr(y/ies) with no src/app directory and no reasoned entry in ROUTE_EXCLUSIONS: ${unresolved.join(", ")}`,
    ).toEqual([]);
  });

  it("no ROUTE_EXCLUSIONS entry is stale", () => {
    const stale: string[] = [];
    for (const [route, reason] of Object.entries(ROUTE_EXCLUSIONS)) {
      if (!publicRoutes.includes(route)) stale.push(`${route} (not in PUBLIC_ROUTES)`);
      else if (filesForRoute(route, false).length > 0) stale.push(`${route} (now resolves to files)`);
      if (reason.trim() === "") stale.push(`${route} (empty reason)`);
    }
    expect(stale, `stale ROUTE_EXCLUSIONS entr(y/ies): ${stale.join(", ")}`).toEqual([]);
  });

  it("walks a non-trivial file set (a wrong root must not read as clean)", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("no unexempted from(\"strategies\") selects a wildcard or names api_key_id or aum", () => {
    const offenders: string[] = [];
    const matched = new Map<number, number>();
    for (const file of files) {
      const rel = relative(REPO_ROOT, file).split("\\").join("/");
      const src = readFileSync(file, "utf8");
      for (const { arg, index } of strategiesSelects(src)) {
        if (arg === null) continue; // an insert/update/delete chain, not a read
        // Phase 285.1 SC-1 + Phase 297: an `aum` leaf or a dollar-valued blob leaf (aliased, cast,
        // path-read or inside an embed) is an outage-class anonymous read once anon's SELECT on it is revoked.
        if (!anonRouteViolation(arg)) continue;
        const norm = normaliseSelect(arg);
        const hits = ANON_ROUTE_EXEMPTIONS.map((e, i) => ({ e, i })).filter(({ e }) => {
          if (e.file !== rel || normaliseSelect(e.select) !== norm) return false;
          const at = src.indexOf(e.auth);
          return at >= 0 && at < index;
        });
        if (hits.length > 0) {
          for (const { i } of hits) matched.set(i, (matched.get(i) ?? 0) + 1);
          continue;
        }
        const line = src.slice(0, index).split("\n").length;
        offenders.push(`${rel}:${line}  select(${arg.replace(/\s+/g, " ").trim()})`);
      }
    }
    // an exemption must match exactly one flagged select: zero is stale, two is a duplicated read.
    // One assertion with both lists, so a changed exempt select is named as unmatched AND stale.
    const problems: string[] = [];
    if (offenders.length > 0) {
      problems.push(
        `an anonymous-route file reads strategies with a wildcard, api_key_id or a top-level aum. After the revoke that is a 42501 outage. Project STRATEGY_PUBLIC_COLUMNS, or add a reasoned { file, select, auth, reason } entry to ANON_ROUTE_EXEMPTIONS if the read is authenticated or service-role.\n  ${offenders.join("\n  ")}`,
      );
    }
    ANON_ROUTE_EXEMPTIONS.forEach((e, i) => {
      const n = matched.get(i) ?? 0;
      if (n !== 1) {
        problems.push(
          `ANON_ROUTE_EXEMPTIONS entry ${e.file} select(${e.select}) must match exactly one flagged select, matched ${n} (0 = stale, 2+ = duplicated)`,
        );
      }
    });
    expect(problems, problems.join("\n")).toEqual([]);
  });
});

describe("ANONKEYID: every src/lib/queries.ts reader of strategies is classified", () => {
  const src = readFileSync(QUERIES_PATH, "utf8");
  const holders = strategiesHolders(src);

  it("finds every strategies reader in queries.ts (a missing extraction must not pass)", () => {
    expect(holders.length, "fewer than 10 .from(\"strategies\") hits were found in src/lib/queries.ts").toBeGreaterThanOrEqual(10);
  });

  it("every holder of a strategies read is an exported declaration", () => {
    const hidden = [...new Set(holders.filter((h) => !h.exported).map((h) => h.name))];
    expect(
      hidden,
      `non-exported holder(s) of a .from("strategies") read in src/lib/queries.ts: ${hidden.join(", ")}. The reader axis classifies exported entry points only: export it and classify it in READER_CLASSES, or move the read behind an exported reader.`,
    ).toEqual([]);
  });

  it("the readers found equal READER_CLASSES, both ways", () => {
    const found = new Set(holders.map((h) => h.name));
    const unclassified = [...found].filter((n) => !(n in READER_CLASSES)).sort();
    const stale = Object.keys(READER_CLASSES).filter((n) => !found.has(n)).sort();
    // one assertion, so a rename (unclassified new name AND stale old name) is named in full
    const problems: string[] = [];
    if (unclassified.length > 0) problems.push(`UNCLASSIFIED reader(s) of strategies in src/lib/queries.ts: ${unclassified.join(", ")}`);
    if (stale.length > 0) problems.push(`stale READER_CLASSES entr(y/ies): ${stale.join(", ")}`);
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("calibration: the owner-scope predicate reads the real getMyStrategies green and a comment-only mutant red", () => {
    const scope = READER_CLASSES.getMyStrategies.scope!;
    const real = strategiesHolders(src).find((h) => h.name === "getMyStrategies");
    expect(real, "getMyStrategies was not found (a missing extraction must not pass)").toBeDefined();
    expect(
      chainHoldsScope(real!.body, real!.index - real!.bodyStart, scope),
      "the predicate reads the real getMyStrategies as unscoped: the green half of the calibration broke",
    ).toBe(true);

    // the real `.eq(` line is the one that starts with the call; the comment that quotes it starts with `//`
    const realEq = /^[ \t]*\.eq\("user_id", userId\)[ \t]*\r?\n/m;
    const mutantSrc = src.slice(0, real!.bodyStart) + real!.body.replace(realEq, "");
    expect(mutantSrc.length, "the mutant did not remove the real .eq line (the calibration would be vacuous)").toBeLessThan(
      src.slice(0, real!.bodyStart).length + real!.body.length,
    );
    const mutant = strategiesHolders(mutantSrc).find((h) => h.name === "getMyStrategies");
    expect(mutant, "the mutant lost getMyStrategies").toBeDefined();
    expect(mutant!.body.includes(scope), "the mutant must still QUOTE the scope in the comment, or it does not test the comment trap").toBe(true);
    expect(
      chainHoldsScope(mutant!.body, mutant!.index - mutant!.bodyStart, scope),
      "a scope literal that survives only in a comment was read as scoped: stripComments must run over the chain",
    ).toBe(false);
  });

  it("every hit obeys its class's projection rule", () => {
    const violations: string[] = [];
    for (const h of holders) {
      const k = READER_CLASSES[h.name];
      if (!k) continue; // reported by the both-ways test
      if (h.arg === null) {
        violations.push(`${h.name}: the .select( after .from("strategies") could not be extracted`);
        continue;
      }
      if (k.cls === "authenticated-owner") {
        const scope = k.scope ?? "";
        if (!chainHoldsScope(h.body, h.index - h.bodyStart, scope)) {
          violations.push(`${h.name} (authenticated-owner): the owner-scope literal \`${scope}\` does not follow its .from("strategies")`);
        }
        // Phase 297: the owner scope licenses api_key_id only, never a wildcard or a dollar-valued leaf.
        for (const v of selectViolations(resolveSelectLeaves(h.arg, "strategies"), "strategies")) {
          violations.push(`${h.name} (authenticated-owner) ${v}: the owner scope no longer licenses it, authenticated loses SELECT on it in PR-3. Select: ${h.arg}`);
        }
        if (k.reason.trim() === "") violations.push(`${h.name}: empty reason`);
        continue;
      }
      if (isWildcard(h.arg)) violations.push(`${h.name} (${k.cls}) projects a strategies wildcard. Select: ${h.arg}`);
      if (h.arg.includes("api_key_id")) violations.push(`${h.name} (${k.cls}) names api_key_id. Select: ${h.arg}`);
      // Phase 285.1 D-04: an anonymous reader must not name a dollar-valued column. Anon will hold
      // no SELECT on it once the revoke applies, and a select that names it answers 42501 on the
      // whole read. Item-exact, so an embed or an alias containing the letters is not a hit.
      if (k.cls === "anon-public-columns") {
        for (const v of selectViolations(resolveSelectLeaves(h.arg, "strategies"), "strategies")) {
          violations.push(
            `${h.name} (anon-public-columns) ${v}: anon will hold no SELECT on it after the Phase 285.1 revoke, so this read would answer 42501. Select: ${h.arg}`,
          );
        }
      }
      if (k.cls === "anon-public-columns" && !h.arg.includes("STRATEGY_PUBLIC_COLUMNS")) {
        violations.push(`${h.name} (anon-public-columns) must project STRATEGY_PUBLIC_COLUMNS. Select: ${h.arg}`);
      }
    }
    expect(violations, `a queries.ts strategies reader breaks its READER_CLASSES rule:\n${violations.join("\n")}`).toEqual([]);
  });
});

/**
 * Phase 297 ([285.1-CENSUS-ALIAS-BLOB]): the anonymous-route item check. Each select item is resolved
 * to the column it READS (alias prefix, `::cast`, `->` / `->>` path, aggregate suffix and spread
 * stripped; embeds recursed with their table), so an aliased `aum`, a cast `aum`, a path off a blob
 * and a dollar-valued blob inside an embedded `strategy_analytics` select are each a violation. A
 * wildcard, an empty select and the text `api_key_id` stay violations as before.
 */
function anonRouteViolation(arg: string): boolean {
  return (
    isWildcard(arg) ||
    arg.includes("api_key_id") ||
    selectViolations(resolveSelectLeaves(arg, "strategies"), "strategies").length > 0
  );
}

describe("297: the anonymous-route rule resolves each item to the column it reads ([285.1-CENSUS-ALIAS-BLOB])", () => {
  it("an aliased aum item is a violation", () => {
    expect(anonRouteViolation('"id, shown:aum"')).toBe(true);
  });
  it("a cast aum item is a violation", () => {
    expect(anonRouteViolation('"id, aum::text"')).toBe(true);
  });
  it("a dollar-valued blob inside an embedded strategy_analytics select is a violation", () => {
    expect(anonRouteViolation('"id, strategy_analytics ( computed_at, trade_metrics )"')).toBe(true);
  });
  it("a path off a blob, a hinted and aliased blob embed, a spread and an embed wildcard are violations", () => {
    expect(anonRouteViolation('"id, sa:strategy_analytics!inner ( volume_metrics->daily )"')).toBe(true);
    expect(anonRouteViolation('"id, strategy_analytics ( trade_metrics->>gross_volume_usd::numeric )"')).toBe(true);
    expect(anonRouteViolation('"id, ...strategy_analytics ( exposure_metrics )"')).toBe(true);
    expect(anonRouteViolation('"id, strategy_analytics ( * )"')).toBe(true);
    expect(anonRouteViolation('"id, aum.sum()"')).toBe(true);
  });
  it("a clean public projection and a count read are not violations (the rule is not vacuous in the other direction)", () => {
    expect(anonRouteViolation('"id, name, strategy_analytics ( computed_at, sharpe, metrics_json->three_month )"')).toBe(false);
    expect(anonRouteViolation('"id", { count: "exact", head: true }')).toBe(false);
    expect(anonRouteViolation('"id, discovery_categories!inner ( slug )"')).toBe(false);
    // the OUTER table decides: a blob name directly on strategies is not a strategy_analytics read
    expect(anonRouteViolation('"id, exposure_metrics->>gross"')).toBe(false);
  });
});
