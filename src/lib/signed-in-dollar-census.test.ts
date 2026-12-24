/**
 * Phase 297 (DOLLARREAD) plan 10 - the STANDING signed-in census (ROADMAP SC-1).
 *
 * WHY THIS EXISTS. After PR-3 `authenticated` holds no SELECT on `strategies.aum` or on the three
 * dollar-valued `strategy_analytics` blobs (`trade_metrics`, `volume_metrics`, `exposure_metrics`).
 * A signed-in read that names one, selects a `*` that expands to one, or filters or orders on one
 * answers 42501 on the WHOLE read, which is an outage of the page behind it. Plans 06 to 09 moved
 * every reader the research census found onto explicit column lists and the gated function; this
 * file is what keeps the NEXT signed-in reader from reintroducing the shape. The anonymous census
 * (`src/lib/anon-strategies-projection.test.ts`) keeps the anonymous-route rules.
 *
 * WHAT IT PINS. It walks every `.ts` / `.tsx` under `src/` except test files, `__tests__/` and
 * `src/test/`. For every `.from("<table>")` chain it resolves the select argument to the columns it
 * READS (`resolveSelectLeaves`: alias, cast, JSON path, aggregate suffix and spread stripped; embeds
 * from ANY table recursed) and reads the string-literal columns of its filters and orders. A read
 * of `strategies` or `strategy_analytics`, or an embed of either from another table, that resolves
 * to `aum`, one of the three blobs, a `*` leaf on either table, or an empty select, or that filters
 * or orders on one of the four, is a violation unless:
 *   - it runs on a SERVICE-ROLE client (a `createAdminClient()` binding, a parameter typed
 *     `ReturnType<typeof createAdminClient>`, or a `SupabaseClient` parameter whose every importer
 *     passes a `createAdminClient()` binding), AND
 *   - exactly one `SERVICE_ROLE_EXEMPTIONS` entry matches it by file, normalised select text and an
 *     auth literal above the select. A cookie-client or browser-client read is never exemptible.
 * An interpolation (`${...}`, or an expression part of a `"a" + EXPR` concatenation) resolves through
 * `RESOLVERS` (imported or source-extracted; a failed extraction FAILS) and an unknown one fails by
 * name. Every select on ANY table is judged on its text after substitution, so an embed of a target
 * hidden in a constant is seen. A select argument that is not a literal, on any table, must be listed in
 * `NONLITERAL_READS`, whose resolved text is itself checked. An embed name must be a table of
 * `src/lib/database.types.ts` or a key of `FK_EMBED_ALIASES` (a foreign-key column spelling mapped to its
 * table); any other name fails by name, because the scanner cannot tell which table it reaches.
 *
 * HONEST SCOPE. This census reads SOURCE TEXT. Its table list is `database.types.ts`, a hand-curated
 * partial declaration of the schema, so an embed of a real table missing there fails by name until it is
 * added. A table name held in a variable
 * (`gdpr-export.ts`'s `.from(spec.table)`), a column list assembled at run time, a filter column that
 * is not a string literal, a chain split across statements, and a read through a helper the scanner
 * does not follow are INVISIBLE to it. The live probe `src/lib/authenticated-dollar-live-probe.test.ts`
 * and plan 11's simulated revoke are the behavioural backstop. The scanner is cross-checked against a
 * second, independent count of `.from("strategies")` / `.from("strategy_analytics")` hits per file,
 * so a quote that desynchronises it (JSX text) fails by file name instead of hiding a read.
 *
 * Idiom: the source walker of `src/lib/sec-005-api-keys-projection.test.ts`; the exemption shape of
 * `ANON_ROUTE_EXEMPTIONS` in the anonymous census.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, lstatSync } from "fs";
import { dirname, join, relative, resolve } from "path";
import { API_KEY_USER_COLUMNS, STRATEGY_PUBLIC_COLUMNS } from "./constants";
import { PERCENTILE_METRICS } from "./percentile-core";
import {
  callArgsAt,
  chainAfter,
  filterColumns,
  firstCallArgument,
  interpolationsOf,
  REVOKED_COLUMNS,
  type ResolvedSelect,
  resolveSelectLeaves,
  selectArgAfter,
  selectTextOf,
  selectViolations,
  stripComments,
  substituteInterpolations,
  topLevelItems,
} from "../test/helpers/select-census";

const REPO_ROOT = resolve(__dirname, "..", "..");
const SRC_ROOT = join(REPO_ROOT, "src");

const TARGET_TABLES = ["strategies", "strategy_analytics"] as const;
const isTarget = (t: string): boolean => (TARGET_TABLES as readonly string[]).includes(t);

/** The admin type literal a parameter must be declared with for rule (1). */
const ADMIN_PARAM_TYPE = "ReturnType<typeof createAdminClient>";

// ---------------------------------------------------------------- the three configuration tables

type Exemption = {
  file: string;
  /** The normalised select TEXT of the read (concatenations folded, interpolations left as written). */
  select: string;
  /** A literal that must appear ABOVE the read in the file; for rule (1) it is `ADMIN_PARAM_TYPE`. */
  auth: string;
  reason: string;
  /** Rule (2): every non-test importer of the enclosing function, each passing a `createAdminClient()` binding. */
  callers?: string[];
};

type NonLiteralRead = {
  file: string;
  /** The argument text as written, whitespace-collapsed. */
  arg: string;
  /** The select text the argument stands for, imported or extracted from source; null FAILS the census. */
  resolve: () => string | null;
  reason: string;
};

/** Source text of a module, comments stripped. */
function moduleText(rel: string): string {
  return stripComments(readFileSync(join(REPO_ROOT, rel), "utf8"));
}

/** The expression text after `const NAME ... =` up to the `;` outside brackets and quotes, or null. */
function constantExpression(text: string, name: string): string | null {
  const m = new RegExp(`(?:export\\s+)?const\\s+${name}\\b[^=;]*=\\s*`).exec(text);
  if (!m) return null;
  let depth = 0;
  let quote = "";
  let out = "";
  for (let i = m.index + m[0].length; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += text[i + 1] ?? "";
        i++;
      } else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    if (c === "(" || c === "[" || c === "{") depth++;
    if (c === ")" || c === "]" || c === "}") depth--;
    if (c === ";" && depth === 0) return out;
    out += c;
  }
  return null;
}

/** A module-level string constant built only from literals and `+`; null when it is anything else. */
function constantFromSource(rel: string, name: string): string | null {
  const expr = constantExpression(moduleText(rel), name);
  if (expr === null) return null;
  const text = selectTextOf(expr.trim());
  if (text === null || interpolationsOf(text).length > 0) return null;
  return text;
}

