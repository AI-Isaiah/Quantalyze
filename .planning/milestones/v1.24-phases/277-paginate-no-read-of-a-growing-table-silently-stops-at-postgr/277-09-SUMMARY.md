---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 09
subsystem: api
tags: [debt-04, postgrest-max-rows, keyset-pagination, percentiles, discovery, vitest]
requires:
  - phase: 277-03
    provides: readAllPages (keyset reader) and createPostgrestPages (cap-honouring double)
  - phase: 277-04
    provides: live src/ unbounded-select census gate and pending/277-09.txt
provides:
  - "getPercentiles (both branches) and getOwnRowPercentiles rank every published strategy past the 1000-row cap, read through readAllPages keyed on id"
  - "percentile pair keeps its failure contract: a failed page logs, reports to Sentry (op tag unchanged, PostgREST code carried) and returns null"
affects: [277-13, 277-15, DEBT-04]
tech-stack:
  added: []
  patterns:
    - "fresh two-branch withPublishedOnly(...select(percentileSelect(...))) chain per page, then gt(id) / order(id) / limit"
    - "module-private percentileReadError maps a helper error (message names the page, cause carries the PostgREST code) onto the existing log and Sentry call"
key-files:
  created: []
  modified:
    - src/lib/queries.ts
    - src/lib/queries.percentiles.test.ts
    - src/lib/queries.percentile-columns.test.ts
    - src/lib/queries.figure-record-report.test.ts
    - src/lib/queries.options-withhold.test.ts
    - src/lib/queries.native-unit-ranking.test.ts
    - src/components/strategy/StrategyTable.stale-analytics.test.tsx
    - src/__tests__/figure-parity-pages.test.tsx
  deleted:
    - scripts/unbounded-select-census/pending/277-09.txt
key-decisions:
  - "Test seeds default to status 'published' inside the lazy rows provider, because the double APPLIES plain-column filters and withPublishedOnly filters on status; a test that wants a draft says so and the double then excludes it (pinned by a draft-past-the-cap test)."
  - "Sentry now receives an Error built from the helper message (it names the page) with the PostgREST code copied from the cause, instead of the raw PostgREST error object."
requirements-completed: [DEBT-04]
status: complete
estimate:
  tokens: 65000
  tasks: 2
actuals:
  tokens: 9500   # chars/4 over the realized diff (38109 chars, 9 files)
  tasks: 2
  commits: 2     # MEASURED over the code commits; the commit carrying this SUMMARY follows
plan_head_before: 8b50c0ed4d0703f5538a6712015d0c68fac9f7ce
plan_head_after: 50e21319d0a3e6b8c95e7bd90f5f2ce880f1e877
completed: 2026-12-07
---

# Phase 277 Plan 09: percentile pair past the PostgREST cap Summary

**Discovery and owner percentile ranks are computed over every published strategy: three keyset-paged reads replace three single awaits that silently ranked only the first 1000 rows.**

BASE (plan_head_before) = `8b50c0ed4d0703f5538a6712015d0c68fac9f7ce`; every PROOF-01 restore below was compared against it and against a `cp` byte backup.

## What was built

- `getPercentiles` (category branch and plain branch) and `getOwnRowPercentiles` read through `readAllPages<PercentileSourceRow>`, keyed on `id`, labels `queries.getPercentiles` and `queries.getOwnRowPercentiles`. Each page rebuilds the same chain from `supabase.from("strategies")` (postgrest-js builders mutate in place), with `.select(percentileSelect(...))` and `withPublishedOnly(...)` exactly as before, then `.gt("id", after)` when set, `.order("id", { ascending: true })`, `.limit(pageSize)`. Everything after the read is untouched.
- A helper error takes the existing path: `console.error("[queries.<fn>] supabase error:", message)`, `captureToSentry(error, { tags: { op: "<fn>" }, level: "error" })`, `return null`. `percentileReadError` (private) builds the Error from the helper message (it names the page) and copies `code` from the cause when it is a PostgREST error. A page failure is never ranked as a partial population.
- Six listed test files (plus one outside the list, see Deviations) moved to `createPostgrestPages`; no assertion changed intent.
- New behaviours, in `queries.percentiles.test.ts` and `queries.percentile-columns.test.ts`: 2500-row ranks for `getPercentiles()`, `getPercentiles(slug)` and `getOwnRowPercentiles` (hand-computed oracles), a draft past the cap neither ranks nor counts, the byte-pinned select string, the published predicate and the id order on EVERY page, a first-page error and a page-3-of-3 error for each of the three reads returning null with the log line and the Sentry report.
- `pending/277-09.txt` deleted; `ledger-ts.txt` and `pending/277-15.txt` unchanged against BASE (`git diff --quiet BASE HEAD -- <both>` exit 0).

