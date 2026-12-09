# Phase 277: PAGINATE - Pattern Map

**Mapped:** 2026-12-07
**Files analyzed:** 22 (11 new, 11 modified, one representative per fix category; the other defect sites in RESEARCH "Defect list" copy the same analog)
**Analogs found:** 22 / 22 (one partial: the TS chain test double has no shared analog, only two embedded ones)
**Tracked-source gate (#3645):** every analog path below was checked with `git ls-files` at HEAD (21 of 21 tracked). No gitignored mirror path appears here.

Citations are by symbol first, line numbers second (the line numbers are bound to HEAD `bd109c0a6` and will drift; the repo's `[164.7-CITATION-DRIFT-01]` rule is to cite by symbol).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `scripts/unbounded-select-census/scan.ts` (new) | utility (AST scanner, mechanism only) | transform (source text to verdicts) | `scripts/copy-census/scan.ts` | exact (same role, same `typescript` AST engine) |
| `scripts/unbounded-select-census/policy.ts` (new) | config (BOUND set, wrappers, classes, cap, scope) | transform | `scripts/copy-census/policy.ts` | exact |
| `scripts/unbounded-select-census/ledger.txt` (new, both layers) | config (tracked ledger) | batch | `scripts/lint-migration-data-dependence-baseline.txt` + `parseBaseline` in `scripts/lint-migration-data-dependence.mjs` | role-match (TAB rows, `ENTRY_COUNT`, dated header; NOT shrink-only here) |
| `scripts/unbounded-select-census/scan.test.ts` (new) | test (red+green fixtures per arm) | transform | `scripts/copy-census/scan.test.ts` | exact |
| `src/__tests__/unbounded-select-census.test.ts` (new) | test (live tree vs ledger, judge, vacuity fence) | batch | `src/__tests__/copy-census.test.ts` | exact |
| `src/lib/read-all-pages.ts` (+ `.test.ts`) (new) | utility (uuid-capable keyset helper) | request-response, paged | `src/lib/drain-by-id.ts` (+ `drain-by-id.test.ts`) | exact for control flow, differs on key type |
| `src/test/helpers/postgrest-pages.ts` (new) | test helper (page-aware chain double with `maxRows`) | request-response | `Server`/`serve()` in `src/lib/drain-by-id.test.ts` (cap, cursor) + chain double in `src/lib/portfolio-exposure.test.ts` (`.range`) | partial (no shared TS equivalent exists today) |
| `analytics-service/tests/test_unbounded_select_census.py` (new) | test (stdlib `ast` scanner + live-tree gate) | batch | `analytics-service/tests/test_benchmark_since_census.py` (+ `tests/_scan_helpers.py`) | exact |
| `src/app/api/cron/sync-funding/route.ts` (mod) | route (cron) | batch / request-response | self (current envelope) + `drain-by-id.ts` page factory shape | exact (it is the file) |
| `src/app/api/cron/reconcile-strategies/route.ts` (mod) | route (cron) | batch | `src/app/api/cron/sync-funding/route.ts` | exact twin |
| `src/app/api/cron/cleanup-ack-tokens/route.ts` (mod) | route (cron) | CRUD (DELETE with count) | self; count option from postgrest-js `delete({ count })` | role-match |
| `src/lib/queries.ts` (`getPercentiles` and 4 sibling reads) (mod) | service (SSR read) | request-response, paged | `fetchHoldings` in `src/lib/portfolio-exposure.ts` (`.range` + total order) and the new `readAllPages` | role-match |
| `src/app/(marketing)/page.tsx` (`getSocialProofStats` aum chain) (mod) | component (server component read) | request-response, paged | same as above; keeps its own `reported(...)` error path | role-match |
| `src/lib/gdpr-export.ts` (`fetchRowsForSpec`, 4 reads) and `src/app/api/me/audit-log/export/route.ts` (mod) | service + route | file-I/O (export), paged | `HOLDINGS_ROW_CAP` + `>=` check in `src/lib/latest-holdings-per-key.ts`; `maxRows` option of `readAllPages` | role-match |
| `analytics-service/routers/cron.py` `cron_sync`, `routers/match.py` `_load_candidate_universe`, `services/position_reconstruction.py` `_fetch_fills`/`_fetch_snapshots`, `services/job_worker.py` `_load_db_fills`, etc. (mod) | service / router | request-response, paged | `_get_symbols` in `services/exchange.py` and the snapshot read in `services/analytics_runner.py` (both `paginated_select` call sites) | exact |
| `analytics-service/tests/fake_postgrest.py` (mod, extend `FakeQuery`) and the Python `max_rows` tests | test helper + tests | request-response | `fake_postgrest.py` itself; `tests/test_fake_postgrest.py`; `tests/test_match_portfolio_aum_per_key.py` (`db.max_rows = 1000` arms) | exact |
| Migrated TS suites: `sync-funding/route.test.ts`, `reconcile-strategies/route.test.ts`, `cleanup-ack-tokens/route.test.ts`, `queries.percentiles.test.ts`, `queries.percentile-columns.test.ts`, `(marketing)/page.stat-errors.test.tsx`, `gdpr-export*.test.ts`, `audit-log/export/route.test.ts` (mod) | test | request-response | the new `postgrest-pages.ts` double | n/a (consumers of the new double) |
| Local-stack proof of `delete({ count })` (optional new case) | test (live PostgREST) | CRUD | `src/__tests__/csv-finalize-concurrent-never-classified.test.ts` listed in `vitest.local-stack-files.ts` | role-match (OQ8: only if the lane can carry it with no new infrastructure) |

## Pattern Assignments

### `scripts/unbounded-select-census/scan.ts` (utility, transform)

**Analog:** `scripts/copy-census/scan.ts` (645 lines; tracked).

**Header and engine pattern** (lines 1-8, 47-49): mechanism-only file that takes a policy, imports nothing from `@/`, uses the already-installed `typescript` (`ts.createSourceFile`, no Program).
```typescript
 * This file holds AST visitors and takes a `ScanPolicy`. Every word list, scope, exception and
 * reason lives in `policy.ts`, so a surface plan never edits this file, and the scanner imports
 * nothing from the app: it lives under `scripts/`, so nothing the app bundles pulls `typescript`
 * in, and its words cannot drift with the code they judge (the `figure-gate-census` header rule).
...
import ts from "typescript";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
```

**Hit shape** (lines 53-62): `{ rule, id, file (repo-relative, forward slashes), line, kind, text }`. The new scanner's finding should carry `file`, `line`, `table`, `fn`, `ordinal`, `verdict` so the failure message can name file, line, table and the three remedies.

**Helpers to copy verbatim** (lines 129-135):
```typescript
function lineOf(sf: ts.SourceFile, n: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
}
function isFunctionLike(n: ts.Node): boolean {
  return ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);
}
```

**Entry points to mirror** (`scanSource(file, source, policy)` line 483, `listScannedFiles(repoRoot)` line 632, `scanTree(repoRoot, policy)` line 639). Keep `listScannedFiles` separate from `scanTree` so the census test can count walked files from the same walker (the vacuity fence reads it).

**Walk and test exclusion** (lines 597-630): copy `isTestPath` and `walk` (skips `node_modules`, `__tests__`, `__fixtures__`, `*.test.*`, `*.spec.*`, `.d.ts`; sorts entries; `.tsx?` only). Change the root from `src` to the same `src` (the TS census covers `src/**/*.ts(x)` only) and keep the sort for stable ordinals.

**Differences the planner must carry** (from RESEARCH "TS scanner predicate"): chain walk up `PropertyAccess` then `Call`, wrapper allowlist (`withPublishedOnly`, `withPublishedOrOwner`, never `/^with[A-Z]/`), builder-variable following within one function, `limit-over-cap` arm with a project-wide first pass for `export const NAME = <numeric literal>` (`50_000` via `Number(text.replace(/_/g, ""))`), and keys of `(file, table, enclosingFunction, ordinal)` where a non-function `VariableDeclaration` must not name the site. The copy-census scanner has no chain walker, so that part is new code.

---

### `scripts/unbounded-select-census/policy.ts` (config, transform)

**Analog:** `scripts/copy-census/policy.ts` (446 lines).

**Pattern** (header lines 1-18): policy holds every word list, scope and the closed reason set; scan.ts holds none. Exceptions are rows consuming exactly one hit each; a row matching no live hit is STALE.
```typescript
import type { CensusRule, DatePolicy, ScanPolicy, TermMatcher, WordMatcher } from "./scan";
...
const inSrc = (file: string): boolean => file.startsWith("src/");
```
**Warning:** the analog's `policy.ts` imports `@/lib/glossary` (by design for rule B). The new policy must NOT import from `@/` (no such need exists), so the scanner stays out of the app graph. Export `isValidReason` (the analog exports one, used by its test) over the closed set `UK, IN, REF, MUT, PS, UIS, WC, RET, OP` (OQ1 widening; `PS` documented as "bounded by human usage, not a schema cap", refused for any table with a time-driven writer).

**Constants to put here:** `BOUND = {limit, range, single, maybeSingle}` (`csv` is NOT locked in), `PAGE_CAP = 1000`, `WRAPPERS`, scan scope and the omission list for the header (`scripts/`, `analytics-service/scripts/` with its 11-chain count per OQ2, `e2e/`, `tests/`, `tools/`, `supabase/functions/notify-admin/index.ts` with 0 chains, and the `.rpc()` set-returning residual named as unmeasured).

---

### `scripts/unbounded-select-census/ledger.txt` (config, batch)

**Analog:** `scripts/lint-migration-data-dependence-baseline.txt`, parsed by `parseBaseline` (`scripts/lint-migration-data-dependence.mjs` lines 945-990).

**Parse pattern to copy** (TAB-separated, `#`/blank skipped, `ENTRY_COUNT` regex, malformed list with line number):
```javascript
const pinned = /ENTRY_COUNT[ =:]+([0-9]+)/.exec(raw);
if (pinned) recorded = recorded === null ? Number(pinned[1]) : recorded;
if (/^[\t ]*(#|$)/.test(raw)) continue;
const f = raw.split("\t");
if (f.length !== 4) { malformed.push({ lineNo, reason: `expected exactly 4 TAB-separated fields ...found ${f.length}` }); continue; }
```
Count check (lines 1047-1060): refuse when no `ENTRY_COUNT` is recorded, and when `recorded !== entries.length`.

**Row shape here** (RESEARCH "The ledger"): `layer<TAB>file<TAB>table<TAB>function<TAB>ordinal<TAB>class<TAB># note` (7 fields). Both layers in one file, read by the TS test (via `readFileSync`) and by the Python test (via `tests._scan_helpers._repo_root()`).

**Deliberate divergence (state it in the header, do not blend):** the analog says "THIS FILE MUST ONLY SHRINK" and its GREW arm is a hard failure. CONTEXT locks the opposite for this ledger: not shrink-only, a new row carries a reviewed reason in its PR diff, never use it to excuse a growth-table read. `ENTRY_COUNT` is recorded and asserted equal to the row count (a silent bulk deletion is still RED) but is not a ratchet.

---

### `scripts/unbounded-select-census/scan.test.ts` (test, transform)

**Analog:** `scripts/copy-census/scan.test.ts` (822 lines).

**Pragma and imports** (lines 1, 13-16):
```typescript
// @vitest-environment node
import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
```
The `// @vitest-environment node` pragma means no `vitest.config.ts`, `vitest.node-env.ts` or `ci.yml` edit is needed; `scripts/**/*.test.{ts,tsx}` is already an INCLUDE glob.

**Planted-tree helper to copy** (lines 33-47, `withPlanted`): writes `Record<rel, body>` into `mkdtempSync(join(tmpdir(), "...-selftest-"))`, runs, always `rmSync` in `finally`.

**Structure:** every arm planted both ways, a RED fixture that must be found and a GREEN look-alike that must stay quiet, once via `scanSource` and once via `scanTree`. Arms to cover (RESEARCH A1-A8 plus Python mirrors): unaccounted site, stale row, unknown class, each BOUND method accepted, wrapper arm, `limit-over-cap` (including `NAME + 1` resolution), vacuity fence, malformed row. Nothing in this file asserts a live-tree count (the analog says so in its header).

---

### `src/__tests__/unbounded-select-census.test.ts` (test, batch)

**Analog:** `src/__tests__/copy-census.test.ts` (350 lines).

**Header pattern** (lines 1-36): THE PROPERTY, WHAT KEEPS THE LIST HONEST, ORACLE INDEPENDENCE, ANTI-VACUITY paragraphs. Copy the discipline, rewrite the content.

**Imports and root** (lines 37-44):
```typescript
// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import { listScannedFiles, scanSource, scanTree, type CensusHit, type CensusRule } from "../../scripts/copy-census/scan";
...
const REPO_ROOT = process.cwd();
```

**Judge pattern** (lines 57-69): a pure function over (hits, exceptions) returning problem sentences that name file and rule. A ledger row consumes exactly one hit (a multiset); leftover hits are `unregistered`, rows matching nothing are `stale`.
```typescript
function judge(hits, exceptions): string[] {
  const problems: string[] = [];
  const left = [...hits];
  for (const row of exceptions) {
    const i = left.findIndex(/* same rule, file, text */);
    if (i < 0) problems.push(`stale: exception rule ${row.rule} ${row.file} "${row.literal}" matches no live hit`);
    else left.splice(i, 1);
  }
  for (const h of left) problems.push(`unregistered: ${h.file}:${h.line} ...`);
  return problems;
}
```
Here the unregistered message must also carry table and the three remedies (COUNT with `head: true`, `.range()`/keyset pagination, explicit `.limit(N)` that detects its cap), and the key is `(file, table, function, ordinal)`, not text.

**Live-tree load** (lines 96-111): one `beforeAll` walk with a 120 s timeout, then `expect(judge(...)).toEqual([])`, plus a `console.info` of walked count and ledger size. Add the vacuity floor assertions (files scanned and chains found above a floor; the analog also pins named anchor files in the walked population).

---

### `src/lib/read-all-pages.ts` (+ `read-all-pages.test.ts`) (utility, request-response paged)

**Analog:** `src/lib/drain-by-id.ts` (152 lines) and `src/lib/drain-by-id.test.ts` (219 lines).

**What to copy exactly** (control flow, lines 95-152): error-as-value result, `page >= maxPages` returns an error, `error` returns `page N failed: <message>`, `data == null` returns an error (never the end), stop on an EMPTY page, strictly increasing keys across pages.
```typescript
export const DRAIN_PAGE_SIZE = 1000;
export const DRAIN_MAX_PAGES = 100;
export type DrainResult<Row> =
  | { data: Row[]; error: null }
  | { data: null; error: { message: string; cause?: unknown } };
...
    if (data.length === 0) break;
    for (const row of data) {
      ...
      if (afterId !== null && !(id > afterId)) {
        return fail(`page ${page + 1} returned id ${id}, not strictly after ${afterId}`);
      }
```
Message extraction (lines 119-126): `typeof error === "object" && "message" in error && typeof message === "string" ? message : String(error)`.

**What must differ** (RESEARCH Pattern 1):
- key type `string | number` (`keyOf: (row) => KeyValue`), not `Row extends { id: number }`. `drainById` rejects a non-integer id at lines 135-137; `strategies.id`, `api_keys.id`, `trades.id` are uuid. Strict-increase check uses `>` on both types; on a string key it is JS order (A4: assert it, fail loud if the server disagrees).
- drop the natural-key collapse (`byKey` Map, final sort): that exists for the csv delete-then-reinsert pattern and is wrong for a PK read. Return rows in read order.
- add optional `maxRows` for the GDPR/audit exports and return `truncated: boolean` in the success arm (`{ data, error: null, truncated }`).
- page factory contract unchanged: `fetchPage(after, pageSize)` builds filters, then `.gt(key, after)` when non-null, then `.order(key)` and `.limit(pageSize)`. The helper never creates a client.

**Test pattern to copy** (`drain-by-id.test.ts` lines 1-60): a local `Server` with `cap`, `pages`, `ignoreCursor`, `errorOnPage`, `nullOnPage`, `afterPage`, and `serve(server)` returning a page factory that honours the cap on EVERY page. Required cases (all already present in the analog, port them): reads past the 1000 cap, does not stop on a short page when cap < pageSize (line ~84 test), error mid-drain returns `data: null`, null-data page is an error, ignored cursor is an error, `maxPages` ceiling is an error. Add: uuid keys, and `maxRows` reports `truncated`.

---

### `src/test/helpers/postgrest-pages.ts` (test helper, request-response)

**Analog:** no shared TS equivalent exists today (RESEARCH confirms). Two embedded doubles to generalise:
1. `Server`/`serve()` in `src/lib/drain-by-id.test.ts` (lines 18-52): the cap applied with `Math.min(pageSize, server.cap)` on every page and the cursor filter.
```typescript
.filter((r) => server.ignoreCursor || afterId === null || r.id > afterId)
.sort((a, b) => a.id - b.id)
.slice(0, Math.min(pageSize, server.cap))
```
2. the Python `FakeQuery.execute` ordering of operations (`analytics-service/tests/fake_postgrest.py` lines 104-124): filter, then stable multi-key sort, then `range` slice, then ceiling `min(limit, max_rows)`. Port that order exactly so the TS double and the Python fake cannot disagree.
```python
ceilings = [n for n in (self._limit, self._db.max_rows) if n is not None]
if ceilings:
    data = data[: min(ceilings)]
```
**Required surface:** a thenable chain that honours `.select`, `.eq`, `.in`, `.gt`, `.order` (several calls, first key most significant), `.range` (inclusive end), `.limit`, `.not`, `.is`, a configurable `maxRows`, a per-call log (so `queries.percentile-columns.test.ts` can assert the select string PER PAGE, not once), and `delete({count})` returning `{ count, error }` for the cleanup route. A double that returns the seeded rows on every call cannot go RED on truncation and, with an empty-page stop, would loop to the ceiling: the double MUST apply the cap live (PROOF-01).

---

### `analytics-service/tests/test_unbounded_select_census.py` (test, batch)

**Analog:** `analytics-service/tests/test_benchmark_since_census.py` (275 lines) with `tests/_scan_helpers.py`.

**Header pattern** (lines 1-58): WHAT THIS PINS, THE SCANNER'S PREDICATE STATED IN FULL, THE EXPECTATIONS ARE HAND-TYPED, WHAT THIS CENSUS CANNOT SEE. Copy the four-part shape; the Python gate header must also say the short-page stop in `paginated_select` is accepted only while hosted `max_rows` equals the default `page_size` of 1000 (OQ4), and name `analytics-service/scripts/` and its chain count as omitted (OQ2).

**Imports** (lines 60-67):
```python
from __future__ import annotations
import ast
from collections import Counter
from pathlib import Path
from typing import NamedTuple
from tests._scan_helpers import _py_scan_files
```
Use `_repo_root` from the same module for the ledger path. Do NOT use `_py_scan_files()` for the file list: it omits `models/`, `sentry_init.py`, `main_worker_healthz.py` and includes `scripts/`. Write the gate's own `rglob("*.py")` walk over `analytics-service/` minus `tests/`, `scripts/`, `.venv`, `venv`, `__pycache__`, `node_modules` (RESEARCH "Python scanner predicate").

**Enclosing-function resolver to copy** (lines 113-135): build parent links once per module, resolve to the nearest `FunctionDef`/`AsyncFunctionDef` name or `<module>`; keyed on name, never `lineno`.
```python
def _enclosing_function_resolver(tree: ast.AST) -> dict[ast.AST, str]:
    parent: dict[ast.AST, ast.AST] = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parent[child] = node
    ...
```
**Required difference:** `ast.walk` order is not source order; sort chains by `(lineno, col_offset)` before assigning ordinals (RESEARCH note 6). Step over `.not_` (a property access, not a call).

**Assertion discipline** (lines 150-189): compare with `==` over `Counter` (multiplicity preserved), message names what is unexpected and what is missing and tells the author the remedy. Keep `test_the_expectations_are_multiplicity_preserving` and `test_the_scan_saw_the_tree` (vacuity floor) as separate tests.

**Needle class pattern** (lines 192-275): one `scan_source(module_name, source)` implementation exercised both by the disk walk and by synthetic needles (`test_a_call_without_since_is_flagged` style), so no needle tests a second copy of the logic. Needles to write: unbounded chain flagged, each BOUND method accepted, `paginated_select(arg0)` accepted, `.not_` stepped over, builder variable followed, `head=True` accepted, comments/strings invisible, `limit-over-cap`.

**Divergence:** the analog's expectations are hand-typed literals and may only GROW. Here the ledger file (not a literal in the test) is the expectation, per CONTEXT, so the oracle independence comes from reading the shared ledger and the scanner being a separate module; still assert `ENTRY_COUNT` equals the row count.

---

### `src/app/api/cron/sync-funding/route.ts` and `reconcile-strategies/route.ts` (route, batch)

**Analog:** the file itself (`sync-funding/route.ts`) for the envelope; `src/lib/drain-by-id.ts` for the page-factory discipline; `reconcile-strategies` is its twin.

**Current unbounded read** (lines 56-74, to replace):
```typescript
const { data: strategies, error: fetchError } = await admin
  .from("strategies")
  .select("id, api_keys!inner(exchange, is_active)")
  .eq("api_keys.is_active", true)
  .in("api_keys.exchange", Array.from(PERP_EXCHANGES));
if (fetchError) {
  console.error("[cron/sync-funding] strategy fetch failed:", fetchError);
  return NextResponse.json({ error: "strategy_fetch_failed" }, { status: 500 });
}
const rows = strategies ?? [];
if (rows.length === 0) { return NextResponse.json({ enqueued: 0, failed: 0, total_candidates: 0 }); }
```
**Target shape** (RESEARCH Pattern 2): replace with `readAllPages({ label, keyOf: r => r.id, fetchPage })`; the select string stays byte-stable inside the page factory (pinned by `src/lib/sec-005-api-keys-projection.test.ts`: `api_keys!inner(exchange, is_active)` and `api_keys!inner(exchange, is_active, last_sync_at)`); a failed page returns the SAME `strategy_fetch_failed` 500, never a prefix; `const rows = read.data` once and keep every downstream expression on `rows` (`total_candidates: rows.length` is then the drained total, Pitfall 5).

**Do not touch:** `SyncFundingResponse`, the `rows.length === 0` branch (M-0913/M-0915), the H-1091 null-data arm, the `Promise.allSettled` fan-out, the `errors.slice(0, 5)`/`errors_total` envelope (L-0050), the G14-005 `allFailed` 500. The `allSettled` fan-out is unbounded concurrency once rows exceed 1000: flag in the plan, out of scope.

**reconcile-strategies difference:** its read adds `.gt("api_keys.last_sync_at", cutoff)`. Its error path currently returns `{ error: fetchError.message }` (raw PostgREST text): change to a stable code per OQ5/M-0916; its test asserts status 500 only, so it is safe.

---

### `src/app/api/cron/cleanup-ack-tokens/route.ts` (route, CRUD)

**Analog:** the file itself (55 lines).

**Current** (lines 40-51):
```typescript
const { data, error } = await admin
  .from("used_ack_tokens")
  .delete()
  .lt("used_at", cutoff)
  .select("token_hash");
if (error) {
  console.error("[cron/cleanup-ack-tokens] delete failed:", error);
  return NextResponse.json({ error: error.message }, { status: 500 });
}
return NextResponse.json({ deleted: data?.length ?? 0 });
```
**Target** (RESEARCH Pattern 3): `.delete({ count: "exact" }).lt("used_at", cutoff)` with no `.select()`; report `count`; if `count === null` return a stable-code 500 (never `count ?? 0`, the silent-zero shape the phase removes); the error branch returns a stable code (OQ5) while the raw error stays in `console.error`. Copy the M-0916 comment idiom from `sync-funding/route.ts` lines 66-68 ("keep the raw PostgREST message ... in the log only").

**Test impact:** `route.test.ts` chain ends at `.select(cols)`; arm 4 asserts the count from `.select('token_hash')` and arm 5 pins the raw `error.message`. Both change. The optional live proof belongs on the local-stack lane (`LOCAL_STACK_LANE_FILES` in `vitest.local-stack-files.ts`; a file added there must be wired by a `ci.yml` job, pinned by `src/__tests__/local-stack-lane-wiring.test.ts`), only if no new infrastructure is needed (OQ8).

---

### `src/lib/queries.ts` (`getPercentiles` + 4 siblings) and `src/app/(marketing)/page.tsx` (`getSocialProofStats`) (service / component, paged read)

**Analog:** `fetchHoldings` in `src/lib/portfolio-exposure.ts` (lines 305-339) for the `.range()` page loop with a total order; the new `readAllPages` for the keyset form.
```typescript
.order("asof", { ascending: true })
.order("id", { ascending: true })
.range(from, from + HOLDINGS_PAGE_SIZE - 1);
if (error) throw error;
...
if (page.length < HOLDINGS_PAGE_SIZE) break;   // short-page stop: NOT the discipline for the new helper
```
Use the helper (empty-page stop, keyset on `id`) for catalogue reads, because strategies are inserted and archived continuously and offset pages skip/repeat under concurrent writes (Pitfall 2).

**`getPercentiles` today** (`src/lib/queries.ts` lines 400-409): two branches ending in `withPublishedOnly(...)`, awaited once. Keep the function name, `categorySlug?: string`, and the `withPublishedOnly(` call inside the function body (pinned by `src/__tests__/phase-149-my-strategies-parity.test.ts`), keep `.from("strategies")` then `.select(` in the same function body (pinned by `anon-strategies-projection.test.ts`), and pass the SAME `percentileSelect(...)` string on every page (byte pin in `queries.percentile-columns.test.ts`). The page factory closes over `query` and appends `.gt("id", after)`/`.order("id")`/`.limit(n)` AFTER `withPublishedOnly`. Do not add or rewrite `computed_at` tokens in `queries.ts` (`computed-at-reader-census.test.ts` pins per-file counts). Keep the error path: `console.error("[queries.getPercentiles] supabase error:", ...)` + `captureToSentry(error, { tags: { op: "getPercentiles" }, level: "error" })` + `return null`; map a helper error to that same path.

**Marketing `aum` chain today** (`page.tsx` line 86): `withPublishedOnly(supabase.from("strategies").select("aum")).not("aum", "is", null)`, summed at line 120 `aumRes.data?.reduce(...)`. Keep a literal `select("aum")` after `from("strategies")` (pinned by `anon-strategies-projection.test.ts`), keep the `reported("aum", aumRes.error)` path and the `aum: null` dash on error (a stable-code regression, never a coerced 0). The anon `ORDER BY id` grant is `[ASSUMED]`: run the page read as anon on the lane or document the dash fallback.

---

### `src/lib/gdpr-export.ts` `fetchRowsForSpec` and `src/app/api/me/audit-log/export/route.ts` (service/route, limit-over-cap)

**Analog:** `src/lib/latest-holdings-per-key.ts` `HOLDINGS_ROW_CAP` + reach check (lines 396-415) for "explicit limit that detects the cap"; `readAllPages({ maxRows })` for the paged fix.
```typescript
.limit(HOLDINGS_ROW_CAP);
if (keysRes.error) return { data: null, error: keysRes.error, ... };
const keys = (keysRes.data ?? []) as KeyIdentityRow[];
if (keys.length >= HOLDINGS_ROW_CAP) {
  return { data: null, error: { message: "api_keys id read reached the row cap" }, ... };
}
```
**GDPR specifics** (`gdpr-export.ts` lines 958-1000, 1031, 1070, 1238): four reads use `.limit(EXPORT_PER_TABLE_ROW_CAP)` (50,000), `+ 1` twice, and `.limit(EXPORT_PARENT_ID_CAP)` (2000). Replace each with a paged read capped at `CAP + 1` rows so the existing `source_truncated: arr.length >= EXPORT_PER_TABLE_ROW_CAP` / `parent_id_truncated` semantics become TRUE. Keep the per-read error shape (`direct select failed for ${spec.table}: ${error.message}` + `console.error("[gdpr-export] ...")` + the `FetchRowsResult` fields). `getOrderColumn(spec)` is the order key: if it is not unique add `id` as a tiebreak (offset paging over a point-in-time export is acceptable only with a total order). Own plan; most legally sensitive defect.

**Audit export** (`audit-log/export/route.ts` lines 92-98): `.order("created_at", { ascending: false }).limit(10000)` under a comment calling 10000 a "hard row ceiling" (BLOCK-1). Page with `.range()` to the 10000 ceiling, order `created_at desc` then `id`, and signal truncation explicitly (header or a stable-code 500, the GDPR precedent). Keep `NO_STORE_HEADERS` and the existing 500 `{ error: "Failed to read audit log" }` path.

---

### Python fix sites: `routers/cron.py` `cron_sync`, `routers/match.py` `_load_candidate_universe`, `services/position_reconstruction.py`, `services/job_worker.py` (service/router, paged read)

**Analog:** `_get_symbols` in `analytics-service/services/exchange.py` (lines ~2963-2992), and the snapshot read in `services/analytics_runner.py` (lines ~535-555).

**Imports** (exchange.py line 2963, function-local; analytics_runner.py imports at module top, line 43 area): `from services.db import db_execute, paginated_select` (and `PaginatedSelectTruncated` where the caller maps the failure).

**Core call-site pattern** (exchange.py):
```python
trade_rows = paginated_select(
    supabase.table("trades")
    .select("symbol")
    .eq("strategy_id", strategy_id)
    .eq("is_fill", True),
    order_by=(("id", False),),
    truncation_hint=f"trades.symbol strategy_id={strategy_id}",
)
```
and a composite total order (analytics_runner.py): `order_by=(("snapshot_date", False), ("symbol", False), ("side", False))` matching a unique index so cross-page ties cannot skip or duplicate rows. Wrapped in the existing `db_execute(lambda: paginated_select(...))` when the caller is async.

**Signature** (`services/db.py` line 477): `paginated_select(builder, order_by: tuple[tuple[str, bool], ...], page_size=1000, hard_cap_pages=1000, truncation_hint=None) -> list[dict[str, Any]]`. `order_by` is REQUIRED and a bare `str` raises `TypeError`. It orders by calling `.order(column, desc=desc)` then pages with `.range(start, end).execute()`; it stops on a short page (accepted per OQ4) and raises `PaginatedSelectTruncated` at the page ceiling after a boundary peek. Leave it unchanged.

**Per-site orders:** `cron_sync` api_keys read (routers/cron.py lines 2305-2311 currently ends `.is_("disconnected_at", "null").execute()`): `order_by=(("id", False),)`. `_fetch_fills`: `(("timestamp", False), ("id", False))`, never ascending-only (Pitfall 4, ascending keeps the OLDEST rows). `_fetch_snapshots`: `(("snapshot_date", False),)` plus an `id` tiebreak if the pair is not unique. `_load_db_fills` (`.limit(50_000)`): `hard_cap_pages=50` so `PaginatedSelectTruncated` replaces the silent cut.

**Error handling:** `cron_sync` already wraps the read in `except Exception` raising `HTTPException(500, "cron_sync: api_keys SELECT failed: <ExcName>")` (lines 2314-2321); keep it. Where a caller maps truncation to a domain error, copy `routers/match.py` lines ~1021-1038:
```python
try:
    history_rows = paginated_select(..., page_size=_HOLDINGS_ROW_CAP,
        hard_cap_pages=_HOLDINGS_HISTORY_MAX_PAGES, truncation_hint="holdings history")
except PaginatedSelectTruncated as err:
    raise HoldingsReadTruncated(f"... ceiling for allocator {allocator_id}") from err
```
**Strict mypy applies** to `services/ routers/ models/` (not `tests/`): re-assert types with `cast(...)` the way `paginated_select` does, no new `# type: ignore`.

---

### `analytics-service/tests/fake_postgrest.py` + Python `max_rows` tests (test helper, request-response)

**Analog:** `tests/fake_postgrest.py` (136 lines) itself, `tests/test_fake_postgrest.py`, and `tests/test_match_portfolio_aum_per_key.py` (lines 278-346).

**FakeDb surface today:** `select`, `eq`, `in_`, `gte`, `order(col, desc=)`, `limit`, `range` (inclusive end), `maybe_single`, `execute`; `FakeDb.max_rows: int | None`; `errors[table]`; `read_log` of `FakeRead(table, eq, gte, range)`. NOT implemented: `is_`, `gt`, `lt`, `lte`, `neq`, `not_`, `like`. `cron_sync`'s key read uses `.is_("disconnected_at", "null")`, so `FakeDb` must be extended with the missing methods (same list-of-tuples pattern as `_eq`/`_gte`, applied in `execute`'s filter comprehension) before it can serve `cron_sync`; `_load_candidate_universe` (`.eq`) and `_load_db_fills` (`.gte`) already fit.

**Extension pattern** (lines 76-78 and 104-110):
```python
def gte(self, col: str, val: Any) -> "FakeQuery":
    self._gte.append((col, val))
    return self
...
and all(r.get(c) is not None and r.get(c) >= v for c, v in self._gte)
```

**The max_rows test shape to copy** (`test_match_portfolio_aum_per_key.py` lines 278-309): seed more rows than the cap, `db.max_rows = 1000`, run the production path, assert the newest/last row survived. And the fail-loud arm (lines 312-331): exactly past the cap raises the named error (`pytest.raises(match_mod.HoldingsReadTruncated)`). Each fixed Python site needs both: PROOF-01 RED on the pre-fix file means the `FakeDb(max_rows=1000)` test fails before the fix.
```python
db = FakeDb({"t": _rows(2500)})
got = paginated_select(db.table("t").select("*"), order_by=ORDER)   # test_fake_postgrest.py
assert len(got) == 2500
```
**Legacy MagicMock suites that must change** (RESEARCH "Test doubles"): `tests/test_position_reconstruction.py` (`_make_mock_supabase` hand-wires `order().execute().data`; `paginated_select` appends `.range()` and an unwired `MagicMock.range()` makes `len(chunk)` raise), `tests/test_cron_router.py`, `tests/test_job_worker_reconcile_audit.py`, `tests/test_match_load_candidate_universe_warning.py`. Either wire `order().range().execute()` per page or migrate to `FakeDb`. Never `importlib.reload` in tests; run pytest only from `analytics-service/`.

---

## Shared Patterns

### Error-as-value for paged reads (TS)
**Source:** `src/lib/drain-by-id.ts` (`DrainResult`, `fail(...)`).
**Apply to:** `read-all-pages.ts` and every caller. A page failing mid-drain returns `{ data: null, error }`, never the pages read so far; the caller maps it to its EXISTING stable envelope. Nothing in the helper logs; the caller logs the raw error (`console.error`) and returns a stable code.

### Stable error codes on cron routes (M-0916)
**Source:** `src/app/api/cron/sync-funding/route.ts` lines 65-74 and 120-126.
**Apply to:** `sync-funding`, `reconcile-strategies`, `cleanup-ack-tokens` (OQ5).
```typescript
console.error("[cron/sync-funding] strategy fetch failed:", fetchError);
return NextResponse.json({ error: "strategy_fetch_failed" }, { status: 500 });
```
Raw PostgREST text goes to the log only. `reconcile-strategies` and `cleanup-ack-tokens` currently return `error.message` and must switch.

### Cron auth guard
**Source:** `sync-funding/route.ts` lines 48-52 (`Bearer ${CRON_SECRET}` via `safeCompare`, 401 `{ error: "Unauthorized" }`), `export const dynamic = "force-dynamic"`, `export const GET = handle; export const POST = handle;`.
**Apply to:** unchanged on all three routes; do not move or alter it. Read `node_modules/next/dist/docs/` before editing a route or page (AGENTS.md).

### "Explicit limit that detects its cap"
**Source:** `src/lib/latest-holdings-per-key.ts` (`HOLDINGS_ROW_CAP = 1000` + `>=` check) and `routers/match.py` (`_HOLDINGS_ROW_CAP`, `HoldingsReadTruncated`).
**Apply to:** any fix that chooses a bounded top-N rather than pagination. A `.limit(N)` with N at or above 1000 without a reach check is the defect, not the fix (Anti-Pattern: "Cutting `.limit()` to 1000 and calling it fixed").

### Total order, keyset for catalogues, offset only for point-in-time exports
**Source:** `drain-by-id.ts` module comment (why `id` and not natural key; why not `.range()`), `portfolio-exposure.ts` `fetchHoldings` (total order `asof` + `id`).
**Apply to:** TS sweeps and catalogue reads use keyset on `id`, stop on an EMPTY page; GDPR and audit exports may use `.range()` only with order column plus `id` tiebreak. Python uses `paginated_select` (offset, composite `order_by`, short-page stop accepted per OQ4).

### Gate arms must be able to fail (PROOF-01)
**Source:** `scripts/copy-census/scan.test.ts` (RED + GREEN planted fixtures, `withPlanted`), `analytics-service/tests/test_benchmark_since_census.py` (`TestScannerNeedles`, vacuity fence).
**Apply to:** both scanners and every fix. Procedure for the SUMMARY: `cp` the real file to a backup, apply the neuter edit (or `git show HEAD:<path>` into the file for a fix; never `git checkout`/`restore`/`stash`), run the command, record the RED line, `cp` back, `cmp`, run again for GREEN. Always `grep -a`.

### Source-reading pins over files being edited
**Source:** RESEARCH "Source-reading pins" table. Run before and after each fix: `sec-005-api-keys-projection.test.ts`, `anon-strategies-projection.test.ts`, `phase-149-my-strategies-parity.test.ts`, `api-key-id-owner-read-pin.test.ts`, `queries.percentile-columns.test.ts`, `computed-at-reader-census.test.ts`, `public-truth-census.test.tsx`, `no-store-coverage.test.ts`, and the lint rule `no-raw-published-predicate` (page factories keep calling `withPublishedOnly(...)`, never an inlined `.eq("status","published")`).

### Ship hygiene
CHANGELOG entry before the push in the `chore(release)` commit (repo section vocabulary), VERSION and package.json byte-equal, delete the closed TODOS.md entry ("CLASS — unbounded `.select()` on unbounded-growth tables (7 remaining sites)", `grep -n 'CLASS — unbounded' TODOS.md`) in the same PR and name it in the CHANGELOG, the ship branch changes nothing under `.planning/`, never write the CI-skip tokens in any message.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| Chain-walk and builder-variable-following visitors inside `scan.ts` / the Python scanner | utility | transform | `copy-census/scan.ts` reads JSX text/strings, not method chains; `test_benchmark_since_census.py` matches one callee name, not a chain rooted at `.table()/.from()`. The predicate is specified verbatim in RESEARCH "Code Examples"; no existing code to copy. |
| `src/test/helpers/postgrest-pages.ts` chain double | test helper | request-response | No shared TS PostgREST double exists. Compose from the two embedded doubles named above and the Python `FakeQuery.execute` order of operations. |

## Metadata

**Analog search scope:** `scripts/` (census and lint precedents), `src/lib` (drain, holdings, exposure, queries, gdpr), `src/app/api/cron`, `src/app/api/me`, `src/app/(marketing)`, `src/__tests__`, `src/test/helpers`, `analytics-service/{services,routers,tests}`, `vitest.*.ts`.
**Files read:** 20 (CONTEXT, RESEARCH through the Test doubles section, plus the analogs above); the RESEARCH appendix (itemised census rows, lines 691-882) and Validation Architecture/Security sections were not re-read here because the planner consumes RESEARCH directly for them.
**Pattern extraction date:** 2026-12-07
