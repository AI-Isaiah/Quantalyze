---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
plan: 05
subsystem: testing
tags: [census, allocator-holdings, okx, anti-vacuity, static-guard]

requires:
  - phase: 268-01
    provides: "OKX_CASH_DOUBLE_COUNT_LAST_DAY (defined in src/lib/okx-cash-cutoff.ts, re-exported from src/lib/portfolio-exposure.ts) and the withholding series reader"
provides:
  - "Standing census of every reader of allocator_holdings across TS, Python and SQL functions, exact per-file counts, closed class set"
  - "A series-withheld rule: the reader must USE the cutoff constant in code and name pinnedBy behaviour tests that exist and pin the cutoff"
  - "Anti-vacuity: corpus floors, class set equals the legal set, planted-tree arms for TS, Python and SQL"
affects: [allocations, any future reader of allocator_holdings]

actuals:
  tokens: 8500
  tasks: 3
  commits: 3
plan_head_before: c904c9af72de670dc716b55d41dfb7c5dbc6d8e0
plan_head_after: a87c6ef8a14ad557704d69fba59b58ba834d1805

tech-stack:
  added: []
  patterns:
    - "Exact-set census with per-file counts in both directions (computed_at and CVaR census style)"
    - "Scanners take a repo root so the same judge runs over a planted temp tree"

key-files:
  created:
    - src/__tests__/holdings-history-reader-census.test.ts
  modified: []

key-decisions:
  - "pinnedBy tests must name the constant OR the cutoff day read from its definition module: the plan-01 behaviour tests pin the boundary with the day as a literal on purpose (a test importing the constant would move with it), so the plan's 'reference it too' could not hold as written"
  - "A re-export list (export { X }) and an import are both stripped before the 'uses the constant' check, because the first version passed with the reader's code neutered (the re-export alone satisfied it)"
  - "Class of a mixed-site file is its strictest role with a breakdown that must sum to its call count (match.py: 2 latest-per-key + 1 mark-only)"

requirements-completed: [DEBT-01]

duration: 30min
completed: 2026-12-07
status: complete
---

# Phase 268 Plan 05: allocator_holdings reader census Summary

**A standing census classifies every non-test reader of `allocator_holdings` (9 TS files, 7 Python files, 6 SQL functions) with exact counts, requires the one series-withheld reader to use `OKX_CASH_DOUBLE_COUNT_LAST_DAY` in code, and cannot pass by matching nothing (floors, closed class set, planted-tree arms, each proven RED).**

## Performance

- **Tasks:** 3 (Task 1 tracer, Tasks 2 and 3 auto). **Files:** 1 created. **Final result:** 13 tests in the census file.

## Accomplishments

- `src/__tests__/holdings-history-reader-census.test.ts` (new, no production code touched): three corpora, one stripper each (TS and Python via `stripCommentsPreserveLines`, SQL via `maskSql`), matchers typed in the file, the closed class tuple `LEGAL_CLASSES` (9 classes), `TS_CENSUS`, `PY_CENSUS`, `SQL_CENSUS`, judge (unclassified, stale, count, class, reason, breakdown sum, series-withheld constant and pinnedBy), floors.
- Measured corpus sizes (2026-12-07, this tree): TS 770 files walked, 9 readers; Python 181 walked, 7 readers; SQL 148 function files walked, 6 readers. Floors: TS 740 / 8, Python 170 / 6, SQL 140 / 5.
- Task 3 arm names (planted-tree arms): "an unclassified TypeScript reader fails, naming the file, its counts and the legal classes"; "an unclassified Python reader fails, naming the file"; "an unclassified SQL function fails, and a SQL file that cannot be lexed is a problem, never a skipped file"; "a series-withheld reader that does not use the constant is reported, even when it only imports or re-exports it". Further arms: satisfied series-withheld plus missing/absent pinnedBy; stale, count, class, reason and breakdown; comment-only mention and test files not walked.

## Pinned per-file counts (for the orchestrator's re-run after merging the parallel plans)

`calls` = `.from("allocator_holdings")` / `.table("allocator_holdings")` sites; `names` = quoted literals that are not calls (SQL: every masked occurrence of the word).

