---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 13
subsystem: testing
tags: [debt-04, postgrest-max-rows, census, ledger, vitest, proof-01]
requires:
  - phase: 277-01
    provides: scripts/unbounded-select-census scanner, judge, policy
  - phase: 277-04
    provides: live src/ census gate and ledger-ts.txt
provides:
  - "strict TS census gate: judge(findings, ledgerRows, layer), parseRows(ledgerText), judgeAll(findings, ledger, layer); ledger-ts.txt is the only row source"
  - "A3b fixtures: a finding verdict in the class column is UNKNOWN CLASS"
  - "PROOF-01 record: S1 GREEN-then-RED and 14 TS arms on the real tree against the final judge"
affects: [277-14, DEBT-04]
key-files:
  modified:
    - scripts/unbounded-select-census/judge.ts
    - scripts/unbounded-select-census/policy.ts
    - scripts/unbounded-select-census/scan.test.ts
    - scripts/unbounded-select-census/ledger-ts.txt
    - src/__tests__/unbounded-select-census.test.ts
key-decisions:
  - "judge.ts is TS-only in practice: the Python gate has its own judge in analytics-service/tests/test_unbounded_select_census.py, so removing the transitional parameter here cannot touch 277-14's files"
  - "run.ts and scan.ts needed no edit: neither mentioned the removed mechanism"
status: complete
estimate:
  tokens: 55000
  tasks: 2
actuals:
  tokens: 9500   # chars/4 over the 5 changed files (about 38000 chars of diff and new text)
  tasks: 2
  commits: 1
plan_head_before: c512859dc56a313d83ea7d7994d4c76f44bf90dd
plan_head_after: 597d2c3ee5a23ef1d83f6be0d4a444b4eef90f47
requirements-completed: []  # DEBT-04 closes with 277-14's closing evidence
completed: 2026-12-09
---

# Phase 277 Plan 13: Strict TS census gate Summary

**The TS census gate now accepts a chain in `src/` only through a `ledger-ts.txt` row with one of the nine classes or a syntactic bound; a re-planted transitional file that excused a pre-fix site before the change excuses nothing after it, and 14 gate arms were each seen RED then GREEN on the real tree.**

BASE_SHA `c512859dc56a313d83ea7d7994d4c76f44bf90dd`. PHASE_BASE `4001a44b2f4750518505a1bdfecaa7c3a7bc6a25` (parent of `87935dd82`, the commit that added `scan.ts`). The transitional `pending/277-08.txt` was recovered from its adding commit `7cca32f1b4e844d07b2aa94533f39d3ca10dee31`.

## What changed (commit `597d2c3ee`)

- `judge.ts`: `judge(findings, ledgerRows, layer)`, `parseRows(text)`, `judgeAll(findings, ledger, layer)`. The transitional-rows parameter, its consumption step, its verdict branch and its stale message are gone; `RowKind` and `ParsedRows.kind` are gone with them. A verdict token in the class column fails `isValidClass` and is reported `UNKNOWN CLASS`. `NOT LEDGERABLE`, multiset consumption, sorted output, `checkEntryCount` and `checkVacuity` are kept.
- `policy.ts`: the exported verdict set is deleted (it served nothing else).
- `src/__tests__/unbounded-select-census.test.ts`: the directory read and the layer filter are deleted; the judge call is `judgeAll(sites, ledger, "ts")`; the console line prints findings by kind.
- `scan.test.ts`: A10 retired, the two transitional A2/A3 cases removed, A3b added (RED `UNBOUNDED`, RED `LIMIT_OVER_CAP`, GREEN look-alike `IN`). All other fixtures keep their RED and GREEN cases.
- `ledger-ts.txt`: header-only. It now says the gate is strict, that a finding verdict is not a class, and that the five named candidates were fixed by 277-08, 277-09 and 277-15. `git diff` on the file shows only comment lines; the rows and `ENTRY_COUNT: 84` are byte-identical.
- `run.ts` and `scan.ts`: unchanged, they never named the removed mechanism (plan said comment-only if they did).

## Pre-edit records

- `test ! -e scripts/unbounded-select-census/pending` succeeded before the first edit (every fix plan had deleted its file).
- The live test did not fail on the absent directory: 277-04's reader already treats it as zero rows, so there was no gap message to record.
- Comment-filtered greps before the edit: `PENDING_VERDICTS` = 3 (policy definition, judge import, judge use), `STALE pending row` = 3 (the judge message and two test assertions). After the edit both are 0, and `A10` appears in no test title.