/**
 * Each `${...}` expression a signed-in select may carry, resolved to its text. A value comes from an
 * import where the module is side-effect free and from a source regex otherwise; null FAILS the census.
 */
const RESOLVERS: Record<string, () => string | null> = {
  STRATEGY_PUBLIC_COLUMNS: () => STRATEGY_PUBLIC_COLUMNS,
  CATEGORY_RANKING_ANALYTICS_COLUMNS: () => constantFromSource("src/lib/queries.ts", "CATEGORY_RANKING_ANALYTICS_COLUMNS"),
  COMPARE_ANALYTICS_COLUMNS: () => constantFromSource("src/lib/queries.ts", "COMPARE_ANALYTICS_COLUMNS"),
  PUBLIC_ANALYTICS_COLUMNS: () => constantFromSource("src/lib/queries.ts", "PUBLIC_ANALYTICS_COLUMNS"),
  RECORD_SCALAR_ALIASES: () => constantFromSource("src/lib/figure-record-scalars.ts", "RECORD_SCALAR_ALIASES"),
  BY_BASIS_ALIASES: () => constantFromSource("src/lib/factsheet/by-basis-projection.ts", "BY_BASIS_ALIASES"),
  STRATEGY_ANALYTICS_MATCH_COLUMNS: () => constantFromSource("src/lib/admin/match.ts", "STRATEGY_ANALYTICS_MATCH_COLUMNS"),
  PERCENTILE_GATE_COLUMN: () => constantFromSource("src/lib/closed-sets.ts", "PERCENTILE_GATE_COLUMN"),
  // csv-finalize aliases the KPI list; the alias is pinned by source so a re-pointing fails here.
  'CLOCK_SAFETY_KPI_COLUMNS.join(", ")': () =>
    /const\s+CLOCK_SAFETY_KPI_COLUMNS\s*=\s*PERCENTILE_METRICS\s*;/.test(moduleText("src/app/api/strategies/csv-finalize/route.ts"))
      ? PERCENTILE_METRICS.join(", ")
      : null,
};