| Corpus | File | Class | calls / names |
|---|---|---|---|
| TS | `src/lib/portfolio-exposure.ts` | series-withheld | 1 / 0 |
| TS | `src/lib/latest-holdings-per-key.ts` | latest-per-key | 2 / 0 |
| TS | `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts` | mark-only | 1 / 0 |
| TS | `src/app/api/match/decisions/holding/route.ts` | existence-or-count | 1 / 0 |
| TS | `src/lib/notes/ownership.ts` | existence-or-count | 1 / 0 |
| TS | `src/app/(dashboard)/profile/page.tsx` | existence-or-count | 1 / 0 |
| TS | `src/components/exchanges/AllocatorExchangeManager.tsx` | existence-or-count | 1 / 0 |
| TS | `src/lib/gdpr-export-manifest.ts` | export | 0 / 1 |
| TS | `src/lib/queries.ts` | name-only | 0 / 1 |
| Python | `analytics-service/routers/match.py` | latest-per-key (breakdown 2 latest-per-key + 1 mark-only) | 3 / 0 |
| Python | `analytics-service/routers/cron.py` | existence-or-count | 1 / 0 |
| Python | `analytics-service/services/equity_reconstruction.py` | mark-only | 1 / 0 |
| Python | `analytics-service/services/job_worker.py` | consumer-of-ratio | 1 / 1 |
| Python | `analytics-service/services/allocator_positions.py` | writer | 1 / 0 |
| Python | `analytics-service/services/mt5_parity_capture.py` | export | 0 / 1 |
| Python | `analytics-service/services/mt5_handover.py` | name-only | 0 / 1 |
| SQL | `commit_scenario_batch.sql` | latest-per-key | 0 / 8 |
| SQL | `cleanup_abandoned_wizard_drafts.sql` | existence-or-count | 0 / 1 |
| SQL | `delete_allocator_api_key.sql` | sql-write-or-trigger | 0 / 1 |
| SQL | `enforce_allocator_holdings_owner_coherence.sql` | sql-write-or-trigger | 0 / 1 |
| SQL | `request_allocator_holdings_sync.sql` | sql-write-or-trigger | 0 / 1 |
| SQL | `set_allocator_holdings_updated_at.sql` | sql-write-or-trigger | 0 / 1 |

(SQL files are under `supabase/schema/functions/`.) The three plan-time SQL files `enqueue_compute_job.sql`, `enforce_csv_daily_returns_owner_coherence.sql` and `stamp_first_sync_success.sql` drop out of the corpus: their only mentions are comments, which `maskSql` blanks, as the plan allowed. The three triggers/RPC rows count only the function's own name, because their error text sits in string literals that `maskSql` blanks.

**Counts the parallel phase-268 plans can move:** the Python rows for `job_worker.py` (1 / 1) and `allocator_positions.py` (1 / 0). If those plans change a call count or add a quoted `"allocator_holdings"`, re-run this census after the merge and update the rows; a count change fails with both numbers.

## Recorded facts (as Task 3 requires)

- **latest-per-key measured zero.** CONTEXT, measured 2026-12-07: every OKX key has a poll after 2026-10-29, so no latest-per-key reader can show a pre-fix row. The shared TS helper is deliberately not date-filtered: a filter would break the fingerprint parity with `commit_scenario_batch`, which would need a migration. Said in the class docblock and in the rows.
- **The GDPR export is kept verbatim on purpose.** The Art. 15 manifest entry returns stored rows unchanged; an access export must not withhold stored data. Class `export`.
- **The unit-switch share read is a named non-change.** `_resolve_unit_switch` in `job_worker.py` reads past spot `value_usd` only as a share denominator and presents nothing (RESEARCH A4). Class `consumer-of-ratio`.

## Task Commits

1. **Task 1 (tracer): TS corpus walked, matched, judged** - `ba21fa780` (test)
2. **Task 2: Python and SQL-function corpora** - `4b87e68e1` (test)
3. **Task 3: floors, class set, planted trees** - `a87c6ef8a` (test)

## PROOF-01 records

Backups were taken outside the repo before every neuter (`scratchpad`), restored with `cp`, compared with `cmp` (every restore printed `cmp-identical`), and GREEN re-run. No git command was used to restore.

