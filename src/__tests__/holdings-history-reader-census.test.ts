// @vitest-environment node
/**
 * Phase 268 DEBT-01 (founder ruling 2026-12-07, "Withhold") - the census of every reader of
 * `allocator_holdings`.
 *
 * THE PROPERTY. Stored OKX spot cash rows dated on or before OKX_CASH_DOUBLE_COUNT_LAST_DAY
 * (2026-10-28) hold a value that counted open profit twice. The ruling is that no reader shows
 * those rows as a measured level, and that a test proves it. Plan 268-01 made the one reader that
 * presents past cash levels (`getAllocationSeries`) withhold the day, with behaviour tests. This
 * census is the standing half: it lists every reader of the table with a class and an exact count,
 * so a future reader that presents past levels cannot appear unreviewed. A new file that names the
 * table, or a new mention in a file that already does, cannot ship until someone reads it and
 * classifies it on purpose.
 *
 * CLASSES (a closed set, `LEGAL_CLASSES`):
 *   series-withheld      presents past levels as a series and withholds the pre-fix days. Must
 *                        reference OKX_CASH_DOUBLE_COUNT_LAST_DAY in comment-stripped code (an
 *                        import alone is not a use) and name `pinnedBy` behaviour tests that exist
 *                        and reference it too.
 *   latest-per-key       reads the newest row per (api_key_id, account_id). CONTEXT measured on
 *                        2026-12-07 that every OKX key has a poll after 2026-10-29, so a
 *                        latest-per-key read can never return a pre-fix row. The shared helper is
 *                        deliberately NOT filtered: a filter there would break the fingerprint
 *                        parity with `commit_scenario_batch`, which would need a migration.
 *   mark-only            reads `mark_price` (or a head count) and no `value_usd`, so no cash level.
 *   existence-or-count   asks whether a row exists, or how many, and shows no level.
 *   consumer-of-ratio    reads a past `value_usd` only as a share denominator and presents nothing.
 *   writer               writes the table; it presents nothing.
 *   export               returns stored rows verbatim ON PURPOSE: an access export must not
 *                        withhold stored data (GDPR Art. 15).
 *   name-only            names the table as a label, a type or a string, and reads nothing.
 *   sql-write-or-trigger a SQL function that writes, guards or deletes rows; no presented level.
 *
 * WHAT THIS CENSUS DOES NOT PROVE. A string check per file cannot see a reader's semantics. The
 * proof that the series withholds is the `pinnedBy` behaviour tests, exactly as in
 * `cvar-reader-census.test.ts`; this file only asserts those files exist and name the constant.
 *
 * KNOWN LIMITS (said once). A table name built from a variable; a call split so the literal is not
 * inside the call parentheses; a reader that gets rows through a differently named view; migrations
 * not yet carried into `supabase/schema/functions`; and readers outside `src/`, `analytics-service/`
 * and `supabase/schema/functions` (scripts and docs SQL are operator files, not product readers).
 *
 * THREE CORPORA. TS: every non-test `.ts`/`.tsx` under `src/`, comment-stripped (`ts`), matching
 * `.from("allocator_holdings")` calls and quoted literals. Python: every non-test `.py` under
 * `analytics-service/`, comment-stripped (`py`), matching `.table("allocator_holdings")` calls and
 * quoted literals. SQL: every `.sql` under `supabase/schema/functions`, masked of comments and
 * strings by `maskSql`; a file that fails to mask is a problem, never a skipped file.
 *
 * ORACLE INDEPENDENCE. The matchers, the class set, the three maps and the floors are typed here.
 * The only production imports are `stripCommentsPreserveLines` and the SQL linter's `maskSql`.
 */
import { describe, it, expect } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { stripCommentsPreserveLines } from "@/lib/source-scan";
import { maskSql } from "../../scripts/lint-sql-gates.mjs";

const REPO_ROOT = process.cwd();

const LEGAL_CLASSES = [
  "series-withheld",
  "latest-per-key",
  "mark-only",
  "existence-or-count",
  "consumer-of-ratio",
  "writer",
  "export",
  "name-only",
  "sql-write-or-trigger",
] as const;
type Cls = (typeof LEGAL_CLASSES)[number];

interface Entry {
  cls: Cls;
  /** `.from("allocator_holdings")` / `.table("allocator_holdings")` call sites (0 for SQL). */
  calls: number;
  /** Quoted literals that are not call sites (TS, Python); every occurrence of the word (SQL). */
  names: number;
  reason: string;
  /** Mixed sites only: how many of `calls` each class covers; must sum to `calls`. */
  breakdown?: Partial<Record<Cls, number>>;
  /** series-withheld only: behaviour tests that must exist and reference the constant. */
  pinnedBy?: string[];
}
type CensusMap = Record<string, Entry>;