/** `percentileSelect(prefix)` of src/lib/queries.ts, rebuilt from its own template literal. */
function percentileSelectText(prefix: string): string | null {
  const text = moduleText("src/lib/queries.ts");
  const m = /function percentileSelect\(embedPrefix = ""\): string \{\s*return `([^`]*)`;/.exec(text);
  if (!m) return null;
  const local: Record<string, string | null> = {
    embedPrefix: prefix,
    PERCENTILE_ANALYTICS_COLUMNS: PERCENTILE_METRICS.join(", "),
    PERCENTILE_GATE_COLUMN: constantFromSource("src/lib/closed-sets.ts", "PERCENTILE_GATE_COLUMN"),
    PERCENTILE_SPAN_COLUMNS: constantFromSource("src/lib/queries.ts", "PERCENTILE_SPAN_COLUMNS"),
    PERCENTILE_WITHHOLD_COLUMNS: constantFromSource("src/lib/queries.ts", "PERCENTILE_WITHHOLD_COLUMNS"),
  };
  const out = substituteInterpolations(m[1], (e) => local[e] ?? null);
  return out.unknown.length > 0 ? null : out.text;
}

/** `NAME = [ "a", "b" ] as const` read from source as `a, b`; null when it is anything else. */
function arrayConstantJoined(rel: string, name: string): string | null {
  const expr = constantExpression(moduleText(rel), name);
  const items = expr === null ? [] : [...expr.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  return items.length > 0 ? items.join(", ") : null;
}

/** The column list every caller of `fetchLatestHoldingsPerKey` passes as its third argument; null when one is not a literal. */
function holdingsColumnsFromCallers(): string | null {
  const texts: string[] = [];
  for (const [f, raw] of realFiles()) {
    if (f === "src/lib/latest-holdings-per-key.ts") continue;
    const src = stripComments(raw);
    for (const c of src.matchAll(/\bfetchLatestHoldingsPerKey\s*\(/g)) {
      let rest = callArgsAt(src, (c.index ?? 0) + c[0].length);
      for (let skip = 0; skip < 2; skip++) rest = rest.slice(firstCallArgument(rest).length + 1); // drop the client and the user id
      const t = selectTextOf(rest);
      if (t === null) return null;
      texts.push(t);
    }
  }
  return texts.length > 0 ? texts.join(", ") : null;
}

/**
 * Select arguments, on ANY table, that are not a literal: an embed of `strategies` or
 * `strategy_analytics` can hide in one. Each names the file, the argument text and why it is allowed;
 * its resolved text is checked by the same rules.
 */
const NONLITERAL_READS: NonLiteralRead[] = [
  {
    file: "src/lib/queries.ts",
    arg: "percentileSelect()",
    resolve: () => percentileSelectText(""),
    reason: "The published-only percentile reads: the helper builds one fixed projection (KPI list, gate column, record aliases); resolved from the helper's own template.",
  },
  {
    file: "src/lib/queries.ts",
    arg: 'percentileSelect("discovery_categories!inner(slug), ")',
    resolve: () => percentileSelectText("discovery_categories!inner(slug), "),
    reason: "The category-scoped percentile read: the same helper with the category embed as its prefix.",
  },
  {
    file: "src/lib/record-span-read.ts",
    arg: "RECORD_SPAN_SELECT",
    resolve: () => constantFromSource("src/lib/record-span-read.ts", "RECORD_SPAN_SELECT"),
    reason: "The record-span embed: four scalar aliases off returns_series, data_quality_flags and metrics_json, never a whole blob.",
  },
  {
    file: "src/lib/wizard/draft-query.ts",
    arg: "WIZARD_DRAFT_COLUMNS",
    resolve: () => constantFromSource("src/lib/wizard/draft-query.ts", "WIZARD_DRAFT_COLUMNS"),
    reason: "The single-sourced wizard draft column list: no aum (plan 08 moved the owner's figure to the gated function).",
  },
  {
    file: "src/app/(dashboard)/recommendations/page.tsx",
    arg: 'ENGINE_PREFERENCE_FIELDS.join(", ")',
    resolve: () => arrayConstantJoined("src/app/(dashboard)/recommendations/page.tsx", "ENGINE_PREFERENCE_FIELDS"),
    reason: "allocator_preferences: the engine-read preference columns, a fixed tuple of scalar names; resolved from the tuple.",
  },
  {
    file: "src/app/(dashboard)/strategies/page.tsx",
    arg: "KEY_STATUS_COLUMNS",
    resolve: () => constantFromSource("src/app/(dashboard)/strategies/page.tsx", "KEY_STATUS_COLUMNS"),
    reason: "api_keys: the key status list, scalar columns only.",
  },
  ...[
    "src/components/exchanges/AllocatorExchangeManager.tsx",
    "src/components/strategy/ApiKeyManager.tsx",
    "src/lib/queries.ts",
  ].map(
    (file): NonLiteralRead => ({
      file,
      arg: "API_KEY_USER_COLUMNS",
      resolve: () => API_KEY_USER_COLUMNS,
      reason: "api_keys: the user-visible column allowlist of src/lib/constants.ts, imported; scalar columns only.",
    }),
  ),
  {
    file: "src/lib/admin/match.ts",
    arg: "ALLOCATOR_PREFERENCES_COLUMNS",
    resolve: () => constantFromSource("src/lib/admin/match.ts", "ALLOCATOR_PREFERENCES_COLUMNS"),
    reason: "allocator_preferences: the match queue's preference columns, a literal concatenation of scalar names.",
  },
  {
    file: "src/lib/for-quants-leads-admin.ts",
    arg: "LEAD_SELECT",
    resolve: () => constantFromSource("src/lib/for-quants-leads-admin.ts", "LEAD_SELECT"),
    reason: "for_quants_leads: one literal column list, scalar columns only.",
  },
  {
    file: "src/lib/intro/snapshot.ts",
    arg: "PORTFOLIO_ANALYTICS_SELECT",
    resolve: () => constantFromSource("src/lib/intro/snapshot.ts", "PORTFOLIO_ANALYTICS_SELECT"),
    reason: "portfolio_analytics: two scalars and two JSON-path aliases off the portfolio's own equity curve.",
  },
  ...["src/lib/latest-holdings-per-key.ts", "src/lib/portfolio-exposure.ts"].map(
    (file): NonLiteralRead => ({
      file,
      arg: "KEY_IDENTITY_COLUMNS",
      resolve: () => constantFromSource("src/lib/latest-holdings-per-key.ts", "KEY_IDENTITY_COLUMNS"),
      reason: "api_keys: the account-identity column list, scalar columns only; one constant imported by both readers.",
    }),
  ),
  {
    file: "src/lib/latest-holdings-per-key.ts",
    arg: "columns",
    resolve: holdingsColumnsFromCallers,
    reason: "allocator_holdings: the helper's `columns` parameter; resolved as the literal every caller passes, and a caller passing a non-literal fails the resolution.",
  },
];

/**
 * Embed names that are not a table but a foreign-key column (`alias:strategy_id(...)`), each mapped to
 * the table it reaches so the embed's columns are checked as that table's. Empty: no signed-in read
 * spells an embed that way today. An embed whose name is neither a table of `database.types.ts` nor a
 * key here fails by name.
 */
const FK_EMBED_ALIASES: Record<string, string> = {};

/** The tables and views `database.types.ts` declares (a hand-curated partial declaration of the schema). */
function knownTables(): Set<string> {
  const text = readFileSync(join(SRC_ROOT, "lib", "database.types.ts"), "utf8");
  const region = text.slice(text.indexOf("    Tables: {"), text.indexOf("    Functions: {"));
  return new Set([...region.matchAll(/^ {6}([A-Za-z_]\w*): \{$/gm)].map((m) => m[1]));
}
const KNOWN_TABLES = knownTables();

/**
 * Reads that name a dollar-valued column (or a wildcard) and are NOT a cookie-client read. An entry
 * matches a violating read only when the file, the normalised select text AND `auth` agree AND the
 * read's receiver is a service-role client by one of the three rules in the header. No entry is keyed
 * by a hit count: each must match exactly one read, so a second read beside an exempt one fails.
 */
const SERVICE_ROLE_EXEMPTIONS: Exemption[] = [
  {
    file: "src/lib/factsheet/fetch-and-build-payload.ts",
    select:
      "id, name, codename, disclosure_tier, status, markets, strategy_types, description, subtypes, supported_exchanges, leverage_range, aum, max_capacity, avg_daily_turnover, start_date, benchmark, asset_class, returns_denominator_config, source, api_keys!strategies_api_key_id_fkey ( exchange ), strategy_analytics ( daily_returns, returns_series, computed_at, data_quality_flags, ${BY_BASIS_ALIASES}, computation_status, cumulative_return, volatility, max_drawdown, cagr, sharpe, sortino, calmar, trades_fetched_at, series_provenance, unit_segments, six_month_return, figure_defs_version:metrics_json->figure_defs_version, three_month:metrics_json->three_month, var_1d_95:metrics_json->var_1d_95, cvar:metrics_json->cvar, record_observations:metrics_json->record_observations, cagr_start:metrics_json->cagr_start, cagr_end:metrics_json->cagr_end, trade_metrics )",
    auth: ADMIN_PARAM_TYPE,
    reason:
      "The factsheet payload builder (`resolveFactsheetInputs`): its client parameter is typed `ReturnType<typeof createAdminClient>`, so every caller passes the service-role client; the per-viewer dollar gate (`withViewerAum`) strips the figures before a viewer sees them.",
  },
  {
    file: "src/lib/admin/match.ts",
    select:
      "id, strategy_id, score, score_breakdown, reasons, rank, exclusion_reason, exclusion_provenance, strategies!match_candidates_strategy_id_fkey(id, name, codename, disclosure_tier, status, strategy_types, supported_exchanges, aum, max_capacity, user_id, asset_class)",
    auth: "export async function getAllocatorMatchPayload(",
    callers: ["src/app/api/admin/match/[allocator_id]/route.ts"],
    reason:
      "The admin match queue (`getAllocatorMatchPayload`): a SupabaseClient parameter whose one importer, the admin match route, passes a createAdminClient() binding after its admin check. Whether a queue that shows the manager's AUM to the founder stays on the admin client is a founder question recorded in CONTEXT section Known limits, not decided here.",
  },
];

// ---------------------------------------------------------------- the scanner

type ReceiverKind = "admin-binding" | "cookie-binding" | "admin-param" | "generic-param" | "unresolved";
type Receiver = { kind: ReceiverKind; ident: string | null; detail: string };

/** Resolve `ident` as used at `at` in `src`: the nearest `const ident = factory(` or `ident: Type` before it. */
function resolveIdent(src: string, ident: string, at: number): Receiver {
  const before = src.slice(0, at);
  let bind: { pos: number; factory: string } | null = null;
  let param: { pos: number; type: string } | null = null;
  const esc = ident.replace(/\$/g, "\\$");
  for (const m of before.matchAll(new RegExp(`(?:const|let|var)\\s+${esc}\\b[^=;]*=\\s*(?:await\\s+)?([A-Za-z_$][\\w$.]*)\\s*\\(`, "g"))) {
    bind = { pos: m.index ?? 0, factory: m[1] };
  }
  for (const m of before.matchAll(new RegExp(`(?<!(?:const|let|var)\\s+)(?<![\\w$.])${esc}\\s*\\??\\s*:\\s*([^,)=;\\n]+)`, "g"))) {
    param = { pos: m.index ?? 0, type: m[1].trim() };
  }
  if (bind && (!param || bind.pos > param.pos)) {
    if (bind.factory === "createAdminClient") return { kind: "admin-binding", ident, detail: "createAdminClient()" };
    if (bind.factory === "createClient") return { kind: "cookie-binding", ident, detail: "createClient()" };
    return { kind: "unresolved", ident, detail: `bound to ${bind.factory}()` };
  }
  if (param) {
    if (param.type.includes("createAdminClient")) return { kind: "admin-param", ident, detail: param.type };
    if (/\bSupabaseClient\b/.test(param.type)) return { kind: "generic-param", ident, detail: param.type };
    return { kind: "unresolved", ident, detail: `parameter typed ${param.type}` };
  }
  return { kind: "unresolved", ident, detail: "no binding or parameter found above the read" };
}

/** The receiver of the `.from(` at `hitIndex`. */
function receiverOf(src: string, hitIndex: number): Receiver {
  const pre = src.slice(Math.max(0, hitIndex - 240), hitIndex);
  const direct = /\b(createAdminClient|createClient)\s*\(\s*\)\s*\)?\s*$/.exec(pre);
  if (direct) {
    return direct[1] === "createAdminClient"
      ? { kind: "admin-binding", ident: null, detail: "createAdminClient()" }
      : { kind: "cookie-binding", ident: null, detail: "createClient()" };
  }
  const id = /([A-Za-z_$][\w$]*)\s*\??\s*$/.exec(pre);
  if (!id) return { kind: "unresolved", ident: null, detail: "the receiver expression is not an identifier" };
  return resolveIdent(src, id[1], hitIndex);
}

type Decl = { name: string; params: string[]; index: number };

/** The last column-0 function or arrow-const declaration that starts before `at`, with its parameter list. */
function enclosingDecl(src: string, at: number): Decl | null {
  let last: Decl | null = null;
  const re = /^(?:export\s+)?(?:default\s+)?(?:(?:async\s+)?function\s+(\w+)\s*(?:<[^>(]*>)?\s*\(|const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?\()/gm;
  for (const m of src.matchAll(re)) {
    const index = m.index ?? 0;
    if (index > at) break;
    const open = index + m[0].length;
    last = { name: m[1] ?? m[2], params: topLevelItems(callArgsAt(src, open)).map((p) => p.trim()), index };
  }
  return last;
}

type Read = {
  file: string;
  table: string;
  index: number;
  /** The normalised select text: a literal or folded concatenation as written, a non-literal's argument text. */
  select: string;
  reasons: string[];
  receiver: Receiver;
};

type ScanConfig = {
  exemptions: Exemption[];
  nonLiteral: NonLiteralRead[];
  /** Foreign-key column embed names mapped to their table; `FK_EMBED_ALIASES` when absent. */
  fkAliases?: Record<string, string>;
  /** The columns a violating read names, by table; the dollar-valued `REVOKED_COLUMNS` when absent. */
  columns?: Record<string, readonly string[]>;
};

const FROM_ANY = /\.from\s*\(\s*["'`]([A-Za-z_]\w*)["'`]\s*\)/g;
const WRITE_VERB = /\.(insert|update|upsert|delete)\s*\(/;
const collapse = (t: string): string => t.replace(/\s+/g, " ").trim();

/** Why a resolved select reads one of `columns`: a named leaf, a wildcard on the table, or an empty select. */
function internalSelectReasons(res: ResolvedSelect, outer: string, columns: Record<string, readonly string[]>): string[] {
  const out = res.empty && outer in columns ? [`an empty select on ${outer} returns every column`] : [];
  for (const l of res.leaves) {
    if (l.column === "*" ? l.table in columns : columns[l.table]?.includes(l.column)) out.push(`the select reads ${l.table}.${l.column}`);
  }
  return out;
}

/** Every read of `src` that violates, plus scanner problems (an unresolvable or unlisted argument). */
function scanSource(file: string, raw: string, cfg: ScanConfig): { reads: Read[]; problems: string[]; checked: number } {
  const src = stripComments(raw);
  const problems: string[] = [];
  const reads: Read[] = [];
  let checked = 0;

  // an independent count of the target-table hits: comment-only lines dropped by line, not by scanner
  const rawNoComments = raw
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");
  const countTargets = (t: string): number => [...t.matchAll(FROM_ANY)].filter((m) => isTarget(m[1])).length;
  if (countTargets(rawNoComments) !== countTargets(src)) {
    problems.push(
      `${file}: the comment-stripping scanner and an independent line count disagree on how many strategies / strategy_analytics reads this file holds (${countTargets(src)} vs ${countTargets(rawNoComments)}): a quote or comment marker has desynchronised the scanner, so a read may be hidden`,
    );
  }

  for (const m of src.matchAll(FROM_ANY)) {
    const table = m[1];
    const index = m.index ?? 0;
    const chain = chainAfter(src, index + m[0].length);
    const arg = selectArgAfter(chain, 0);
    const target = isTarget(table);
    const reasons: string[] = [];
    let selectKey = "";

    if (target) checked++;
    if (arg === null && target && !WRITE_VERB.test(chain)) {
      problems.push(`${file}: a ${table} chain has neither a select nor a write call, so the scanner cannot classify it`);
    }

    if (arg !== null) {
      let text = arg.trim() === "" ? "" : selectTextOf(arg); // `.select()` returns every column
      selectKey = collapse(text ?? arg);
      if (text === null) {
        const entry = cfg.nonLiteral.find((n) => n.file === file && n.arg === collapse(arg));
        if (!entry) {
          problems.push(`${file}: a non-literal select argument on ${table} (${collapse(arg)}) is not in NONLITERAL_READS, so the census cannot see what it reads`);
        } else {
          text = entry.resolve();
          if (text === null) problems.push(`${file}: the NONLITERAL_READS entry for ${collapse(arg)} could not be resolved from source (a failed extraction must not pass)`);
        }
      }
      if (text !== null) {
        // every select, on any table, is judged on its text AFTER substitution: an embed of a target can sit in a constant
        const sub = substituteInterpolations(text, (e) => (e in RESOLVERS ? RESOLVERS[e]() : null));
        for (const e of sub.unknown) {
          problems.push(`${file}: the select on ${table} holds the interpolation \${${e}} that RESOLVERS does not resolve (or whose extraction failed), so a revoked column could hide in it`);
        }
        if (sub.unknown.length === 0) {
          const fk = cfg.fkAliases ?? FK_EMBED_ALIASES;
          const res = resolveSelectLeaves("`" + sub.text + "`", table, fk);
          for (const e of new Set(res.embeds)) {
            if (!KNOWN_TABLES.has(e) && !(e in fk)) {
              problems.push(`${file}: in the select on ${table} the embed ${e} is not a table of database.types.ts and not a key of FK_EMBED_ALIASES, so what it reads cannot be checked`);
            }
          }
          reasons.push(...(cfg.columns ? internalSelectReasons(res, table, cfg.columns) : selectViolations(res, table)));
        }
      }
    }

    for (const fc of filterColumns(chain)) {
      const t = fc.table ?? table;
      if ((cfg.columns ?? REVOKED_COLUMNS)[t]?.includes(fc.column)) {
        const kind = cfg.columns ? "an internal column" : "a dollar-valued column whose SELECT is revoked";
        reasons.push(`a ${fc.via} filter or order names ${t}.${fc.column}, ${kind}`);
      }
    }

    if (reasons.length > 0) {
      reads.push({ file, table, index, select: selectKey, reasons: [...new Set(reasons)], receiver: receiverOf(src, index) });
    }
  }
  return { reads, problems, checked };
}

/** `file`'s non-test importers of function `fn` defined in `defFile`, from the import statements. */
function importersOf(files: Map<string, string>, defFile: string, fn: string): string[] {
  const defNoExt = defFile.replace(/\.(ts|tsx)$/, "").replace(/\/index$/, "");
  const out: string[] = [];
  for (const [f, raw] of files) {
    if (f === defFile) continue;
    for (const m of stripComments(raw).matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      const names = m[1].split(",").map((n) => n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]);
      if (!names.includes(fn)) continue;
      const spec = m[2];
      const target = spec.startsWith("@/")
        ? "src/" + spec.slice(2)
        : spec.startsWith(".")
          ? relative(REPO_ROOT, resolve(dirname(join(REPO_ROOT, f)), spec)).split("\\").join("/")
          : null;
      if (target !== null && target.replace(/\/index$/, "") === defNoExt) out.push(f);
    }
  }
  return out.sort();
}

/** Rule (2): the problems with an entry's `callers`, or [] when they equal the importers and each passes an admin binding. */
function callerProblems(files: Map<string, string>, entry: Exemption, read: Read): string[] {
  const problems: string[] = [];
  const raw = files.get(read.file) as string;
  const src = stripComments(raw);
  const decl = enclosingDecl(src, read.index);
  if (!decl || !read.receiver.ident) return [`${entry.file}: the enclosing function or the parameter of the read could not be determined, so its callers cannot be checked`];
  const importers = importersOf(files, read.file, decl.name);
  const listed = [...(entry.callers ?? [])].sort();
  if (JSON.stringify(importers) !== JSON.stringify(listed)) {
    problems.push(`${entry.file}: callers of ${decl.name} are [${listed.join(", ")}] but its non-test importers are [${importers.join(", ")}]`);
  }
  const paramIdx = decl.params.findIndex((p) => new RegExp(`^${read.receiver.ident!.replace(/\$/g, "\\$")}\\b`).test(p));
  if (paramIdx === -1) return [...problems, `${entry.file}: ${read.receiver.ident} is not a parameter of ${decl.name}`];
  for (const caller of importers) {
    const csrc = stripComments(files.get(caller) as string);
    const calls = [...csrc.matchAll(new RegExp(`\\b${decl.name}\\s*\\(`, "g"))];
    if (calls.length === 0) problems.push(`${caller} imports ${decl.name} but never calls it`);
    for (const c of calls) {
      const args = topLevelItems(callArgsAt(csrc, (c.index ?? 0) + c[0].length)).map((a) => firstCallArgument(a).trim());
      const a = args[paramIdx] ?? "";
      const id = /^[A-Za-z_$][\w$]*$/.test(a) ? resolveIdent(csrc, a, c.index ?? 0) : null;
      if (!id || id.kind !== "admin-binding") {
        problems.push(`${caller}: the call of ${decl.name} passes \`${a}\` for the client, which is ${id ? `${id.kind} (${id.detail})` : "not a plain identifier"}, not a createAdminClient() binding`);
      }
    }
  }
  return problems;
}

/** Whether `entry` may cover `read`; sets `why` to the problem when the entry matches by text but not by receiver. */
function exemptionMatches(files: Map<string, string>, entry: Exemption, read: Read): { ok: boolean; why: string[] } {
  if (entry.file !== read.file || entry.select !== read.select) return { ok: false, why: [] };
  const src = stripComments(files.get(read.file) as string);
  const at = src.indexOf(entry.auth);
  if (at < 0 || at >= read.index) return { ok: false, why: [] };
  switch (read.receiver.kind) {
    case "admin-binding":
      return { ok: true, why: [] };
    case "admin-param":
      return entry.auth === ADMIN_PARAM_TYPE
        ? { ok: true, why: [] }
        : { ok: false, why: [`${read.file}: a parameter typed ${ADMIN_PARAM_TYPE} must be exempted with that literal as its auth`] };
    case "generic-param": {
      if (!entry.callers || entry.callers.length === 0) {
        return { ok: false, why: [`${read.file}: a SupabaseClient parameter read needs a callers list: the census cannot tell which client it receives`] };
      }
      const cp = callerProblems(files, entry, read);
      return { ok: cp.length === 0, why: cp };
    }
    default:
      return { ok: false, why: [`${read.file}: a ${read.receiver.kind} read (${read.receiver.detail}) is never exemptible`] };
  }
}

/** The census verdict over a file set: every problem, as one list. */
function censusProblems(files: Map<string, string>, cfg: ScanConfig): string[] {
  const problems: string[] = [];
  const matched = new Map<number, number>();
  for (const [file, raw] of files) {
    const r = scanSource(file, raw, cfg);
    problems.push(...r.problems);
    for (const read of r.reads) {
      let covered = false;
      const why: string[] = [];
      cfg.exemptions.forEach((e, i) => {
        const res = exemptionMatches(files, e, read);
        if (res.ok) {
          matched.set(i, (matched.get(i) ?? 0) + 1);
          covered = true;
        } else why.push(...res.why);
      });
      if (!covered) {
        problems.push(
          `${file}: a read of ${read.table} breaks the signed-in rule (${read.reasons.join("; ")}) on a ${read.receiver.kind} receiver. select(${read.select.slice(0, 160)})${why.length ? ` [${[...new Set(why)].join("; ")}]` : ""}`,
        );
      }
    }
  }
  cfg.exemptions.forEach((e, i) => {
    const n = matched.get(i) ?? 0;
    if (n !== 1) problems.push(`SERVICE_ROLE_EXEMPTIONS entry ${e.file} must match exactly one violating read, matched ${n} (0 = stale, 2+ = duplicated)`);
  });
  return problems;
}

// ---------------------------------------------------------------- the real tree

function walkSrc(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === "dist" || entry === "__tests__") continue;
    if (/\.test\.(ts|tsx)$/.test(entry)) continue;
    const full = join(dir, entry);
    if (full === join(SRC_ROOT, "test")) continue;
    let s;
    try {
      s = lstatSync(full);
    } catch {
      continue;
    }
    if (s.isDirectory()) out.push(...walkSrc(full));
    else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) out.push(full);
  }
  return out;
}