**Task 1, omitted-entry RED (TS).** Edit: the `src/lib/notes/ownership.ts` row removed from `TS_CENSUS`. Command: `npm run test -- src/__tests__/holdings-history-reader-census.test.ts`.
RED: `AssertionError: unclassified: src/lib/notes/ownership.ts reads allocator_holdings (1 call(s), 0 name(s)) and has no TS CENSUS row; classify it on purpose (legal classes: series-withheld, latest-per-key, mark-only, existence-or-count, consumer-of-ratio, writer, export, name-only, sql-write-or-trigger)` with `Test Files  1 failed (1)`, `Tests  1 failed (1)`. Restore `cmp-identical`. GREEN: `Test Files  1 passed (1)`, `Tests  1 passed (1)`.

**Task 1, series-withheld constant (neuter of the real reader).** Edit in `src/lib/portfolio-exposure.ts`: `r.asof <= OKX_CASH_DOUBLE_COUNT_LAST_DAY` to `r.asof <= "2026-10-28"` (restored from a byte backup of that file, `cmp-identical`).
First attempt: PASSED (`Tests  1 passed (1)`), because the reader's `export { OKX_CASH_DOUBLE_COUNT_LAST_DAY };` re-export satisfied the code check. That was a defect in my first judge, fixed by also stripping re-export lists before the check. Second run, RED: `AssertionError: series-withheld: src/lib/portfolio-exposure.ts does not reference OKX_CASH_DOUBLE_COUNT_LAST_DAY in code (an import alone is not a use)`, `Test Files  1 failed (1)`, `Tests  1 failed (1)`. GREEN after restore: `Tests  1 passed (1)`.

**Task 2, omitted-entry RED (Python).** Edit: the `analytics-service/routers/cron.py` row removed from `PY_CENSUS`.
RED: `AssertionError: unclassified: analytics-service/routers/cron.py reads allocator_holdings (1 call(s), 0 name(s)) and has no Python CENSUS row; ...`, `Tests  1 failed | 2 passed (3)`. Restore `cmp-identical`.

**Task 2, omitted-entry RED (SQL).** Edit: the `delete_allocator_api_key.sql` row removed from `SQL_CENSUS`.
RED: `AssertionError: unclassified: supabase/schema/functions/delete_allocator_api_key.sql reads allocator_holdings (0 call(s), 1 name(s)) and has no SQL CENSUS row; ...`, `Tests  1 failed | 2 passed (3)`. Restore `cmp-identical`. GREEN of the file at that point: `Tests  3 passed (3)`.

**Task 3, scanner and judge neuters** (final file, 13 tests, GREEN `Tests  13 passed (13)`; each restore `cmp-identical`, driver `neuter.sh` in the scratchpad):

| Neuter (edit in the census file) | RED | Failing arms |
|---|---|---|
| N1 `TS_CALL_RE` `\.from` to `\.fromX` | `Tests  4 failed \| 9 passed (13)` | the TS corpus arm, the planted unclassified TS reader arm, the satisfied-series-withheld arm, the stale/count/class arm |
| N2 stale check `if (!corpus.found.has(file)) {` to `if (false) {` | `Tests  1 failed \| 12 passed (13)` | `a stale entry, a count change, an illegal class, an empty reason and a bad breakdown each fail` |
| N3 SQL `maskErrors.push(` dropped | `Tests  1 failed \| 12 passed (13)` | `an unclassified SQL function fails, and a SQL file that cannot be lexed is a problem, never a skipped file` |
| N4 TS walk root `src` to `srcX` | `Tests  7 failed \| 6 passed (13)` | the TS corpus arm, `anti-vacuity: each corpus is above its recorded floor`, the constant-definition arm, and four planted arms |
| N5 `PY_CALL_RE` `\.table` to `\.tableX` | `Tests  2 failed \| 11 passed (13)` | the Python corpus arm and the planted unclassified Python reader arm |
| N6 `SQL_NAME_RE` to `allocator_holdingz` | `Tests  3 failed \| 10 passed (13)` | the SQL corpus arm, the floor arm and the planted SQL arm |

## Plan-level results

