---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 11
subsystem: api
tags: [debt-04, postgrest-max-rows, pagination, admin, partner-import, vitest]
requires:
  - phase: 277-03
    provides: readAllPages / readAllRanges and the cap-honouring createPostgrestPages double
  - phase: 277-04
    provides: live src/ unbounded-select census gate and pending/277-11.txt
provides:
  - "admin match roster lists every allocator past the 1000-row cap; its three dependent reads run per 100-id chunk and are paged"
  - "admin dashboard pending strategy / allocator / manager queues read every pending row, newest first"
  - "partner import's duplicate check reads every existing strategy of up to 500 managers (chunked by 100 ids, paged by id)"
affects: [277-13, DEBT-04]
tech-stack:
  added: []
  patterns:
    - "module-local chunk(items, 100) for a URL-borne .in() list; paging stays in the shared helper"
    - "helper error { message, cause } mapped back to the PostgREST error through its cause so existing PGRST205 / log-code branches keep working"
key-files:
  created: []
  modified:
    - src/app/api/admin/match/allocators/route.ts
    - src/app/api/admin/match/allocators/route.test.ts
    - "src/app/(dashboard)/admin/page.tsx"
    - "src/app/(dashboard)/admin/page.test.tsx"
    - src/app/api/admin/partner-import/route.ts
    - src/app/api/admin/partner-import/route.test.ts
    - src/__tests__/audit-fanout-integration.test.ts
  deleted:
    - scripts/unbounded-select-census/pending/277-11.txt
key-decisions:
  - "Order-dependent reads (match_batches latest, match_decisions latest, the three queues) use readAllRanges with the existing order plus an id tiebreak; order-free reads (profiles.id, allocator_preferences.user_id) use readAllPages on the primary key."
  - "Chunks run one after another, the three reads of a chunk concurrently; preferences and intro read failures keep the pre-existing contract (logged, field left empty), only match_batches and profiles failures answer an error."
requirements-completed: [DEBT-04]
status: complete
completed: 2026-12-07
estimate:
  tokens: 80000
  tasks: 3
actuals:
  tokens: 19500   # chars/4 over the 8 files changed (source + tests)
  tasks: 3
  commits: 4
plan_head_before: 198156e840dc2c85c1c7637f0099284812533fa5
plan_head_after: bdfb4c365
---

# Phase 277 Plan 11: admin surfaces read past the PostgREST cap Summary

The admin match roster, the admin dashboard's three pending queues and partner import's duplicate check now read every row past PostgREST's 1000-row cap, each proven by a test that fails on the pre-fix code.

BASE_SHA = `198156e840dc2c85c1c7637f0099284812533fa5` (HEAD before the first edit).

## What was built

- **`admin/match/allocators/route.ts`** (4 chains). `profiles` via `readAllPages` keyed `id`. For each 100-id chunk of the allocator ids, `Promise.all` of: `match_batches` via `readAllRanges` (existing select, `.order("computed_at" desc)` then `.order("id" desc)`), `allocator_preferences` via `readAllPages` keyed `user_id`, `match_decisions` via `readAllRanges` (`eq decision sent_as_intro`, `created_at desc`, `id desc`). Chunk results are concatenated in chunk order before the unchanged fold. A "latest per allocator" pick stays correct across chunks because an allocator's rows all sit in one chunk. A helper error is mapped to its PostgREST cause, so `profilesErr.code === "PGRST205"` (503) and `batchErr.code === "PGRST205"` (503) still fire, any other match_batches page error is still `500 "Failed to load match data"`, any other profiles page error `500 "Failed to load allocators"`. The `computed_at` token count stayed 9 (the new `BatchRow` type replaced the old inline map type rather than adding a token).
- **`(dashboard)/admin/page.tsx`** (3 chains). The decision per queue, from its consumer: `AdminTabs.tsx` renders ROWS for all three (`strategies.map` at line 493 for the review cards, `allocators.map` at 670, `managers.map` at 718; the tab badge counts are `.length` of those same arrays at lines 121 to 123), so none is a COUNT: all three use `readAllRanges` with the existing select/filters, `created_at desc` plus `id desc`, and `.returns<…>()` per page. The intro-requests read (`.limit(50)`, top-N by design) is untouched; the four reads stay in one `Promise.all`. A module-private `asQueueResult` maps a helper error onto the cause so the existing load-error log (`{ code, message }`) and throw are unchanged. The strategies select (the page's one `computed_at` token) is textually once.
- **`partner-import/route.ts`** (1 chain). For each 100-id chunk of `managerUserIds`, `readAllRanges` over `strategies.select("user_id, name").in("user_id", chunk).order("id")`; the helper error is thrown where `existingErr` was, and the route's catch already handles a non-Error object (partial-completion audit plus 500).
- **`pending/277-11.txt`** shrank by four rows (task 1), three rows (task 2) and was `git rm`'d with its last row (task 3). `ledger-ts.txt` is untouched (its last commit is 277-04's `7cca32f1b`, before BASE).

## Verification (exact lines)

