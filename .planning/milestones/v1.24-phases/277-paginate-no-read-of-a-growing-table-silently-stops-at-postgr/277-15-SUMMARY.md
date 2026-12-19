---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 15
subsystem: api
tags: [debt-04, postgrest-max-rows, keyset-pagination, discovery, allocation-events, vitest]
requires:
  - phase: 277-03
    provides: readAllPages (keyset reader) and createPostgrestPages (cap-honouring double)
  - phase: 277-04
    provides: live src/ unbounded-select census gate and pending/277-15.txt
  - phase: 277-09
    provides: the percentile pair's page-factory shape and error mapping in queries.ts
provides:
  - "getStrategiesByCategory and getPopulatedCategorySlugs read every published strategy past the 1000-row cap, keyed on id"
  - "getAllocationEvents reads every event of a portfolio and returns it newest first (event_date desc, id desc)"
affects: [DEBT-04]
tech-stack:
  added: []
  patterns:
    - "fresh withPublishedOnly(...) chain per page, then gt(id) / order(id) / limit"
    - "pagedReadError (renamed from percentileReadError) maps a helper error onto each read's existing failure path"
key-files:
  created: []
  modified:
    - src/lib/queries.ts
    - src/lib/queries.trade-venues.test.ts
    - src/lib/queries.anon-read-errors.test.ts
    - src/lib/queries.audit-2026-05-07.test.ts
    - src/lib/anon-strategies-projection.test.ts
  deleted:
    - scripts/unbounded-select-census/pending/277-15.txt
key-decisions:
  - "pagedReadError is the one error mapper for every paged read in queries.ts; the percentile pair's private helper was renamed, not duplicated."
  - "A page failure of the two anonymous readers throws through failAnonRead with the helper message (it names the page) and the PostgREST code from the cause in the Sentry tags."
requirements-completed: [DEBT-04]
status: complete
estimate:
  tokens: 70000
  tasks: 2
actuals:
  tokens: 5560   # chars/4 over the realized diff (22238 chars, 6 files)
  tasks: 2
  commits: 2     # MEASURED over the code commits; the commit carrying this SUMMARY follows
plan_head_before: ed3c38f4fde153ce87f5626dc4d47cf1ae1ce499
plan_head_after: 9620ed2b016d55e50b6e51f4136e548f55a4b1db
completed: 2026-12-08
---

# Phase 277 Plan 15: browse categories, populated slugs and allocation events past the PostgREST cap Summary

**The last three unbounded reads in `queries.ts` now page by `id`: a browse category lists every published strategy, the populated-slug set sees a slug carried only past row 1000, and a portfolio's allocation history is complete and newest-first.**

BASE (plan_head_before) = `ed3c38f4fde153ce87f5626dc4d47cf1ae1ce499`; every PROOF-01 restore compared against a `cp` byte backup of the fixed file and a BASE copy made with `git show BASE:src/lib/queries.ts`. No `git checkout`, `restore` or `stash` was used.

## What was built

- `getStrategiesByCategory`: `readAllPages` over a fresh `withPublishedOnly(supabase.from("strategies").select(<same template>).eq("discovery_categories.slug", slug))` per page, then `gt("id")` / `order("id")` / `limit`. The `STRATEGY_PUBLIC_COLUMNS` select string is byte-identical on every page. A failed page calls `failAnonRead` (throw, Sentry tags `{op, code}`).
- `getPopulatedCategorySlugs`: the same shape with `select("id, discovery_categories!inner(slug)")`, the only projection change (anon already holds column SELECT on `strategies.id`). Same `failAnonRead` path. Its `READER_CLASSES` reason string in `anon-strategies-projection.test.ts` is the only edit to that file.
- `getAllocationEvents`: `readAllPages` keyed on `id` over a fresh `allocation_events` `select("*")` chain filtered by `portfolio_id`; then a JS sort of a copy by `event_date` descending, `id` descending. A failed page keeps the existing `console.error` + `captureToSentry({ op: "getAllocationEvents" })` and returns `[]`, never a prefix.
- `percentileReadError` (277-09) renamed `pagedReadError`, because three reads beyond the percentile pair now use it; docblock updated.
- `pending/277-15.txt` deleted (`git rm`); `ledger-ts.txt` unchanged against BASE.

## Verification (exact lines)