Hand oracles (never read back from the code under test): 2500 rows with every KPI equal to the row index, so the 1500th value ranks 1500/2500 x 100 = 60 and the last id 100; an owner row with sharpe 1500.5 against that population scores 1502/2501 x 100 = 60.06, rounded 60, where the first 1000 rows alone would give 1001/1001 x 100 = 100.

## Verification (exact lines)

- Task 1 verify command (ten files): `Test Files  10 passed (10)` / `Tests  181 passed (181)`. Before this, the same run with the census gate still holding the old three rows reported `STALE pending row src/lib/queries.ts strategies getOwnRowPercentiles#1 UNBOUNDED (line 4)`, `... getPercentiles#1 ... (line 2)`, `... getPercentiles#2 ... (line 3)`: the gate sees the three sites fixed.
- `grep -c "readAllPages" src/lib/queries.ts` = 3 (the import and two calls; one call per function, the category branch sits inside the `getPercentiles` factory).
- `npx tsc --noEmit`: exit 0 (re-run after the last commit's change). `npx eslint` on `src/lib/queries.ts`, the six test files and `src/__tests__/figure-parity-pages.test.tsx`: exit 0.
- Census gate after deleting the pending file: `npx vitest run src/__tests__/unbounded-select-census.test.ts` -> `Test Files  1 passed (1)` / `Tests  2 passed (2)`.
- Full `npx vitest run` (run once on the tree before the last test fix): `Test Files  5 failed | 1315 passed | 20 skipped (1340)` / `Tests  8 failed | 28905 passed | 313 skipped (29226)`. Of the 8: 3 were this plan's (figure-parity-pages, fixed in the last commit, `Tests  67 passed (67)` afterwards); 5 are not (below). The full suite was not re-run after that one-file fix.

### Failures that are not this plan's (reported, not fixed)

- `src/__tests__/contracts/ci-apt-bounded.contract.test.ts` R4: `scripts/ci-apt.sh --self-test exits 0` (macOS bash). Same failure 277-03 reported.
- `src/__tests__/contracts/analytics-deploy-tree-compare.contract.test.ts` "every path exits 0 ...": `Test timed out in 5000ms` (shell-script execution, load-sensitive; fails again in isolation here).
- `src/lib/factsheet/compute.conventions.test.ts` fixture B and C: `Snapshot ... mismatched`. The file imports only `./compute`, whose graph is `figure-conventions`, `return-stats` and `types`; nothing this plan touches. Not proven against a pristine BASE run (no second checkout was made), so it is "unrelated by import graph", not "measured pre-existing".
- `src/lib/return-stats.single-source.test.ts` "whole-tree retirements": timed out in the full run, PASSED in isolation (load-sensitive tree scan).

## PROOF-01 (neuter, RED, cp restore, cmp, GREEN)

Byte backups in a directory of my own: `queries.ts.base` (a `cp` of BASE, `git show BASE:src/lib/queries.ts | cmp - src/lib/queries.ts` exit 0 after restoring from it) and `queries.ts.fixed` (a `cp` of the fixed file taken before any neutering). No `git checkout`, `restore` or `stash` was used.

1. **The 2500 tests on the BASE `queries.ts`.** Edit: `src/lib/queries.ts` replaced by its BASE bytes. Command: `npx vitest run src/lib/queries.percentiles.test.ts src/lib/queries.percentile-columns.test.ts`.
   RED, `Tests  15 failed | 22 passed (37)`:
   ```
   × getPercentiles() ranks all 2500, including the strategy with the largest id
   × getPercentiles(slug) ranks all 2500 in-category rows, with the category filter on every page
   × getPercentiles reads only published rows: a draft past the cap neither ranks nor counts
   × getOwnRowPercentiles scores the owner row against all 2500, not the first 1000
   × every page of every read carries the byte-stable select string, the published predicate and an id order
   × getPercentiles: a first-page error logs, reports to Sentry and returns null
   × getPercentiles: a failure on page 3 of 3 returns null, not a ranking of the first 2000
   × getPercentiles(slug): a first-page error logs, reports to Sentry and returns null
   × getPercentiles(slug): a failure on page 3 of 3 returns null, not a ranking of the first 2000
   × getOwnRowPercentiles: a first-page error logs, reports to Sentry and returns null
   × getOwnRowPercentiles: a failure on page 3 of 3 returns null, not a ranking of the first 2000
   × getPercentiles() without a category projects the pinned KPI list byte-for-byte, on every page
   × getPercentiles(slug) projects the same pinned KPI list byte-for-byte, on every page
   × getOwnRowPercentiles() projects the same pinned KPI list byte-for-byte, on every page
   × the span aliases are scalar JSON paths: no series array, flags blob or metrics blob rides along
   AssertionError: expected [ 's0000', 's0001', 's0002', …(997) ] to have a length of 2500 but got 1000
   AssertionError: expected 1000 to be 2500 // Object.is equality
   AssertionError: expected { s0000: { cagr: +0, …(6) }, …(999) } to be null
   ```
   Restore: `cp queries.ts.fixed src/lib/queries.ts`; `cmp queries.ts.fixed src/lib/queries.ts` printed nothing (`cmp exit 0`). GREEN: `Test Files  2 passed (2)` / `Tests  37 passed (37)`.
2. **The census gate on the three percentile sites** (pending file already `git rm`ed). Edit: `src/lib/queries.ts` replaced by its BASE bytes. Command: `npx vitest run src/__tests__/unbounded-select-census.test.ts`.
   RED, `Tests  1 failed | 1 passed (2)`, exactly three sites:
   ```
   UNACCOUNTED src/lib/queries.ts:1618 strategies getOwnRowPercentiles#1 UNBOUNDED
   UNACCOUNTED src/lib/queries.ts:402 strategies getPercentiles#1 UNBOUNDED
   UNACCOUNTED src/lib/queries.ts:407 strategies getPercentiles#2 UNBOUNDED
   ```
   (each followed by the three remedies). `pending/277-15.txt` still accounts for the other three `queries.ts` sites, so nothing else appeared. Restore: `cp queries.ts.fixed src/lib/queries.ts`, `cmp` printed nothing (`cmp exit 0`). GREEN: `Test Files  1 passed (1)` / `Tests  2 passed (2)`. `git status --short` afterwards showed only the staged deletion.

## Deviations from Plan

**1. [Plan seam, recorded as the plan instructs] `src/__tests__/figure-parity-pages.test.tsx` migrated (file not in `files_modified`).**
- **Found during:** Task 2 full-suite run (3 failures: the three `percentile read (...)` cases).
- **Issue:** its percentile case fed `getPercentiles` a single-answer thenable chain; the paged read applies `.gt`, `.order` and `.limit` to it and cannot use it.
- **Fix:** that one case now seeds `createPostgrestPages` with the same rows plus `status: "published"` and hands the double to `createClient`'s mock. Assertions unchanged.
- **Commit:** `50e21319d`.

**2. [Process] Seeded rows default to `status: "published"`.** The double applies plain-column filters and `withPublishedOnly` appends `.eq("status", "published")`, so unmarked fixture rows would all be filtered out. The default sits in each file's lazy `rows` provider (spread first, so a row's own `status` wins). For the two files that also run `getOwnCapitalStrategies` through the same client (`figure-record-report`, `options-withhold`) the provider also defaults `user_id` to the test's owner id, because that unpaged read filters `.eq("user_id", ...)`. A draft-past-the-cap test pins that the published filter really bites.