- Task 1 verify (`allocators/route.test.ts`, `computed-at-reader-census`, `no-store-coverage`, `unbounded-select-census`): `Test Files  4 passed (4)` / `Tests  37 passed (37)`.
- Task 2 verify (admin `page.test.tsx`, `computed-at-reader-census`, `figure-gate-census`, `options-cash-wallet-withhold.census`, `role-home-call-sites`, `unbounded-select-census`): `Test Files  6 passed (6)` / `Tests  89 passed (89)`.
- Task 3 verify (partner-import `route.test.ts`, `no-email-in-copy`, `redteam-b02-regressions`, `limiter-ordering`, `unbounded-select-census`): `Test Files  5 passed (5)` / `Tests  112 passed (112)`.
- `npx tsc --noEmit`: exit 0 (after every task and after the last edit). `npx eslint` on the three source files and their tests plus `audit-fanout-integration.test.ts`: exit 0.
- Greps: `grep -a -c "readAllPages\|readAllRanges"` on the allocators route is >= 4 (import plus 5 call sites); `grep -a -c "readAllRanges\|head: true"` on the admin page is 4; `grep -a -c readAllRanges` on partner-import is 2.
- Acceptance: `test ! -e scripts/unbounded-select-census/pending/277-11.txt` holds; `ledger-ts.txt` has no change since before BASE.
- Full `npx vitest run`: see "Full-suite result" below (not green: load-sensitive failures outside this plan).

## PROOF-01 (BASE content in, RED, cp restore, cmp, GREEN)