const CONSTANT = "OKX_CASH_DOUBLE_COUNT_LAST_DAY";
const CONSTANT_RE = new RegExp(`\\b${CONSTANT}\\b`);

// ---------------------------------------------------------------------------
// Matchers (typed here, never imported).
// ---------------------------------------------------------------------------
const TS_CALL_RE = /\.from\(\s*["'`]allocator_holdings["'`]\s*\)/g;
const PY_CALL_RE = /\.table\(\s*["']allocator_holdings["']\s*\)/g;
const TS_LITERAL_RE = /["'`]allocator_holdings["'`]/g;
const PY_LITERAL_RE = /["']allocator_holdings["']/g;
const SQL_NAME_RE = /allocator_holdings/g;

const TS_SKIP_DIRS = new Set(["__tests__", "__fixtures__", "fixtures", "tests"]);
const PY_SKIP_DIRS = new Set(["tests", ".venv", "__pycache__", "node_modules"]);
const SQL_FUNCTIONS_DIR = "supabase/schema/functions";

// ---------------------------------------------------------------------------
// THE CENSUS MAPS. One row per file the walk finds in its corpus.
// ---------------------------------------------------------------------------
const TS_CENSUS: CensusMap = {
  "src/lib/portfolio-exposure.ts": {
    cls: "series-withheld",
    calls: 1,
    names: 0,
    reason:
      "getAllocationSeries is the one reader that presents past cash levels as a series. It withholds every day carrying a counted OKX spot cash row on or before OKX_CASH_DOUBLE_COUNT_LAST_DAY as a named withheld gap (plan 268-01); getNetExposureSeries is pinned unchanged (cash is excluded from it already). The constant is DEFINED in src/lib/okx-cash-cutoff.ts (a client widget cannot import this server module) and imported and re-exported here",
    pinnedBy: [
      "src/lib/portfolio-exposure.test.ts",
      "src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.withheld.test.tsx",
    ],
  },
  "src/lib/latest-holdings-per-key.ts": {
    cls: "latest-per-key",
    calls: 2,
    names: 0,
    reason:
      "the helper behind the Holdings table, the exposure card's cash, getMyAllocationDashboard and the scenario-commit server AUM: one read finds each key's newest asof, the other reads the rows at that asof. CONTEXT measured on 2026-12-07 that every OKX key has a poll after 2026-10-29, so it can never return a pre-fix row. It carries no date window on purpose: a filter here would break the fingerprint parity with commit_scenario_batch, which would need a migration",
  },
  "src/app/(dashboard)/compare/lib/holding-compare-adapter.ts": {
    cls: "mark-only",
    calls: 1,
    names: 0,
    reason:
      "reads asof, mark_price, updated_at, api_key_id and side for one holding over a window, and no value_usd, so it can show no cash level; OKX stablecoins are withheld as fixed_price before this read is used",
  },
  "src/app/api/match/decisions/holding/route.ts": {
    cls: "existence-or-count",
    calls: 1,
    names: 0,
    reason: "ownership gate: selects id with limit 1 to prove the holding belongs to the allocator; no level is read or shown",
  },
  "src/app/api/strategies/draft/[id]/route.ts": {
    cls: "existence-or-count",
    calls: 1,
    names: 0,
    reason: "discarding a wizard draft: selects id with limit 1 to leave a key that has holdings alone (Phase 294); no level is read or shown",
  },
  "src/lib/notes/ownership.ts": {
    cls: "existence-or-count",
    calls: 1,
    names: 0,
    reason: "note ownership: selects id with limit 1 for a venue/symbol/type + owner match, with no asof filter on purpose; no level is read or shown",
  },
  "src/app/(dashboard)/profile/page.tsx": {
    cls: "existence-or-count",
    calls: 1,
    names: 0,
    reason: "head count (select id, count exact, head true) for a secondary subtitle signal; no row is returned",
  },
  "src/components/exchanges/AllocatorExchangeManager.tsx": {
    cls: "existence-or-count",
    calls: 1,
    names: 0,
    reason: "head count of a key's stored rows for the delete-key confirmation; no row is returned",
  },
  "src/lib/gdpr-export-manifest.ts": {
    cls: "export",
    calls: 0,
    names: 1,
    reason:
      "the Art. 15 export manifest entry (table allocator_holdings, user column allocator_id) returns the stored rows verbatim ON PURPOSE: an access export must not withhold stored data, so the ruling does not touch it",
  },
  "src/lib/queries.ts": {
    cls: "name-only",
    calls: 0,
    names: 1,
    reason: "the string \"allocator_holdings\" is only the assertOk error label for the phase07 holdings result; the read itself is not in this file's census",
  },
};

const PY_CENSUS: CensusMap = {
  "analytics-service/routers/match.py": {
    cls: "latest-per-key",
    calls: 3,
    names: 0,
    breakdown: { "latest-per-key": 2, "mark-only": 1 },
    reason:
      "three reads. Two are latest-per-key for the book AUM (one finds each key's newest asof, the other reads value_usd at it); CONTEXT measured on 2026-12-07 that every OKX key has a poll after 2026-10-29, so neither can return a pre-fix row. The third is a mark-only history read (asof, mark_price and identity columns, no value_usd)",
  },
  "analytics-service/routers/cron.py": {
    cls: "existence-or-count",
    calls: 1,
    names: 0,
    reason: "selects id with limit 1 for one api_key_id to learn whether the allocator side holds rows (allocator_used); no level is read",
  },
  "analytics-service/services/equity_reconstruction.py": {
    cls: "mark-only",
    calls: 1,
    names: 0,
    reason: "_read_newest_priced: the newest priced non-stable spot row for a symbol (symbol, mark_price, asof, holding_type); a price, never a cash level",
  },
  "analytics-service/services/job_worker.py": {
    cls: "consumer-of-ratio",
    calls: 1,
    names: 1,
    reason:
      "_resolve_unit_switch reads past spot value_usd only as a share denominator and presents nothing; a named non-change of this phase (RESEARCH A4). The one name is the coerce_to_aware_utc label beside the call site",
  },
  "analytics-service/services/allocator_positions.py": {
    cls: "writer",
    calls: 2,
    names: 0,
    reason:
      "the holdings upsert (_upsert on HOLDINGS_CONFLICT_TARGET), and day_has_position_rows (Phase 292), which selects id with limit 1 to learn whether today already holds a position; no level is read",
    breakdown: { writer: 1, "existence-or-count": 1 },
  },
  "analytics-service/services/mt5_parity_capture.py": {
    cls: "export",
    calls: 0,
    names: 1,
    reason: "the capture-holdings.sql SliceSpec of the operator MT5 parity capture copies stored rows verbatim for a parity record; it presents no level to a user",
  },
  "analytics-service/services/mt5_handover.py": {
    cls: "name-only",
    calls: 0,
    names: 1,
    reason: "SITE_HOLDINGS is a terminal-lease site label, a string and not a table read",
  },
};

const SQL_CENSUS: CensusMap = {
  "supabase/schema/functions/commit_scenario_batch.sql": {
    cls: "latest-per-key",
    calls: 0,
    names: 8,
    reason:
      "the scenario commit's server-side fingerprint and ownership reads: each takes a key's newest asof (max(asof) per key, or per venue/symbol/type) and reads the rows at it. Latest-per-key by the CONTEXT measurement (2026-12-07, every OKX key has a poll after 2026-10-29), and the TS helper in latest-holdings-per-key.ts must stay in parity with its fingerprint, so neither side filters by date",
  },
  "supabase/schema/functions/cleanup_abandoned_wizard_drafts.sql": {
    cls: "existence-or-count",
    calls: 0,
    names: 2,
    reason:
      "two existence probes (exists (select 1 ... where h.api_key_id = ...)) in the sweep loop, before and after the key's row lock (Phase 294, migration 20261224052000), so a key that holds rows is never deleted or tombstoned by the sweep; no level is read",
  },
  "supabase/schema/functions/delete_api_key_if_unreferenced.sql": {
    cls: "existence-or-count",
    calls: 0,
    names: 1,
    reason:
      "one existence probe (select 1 ... where h.api_key_id = ...), so a key that holds rows is left alone when a wizard draft on it is discarded; no level is read",
  },
  // Phase 294 KEYREMOVAL plan 07: the row for supabase/schema/functions/delete_allocator_api_key.sql is GONE on purpose.
  // The tombstone body no longer names allocator_holdings at all (holdings are kept, the cascade flag is ignored),
  // and the walk reports a census row for a file it no longer finds reading the table as stale.
  "supabase/schema/functions/enforce_allocator_holdings_owner_coherence.sql": {
    cls: "sql-write-or-trigger",
    calls: 0,
    names: 1,
    reason: "owner-coherence trigger function: one masked mention, its own name (its error text sits in a string literal that maskSql blanks); it guards writes and reads no level",
  },
  "supabase/schema/functions/request_allocator_holdings_sync.sql": {
    cls: "sql-write-or-trigger",
    calls: 0,
    names: 1,
    reason: "one masked mention, the function's own name; the RPC enqueues a holdings sync job and never reads allocator_holdings rows",
  },
  "supabase/schema/functions/sanitize_user.sql": {
    cls: "sql-write-or-trigger",
    calls: 0,
    names: 1,
    reason:
      "Phase 294 D-02-1: one DELETE FROM allocator_holdings WHERE allocator_id = p_user_id, ahead of the api_keys delete, so GDPR erasure no longer raises 23503 on the RESTRICT foreign key; it removes the subject's stored rows and presents nothing",
  },
  "supabase/schema/functions/set_allocator_holdings_updated_at.sql": {
    cls: "sql-write-or-trigger",
    calls: 0,
    names: 1,
    reason: "updated_at trigger function: one masked mention, its own name; it stamps a write and reads no level",
  },
};

// ---------------------------------------------------------------------------
// Floors, set a little under the corpus sizes measured on 2026-12-07 at plan 268-05:
//   TS walked 770, 9 readers | Python walked 181, 7 readers | SQL function files 148, 6 readers.
// A scanner that walks nothing matches nothing and would pass an empty census.
// ---------------------------------------------------------------------------
const FLOORS = {
  tsWalked: 740,
  tsReaders: 8,
  pyWalked: 170,
  pyReaders: 6,
  sqlFiles: 140,
  sqlReaders: 5,
} as const;

// ---------------------------------------------------------------------------
// Scanners.
// ---------------------------------------------------------------------------
interface Found {
  calls: number;
  names: number;
}
interface Corpus {
  walked: string[];
  /** file -> counts, only files with calls + names > 0. */
  found: Map<string, Found>;
  /** The scanned (stripped or masked) text by file. */
  text: Map<string, string>;
  /** Files `maskSql` refused to lex (SQL only): a problem, never a skipped file. */
  maskErrors: string[];
}
interface Population {
  ts: Corpus;
  py: Corpus;
  sql: Corpus;
}

function isTsTestPath(rel: string): boolean {
  const parts = rel.split("/");
  return (
    /\.test\.[^/]+$/.test(rel) ||
    /\.spec\.[^/]+$/.test(rel) ||
    /\.d\.ts$/.test(rel) ||
    parts.some((p) => TS_SKIP_DIRS.has(p))
  );
}

function walkFiles(repoRoot: string, root: string, accept: RegExp, skipDirs: ReadonlySet<string>, isTest: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const abs = join(repoRoot, root);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) return out;
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      if (skipDirs.has(entry)) continue;
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) {
        visit(p);
        continue;
      }
      if (!accept.test(entry)) continue;
      const rel = relative(repoRoot, p).split("\\").join("/");
      if (!isTest(rel)) out.push(rel);
    }
  };
  visit(abs);
  return out.sort();
}

function countMatches(text: string, re: RegExp): number {
  return (text.match(new RegExp(re.source, re.flags)) ?? []).length;
}

function scanCode(repoRoot: string, files: string[], lang: "ts" | "py", callRe: RegExp, literalRe: RegExp): Corpus {
  const found = new Map<string, Found>();
  const text = new Map<string, string>();
  for (const rel of files) {
    const stripped = stripCommentsPreserveLines(readFileSync(resolve(repoRoot, rel), "utf8"), lang);
    text.set(rel, stripped);
    const calls = countMatches(stripped, callRe);
    const names = countMatches(stripped, literalRe) - calls;
    if (calls + names > 0) found.set(rel, { calls, names });
  }
  return { walked: files, found, text, maskErrors: [] };
}

function scanSql(repoRoot: string): Corpus {
  const found = new Map<string, Found>();
  const text = new Map<string, string>();
  const maskErrors: string[] = [];
  const dir = join(repoRoot, SQL_FUNCTIONS_DIR);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql")).sort() : [];
  const walked: string[] = [];
  for (const f of files) {
    const rel = `${SQL_FUNCTIONS_DIR}/${f}`;
    walked.push(rel);
    const masked = maskSql(readFileSync(join(repoRoot, rel), "utf8"));
    if ("error" in masked) {
      maskErrors.push(`${rel}: ${masked.error} (line ${masked.line})`);
      continue;
    }
    text.set(rel, masked.code);
    const names = countMatches(masked.code, SQL_NAME_RE);
    if (names > 0) found.set(rel, { calls: 0, names });
  }
  return { walked, found, text, maskErrors };
}

function analyze(repoRoot: string): Population {
  const ts = walkFiles(repoRoot, "src", /\.tsx?$/, new Set<string>(), isTsTestPath);
  const py = walkFiles(repoRoot, "analytics-service", /\.py$/, PY_SKIP_DIRS, () => false);
  return {
    ts: scanCode(repoRoot, ts, "ts", TS_CALL_RE, TS_LITERAL_RE),
    py: scanCode(repoRoot, py, "py", PY_CALL_RE, PY_LITERAL_RE),
    sql: scanSql(repoRoot),
  };
}

/**
 * The cutoff day, read as data from the one module that defines the constant (a source scan, not an
 * import, so the census does not borrow the value it checks). `null` when the definition is gone or
 * is no longer a plain ISO day: a problem, never a silent pass.
 */
const CUTOFF_MODULE = "src/lib/okx-cash-cutoff.ts";
function readCutoffDay(repoRoot: string): string | null {
  const abs = resolve(repoRoot, CUTOFF_MODULE);
  if (!existsSync(abs)) return null;
  const code = stripCommentsPreserveLines(readFileSync(abs, "utf8"), "ts");
  const m = code.match(new RegExp(`export\\s+const\\s+${CONSTANT}\\s*=\\s*["'](\\d{4}-\\d{2}-\\d{2})["']`));
  return m ? m[1] : null;
}

/** Drop imports and re-export lists, so a constant that is only imported or re-exported is not "used". */
function withoutImports(code: string): string {
  return code
    .replace(/\bimport\s[^;]*?\bfrom\s*["'][^"']+["'];?/g, "")
    .replace(/\bimport\s*["'][^"']+["'];?/g, "")
    .replace(/\bexport\s*(?:type\s*)?\{[^}]*\}\s*(?:from\s*["'][^"']+["'])?;?/g, "");
}

/** Every problem with how `corpus` is covered by `census`. Empty means the census is satisfied. */
function judge(label: string, corpus: Corpus, census: CensusMap, repoRoot: string = REPO_ROOT): string[] {
  const problems: string[] = [];
  const legal = LEGAL_CLASSES.join(", ");

  for (const [file, f] of [...corpus.found.entries()].sort()) {
    const entry = census[file];
    if (!entry) {
      problems.push(
        `unclassified: ${file} reads allocator_holdings (${f.calls} call(s), ${f.names} name(s)) and has no ${label} CENSUS row; classify it on purpose (legal classes: ${legal})`,
      );
      continue;
    }
    if (entry.calls !== f.calls || entry.names !== f.names) {
      problems.push(
        `count: ${file} is classified ${entry.cls} at ${entry.calls} call(s) / ${entry.names} name(s) but the walk found ${f.calls} / ${f.names}`,
      );
    }
  }

  for (const [file, entry] of Object.entries(census)) {
    if (!corpus.found.has(file)) {
      problems.push(`stale: ${label} CENSUS row ${file} (${entry.cls}) names a file the walk no longer finds reading allocator_holdings`);
    }
    if (!(LEGAL_CLASSES as readonly string[]).includes(entry.cls)) {
      problems.push(`class: ${file} has "${entry.cls}", outside the closed class set (${legal})`);
    }
    if (entry.reason.trim().length < 12) {
      problems.push(`reason: ${file} carries no reason`);
    }
    if (entry.breakdown) {
      const sum = Object.values(entry.breakdown).reduce((a, b) => a + (b ?? 0), 0);
      if (sum !== entry.calls) problems.push(`breakdown: ${file} breakdown sums to ${sum} but it has ${entry.calls} call(s)`);
      for (const k of Object.keys(entry.breakdown)) {
        if (!(LEGAL_CLASSES as readonly string[]).includes(k)) problems.push(`breakdown: ${file} names "${k}", outside the closed class set`);
      }
    }
    if (entry.cls === "series-withheld") {
      const text = corpus.text.get(file);
      if (text === undefined || !CONSTANT_RE.test(withoutImports(text))) {
        problems.push(`series-withheld: ${file} does not reference ${CONSTANT} in code (an import alone is not a use)`);
      }
      if (!entry.pinnedBy || entry.pinnedBy.length === 0) {
        problems.push(`series-withheld: ${file} names no pinnedBy behaviour test`);
      } else {
        // The behaviour tests pin the boundary with the day as a literal, on purpose: a test that
        // imported the constant would move with it and could not catch a changed cutoff. So a pinning
        // test must name the constant OR the day the constant's definition holds today.
        const cutoffDay = readCutoffDay(repoRoot);
        if (cutoffDay === null) problems.push(`series-withheld: ${file}: ${CUTOFF_MODULE} no longer defines ${CONSTANT} as a plain ISO day`);
        for (const t of entry.pinnedBy) {
          const abs = resolve(repoRoot, t);
          if (!existsSync(abs)) {
            problems.push(`series-withheld: ${file} pinnedBy ${t} does not exist`);
            continue;
          }
          const src = readFileSync(abs, "utf8");
          if (!CONSTANT_RE.test(src) && !(cutoffDay !== null && src.includes(cutoffDay))) {
            problems.push(`series-withheld: ${file} pinnedBy ${t} references neither ${CONSTANT} nor the cutoff day ${cutoffDay ?? "(undefined)"}`);
          }
        }
      }
    }
  }
  return problems;
}

function judgeSql(sql: Corpus, census: CensusMap = SQL_CENSUS, repoRoot: string = REPO_ROOT): string[] {
  return [
    ...sql.maskErrors.map((e) => `mask: ${e}; a SQL file that cannot be lexed cannot be censused`),
    ...judge("SQL", sql, census, repoRoot),
  ];
}

function classCounts(census: CensusMap): string {
  const byClass = new Map<string, number>();
  for (const e of Object.values(census)) byClass.set(e.cls, (byClass.get(e.cls) ?? 0) + 1);
  return [...byClass.entries()].sort().map(([k, v]) => `${k}=${v}`).join(" ");
}

describe("allocator_holdings reader census (Phase 268 DEBT-01)", () => {
  const pop = analyze(REPO_ROOT);

  it("every TypeScript reader of allocator_holdings is classified, with an exact count", () => {
    const problems = judge("TS", pop.ts, TS_CENSUS);
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("every Python reader of allocator_holdings is classified, with an exact count", () => {
    const problems = judge("Python", pop.py, PY_CENSUS);
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("every SQL function that names allocator_holdings is classified, and every file masks", () => {
    const problems = judgeSql(pop.sql);
    expect(problems, problems.join("\n")).toEqual([]);
    console.info(
      `holdings-history-reader-census: ts walked=${pop.ts.walked.length} readers=${pop.ts.found.size} (${classCounts(TS_CENSUS)}) | ` +
        `py walked=${pop.py.walked.length} readers=${pop.py.found.size} (${classCounts(PY_CENSUS)}) | ` +
        `sql files=${pop.sql.walked.length} readers=${pop.sql.found.size} (${classCounts(SQL_CENSUS)})`,
    );
  });

  it("anti-vacuity: each corpus is above its recorded floor", () => {
    expect(pop.ts.walked.length, "TS files walked").toBeGreaterThanOrEqual(FLOORS.tsWalked);
    expect(pop.ts.found.size, "TS readers found").toBeGreaterThanOrEqual(FLOORS.tsReaders);
    expect(Object.keys(TS_CENSUS).length, "TS readers classified").toBeGreaterThanOrEqual(FLOORS.tsReaders);
    expect(pop.py.walked.length, "Python files walked").toBeGreaterThanOrEqual(FLOORS.pyWalked);
    expect(pop.py.found.size, "Python readers found").toBeGreaterThanOrEqual(FLOORS.pyReaders);
    expect(Object.keys(PY_CENSUS).length, "Python readers classified").toBeGreaterThanOrEqual(FLOORS.pyReaders);
    expect(pop.sql.walked.length, "SQL function files walked").toBeGreaterThanOrEqual(FLOORS.sqlFiles);
    expect(pop.sql.found.size, "SQL readers found").toBeGreaterThanOrEqual(FLOORS.sqlReaders);
    expect(Object.keys(SQL_CENSUS).length, "SQL readers classified").toBeGreaterThanOrEqual(FLOORS.sqlReaders);
  });

  it("anti-vacuity: the class set the three maps use is exactly the legal set", () => {
    const used = new Set([...Object.values(TS_CENSUS), ...Object.values(PY_CENSUS), ...Object.values(SQL_CENSUS)].map((e) => e.cls));
    expect([...used].sort()).toEqual([...LEGAL_CLASSES].sort());
  });

  it("the cutoff constant is defined once, in its own module, as a plain ISO day, and the series reader re-exports it", () => {
    const defRe = new RegExp(`export\\s+const\\s+${CONSTANT}\\b`);
    expect(readCutoffDay(REPO_ROOT), `${CUTOFF_MODULE} must define ${CONSTANT} as a plain ISO day`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pop.ts.text.get(CUTOFF_MODULE), `${CUTOFF_MODULE} is walked`).toMatch(defRe);
    // The module names no allocator_holdings, so it is walked but is not a reader.
    expect(pop.ts.found.has(CUTOFF_MODULE)).toBe(false);
    const copies = [...pop.ts.text.entries()].filter(([f, t]) => f !== CUTOFF_MODULE && defRe.test(t)).map(([f]) => f);
    expect(copies, "no reader file may define its own copy of the constant").toEqual([]);
    expect(pop.ts.text.get("src/lib/portfolio-exposure.ts")).toMatch(new RegExp(`export\\s*\\{\\s*${CONSTANT}\\s*\\}`));
  });

  describe("self-test: the census can fire (planted files in a temp directory)", () => {
    function withPlanted(files: Record<string, string>, run: (dir: string) => void): void {
      const dir = mkdtempSync(join(tmpdir(), "holdings-census-selftest-"));
      try {
        for (const [rel, body] of Object.entries(files)) {
          const abs = join(dir, rel);
          mkdirSync(dirname(abs), { recursive: true });
          writeFileSync(abs, body);
        }
        run(dir);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    it("an unclassified TypeScript reader fails, naming the file, its counts and the legal classes", () => {
      withPlanted(
        { "src/lib/planted-reader.ts": 'export const q = (sb: any) => sb.from(\n  "allocator_holdings"\n).select("value_usd");\n' },
        (dir) => {
          const problems = judge("TS", analyze(dir).ts, {}, dir).join("\n");
          expect(problems).toContain("unclassified: src/lib/planted-reader.ts reads allocator_holdings (1 call(s), 0 name(s))");
          expect(problems).toContain(LEGAL_CLASSES.join(", "));
        },
      );
    });

    it("an unclassified Python reader fails, naming the file", () => {
      withPlanted(
        { "analytics-service/services/planted_reader.py": 'def read(sb):\n    return sb.table("allocator_holdings").select("value_usd").execute()\n' },
        (dir) => {
          const problems = judge("Python", analyze(dir).py, {}, dir).join("\n");
          expect(problems).toContain("unclassified: analytics-service/services/planted_reader.py reads allocator_holdings (1 call(s), 0 name(s))");
        },
      );
    });

    it("an unclassified SQL function fails, and a SQL file that cannot be lexed is a problem, never a skipped file", () => {
      withPlanted(
        {
          "supabase/schema/functions/planted_fn.sql":
            "CREATE OR REPLACE FUNCTION public.planted_fn() RETURNS numeric LANGUAGE sql AS $$ SELECT sum(value_usd) FROM allocator_holdings $$;\n",
        },
        (dir) => {
          const problems = judgeSql(analyze(dir).sql, {}, dir).join("\n");
          expect(problems).toContain("unclassified: supabase/schema/functions/planted_fn.sql reads allocator_holdings (0 call(s), 1 name(s))");
        },
      );
      withPlanted({ "supabase/schema/functions/broken.sql": "SELECT 'unterminated, allocator_holdings;\n" }, (dir) => {
        const problems = judgeSql(analyze(dir).sql, {}, dir).join("\n");
        expect(problems).toContain("mask: supabase/schema/functions/broken.sql: unterminated ' string literal");
      });
    });

    it("a series-withheld reader that does not use the constant is reported, even when it only imports or re-exports it", () => {
      const entry: Entry = { cls: "series-withheld", calls: 1, names: 0, reason: "a planted series reader", pinnedBy: ["src/lib/planted.test.ts"] };
      withPlanted(
        {
          "src/lib/planted-series.ts":
            'import { OKX_CASH_DOUBLE_COUNT_LAST_DAY } from "@/lib/okx-cash-cutoff";\nexport { OKX_CASH_DOUBLE_COUNT_LAST_DAY };\n' +
            'export const q = (sb: any) => sb.from("allocator_holdings").select("value_usd");\n',
          "src/lib/planted.test.ts": "// pins nothing\n",
        },
        (dir) => {
          const problems = judge("TS", analyze(dir).ts, { "src/lib/planted-series.ts": entry }, dir).join("\n");
          expect(problems).toContain("series-withheld: src/lib/planted-series.ts does not reference OKX_CASH_DOUBLE_COUNT_LAST_DAY in code");
          expect(problems).toContain("pinnedBy src/lib/planted.test.ts references neither OKX_CASH_DOUBLE_COUNT_LAST_DAY");
        },
      );
    });

    it("a series-withheld reader with a code use and an existing pinning test is satisfied; a missing or absent pinnedBy is reported", () => {
      withPlanted(
        {
          "src/lib/okx-cash-cutoff.ts": 'export const OKX_CASH_DOUBLE_COUNT_LAST_DAY = "2026-10-28";\n',
          "src/lib/ok-series.ts":
            'import { OKX_CASH_DOUBLE_COUNT_LAST_DAY } from "@/lib/okx-cash-cutoff";\n' +
            'export const q = (sb: any, d: string) => d <= OKX_CASH_DOUBLE_COUNT_LAST_DAY && sb.from("allocator_holdings");\n',
          "src/lib/ok.test.ts": 'it("pins", () => expect("2026-10-28").toBe("2026-10-28"));\n',
        },
        (dir) => {
          const base: Entry = { cls: "series-withheld", calls: 1, names: 0, reason: "a planted series reader" };
          const ts = analyze(dir).ts;
          expect(judge("TS", ts, { "src/lib/ok-series.ts": { ...base, pinnedBy: ["src/lib/ok.test.ts"] } }, dir)).toEqual([]);
          const missing = judge("TS", ts, { "src/lib/ok-series.ts": { ...base, pinnedBy: ["src/lib/gone.test.ts"] } }, dir).join("\n");
          expect(missing).toContain("pinnedBy src/lib/gone.test.ts does not exist");
          const none = judge("TS", ts, { "src/lib/ok-series.ts": base }, dir).join("\n");
          expect(none).toContain("names no pinnedBy behaviour test");
        },
      );
    });

    it("a stale entry, a count change, an illegal class, an empty reason and a bad breakdown each fail", () => {
      withPlanted({ "src/lib/two.ts": 'export const q = (sb: any) => [sb.from("allocator_holdings"), sb.from("allocator_holdings")];\n' }, (dir) => {
        const ts = analyze(dir).ts;
        const stale = judge("TS", ts, {
          "src/lib/two.ts": { cls: "writer", calls: 2, names: 0, reason: "a planted double reader" },
          "src/lib/gone.ts": { cls: "writer", calls: 1, names: 0, reason: "a reader that no longer exists" },
        }).join("\n");
        expect(stale).toContain("stale: TS CENSUS row src/lib/gone.ts");
        const count = judge("TS", ts, { "src/lib/two.ts": { cls: "writer", calls: 1, names: 0, reason: "classified at one call" } }).join("\n");
        expect(count).toContain("src/lib/two.ts is classified writer at 1 call(s) / 0 name(s) but the walk found 2 / 0");
        const odd = judge("TS", ts, { "src/lib/two.ts": { cls: "whatever" as unknown as Cls, calls: 2, names: 0, reason: "" } }).join("\n");
        expect(odd).toContain('class: src/lib/two.ts has "whatever"');
        expect(odd).toContain("reason: src/lib/two.ts carries no reason");
        const sum = judge("TS", ts, {
          "src/lib/two.ts": { cls: "mark-only", calls: 2, names: 0, reason: "planted mixed reader", breakdown: { "mark-only": 1 } },
        }).join("\n");
        expect(sum).toContain("breakdown: src/lib/two.ts breakdown sums to 1 but it has 2 call(s)");
      });
    });

    it("a mention only inside a comment adds no reader, and a test file is not walked, in any corpus", () => {
      withPlanted(
        {
          "src/lib/commented.ts": '// sb.from("allocator_holdings") is described here\n/* "allocator_holdings" */\nexport const x = 1;\n',
          "analytics-service/services/commented.py": '# supabase.table("allocator_holdings") is described here\ndef f():\n    return 1\n',
          "supabase/schema/functions/commented.sql": "-- reads allocator_holdings here\n/* and here: allocator_holdings */\nSELECT 'allocator_holdings' AS k;\n",
          "src/lib/thing.test.ts": 'export const x = (sb: any) => sb.from("allocator_holdings");\n',
          "src/lib/__tests__/helper.ts": 'export const y = (sb: any) => sb.from("allocator_holdings");\n',
          "analytics-service/tests/test_x.py": 'ROW = supabase.table("allocator_holdings")\n',
          "analytics-service/.venv/lib/site.py": 'ROW = supabase.table("allocator_holdings")\n',
        },
        (dir) => {
          const planted = analyze(dir);
          expect(planted.ts.walked).toEqual(["src/lib/commented.ts"]);
          expect(planted.py.walked).toEqual(["analytics-service/services/commented.py"]);
          expect(planted.sql.walked).toEqual(["supabase/schema/functions/commented.sql"]);
          expect(planted.ts.found.size + planted.py.found.size + planted.sql.found.size).toBe(0);
          expect([...judge("TS", planted.ts, {}, dir), ...judge("Python", planted.py, {}, dir), ...judgeSql(planted.sql, {}, dir)]).toEqual([]);
        },
      );
    });
  });
});