function realFiles(): Map<string, string> {
  const m = new Map<string, string>();
  for (const f of walkSrc(SRC_ROOT)) m.set(relative(REPO_ROOT, f).split("\\").join("/"), readFileSync(f, "utf8"));
  return m;
}

const REAL_CFG: ScanConfig = { exemptions: SERVICE_ROLE_EXEMPTIONS, nonLiteral: NONLITERAL_READS };

describe("297 signed-in census: the real tree", () => {
  const files = realFiles();

  it("walks a non-trivial tree and finds a non-trivial number of target reads (a wrong root must not read as clean)", () => {
    expect(files.size).toBeGreaterThan(500);
    const checked = [...files].reduce((n, [f, raw]) => n + scanSource(f, raw, REAL_CFG).checked, 0);
    expect(checked, "fewer than 80 strategies / strategy_analytics chains were found").toBeGreaterThanOrEqual(80);
  });

  it("every RESOLVERS and NONLITERAL_READS entry resolves from source (a failed extraction fails)", () => {
    for (const [k, r] of Object.entries(RESOLVERS)) {
      const v = r();
      expect(v, `RESOLVERS[${k}] could not be resolved`).not.toBeNull();
      expect((v as string).length, `RESOLVERS[${k}] resolved to nothing`).toBeGreaterThan(3);
      expect(interpolationsOf(v as string), `RESOLVERS[${k}] still holds an interpolation`).toEqual([]);
    }
    for (const n of NONLITERAL_READS) {
      expect(n.resolve(), `NONLITERAL_READS ${n.file} ${n.arg} could not be resolved`).not.toBeNull();
      expect(n.reason.trim(), `NONLITERAL_READS ${n.file} ${n.arg} has no reason`).not.toBe("");
    }
  });

  it("no signed-in read of strategies or strategy_analytics names a dollar-valued column, a wildcard or an empty select", () => {
    const problems = censusProblems(files, REAL_CFG);
    expect(problems, `the signed-in census found:\n  ${problems.join("\n  ")}`).toEqual([]);
  });
});