- Task 1 verify command (8 files: trade-venues, queries, unit-switch, anon-read-errors, StrategyTable.stale-analytics, anon-strategies-projection, phase-149-my-strategies-parity, unbounded-select-census): `Test Files  8 passed (8)` / `Tests  278 passed (278)`. Task 2: `src/lib/queries.audit-2026-05-07.test.ts` + census gate: `Test Files  2 passed (2)` / `Tests  37 passed (37)`.
- `grep -c readAllPages src/lib/queries.ts` = 6 (import + 5 calls). `npx tsc --noEmit` exit 0. `npx eslint` on `queries.ts` and the four test files: exit 0. `pending/277-15.txt` absent, `ledger-ts.txt` and `.planning/STATE.md`/`ROADMAP.md` unchanged against BASE.
- Full `npx vitest run` (once, under heavy machine load from sibling agents): `Test Files  26 failed | 1294 passed | 20 skipped (1340)` / `Tests  56 failed | 28878 passed | 313 skipped (29247)`. The 26 failing files were re-run alone with `--maxWorkers=3`: `Test Files  16 failed | 10 passed (26)`, the failures being 5000 ms timeouts or shell-script/CI-wiring tests. A further isolated run of four of them (FactsheetBody.advanced, FactsheetView.kpistrip, check-planning-hygiene, return-stats.single-source) gave `Test Files  4 passed (4)` / `Tests  183 passed (183)`. None of the remaining files imports `queries.ts` or any site changed here (factsheet view tests, ScenarioComposer save tests, mutation-runner / lint-sql-gates / ci-docs-path-filter / ci-apt-bounded scripts, compute.conventions snapshots). I did NOT re-run every one of the 16 in isolation and did not measure them on a pristine BASE, so they are "load or environment, unrelated by import graph", not "measured pre-existing". Known local-only ones the brief names: `ci-apt-bounded` R4 and `compute.conventions` 2 snapshots.

## PROOF-01 (neuter, RED, cp restore, cmp, GREEN)

1. **Task 1 reads on BASE `queries.ts`.** Edit: `src/lib/queries.ts` replaced by its BASE bytes (`cp`). Command: `npx vitest run src/lib/queries.trade-venues.test.ts src/lib/queries.anon-read-errors.test.ts src/__tests__/unbounded-select-census.test.ts`.
   RED, `Tests  12 failed | 26 passed (38)`:
   ```
   × getPopulatedCategorySlugs lists a slug carried only by rows past the first 1000, and no draft-only slug
   × getPopulatedCategorySlugs asks for `id` plus the category embed on every page, published-only, in id order
   × getStrategiesByCategory returns all 2500 published rows, none of them the draft
   × getStrategiesByCategory: a failure on page 3 throws with the PostgREST message and reports its code, never a partial list
   × getPopulatedCategorySlugs: a failure on page 3 throws with the PostgREST message and reports its code, never a partial list
   × returns all 2500 published rows and hands all 2500 ids to the venue and trust-signal reads
   × every page keeps the byte-stable public select, the category filter, the published predicate and an id order
   × a page that fails after the first returns no list: the read throws instead of listing a prefix
   × accounts for every unbounded chain: a ledger row, a pending row, or a syntactic bound
   AssertionError: expected [ 'early' ] to deeply equal [ 'early', 'late' ]
   AssertionError: expected [ Array(1000) ] to have a length of 2500 but got 1000
   ```
   (three more reds are the exact-message pins that now carry the page-naming text, see Deviations.) Restore: `cp <t1fixed backup> src/lib/queries.ts`; `cmp` printed nothing (`cmp=0`). GREEN: `Test Files  3 passed (3)` / `Tests  38 passed (38)`.
2. **`getAllocationEvents` 2500 test on BASE.** Edit: BASE bytes. Command: `npx vitest run src/lib/queries.audit-2026-05-07.test.ts`.
   RED, `Tests  3 failed | 32 passed (35)`:
   ```
   × returns all 2500 events of the portfolio ordered by event_date descending, then id descending
   × every page reads the full row and carries portfolio_id = the id, in id order
   × a page that fails after the first logs, reports to Sentry and returns [] rather than a partial history
   AssertionError: expected [ …(1000) ] to deeply equal [ …(2500) ]
   AssertionError: expected [ Array(1000) ] to deeply equal []
   ```
   Restore: `cp <fixed backup> src/lib/queries.ts`; `cmp` printed nothing (`cmp=0`). GREEN: see the combined run below.