## S1: a re-planted transitional file excuses a pre-fix site

Setup, both times: `src/app/api/cron/sync-funding/route.ts` written with its PHASE_BASE content (a byte backup of the current route taken first), and `scripts/unbounded-select-census/pending/277-08.txt` holding the original header line and only the original sync-funding row (`ts  src/app/api/cron/sync-funding/route.ts  strategies  handle  1  UNBOUNDED  # ...`). Command: `npx vitest run src/__tests__/unbounded-select-census.test.ts`.

- **Before the removal (HEAD = BASE):** `Test Files  1 passed (1)`, `Tests  2 passed (2)`. The reader excused the pre-fix site. Restore: `cp` route back, `cmp` printed nothing (exit 0), planted file and directory removed, `test ! -e` on the directory succeeded.
- **After the removal (same setup):** `Tests  1 failed | 1 passed (2)` with
  `UNACCOUNTED src/app/api/cron/sync-funding/route.ts:59 strategies handle#1 UNBOUNDED — remedies: (1) COUNT with `head: true`; (2) `.range()` or keyset pagination that reads every page; (3) an explicit `.limit(N)` that detects reaching its cap`.
  Restore: `cp` route back, `cmp` exit 0, planted file and directory removed. GREEN `Tests  2 passed (2)`.

## PROOF-01 on the real tree (final judge)

Command each time: `npx vitest run src/__tests__/unbounded-select-census.test.ts`, filtered with `grep -a` style matching to the problem lines. Each arm: byte backup by `cp` into a private scratch directory, edit, run, `cp` back, `cmp <backup> <file>` (printed nothing, exit 0, every time), run again. No git checkout, restore or stash. The driver is a small script that does exactly those steps and prints what it saw; its log is the source of every line below. The live gate before any arm: `unbounded-select-census: files=770 candidates=389 findings=84 (UNBOUNDED 84, LIMIT_OVER_CAP 0) ledgerRows=84`. GREEN is `Test Files  1 passed (1)`, `Tests  2 passed (2)`.

1. **A1, delete the `readLiveSameLoginKeys` ledger row** (`ENTRY_COUNT` lowered by one in the same edit to isolate the arm).
   RED `Tests  1 failed | 1 passed (2)`: `UNACCOUNTED src/lib/venue-identity.ts:145 api_keys readLiveSameLoginKeys#1 UNBOUNDED — remedies: (1) COUNT with `head: true`; (2) `.range()` or keyset pagination that reads every page; (3) an explicit `.limit(N)` that detects reaching its cap`. `cmp` exit 0. GREEN.
2. **A2, append a row for `no_such_function`** (`ENTRY_COUNT` raised by one).
   RED: `STALE ledger row src/lib/venue-identity.ts api_keys no_such_function#1 PS (line 152)`. `cmp` exit 0. GREEN.
3. **A3, class `PS` changed to `ZZ`.**
   RED: `UNKNOWN CLASS ZZ (line 151): src/lib/venue-identity.ts api_keys readLiveSameLoginKeys#1` and the `UNACCOUNTED ... readLiveSameLoginKeys#1 UNBOUNDED` line (an unknown class excuses nothing). `cmp` exit 0. GREEN.
4. **A3b, class changed to `UNBOUNDED`.**
   RED: `UNKNOWN CLASS UNBOUNDED (line 151): src/lib/venue-identity.ts api_keys readLiveSameLoginKeys#1` and the same `UNACCOUNTED` line. `cmp` exit 0. GREEN.
5. **A4a, `"range"` removed from `BOUND` in `policy.ts`.**
   RED: `findings=100`, 16 `UNACCOUNTED` lines, among them `src/app/(dashboard)/admin/page.tsx:101 profiles AdminPage#2`, `src/app/api/admin/compute-jobs/route.ts:100 compute_jobs_admin GET#2`, `src/app/api/me/audit-log/export/route.ts:111 audit_log GET#1`, `src/app/api/portfolio-alerts/route.ts:42 portfolio_alerts GET#1`, `src/lib/discovery/shared-account-partners.ts:168 strategies getSharedAccountPartners#1`, `src/lib/portfolio-exposure.ts:325 allocator_holdings fetchHoldings#1` and four `src/lib/gdpr-export.ts` `fetchRowsForSpec` chains. `cmp` exit 0. GREEN.