// ---------------------------------------------------------------- fixtures: the census can fire

const NO_EXEMPTIONS: ScanConfig = { exemptions: [], nonLiteral: NONLITERAL_READS };
const FX = "src/app/fx/route.ts";

/** A synthetic route holding `body` after a cookie-client binding; the verdict of the census over it alone. */
function cookieProblems(body: string): string[] {
  const src = `import { createClient } from "@/lib/supabase/server";
export async function GET() {
  const supabase = await createClient();
${body}
}
`;
  return censusProblems(new Map([[FX, src]]), NO_EXEMPTIONS);
}

describe("297 signed-in census: each violating shape on a cookie client is flagged", () => {
  const CASES: Array<[string, string, RegExp]> = [
    ["a wildcard on strategies", `await supabase.from("strategies").select("*").eq("id", id);`, /wildcard on strategies/],
    ["a wildcard beside named columns", `await supabase.from("strategies").select("id, name, *");`, /wildcard on strategies/],
    ["an embed wildcard from another table", `await supabase.from("portfolio_strategies").select("id, strategy_analytics ( * )");`, /wildcard on strategy_analytics/],
    ["an aliased aum", `await supabase.from("strategies").select("id, shown:aum");`, /strategies\.aum/],
    ["a cast blob", `await supabase.from("strategy_analytics").select("id, volume_metrics::text");`, /strategy_analytics\.volume_metrics/],
    ["a ->> path off trade_metrics", `await supabase.from("strategy_analytics").select("strategy_id, trade_metrics->>gross_volume_usd");`, /strategy_analytics\.trade_metrics/],
    ["a blob inside an embed of another table", `await supabase.from("portfolio_strategies").select("id, strategy_analytics!inner ( exposure_metrics )");`, /strategy_analytics\.exposure_metrics/],
    ["an empty select after a write", `await supabase.from("strategies").update({ name: "x" }).eq("id", id).select();`, /empty select on strategies/],
    ["an order on aum", `await supabase.from("strategies").select("id").order("aum", { ascending: false });`, /order names strategies\.aum/],
    ["an or clause on aum", `await supabase.from("strategies").select("id").or("status.eq.published,and(aum.gt.0,name.eq.x)");`, /or filter or order names strategies\.aum/],
    ["an embedded filter on a blob", `await supabase.from("strategies").select("id").eq("strategy_analytics.volume_metrics", 1);`, /names strategy_analytics\.volume_metrics/],
    ["an aggregate off aum", `await supabase.from("strategies").select("aum.sum()");`, /strategies\.aum/],
    ["a contains filter on a blob", `await supabase.from("strategy_analytics").select("strategy_id").contains("trade_metrics", { x: 1 });`, /contains filter or order names strategy_analytics\.trade_metrics/],
    ["a containedBy filter on a blob", `await supabase.from("strategy_analytics").select("strategy_id").containedBy("volume_metrics", { x: 1 });`, /containedBy filter or order names strategy_analytics\.volume_metrics/],
    ["an overlaps filter on a blob", `await supabase.from("strategy_analytics").select("strategy_id").overlaps("exposure_metrics", ["x"]);`, /overlaps filter or order names strategy_analytics\.exposure_metrics/],
    ["a textSearch filter on a blob", `await supabase.from("strategy_analytics").select("strategy_id").textSearch("trade_metrics", "x");`, /textSearch filter or order names strategy_analytics\.trade_metrics/],
  ];
  it.each(CASES)("%s", (_name, body, reason) => {
    const p = cookieProblems(body);
    expect(p.length, `the census read this clean: ${body}`).toBe(1);
    expect(p[0]).toContain(FX);
    expect(p[0]).toMatch(reason);
    expect(p[0]).toContain("cookie-binding");
  });

  it("an interpolation outside RESOLVERS fails by name", () => {
    const p = cookieProblems("await supabase.from(\"strategies\").select(`id, ${SOME_HELPER_BUILT_LIST}`);");
    expect(p.join("\n")).toContain("SOME_HELPER_BUILT_LIST");
    expect(p.join("\n")).toContain("RESOLVERS");
  });

  it("a non-literal select argument outside NONLITERAL_READS fails by name", () => {
    const p = cookieProblems(`await supabase.from("strategy_analytics").select(buildColumns());`);
    expect(p.join("\n")).toContain("NONLITERAL_READS");
    expect(p.join("\n")).toContain("buildColumns()");
  });

  it("a non-literal select argument on a table that is NOT strategies or strategy_analytics also fails by name (an embed can hide in it)", () => {
    const p = cookieProblems(`await supabase.from("portfolio_strategies").select(buildColumns());`);
    expect(p.join("\n")).toContain("NONLITERAL_READS");
    expect(p.join("\n")).toContain("buildColumns()");
  });

  it("an interpolation on a table that is NOT strategies or strategy_analytics is resolved, and its resolved text is checked", () => {
    const unknown = cookieProblems("await supabase.from(\"portfolio_strategies\").select(`id, ${HIDDEN_EMBED}`);");
    expect(unknown.join("\n")).toContain("HIDDEN_EMBED");
    expect(unknown.join("\n")).toContain("RESOLVERS");
    // a resolvable interpolation whose TEXT holds the revoked embed: the pre-substitution text names no target table
    RESOLVERS.FX_HIDDEN_EMBED = () => "strategies ( id, aum )";
    try {
      const resolved = cookieProblems("await supabase.from(\"portfolio_strategies\").select(`id, ${FX_HIDDEN_EMBED}`);");
      expect(resolved, "the census read a revoked embed hidden behind an interpolation as clean").toHaveLength(1);
      expect(resolved[0]).toMatch(/strategies\.aum/);
    } finally {
      delete RESOLVERS.FX_HIDDEN_EMBED;
    }
  });

  it("a foreign-key-column embed is resolved through the alias table and its leaves are checked; an unlisted one fails by name", () => {
    const body = `await supabase.from("portfolio_strategies").select("id, s:strategy_id ( * )");`;
    const src = `import { createClient } from "@/lib/supabase/server";
export async function GET() {
  const supabase = await createClient();
${body}
}
`;
    const withAlias = censusProblems(new Map([[FX, src]]), { ...NO_EXEMPTIONS, fkAliases: { strategy_id: "strategies" } });
    expect(withAlias).toHaveLength(1);
    expect(withAlias[0]).toMatch(/wildcard on strategies/);
    const named = censusProblems(new Map([[FX, src.replace("( * )", "( id, name )")]]), { ...NO_EXEMPTIONS, fkAliases: { strategy_id: "strategies" } });
    expect(named).toEqual([]);
    expect(cookieProblems(body).join("\n")).toMatch(/embed strategy_id is not a table/);
  });

  it("clean reads pass: a public projection, a count, an embed of another table, an alias off a non-revoked JSON path", () => {
    const clean = [
      `await supabase.from("strategies").select(\`\${STRATEGY_PUBLIC_COLUMNS}, api_key_id\`).eq("id", id);`,
      `await supabase.from("strategies").select("id", { count: "exact", head: true });`,
      `await supabase.from("strategy_analytics").select("strategy_id, sharpe, three_month:metrics_json->three_month").order("computed_at");`,
      `await supabase.from("portfolio_strategies").select("id, strategies ( id, name )");`,
      `await supabase.from("strategies").update({ name: "x" }).eq("id", id);`,
    ];
    for (const body of clean) expect(cookieProblems(body), body).toEqual([]);
  });

  it("a quote that desynchronises the comment stripper trips the independent count, by file name", () => {
    // The apostrophe in JSX text opens a "string" that swallows the block comment marker below it, so the
    // stripper keeps a commented-out read that the line-based count rightly drops: the two counts disagree.
    const src = `import { createClient } from "@/lib/supabase/server";
export function V() { return <p>Don't forget</p>; }
/* await supabase.from("strategies").select("id"); */
export function W() { return <p>it's fine</p>; }
export async function GET() {
  const supabase = await createClient();
  await supabase.from("strategies").select("id");
}
`;
    const p = censusProblems(new Map([[FX, src]]), NO_EXEMPTIONS);
    expect(p.join("\n")).toMatch(new RegExp(`${FX}: the comment-stripping scanner and an independent line count disagree`));
    // the same file without the stray apostrophes agrees and is clean
    const calm = src.replace("Don't forget", "Do not forget").replace("it's fine", "it is fine");
    expect(censusProblems(new Map([[FX, calm]]), NO_EXEMPTIONS)).toEqual([]);
  });
});