**3. [Process] Sentry receives a rebuilt Error, not the raw PostgREST object.** The helper error carries the page in its message; the PostgREST `code` is copied from the cause. The `op` tag, level and log prefix are unchanged. No existing test asserted the raw object.

**4. [TDD ceremony] No separate RED commit.** Plan is `type: execute` with a tracer task; tests and fix were written together and the RED evidence is PROOF-01 entry 1 on the committed bytes. The tracer gate (Task 1 `<verify>`) re-ran green (`181 passed`) before Task 2 expanded.

**Total deviations:** 1 plan-seam fix outside the file list, 3 process notes. No Rule 1 to 3 code defects.

## Known Stubs

None.

## Threat Flags

None. T-277-19 (rank integrity) is mitigated: keyset over the full published population, the 2500-row tests are RED on BASE (PROOF-01 entry 1), and any page error takes the null path.

## Open / for the orchestrator

- The five non-plan full-suite failures above (ci-apt R4, analytics-deploy-tree-compare timeout, compute.conventions snapshots, return-stats single-source timeout under load); only `compute.conventions` was not re-run in isolation against BASE.
- The repo's vitest setup mutes `console.log` and `console.error` output, so a debug print is invisible; assert through spies or thrown errors.
- STATE.md, ROADMAP.md and REQUIREMENTS.md untouched; no state handler run. No commit trailers, per project rule.
- 277-15 now builds on this `queries.ts`; its three rows remain in `pending/277-15.txt`.

## Self-Check: PASSED

- FOUND commits `56fcca0dd` (Task 1) and `50e21319d` (Task 2), both ancestors of HEAD; `git rev-list --count BASE..HEAD` = 2 at write time (the commit carrying this SUMMARY follows).
- `pending/277-09.txt` absent; `ledger-ts.txt` and `pending/277-15.txt` unchanged against BASE.