6. **A4b, `head: true` acceptance disabled in `scan.ts`** (`false &&` ahead of the head test).
   RED: `findings=105`, 21 `UNACCOUNTED` lines naming head-count reads, among them `src/app/(marketing)/page.tsx:85 strategies getSocialProofStats#1`, `src/app/(dashboard)/profile/page.tsx:89 allocator_holdings ProfilePage#1`, `src/app/api/cron/flag-monitor/route.ts:437 audit_log getDenominator#1`, `src/lib/strategy-shape.ts:50 strategy_keys countCompositeMembers#1`. `cmp` exit 0. GREEN.
7. **A4c, primary-key `.eq("id", ...)` acceptance disabled in `scan.ts`.**
   RED: `findings=102`, 18 `UNACCOUNTED` lines naming pk-bounded reads, among them `src/app/api/admin/deletion-requests/[id]/approve/route.ts:341 data_deletion_requests POST#1`, `src/app/api/strategies/[id]/name/route.ts:201 strategies PATCH#1`, `src/lib/api/rotate-key-secret.ts:102 api_keys attemptPersist#1`, `src/lib/for-quants-leads-admin.ts:226 for_quants_leads markLeadProcessed#1`. `cmp` exit 0. GREEN.
8. **A5, `WRAPPERS` emptied in `policy.ts`** (`new Set<string>()`).
   RED: `findings=92`, 8 `UNACCOUNTED` lines: `src/app/(marketing)/page.tsx:99 strategies getSocialProofStats#2`, `src/app/api/strategies/browse/route.ts:179 strategies GET#1`, `src/lib/discovery/shared-account-partners.ts:168 strategies getSharedAccountPartners#1`, `src/lib/queries.ts:1667 getOwnRowPercentiles#1`, `:1763 getPopulatedCategorySlugs#1`, `:425 getPercentiles#1`, `:430 getPercentiles#2`, `:782 getStrategiesByCategory#1`. `cmp` exit 0. GREEN.
9. **A6, `src/app/api/me/audit-log/export/route.ts` written with its PHASE_BASE content** (pre-fix `.limit(10000)`).
   RED: `findings=85 (UNBOUNDED 84, LIMIT_OVER_CAP 1)` and `UNACCOUNTED src/app/api/me/audit-log/export/route.ts:92 audit_log GET#1 LIMIT_OVER_CAP — remedies: (1) ...`. `cmp` exit 0. GREEN.
10. **A11, A6's file in place plus a ledger row keyed at that site** (`audit_log GET 1`, class `IN`, `ENTRY_COUNT` raised by one).
    RED: `NOT LEDGERABLE src/app/api/me/audit-log/export/route.ts audit_log GET#1 IN (line 152): a limit above the cap is fixed, never ledgered` and the `UNACCOUNTED ... audit_log GET#1 LIMIT_OVER_CAP` line (the finding stays unaccounted). `cmp` exit 0 on both files. GREEN.
11. **A9, builder-variable worklist disabled** (the `queue.push(w.assigned)` line removed in `scan.ts`).
    RED: `candidates=388 findings=105`, 22 `UNACCOUNTED` lines plus one `STALE ledger row src/lib/queries.ts strategy_keys getStrategylessActiveKeys#1 PS (line 130)`. Sites printed: `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx:1505 csv_daily_returns`, `src/app/(dashboard)/strategies/page.tsx:689 contact_requests`, `src/app/(marketing)/page.tsx:99`, `src/app/api/admin/compute-jobs/route.ts:100`, `src/app/api/admin/match/allocators/route.ts:152 allocator_preferences` and `:89 profiles`, `src/app/api/cron/reconcile-strategies/route.ts:65`, `src/app/api/cron/sync-funding/route.ts:71`, `src/lib/discovery/shared-account-partners.ts:188 strategy_keys`, `src/lib/factsheet/benchmark-source.ts:134`, `src/lib/factsheet/composite-read-path.ts:271`, `src/lib/for-quants-leads-admin.ts:91`, three `src/lib/gdpr-export.ts` chains, `src/lib/queries.ts` at `:1667`, `:1763`, `:2689`, `:425`, `:430`, `:5498`, `:782`. `cmp` exit 0. GREEN.
12. **A7, file and candidate floors raised ninefold in the live test** (`Math.floor(768 * 9)`, `Math.floor(390 * 9)`).
    RED: `VACUOUS scanned 770 files, floor 6912` and `VACUOUS found 389 select candidates, floor 3510`. `cmp` exit 0. GREEN.