describe("297 signed-in census: service-role exemptions", () => {
  const ADMIN_SRC = (n = 1) => `import { createAdminClient } from "@/lib/supabase/admin";
export async function GET() {
  const admin = createAdminClient();
${'  await admin.from("strategies").select("id, aum");\n'.repeat(n)}}
`;
  const entry = (over: Partial<Exemption> = {}): Exemption => ({
    file: FX,
    select: "id, aum",
    auth: "const admin = createAdminClient();",
    reason: "fixture",
    ...over,
  });
  const run = (src: string, ex: Exemption[]) => censusProblems(new Map([[FX, src]]), { exemptions: ex, nonLiteral: NONLITERAL_READS });

  it("the same aum read on a service-role client fails with no entry and passes with exactly one", () => {
    expect(run(ADMIN_SRC(), [])[0]).toContain("admin-binding");
    expect(run(ADMIN_SRC(), [entry()])).toEqual([]);
  });

  it("an entry matching zero reads fails as stale", () => {
    const p = run(ADMIN_SRC(), [entry(), entry({ select: "id, name, aum" })]);
    expect(p.join("\n")).toContain("matched 0");
  });

  it("an entry matching two reads fails as duplicated", () => {
    const p = run(ADMIN_SRC(2), [entry()]);
    expect(p.join("\n")).toContain("matched 2");
  });

  it("an entry whose auth literal is not above the read does not cover it", () => {
    const p = run(ADMIN_SRC(), [entry({ auth: "const somethingElse = createAdminClient();" })]);
    expect(p.join("\n")).toContain("breaks the signed-in rule");
  });

  it("a cookie-client read is never exemptible, even with an entry that matches its text", () => {
    const src = `import { createClient } from "@/lib/supabase/server";
export async function GET() {
  const admin = await createClient();
  await admin.from("strategies").select("id, aum");
}
`;
    const p = run(src, [entry({ auth: "const admin = await createClient();" })]);
    expect(p.join("\n")).toContain("never exemptible");
  });
});