Byte backups of BASE and of each fixed file in a directory of my own (`cp`); no `git checkout`, `restore` or `stash`. Every restore was a `cp` from the backup followed by `cmp` (exit 0, no output). BASE bytes equal `git show BASE:<path>` (the backups were `cp`'d from the clean checkout at BASE before any edit).

1. **Allocators route on BASE.** `npx vitest run src/app/api/admin/match/allocators/route.test.ts`.
   RED, `Tests  5 failed | 11 passed (16)`: `× lists all 1500 allocators, each with its true latest batch, preferences and latest intro` (`expected [ { …(14) }, { …(14) }, …(998) ] to have a length of 1500 but got 1000`), `× reads each dependent table in chunks of at most 100 allocator ids …` (same 1000 vs 1500), `× keeps each select string, the existing filters and the recency order on every page` (`expected 1 to be greater than 1`), `× answers 503 with the migration hint when a match_batches page fails with PGRST205` (`expected 200 to be 503`), `× answers 500 'Failed to load match data' when a later match_batches page fails, never a partial roster` (`expected 200 to be 500`). Restore, `cmp` exit 0. GREEN: `Tests  16 passed (16)`.
2. **Admin page on BASE.** `npx vitest run "src/app/(dashboard)/admin/page.test.tsx"`.
   RED, `Tests  4 failed | 6 passed (10)`: `× hands the review list all 1500 pending_review strategies, newest first` (`expected [ Array(1000) ] to have a length of 1500 but got 1000`), `× hands the allocator and manager queues all 1500 pending profiles each, newest first` (same, the allocator list first), `× carries the select string, the status/role filters and the total order on every page` (`expected 1 to be greater than 1`), `× throws, never renders a partial queue, when a later strategies page fails` (`promise resolved "{ …(10) }" instead of rejecting`). Restore, `cmp` exit 0. GREEN: `Tests  10 passed (10)` (the Task 2 verify line above).
3. **Partner import on BASE.** `npx vitest run src/app/api/admin/partner-import/route.test.ts`.
   RED, `Tests  2 failed | 37 passed (39)`: `× recognises a strategy that sits past the first 1000 existing rows (250 managers, 1500 existing)` (`AssertionError: expected 332 to be 500`: 168 duplicates were inserted), `× pages inside a chunk: 100 managers holding 1200 existing strategies, the duplicate last` (`expected +0 to be 100`). Restore, `cmp` exit 0. GREEN: the Task 3 verify line above.
4. **Census gate, one file at a time** (the pending file already deleted), `npx vitest run src/__tests__/unbounded-select-census.test.ts`:
   - allocators route on BASE: `Tests  1 failed | 1 passed (2)`, four lines `UNACCOUNTED src/app/api/admin/match/allocators/route.ts:39 profiles GET#1 UNBOUNDED`, `:70 match_batches GET#1`, `:111 allocator_preferences GET#1`, `:124 match_decisions GET#1`. Restore, `cmp` exit 0.
   - admin page on BASE: `Tests  1 failed | 1 passed (2)`, three lines `UNACCOUNTED src/app/(dashboard)/admin/page.tsx:38 strategies AdminPage#1 UNBOUNDED`, `:51 profiles AdminPage#1`, `:64 profiles AdminPage#2`. Restore, `cmp` exit 0.
   - partner import on BASE: `Tests  1 failed | 1 passed (2)`, `UNACCOUNTED src/app/api/admin/partner-import/route.ts:735 strategies POST#1 UNBOUNDED`. Restore, `cmp` exit 0.
   - After the last restore: `Test Files  1 passed (1)` / `Tests  2 passed (2)`.

The third partner-import arm (`still inserts a strategy that does not exist yet while skipping the ones that do`) is a control: it passes on BASE and fixed.

## Deviations from Plan

**1. [Rule 3 - blocking, outside the file list] `src/__tests__/audit-fanout-integration.test.ts` migrated.**
- **Found during:** the full-suite run after Task 3 (`emits a rollup event with a crypto.randomUUID() entity_id` failed).
- **Issue:** its partner-import case mocks `strategies.select().in()` as a single-answer thenable; the paged read chains `.order().range()` onto it and cannot use it.
- **Fix:** that one `select` now hands back `createPostgrestPages({ tables: { strategies: { rows: [] } } }).client.from("strategies").select(cols)`; assertions unchanged. `Tests  11 passed (11)` afterwards.

**2. [Process] Preferences and intro read failures keep their pre-existing contract.** The old route ignored the `error` of the `allocator_preferences` and `match_decisions` reads (treated as empty). The plan says every read keeps its error envelope, so a failed page of either is now logged with `console.error` and that chunk's field stays empty; only `match_batches` and `profiles` failures answer an error. This is a silent partial for a failed preference or intro read (an allocator can then read as "zero decisions"), unchanged from before; flagged under Open.

**3. [Process] Heavy tests carry a 60 s timeout.** The 1500-allocator arms were measured at about 0.3 to 0.6 s alone but crossed the 5 s default in the first full run (`× lists all 1500 allocators …` 5933 ms, the 12-intros arm 28520 ms), so the describe block takes `{ timeout: 60_000 }`.

**4. [TDD ceremony] No separate RED commits.** The plan is `type: execute` with a tracer task; tests and fixes were written together and the RED evidence is the PROOF-01 entries above on the committed bytes.

**5. [Process] Commit count.** `commits: 4` counts the three task commits plus the follow-up commit `bdfb4c365` carrying deviations 1 and 3; the SUMMARY commit follows.

**Total deviations:** 1 Rule 3 (outside file list), 4 process notes. No Rule 1 or 2 code defects.

## Known Stubs

None.

## Threat Flags

None. T-277-23 is mitigated as the plan states: paging adds only `order`, `range`, `gt`, `limit` and chunked `in` filters; the existing select strings and filters (`role in`, `eq decision`, `eq status`, `in allocator_status / manager_status / role`) are asserted on every page from the double's call log; no new route, column or table.

## Open / for the orchestrator

- Full-suite failures that are not this plan's are listed under "Full-suite result".
- Preferences / intro failure handling (deviation 2) is a pre-existing silent partial, kept on purpose; a one-line change would make either a 500 if wanted.
- STATE.md, ROADMAP.md and REQUIREMENTS.md untouched; no state handler was run. No commit trailers, per project rule.

## Full-suite result

Full `npx vitest run` (once, on the tree after Task 3, machine heavily loaded by parallel agents; my grep kept only the failing-test lines, so the `Test Files` / `Tests` totals were not captured and are not claimed). Failures listed, 22 in all:

- **Mine, fixed afterwards:** `src/__tests__/audit-fanout-integration.test.ts` "emits a rollup event with a crypto.randomUUID() entity_id" (deviation 1; `Tests  11 passed (11)` after the fix) and the three 1500-allocator arms of `allocators/route.test.ts`, which timed out at the 5 s default under load (deviation 3; `Tests  16 passed (16)` after).
- **Not this plan's, reported and not fixed** (none imports a file this plan changed): `ci-apt-bounded` R4 (macOS bash, known); `return-stats.single-source` (3 arms) and `check-planning-hygiene` (2 arms), `seam-venue-vocabulary.invariant`, `mutation-runner-floors` GREEN arm, `ci-docs-path-filter`, `live-db-fixture-drift`, `queries.percentiles` "every page of every read carries the byte-stable select string" (277-09's test), `compute.conventions` fixtures B and C (the same snapshot failure 277-09 reported), `RiskTabPanel.book-series` (2 arms), `lane` / `acl-fidelity` / `run.sh --assert-local-handoff` shell-script arms. A re-run of seven of these files in isolation, still under load, gave `Test Files  6 failed | 1 passed (7)` / `Tests  8 failed | 329 passed (337)`: six of the eight failures are `Test timed out in 5000ms` (or 30000ms), two are `Unable to find an element by: [data-testid="var-expected-shortfall"]` / `"correlation-matrix"` in `RiskTabPanel.book-series`. They are load-sensitive or independent of this plan by import graph; none was proven against a pristine BASE run (no second checkout was made), so "unrelated by import graph, load-sensitive", not "measured pre-existing".

## Self-Check: PASSED

- FOUND: all eight modified files and the SUMMARY; `scripts/unbounded-select-census/pending/277-11.txt` absent.
- FOUND commits `3789bb928` (Task 1), `d68598f40` (Task 2), `dc061ecb2` (Task 3), `bdfb4c365` (follow-up test fixes), all ancestors of HEAD; `git rev-list --count BASE..HEAD` = 4 at write time (the commit carrying this SUMMARY follows), matching `commits: 4`.
- STATE.md, ROADMAP.md and REQUIREMENTS.md untouched.