13. **A8, one TAB removed from the `readLiveSameLoginKeys` row** (`1<TAB>PS` became `1PS`).
    RED: `MALFORMED line 151: expected exactly 7 TAB-separated fields, found 6` and the `UNACCOUNTED ... readLiveSameLoginKeys#1` line. `cmp` exit 0. GREEN.
14. **A8b, `ENTRY_COUNT` raised from 84 to 85.**
    RED: `ENTRY_COUNT 85 != 84 rows`. `cmp` exit 0. GREEN.

Final runs: `npx vitest run src/__tests__/unbounded-select-census.test.ts scripts/unbounded-select-census` gives `Test Files  2 passed (2)`, `Tests  73 passed (73)` (71 fixture tests plus the 2 live tests). `npx tsc --noEmit` exit 0. `npx eslint src/__tests__/unbounded-select-census.test.ts scripts/unbounded-select-census` exit 0. After the last restore: `git status --porcelain src/app scripts/unbounded-select-census` prints nothing, `pending/` is absent, and the live line reads `files=770 candidates=389 findings=84 (UNBOUNDED 84, LIMIT_OVER_CAP 0) ledgerRows=84` with residual `limit-at-cap=6 limit-unresolved=6 paginator=26`. Zero LIMIT_OVER_CAP findings, zero problems.

## Deviations from Plan

**1. [Process] Plan names mapped to the as-built code.** The plan's `judge(findings, ledgerRows, layer)`, `parseRows(ledgerText)`, `judgeAll`, `checkEntryCount` and `checkVacuity` match the as-built exports; the old `kind` argument of `parseRows` and the `ParsedRows.kind` field were removed with the transitional mechanism. `scan.ts` and `run.ts` held no mention, so neither changed.

**2. [Process] A1 and A2 move `ENTRY_COUNT` in the same edit** to isolate the arm (the 277-02 and 277-04 precedent); A8b covers the count alone.

**3. [Plan expectation not met, recorded] A6 prints no resolved row count.** The plan expected `LIMIT_OVER_CAP` with 10000 rows. The TS `judge` message prints `file:line table function#ordinal LIMIT_OVER_CAP` and the remedies, not `limitRows` (already recorded by 277-04, deviation 3). The arm bites on the kind.

**4. [Process] A9 RED also reports one STALE ledger row** (`getStrategylessActiveKeys#1`): with the worklist off the scanner no longer sees that chain as a select candidate (`candidates=388`), so its ledger row has no finding. That is the expected side effect of losing the chain, not a second defect.

**5. [Process] TDD ordering.** Task 1 deletes a mechanism and rewrites fixtures in one commit, so there is no test-first commit. The can-fail evidence is S1 (GREEN before, RED after, identical setup) and the A3b RED fixtures.

**6. [Process] Commit trailers: none, per the project rule.** STATE.md and ROADMAP.md untouched (orchestrator owns them). TODOS.md, CHANGELOG and VERSION untouched (ship work).

**Total deviations:** 0 auto-fixed code defects, 6 process or expectation notes. **Impact:** none on the delivered contract.

## Open items

- The TS `UNACCOUNTED` message still omits `limitRows` (deviation 3); a one-line change in `judge.ts` would print it. Not needed for the gate to bite.
- `SCAN_ROOT` in `policy.ts` is still unwired (277-01's open question, repeated by 277-04): documentation only.
- Plan 277-14 owns the Python gate's strictness, its S1-py and arms, and the phase's closing evidence.
- Ship work left for the ship step by repo rule: deleting the `TODOS.md` "CLASS — unbounded `.select()`" entry, CHANGELOG, VERSION.

## Known Stubs

None.

## Threat Flags

None. T-277-28 is mitigated by S1 and A3b/A11; T-277-30 by the verbatim arm record above and the clean `git status` after the last restore.

## Self-Check: PASSED

- FOUND: `scripts/unbounded-select-census/judge.ts`, `policy.ts`, `scan.test.ts`, `ledger-ts.txt`, `src/__tests__/unbounded-select-census.test.ts`
- FOUND commit `597d2c3ee` (ancestor of HEAD); `git rev-list --count c512859dc..HEAD` was 1 at write time (the code commit; the SUMMARY commit follows), matching `commits: 1`
- `git status --porcelain src/app scripts/unbounded-select-census` empty; `pending/` absent; STATE.md and ROADMAP.md untouched