- `npm run test -- src/__tests__/holdings-history-reader-census.test.ts src/lib/portfolio-exposure.test.ts "src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.withheld.test.tsx"`: `Test Files  3 passed (3)`, `Tests  52 passed (52)`.
- Census file alone: `Tests  13 passed (13)` (acceptance: at least 8 passed, 0 failed).
- `npm run test -- src/__tests__/copy-census.test.ts`: `Tests  23 passed (23)`.
- `npm run typecheck`: exit 0, 0 `error TS`.
- `npm run lint`: exit 0, `✖ 4 problems (0 errors, 4 warnings)`; the four warnings are in `MetricsColumn.tsx`, `composite-read-path.ts` and `queries.stale-analytics-detail.test.ts`, none in this plan's file; every `check-*` script printed OK.
- Acceptance greps: `series-withheld` 15, `consumer-of-ratio` 3, `supabase/schema/functions` 16, `mkdtempSync` 2 (all >= 1).
- Anchor check before Task 1: `node scripts/verify-plan-anchors.mjs <plan>` exited 0 (`claims: 8 checked`, `OK`).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] pinnedBy rule "reference the constant too" cannot hold for the plan-01 tests**
- **Found during:** Task 1
- **Issue:** the plan says the series-withheld `pinnedBy` files must contain `OKX_CASH_DOUBLE_COUNT_LAST_DAY`. Neither `portfolio-exposure.test.ts` nor `AllocationOverTime.withheld.test.tsx` (plan 268-01) names the constant: they pin the boundary with the day as a literal, which is the stronger oracle (a test that imported the constant would move with it and could not catch a changed cutoff). Bending those tests (outside this plan's `files_modified`) to import it would weaken them.
- **Fix:** the census reads the cutoff day from the constant's definition (`src/lib/okx-cash-cutoff.ts`, a source scan, not an import) and requires each `pinnedBy` test to exist and name the constant OR that day. A planted test that names neither is reported.
- **Files modified:** the census file only. **Commit:** `ba21fa780`.

**2. [Rule 1 - Bug] The "uses the constant in code" check passed on a neutered reader**
- **Found during:** Task 1 PROOF-01 (see the first attempt above)
- **Issue:** the check removed imports but not the `export { OKX_CASH_DOUBLE_COUNT_LAST_DAY };` re-export, so the reader still counted as a user after its comparison was neutered.
- **Fix:** `withoutImports` also strips `export { ... }` lists. A planted arm covers "only imports or re-exports it". **Commit:** `ba21fa780`.

### Known deviation from plan 01 (accounted for, as instructed)

The constant is DEFINED in `src/lib/okx-cash-cutoff.ts` and imported and re-exported by `src/lib/portfolio-exposure.ts` (a client widget cannot import the server-only module). The census accepts exactly that: the definition arm requires the constant to be defined as a plain ISO day in `okx-cash-cutoff.ts`, no reader file may define its own copy, and `portfolio-exposure.ts` must re-export it and USE it in code (`r.asof <= OKX_CASH_DOUBLE_COUNT_LAST_DAY`). `okx-cash-cutoff.ts` is walked but names no `allocator_holdings`, so it is not a reader and needs no census row (an arm asserts it stays out of the reader set).

**Total deviations:** 2 auto-fixed (Rule 1), 1 accepted plan-01 deviation. **Impact:** the census is stricter than planned on the constant use and equivalent on the pinning; no production code changed.

## Known limits (said in the file header, repeated)

A table name built from a variable; a call split so the literal is not inside the call parentheses; a view over the table; migrations not yet carried into `supabase/schema/functions`; readers outside `src/`, `analytics-service/` and `supabase/schema/functions`. A string check per file cannot see a reader's semantics: the proof that the series withholds is the `pinnedBy` behaviour tests of plan 268-01.

## Issues Encountered

- The commit-ledger line of the commit protocol (`git rev-parse HEAD > ...`) was refused by the worktree shell guard before the first commit; the base was taken afterwards as `HEAD~1` of the first commit and equals the recorded HEAD at plan start (`c904c9af7`). `commits: 3` was measured with `git rev-list --count c904c9af72de670dc716b55d41dfb7c5dbc6d8e0..HEAD`.
- The vitest project label for this file printed `|jsdom|` although the file carries `// @vitest-environment node`; `node:fs` and `mkdtempSync` work either way and all arms pass.

## Known Stubs

None.

## Threat Flags

None. The census reads tracked source as data and executes nothing it reads (T-268-12 mitigation in place; T-268-SC accepted: no package added).

## Self-Check: PASSED

- File exists: `src/__tests__/holdings-history-reader-census.test.ts` (FOUND).
- Commits `ba21fa780`, `4b87e68e1`, `a87c6ef8a` are ancestors of HEAD (FOUND).