describe("297 signed-in census: parameter receivers are decided, never left unknown", () => {
  const DEF = "src/lib/fx/reader.ts";
  const CALLER_A = "src/app/a/route.ts";
  const CALLER_B = "src/app/b/route.ts";
  const def = (paramType: string) => `import { createAdminClient } from "@/lib/supabase/admin";
export async function readAum(client: ${paramType}, id: string) {
  return client.from("strategies").select("id, aum").eq("id", id);
}
`;
  const caller = (binding: string) => `import { readAum } from "@/lib/fx/reader";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
export async function GET() {
  ${binding}
  return readAum(client, "x");
}
`;
  const ADMIN = "const client = createAdminClient();";
  const COOKIE = "const client = await createClient();";
  const ex = (over: Partial<Exemption>): Exemption => ({ file: DEF, select: "id, aum", auth: "export async function readAum(", reason: "fixture", ...over });
  const run = (files: Record<string, string>, ex: Exemption[]) =>
    censusProblems(new Map(Object.entries(files)), { exemptions: ex, nonLiteral: NONLITERAL_READS });

  it("rule (1): a parameter typed ReturnType<typeof createAdminClient> passes with that literal as the auth", () => {
    const files = { [DEF]: def(ADMIN_PARAM_TYPE) };
    expect(run(files, [ex({ auth: ADMIN_PARAM_TYPE })])).toEqual([]);
    expect(run(files, [ex({})]).join("\n")).toContain(`must be exempted with that literal`);
  });

  it("rule (2): a SupabaseClient parameter with no callers fails", () => {
    const files = { [DEF]: def("SupabaseClient"), [CALLER_A]: caller(ADMIN) };
    expect(run(files, [ex({})]).join("\n")).toContain("needs a callers list");
  });

  it("rule (2): callers equal to the importers, each passing an admin binding, passes", () => {
    const files = { [DEF]: def("SupabaseClient"), [CALLER_A]: caller(ADMIN) };
    expect(run(files, [ex({ callers: [CALLER_A] })])).toEqual([]);
  });

  it("rule (2): a callers list missing one importer fails", () => {
    const files = { [DEF]: def("SupabaseClient"), [CALLER_A]: caller(ADMIN), [CALLER_B]: caller(ADMIN) };
    expect(run(files, [ex({ callers: [CALLER_A] })]).join("\n")).toContain("non-test importers");
  });

  it("rule (2): a caller passing a cookie-client binding fails", () => {
    const files = { [DEF]: def("SupabaseClient"), [CALLER_A]: caller(COOKIE) };
    expect(run(files, [ex({ callers: [CALLER_A] })]).join("\n")).toContain("not a createAdminClient() binding");
  });

  it("a parameter of any other type is unresolved and fails", () => {
    const files = { [DEF]: def("unknown") };
    expect(run(files, [ex({ callers: [CALLER_A] })]).join("\n")).toContain("never exemptible");
  });
});