3. **Census gate on BASE, exactly this plan's three sites.** Edit: BASE bytes. Command: `npx vitest run src/__tests__/unbounded-select-census.test.ts`.
   RED, `Tests  1 failed | 1 passed (2)`:
   ```
   UNACCOUNTED src/lib/queries.ts:1738 strategies getPopulatedCategorySlugs#1 UNBOUNDED
   UNACCOUNTED src/lib/queries.ts:2652 allocation_events getAllocationEvents#1 UNBOUNDED
   UNACCOUNTED src/lib/queries.ts:772 strategies getStrategiesByCategory#1 UNBOUNDED
   ```
   (each followed by the three remedies). Restore by `cp`, `cmp=0`. GREEN: `npx vitest run src/lib/queries.audit-2026-05-07.test.ts src/__tests__/unbounded-select-census.test.ts` -> `Test Files  2 passed (2)` / `Tests  37 passed (37)`.

Oracles are built from the seed, never read back from the code: ids are zero-padded so uuid-string order is numeric order; 2500 rows with slug `early` for rows 0-1499 and `late` for 1500-2499 (so `late` exists only past the cap); a draft past the cap in a category nothing else carries; allocation events built by construction (`event_date = day(i % 500)`, id `i`, five events per date) so the newest-first expectation is dates 499..0 and, within a date, the larger id first, not produced by sorting.

## Deviations from Plan

**1. [Plan seam, recorded as the plan instructs] Exact-message pins in `queries.anon-read-errors.test.ts` updated.** The two anonymous readers' thrown message now embeds the helper's page-naming text: `getStrategiesByCategory(crypto-sma) failed: queries.getStrategiesByCategory: page 1 failed: permission denied for table strategies` (same for `getPopulatedCategorySlugs`). Three exact-string assertions moved to that text; the intent (same `Error` class, one capture, one held `after()` callback, the PostgREST message and `code` preserved) is unchanged. The plan itself directs the message from the helper error.

**2. [Process] `queries.test.ts` and `queries.unit-switch.test.ts` not migrated to `createPostgrestPages`.** Both pass untouched: they only seed an EMPTY list and assert select strings, so the first page ends the read and a non-page-aware chain cannot mask truncation. Migrating them would change nothing they prove. `StrategyTable.stale-analytics.test.tsx` already ran on the double (277-09) and was not touched; the category behaviours were added to `queries.trade-venues.test.ts` and `queries.anon-read-errors.test.ts`, where the batched venue and trust-signal reads and the Sentry tags are already asserted.

**3. [Process] Test mocks adapted to the paged read.** `queries.trade-venues.test.ts`: client swapped to `createPostgrestPages` over `rec.rows` (rows default to `status: "published"`, `user_id: "u-1"` because the double applies plain-column filters), and its `captureToSentry` stub now returns a promise because `failAnonRead` holds the capture. `queries.anon-read-errors.test.ts`: the legacy chain gained `gt` and answers an empty page (`[]`) instead of `data: null`, and a `seeded.pages` switch serves the new 2500-row tests from the double. `queries.audit-2026-05-07.test.ts`: a `pagesByTable` switch serves `allocation_events` from the double; every other table still uses the single-answer chain.

**4. [Rule 3 - naming] `percentileReadError` renamed `pagedReadError`** (three call sites in 277-09's code plus the docblock) because it now serves non-percentile reads. Private function, no export change.

**5. [TDD ceremony] No separate RED commit.** The plan is `type: execute` with a tracer task; tests and fix were written together and the RED evidence is PROOF-01 on the committed bytes. The tracer gate (Task 1 verify) re-ran green (`278 passed`) before Task 2 expanded.

**Total deviations:** 1 plan-seam message update, 3 process notes, 1 rename. No Rule 1 to 3 code defects.

## Known Stubs

None.

## Threat Flags

None. T-277-18 (anon projection adds only `id`) and T-277-34 (complete lists; any page error takes the throw or `[]` path; newest-first pinned) are mitigated and each has a PROOF-01 entry.

## Open / for the orchestrator

- The failing files in the full run listed above are load/environment timeouts or shell-script tests outside this plan's files; not fixed, not chased.
- STATE.md, ROADMAP.md and REQUIREMENTS.md untouched; no state handler run. No commit trailers, per project rule.

## Self-Check: PASSED

- FOUND commits `3cdd50c8c` (Task 1) and `9620ed2b0` (Task 2), both ancestors of HEAD; `git rev-list --count BASE..HEAD` = 2 at write time (the commit carrying this SUMMARY follows).
- `pending/277-15.txt` absent; `ledger-ts.txt` unchanged against BASE.