// ---------------------------------------------------------------- Phase 305: the internal columns

/**
 * Phase 305: eleven columns that the app reads on the service-role client only, so that client roles
 * need no SELECT on them. A column permission is also needed for a FILTER or an ORDER, so those count.
 * Any other receiver (the cookie client, the browser client, a parameter the scanner cannot tie to the
 * service-role client) fails, and there is no exemption list. The limits of the scanner in the file
 * header apply here too.
 */
const INTERNAL_COLUMNS: Record<string, readonly string[]> = {
  strategy_analytics: [
    "computation_error",
    "computation_error_job_id",
    "computation_error_source",
    "computation_warned",
    "computing_started_at",
  ],
  strategies: ["review_note", "wizard_session_id", "public_contact_email", "tenant_id", "partner_tag", "fingerprint"],
  contact_requests: [
    "admin_note",
    "responded_at",
    "allocation_amount",
    "tenant_id",
    "partner_tag",
    "mandate_context",
    "portfolio_snapshot",
    "source",
    "replacement_for",
    "snapshot_status",
  ],
};
const INTERNAL_CFG: ScanConfig = { exemptions: [], nonLiteral: NONLITERAL_READS, columns: INTERNAL_COLUMNS };

/** The reads of an internal column in `files`, split by whether the client is the service-role one. */
function internalReads(files: Map<string, string>): { admin: string[]; problems: string[] } {
  const admin: string[] = [];
  const problems: string[] = [];
  for (const [file, raw] of files) {
    const r = scanSource(file, raw, INTERNAL_CFG);
    problems.push(...r.problems);
    for (const read of r.reads) {
      if (read.receiver.kind === "admin-binding" || read.receiver.kind === "admin-param") admin.push(file);
      else problems.push(`${file}: a read of ${read.table} on a ${read.receiver.kind} receiver (${read.receiver.detail}): ${read.reasons.join("; ")}`);
    }
  }
  return { admin, problems };
}

describe("305 internal columns are read on the service-role client only", () => {
  it("no file outside the tests reads one on another client", () => {
    const { admin, problems } = internalReads(realFiles());
    expect(problems, `the internal-column census found:\n  ${problems.join("\n  ")}`).toEqual([]);
    // the reads that do exist are seen: a blind scanner must not read as clean
    expect(admin).toContain("src/app/api/strategies/[id]/sync-status/route.ts");
    expect(admin).toContain("src/app/(dashboard)/strategies/page.tsx");
  });

  const route = (body: string, binding = "const supabase = await createClient();") =>
    internalReads(new Map([[FX, `export async function GET() {\n  ${binding}\n  ${body}\n}\n`]]));

  it.each(Object.entries(INTERNAL_COLUMNS).flatMap(([t, cols]) => cols.map((c) => [t, c] as const)))(
    "%s.%s is flagged on a cookie client in a select, a filter and an embed, and passes on the service-role client",
    (table, column) => {
      const select = `await supabase.from("${table}").select("id, ${column}").eq("id", id);`;
      const filter = `await supabase.from("${table}").select("id").eq("${column}", x);`;
      const embed = `await supabase.from("portfolio_strategies").select("id, ${table} ( id, ${column} )");`;
      for (const body of [select, filter, embed]) {
        expect(route(body).problems.join("\n"), body).toContain(`${table}.${column}`);
        expect(route(body, "const supabase = createAdminClient();"), body).toEqual({ admin: [FX], problems: [] });
      }
    },
  );

  it.each([
    ["a wildcard", `await supabase.from("strategies").select("*");`],
    ["an embedded wildcard", `await supabase.from("portfolio_strategies").select("id, strategy_analytics ( * )");`],
    ["an empty select after a write", `await supabase.from("strategies").update({ name: "x" }).eq("id", id).select();`],
  ])("%s on a cookie client is flagged", (_name, body) => {
    expect(route(body).problems).toHaveLength(1);
  });

  it("a write that names an internal column and returns nothing is not a read", () => {
    expect(route(`await supabase.from("strategies").update({ review_note: null }).eq("id", id);`)).toEqual({ admin: [], problems: [] });
  });
});
